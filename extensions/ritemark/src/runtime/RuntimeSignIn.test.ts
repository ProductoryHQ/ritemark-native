import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentId } from '../agent/types';
import { CODEX_LOGIN_TIMEOUT_MS } from '../codex/codexStatusEvents';
import { RuntimeSignIn, type RuntimeSignInDependencies } from './RuntimeSignIn';
import type { ReadinessChange } from './readinessHub';

function fixture(overrides: Partial<RuntimeSignInDependencies> = {}) {
  const listeners = new Set<(change: ReadinessChange) => void>();
  const calls = { codex: 0, claude: 0, stops: 0, pages: 0, settings: [] as AgentId[] };
  let poll: Parameters<RuntimeSignInDependencies['startCodex']> | undefined;
  let claude: Parameters<RuntimeSignInDependencies['beginClaude']>[1] | undefined;
  const signIn = new RuntimeSignIn({
    onDidChangeReadiness: (listener) => {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    },
    claudeSetup: async () => ({ runnable: true, authCheckPath: '/test/claude', authenticated: false }),
    beginClaude: (_path, callbacks) => {
      calls.claude += 1;
      claude = callbacks;
      return 'started';
    },
    cancelClaude: () => {
      claude?.onCancel?.();
      return true;
    },
    startCodex: async (...callbacks) => {
      calls.codex += 1;
      poll = callbacks;
      return 'https://example.test/sign-in';
    },
    stopCodex: async () => {
      calls.stops += 1;
      poll?.[1]('stopped');
    },
    readCodex: async (afterLogin) => afterLogin,
    openPage: async () => { calls.pages += 1; return true; },
    openSettings: async (ai) => { calls.settings.push(ai); },
    ...overrides,
  });
  return {
    signIn, calls, listeners,
    pollStatus: (state: string) => poll?.[0](state),
    pollEnd: (end: Parameters<NonNullable<typeof poll>[1]>[0]) => poll?.[1](end),
    claude: () => claude!,
    ready: (ai: AgentId) => {
      for (const listener of listeners) listener({ ai, readiness: { state: 'ready', usable: true, how: 'plan', detail: null } });
    },
  };
}

test('Claude sign-in uses the detected CLI rather than the SDK entry point', async () => {
  const authCheckPath = 'C:\\Users\\Ann Lee\\npm\\claude.cmd';
  const status = {
    runnable: true, authenticated: false, authCheckPath,
    binaryPath: 'C:\\Users\\Ann Lee\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js',
  };
  let launched: string | undefined;
  const f = fixture({
    claudeSetup: async () => status,
    beginClaude: (path, callbacks) => {
      launched = path;
      callbacks.onComplete?.();
      return 'started';
    },
  });
  const attempt = f.signIn.start('claude-code')!;
  await attempt.launched;
  assert.equal(launched, authCheckPath);
  assert.equal(await attempt.outcome, 'ready');
});

test('ChatGPT stays guarded through restart and settles only after its new readiness read', async () => {
  let answer!: (ready: boolean) => void;
  let reads = 0;
  const restartedRead = new Promise<boolean>((resolve) => { answer = resolve; });
  const f = fixture({ readCodex: async (afterLogin) => {
    if (!afterLogin) return false;
    reads += 1;
    return restartedRead;
  } });
  const home = f.signIn.start('codex')!;
  assert.equal(f.signIn.start('codex'), undefined, 'a second press during startup does nothing');
  await home.launched;
  assert.equal(home.phase, 'waiting');
  let ended = false;
  void home.outcome.then(() => { ended = true; });
  f.ready('claude-code');
  assert.equal(reads, 0, 'another AI does not confirm ChatGPT');
  f.pollStatus('ready');
  f.pollEnd('ready');
  f.ready('codex');
  await Promise.resolve();
  assert.equal(reads, 1, 'poll and readiness signals share one read');
  assert.equal(ended, false, 'the old server’s ready answer cannot release a pending send');
  assert.equal(f.signIn.start('codex'), undefined, 'the AI column starts nothing while Home is confirming');
  assert.deepEqual([f.calls.codex, f.calls.pages], [1, 1]);
  answer(true);
  assert.equal(await home.outcome, 'ready');
  assert.equal(f.listeners.size, 0);
});

