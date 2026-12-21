import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { resolveTelegramApp } from './telegramApp';

const extensionRoot = path.resolve(__dirname, '../..');
const scripts = path.resolve(extensionRoot, '../../scripts');
const apiId = '12345';
const apiHash = '0'.repeat(32);
const identityEnv = {
  RITEMARK_TELEGRAM_API_ID: apiId,
  RITEMARK_TELEGRAM_API_HASH: apiHash,
};
// Never use the machine's release configuration or CI credentials in a test.
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  SystemRoot: process.env.SystemRoot,
  RITEMARK_GOOGLE_CLIENT_ID: 'fake.apps.googleusercontent.com',
  RITEMARK_GOOGLE_CLIENT_SECRET: 'fake-google-client-secret',
};

function assertHidden(output: string, values = [apiId, apiHash]) {
  for (const value of [...values, 'fake-google-client-secret', 'file-google-secret']) {
    assert.ok(!output.includes(value), 'Identity leaked into output');
  }
}

function fixture(run: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'telegram-app-'));
  try {
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('source runs resolve a valid identity and reject missing or malformed values', () => {
  assert.deepEqual(resolveTelegramApp(identityEnv), { apiId: 12345, apiHash });
  assert.equal(resolveTelegramApp({}), null);
  assert.equal(resolveTelegramApp({ ...identityEnv, RITEMARK_TELEGRAM_API_ID: '12x345' }), null);
  assert.equal(resolveTelegramApp({ ...identityEnv, RITEMARK_TELEGRAM_API_HASH: 'A'.repeat(32) }), null);
});

test('release esbuild refuses missing or malformed identity without logging values', () => {
  const cases = [
    { id: '', hash: apiHash, variable: 'RITEMARK_TELEGRAM_API_ID' },
    { id: 'fake-id', hash: apiHash, variable: 'RITEMARK_TELEGRAM_API_ID' },
    { id: apiId, hash: '', variable: 'RITEMARK_TELEGRAM_API_HASH' },
    { id: apiId, hash: 'A'.repeat(32), variable: 'RITEMARK_TELEGRAM_API_HASH' },
    { id: apiId, hash: apiHash + '0', variable: 'RITEMARK_TELEGRAM_API_HASH' },
  ];
  for (const { id, hash, variable } of cases) {
    const result = spawnSync(process.execPath, ['esbuild.config.mjs'], {
      cwd: extensionRoot, encoding: 'utf8',
      env: {
        ...env,
        RITEMARK_REQUIRE_TELEGRAM_APP: '1',
        RITEMARK_TELEGRAM_API_ID: id,
        RITEMARK_TELEGRAM_API_HASH: hash,
      },
    });
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1, output);
    assert.match(output, /release build refused/);
    assert.ok(output.includes(variable));
    assertHidden(output, [id, hash].filter(Boolean));
  }
});

test('a release esbuild with no identity at all warns loudly and goes on (QR setup off)', () => {
  const result = spawnSync(process.execPath, ['esbuild.config.mjs'], {
    cwd: extensionRoot, encoding: 'utf8',
    env: { ...env, RITEMARK_REQUIRE_TELEGRAM_APP: '1', RITEMARK_TELEGRAM_API_ID: '', RITEMARK_TELEGRAM_API_HASH: '' },
  });
  const output = result.stdout + result.stderr;
  assert.equal(result.status, 0, output);
  assert.match(output, /Telegram identity missing: QR setup is off in this build/);
});

test('bundle check reads the real esbuild output and refuses absent, malformed or stale identity', () => {
  fixture(dir => {
    let bundle = path.join(dir, 'phoneHost.js');
    const check = (expected = {}, flags: string[] = []) => {
      const result = spawnSync(process.execPath, [path.join(scripts, 'check-telegram-app-build.mjs'), ...flags, bundle], {
        encoding: 'utf8', env: { ...env, ...expected },
      });
      assertHidden(result.stdout + result.stderr, [apiId, apiHash, 'A'.repeat(32), '54321']);
      return result.status;
    };
    const compile = (id: string, hash: string, entry = 'telegramApp') => {
      buildSync({
        entryPoints: [path.join(extensionRoot, 'src/phone', entry + '.ts')],
        outfile: bundle, bundle: true, format: 'cjs', platform: 'node', target: 'node20',
        external: ['ogg-opus-decoder', 'codec-parser'],
        define: {
          __RITEMARK_TELEGRAM_API_ID__: JSON.stringify(id),
          __RITEMARK_TELEGRAM_API_HASH__: JSON.stringify(hash),
          __RITEMARK_TELEGRAM_WASM__: '""',
        },
      });
    };
    assert.equal(check(), 2);
    fs.writeFileSync(bundle, 'const unrelated = { apiId: "12345", apiHash: "' + apiHash + '" };');
    assert.equal(check(), 1);
    compile('', '');
    assert.equal(check(), 1);
    // A test build may go without the identity (QR setup off): the build's check warns, shipping refuses.
    assert.equal(check({}, ['--warn-if-missing']), 0);
    // Empty defines stay empty even when the source environment has credentials.
    assert.equal(require(bundle).resolveTelegramApp(identityEnv), null);
    compile(apiId, 'A'.repeat(32));
    assert.equal(check(), 1);
    compile('fake-id', apiHash);
    assert.equal(check(), 1);
    // Load the valid fixture under its own name to avoid the dev bundle's module cache.
    bundle = path.join(dir, 'configured.js');
    compile(apiId, apiHash);
    assert.equal(check(), 0);
    assert.equal(check(identityEnv), 0);
    assert.equal(check({ ...identityEnv, RITEMARK_TELEGRAM_API_ID: '54321' }), 1);
    assert.equal(check({ ...identityEnv, RITEMARK_TELEGRAM_API_HASH: '1'.repeat(32) }), 1);
    assert.deepEqual(require(bundle).resolveTelegramApp({}), { apiId: 12345, apiHash });
    delete require.cache[bundle];
    // The production entry point must carry the same literal even after bundling.
    bundle = path.join(dir, 'phone-host-entry.js');
    compile(apiId, apiHash, 'phoneHost');
    assert.equal(check(identityEnv), 0);
  });
});

