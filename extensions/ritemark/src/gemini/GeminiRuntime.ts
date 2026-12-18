/**
 * Google's agent as a Ritemark runtime (Sprint 180 PR 3): the shared ACP runtime on Google's profile. One agy process
 * per window serves every Gemini conversation, as OpenCode's does; approvals, the board's tools, changed files, resume
 * and the thinking control are `AcpRuntime`'s. What is Google's (finding and checking agy, the path gate and the
 * command rule, the Gemini-only model list) is in `geminiProfile.ts`.
 *
 * Signing in and out is `GeminiAuth` (PR 4): its state is the runtime's readiness (not installed, needs sign-in,
 * signing in, ready on the person's Google plan). A sign-in or sign-out restarts the agent for the next turn.
 *
 * Not placed yet (`RUNTIME_CAPABILITIES.gemini.placed` is false): no list a person sees offers Gemini until PR 6. While
 * it isn't placed its readiness stays `disabled`, so nothing counts it as an AI that can answer, and nothing starts agy
 * to ask.
 */

import * as path from 'path';
import * as vscode from 'vscode';
import { AcpRuntime } from '../acp/AcpRuntime';
import type { AcpAgentBinary } from '../acp/acpProfile';
import type { RuntimeStatus } from '../runtime/AgentRuntime';
import type { Readiness } from '../runtime/readiness';
import { ReadinessTracker } from '../runtime/readinessTracker';
import { capabilitiesFor } from '../runtime/capabilities';
import { GeminiAuth, type GeminiSignInState } from './geminiAuth';
import { BOARD_TOOL_GROUP, agyToolName, allRitemarkToolGroups } from '../runtime/ritemarkTools';
import { createAgyLocator, geminiProfile, type GeminiLocateOptions } from './geminiProfile';

let downloadRoot: string | undefined;
let ritemarkVersion = 'unknown';
let acceptedNotice: () => unknown = () => undefined;

/**
 * At activation: where Ritemark keeps the agy it downloads (`<global storage>/agy`, technical plan Workstream 2), the
 * version Ritemark names itself with at `initialize`, and where the accepted notice version is read from.
 */
export function setGeminiStorage(globalStoragePath: string, version?: string, readAcceptedNotice?: () => unknown): void {
  downloadRoot = path.join(globalStoragePath, 'agy');
  if (version) ritemarkVersion = version;
  if (readAcceptedNotice) acceptedNotice = readAcceptedNotice;
}

/** Readiness from the sign-in state (only once Gemini is placed). */
export function readinessOfGemini(sign: GeminiSignInState): Readiness {
  switch (sign.state) {
    case 'checking': return { state: 'checking', usable: false, detail: null, how: null };
    case 'not-installed':
    case 'refused': return { state: sign.state === 'refused' ? 'broken' : 'not-installed', usable: false, detail: sign.message, how: null, ...(sign.getAgent ? { getAgent: true as const } : {}) };
    case 'signed-out':
    case 'cancelled': return { state: 'needs-auth', usable: false, detail: null, how: null };
    case 'signing-in': return { state: 'auth-in-progress', usable: false, detail: null, how: null };
    case 'signed-in': return { state: 'ready', usable: true, detail: null, how: 'plan' };
    case 'failed': return { state: 'error', usable: false, detail: sign.message, how: null };
  }
}

/** One of Ritemark's own tools as agy names it, exactly (`mcp_ritemark_board_list_cards`); never a prefix match. */
function isRitemarkToolName(name: string): boolean {
  return allRitemarkToolGroups().some((group) => group.tools.some((tool) => agyToolName(group, tool.name) === name));
}

/** The board's own tools as agy names them; the board's fast allow matches only these, exactly. */
function boardToolNames(): Set<string> {
  return new Set(BOARD_TOOL_GROUP.tools.map((tool) => agyToolName(BOARD_TOOL_GROUP, tool.name)));
}

const NOT_PLACED: Readiness = { state: 'disabled', usable: false, detail: null, how: null };

/** The setting a person who keeps their own agy points at it with. */
function settingPath(): string | undefined {
  return vscode.workspace.getConfiguration('ritemark.gemini').get<string>('agentPath');
}

/**
 * #1286: Gemini is asked again when the person presses Re-check on the first-run screen or changes the path to agy in
 * Settings. Before, it was asked only when the sidebar opened, so an agy installed or pointed at later stayed
 * "Not installed" until the window was reloaded.
 */
