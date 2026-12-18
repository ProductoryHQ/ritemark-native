/**
 * Signing in to Gemini and out again (Sprint 180 PR 4, R3 and R9): the state machine over a fake agy, the notice
 * gate, the plan's name, cancel, timeout, and sign-out where agy offers none.
 *
 * Run: npx tsx src/gemini/geminiAuth.test.ts
 */

import assert from 'node:assert/strict';
import { GEMINI_AUTH_WORDS, GeminiAuth, isAgyConversationId, planOf, type AuthClient, type GeminiSignInState } from './geminiAuth';
import { GEMINI_NOTICE, GEMINI_NOTICE_VERSION, noticeAccepted } from './notice';

const AUTH_REQUIRED = Object.assign(new Error('Authentication required'), { code: -32000 });
const AUTH_CANCELLED = Object.assign(new Error('Sign-in was cancelled'), { code: -32800 });
const PRO = { _meta: { antigravity: { tier: { name: 'Google AI Pro', id: 'g1-pro-tier' } } } };

interface FakeOptions {
  signedIn?: boolean;
  /** newSession never answers (agy hung, or offline). */
  hang?: boolean;
  methods?: string[];
  authenticate?: () => Promise<unknown>;
  logout?: boolean;
  newSessionError?: Error;
}

function fake(options: FakeOptions = {}) {
  const calls: string[] = [];
  let disposed = 0;
  let infos: Array<{ name: string; version: string }> = [];
  const make = (_binary: unknown, clientInfo: { name: string; version: string }): AuthClient => {
    infos.push(clientInfo);
    return {
      initialize: async () => { calls.push('initialize'); return {} as never; },
      getAuthMethods: () => (options.methods ?? ['oauth-personal', 'oauth-business']).map((id) => ({ id })),
      authenticate: async (method) => {
        calls.push(`authenticate:${method}`);
        return (await (options.authenticate?.() ?? Promise.resolve(PRO))) as never;
      },
      supportsLogout: () => options.logout ?? true,
      logout: async () => { calls.push('logout'); return true; },
      newSession: async () => {
        calls.push('newSession');
        if (options.hang) await new Promise(() => {});
        if (options.newSessionError) throw options.newSessionError;
        if (!options.signedIn) throw AUTH_REQUIRED;
        return { sessionId: '0e8c1d2a-0000-4000-8000-000000000001' } as never;
      },
      dispose: () => { disposed++; },
    };
  };
  return { make, calls, disposed: () => disposed, infos: () => infos };
}

const found = async () => ({ ok: true as const, path: '/agy', args: ['acp', '--disable-telemetry'], env: {} });
const CLIENT_INFO = { name: 'Ritemark', version: '2.5.0' };

function auth(f: ReturnType<typeof fake>, extra: Partial<ConstructorParameters<typeof GeminiAuth>[0]> = {}) {
  let restarts = 0;
  const a = new GeminiAuth({
    locate: found,
    acceptedNotice: () => GEMINI_NOTICE_VERSION,
    clientInfo: CLIENT_INFO,
    onSignInChange: () => { restarts++; },
    makeClient: f.make,
    forgetSession: async (_binary, sessionId) => { f.calls.push(`forget:${sessionId}`); },
    ...extra,
  });
  return { a, restarts: () => restarts };
}

