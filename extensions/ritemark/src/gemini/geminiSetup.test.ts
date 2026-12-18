/**
 * Settings' side of Gemini (Sprint 180 PR 4b): the notice gate (the host stores its own constant, never the page's
 * value), Get Google's agent and Update, an update offered only for Ritemark's own copy, and when the row shows.
 *
 * Run: npx tsx src/gemini/geminiSetup.test.ts
 */

import assert from 'node:assert/strict';
import { GeminiSetup, geminiRowShown, updateFailureOf, type GeminiSettingsStatus } from './geminiSetup';
import { AgyInstallError } from './agyRelease';
import { GEMINI_NOTICE_VERSION } from './notice';
import type { GeminiAuth } from './geminiAuth';
import type { AgyResolution } from './agyBinary';

function fakeAuth() {
  const calls: string[] = [];
  let listener: (() => void) | null = null;
  const auth = {
    state: () => ({ state: 'signed-out' as const }),
    canSignOut: () => true,
    onDidChange: (l: () => void) => { listener = l; return () => { listener = null; }; },
    check: async () => { calls.push('check'); return { state: 'signed-out' as const }; },
    recheck: async () => { calls.push('recheck'); return { state: 'signed-out' as const }; },
    signIn: async () => { calls.push('signIn'); return { state: 'signed-in' as const }; },
    cancelSignIn: () => { calls.push('cancel'); },
    signOut: async () => { calls.push('signOut'); return { ok: true as const }; },
  };
  return { auth: auth as unknown as GeminiAuth, calls, fire: () => listener?.() };
}

function setup(extra: Partial<ConstructorParameters<typeof GeminiSetup>[0]> = {}) {
  const f = fakeAuth();
  const emitted: GeminiSettingsStatus[] = [];
  let stored: unknown;
  let resolution: AgyResolution = { location: { path: '/data/agy/1.5.24/agy', source: 'downloaded' } };
  let manifests = 0;
  const s = new GeminiSetup({
    auth: f.auth,
    settingPath: () => undefined,
    downloadRoot: () => '/data/agy',
    acceptedNotice: () => stored,
    storeAcceptedNotice: async (version) => { stored = version; },
    emit: (status) => emitted.push(status),
    resolve: async () => resolution,
    check: async () => ({ ok: true, version: resolution.location?.path.includes('1.6.0') ? '1.6.0' : '1.5.24' }),
    fetchManifest: async () => { manifests++; return { version: '1.6.0', url: 'https://storage.googleapis.com/antigravity-public/antigravity-cli/x', sha512: 'x' }; },
    download: async () => { resolution = { location: { path: '/data/agy/1.6.0/agy', source: 'downloaded' } }; return '/data/agy/1.6.0/agy'; },
    stat: async () => ({ size: 1, mtimeMs: 1 }),
    now: () => 0,
    ...extra,
  });
  return { s, f, emitted, stored: () => stored, setResolution: (r: AgyResolution) => { resolution = r; }, manifests: () => manifests };
}

