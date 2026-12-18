/**
 * Claude bootstrap detection and auth state.
 *
 * Supported platforms in product scope:
 * - macOS (arm64, x64)
 * - Windows 11
 *
 * Every probe runs its child process asynchronously: the extension host has a
 * single JS thread, and `claude --version` / `claude auth status` can take
 * hundreds of milliseconds (seconds on a cold start). Waiting for them
 * synchronously froze the AI sidebar, editors and commands at every launch.
 */

import { existsSync, readFileSync } from 'fs';
import { readFile } from 'fs/promises';
import { join, dirname } from 'path';
import { homedir } from 'os';
import { getCurrentPlatform } from '../utils/platform';
import { findBundledAgentRuntime, isBundledAgentRuntimePath, readAgentRuntimePreference, readBundledRuntimeVersion, type AgentRuntimePreference } from '../utils/bundledAgentRuntime';
import { onClaudeStatusInvalidated } from './claudeStatusEvents';
import { runProcess, type ProcessResult } from '../utils/runProcess';
import { windowsShellLaunch, UnsafeWindowsShellArgError } from '../utils/windowsShellLaunch';
import type {
  AgentEnvironmentStatus,
  ClaudeAuthMethod,
  ClaudeRepairAction,
  ClaudeRuntimeSource,
  ClaudeSetupState,
  OnboardingStatus,
  SetupStatus,
} from './types';

let cachedStatus: SetupStatus | null = null;
// Written only by the shared sign-in owner, claudeLogin.ts (Sprint 160, #696): a poll, a re-check or a saved key
// never ends a sign-in that is still running.
let claudeLoginInProgress = false;
let claudePendingReload = false;
let claudePendingReloadDiagnostics: string[] = [];
// Async probes can overlap. Callers share the probe in flight, and a probe that
// started before an invalidation writes nothing shared: neither the cache nor
// the pending-reload flags (see getSetupStatus).
let statusEpoch = 0;
let inflightStatus: { epoch: number; promise: Promise<SetupStatus> } | null = null;

// Sprint 181 (#747): who hears Claude's checks. Not `claudeStatusEvents`: its reasons end or restart sign-in polls,
// and these two only say that a check finished or that the cached answer was dropped.
const statusReadListeners = new Set<(status: SetupStatus) => void>();
const statusDroppedListeners = new Set<() => void>();

function invalidateStatus(): void {
  cachedStatus = null;
  statusEpoch += 1;
  for (const listener of [...statusDroppedListeners]) listener();
}

/**
 * Every check that finishes and is still current publishes its status here, a refreshed one included, so a check
 * that changes Claude's answer reaches `ClaudeCodeRuntime.onDidChangeReadiness` (#747). A check overtaken by an
 * invalidation publishes nothing, as it caches nothing.
 */
export function onSetupStatusRead(listener: (status: SetupStatus) => void): () => void {
  statusReadListeners.add(listener);
  return () => { statusReadListeners.delete(listener); };
}

/** The cached status was dropped (a sign-in, a key change, an invalidation), so the next check may answer otherwise. */
export function onSetupStatusDropped(listener: () => void): () => void {
  statusDroppedListeners.add(listener);
  return () => { statusDroppedListeners.delete(listener); };
}

/**
 * Whether a status a caller got back is still Claude's current answer: the one cached now. A check overtaken by an
 * invalidation (a sign-out while it ran) returns its answer to its own caller but isn't current (Sprint 181 review).
 */
export function isCurrentSetupStatus(status: SetupStatus): boolean {
  return status === cachedStatus;
}

function publishStatusRead(status: SetupStatus): void {
  for (const listener of [...statusReadListeners]) {
    try {
      listener(status);
    } catch (error) {
      console.error('[ritemark] A Claude status listener failed:', error);
    }
  }
}

/**
 * Reads the Anthropic key saved in Ritemark (Sprint 160, #541). `extension.ts` registers it at activation; every
 * probe asks it, so readiness never rests on a flag another surface forgot to set. Only true or false leaves this
 * module: the key is never logged, cached or put in a status.
 */
export type AnthropicKeyReader = () => PromiseLike<string | undefined>;

let anthropicKeyReader: AnthropicKeyReader | null = null;

export function registerAnthropicKeyReader(reader: AnthropicKeyReader | null): void {
  anthropicKeyReader = reader;
  invalidateStatus();
}

interface SavedKeyAnswer {
  saved: boolean;
  /** Why the key could not be read; the key then counts as none. */
  diagnostic?: string;
}