test('the readiness event alone can finish ChatGPT when the poll went quiet', async () => {
  const f = fixture();
  const attempt = f.signIn.start('codex')!;
  await attempt.launched;
  f.ready('codex');
  assert.equal(await attempt.outcome, 'ready');
});

test('the composer joins an existing sign-in for the same AI and receives its outcome', async () => {
  const f = fixture();
  const home = f.signIn.start('codex')!;
  const composer = f.signIn.start('codex', { joinExisting: true });
  assert.equal(composer, home);
  await composer.launched;
  assert.deepEqual([f.calls.codex, f.calls.pages], [1, 1]);
  f.pollStatus('ready');
  assert.equal(await composer.outcome, 'ready');
});

test('switching ChatGPT accounts does not complete on an existing readiness event', async () => {
  const f = fixture();
  const attempt = f.signIn.start('codex', { switchAccount: true })!;
  await attempt.launched;
  f.ready('codex');
  assert.equal(f.signIn.start('codex'), undefined);
  f.pollEnd('ready');
  assert.equal(await attempt.outcome, 'ready');
});

test('ChatGPT re-reads after a transient restart answer and reports failure if it stays signed out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const results = [true, false] as const;
  for (const finalRead of results) {
    let reads = 0;
    const f = fixture({ readCodex: async (afterLogin) => afterLogin && ++reads === 2 && finalRead });
    const attempt = f.signIn.start('codex')!;
    await attempt.launched;
    f.pollEnd('ready');
    await new Promise<void>((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1500);
    assert.equal(await attempt.outcome, finalRead ? 'ready' : 'failed');
    assert.equal(reads, 2);
  }
});

test('ChatGPT can fail, time out or stop through the welcome’s poll', async () => {
  for (const [end, outcome] of [['failed', 'failed'], ['gave-up', 'timed-out'], ['stopped', 'stopped']] as const) {
    const f = fixture();
    const attempt = f.signIn.start('codex')!;
    await attempt.launched;
    f.pollEnd(end);
    assert.equal(await attempt.outcome, outcome);
    assert.equal(f.listeners.size, 0);
  }
});

test('a quiet poll times out and a browser launch that cannot start is reported', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const quiet = f.signIn.start('codex')!;
  await quiet.launched;
  t.mock.timers.tick(CODEX_LOGIN_TIMEOUT_MS);
  assert.equal(await quiet.outcome, 'timed-out');
  const broken = fixture({ startCodex: async () => { throw new Error('test launch failure'); } });
  assert.equal(await broken.signIn.start('codex')!.outcome, 'could-not-start');
  const browserError = fixture({ openPage: async () => { throw new Error('test browser failure'); } });
  assert.equal(await browserError.signIn.start('codex')!.outcome, 'could-not-start');
  assert.equal(browserError.calls.stops, 1);
});

test('declining the browser stops ChatGPT and an attempt can be retried', async () => {
  const f = fixture({ openPage: async () => false });
  assert.equal(await f.signIn.start('codex')!.outcome, 'stopped');
  assert.equal(f.calls.stops, 1);
  assert.equal(await f.signIn.start('codex')!.outcome, 'stopped');
  assert.equal(f.calls.codex, 2);
  assert.equal(await f.signIn.start('codex', { reportBrowserOpenFailure: true })!.outcome, 'could-not-start');
  assert.equal(f.calls.stops, 3);
});

test('cancelling during startup stops the pending login before allowing a retry', async () => {
  let givePage!: (page: string) => void;
  const page = new Promise<string>((resolve) => { givePage = resolve; });
  const f = fixture({ startCodex: () => page });
  const attempt = f.signIn.start('codex')!;
  await new Promise<void>((resolve) => setImmediate(resolve));
  const cancel = attempt.cancel();
  assert.equal(f.signIn.start('codex'), undefined);
  givePage('https://example.test/sign-in');
  await cancel;
  assert.equal(await attempt.outcome, 'stopped');
  assert.equal(f.calls.stops, 1);
  assert.equal(f.calls.pages, 0);
});