test('release environment loader uses environment first and parses only the named keys', () => {
  fixture(dir => {
    const file = path.join(dir, 'release.env');
    fs.writeFileSync(file, [
      'RITEMARK_GOOGLE_CLIENT_ID=file.apps.googleusercontent.com',
      'RITEMARK_GOOGLE_CLIENT_SECRET=file-google-secret',
      'RITEMARK_TELEGRAM_API_ID=  "12345"  ',
      `RITEMARK_TELEGRAM_API_HASH= '${apiHash}' `,
      'UNRELATED=$(echo SHOULD_NOT_RUN)',
    ].join('\r\n'));
    const load = (overrides = {}, assertions = '') => spawnSync('bash', [
      '-c',
      `set -e; source "$1"; ritemark_load_google_oauth_env; ${assertions}`,
      'bash', path.join(scripts, 'google-oauth-release-env.sh').replace(/\\/g, '/'),
    ], {
      encoding: 'utf8',
      env: { ...env, RITEMARK_RELEASE_ENV: file.replace(/\\/g, '/'), ...overrides },
    });
    const success = load(
      { EXPECTED_HASH: apiHash, RITEMARK_GOOGLE_CLIENT_SECRET: '' },
      '[[ "$RITEMARK_TELEGRAM_API_ID" == 12345 && "$RITEMARK_TELEGRAM_API_HASH" == "$EXPECTED_HASH" && "$RITEMARK_REQUIRE_TELEGRAM_APP" == 1 && "$RITEMARK_REQUIRE_GOOGLE_OAUTH" == 1 && "$RITEMARK_GOOGLE_CLIENT_ID" == fake.apps.googleusercontent.com && "$RITEMARK_GOOGLE_CLIENT_SECRET" == file-google-secret && -z "${UNRELATED:-}" ]]',
    );
    assert.equal(success.status, 0, success.stdout + success.stderr);
    assertHidden(success.stdout + success.stderr);
    const override = load({ RITEMARK_TELEGRAM_API_ID: '54321' }, '[[ "$RITEMARK_TELEGRAM_API_ID" == 54321 ]]');
    assert.equal(override.status, 0);
    assertHidden(override.stdout + override.stderr, ['54321', apiHash]);
    for (const [variable, value] of [
      ['RITEMARK_TELEGRAM_API_ID', 'invalid-id'],
      ['RITEMARK_TELEGRAM_API_HASH', 'A'.repeat(32)],
    ]) {
      const result = load({ [variable]: value });
      assert.equal(result.status, 1);
      assert.ok(result.stderr.includes(variable));
      assertHidden(result.stdout + result.stderr, [value, apiId, apiHash]);
    }
    fs.unlinkSync(file);
    // An RC may be built before the identity is set: the build goes on with one loud line; shipping is refused later.
    const missing = load();
    assert.equal(missing.status, 0);
    assert.match(missing.stderr, /Telegram identity missing: QR setup is off in this build/);
  });
});

