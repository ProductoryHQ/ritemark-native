import assert from 'node:assert/strict';
import { SignInHistory } from './signInHistory';
import type { MementoLike } from '../guidance/guidanceStore';
import type { Readiness } from './readiness';

const stored = new Map<string, unknown>();
const storage: MementoLike = {
  get: <T>(key: string) => stored.get(key) as T | undefined,
  update: async (key, value) => { stored.set(key, value); },
};
const history = new SignInHistory(storage);
const ready: Readiness = { state: 'ready', usable: true, detail: null, how: 'plan' };
const signedOut: Readiness = { state: 'needs-auth', usable: false, detail: null, how: null };

assert.equal(history.note({ ai: 'codex', readiness: signedOut }), false);
assert.equal(history.has('codex'), false, 'a signed-out check alone records no sign-in');
assert.equal(history.note({ ai: 'claude-code', readiness: { ...ready, how: 'api-key' } }), false);
assert.equal(history.has('claude-code'), false, 'a saved API key is not an account sign-in');
assert.equal(history.note({ ai: 'codex', readiness: ready }), true);
assert.equal(history.note({ ai: 'codex', readiness: ready }), false, 'repeat checks add nothing');
assert.equal(new SignInHistory(storage).note({ ai: 'gemini', readiness: ready }), true);
assert.equal(history.note({ ai: 'codex', readiness: signedOut }), false);

const reopened = new SignInHistory(storage);
assert.equal(reopened.has('codex'), true, 'signing out keeps the record across restarts');
assert.equal(reopened.has('gemini'), true, 'separate observers keep both records');
assert.equal(reopened.has('claude-code'), false, 'other AIs keep their own history');
assert.deepEqual([...stored.values()], [true, true]);
console.log('signInHistory: all assertions passed');