void (async () => {
  // When the row shows: placed, or a test-channel launch that asks for it
  assert.equal(geminiRowShown(true, {}), true);
  assert.equal(geminiRowShown(false, {}), false);
  assert.equal(geminiRowShown(false, { RITEMARK_QA_SHOW_GEMINI: '1' }), false, 'not outside the test channel');
  assert.equal(geminiRowShown(false, { RITEMARK_BUILD_CHANNEL: 'test' }), false, 'not unasked');
  assert.equal(geminiRowShown(false, { RITEMARK_BUILD_CHANNEL: 'test', RITEMARK_QA_SHOW_GEMINI: '1' }), true);

  // The notice gate: a version that isn't today's opens nothing; today's is stored as the host's own constant
  {
    const { s, f, stored } = setup();
    await s.signIn(GEMINI_NOTICE_VERSION + 1);
    await s.signIn('1');
    await s.signIn(undefined);
    assert.deepEqual(f.calls, [], 'an old or forged notice version starts no sign-in');
    assert.equal(stored(), undefined);
    await s.signIn(GEMINI_NOTICE_VERSION);
    assert.deepEqual(f.calls, ['signIn']);
    assert.equal(stored(), GEMINI_NOTICE_VERSION, "the host's constant is stored");
  }

  // Status: Ritemark's copy, with the update Google offers; asked of Google at most once an hour
  {
    const { s, manifests } = setup();
    const first = await s.status();
    assert.deepEqual(first.install, { state: 'installed', source: 'downloaded', path: '/data/agy/1.5.24/agy', version: '1.5.24', update: '1.6.0' });
    assert.equal(first.noticeAccepted, false);
    assert.equal(first.canSignOut, true);
    await s.status();
    assert.equal(manifests(), 1, "Google's list is asked once an hour, not on every look");
  }
  {
    // A person's own agy: never an update from Ritemark, and Google isn't asked
    const { s, setResolution, manifests } = setup();
    setResolution({ location: { path: '/usr/local/bin/agy', source: 'path' } });
    const status = await s.status();
    assert.deepEqual(status.install, { state: 'installed', source: 'path', path: '/usr/local/bin/agy', version: '1.5.24' });
    assert.equal(manifests(), 0);
  }
  {
    const { s, setResolution } = setup();
    setResolution({ location: null });
    assert.deepEqual((await s.status()).install, { state: 'missing', message: "Google's agent isn't on this computer yet." });
    setResolution({ location: null, settingProblem: 'not-found' });
    assert.equal((await s.status()).install.state, 'missing');
  }
  {
    // A copy that fails Ritemark's check is refused, in Ritemark's words
    const { s } = setup({ check: async () => ({ ok: false, reason: 'signature', detail: 'not signed' }) });
    const install = (await s.status()).install;
    assert.equal(install.state, 'refused');
    assert.match(install.state === 'refused' ? install.message : '', /does not carry Google's signature/);
  }
  {
    const { s, setResolution } = setup({ check: async () => { throw new Error('must never check wrapper'); } });
    for (const reason of ['unrecognized-wrapper', 'signature'] as const) {
      setResolution({ location: null, refused: { path: '/opt/homebrew/bin/agy', reason } });
      const install = await s.install();
      assert.equal(install.state, 'refused');
      assert.ok(install.state === 'refused' && install.getAgent && install.message.includes('Homebrew installed'));
    }
  }
  {
    // Sprint 198 PR 5 review: a refused Homebrew copy, then a Get Google's agent that fails, says why, not the refusal again
    const { s, f, emitted, setResolution } = setup({ download: async () => { throw new Error('no network'); } });
    setResolution({ location: null, refused: { path: '/opt/homebrew/bin/agy', reason: 'unrecognized-wrapper' } });
    await s.getAgent();
    const failure = { state: 'check-failed', message: "Google's agent couldn't be downloaded. Check your connection and try again.", withTryAgain: "Google's agent couldn't be downloaded. Check your connection." };
    assert.deepEqual(emitted[emitted.length - 1].install, failure, 'a failed download is shown before the refusal');
    assert.deepEqual((await s.status()).install, failure, 'ordinary status reads keep the failure');
    assert.deepEqual((await s.refresh(false)).install, failure, 'opening Settings keeps the failure');
    assert.equal((await s.refresh(true)).install.state, 'refused', 'Check again clears the failure');
    assert.ok(f.calls.includes('recheck'), 'Check again refreshes Gemini availability too');
  }
  {
    // Round 2 review: a Homebrew copy found and signed but failing the start-up check keeps Check again, not a Get that
    // could never be used (the search keeps choosing the Homebrew copy)
    const { s, setResolution } = setup({ check: async () => ({ ok: false, reason: 'protocol', version: '0.1' }) });
    setResolution({ location: { path: '/opt/homebrew/Caskroom/antigravity-cli/1.5.27/antigravity', source: 'path', homebrew: true } });
    const install = await s.install();
    assert.ok(install.state === 'refused' && !install.getAgent, 'no Get Google\'s agent for a found copy');
  }
  {
    const { s, setResolution } = setup({ check: async () => ({ ok: false, reason: 'signature' }) });
    setResolution({ location: { path: '/opt/homebrew/Caskroom/antigravity-cli/1.5.27/antigravity', source: 'path', homebrew: true } });
    const install = await s.install();
    assert.ok(install.state === 'refused' && install.message.includes('Homebrew installed'), 'a found Homebrew copy that fails the signature names Homebrew');
  }

  // Review of #1189: a copy is checked once; opening Settings uses the hour's list, Check again asks anew
  {
    let checks = 0;
    const { s, manifests } = setup({ check: async () => { checks++; return { ok: true, version: '1.5.24' }; } });
    await s.status();
    await s.status();
    await s.refresh(false);
    await s.publish();
    assert.equal(checks, 1, 'an unchanged copy starts agy once, not on every status');
    assert.equal(manifests(), 1, "opening Settings again doesn't ask Google's list within the hour");
    await s.refresh(true);
    assert.equal(checks, 2, 'Check again checks the copy anew');
    assert.equal(manifests(), 2, "and asks Google's list anew");
  }

  // Get Google's agent: getting, then installed and checked; a failure says the design's sentence
  {
    const { s, f, emitted } = setup();
    await s.getAgent();
    assert.equal(emitted[0].install.state, 'getting', 'the row shows Getting… at once');
    const last = emitted[emitted.length - 1];
    assert.equal(last.install.state === 'installed' && last.install.version, '1.6.0');
    assert.ok(f.calls.includes('recheck'), 'the sign-in is asked again on the new copy, replacing a check of the old one');
  }
  {
    // A first Get that fails: the design's sentence (agy's text never shown)
    const { s, emitted, setResolution } = setup({ download: async () => { throw new AgyInstallError('hash-mismatch', 'hash mismatch for https://storage.googleapis.com/x'); } });
    setResolution({ location: null });
    await s.getAgent();
    assert.deepEqual(emitted[emitted.length - 1].install, { state: 'check-failed', message: "Google's agent didn't pass Ritemark's check, so it wasn't installed." });
  }
  {
    const { s, setResolution } = setup({ fetchManifest: async () => { throw new Error('offline'); } });
    setResolution({ location: null });
    assert.deepEqual((await s.getAgent()).install, { state: 'check-failed', message: "Google's agent couldn't be downloaded. Check your connection and try again.", withTryAgain: "Google's agent couldn't be downloaded. Check your connection." });
    setResolution({ location: { path: '/usr/local/bin/agy', source: 'path' } });
    assert.equal((await s.status()).install.state, 'installed');
    setResolution({ location: null });
    assert.equal((await s.status()).install.state, 'missing', 'uninstall does not revive an old Get failure');
  }
  {
    let settingPath: string | undefined;
    const { s, setResolution } = setup({ settingPath: () => settingPath, download: async () => { throw new Error('offline'); } });
    setResolution({ location: null });
    await s.getAgent();
    settingPath = '/another/agy';
    setResolution({ location: null, settingProblem: 'not-found' });
    assert.equal((await s.status()).install.state, 'missing', 'a changed setting clears the failure');
    await s.getAgent();
    settingPath = '/different/agy';
    assert.equal((await s.status()).install.state, 'missing', 'a new setting with the same resolution also clears the failure');
  }
  {
    const { s, setResolution } = setup({ download: async () => { throw new AgyInstallError('signature', 'bad signature'); } });
    setResolution({ location: null, refused: { path: '/opt/homebrew/bin/agy', reason: 'signature' } });
    await s.getAgent();
    assert.equal((await s.status()).install.state, 'check-failed');
    setResolution({ location: null });
    assert.equal((await s.status()).install.state, 'missing', 'removing a refused wrapper clears the failure');
  }
  for (const reason of ['download', 'hash-mismatch'] as const) {
    // An Update that fails leaves the copy that works in place and says why.
    const { s, emitted, setResolution } = setup({ download: async () => { throw new AgyInstallError(reason, 'failed'); } });
    await s.getAgent();
    const last = emitted[emitted.length - 1].install;
    assert.equal(last.state === 'installed' && last.version, '1.5.24', 'the working copy stays');
    assert.equal(last.state === 'installed' && last.updateFailed, reason === 'download' ? 'download' : 'check');
    setResolution({ location: null });
    assert.equal((await s.status()).install.state, 'missing', 'uninstall clears an old failed Update');
  }
  {
    // Before activation said where Ritemark's copies live, nothing is downloaded
    let downloads = 0;
    const { s } = setup({ downloadRoot: () => undefined, download: async () => { downloads++; return ''; } });
    await s.getAgent();
    assert.equal(downloads, 0);
  }

  // A sign-in change reaches the page by itself
  {
    const { s, f, emitted } = setup();
    f.fire();
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.ok(emitted.length >= 1, 'the page hears a sign-in change');
    s.dispose();
  }

  // Sprint 180 PR 6: a failed Get or Update says whether it didn't download or didn't pass Ritemark's check
  assert.equal(updateFailureOf(new AgyInstallError('download', 'x')), 'download');
  assert.equal(updateFailureOf(new AgyInstallError('manifest', 'x')), 'download');
  assert.equal(updateFailureOf(new AgyInstallError('signature', 'x')), 'check');
  assert.equal(updateFailureOf(new AgyInstallError('hash-mismatch', 'x')), 'check');
  assert.equal(updateFailureOf(new Error("Google's release list could not be reached.")), 'download');

  console.log('geminiSetup: all checks passed');
})().catch((error) => { console.error(error); process.exit(1); });