test('local setup replaces only the two identity lines, keeps the file private and rejects invalid input', () => {
  fixture(dir => {
    const file = path.join(dir, 'release.env');
    const before = 'RITEMARK_GOOGLE_CLIENT_ID=fake.apps.googleusercontent.com\n# Keep this comment\nRITEMARK_TELEGRAM_API_ID=54321\nRITEMARK_TELEGRAM_API_HASH=' + '1'.repeat(32) + '\n';
    fs.writeFileSync(file, before);
    const setup = (id: string, hash: string) => spawnSync('bash', [
      path.join(scripts, 'set-telegram-app-identity.sh').replace(/\\/g, '/'),
    ], {
      input: `${id}\n${hash}\nn\n`, encoding: 'utf8',
      env: { ...env, RITEMARK_RELEASE_ENV: file.replace(/\\/g, '/'), RITEMARK_TEST_PIPED_INPUT: '1' },
    });
    const invalid = setup(apiId, 'A'.repeat(32));
    assert.equal(invalid.status, 1);
    assertHidden(invalid.stdout + invalid.stderr, [apiId, 'A'.repeat(32)]);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    const valid = setup(apiId, apiHash);
    assert.equal(valid.status, 0, valid.stdout + valid.stderr);
    assertHidden(valid.stdout + valid.stderr);
    assert.equal(fs.readFileSync(file, 'utf8'), `RITEMARK_GOOGLE_CLIENT_ID=fake.apps.googleusercontent.com\n# Keep this comment\nRITEMARK_TELEGRAM_API_ID=${apiId}\nRITEMARK_TELEGRAM_API_HASH=${apiHash}\n`);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });
});

test('confirmed setup sends each GitHub secret on stdin and suppresses command output', () => {
  fixture(dir => {
    const file = path.join(dir, 'release.env');
    const calls = path.join(dir, 'calls');
    // This stand-in never contacts GitHub. It fails if the helper adds a value
    // to the argument list, and records the variable names only.
    const stub = `gh() {
  [[ "$#" == 5 && "$1" == secret && "$2" == set && "$4" == --repo && "$5" == ProductoryHQ/ritemark-native ]] || return 1
  local value
  value="$(cat)"
  case "$3" in
    RITEMARK_TELEGRAM_API_ID) [[ "$value" == ${apiId} ]] || return 1 ;;
    RITEMARK_TELEGRAM_API_HASH) [[ "$value" == ${apiHash} ]] || return 1 ;;
    *) return 1 ;;
  esac
  printf '%s\\n' "$3" >> "$TEST_CALLS"
  printf '%s\\n' "$value" >&2
}
source "$1"`;
    const result = spawnSync('bash', [
      '-c', stub, 'bash',
      path.join(scripts, 'set-telegram-app-identity.sh').replace(/\\/g, '/'),
    ], {
      input: `${apiId}\n${apiHash}\ny\n`, encoding: 'utf8',
      env: {
        ...env,
        RITEMARK_RELEASE_ENV: file.replace(/\\/g, '/'),
        RITEMARK_TEST_PIPED_INPUT: '1',
        TEST_CALLS: calls.replace(/\\/g, '/'),
      },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertHidden(result.stdout + result.stderr);
    assert.equal(fs.readFileSync(calls, 'utf8'), 'RITEMARK_TELEGRAM_API_ID\nRITEMARK_TELEGRAM_API_HASH\n');
  });
});

test('over ssh, with gh outside PATH, the GitHub step finds it in a Homebrew folder or says it is missing', { skip: process.platform === 'win32' }, () => {
  fixture(dir => {
    const file = path.join(dir, 'release.env').replace(/\\/g, '/');
    const bin = path.join(dir, 'brew-bin');
    const calls = path.join(dir, 'calls');
    fs.mkdirSync(bin);
    const run = (searchDirs: string) => spawnSync('/bin/bash', [path.join(scripts, 'set-telegram-app-identity.sh').replace(/\\/g, '/')], {
      input: `${apiId}\n${apiHash}\ny\n`, encoding: 'utf8',
      // PATH as a command run through ssh gets it: no Homebrew folder, so no gh.
      env: { ...env, PATH: '/usr/bin:/bin', RITEMARK_RELEASE_ENV: file, RITEMARK_TEST_PIPED_INPUT: '1', RITEMARK_GH_SEARCH_DIRS: searchDirs },
    });
    const missing = run(path.join(dir, 'empty').replace(/\\/g, '/'));
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /gh tool isn't on this Mac's PATH/);
    assertHidden(missing.stdout + missing.stderr);
    // A stand-in gh in the Homebrew folder: records the secret names only, never contacts GitHub.
    fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/bash\ncat >/dev/null\nprintf '%s\\n' "$3" >> "${calls.replace(/\\/g, '/')}"\n`, { mode: 0o755 });
    const found = run(bin.replace(/\\/g, '/'));
    assert.equal(found.status, 0, found.stdout + found.stderr);
    assertHidden(found.stdout + found.stderr);
    assert.equal(fs.readFileSync(calls, 'utf8'), 'RITEMARK_TELEGRAM_API_ID\nRITEMARK_TELEGRAM_API_HASH\n');
  });
});

test('the helper refuses piped input without a terminal, so values are never echoed over a bare ssh', () => {
  const result = spawnSync('bash', [path.join(scripts, 'set-telegram-app-identity.sh').replace(/\\/g, '/')], {
    input: '12345\n' + '0'.repeat(32) + '\nn\n', encoding: 'utf8', env: { ...env, RITEMARK_RELEASE_ENV: '/nonexistent/release.env' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ssh -t/);
});