async function readAnthropicKeySaved(): Promise<SavedKeyAnswer> {
  if (!anthropicKeyReader) return { saved: false };
  try {
    return { saved: Boolean((await anthropicKeyReader())?.trim()) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`[ritemark] Claude check: the saved Anthropic key could not be read, so it counts as none (${detail})`);
    return { saved: false, diagnostic: 'The saved Anthropic API key could not be read, so it counts as none.' };
  }
}

// The CLI's sign-in check keeps its 5 s for now (Sprint 160, decision 2): first the log says why answers were
// unusable. It and the macOS Keychain check are replaceable by the tests (`__testOnly`), so a test never reads the
// developer's own Keychain.
const AUTH_CHECK_TIMEOUT_MS = 5000;
let keychainCheck: () => Promise<boolean> = checkKeychainAuth;
let authCheckTimeoutMs = AUTH_CHECK_TIMEOUT_MS;

onClaudeStatusInvalidated(() => {
  invalidateStatus();
});

type SupportedPlatform = 'darwin' | 'win32';

interface ClaudeBinaryInspection {
  installed: boolean;
  runnable: boolean;
  path?: string;
  authCheckPath?: string;
  version?: string;
  error?: string;
  diagnostics: string[];
  runtimeSource?: ClaudeRuntimeSource;
}

interface ClaudeStatusInput {
  binary: ClaudeBinaryInspection;
  authMethod: ClaudeAuthMethod;
  /** Whether this probe found an Anthropic key saved in Ritemark. */
  keySaved?: boolean;
  /** What the sign-in decision noted: why the CLI's answer was unusable, the Keychain fallback, a failed key read. */
  authDiagnostics?: string[];
  loginInProgress: boolean;
  pendingReload: boolean;
  pendingReloadDiagnostics: string[];
}

interface ClaudeAuthStatusJson {
  loggedIn?: boolean;
  authMethod?: string;
}

/**
 * Why `claude auth status --json` gave no usable answer (#703): it timed out, could not run (`spawn-error:<code>`),
 * printed more than runProcess keeps (`too-much-output`), or printed no JSON that says signed in or out. With the exit
 * status, the time it took and the output's size, never the output itself, which can hold the account's e-mail.
 */
export interface ClaudeAuthCheckUnusable {
  reason: 'timeout' | 'no-json' | 'too-much-output' | `spawn-error:${string}`;
  status: number | null;
  elapsedMs: number;
  stdoutBytes: number;
  stderrBytes: number;
}

/** The CLI's own answer: its sign-in method (`null` for signed out), or why it gave none. */
export type ClaudeAuthCheck = { method: ClaudeAuthMethod } | { unusable: ClaudeAuthCheckUnusable };

/** Everything the sign-in decision reads (§2 of Sprint 160's technical plan). */
export interface ClaudeAuthEvidence {
  platform: NodeJS.Platform;
  cli: ClaudeAuthCheck;
  /** An Anthropic key is saved in Ritemark (the key reader's answer). */
  keySaved: boolean;
  /** macOS: Claude Code's Keychain item exists. */
  keychainSignedIn?: boolean;
  /** Windows: Claude Code's credentials file contains an OAuth access token field. */
  windowsCredentialsPresent?: boolean;
  /** `ANTHROPIC_API_KEY` is set in the extension host's environment. */
  envApiKey: boolean;
}

function isSupportedPlatform(platform: NodeJS.Platform): platform is SupportedPlatform {
  return platform === 'darwin' || platform === 'win32';
}

function runBinary(binaryPath: string, args: string[], timeout: number): Promise<ProcessResult> {
  // The candidate comes from where/which, environment paths or the bundled runtime; probe arguments are fixed.
  const launch = windowsShellLaunch(binaryPath, args);
  return runProcess(launch.command, launch.args, {
    timeout,
    shell: launch.shell,
  });
}

/**
 * On Windows, npm-installed CLIs are `.cmd` wrappers that invoke `node <script>`.
 * The Claude SDK spawns `node <pathToClaudeCodeExecutable>`, so passing a `.cmd`
 * causes EINVAL. This function extracts the actual JS entry point from the `.cmd`.
 */
