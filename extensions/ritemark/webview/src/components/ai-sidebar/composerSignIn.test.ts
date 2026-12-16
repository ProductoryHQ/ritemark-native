import assert from 'node:assert/strict';
import { composerSendMode, firstSignInRuntime } from './composerSignIn';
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
console.log('composer sign-in modes passed');
