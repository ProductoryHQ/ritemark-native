import type { AgentId, SetupStatus } from '../agent/types';
import type { ClaudeLoginOptions, ClaudeLoginStartResult } from '../agent/claudeLogin';
import { waitForCodexSignIn, type CodexSignInWait, type LoginPollEnd } from '../codex/codexStatusEvents';
import type { ReadinessChange } from './readinessHub';

export type SignInOutcome = 'ready' | 'stopped' | 'failed' | 'timed-out' | 'could-not-start';

type ClaudeSetup = Pick<SetupStatus, 'runnable' | 'authCheckPath' | 'authenticated'>;
type Phase = 'starting' | 'waiting';

export interface RuntimeSignInDependencies {
  onDidChangeReadiness(listener: (change: ReadinessChange) => void): { dispose(): void };
  claudeSetup(): Promise<ClaudeSetup>;
  beginClaude(binaryPath: string, callbacks: ClaudeLoginOptions): ClaudeLoginStartResult;
  cancelClaude(): boolean;
  startCodex(onStatus: (state: string) => void, onEnd: (end: LoginPollEnd) => void): Promise<string | null>;
  stopCodex(): Promise<void>;
  /** Reads the current answer, after any login-triggered runtime restart. */
  readCodex(afterLogin: boolean): Promise<boolean>;
  openPage(page: string): Promise<boolean>;
  openSettings(ai: AgentId): Promise<void>;
}

interface SignInOptions {
  /** A composer send can wait for a sign-in that another surface started. */
  joinExisting?: boolean;
  /** The AI column can explicitly switch accounts, even when the current credentials read ready. */
  switchAccount?: boolean;
  /** The column presents its own install or repair state. */
  fallbackToSettings?: boolean;
  reportBrowserOpenFailure?: boolean;
  /** Composer-only Settings attempt. Its answer is sampled when that sheet closes. */
  waitForSettings?: (signal: AbortSignal) => Promise<boolean>;
  claudeSetup?: () => Promise<ClaudeSetup>;
  onClaudeStarted?(result: ClaudeLoginStartResult): void;
  onClaudeUrl?(url: string): void;
  onError?(error: unknown): void;
  onWaiting?(): void;
}

export interface SignInAttempt {
  readonly phase: Phase;
  readonly page: string | null;
  /** The browser or Settings has opened, or the attempt ended before it could launch. */
  readonly launched: Promise<void>;
  readonly outcome: Promise<SignInOutcome>;
  reopenPage(): Promise<boolean>;
  cancel(): Promise<void>;
}

interface RunningSignIn extends SignInAttempt {
  settle(outcome: SignInOutcome): void;
}

/** One sign-in per AI in this window, shared by Home and the AI column. */
export class RuntimeSignIn {
  private readonly running = new Map<AgentId, RunningSignIn>();
  private readonly listeners = new Set<(ai: AgentId, phase: Phase | null) => void>();

  constructor(private readonly deps: RuntimeSignInDependencies) {}

  getAttempt(ai: AgentId): SignInAttempt | undefined {
    return this.running.get(ai);
  }

  get firstRunningAi(): AgentId | undefined {
    return this.running.keys().next().value;
  }

  onDidChange(listener: (ai: AgentId, phase: Phase | null) => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  }

