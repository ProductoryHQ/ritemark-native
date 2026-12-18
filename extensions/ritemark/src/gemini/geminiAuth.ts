/**
 * Signing in to Gemini and out again (Sprint 180 R3, PR 4). vscode-free.
 *
 * Google's agent does the sign-in itself: `authenticate('oauth-personal')` makes agy open the person's browser and take
 * Google's callback. Ritemark never sees a link, a code or a token. It sets no `BROWSER` helper, reads none of the
 * sign-in agy stores, opens none of agy's own files, and calls no Google endpoint.
 *
 * Whether the person is signed in is learned only from agy's own answer. `session/new` answers when signed in and
 * fails with -32000 (`ACP_ERROR.authRequired`) when not (live check E1, 4 December 2026: once signed in, later runs
 * start signed in with no browser). The plan's name comes from the answer to `authenticate`
 * (`_meta.antigravity.tier.name`, e.g. "Google AI Pro").
 *
 * Every call runs on its own short-lived agy process, started from the same checked copy as the runtime (`checkAgy`:
 * signature, then `initialize`), and closed afterwards. A sign-in or sign-out changes what a running agy knows, so the
 * runtime is told (`onSignInChange`) and starts its agent again for the next turn.
 */

import { execFile } from 'child_process';
import * as os from 'os';
import type { AuthenticateResponse, InitializeResponse, NewSessionResponse } from '@agentclientprotocol/sdk';
import { ACP_ERROR, AcpClient, acpErrorCode } from '../acp/acpClient';
import type { AcpAgentBinary } from '../acp/acpProfile';
import { AGY_PERSONAL_SIGN_IN } from './agyBinary';
import { noticeAccepted } from './notice';

import type { GeminiSignInState } from './geminiSettingsTypes';

export type { GeminiSignInState } from './geminiSettingsTypes';

/** What sign-out did. `unsupported`: this agy offers no logout, so the person signs out in Google's own app. */
export type GeminiSignOutResult = { ok: true } | { ok: false; reason: 'unsupported' | 'failed'; message: string };

/** The slice of `AcpClient` sign-in uses (a fake in tests). */
export interface AuthClient {
  initialize(): Promise<InitializeResponse>;
  getAuthMethods(): Array<{ id: string }>;
  authenticate(methodId: string): Promise<AuthenticateResponse>;
  supportsLogout(): boolean;
  logout(): Promise<boolean>;
  newSession(cwd: string, mcpServers?: unknown[]): Promise<NewSessionResponse>;
  dispose(): void;
}

export interface GeminiAuthOptions {
  /** Find and check agy (the runtime's locator, so the same accepted copy). */
  locate: () => Promise<AcpAgentBinary>;
  /** Whether the person has accepted today's notice (`noticeAccepted` over the stored version). */
  acceptedNotice: () => unknown;
  /** How Ritemark names itself at `initialize` (R3). */
  clientInfo: { name: string; version: string };
  /** Tell the runtime its agent must start again (a sign-in or sign-out happened). */
  onSignInChange?: () => void;
  /** How long a sign-in may wait for the browser before it is given up. */
  signInTimeoutMs?: number;
  /** How long a check may take before its agy is stopped (offline, or Google slow). */
  checkTimeoutMs?: number;
  /** The folder a check's throwaway session is opened in. */
  checkFolder?: () => string;
  /**
   * Remove the conversation a check opened from agy's own saved list (`agy conversations clean --yes <id>`): each check
   * otherwise leaves an untitled conversation in Antigravity's history (review round 1, finding 6; seen live). Only the
   * id this check made; a failure is ignored. Injected for tests.
   */
  forgetSession?: (binary: Extract<AcpAgentBinary, { ok: true }>, sessionId: string) => Promise<void>;
  /** Injected for tests. */
  makeClient?: (binary: Extract<AcpAgentBinary, { ok: true }>, clientInfo: { name: string; version: string }) => AuthClient;
}

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const CHECK_TIMEOUT_MS = 20_000;