function resolveJsEntryFromCmd(cmdPath: string): string | null {
  if (process.platform !== 'win32' || !cmdPath.toLowerCase().endsWith('.cmd')) {
    return null;
  }

  try {
    const content = readFileSync(cmdPath, 'utf-8');
    // npm .cmd wrappers contain a line like:
    //   "%_prog%" "%dp0%\node_modules\@anthropic-ai\claude-code\cli.js" %*
    const match = content.match(/%dp0%\\([^\s"]+\.js)/);
    if (match) {
      const jsRelative = match[1].replace(/\\/g, '/');
      const jsAbsolute = join(dirname(cmdPath), jsRelative);
      if (existsSync(jsAbsolute)) {
        return jsAbsolute;
      }
    }
  } catch {
    // Can't read the .cmd — fall through
  }

  return null;
}

async function checkCommandAvailable(command: string): Promise<boolean> {
  const platform = process.platform;
  const lookup = platform === 'win32' ? 'where' : 'which';
  const result = await runProcess(lookup, [command], {
    timeout: 3000,
    shell: false,
  });
  return result.status === 0 && Boolean(result.stdout?.trim());
}

/**
 * Whether Windows setup asks for Git for Windows and Node.js.
 *
 * The bundled runtimes need neither: claude.exe is self-contained and, without
 * Git Bash, uses its PowerShell tool instead; codex-app-server.exe is a native
 * binary. Only a runtime the user installed themselves can: an npm install runs
 * on Node.js, and an older Claude may need Git Bash. So the checks apply with the
 * 'system' runtime preference only.
 */
function systemRuntimeToolsRequired(
  platform: NodeJS.Platform,
  preference: AgentRuntimePreference = readAgentRuntimePreference(),
): boolean {
  return platform === 'win32' && preference === 'system';
}

function recommendedEnvironmentAction(input: {
  gitRequired: boolean;
  gitInstalled: boolean;
  nodeRequired: boolean;
  nodeInstalled: boolean;
  restartRequired: boolean;
}): AgentEnvironmentStatus['recommendedAction'] {
  if (input.restartRequired) {
    return 'reload';
  }

  if (input.gitRequired && !input.gitInstalled) {
    return 'install-git';
  }

  if (input.nodeRequired && !input.nodeInstalled) {
    return 'install-node';
  }

  return null;
}

function uniquePaths(paths: Array<string | null | undefined>): string[] {
  return Array.from(new Set(paths.filter((value): value is string => Boolean(value))));
}

async function getCandidateClaudePaths(platform: SupportedPlatform): Promise<string[]> {
  const home = homedir();
  const candidates: string[] = [];
  const bundledRuntime = findBundledAgentRuntime('claude', { platform });
  const preference = readAgentRuntimePreference();

  if (preference === 'bundled' && bundledRuntime) {
    candidates.push(bundledRuntime.path);
  }

  const lookup = await runProcess(platform === 'win32' ? 'where' : 'which', ['claude'], {
    timeout: 3000,
    shell: false,
  });

  if (lookup.status === 0 && lookup.stdout) {
    let lookupLines = lookup.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (platform === 'win32') {
      // On Windows, `where` returns extensionless Unix shell shims (e.g. %APPDATA%\npm\claude)
      // alongside the usable .cmd/.exe variants. The extensionless files cannot be spawned by
      // Node.js and cause ENOENT errors — filter them out.
      lookupLines = lookupLines.filter(p => /\.(exe|cmd|bat)$/i.test(p));
    }
    candidates.push(...lookupLines);
  }

  if (platform === 'win32') {
    candidates.push(
      join(process.env.LOCALAPPDATA || '', 'Programs', 'Claude', 'claude.exe'),
      join(process.env.APPDATA || '', 'npm', 'claude.cmd'),
      join(process.env.USERPROFILE || '', '.claude', 'local', 'claude.exe'),
    );
  } else {
    candidates.push(
      join(home, '.claude', 'local', 'bin', 'claude'),
      join(home, '.local', 'bin', 'claude'),
      join(home, '.npm-global', 'bin', 'claude'),
      join(home, '.volta', 'bin', 'claude'),
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude',
    );
  }

  // When the user prefers system installs but none were found, append the bundled
  // runtime as a graceful last resort so Claude remains usable. The Settings page
  // exposes runtimeSource so users can see which path is actually in use.
  if (preference === 'system' && bundledRuntime) {
    candidates.push(bundledRuntime.path);
  }

  return uniquePaths(candidates);
}

async function checkWindowsPrereqs(): Promise<string[]> {
  if (process.platform !== 'win32') {
    return [];
  }

  const diagnostics: string[] = [];
  if (systemRuntimeToolsRequired(process.platform) && !(await checkCommandAvailable('git'))) {
    diagnostics.push('Git for Windows not detected. A system-installed Claude may require Git Bash.');
  }
  if (!(await checkCommandAvailable('powershell.exe'))) {
    diagnostics.push('PowerShell not detected. Ritemark cannot launch Claude install/login actions.');
  }

  return diagnostics;
}

async function getClaudeVersion(binaryPath: string): Promise<string | undefined> {
  try {
    // 15s allows for cold-start of the 217MB bundled Mach-O on first launch
    // (macOS Gatekeeper signature verification can spike on the very first
    // execution; subsequent runs cache and return in < 1s).
    const result = await runBinary(binaryPath, ['--version'], 15000);
    const stdout = result.stdout?.trim();
    if (!stdout) return undefined;
    // Happy path: clean exit + non-empty stdout.
    if (result.status === 0) return stdout;
    // Permissive recovery: some bundled binaries print a valid version then
    // exit non-zero on first run (env-related, harmless). If stdout matches
    // semver-prefix, trust it. Without this we'd label a working binary as
    // "broken" and surface the version string itself as a "repair needed"
    // error message — exactly the UX trap that broke the bundled Claude
    // Settings screen on cold start.
    if (/^\d+\.\d+\.\d+/.test(stdout)) return stdout;
  } catch {
    // optional
  }
  return undefined;
}

async function inspectClaudeBinary(platform: NodeJS.Platform = getCurrentPlatform()): Promise<ClaudeBinaryInspection> {
  if (!isSupportedPlatform(platform)) {
    return {
      installed: false,
      runnable: false,
      diagnostics: ['Claude bootstrap is currently supported on macOS and Windows 11.'],
    };
  }

  const diagnostics = await checkWindowsPrereqs();
  const candidatePaths = await getCandidateClaudePaths(platform);

  for (const candidate of candidatePaths) {
    if (!existsSync(candidate)) {
      continue;
    }

    const version = await getClaudeVersion(candidate);
    if (version) {
      // For the SDK's pathToClaudeCodeExecutable, we need the JS entry point,
      // not the .cmd wrapper (the SDK runs `node <path>`, not `shell .cmd`).
      const sdkPath = resolveJsEntryFromCmd(candidate) || candidate;
      const runtimeSource: ClaudeRuntimeSource = isBundledAgentRuntimePath(candidate) ? 'bundled' : 'system';
      if (runtimeSource === 'bundled') {
        const manifestVersion = readBundledRuntimeVersion(candidate);
        const runtimeSemver = version.match(/^([\d.]+)/)?.[1];
        if (manifestVersion && runtimeSemver && manifestVersion !== runtimeSemver) {
          console.warn(
            `[ritemark] Runtime drift: claude reports ${runtimeSemver} but manifest says ${manifestVersion} (${candidate})`,
          );
        }
      }
      return {
        installed: true,
        runnable: true,
        path: sdkPath,
        authCheckPath: candidate,
        version,
        runtimeSource,
        diagnostics: candidatePaths[0] !== candidate || sdkPath !== candidate || runtimeSource === 'bundled'
          ? [...diagnostics, `${runtimeSource === 'bundled' ? 'Using bundled Claude runtime' : 'Using detected Claude path'}: ${sdkPath}`]
          : diagnostics,
      };
    }

    let error: string | undefined;
    let isSpawnFailure = false;
    try {
      const result = await runBinary(candidate, ['--version'], 5000);
      if (result.error && 'code' in result.error && (result.error as NodeJS.ErrnoException).code === 'ENOENT') {
        // Binary file exists but Node.js cannot spawn it (e.g. Unix shim on Windows).
        // Skip and try the next candidate.
        isSpawnFailure = true;
      } else {
        error = result.stderr?.trim() || result.stdout?.trim() || 'Claude binary was detected but could not be started.';
      }
    } catch (err) {
      const errCode = err instanceof Error && 'code' in err ? (err as NodeJS.ErrnoException).code : undefined;
      if (errCode === 'ENOENT' || errCode === 'EINVAL' || err instanceof UnsafeWindowsShellArgError) {
        isSpawnFailure = true;
      } else {
        error = err instanceof Error ? err.message : String(err);
      }
    }

    if (isSpawnFailure) {
      diagnostics.push(`Skipped unspawnable path: ${candidate}`);
      continue;
    }

    return {
      installed: true,
      runnable: false,
      path: candidate,
      error,
      diagnostics: [...diagnostics, `Claude binary detected at ${candidate}`],
    };
  }

  return {
    installed: false,
    runnable: false,
    diagnostics,
  };
}

async function checkKeychainAuth(): Promise<boolean> {
  try {
    const result = await runProcess('security', ['find-generic-password', '-s', 'Claude Code-credentials'], {
      timeout: 3000,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

/** Replaced in tests (`setWindowsCredentialCheck`) so a test never reads the developer's own credentials file. */
let windowsCredentialCheck: () => Promise<boolean> = () => checkWindowsCredentialFile();

/** Local evidence only: Claude Code on Windows stores OAuth credentials in its config directory. */
async function checkWindowsCredentialFile(
  home = homedir(),
  configDir = process.env.CLAUDE_CONFIG_DIR,
  readCredentials: (file: string) => Promise<string> = (file) => readFile(file, 'utf8'),
): Promise<boolean> {
  try {
    const file = join(configDir?.trim() || join(home, '.claude'), '.credentials.json');
    const credentials = JSON.parse(await readCredentials(file));
    const oauth: unknown = credentials?.claudeAiOauth;
    // Check only field presence. Never access the token value or log file contents or parse errors.
    if (typeof oauth !== 'object' || oauth === null) return false;
    // A null or empty token is no sign-in (#1403 review); the value itself is only tested, never kept or logged
    const token: unknown = (oauth as Record<string, unknown>).accessToken;
    return typeof token === 'string' && token.trim().length > 0;
  } catch {
    return false;
  }
}

function parseClaudeAuthStatusJson(output: string): ClaudeAuthMethod | undefined {
  try {
    const status = JSON.parse(output) as ClaudeAuthStatusJson;
    if (status.loggedIn === false) {
      return null;
    }
    if (status.loggedIn === true) {
      return status.authMethod?.toLowerCase().includes('api')
        ? 'api-key'
        : 'claude-oauth';
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/**
 * Ask the CLI itself. A JSON answer counts even when the process then failed (a timed-out CLI that already printed
 * it); otherwise the answer says why it was unusable.
 */
async function checkClaudeAuthStatus(binaryPath: string): Promise<ClaudeAuthCheck> {
  const started = Date.now();
  let result: ProcessResult;
  try {
    result = await runBinary(binaryPath, ['auth', 'status', '--json'], authCheckTimeoutMs);
  } catch (error) {
    // runProcess throws only for invalid arguments; a failed spawn comes back in `result.error`.
    const code = (error as NodeJS.ErrnoException | undefined)?.code ?? 'unknown';
    return { unusable: { reason: `spawn-error:${code}`, status: null, elapsedMs: Date.now() - started, stdoutBytes: 0, stderrBytes: 0 } };
  }

  const parsed = parseClaudeAuthStatusJson(result.stdout ?? '');
  if (parsed !== undefined) {
    return { method: parsed };
  }
  const stderrParsed = parseClaudeAuthStatusJson(result.stderr ?? '');
  if (stderrParsed !== undefined) {
    return { method: stderrParsed };
  }

  const code = result.error?.code;
  return {
    unusable: {
      reason: code === 'ETIMEDOUT' ? 'timeout'
        : code === 'ENOBUFS' ? 'too-much-output'
        : result.error ? `spawn-error:${code ?? 'unknown'}`
        : 'no-json',
      status: result.status,
      elapsedMs: Date.now() - started,
      stdoutBytes: Buffer.byteLength(result.stdout ?? ''),
      stderrBytes: Buffer.byteLength(result.stderr ?? ''),
    },
  };
}

/** One line for the log and the diagnostics: the reason and the measurements, never the output. */
function describeUnusableAuthCheck(unusable: ClaudeAuthCheckUnusable): string {
  return `Claude's sign-in check gave no usable answer: ${unusable.reason} `
    + `(exit ${unusable.status ?? 'none'}, ${unusable.elapsedMs} ms, stdout ${unusable.stdoutBytes} bytes, stderr ${unusable.stderrBytes} bytes).`;
}

/**
 * Claude's sign-in method from what the probe found (Sprint 160, §2; #703, #541). Pure: the probe gathers the
 * evidence (`probeClaudeAuth`).
 *
 * 1. The CLI says signed in: its own method. A Claude.ai sign-in still wins over a saved key.
 * 2. The CLI says signed out: a key saved in Ritemark makes it `api-key` (#541); else signed out.
 * 3. The CLI gave no usable answer (the reason is logged):
 *    - on macOS, Claude Code's Keychain item, and on Windows its OAuth credentials file (#703; cmdkey's listing named
 *      its filter in its header, so it read as signed in on every PC), count as a Claude.ai sign-in, ahead of a saved
 *      key, so a person with a plan isn't billed on their API key without being told (the Development manager,
 *      16 November). This is local evidence only, since the CLI did not confirm the sign-in;
 *    - then a key saved in Ritemark: `api-key` (#541);
 *    - then `ANTHROPIC_API_KEY` in the environment, the weakest signal; else signed out.
 */
export function detectClaudeAuthMethod(evidence: ClaudeAuthEvidence): ClaudeAuthMethod {
  if ('method' in evidence.cli) {
    if (evidence.cli.method !== null) return evidence.cli.method;
    return evidence.keySaved ? 'api-key' : null;
  }
  if ((evidence.platform === 'darwin' && evidence.keychainSignedIn)
    || (evidence.platform === 'win32' && evidence.windowsCredentialsPresent)) {
    return 'claude-oauth';
  }
  if (evidence.keySaved) {
    return 'api-key';
  }
  if (evidence.envApiKey) {
    return 'api-key';
  }
  return null;
}

interface ClaudeAuthProbe {
  authMethod: ClaudeAuthMethod;
  keySaved: boolean;
  diagnostics: string[];
}

/** Gather the evidence for `detectClaudeAuthMethod`, and log what the decision fell back on. */
async function probeClaudeAuth(platform: NodeJS.Platform, binaryPath: string): Promise<ClaudeAuthProbe> {
  const [cli, key] = await Promise.all([checkClaudeAuthStatus(binaryPath), readAnthropicKeySaved()]);
  const diagnostics: string[] = key.diagnostic ? [key.diagnostic] : [];
  if ('unusable' in cli) {
    const line = describeUnusableAuthCheck(cli.unusable);
    console.warn(`[ritemark] ${line}`);
    diagnostics.push(line);
  }

  // Only after an unusable CLI answer; a local sign-in outranks a saved key, so it is read whether or not one is saved
  const needsLocalCheck = !('method' in cli);
  const keychainSignedIn = needsLocalCheck && platform === 'darwin' ? await keychainCheck() : undefined;
  const windowsCredentialsPresent = needsLocalCheck && platform === 'win32' ? await windowsCredentialCheck() : undefined;
  const authMethod = detectClaudeAuthMethod({
    platform,
    cli,
    keySaved: key.saved,
    keychainSignedIn,
    windowsCredentialsPresent,
    envApiKey: Boolean(process.env.ANTHROPIC_API_KEY),
  });
  if (keychainSignedIn && authMethod === 'claude-oauth') {
    const line = 'Claude counts as signed in from its macOS Keychain item, since its own check gave no usable answer.';
    console.warn(`[ritemark] ${line}`);
    diagnostics.push(line);
  }
  if (windowsCredentialsPresent && authMethod === 'claude-oauth') {
    const line = 'Claude counts as signed in from its Windows credentials file, since its own check gave no usable answer.';
    console.warn(`[ritemark] ${line}`);
    diagnostics.push(line);
  }
  return { authMethod, keySaved: key.saved, diagnostics };
}

export function deriveClaudeSetupStatus(input: ClaudeStatusInput): SetupStatus {
  const diagnostics = [...input.binary.diagnostics];
  let state: ClaudeSetupState;
  let repairAction: ClaudeRepairAction = null;
  let error: string | null = null;

  if (input.pendingReload && !input.binary.runnable) {
    state = 'broken-install';
    repairAction = 'reload';
    diagnostics.push(...input.pendingReloadDiagnostics);
    error = 'Claude was installed, but Ritemark needs a reload before it can use it.';
  } else if (!input.binary.installed) {
    state = 'not-installed';
    repairAction = 'install';
    error = null;
  } else if (!input.binary.runnable) {
    state = 'broken-install';
    repairAction = 'repair';
    error = input.binary.error ?? 'Claude was detected, but it could not be started.';
  } else if (input.authMethod === null) {
    state = input.loginInProgress ? 'auth-in-progress' : 'needs-auth';
    error = null;
  } else {
    state = 'ready';
    error = null;
  }

  if (input.binary.path) {
    diagnostics.unshift(`Binary: ${input.binary.path}`);
  }
  if (input.binary.version) {
    diagnostics.unshift(`Version: ${input.binary.version}`);
  }
  diagnostics.push(...(input.authDiagnostics ?? []));
  if (input.authMethod === 'claude-oauth' && input.keySaved) {
    diagnostics.push('Anthropic API key is configured, but Claude.ai credentials are active and take precedence.');
  }

  return {
    cliInstalled: input.binary.installed,
    runnable: input.binary.runnable,
    cliVersion: input.binary.version,
    binaryPath: input.binary.path,
    authCheckPath: input.binary.authCheckPath,
    authenticated: input.authMethod !== null,
    authMethod: input.authMethod,
    state,
    diagnostics,
    repairAction,
    error,
    runtimeSource: input.binary.runtimeSource,
  };
}

/**
 * The saved Anthropic key changed (SecretStorage's onDidChange, from this window or another, any writer; `extension.ts`
 * listens). The cached status is dropped, and a probe still running caches nothing, so the next check reads the key
 * again. No event: a save in Ritemark's own surfaces says 'settings-updated' itself, and an event here would end a
 * sign-in that still runs on Home or the welcome (a key makes Claude usable) or stop its polls.
 */
export function anthropicKeyChanged(): void {
  invalidateStatus();
}

/** Only `claudeLogin.ts`, the shared sign-in owner, calls this (Sprint 160, #696; `claudeLogin.test.ts` checks). */
export function setClaudeLoginInProgress(inProgress: boolean): void {
  claudeLoginInProgress = inProgress;
  invalidateStatus();
}

export function setClaudePendingReload(diagnostics: string[] = []): void {
  claudePendingReload = true;
  claudePendingReloadDiagnostics = diagnostics;
  invalidateStatus();
}

export function clearClaudePendingReload(): void {
  claudePendingReload = false;
  claudePendingReloadDiagnostics = [];
  invalidateStatus();
}

export function clearSetupCache(): void {
  invalidateStatus();
}

async function probeSetupStatus(epoch: number): Promise<SetupStatus> {
  const binary = await inspectClaudeBinary();
  // Not clearClaudePendingReload(): that would invalidate this very probe. A
  // probe overtaken by an invalidation leaves the flags to the newer one.
  if (binary.runnable && epoch === statusEpoch) {
    claudePendingReload = false;
    claudePendingReloadDiagnostics = [];
  }

  const authCheckPath = binary.authCheckPath;
  const auth = binary.runnable && authCheckPath ? await probeClaudeAuth(getCurrentPlatform(), authCheckPath) : null;
  return deriveClaudeSetupStatus({
    binary,
    authMethod: auth?.authMethod ?? null,
    keySaved: auth?.keySaved ?? false,
    authDiagnostics: auth?.diagnostics,
    loginInProgress: claudeLoginInProgress,
    pendingReload: claudePendingReload,
    pendingReloadDiagnostics: claudePendingReloadDiagnostics,
  });
}

function startSetupStatusProbe(): Promise<SetupStatus> {
  const epoch = statusEpoch;
  const promise = probeSetupStatus(epoch).then((status) => {
    // A probe that started before an invalidation must not replace newer state.
    if (epoch === statusEpoch) {
      cachedStatus = status;
      publishStatusRead(status);
    }
    return status;
  });
  const inflight = { epoch, promise };
  inflightStatus = inflight;
  const release = () => {
    if (inflightStatus === inflight) {
      inflightStatus = null;
    }
  };
  promise.then(release, release);
  return promise;
}

export async function getSetupStatus(options?: { refresh?: boolean }): Promise<SetupStatus> {
  if (!options?.refresh && cachedStatus) {
    return cachedStatus;
  }

  // A call made while a probe runs shares it, `refresh` included, unless the
  // status was invalidated after that probe started.
  if (inflightStatus && inflightStatus.epoch === statusEpoch) {
    return inflightStatus.promise;
  }

  return startSetupStatusProbe();
}

export async function getAgentEnvironmentStatus(options?: {
  refresh?: boolean;
  setupStatus?: SetupStatus;
}): Promise<AgentEnvironmentStatus> {
  const platform = getCurrentPlatform();
  const setupStatus = options?.setupStatus ?? await getSetupStatus({ refresh: options?.refresh });
  const gitInstalled = await checkCommandAvailable('git');
  const nodeInstalled = await checkCommandAvailable('node');
  const toolsRequired = systemRuntimeToolsRequired(platform);
  const powershellAvailable = platform === 'win32' ? await checkCommandAvailable('powershell.exe') : true;
  const restartRequired = setupStatus.repairAction === 'reload';
  const diagnostics: string[] = [];

  if (toolsRequired && !gitInstalled) {
    diagnostics.push('Git for Windows not detected.');
  }
  if (platform === 'win32' && !powershellAvailable) {
    diagnostics.push('PowerShell not detected.');
  }
  if (toolsRequired && !nodeInstalled) {
    diagnostics.push('Node.js not detected.');
  }
  if (restartRequired) {
    diagnostics.push('Reload Ritemark to refresh command paths after installation.');
  }

  return {
    platform,
    gitInstalled,
    nodeInstalled,
    gitRequired: toolsRequired,
    nodeRequired: toolsRequired,
    powershellAvailable,
    restartRequired,
    diagnostics,
    recommendedAction: recommendedEnvironmentAction({
      gitRequired: toolsRequired,
      gitInstalled,
      nodeRequired: toolsRequired,
      nodeInstalled,
      restartRequired,
    }),
  };
}

/**
 * Check whether `winget` is available (Windows 11 ships with it).
 * Used to decide whether we can automate Git/Node installs.
 */
export async function checkWingetAvailable(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  return checkCommandAvailable('winget');
}

/**
 * Unified onboarding status — detects ALL dependencies at once.
 * Used by the OnboardingWizard to show a single checklist.
 */
export async function getOnboardingStatus(options?: {
  setupStatus?: SetupStatus;
  hasOpenAiKey?: boolean;
  hasAnthropicKey?: boolean;
  codexCliInstalled?: boolean;
  codexCliAuthenticated?: boolean;
}): Promise<OnboardingStatus> {
  const platform = getCurrentPlatform() as 'win32' | 'darwin';
  const setupStatus = options?.setupStatus ?? await getSetupStatus({ refresh: true });

  const gitInstalled = await checkCommandAvailable('git');
  const nodeInstalled = await checkCommandAvailable('node');
  const toolsRequired = systemRuntimeToolsRequired(platform);
  const wingetAvailable = platform === 'win32' ? await checkCommandAvailable('winget') : false;

  const claudeCliInstalled = setupStatus.cliInstalled && setupStatus.runnable;
  const claudeCliAuthenticated = claudeCliInstalled && setupStatus.authenticated;

  // Codex status is passed in from the caller (CodexManager is async + heavier)
  const codexCliInstalled = options?.codexCliInstalled ?? false;
  const codexCliAuthenticated = options?.codexCliAuthenticated ?? false;

  const hasOpenAiKey = options?.hasOpenAiKey ?? false;
  const hasAnthropicKey = options?.hasAnthropicKey ?? (await readAnthropicKeySaved()).saved;

  // Any agent is ready if at least one path is fully usable
  const claudeReady = claudeCliAuthenticated;
  const codexReady = codexCliInstalled && codexCliAuthenticated;
  const ritemarkAgentReady = hasOpenAiKey;
  const anyAgentReady = claudeReady || codexReady || ritemarkAgentReady;

  return {
    platform,
    wingetAvailable,
    gitInstalled,
    nodeInstalled,
    gitRequired: toolsRequired,
    nodeRequired: toolsRequired,
    claudeCliInstalled,
    claudeCliAuthenticated,
    codexCliInstalled,
    codexCliAuthenticated,
    hasOpenAiKey,
    hasAnthropicKey,
    anyAgentReady,
  };
}

export const __testOnly = {
  deriveClaudeSetupStatus,
  recommendedEnvironmentAction,
  systemRuntimeToolsRequired,
  parseClaudeAuthStatusJson,
  checkClaudeAuthStatus,
  checkWindowsCredentialFile,
  describeUnusableAuthCheck,
  /** Replace the macOS Keychain check; `null` restores the real one. */
  /** Replace the Windows credentials-file check; `null` restores the real one. */
  setWindowsCredentialCheck(check: (() => Promise<boolean>) | null): void {
    windowsCredentialCheck = check ?? (() => checkWindowsCredentialFile());
  },
  setKeychainCheck(check: (() => Promise<boolean>) | null): void {
    keychainCheck = check ?? checkKeychainAuth;
    invalidateStatus();
  },
  /** Replace the sign-in check's time limit; `null` restores the real one. */
  setAuthCheckTimeout(ms: number | null): void {
    authCheckTimeoutMs = ms ?? AUTH_CHECK_TIMEOUT_MS;
    invalidateStatus();
  },
};