  private announce(ai: AgentId, phase: Phase | null): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(ai, phase);
      } catch (error) {
        console.error('[ritemark] A sign-in listener failed:', error);
      }
    }
  }

  /** A duplicate press starts nothing. Callers can opt in to sharing its result. */
  start(ai: AgentId, options: SignInOptions = {}): SignInAttempt | undefined {
    const existing = this.running.get(ai);
    if (existing) return options.joinExisting ? existing : undefined;

    let phase: Phase = 'starting';
    let page: string | null = null;
    let wait: CodexSignInWait | undefined;
    let codexStarted = false;
    let codexStarting: Promise<string | null> | undefined;
    let checkingCodex = false;
    let stopping = false;
    const settings = options.waitForSettings ? new AbortController() : undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let wakeRetry: (() => void) | undefined;
    let finish!: (outcome: SignInOutcome) => void;
    const outcome = new Promise<SignInOutcome>((resolve) => { finish = resolve; });
    const current = () => this.running.get(ai) === running && !stopping;
    const settle = (result: SignInOutcome) => {
      if (this.running.get(ai) !== running) return;
      this.running.delete(ai);
      settings?.abort();
      subscription?.dispose();
      wait?.cancel();
      if (retry) clearTimeout(retry);
      wakeRetry?.();
      finish(result);
      this.announce(ai, null);
    };
    const running: RunningSignIn = {
      get phase() { return phase; },
      get page() { return page; },
      get launched() { return launched; },
      outcome,
      settle,
      reopenPage: async () => current() && page !== null && this.deps.openPage(page).catch(() => false),
      cancel: () => cancel(),
    };
    this.running.set(ai, running);

    const waiting = () => {
      phase = 'waiting';
      options.onWaiting?.();
      this.announce(ai, phase);
    };
    const toSettings = async () => {
      if (options.fallbackToSettings === false) return settle('could-not-start');
      await this.deps.openSettings(ai);
      settle('stopped');
    };
    const confirmCodex = async () => {
      if (!current() || checkingCodex) return;
      checkingCodex = true;
      if (await this.deps.readCodex(true).catch(() => false)) {
        if (current()) settle('ready');
        return;
      }
      if (!current()) return;
      // A login can finish while the runtime is refreshing its account. Home allowed one more read after 1.5 s.
      await new Promise<void>((resolve) => {
        wakeRetry = resolve;
        retry = setTimeout(resolve, 1500);
      });
      if (!current()) return;
      const ready = await this.deps.readCodex(true).catch(() => false);
      if (current()) settle(ready ? 'ready' : 'failed');
    };
    const subscription = this.deps.onDidChangeReadiness(({ ai: changed, readiness }) => {
      if (!current() || changed !== ai || !readiness.usable) return;
      if (ai === 'codex') {
        if (codexStarted && !options.switchAccount) void confirmCodex();
      } else if (ai === 'claude-code' && (!options.switchAccount || (phase === 'waiting' && readiness.how === 'plan'))) {
        // Ignore the synchronous onCancel callback while clearing the local login.
        stopping = true;
        this.deps.cancelClaude();
        settle('ready');
      }
    });
    const cancel = async (result: 'stopped' | 'could-not-start' = 'stopped') => {
      if (!current()) return;
      stopping = true;
      if (ai === 'claude-code') this.deps.cancelClaude();
      if (ai === 'codex') {
        // Keep the guard until a login that was still opening has also been stopped.
        if (codexStarting) {
          await codexStarting.catch(() => null);
          await this.deps.stopCodex().catch(() => undefined);
        }
      }
      settle(result);
    };
    const launch = async () => {
      if (!current()) return;
      if (ai === 'gemini' || ai === 'opencode') {
        if (!options.waitForSettings || !settings) return toSettings();
        waiting();
        const ready = await options.waitForSettings(settings.signal);
        if (current()) settle(ready ? 'ready' : 'stopped');
        return;
      }
      if (ai === 'claude-code') {
        const status = await (options.claudeSetup ?? this.deps.claudeSetup)().catch(() => null);
        if (!current()) return;
        if (!status?.runnable || !status.authCheckPath) return toSettings();
        if (status.authenticated && !options.switchAccount) return settle('ready');
        waiting();
        let launching = true;
        const started = this.deps.beginClaude(status.authCheckPath, {
          replayUrl: !options.onClaudeUrl,
          onUrl: (url) => {
            if (!current()) return;
            page = url;
            options.onClaudeUrl?.(url);
          },
          onComplete: () => { if (current()) settle('ready'); },
          onError: (error) => {
            if (!current()) return;
            options.onError?.(error);
            if (!launching) settle('failed');
          },
          onTimeout: () => { if (current()) settle('timed-out'); },
          onCancel: () => { if (current()) settle('stopped'); },
        });
        launching = false;
        if (started === 'failed-to-start') return settle('could-not-start');
        options.onClaudeStarted?.(started);
        return;
      }
      if (!options.switchAccount) {
        const ready = await this.deps.readCodex(false).catch(() => false);
        if (!current()) return;
        if (ready) return settle('ready');
      }
      let pollReady = false;
      wait = waitForCodexSignIn((result) => {
        if (!current()) return;
        if (result !== 'ready') return settle(result);
        pollReady = true;
        if (codexStarted) void confirmCodex();
      });
      codexStarting = this.deps.startCodex(wait.onStatus, wait.onEnd);
      page = await codexStarting;
      if (!current()) return;
      if (!page) return toSettings();
      codexStarted = true;
      if (pollReady) void confirmCodex();
      wait.arm();
      const opened = await this.deps.openPage(page);
      if (!current()) return;
      if (!opened) return cancel(options.reportBrowserOpenFailure ? 'could-not-start' : 'stopped');
      waiting();
    };
    const launched = Promise.resolve().then(launch).catch(async (error: unknown) => {
      if (!current()) return;
      options.onError?.(error);
      if (ai === 'codex' && codexStarted) {
        stopping = true;
        await this.deps.stopCodex().catch(() => undefined);
      }
      settle('could-not-start');
    });
    this.announce(ai, phase);
    return running;
  }

  async cancel(ai: AgentId): Promise<boolean> {
    const attempt = this.running.get(ai);
    if (!attempt) return false;
    await attempt.cancel();
    return true;
  }

  dispose(): void {
    for (const attempt of this.running.values()) attempt.settle('stopped');
    this.listeners.clear();
  }
}
