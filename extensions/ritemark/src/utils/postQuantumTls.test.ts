/**
 * Post-quantum key exchange (4 December 2026): the extension host's TLS offers X25519MLKEM768 first and keeps the
 * classic groups as fallbacks, set before any network call, and only when the TLS library accepts it.
 *
 * Run: npx tsx src/utils/postQuantumTls.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import tls = require('node:tls');
import { POST_QUANTUM_ECDH_CURVE, applyPostQuantumTls, postQuantumTlsWanted, preferPostQuantumTls } from './postQuantumTls';

// The value: the hybrid group first, then every classic group a server may need.
const groups = POST_QUANTUM_ECDH_CURVE.split(':');
assert.equal(groups[0], 'X25519MLKEM768', 'the post-quantum hybrid comes first');
for (const classic of ['X25519', 'P-256', 'P-384']) {
  assert.ok(groups.includes(classic), `${classic} stays as a fallback`);
}

// A TLS library that accepts it: the default is set to exactly that value.
{
  const fake = { DEFAULT_ECDH_CURVE: 'auto', createSecureContext: () => ({}) as tls.SecureContext };
  assert.deepEqual(preferPostQuantumTls(fake), { applied: true });
  assert.equal(fake.DEFAULT_ECDH_CURVE, POST_QUANTUM_ECDH_CURVE);
}

// One that doesn't know the group: the default is left alone, so connections keep working.
{
  const fake = {
    DEFAULT_ECDH_CURVE: 'auto',
    createSecureContext: (): tls.SecureContext => { throw new Error('Failed to set ECDH curve'); },
  };
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    assert.deepEqual(preferPostQuantumTls(fake), { applied: false, reason: 'Failed to set ECDH curve' });
  } finally {
    console.warn = warn;
  }
  assert.equal(fake.DEFAULT_ECDH_CURVE, 'auto', 'an unsupported group never becomes the default');
}

// This Node's own TLS: whatever it supports, the result is consistent with what it accepts.
{
  const before = tls.DEFAULT_ECDH_CURVE;
  let accepted = true;
  try { tls.createSecureContext({ ecdhCurve: POST_QUANTUM_ECDH_CURVE }); } catch { accepted = false; }
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    const result = preferPostQuantumTls();
    assert.equal(result.applied, accepted);
    assert.equal(tls.DEFAULT_ECDH_CURVE, accepted ? POST_QUANTUM_ECDH_CURVE : before);
  } finally {
    console.warn = warn;
    tls.DEFAULT_ECDH_CURVE = before;
  }
}

// The off switch (review of #1175): the setting, on by default, and an administrator's environment variable.
assert.equal(postQuantumTlsWanted(undefined, {}), true, 'on by default');
assert.equal(postQuantumTlsWanted(true, {}), true);
assert.equal(postQuantumTlsWanted(false, {}), false, 'the setting turns it off');
assert.equal(postQuantumTlsWanted('no', {}), true, 'a setting that is not a boolean counts as the default');
assert.equal(postQuantumTlsWanted(true, { RITEMARK_POST_QUANTUM_TLS: '0' }), false, 'the environment turns it off');
assert.equal(postQuantumTlsWanted(true, { RITEMARK_POST_QUANTUM_TLS: ' 0 ' }), false);
assert.equal(postQuantumTlsWanted(true, { RITEMARK_POST_QUANTUM_TLS: '1' }), true, 'anything else leaves it on');
{
  const log = console.log;
  console.log = () => undefined;
  try {
    const fake = { DEFAULT_ECDH_CURVE: 'auto', createSecureContext: () => ({}) as tls.SecureContext };
    assert.deepEqual(applyPostQuantumTls(false, {}, fake), { applied: false, reason: 'switched off' });
    assert.equal(fake.DEFAULT_ECDH_CURVE, 'auto', 'switched off: the default is left alone');
    assert.deepEqual(applyPostQuantumTls(undefined, {}, fake), { applied: true });
    assert.equal(fake.DEFAULT_ECDH_CURVE, POST_QUANTUM_ECDH_CURVE);
  } finally {
    console.log = log;
  }
}

// The setting is declared on by default, with its plain words.
{
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf-8'));
  const sections: Array<{ properties?: Record<string, { type?: string; default?: unknown; description?: string }> }> = pkg.contributes.configuration;
  const declared = sections.map((section) => section.properties?.['ritemark.network.postQuantumTls']).find(Boolean);
  assert.ok(declared, 'ritemark.network.postQuantumTls is declared');
  assert.equal(declared.type, 'boolean');
  assert.equal(declared.default, true);
  assert.match(declared.description ?? '', /^Use quantum-safe encryption for AI connections\. Turn off only if your company network blocks AI connections\./);
}

// Activation does it right after the test keys' snapshot (Sprint 155's first statement, which opens no connection),
// before anything that could open one.
{
  const source = fs.readFileSync(path.join(__dirname, '..', 'extension.ts'), 'utf-8');
  const body = source.slice(source.indexOf('export function activate('));
  const statements = body.split('\n').slice(1).map((line) => line.trim()).filter((line) => line && !line.startsWith('//'));
  assert.equal(statements[0], 'snapshotTestKeys();');
  assert.match(statements[1], /^applyPostQuantumTls\(vscode\.workspace\.getConfiguration\('ritemark\.network'\)\.get\('postQuantumTls'\)\);$/, 'the second statement of activate()');
}

console.log('postQuantumTls: all assertions passed');
