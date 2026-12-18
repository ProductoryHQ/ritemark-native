/**
 * Tests for agySignature — Sprint 180 R2: Google's own code signature before the first launch.
 *
 * Run: npx tsx src/gemini/agySignature.test.ts
 */

import assert from 'assert';
import { GOOGLE_CODE_REQUIREMENT, subjectIsGoogle, verifyGoogleSignature, windowsPowerShellEnv, type ProcessRunner } from './agySignature';
import { resolveAgy } from './agyBinary';
import { makeTempDir } from '../testing/tempDir';

function runner(reply: { status: number | null; stdout?: string; stderr?: string }, calls: unknown[][] = []): ProcessRunner {
  return async (command, args, options) => {
    calls.push([command, args, options?.env?.RITEMARK_AGY_PATH]);
    return { status: reply.status, stdout: reply.stdout ?? '', stderr: reply.stderr ?? '' };
  };
}

async function run() {
  // ── macOS: codesign checks the requirement itself ──
  {
    const calls: unknown[][] = [];
    assert.deepStrictEqual(await verifyGoogleSignature('/a/antigravity', 'darwin', runner({ status: 0 }, calls)), { ok: true });
    assert.deepStrictEqual(calls, [['/usr/bin/codesign', ['--verify', '--strict', `-R=${GOOGLE_CODE_REQUIREMENT}`, '/a/antigravity'], undefined]]);
    assert.match(GOOGLE_CODE_REQUIREMENT, /anchor apple generic/);
    assert.match(GOOGLE_CODE_REQUIREMENT, /leaf\[subject\.OU\] = "EQHXZ8M8AV"/);
    assert.deepStrictEqual(
      await verifyGoogleSignature('/a/antigravity', 'darwin', runner({ status: 3, stderr: '/a/antigravity: code failed to satisfy specified code requirement(s)\n' })),
      { ok: false, detail: '/a/antigravity: code failed to satisfy specified code requirement(s)' },
    );
  }

  // #1288: codesign gets the real Caskroom binary and the same pinned requirement, never the Homebrew script.
  {
    const calls: unknown[][] = [];
    const wrapper = '/usr/local/bin/agy';
    const link = '/usr/local/Caskroom/antigravity-cli/current/antigravity';
    const target = '/usr/local/Caskroom/antigravity-cli/1.5.24/antigravity';
    const result = await resolveAgy({
      downloadRoot: makeTempDir('agy-signature-'), platform: 'darwin', env: { PATH: '/usr/local/bin' },
      isExecutable: async (candidate) => candidate === wrapper,
      wrapperFs: {
        realpath: (file) => file === link ? target : file,
        readPrefix: (file) => file === wrapper ? Buffer.from(`#!/bin/bash\nexec env AGY_CLI_DISABLE_AUTO_UPDATE=true "${link}" "$@"\n`) : Buffer.from('cffaedfe', 'hex'),
      },
      verifySignature: (file) => verifyGoogleSignature(file, 'darwin', runner({ status: 3, stderr: 'not signed by Google' }, calls)),
    });
    assert.deepStrictEqual(result, { location: null, refused: { path: target, reason: 'signature' } });
    assert.deepStrictEqual(calls, [['/usr/bin/codesign', ['--verify', '--strict', `-R=${GOOGLE_CODE_REQUIREMENT}`, target], undefined]]);
  }

  // ── macOS, for real: an Apple-signed program is not Google's ──
  if (process.platform === 'darwin') {
    const result = await verifyGoogleSignature('/bin/ls', 'darwin');
    assert.strictEqual(result.ok, false, '/bin/ls is signed, but not by Google');
  }

  // ── Windows: Authenticode valid and signed by Google LLC; the path goes through the environment ──
  {
    const calls: unknown[][] = [];
    const google = JSON.stringify({ status: 'Valid', subject: 'CN=Google LLC\r\nO=Google LLC\r\nL=Mountain View\r\nS=California\r\nC=US\r\n' });
    assert.deepStrictEqual(await verifyGoogleSignature('C:\\a\\antigravity.exe', 'win32', runner({ status: 0, stdout: google }, calls)), { ok: true });
    const [command, args, pathEnv] = calls[0] as [string, string[], string];
    assert.match(command, /WindowsPowerShell\\v1\.0\\powershell\.exe$/);
    assert.ok(!args.join(' ').includes('antigravity.exe'), 'the path never enters the script text');
    const script = args[args.length - 1];
    assert.match(script, /Import-Module \(Join-Path \$PSHOME 'Modules\\Microsoft\.PowerShell\.Security\\Microsoft\.PowerShell\.Security\.psd1'\)/, 'the module is loaded from $PSHOME, never by name');
    assert.match(script, /SubjectName\.Format\(\$true\)/, 'one RDN per line');
    assert.strictEqual(pathEnv, 'C:\\a\\antigravity.exe');

    const notValid = JSON.stringify({ status: 'HashMismatch', subject: 'CN=Google LLC\r\nO=Google LLC' });
    assert.deepStrictEqual(await verifyGoogleSignature('x.exe', 'win32', runner({ status: 0, stdout: notValid })), { ok: false, detail: 'Signature status: HashMismatch' });
    const otherSigner = JSON.stringify({ status: 'Valid', subject: 'CN=Google LLC Tools, O=Not Google LLC' });
    assert.strictEqual((await verifyGoogleSignature('x.exe', 'win32', runner({ status: 0, stdout: otherSigner }))).ok, false);
    assert.strictEqual((await verifyGoogleSignature('x.exe', 'win32', runner({ status: 0, stdout: 'garbage' }))).ok, false);
    assert.strictEqual((await verifyGoogleSignature('x.exe', 'win32', runner({ status: 1, stderr: 'boom' }))).ok, false);
  }

  // PowerShell 7's module path breaks Windows PowerShell's Get-AuthenticodeSignature (CI, 3 December 2026).
  assert.deepStrictEqual(
    windowsPowerShellEnv({ Path: 'C:\\Windows', PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules', psmodulepath: 'x' }, 'C:\\a.exe'),
    { Path: 'C:\\Windows', RITEMARK_AGY_PATH: 'C:\\a.exe' },
  );

  assert.ok(subjectIsGoogle('CN=Google LLC\r\nO=Google LLC\r\nC=US'));
  assert.ok(subjectIsGoogle('CN=Google LLC\nO=Google LLC'));
  assert.strictEqual(subjectIsGoogle('CN=Evil\nO=Google LLC Fake'), false);
  assert.strictEqual(subjectIsGoogle('CN=O=Google LLC'), false);
  assert.strictEqual(subjectIsGoogle('CN="x, O=Google LLC, y"\nO=Evil Corp'), false, 'a quoted comma is not a separate part');
  assert.strictEqual(subjectIsGoogle('CN=Google LLC, O=Google LLC, C=US'), false, 'only the one-per-line form is read');
  assert.strictEqual((await verifyGoogleSignature('/a', 'linux', runner({ status: 0 }))).ok, false, 'no check means no launch');

  console.log('agySignature.test.ts: all tests passed');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
