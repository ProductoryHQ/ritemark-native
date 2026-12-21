/**
 * ACP Client
 *
 * Sprint 76 R1: Reusable client-side Agent Client Protocol connection. Wraps
 * `@agentclientprotocol/sdk`'s ClientSideConnection over a spawned agent
 * process (JSON-RPC 2.0 / ndjson over stdio). The SDK owns the wire protocol
 * (framing, id correlation, ndjson parsing), so this file only handles process
 * lifecycle, stream wiring, and a thin typed facade over the connection.
 *
 * NOTHING in this file is OpenCode-specific — the agent command, args, cwd and
 * spawn env are all constructor parameters (spec R1: "the agent binary path is
 * a constructor parameter"). OpenCode-specific concerns (OPENCODE_PERMISSION,
 * BYOK env, cancel-as-process-kill) live in acpManager.ts.
 */

import { spawn, ChildProcess } from 'child_process';
import { Writable, Readable } from 'stream';
import { createInterface } from 'readline';
import { stopProcessTree } from '../utils/runProcess';
import type {
  AuthenticateResponse,
  AuthMethod,
  InitializeResponse,
  NewSessionResponse,
  ResumeSessionResponse,
  SetSessionConfigOptionResponse,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  ReadTextFileRequest,
  ReadTextFileResponse,
  WriteTextFileRequest,
  WriteTextFileResponse,
  SessionNotification,
} from '@agentclientprotocol/sdk';

/** A picture for an ACP prompt: base64 data and its MIME type (Sprint 192, #1233). */
export interface AcpPromptImage {
  data: string;
  mimeType: string;
}

// The SDK is pure ESM ("type": "module"); the extension compiles to CommonJS.
// Mirror AgentRunner.ts: load it through a Function-wrapped dynamic import so
// TypeScript does not rewrite import() → require() (which would fail on ESM).
type AcpSdk = typeof import('@agentclientprotocol/sdk');
let sdkPromise: Promise<AcpSdk> | null = null;
function loadAcpSdk(): Promise<AcpSdk> {
  if (!sdkPromise) {
    const dynamicImport = new Function('specifier', 'return import(specifier)') as (
      specifier: string
    ) => Promise<AcpSdk>;
    sdkPromise = dynamicImport('@agentclientprotocol/sdk');
  }
  return sdkPromise;
}

/**
 * Agent → client request/notification handlers the embedder must provide.
 * These are the ACP `Client` methods OpenCode (and any ACP agent) can call.
 */
export interface AcpClientHandlers {
  /** session/request_permission — gate a tool call (R4 approval surface). */
  requestPermission: (params: RequestPermissionRequest) => Promise<RequestPermissionResponse>;
  /** session/update notifications — streaming progress (R5). */
  sessionUpdate: (params: SessionNotification) => void | Promise<void>;
  /** fs/read_text_file — proxied through vscode.workspace.fs (acpFsProxy). */
  readTextFile: (params: ReadTextFileRequest) => Promise<ReadTextFileResponse>;
  /** fs/write_text_file — proxied + approval-gated (acpFsProxy, R4). */
  writeTextFile: (params: WriteTextFileRequest) => Promise<WriteTextFileResponse>;
}

export interface AcpClientConfig {
  /** Absolute path to the agent binary (e.g. the bundled `opencode`). */
  command: string;
  /** Args passed to the binary. Defaults to ['acp']. */
  args?: string[];
  /** Working directory for the spawned process (and the default session cwd). */
  cwd: string;
  /** Full environment for the spawned process (BYOK keys, OPENCODE_PERMISSION). */
  env?: NodeJS.ProcessEnv;
  /**
   * The file system calls Ritemark offers the agent at `initialize` (Sprint 180 R4). Default: both, which is what
   * OpenCode has always been given. An agent that edits better on its own (Google's agy swaps its diff edits for
   * whole-file writes when `writeTextFile` is offered) is given `{ readTextFile: false, writeTextFile: false }`. A call
   * the agent was not offered is refused, never passed to the handler. Turning writes off also takes `acpFsProxy` out of
   * the path, with its project-folder containment and its `approveWrite`: the agent then writes to disk itself, and
   * `session/request_permission` is the only gate before a write.
   */
  advertiseFs?: AcpAdvertisedFs;
  /** How Ritemark names itself at `initialize`; OpenCode's payload stays as it always was (Sprint 180 R3: Gemini's is "Ritemark"). */
  clientInfo?: { name: string; version: string };
  /** Agent → client handlers. */
  handlers: AcpClientHandlers;
  /** Invoked when the process exits/crashes (after pending work is rejected). */
  onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
  /** Invoked when stderr emits a line (cold-start migration logs, etc.). */
  onStderr?: (line: string) => void;
  /** Invoked when the process could not be started or failed at the OS level (Node's 'error' event: ENOENT, EACCES). */
  onProcessError?: (error: Error) => void;
  trace?: (scope: string, message: string, payload?: unknown) => void;
}

