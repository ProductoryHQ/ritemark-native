/**
 * Sprint 181, PR 1: each runtime's report becomes one readiness answer, with how it is connected. The states are the
 * ones `availability.test.ts` pins; this adds `how`, the failed read, and what counts as the same answer.
 */
import assert from 'node:assert/strict';
import {
  availabilityOf,
  readinessOfClaude,
  readinessOfCodex,
  readinessOfFailedRead,
  readinessOfOpenCode,
  sameReadiness,
  type Readiness,
} from './readiness';

// ── Claude ───────────────────────────────────────────────────────────────────

assert.deepEqual(readinessOfClaude(null), { state: 'checking', usable: false, detail: null, how: null });
assert.deepEqual(
  readinessOfClaude({ state: 'ready', error: null, authMethod: 'claude-oauth' }),
  { state: 'ready', usable: true, detail: null, how: 'plan' },
);
assert.deepEqual(
  readinessOfClaude({ state: 'ready', error: null, authMethod: 'api-key' }),
  { state: 'ready', usable: true, detail: null, how: 'api-key' },
  'Claude on a saved key is ready on its API key, not signed in (#746)',
);
assert.deepEqual(
  readinessOfClaude({ state: 'needs-auth', error: 'Signed out', authMethod: null }),
  { state: 'needs-auth', usable: false, detail: 'Signed out', how: null },
);
assert.equal(readinessOfClaude({ state: 'auth-in-progress', error: null }).state, 'auth-in-progress');
assert.equal(readinessOfClaude({ state: 'not-installed', error: 'missing' }).detail, 'missing');
assert.deepEqual(
  readinessOfClaude({ state: 'broken-install', error: 'boom', authMethod: null }),
  { state: 'broken', usable: false, detail: 'boom', how: null },
);
// A report without `authMethod` (the webview's structural input) has no how.
assert.equal(readinessOfClaude({ state: 'ready', error: null }).how, null);

// ── ChatGPT ──────────────────────────────────────────────────────────────────

assert.deepEqual(
  readinessOfCodex({ state: 'ready', error: null, authMethod: 'chatgpt' }),
  { state: 'ready', usable: true, detail: null, how: 'plan' },
);
assert.equal(readinessOfCodex({ state: 'ready', error: null, authMethod: 'apiKey' }).how, 'api-key');
assert.deepEqual(
  readinessOfCodex({ state: 'needs-auth', error: 'Sign in', authMethod: null }),
  { state: 'needs-auth', usable: false, detail: 'Sign in', how: null },
);
assert.equal(readinessOfCodex({ state: 'broken-install', error: 'gone' }).state, 'broken');
assert.equal(readinessOfCodex({ state: 'disabled', error: null }).state, 'disabled');
assert.equal(readinessOfCodex({ state: 'checking', error: null }).state, 'checking');
assert.equal(readinessOfCodex({ state: 'auth-in-progress', error: null }).state, 'auth-in-progress');

// ── OpenCode ─────────────────────────────────────────────────────────────────

const noKeys = { google: false, openai: false, anthropic: false, openrouter: false };
assert.deepEqual(readinessOfOpenCode({ enabled: false, providers: {} }), { state: 'disabled', usable: false, detail: null, how: null });
assert.deepEqual(readinessOfOpenCode({ enabled: true, providers: noKeys }), { state: 'needs-configuration', usable: false, detail: null, how: null });
assert.deepEqual(
  readinessOfOpenCode({ enabled: true, providers: { ...noKeys, google: true }, providerModels: { google: [] } }),
  { state: 'needs-configuration', usable: false, detail: null, how: 'api-key' },
  'a saved key with no model is not ready yet',
);
assert.deepEqual(
  readinessOfOpenCode({ enabled: true, providers: { ...noKeys, google: true }, providerModels: { google: [{ id: 'm' }] } }),
  { state: 'ready', usable: true, detail: null, how: 'api-key' },
);
// A model listed for a provider without a key doesn't count.
assert.equal(
  readinessOfOpenCode({ enabled: true, providers: { ...noKeys, google: true }, providerModels: { openai: [{ id: 'm' }] } }).state,
  'needs-configuration',
);

// ── A failed read, the same answer, the availability part ────────────────────

assert.deepEqual(readinessOfFailedRead(new Error('spawn failed')), { state: 'error', usable: false, detail: 'spawn failed', how: null });
assert.equal(readinessOfFailedRead('plain').detail, 'plain');

const ready: Readiness = { state: 'ready', usable: true, detail: null, how: 'plan' };
assert.equal(sameReadiness(ready, { ...ready }), true);
assert.equal(sameReadiness(ready, { ...ready, how: 'api-key' }), false, 'how counts');
assert.equal(sameReadiness(ready, { ...ready, state: 'needs-auth', usable: false }), false, 'state counts');
assert.equal(sameReadiness(ready, { ...ready, detail: 'x' }), false, 'the detail shown counts');

assert.deepEqual(availabilityOf(ready), { state: 'ready', usable: true, detail: null });

const refused: Readiness = { state: 'broken', usable: false, how: null, detail: 'Refused' };
assert.equal(sameReadiness(refused, { ...refused, getAgent: true }), false, 'a change in Gemini recovery counts');
assert.deepEqual(availabilityOf({ ...refused, getAgent: true }), { state: 'broken', usable: false, detail: 'Refused', getAgent: true });

console.log('runtime/readiness: all assertions passed');
