/**
 * Tests for agyBinary — Sprint 180 R2: resolution order, the environment each copy gets, the handshake gate, and a
 * real probe against a scripted agent.
 *
 * Run: npx tsx src/gemini/agyBinary.test.ts
 */

import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import type { InitializeResponse } from '@agentclientprotocol/sdk';
import {
  AGY_ACP_ARGS,
  agyEnv,
  agyIncompatibleMessage,
  checkAgy,
  checkAgyHandshake,
  checkStagedAgy,
  knownAgyLocations,
  resolveAgy,
} from './agyBinary';
import { makeTempDir } from '../testing/tempDir';

// What agy 1.5.22 answered at `initialize` on 2 December 2026 (spike record), trimmed to what the gate reads.
const AGY_1_5_22: InitializeResponse = {
  protocolVersion: 1,
  agentCapabilities: { loadSession: true, auth: { logout: {} } },
  authMethods: [
    { id: 'oauth-personal', name: 'Log in with Google' },
    { id: 'oauth-business', name: 'Log in with Gemini Enterprise' },
    { id: 'gemini-api-key', name: 'Gemini API key' },
    { id: 'agent-platform', name: 'Gemini Enterprise Agent Platform' },
  ],
  agentInfo: { name: 'Antigravity ACP Server', version: '1.5.22' },
} as InitializeResponse;