export interface AcpAdvertisedFs {
  readTextFile: boolean;
  writeTextFile: boolean;
}

const DEFAULT_ADVERTISED_FS: AcpAdvertisedFs = { readTextFile: true, writeTextFile: true };

/** ACP error codes a caller acts on (Sprint 180 R3). */
export const ACP_ERROR = {
  /** `session/new` before the person has signed in. */
  authRequired: -32000,
  /** The person closed or abandoned the agent's own sign-in. */
  authCancelled: -32800,
} as const;

/** The JSON-RPC error code an ACP call was rejected with, or undefined if it failed some other way. */
export function acpErrorCode(error: unknown): number | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'number' ? code : undefined;
}

export class AcpClient {
  private process: ChildProcess | null = null;
  // The SDK connection object (camelCase methods → slash wire methods). Loosely
  // typed because it is created from the dynamically-imported ESM module.
  private connection: import('@agentclientprotocol/sdk').ClientSideConnection | null = null;
  private sessionResumeAdvertised = false;
  private logoutAdvertised = false;
  /** Sprint 192 (#1233): `promptCapabilities.image` from `initialize`; undefined until it has answered. */
  private imagePromptsAdvertised: boolean | undefined;
  private authMethods: AuthMethod[] = [];
  private isDisposing = false;
  private readonly config: AcpClientConfig;
  private readonly trace?: AcpClientConfig['trace'];

  constructor(config: AcpClientConfig) {
    this.config = config;
    this.trace = config.trace;
  }

  /** True while the agent process is alive. */
  isRunning(): boolean {
    return this.process !== null && !this.process.killed;
  }