export function askGeminiAgain(auth: Pick<GeminiAuth, 'recheck'> = geminiAuth()): void {
  void auth.recheck().catch(() => { /* its state says why */ });
}

/** #1286: whether a settings change moved the path to agy, so Gemini is asked again. */
export function geminiPathChanged(event: { affectsConfiguration(section: string): boolean }): boolean {
  return event.affectsConfiguration('ritemark.gemini.agentPath');
}

let sharedAuth: GeminiAuth | null = null;
const restarts = new Set<() => void>();

/**
 * The window's one Gemini sign-in, shared by the chat's runtime and Settings (PR 4b): both show the same state, and a
 * sign-in or sign-out from either restarts every Gemini agent the window runs.
 */
export function geminiAuth(): GeminiAuth {
  if (!sharedAuth) {
    sharedAuth = new GeminiAuth({
      locate: createAgyLocator({ settingPath, downloadRoot: () => downloadRoot }),
      acceptedNotice: () => acceptedNotice(),
      clientInfo: clientInfo(),
      onSignInChange: () => { for (const restart of [...restarts]) restart(); },
    });
  }
  return sharedAuth;
}

/** Where Ritemark keeps the agy it downloads, once activation has said (undefined before). */
export function geminiDownloadRoot(): string | undefined {
  return downloadRoot;
}

export { settingPath as geminiSettingPath };

/** How Ritemark names itself to Google's agent (spec R3). */
function clientInfo(): { name: string; version: string } {
  return { name: 'Ritemark', version: ritemarkVersion };
}

export class GeminiRuntime extends AcpRuntime {
  private readonly _locate: () => Promise<AcpAgentBinary>;
  private readonly _geminiReadiness = new ReadinessTracker();
  /** Signing in and out (PR 4). */
  readonly auth: GeminiAuth;
  private readonly _offAuth: () => void;

  constructor(options: GeminiLocateOptions = {}) {
    const locate = createAgyLocator({ settingPath, downloadRoot: () => downloadRoot, ...options });
    super({ ...geminiProfile(locate, { isRitemarkTool: isRitemarkToolName, boardToolNames: boardToolNames() }), clientInfo: clientInfo() });
    this._locate = locate;
    // The window's shared sign-in; a runtime made with its own finder (a test) gets its own
    const restart = () => this.restartAgent();
    this.auth = Object.keys(options).length === 0
      ? geminiAuth()
      : new GeminiAuth({ locate, acceptedNotice: () => acceptedNotice(), clientInfo: clientInfo(), onSignInChange: restart });
    restarts.add(restart);
    const offSign = this.auth.onDidChange((sign) => {
      if (capabilitiesFor('gemini').placed) this._geminiReadiness.note(readinessOfGemini(sign));
    });
    this._offAuth = () => { offSign(); restarts.delete(restart); };
  }

  /** The checked copy of agy, or why there is none, and the last sign-in state Ritemark heard from it. */
  async getStatus(): Promise<RuntimeStatus> {
    const binary = await this._locate();
    if (!binary.ok) return { ready: false, authState: binary.refused ? 'error' : 'not-installed', diagnostics: [binary.message] };
    return {
      ready: true,
      authState: 'authenticated',
      ...(binary.version ? { version: binary.version } : {}),
      diagnostics: [`Google's agent: ${binary.path}`, `Google sign-in: ${this.auth.state().state}`],
    };
  }

  /**
   * Not placed: `disabled`, without starting agy (PR 6 places Gemini). Placed: agy's own answer on whether the person
   * is signed in (`GeminiAuth.check`); `refresh` asks again, otherwise the last answer stands.
   */
  async readiness(options?: { refresh?: boolean }): Promise<Readiness> {
    if (!capabilitiesFor('gemini').placed) {
      this._geminiReadiness.note(NOT_PLACED);
      return NOT_PLACED;
    }
    const known = this.auth.state();
    const sign = options?.refresh || known.state === 'checking' ? await this.auth.check() : known;
    const answer = readinessOfGemini(sign);
    this._geminiReadiness.note(answer);
    return answer;
  }

  lastReadiness(): Readiness | null {
    return this._geminiReadiness.last;
  }

  onDidChangeReadiness(listener: (answer: Readiness) => void): () => void {
    return this._geminiReadiness.onDidChange(listener);
  }

  dispose(): void {
    this._offAuth();
    if (this.auth !== sharedAuth) this.auth.dispose();
    this._geminiReadiness.dispose();
    super.dispose();
  }
}
