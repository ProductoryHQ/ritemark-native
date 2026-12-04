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

import * as os from 'os';
import type { AuthenticateResponse, InitializeResponse, NewSessionResponse } from '@agentclientprotocol/sdk';
import { ACP_ERROR, AcpClient, acpErrorCode } from '../acp/acpClient';
import type { AcpAgentBinary } from '../acp/acpProfile';
import { AGY_PERSONAL_SIGN_IN } from './agyBinary';
import { noticeAccepted } from './notice';

export type GeminiSignInState =
  | { state: 'checking' }
  | { state: 'not-installed'; message: string }
  | { state: 'signed-out' }
  | { state: 'signing-in' }
  | { state: 'signed-in'; plan?: string }
  | { state: 'cancelled' }
  | { state: 'failed'; message: string };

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
  /** The folder a check's throwaway session is opened in. */
  checkFolder?: () => string;
  /** Injected for tests. */
  makeClient?: (binary: Extract<AcpAgentBinary, { ok: true }>, clientInfo: { name: string; version: string }) => AuthClient;
}

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;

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
  private _signIn: { client: AuthClient; cancelled: boolean } | null = null;
  private _checks = 0;

  constructor(private readonly options: GeminiAuthOptions) {}

  state(): GeminiSignInState {
    return this._state;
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

  private async client(): Promise<{ client: AuthClient } | { problem: GeminiSignInState }> {
    const binary = await this.options.locate();
    if (!binary.ok) return { problem: { state: 'not-installed', message: binary.message } };
    const make = this.options.makeClient ?? defaultClient;
    return { client: make(binary, this.options.clientInfo) };
  }

  /**
   * Ask agy whether the person is signed in: a throwaway `session/new` answers (signed in) or fails with -32000 (signed
   * out). Never starts a sign-in. A check overtaken by a sign-in, or by a later check, leaves the state alone.
   */
  async check(): Promise<GeminiSignInState> {
    if (this._signIn) return this._state;
    const check = ++this._checks;
    const found = await this.client();
    if ('problem' in found) return check === this._checks && !this._signIn ? this.set(found.problem) : this._state;
    const { client } = found;
    let next: GeminiSignInState;
    try {
      await client.initialize();
      await client.newSession(this.options.checkFolder?.() ?? os.tmpdir(), []);
      next = { state: 'signed-in', ...(this._plan ? { plan: this._plan } : {}) };
    } catch (error) {
      next = acpErrorCode(error) === ACP_ERROR.authRequired
        ? { state: 'signed-out' }
        : { state: 'failed', message: error instanceof Error ? error.message : String(error) };
    } finally {
      client.dispose();
    }
    return check === this._checks && !this._signIn ? this.set(next) : this._state;
  }

  /**
   * Google's sign-in, in the person's browser, through agy. Refused until the person has accepted today's notice (R9).
   * Settles as signed in (with the plan), cancelled (the person closed it, agy's -32800, or `cancelSignIn`), or failed
   * (agy refused, or nothing happened for ten minutes).
   */
  async signIn(): Promise<GeminiSignInState> {
    if (!noticeAccepted(this.options.acceptedNotice())) {
      throw new Error('The Gemini notice must be accepted before signing in.');
    }
    if (this._signIn) return this._state;
    const found = await this.client();
    if ('problem' in found) return this.set(found.problem);
    const attempt = { client: found.client, cancelled: false };
    this._signIn = attempt;
    this._checks++;
    this.set({ state: 'signing-in' });
    let timer: NodeJS.Timeout | undefined;
    try {
      await attempt.client.initialize();
      if (!attempt.client.getAuthMethods().some((method) => method.id === AGY_PERSONAL_SIGN_IN)) {
        return this.set({ state: 'failed', message: "This version of Google's agent doesn't offer the Google sign-in Ritemark uses." });
      }
      const response = await Promise.race([
        attempt.client.authenticate(AGY_PERSONAL_SIGN_IN),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'timeout' })), this.options.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS);
        }),
      ]);
      this._plan = planOf(response);
      this.options.onSignInChange?.();
      return this.set({ state: 'signed-in', ...(this._plan ? { plan: this._plan } : {}) });
    } catch (error) {
      if (attempt.cancelled || acpErrorCode(error) === ACP_ERROR.authCancelled) return this.set({ state: 'cancelled' });
      if ((error as { code?: unknown })?.code === 'timeout') {
        return this.set({ state: 'failed', message: 'The sign-in took too long. Try again.' });
      }
      return this.set({ state: 'failed', message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (timer) clearTimeout(timer);
      if (this._signIn === attempt) this._signIn = null;
      attempt.client.dispose();
    }
  }

  /** Stop waiting for the browser: agy is stopped, and the sign-in settles as cancelled. */
  cancelSignIn(): void {
    const attempt = this._signIn;
    if (!attempt) return;
    attempt.cancelled = true;
    attempt.client.dispose();
  }

  /** Sign out through agy's own `logout`. When this agy offers none, nothing is sent and the person is told where to sign out. */
  async signOut(): Promise<GeminiSignOutResult> {
    this.cancelSignIn();
    const found = await this.client();
    if ('problem' in found) return { ok: false, reason: 'failed', message: found.problem.state === 'not-installed' ? found.problem.message : 'Sign-out failed.' };
    const { client } = found;
    try {
      await client.initialize();
      if (!client.supportsLogout()) {
        return { ok: false, reason: 'unsupported', message: "This version of Google's agent can't sign out from Ritemark. Sign out in Google's Antigravity app." };
      }
      await client.logout();
      this._plan = undefined;
      this._checks++;
      this.options.onSignInChange?.();
      this.set({ state: 'signed-out' });
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
    } finally {
      client.dispose();
    }
  }

  dispose(): void {
    this.cancelSignIn();
    this._listeners.clear();
  }
}