  /**
   * Spawn the agent process, wire its stdio to a fresh SDK connection, and run
   * the ACP `initialize` handshake (capability negotiation, spec R1).
   */
  async initialize(): Promise<InitializeResponse> {
    if (this.connection) {
      throw new Error('ACP client is already initialized');
    }

    const acp = await loadAcpSdk();
    const args = this.config.args ?? ['acp'];

    this.isDisposing = false;
    this.process = spawn(this.config.command, args, {
      cwd: this.config.cwd,
      env: this.config.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.trace?.('client', 'spawn', { command: this.config.command, args, cwd: this.config.cwd });

    this.wireProcessLifecycle();

    if (!this.process.stdin || !this.process.stdout) {
      throw new Error('Failed to open ACP agent stdio streams');
    }

    // ndJsonStream(writableToAgent, readableFromAgent) — see the SDK example
    // client. Web stream adapters bridge Node stdio to the SDK's framing layer;
    // the SDK replaces the hand-written JSON-RPC layer codex uses.
    const toAgent = Writable.toWeb(this.process.stdin) as WritableStream<Uint8Array>;
    const fromAgent = Readable.toWeb(this.process.stdout) as ReadableStream<Uint8Array>;
    const stream = acp.ndJsonStream(toAgent, fromAgent);

    this.connection = new acp.ClientSideConnection(() => this.buildClientHandler(), stream);

    const result = await this.connection.initialize({
      protocolVersion: acp.PROTOCOL_VERSION,
      clientInfo: this.config.clientInfo ?? { name: 'ritemark-native', version: '1.7.2' },
      clientCapabilities: {
        fs: { ...this.advertisedFs() },
      },
    });
    this.sessionResumeAdvertised = result.agentCapabilities?.sessionCapabilities?.resume != null;
    this.logoutAdvertised = result.agentCapabilities?.auth?.logout != null;
    this.imagePromptsAdvertised = result.agentCapabilities?.promptCapabilities?.image === true;
    this.authMethods = result.authMethods ?? [];
    this.trace?.('client', 'initialized', result);
    return result;
  }

  /** Capability negotiated during initialize; absence means resume is unsafe. */
  supportsSessionResume(): boolean {
    return this.sessionResumeAdvertised;
  }

  /** Sign-in methods the agent advertised at `initialize` (empty for OpenCode, which takes API keys in its env). */
  getAuthMethods(): AuthMethod[] {
    return [...this.authMethods];
  }

  /** Sprint 192 (#1233): whether the agent takes pictures in a prompt; undefined before `initialize` has answered. */
  supportsImages(): boolean | undefined {
    return this.imagePromptsAdvertised;
  }

  /** True when the agent advertised the ACP `logout` method at `initialize`. */
  supportsLogout(): boolean {
    return this.logoutAdvertised;
  }

  /**
   * authenticate — start one of the agent's own sign-in methods (Sprint 180 R3). The agent does the sign-in itself
   * (for agy: it opens the browser and takes the callback); Ritemark never sees a URL, code or token. Rejects with the
   * agent's own ACP error, for example `ACP_ERROR.authCancelled` when the agent reports an unfinished sign-in. If the
   * agent never answers (a browser tab simply left open), this never settles: there is no timeout here, because the
   * SDK call takes no signal. The caller (PR 4) needs its own timeout or dispose path. A method the agent did not
   * advertise is refused before anything is sent.
   */
  async authenticate(methodId: string): Promise<AuthenticateResponse> {
    const connection = this.requireConnection();
    if (!this.authMethods.some((method) => method.id === methodId)) {
      throw new Error(`ACP agent does not advertise the sign-in method "${methodId}"`);
    }
    this.trace?.('client', 'authenticate', { methodId });
    const result = await connection.authenticate({ methodId });
    this.trace?.('client', 'authenticated', { methodId });
    return result ?? {};
  }

  /**
   * logout — sign out through the agent (Sprint 180 R3). Returns false, without sending anything, when the running
   * agent did not advertise `logout`; the caller then says plainly that sign-out goes through the agent's own command.
   * Throws when the agent is not running, so "not started yet" is never mistaken for "has no logout".
   */
  async logout(): Promise<boolean> {
    const connection = this.requireConnection();
    if (!this.logoutAdvertised) {
      return false;
    }
    await connection.logout({});
    this.trace?.('client', 'logout', {});
    return true;
  }

  /** session/new — create a conversation session for the given cwd. */
  async newSession(cwd: string, mcpServers?: unknown[]): Promise<NewSessionResponse> {
    const connection = this.requireConnection();
    // OpenCode requires an absolute cwd and an mcpServers array (may be empty).
    const result = await connection.newSession({ cwd, mcpServers: (mcpServers ?? []) as never });
    this.trace?.('client', 'newSession', { cwd, mcpServerCount: (mcpServers ?? []).length, sessionId: result.sessionId });
    return result;
  }

  /** session/resume — reconnect to an existing provider session without load replay. */
  async resumeSession(sessionId: string, cwd: string, mcpServers?: unknown[]): Promise<ResumeSessionResponse> {
    if (!this.sessionResumeAdvertised) {
      throw new Error('ACP agent does not advertise session/resume support');
    }
    const connection = this.requireConnection();
    const result = await connection.resumeSession({ sessionId, cwd, mcpServers: (mcpServers ?? []) as never });
    this.trace?.('client', 'resumeSession', { cwd, mcpServerCount: (mcpServers ?? []).length, sessionId });
    return result;
  }

  /**
   * session/prompt — send a user message and await the turn result. Pictures (Sprint 192, #1233) go as ACP `image`
   * blocks before the text; the caller sends them only when `supportsImages()` is true.
   */
  async prompt(sessionId: string, text: string, images: readonly AcpPromptImage[] = []): Promise<PromptResponse> {
    const connection = this.requireConnection();
    this.trace?.('client', 'prompt', { sessionId, length: text.length, images: images.length });
    return connection.prompt({
      sessionId,
      prompt: [
        ...images.map((image) => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
        { type: 'text', text },
      ],
    });
  }

  /**
   * Select the model for a session. OpenCode 1.15.13 routes model choice through
   * ACP session config options (audit T6), so we use setSessionConfigOption with
   * configId 'model' — NOT setSessionMode/unstable_setSessionModel. The param
   * key is `configId` (a wrong `optionId` is silently dropped with -32602).
   * `providerModel` is the `<provider>/<model>` value form.
   */
  async setModel(sessionId: string, providerModel: string): Promise<SetSessionConfigOptionResponse> {
    const connection = this.requireConnection();
    this.trace?.('client', 'setModel', { sessionId, value: providerModel });
    return connection.setSessionConfigOption({
      sessionId,
      configId: 'model',
      value: providerModel,
    });
  }

  /** Set an advertised ACP session option using its runtime-provided id. */
  async setSessionConfigOption(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<SetSessionConfigOptionResponse> {
    const connection = this.requireConnection();
    this.trace?.('client', 'setSessionConfigOption', { sessionId, configId, value });
    return connection.setSessionConfigOption({ sessionId, configId, value });
  }

  /**
   * Cancel an in-flight turn.
   *
   * OpenCode implements `session/cancel` as of 1.18.4 (upstream commit 50b4ad89b,
   * "honor session/cancel by aborting the running turn"): the backing session is
   * aborted and the turn settles `stopReason: "cancelled"`. Before that it
   * answered -32601 and kept streaming to `end_turn`, which is why Ritemark used
   * to kill the process to make cancel mean anything.
   *
   * That kill is gone. Under Sprint 99 several conversations share one
   * subprocess, so killing it would take every other chat down — and on 1.18.4
   * it is not merely unnecessary but harmful, discarding a warm subprocess that
   * a working protocol cancel preserves and forcing a cold start on the next
   * prompt.
   *
   * Still sent as a notification (`Connection.cancel` is `sendNotification` in
   * @agentclientprotocol/sdk 1.4.0), so there is no response to await; the
   * outcome is observed as the turn settling `cancelled`.
   */
  async cancel(sessionId: string): Promise<void> {
    if (!this.connection) {
      return;
    }
    await this.connection.cancel({ sessionId });
    this.trace?.('client', 'cancel:sent', { sessionId });
  }

  /** Tear down the connection and kill the agent process. */
  dispose(): void {
    this.isDisposing = true;
    this.killProcess('SIGTERM');
    this.connection = null;
    this.sessionResumeAdvertised = false;
    this.logoutAdvertised = false;
    this.authMethods = [];
  }

  // ── Internals ────────────────────────────────────────────────────────────

  private advertisedFs(): AcpAdvertisedFs {
    return this.config.advertiseFs ?? DEFAULT_ADVERTISED_FS;
  }

  private requireConnection(): import('@agentclientprotocol/sdk').ClientSideConnection {
    if (!this.connection) {
      throw new Error('ACP client is not initialized');
    }
    return this.connection;
  }

  /**
   * Build the agent → client handler object the SDK calls into. Each method
   * delegates to the embedder-supplied handlers; sessionUpdate is fire-and-
   * forget so a slow consumer never blocks the agent.
   */
  private buildClientHandler(): import('@agentclientprotocol/sdk').Client {
    const { handlers } = this.config;
    const fs = this.advertisedFs();
    // A file call the agent was not offered is refused here, so a handler is only ever reached through what
    // `initialize` advertised. The error is the SDK's own, so the agent sees a normal JSON-RPC "method not found".
    const refuse = async (method: string): Promise<never> => {
      this.trace?.('client', 'fs-refused', { method });
      const acp = await loadAcpSdk();
      throw acp.RequestError.methodNotFound(method);
    };
    return {
      requestPermission: (params) => handlers.requestPermission(params),
      sessionUpdate: async (params) => {
        await handlers.sessionUpdate(params);
      },
      readTextFile: (params) => (fs.readTextFile ? handlers.readTextFile(params) : refuse('fs/read_text_file')),
      writeTextFile: (params) => (fs.writeTextFile ? handlers.writeTextFile(params) : refuse('fs/write_text_file')),
    };
  }

  private wireProcessLifecycle(): void {
    const proc = this.process;
    if (!proc) {
      return;
    }

    if (proc.stderr) {
      createInterface({ input: proc.stderr, crlfDelay: Infinity }).on('line', (raw: string) => {
        const line = raw.trim();
        if (!line) {
          return;
        }
        // A handler decides what of stderr is traced (OpenCode's own log lines are not).
        if (this.config.onStderr) this.config.onStderr(line);
        else this.trace?.('stdio:stderr', 'message', line);
      });
    }

    // Malformed JSON / framing errors surface here from the SDK stream. Log and
    // continue — a single bad line must not crash the client (spec R1).
    if (proc.stdout) {
      proc.stdout.on('error', (error: Error) => {
        this.trace?.('stdio:stdout', 'error', error.message);
      });
    }

    proc.on('error', (error: Error) => {
      this.trace?.('client', 'process-error', error.message);
      this.config.onStderr?.(error.message);
      this.config.onProcessError?.(error);
    });

    proc.on('exit', (code, signal) => {
      this.trace?.('client', 'exit', { code, signal, disposing: this.isDisposing });
      this.process = null;
      this.connection = null;
      // What the agent advertised ends with its process; a crashed agent must not look signed-in-capable.
      this.logoutAdvertised = false;
      this.authMethods = [];
      if (!this.isDisposing) {
        this.config.onExit?.(code, signal);
      }
    });
  }

  /** On Windows the whole tree (#619): `opencode acp`'s own children, its MCP servers among them, go with it. */
  private killProcess(signal: NodeJS.Signals): void {
    if (this.process && !this.process.killed) {
      try {
        stopProcessTree(this.process, signal === 'SIGKILL');
      } catch {
        // Process may already be gone; nothing to do.
      }
    }
    this.process = null;
  }
}