/**
 * The sentences a person sees (review round 1, finding 3). agy's own error text never crosses into Ritemark's state or
 * the page: it could carry a sign-in link agy couldn't open, or an account address.
 */
export const GEMINI_AUTH_WORDS = {
  checkFailed: "Ritemark couldn't reach Google's agent.",
  checkTimedOut: "Google's agent didn't answer. Check the connection and try again.",
  signInFailed: "Sign-in didn't finish.",
  signInTimedOut: 'The sign-in took too long. Try again.',
  noPersonalSignIn: "This version of Google's agent doesn't offer the Google sign-in Ritemark uses.",
  signOutFailed: "Sign-out didn't finish.",
  signOutUnsupported: "This version of Google's agent can't sign out from Ritemark. Sign out in Google's Antigravity app.",
} as const;

/** Rejects with `code: 'timeout'` after `ms`, unless `work` settles first; `onTimeout` stops what was waiting. */
function within<T>(work: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout();
        reject(Object.assign(new Error('timeout'), { code: 'timeout' }));
      }, ms);
    }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

/** An id shaped as agy's conversation ids (a UUID, 8-4-4-4-12): the only thing a check passes to `conversations clean`. */
export function isAgyConversationId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

/** agy's own command for its saved conversations, for the one a check opened; never longer than 15 s. */
function defaultForgetSession(binary: Extract<AcpAgentBinary, { ok: true }>, sessionId: string): Promise<void> {
  // Only an id shaped as agy's own (a UUID), and after `--`, so nothing can read as a flag (review round 2, nit a)
  if (!isAgyConversationId(sessionId)) return Promise.resolve();
  return new Promise((resolve) => {
    execFile(binary.path, ['conversations', 'clean', '--yes', '--', sessionId], {
      cwd: os.tmpdir(),
      env: { ...process.env, ...(binary.env ?? {}) },
      timeout: 15_000,
      windowsHide: true,
    }, () => resolve());
  });
}

const isTimeout = (error: unknown) => (error as { code?: unknown } | null)?.code === 'timeout';

/** The plan's name agy returns at sign-in (E1): `_meta.antigravity.tier.name`. */
export function planOf(response: AuthenticateResponse | undefined): string | undefined {
  const meta = (response as { _meta?: { antigravity?: { tier?: { name?: unknown } } } } | undefined)?._meta;
  const name = meta?.antigravity?.tier?.name;
  return typeof name === 'string' && name.trim() ? name.trim() : undefined;
}

function defaultClient(binary: Extract<AcpAgentBinary, { ok: true }>, clientInfo: { name: string; version: string }): AuthClient {
  return new AcpClient({
    command: binary.path,
    args: binary.args ?? ['acp'],
    cwd: os.tmpdir(),
    env: { ...process.env, ...(binary.env ?? {}) },
    advertiseFs: { readTextFile: false, writeTextFile: false },
    clientInfo,
    handlers: {
      // A sign-in or check runs no tools; anything agy asks is refused
      requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
      sessionUpdate: () => {},
      readTextFile: async () => ({ content: '' }),
      writeTextFile: async () => ({}),
    },
  });
}

export class GeminiAuth {
  private _state: GeminiSignInState = { state: 'checking' };
  private _plan: string | undefined;
  private readonly _listeners = new Set<(state: GeminiSignInState) => void>();
  /** The sign-in under way: claimed before its first await, so a second click joins it (finding 2). */
  private _signIn: { client: AuthClient | null; cancelled: boolean; signOuts: number; done: Promise<GeminiSignInState> } | null = null;
  /** The one check under way, shared by every caller (finding 1). */
  private _check: { client: AuthClient | null; stopped: boolean; done: Promise<GeminiSignInState> } | null = null;
  private _checks = 0;
  private _disposed = false;
  private _canSignOut: boolean | null = null;
  /** Goes up on each sign-out; a sign-in begun before it never runs its follow-up check (review round 2, nit b). */
  private _signOuts = 0;

  constructor(private readonly options: GeminiAuthOptions) {}

  state(): GeminiSignInState {
    return this._state;
  }