async function run() {
  // ── the arguments and environment ──
  assert.deepStrictEqual([...AGY_ACP_ARGS], ['acp', '--disable-telemetry'], 'telemetry off by default (Development manager, 2 December)');
  const base = { PATH: '/usr/bin', HOME: '/Users/a' };
  assert.strictEqual(agyEnv({ path: '/x', source: 'downloaded' }, base).AGY_CLI_DISABLE_AUTO_UPDATE, 'true', "Ritemark's copy does not update itself");
  for (const source of ['setting', 'path', 'known-location'] as const) {
    assert.strictEqual(agyEnv({ path: '/x', source }, base).AGY_CLI_DISABLE_AUTO_UPDATE, undefined, `a person's own agy (${source}) keeps their environment`);
  }
  assert.strictEqual((base as Record<string, string>).AGY_CLI_DISABLE_AUTO_UPDATE, undefined, 'the base environment is not changed');

  // ── Google's install locations ──
  assert.deepStrictEqual(knownAgyLocations('darwin', '/Users/a', {}), ['/Users/a/.local/bin/agy']);
  assert.deepStrictEqual(knownAgyLocations('win32', 'C:\\Users\\a', { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }), ['C:\\Users\\a\\AppData\\Local\\agy\\bin\\agy.exe']);
  assert.deepStrictEqual(knownAgyLocations('win32', 'C:\\Users\\a', {}), ['C:\\Users\\a\\AppData\\Local\\agy\\bin\\agy.exe']);

  // ── resolution order (spec R2) ──
  const downloadRoot = makeTempDir('agy-resolve-');
  fs.mkdirSync(path.join(downloadRoot, '1.5.23'));
  fs.writeFileSync(path.join(downloadRoot, '1.5.23', 'antigravity'), 'x');
  const downloaded = path.join(downloadRoot, '1.5.23', 'antigravity');
  const resolveWith = (present: string[], extra: Partial<Parameters<typeof resolveAgy>[0]> = {}) =>
    resolveAgy({
      downloadRoot,
      platform: 'darwin',
      homeDir: '/Users/a',
      env: { PATH: '/opt/homebrew/bin:relative/bin:/usr/local/bin' },
      isExecutable: async (candidate) => present.includes(candidate),
      ...extra,
    });

  assert.deepStrictEqual(
    await resolveWith(['/custom/agy', '/usr/local/bin/agy', '/Users/a/.local/bin/agy'], { settingPath: '/custom/agy' }),
    { location: { path: '/custom/agy', source: 'setting' } },
    'the Settings path comes first',
  );
  assert.deepStrictEqual(
    await resolveWith(['/usr/local/bin/agy'], { settingPath: '/missing/agy' }),
    { location: null, settingProblem: 'not-found' },
    'a Settings path that cannot be used is reported, never quietly replaced by another copy',
  );
  assert.deepStrictEqual(await resolveWith(['/usr/local/bin/agy'], { settingPath: 'agy' }),
    { location: null, settingProblem: 'not-absolute' }, 'a relative Settings path is reported');
  assert.deepStrictEqual(await resolveWith(['/usr/local/bin/agy'], { settingPath: '   ' }),
    { location: { path: '/usr/local/bin/agy', source: 'path' } }, 'a blank setting means no setting');
  assert.deepStrictEqual(await resolveWith(['/usr/local/bin/antigravity']),
    { location: { path: '/usr/local/bin/antigravity', source: 'path' } }, 'antigravity on the PATH');
  assert.deepStrictEqual(
    await resolveWith(['/opt/homebrew/bin/antigravity', '/usr/local/bin/agy']),
    { location: { path: '/opt/homebrew/bin/antigravity', source: 'path' } },
    'the PATH is read in order',
  );
  assert.deepStrictEqual(await resolveWith(['relative/bin/agy']),
    { location: { path: downloaded, source: 'downloaded' } }, 'relative PATH entries are skipped');
  assert.deepStrictEqual(await resolveWith(['/Users/a/.local/bin/agy']),
    { location: { path: '/Users/a/.local/bin/agy', source: 'known-location' } });
  assert.deepStrictEqual(await resolveWith([]),
    { location: { path: downloaded, source: 'downloaded' } }, "Ritemark's own copy comes last");
  assert.deepStrictEqual(await resolveWith([], { downloadRoot: path.join(downloadRoot, 'none') }), { location: null });

  // Windows: `Path` in any case, `;` between entries, .exe names.
  assert.deepStrictEqual(
    await resolveAgy({
      downloadRoot: path.join(downloadRoot, 'none'),
      platform: 'win32',
      homeDir: 'C:\\Users\\a',
      env: { Path: 'C:\\Windows\\System32;C:\\Tools' },
      isExecutable: async (candidate) => candidate === 'C:\\Tools\\agy.exe',
    }),
    { location: { path: 'C:\\Tools\\agy.exe', source: 'path' } },
  );

  // ── the handshake gate (spec R2) ──
  assert.deepStrictEqual(checkAgyHandshake(AGY_1_5_22), { ok: true, version: '1.5.22' });
  const variant = (patch: Partial<InitializeResponse>) => checkAgyHandshake({ ...AGY_1_5_22, ...patch } as InitializeResponse);
  assert.deepStrictEqual(variant({ agentInfo: { name: 'Gemini CLI', version: '0.9.0' } }), { ok: false, reason: 'wrong-agent', version: '0.9.0' });
  assert.deepStrictEqual(variant({ protocolVersion: 2 }), { ok: false, reason: 'protocol', version: '1.5.22' });
  assert.deepStrictEqual(variant({ agentCapabilities: {} }), { ok: false, reason: 'no-load-session', version: '1.5.22' });
  assert.deepStrictEqual(variant({ authMethods: [{ id: 'gemini-api-key', name: 'key' }] }), { ok: false, reason: 'no-personal-sign-in', version: '1.5.22' });
  assert.strictEqual(
    agyIncompatibleMessage({ ok: false, reason: 'protocol', version: '2.0.0' }),
    "This version of Google's agent is not one Ritemark can work with (version 2.0.0).",
  );

  // ── a real probe, against scripted agents ──
  const dir = makeTempDir('agy-probe-');
  const agent = (name: string, init: unknown) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!${process.execPath}
const fs = require('fs');
fs.writeFileSync(${JSON.stringify(file + '.seen')}, JSON.stringify({ args: process.argv.slice(2), noUpdate: process.env.AGY_CLI_DISABLE_AUTO_UPDATE || null }));
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    fs.appendFileSync(${JSON.stringify(file + '.seen')}, '\\n' + JSON.stringify(msg.params.clientCapabilities));
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: ${JSON.stringify(init)} }) + '\\n');
  }
});
`);
    fs.chmodSync(file, 0o755);
    return file;
  };
  const signed = { verifySignature: async () => ({ ok: true as const }) };
  if (process.platform !== 'win32') {
    const good = agent('agy-good', AGY_1_5_22);
    // Not Google's signature: refused before it is ever started.
    const unsigned = await checkAgy({ path: good, source: 'path' }, { verifySignature: async () => ({ ok: false, detail: 'not Google' }) });
    assert.deepStrictEqual(unsigned, { ok: false, reason: 'signature', detail: 'not Google' });
    assert.ok(!fs.existsSync(good + '.seen'), 'an unsigned copy is never started');
    assert.deepStrictEqual(
      await checkStagedAgy(good, { verifySignature: async () => ({ ok: false, detail: 'not Google' }) }),
      { ok: false, signature: true, version: undefined, message: 'not Google' },
    );
    // A real check of the scripted agent: it is not signed by Google, so the real signature check refuses it.
    if (process.platform === 'darwin') {
      assert.strictEqual((await checkAgy({ path: good, source: 'path' })).ok, false);
      assert.ok(!fs.existsSync(good + '.seen'));
    }

    assert.deepStrictEqual(await checkAgy({ path: good, source: 'downloaded' }, signed), { ok: true, version: '1.5.22' });
    const [spawned, caps] = fs.readFileSync(good + '.seen', 'utf8').split('\n').map((line) => JSON.parse(line));
    assert.deepStrictEqual(spawned, { args: ['acp', '--disable-telemetry'], noUpdate: 'true' }, 'the probe starts it as Ritemark will');
    assert.deepStrictEqual(caps, { fs: { readTextFile: false, writeTextFile: false } }, 'the probe offers no file calls');

    const other = agent('agy-other', { ...AGY_1_5_22, agentInfo: { name: 'Something else', version: '3.0.0' } });
    assert.deepStrictEqual(await checkAgy({ path: other, source: 'path' }, signed), { ok: false, reason: 'wrong-agent', version: '3.0.0' });
    assert.deepStrictEqual(await checkStagedAgy(other, signed), {
      ok: false, signature: false, version: '3.0.0', message: "This version of Google's agent is not one Ritemark can work with (version 3.0.0).",
    });

    const silent = path.join(dir, 'agy-silent');
    fs.writeFileSync(silent, `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`);
    fs.chmodSync(silent, 0o755);
    assert.deepStrictEqual(await checkAgy({ path: silent, source: 'path' }, { ...signed, timeoutMs: 1500 }), { ok: false, reason: 'no-answer' });

    // A stderr line that merely mentions "spawn" or "ENOENT" is not a start failure: only the process's own error is.
    const chatty = path.join(dir, 'agy-chatty');
    fs.writeFileSync(chatty, `#!${process.execPath}
console.error('spawn helper: ENOENT EACCES EPERM');
setInterval(() => {}, 1000);
`);
    fs.chmodSync(chatty, 0o755);
    assert.deepStrictEqual(await checkAgy({ path: chatty, source: 'path' }, { ...signed, timeoutMs: 1500 }), { ok: false, reason: 'no-answer' });
  }
  const missing = await checkAgy({ path: path.join(dir, 'does-not-exist'), source: 'setting' }, { ...signed, timeoutMs: 5000 });
  assert.strictEqual(missing.ok, false);
  assert.strictEqual(!missing.ok && missing.reason, 'not-runnable');
  assert.match(!missing.ok && missing.detail || '', /ENOENT/);

  console.log('agyBinary.test.ts: all tests passed');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