test('Claude keeps its login callbacks and can sign in alongside ChatGPT', async () => {
  const f = fixture();
  const codex = f.signIn.start('codex')!;
  const claude = f.signIn.start('claude-code')!;
  await Promise.all([codex.launched, claude.launched]);
  assert.equal(f.signIn.start('claude-code'), undefined);
  assert.equal(f.calls.claude, 1);
  f.claude().onUrl?.('https://example.test/claude');
  assert.equal(claude.page, 'https://example.test/claude');
  f.claude().onComplete?.();
  assert.equal(await claude.outcome, 'ready');
  await codex.cancel();
  assert.equal(await codex.outcome, 'stopped');
});

test('shared Claude readiness stops the local login so a later press starts fresh', async () => {
  let login: Parameters<RuntimeSignInDependencies['beginClaude']>[1] | undefined;
  const f = fixture({
    beginClaude: (_path, callbacks) => {
      if (login) return 'already-running';
      login = callbacks;
      return 'started';
    },
    cancelClaude: () => {
      const activeLogin = login;
      login = undefined;
      activeLogin?.onCancel?.();
      return activeLogin !== undefined;
    },
  });
  const first = f.signIn.start('claude-code')!;
  await first.launched;
  assert.ok(login);
  f.ready('claude-code');
  assert.equal(await first.outcome, 'ready');

  const starts: string[] = [];
  const retry = f.signIn.start('claude-code', {
    switchAccount: true,
    onClaudeStarted: (result) => { starts.push(result); },
  })!;
  await retry.launched;
  assert.deepEqual(starts, ['started']);
  const complete = login.onComplete;
  login = undefined;
  complete?.();
  assert.equal(await retry.outcome, 'ready');
});

test('readiness for another AI leaves the Claude attempt pending', async () => {
  const f = fixture();
  const attempt = f.signIn.start('claude-code')!;
  await attempt.launched;
  f.ready('codex');
  assert.equal(f.signIn.start('claude-code'), undefined);
  await attempt.cancel();
  assert.equal(await attempt.outcome, 'stopped');
});

test('Claude reports login errors and can distinguish an error during launch', async () => {
  const f = fixture();
  const failed = f.signIn.start('claude-code')!;
  await failed.launched;
  f.claude().onError?.('test failure');
  assert.equal(await failed.outcome, 'failed');
  const timedOut = f.signIn.start('claude-code')!;
  await timedOut.launched;
  f.claude().onTimeout?.();
  assert.equal(await timedOut.outcome, 'timed-out');
  const broken = fixture({ beginClaude: (_path, callbacks) => {
    callbacks.onError?.('test launch failure');
    return 'failed-to-start';
  } });
  assert.equal(await broken.signIn.start('claude-code')!.outcome, 'could-not-start');
});

test('the Settings routes still open at the same place', async () => {
  const f = fixture({ startCodex: async () => null });
  for (const ai of ['opencode', 'gemini', 'codex'] as const) {
    assert.equal(await f.signIn.start(ai)!.outcome, 'stopped');
  }
  assert.deepEqual(f.calls.settings, ['opencode', 'gemini', 'codex']);
});

test('composer Settings attempts settle from their own sheet close', async () => {
  for (const [ai, readyAtClose] of [['gemini', true], ['opencode', false], ['opencode', true], ['gemini', false]] as const) {
    const f = fixture();
    let close!: () => void;
    const attempt = f.signIn.start(ai, {
      waitForSettings: () => new Promise((resolve) => { close = () => resolve(readyAtClose); }),
    })!;
    await Promise.resolve();
    assert.equal(attempt.phase, 'waiting');
    let finished = false;
    void attempt.outcome.then(() => { finished = true; });
    f.ready(ai);
    await Promise.resolve();
    assert.equal(finished, false, 'readiness while the sheet is open sends nothing');
    close();
    assert.equal(await attempt.outcome, readyAtClose ? 'ready' : 'stopped');
    f.ready(ai);
    assert.equal(f.listeners.size, 0);
  }
});

test('stopping a composer Settings attempt releases its close listener', async () => {
  const f = fixture();
  let aborted = false;
  const attempt = f.signIn.start('gemini', {
    waitForSettings: (signal) => new Promise((resolve) => {
      signal.addEventListener('abort', () => { aborted = true; resolve(false); }, { once: true });
    }),
  })!;
  await Promise.resolve();
  await attempt.cancel();
  assert.equal(await attempt.outcome, 'stopped');
  assert.equal(aborted, true);
  assert.equal(f.listeners.size, 0);
});