  /** Whether this agy offers `logout`, as its last `initialize` said; null before Ritemark has asked. */
  canSignOut(): boolean | null {
    return this._canSignOut;
  }

  onDidChange(listener: (state: GeminiSignInState) => void): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  private set(next: GeminiSignInState): GeminiSignInState {
    this._state = next;
    for (const listener of this._listeners) listener(next);
    return next;
  }

  private async client(): Promise<{ client: AuthClient; binary: Extract<AcpAgentBinary, { ok: true }> } | { problem: GeminiSignInState }> {
    const binary = await this.options.locate();
    if (!binary.ok) return { problem: { state: binary.refused ? 'refused' : 'not-installed', message: binary.message, ...(binary.getAgent ? { getAgent: true as const } : {}) } };
    const make = this.options.makeClient ?? defaultClient;
    return { client: make(binary, this.options.clientInfo), binary };
  }

  /**
   * Ask agy whether the person is signed in: a throwaway `session/new` answers (signed in) or fails with -32000 (signed
   * out). Never starts a sign-in. A check overtaken by a sign-in, or by a later check, leaves the state alone.
   */
  check(): Promise<GeminiSignInState> {
    if (this._signIn) return Promise.resolve(this._state);
    if (this._check) return this._check.done;
    const run = { client: null as AuthClient | null, stopped: false, done: Promise.resolve(this._state) };
    this._check = run;
    run.done = this.runCheck(run).finally(() => { if (this._check === run) this._check = null; });
    return run.done;
  }

  private async runCheck(run: { client: AuthClient | null; stopped: boolean }): Promise<GeminiSignInState> {
    const check = ++this._checks;
    const found = await this.client();
    const current = () => check === this._checks && !this._signIn && !run.stopped && !this._disposed;
    if ('problem' in found) return current() ? this.set(found.problem) : this._state;
    const { client, binary } = found;
    run.client = client;
    let opened: string | null = null;
    if (run.stopped) {
      client.dispose();
      return this._state;
    }
    let next: GeminiSignInState;
    try {
      await within((async () => {
        await client.initialize();
        this._canSignOut = client.supportsLogout();
        opened = (await client.newSession(this.options.checkFolder?.() ?? os.tmpdir(), [])).sessionId;
      })(), this.options.checkTimeoutMs ?? CHECK_TIMEOUT_MS, () => client.dispose());
      next = { state: 'signed-in', ...(this._plan ? { plan: this._plan } : {}) };
    } catch (error) {
      next = isTimeout(error) ? { state: 'failed', message: GEMINI_AUTH_WORDS.checkTimedOut }
        : acpErrorCode(error) === ACP_ERROR.authRequired ? { state: 'signed-out' }
        : { state: 'failed', message: GEMINI_AUTH_WORDS.checkFailed };
    } finally {
      client.dispose();
    }
    if (opened) await (this.options.forgetSession ?? defaultForgetSession)(binary, opened);
    return current() ? this.set(next) : this._state;
  }

  /** Stop the check under way, if any: its agy is stopped and it changes nothing. */
  /**
   * #1286: ask again now, never joining a check already under way: that one may have read an old path to agy. A
   * sign-in under way keeps its own answer, as in `check`.
   */
  recheck(): Promise<GeminiSignInState> {
    if (!this._signIn) this.stopCheck();
    return this.check();
  }

  private stopCheck(): void {
    const run = this._check;
    if (!run) return;
    run.stopped = true;
    run.client?.dispose();
    this._check = null;
  }