void (async () => {
  // ── The notice (R9) ───────────────────────────────────────────────────────
  assert.equal(noticeAccepted(GEMINI_NOTICE_VERSION), true);
  for (const stored of [undefined, null, 0, GEMINI_NOTICE_VERSION - 1, String(GEMINI_NOTICE_VERSION)]) {
    assert.equal(noticeAccepted(stored), false, `stored ${String(stored)}`);
  }
  assert.equal(GEMINI_NOTICE.title, 'Sign in to Gemini');
  assert.deepEqual([GEMINI_NOTICE.decline, GEMINI_NOTICE.accept], ['Not now', 'Sign in with Google']);
  assert.equal(GEMINI_NOTICE.paragraphs.length, 3);
  const words = GEMINI_NOTICE.paragraphs.join(' ');
  for (const part of ["Google’s terms apply", 'Google can limit or end this access', 'people at Google may read them, unless sharing is off', 'can cost money']) {
    assert.ok(words.includes(part), part);
  }
  assert.ok(!/Ritemark turns it off/.test(words), 'not claimed until check E7 shows it');

  // ── Only agy's own id shape goes to `conversations clean` (review round 2, nit a) ──
  assert.equal(isAgyConversationId('c2b5bff9-2b71-4355-bc2a-db88ca0ff9ad'), true);
  for (const id of ['--older-than=0s', '------------------------------------', 'c2b5bff9-2b71-4355-bc2a-db88ca0ff9a', 'c2b5bff92b714355bc2adb88ca0ff9ad', '../c2b5bff9-2b71-4355-bc2a-db88ca0ff9ad']) {
    assert.equal(isAgyConversationId(id), false, id);
  }

  // ── The plan's name (E1: _meta.antigravity.tier.name) ─────────────────────
  assert.equal(planOf(PRO as never), 'Google AI Pro');
  assert.equal(planOf({} as never), undefined);
  assert.equal(planOf({ _meta: { antigravity: { tier: { name: '  ' } } } } as never), undefined);

  // ── Checking: agy's own answer to session/new ─────────────────────────────
  {
    const f = fake({ signedIn: true });
    const { a } = auth(f);
    assert.deepEqual(a.state(), { state: 'checking' });
    assert.deepEqual(await a.check(), { state: 'signed-in' }, 'signed in through the person\'s own agy: no ask');
    assert.deepEqual(f.calls, ['initialize', 'newSession', 'forget:0e8c1d2a-0000-4000-8000-000000000001'], 'a check never starts a sign-in, and removes the conversation it opened from agy\'s list (finding 6)');
    assert.equal(f.disposed(), 1, 'the check closes its agy');
    assert.deepEqual(f.infos(), [CLIENT_INFO], 'Ritemark names itself as Ritemark');
  }
  {
    const { a } = auth(fake({ signedIn: false }));
    assert.deepEqual(await a.check(), { state: 'signed-out' }, '-32000 is signed out');
  }
  {
    // Review round 1, finding 3: agy's own text never crosses into the state (it could carry a link or an address)
    const { a } = auth(fake({ newSessionError: new Error('Open https://accounts.google.com/o/oauth2?x=1 as jarmo@example.com') }));
    assert.deepEqual(await a.check(), { state: 'failed', message: GEMINI_AUTH_WORDS.checkFailed });
  }
  {
    const { a } = auth(fake(), { locate: async () => ({ ok: false, message: "Google's agent isn't on this computer yet." }) });
    assert.deepEqual(await a.check(), { state: 'not-installed', message: "Google's agent isn't on this computer yet." });
  }
  {
    const f = fake();
    const { a } = auth(f, { locate: async () => ({ ok: false, refused: true, message: 'Cannot use this copy.' }) });
    assert.deepEqual(await a.check(), { state: 'refused', message: 'Cannot use this copy.' });
    assert.deepEqual(f.calls, [], 'a refused installation starts no agent');
  }

  // ── Signing in ────────────────────────────────────────────────────────────
  {
    const f = fake();
    const { a } = auth(f, { acceptedNotice: () => undefined });
    await assert.rejects(a.signIn(), /notice must be accepted/, 'no sign-in before the notice');
    assert.deepEqual(f.calls, [], 'nothing reaches agy');
  }
  {
    const f = fake();
    const { a, restarts } = auth(f);
    const seen: GeminiSignInState['state'][] = [];
    a.onDidChange((s) => seen.push(s.state));
    assert.deepEqual(await a.signIn(), { state: 'signed-in', plan: 'Google AI Pro' });
    assert.deepEqual(seen, ['signing-in', 'signed-in']);
    assert.deepEqual(f.calls, ['initialize', 'authenticate:oauth-personal'], 'the personal Google sign-in, nothing else');
    assert.equal(restarts(), 1, 'the runtime starts its agent again');
    assert.equal(f.disposed(), 1);
    // A later check keeps the plan
    const signedIn = auth(fake({ signedIn: true }));
    assert.deepEqual(await signedIn.a.check(), { state: 'signed-in' });
  }
  {
    // agy's -32800: cancelled, then agy is asked what sign-in it still has (finding 5)
    const seen: string[] = [];
    const { a, restarts } = auth(fake({ authenticate: () => Promise.reject(AUTH_CANCELLED) }));
    a.onDidChange((s) => seen.push(s.state));
    assert.deepEqual(await a.signIn(), { state: 'signed-out' }, "agy's -32800, and no sign-in before");
    assert.deepEqual(seen, ['signing-in', 'cancelled', 'signed-out']);
    assert.equal(restarts(), 0);
  }
  {
    // A person already signed in starts a new sign-in and cancels it: still signed in
    const { a } = auth(fake({ signedIn: true, authenticate: () => Promise.reject(AUTH_CANCELLED) }));
    assert.deepEqual(await a.signIn(), { state: 'signed-in' }, 'a cancelled re-sign-in keeps the sign-in agy has');
  }
  {
    const { a } = auth(fake({ methods: ['gemini-api-key'] }));
    assert.equal((await a.signIn()).state, 'failed', 'an agy without the personal sign-in');
  }
  {
    // Cancel while the browser is open: agy is stopped, the sign-in settles as cancelled
    let reject: (error: Error) => void = () => {};
    const f = fake({ authenticate: () => new Promise((_, r) => { reject = r; }) });
    const { a } = auth(f);
    const pending = a.signIn();
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(a.state(), { state: 'signing-in' });
    assert.deepEqual(await a.check(), { state: 'signing-in' }, 'a check during a sign-in changes nothing');
    a.cancelSignIn();
    reject(new Error('connection closed'));
    assert.deepEqual(await pending, { state: 'signed-out' }, 'cancelled, then checked: not signed in');
    assert.ok(f.disposed() >= 1, 'agy stopped');
  }
  {
    // Nothing happens in the browser: given up after the timeout
    const { a } = auth(fake({ authenticate: () => new Promise(() => {}) }), { signInTimeoutMs: 20 });
    assert.deepEqual(await a.signIn(), { state: 'failed', message: 'The sign-in took too long. Try again.' });
  }

  // Review round 1, finding 2: a double click starts one sign-in, and both clicks get its answer
  {
    let resolve: (value: unknown) => void = () => {};
    const f = fake({ authenticate: () => new Promise((r) => { resolve = r; }) });
    const { a } = auth(f);
    const first = a.signIn();
    const second = a.signIn();
    assert.equal(first, second, 'the same sign-in');
    await new Promise((r) => setImmediate(r));
    resolve(PRO);
    assert.deepEqual(await second, { state: 'signed-in', plan: 'Google AI Pro' });
    assert.equal(f.calls.filter((c) => c.startsWith('authenticate')).length, 1, 'one browser, one agy');
  }
  // A sign-in that fails says the fixed sentence, never agy's text
  {
    const { a } = auth(fake({ authenticate: () => Promise.reject(new Error('Visit https://accounts.google.com/device?code=ABCD')) }));
    assert.deepEqual(await a.signIn(), { state: 'failed', message: GEMINI_AUTH_WORDS.signInFailed });
  }

  // ── Review round 1, finding 1: one check at a time, limited, stopped by dispose ──
  {
    const f = fake({ signedIn: true });
    const { a } = auth(f);
    const checks = [a.check(), a.check(), a.check()];
    assert.equal(checks[0], checks[1], 'callers share the check under way');
    await Promise.all(checks);
    assert.equal(f.calls.filter((c) => c === 'newSession').length, 1, 'one agy for three callers');
  }
  {
    const f = fake({ hang: true });
    const { a } = auth(f, { checkTimeoutMs: 20 });
    assert.deepEqual(await a.check(), { state: 'failed', message: GEMINI_AUTH_WORDS.checkTimedOut }, 'a hung agy is given up');
    assert.ok(f.disposed() >= 1, 'and stopped');
  }
  {
    const f = fake({ hang: true });
    const { a } = auth(f, { checkTimeoutMs: 60_000 });
    const pending = a.check();
    await new Promise((r) => setTimeout(r, 10));
    a.dispose();
    assert.deepEqual(await pending, { state: 'checking' }, 'a disposed sign-in changes nothing');
    assert.ok(f.disposed() >= 1, 'dispose stops the check\'s agy');
  }

  // Review round 2, nit b: signing out during a sign-in ends signed out, never signed in by a late check
  {
    let reject: (error: Error) => void = () => {};
    const f = fake({ signedIn: true, logout: true, authenticate: () => new Promise((_, r) => { reject = r; }) });
    const { a } = auth(f);
    const pending = a.signIn();
    await new Promise((r) => setImmediate(r));
    const out = a.signOut();
    reject(new Error('connection closed'));
    assert.deepEqual(await out, { ok: true });
    await pending;
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(a.state(), { state: 'signed-out' }, 'signed out stays signed out');
  }

  // ── Signing out ───────────────────────────────────────────────────────────
  {
    const f = fake({ logout: false });
    const { a, restarts } = auth(f);
    const result = await a.signOut();
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.reason, 'unsupported');
    assert.match(!result.ok ? result.message : '', /Sign out in Google's Antigravity app/);
    assert.ok(!f.calls.includes('logout'), 'nothing sent to an agy without logout');
    assert.equal(restarts(), 0);
  }
  {
    const f = fake({ logout: true });
    const { a, restarts } = auth(f);
    await a.signIn();
    assert.deepEqual(await a.signOut(), { ok: true });
    assert.deepEqual(a.state(), { state: 'signed-out' });
    assert.ok(f.calls.includes('logout'));
    assert.equal(restarts(), 2, 'sign-in and sign-out each restart the agent');
  }

  console.log('geminiAuth: all checks passed');
})().catch((error) => { console.error(error); process.exit(1); });
