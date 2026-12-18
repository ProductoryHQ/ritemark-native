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
      wrapperFs: { realpath: () => { throw new Error('mock path'); }, readPrefix: () => { throw new Error('mock path'); } },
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

  // #1288: Homebrew's wrapper is read as data; only its canonical, Google-signed Mach-O is returned.
  const wrapper = '/opt/homebrew/bin/agy';
  const binary = '/opt/homebrew/Caskroom/antigravity-cli/1.5.24/antigravity';
  const macho = Buffer.from('cffaedfe', 'hex');
  const fixture = `#!/bin/bash\nexec env AGY_CLI_DISABLE_AUTO_UPDATE=true "${binary}" "$@"\n`;
  const verified: string[] = [];
  const resolveWrapper = (contents: string | Buffer, realTarget = binary, signed = true, root = path.join(downloadRoot, 'none')) =>
    resolveWith([wrapper], {
      downloadRoot: root,
      wrapperFs: {
        realpath: (file) => file === wrapper ? wrapper : realTarget,
        readPrefix: (file) => file === wrapper ? Buffer.from(contents) : macho,
      },
      verifySignature: async (file) => {
        verified.push(file);
        return signed ? { ok: true } : { ok: false, detail: 'not Google' };
      },
    });
  for (const text of [fixture, fixture.replace('env ', ''), fixture.replace('env ', '/usr/bin/env '), fixture.replace('env AGY_CLI_DISABLE_AUTO_UPDATE=true ', ''), fixture.replace('/bin/bash', '/usr/bin/env bash')]) {
    verified.length = 0;
    const result = await resolveWrapper(text);
    assert.deepStrictEqual(result, { location: { path: binary, source: 'path', homebrew: true } });
    assert.deepStrictEqual(verified, [binary], 'only the canonical binary is signature checked');
    assert.equal(result.location && agyEnv(result.location, base).AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
  }
  const refusal = { location: null, refused: { path: wrapper, reason: 'unrecognized-wrapper' } };
  for (const text of [
    fixture + 'echo extra\n', fixture + '\n', fixture.replace('exec ', 'source '), fixture.replace('exec ', 'echo extra; exec '),
    fixture.replace(binary, 'antigravity'), fixture.replace(binary, '$HOME/antigravity'), fixture.replace(binary, '/tmp/antigravity'),
    fixture.replace('"$@"', '"$*"'), fixture.replace('/bin/bash', '/bin/sh'), 'x'.repeat(4097),
  ]) {
    verified.length = 0;
    // The absolute /tmp path stays outside the cask after realpath.
    assert.deepStrictEqual(await resolveWrapper(text, text.includes('/tmp/antigravity') ? '/tmp/antigravity' : binary), refusal, text.slice(0, 100));
    assert.deepStrictEqual(verified, [], 'an unrecognized wrapper never reaches the signature check');
  }
  assert.deepStrictEqual(await resolveWrapper(fixture, '/tmp/escaped'), refusal, 'a target symlink outside Caskroom is refused');
  assert.deepStrictEqual(await resolveWrapper(fixture, '/opt/homebrew/Caskroom/antigravity-cli-other/antigravity'), refusal);
  assert.deepStrictEqual(await resolveWrapper(fixture, '/usr/local/Caskroom/antigravity-cli/1.5.24/antigravity'), refusal, 'the target must belong to the same prefix');
  assert.deepStrictEqual(await resolveWith([wrapper], {
    downloadRoot: path.join(downloadRoot, 'none'),
    wrapperFs: { realpath: (file) => file, readPrefix: (file) => {
      if (file === wrapper) return Buffer.from(fixture);
      throw new Error('not a regular file');
    } },
    verifySignature: async () => { throw new Error('a nonregular target must not be checked'); },
  }), refusal);
  assert.deepStrictEqual(await resolveWrapper(fixture, binary, false), { location: null, refused: { path: binary, reason: 'signature' } });
  assert.deepStrictEqual(verified, [binary], 'the failed signature belongs to the target');
  // The wrapper exactly as Homebrew wrote it on the Mac mini (antigravity-cli 1.5.27, 18 December 2026)
  const realBinary = '/opt/homebrew/Caskroom/antigravity-cli/1.5.27,6126849739325440/antigravity';
  const realWrapper = `#!/bin/bash\nAGY_CLI_DISABLE_AUTO_UPDATE="true" exec "${realBinary}"  "$@"\n`;
  assert.deepStrictEqual((await resolveWrapper(realWrapper, realBinary)).location?.path, realBinary, 'the real Homebrew wrapper resolves to its Caskroom binary');
  assert.deepStrictEqual(await resolveWrapper(`#!/bin/bash\nAGY_CLI_DISABLE_AUTO_UPDATE="true" exec "${realBinary}" "$@"; rm -rf ~\n`, realBinary), refusal, 'anything after "$@" is refused');
  verified.length = 0;
  assert.deepStrictEqual(await resolveWrapper(macho), { location: { path: wrapper, source: 'path' } });
  assert.deepStrictEqual(verified, [], 'the normal Mach-O candidate keeps the existing check path');
  assert.deepStrictEqual(await resolveWrapper(fixture + 'echo extra\n', binary, true, downloadRoot), { location: { path: downloaded, source: 'downloaded' } }, 'Get Google\'s agent can recover from a refused wrapper');
  assert.deepStrictEqual(await resolveWrapper(fixture, binary, false, downloadRoot), { location: { path: downloaded, source: 'downloaded' } }, 'Get Google\'s agent can also recover from an unsigned cask binary');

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