  /**
   * Google's sign-in, in the person's browser, through agy. Refused until the person has accepted today's notice (R9).
   * Settles as signed in (with the plan), cancelled (the person closed it, agy's -32800, or `cancelSignIn`), or failed
   * (agy refused, or nothing happened for ten minutes).
   */
  signIn(): Promise<GeminiSignInState> {
    if (!noticeAccepted(this.options.acceptedNotice())) {
      return Promise.reject(new Error('The Gemini notice must be accepted before signing in.'));
    }
    if (this._signIn) return this._signIn.done;
    // Claimed here, before any await: a second click gets this same sign-in (finding 2)
    const attempt = { client: null as AuthClient | null, cancelled: false, signOuts: this._signOuts, done: Promise.resolve(this._state) };
    this._signIn = attempt;
    this.stopCheck();
    this._checks++;
    attempt.done = this.runSignIn(attempt).then(async (result) => {
      // A cancelled sign-in says nothing about the sign-in agy already had: ask it (finding 5), unless a sign-out came
      if (result.state !== 'cancelled' || this._disposed || attempt.signOuts !== this._signOuts) return result;
      return this.check();
    });
    return attempt.done;
  }

  private async runSignIn(attempt: { client: AuthClient | null; cancelled: boolean; signOuts: number }): Promise<GeminiSignInState> {
    try {
      this.set({ state: 'signing-in' });
      const found = await this.client();
      if ('problem' in found) return this.set(found.problem);
      attempt.client = found.client;
      if (attempt.cancelled) return this.set({ state: 'cancelled' });
      await attempt.client.initialize();
      this._canSignOut = attempt.client.supportsLogout();
      if (!attempt.client.getAuthMethods().some((method) => method.id === AGY_PERSONAL_SIGN_IN)) {
        return this.set({ state: 'failed', message: GEMINI_AUTH_WORDS.noPersonalSignIn });
      }
      const client = attempt.client;
      const response = await within(client.authenticate(AGY_PERSONAL_SIGN_IN), this.options.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS, () => client.dispose());
      this._plan = planOf(response);
      this.options.onSignInChange?.();
      return this.set({ state: 'signed-in', ...(this._plan ? { plan: this._plan } : {}) });
    } catch (error) {
      // A sign-out stopped this sign-in: the sign-out's state stands
      if (attempt.signOuts !== this._signOuts) return this._state;
      if (attempt.cancelled || acpErrorCode(error) === ACP_ERROR.authCancelled) return this.set({ state: 'cancelled' });
      return this.set({ state: 'failed', message: isTimeout(error) ? GEMINI_AUTH_WORDS.signInTimedOut : GEMINI_AUTH_WORDS.signInFailed });
    } finally {
      if (this._signIn === attempt) this._signIn = null;
      attempt.client?.dispose();
    }
  }

  /** Stop waiting for the browser: agy is stopped, and the sign-in settles as cancelled. */
  cancelSignIn(): void {
    const attempt = this._signIn;
    if (!attempt) return;
    attempt.cancelled = true;
    attempt.client?.dispose();
  }

  /** Sign out through agy's own `logout`. When this agy offers none, nothing is sent and the person is told where to sign out. */
  async signOut(): Promise<GeminiSignOutResult> {
    // A sign-out wins over a sign-in or check under way: neither may set its state after this (review round 2, nit b)
    this._signOuts++;
    this.cancelSignIn();
    this.stopCheck();
    this._checks++;
    return this.runSignOut();
  }

  private async runSignOut(): Promise<GeminiSignOutResult> {
    const found = await this.client();
    if ('problem' in found) return { ok: false, reason: 'failed', message: found.problem.state === 'not-installed' || found.problem.state === 'refused' ? found.problem.message : GEMINI_AUTH_WORDS.signOutFailed };
    const { client } = found;
    try {
      await client.initialize();
      this._canSignOut = client.supportsLogout();
      if (!client.supportsLogout()) {
        return { ok: false, reason: 'unsupported', message: GEMINI_AUTH_WORDS.signOutUnsupported };
      }
      await client.logout();
      this._plan = undefined;
      this._checks++;
      this.options.onSignInChange?.();
      this.set({ state: 'signed-out' });
      return { ok: true };
    } catch {
      return { ok: false, reason: 'failed', message: GEMINI_AUTH_WORDS.signOutFailed };
    } finally {
      client.dispose();
    }
  }

  dispose(): void {
    this._disposed = true;
    this.cancelSignIn();
    this.stopCheck();
    this._listeners.clear();
  }
}
