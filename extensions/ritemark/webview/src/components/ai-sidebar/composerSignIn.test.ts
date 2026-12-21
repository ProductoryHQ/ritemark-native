import assert from 'node:assert/strict';
import { composerSendMode, firstSignInRuntime, limitSignInAlternative } from './composerSignIn';
import type { RuntimeAvailability } from './runtimeAvailability';

const unavailable: RuntimeAvailability = { state: 'not-installed', usable: false, detail: null };
const signedOut: RuntimeAvailability = { state: 'needs-auth', usable: false, detail: null };
const ready: RuntimeAvailability = { state: 'ready', usable: true, detail: null };
const checking: RuntimeAvailability = { state: 'checking', usable: false, detail: null };
const probeError: RuntimeAvailability = { state: 'error', usable: false, detail: 'Could not check Claude' };
const allSignedOut = {
  'claude-code': signedOut,
  codex: signedOut,
  gemini: signedOut,
  opencode: { ...unavailable, state: 'needs-configuration' } as const,
};

assert.equal(firstSignInRuntime(allSignedOut), 'codex');
assert.equal(firstSignInRuntime({ ...allSignedOut, codex: unavailable }), 'claude-code');
assert.equal(firstSignInRuntime({ ...allSignedOut, gemini: ready }), undefined);
for (const ai of ['codex', 'claude-code', 'gemini', 'opencode'] as const) {
  assert.equal(composerSendMode(ai, allSignedOut, false), 'sign-in-and-send');
}
assert.equal(composerSendMode('codex', { ...allSignedOut, codex: unavailable }, false), 'send');
assert.equal(composerSendMode('codex', { ...allSignedOut, gemini: ready }, false), 'send');
assert.equal(composerSendMode('codex', { ...allSignedOut, codex: ready }, false), 'send');
assert.equal(composerSendMode('codex', { ...allSignedOut, codex: ready }, true), 'waiting');
for (const availabilities of [
  { ...allSignedOut, gemini: checking },
  { ...allSignedOut, opencode: checking },
  { ...allSignedOut, gemini: ready, opencode: checking },
  { ...allSignedOut, 'claude-code': probeError },
]) {
  assert.equal(firstSignInRuntime(availabilities), undefined);
  assert.equal(composerSendMode('codex', availabilities, false), 'send');
}
const openCodeOff = { ...allSignedOut, opencode: { ...unavailable, state: 'disabled' } as const };
assert.equal(firstSignInRuntime(openCodeOff), 'codex');
assert.equal(composerSendMode('codex', openCodeOff, false), 'sign-in-and-send');

const limitedClaude = { ...allSignedOut, 'claude-code': ready };
assert.equal(limitSignInAlternative(limitedClaude), 'codex');
assert.equal(limitSignInAlternative({ ...limitedClaude, codex: { ...signedOut, state: 'auth-in-progress' } }), 'codex');
assert.equal(limitSignInAlternative({ ...limitedClaude, codex: unavailable }), 'gemini');
assert.equal(limitSignInAlternative({ ...limitedClaude, codex: unavailable, gemini: { ...signedOut, getAgent: true } }), undefined);
assert.equal(limitSignInAlternative({ ...limitedClaude, codex: unavailable, gemini: unavailable }), undefined);
assert.equal(limitSignInAlternative({ ...limitedClaude, gemini: ready }), undefined);
assert.equal(limitSignInAlternative({ ...limitedClaude, opencode: ready }), undefined);
assert.equal(limitSignInAlternative({ ...limitedClaude, codex: ready }), undefined);
assert.equal(limitSignInAlternative({ ...limitedClaude, codex: checking }), undefined);
assert.equal(limitSignInAlternative({ ...limitedClaude, gemini: probeError }), undefined);
assert.equal(limitSignInAlternative({ ...limitedClaude, codex: unavailable, gemini: unavailable, 'claude-code': signedOut }), undefined);
console.log('composer sign-in modes passed');
