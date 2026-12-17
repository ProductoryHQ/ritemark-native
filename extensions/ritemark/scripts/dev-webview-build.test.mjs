import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../../scripts/build-dev-webview-if-needed.sh', import.meta.url));

test('dev webview builds for a missing or stale bundle and skips a fresh one', {
  skip: process.platform === 'win32' && 'Bash dev launcher',
}, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dev-webview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const extension = join(root, 'extension with spaces');
  const webview = join(extension, 'webview');
  const source = join(webview, 'src', 'nested', 'editor.css');
  const bundle = join(extension, 'media', 'webview.js');
  mkdirSync(join(webview, 'src', 'nested'), { recursive: true });
  mkdirSync(join(extension, 'media'));
  writeFileSync(source, '');
  utimesSync(source, 200, 200);
  writeFileSync(join(root, 'npm'), '#!/bin/sh\nprintf "npm %s in %s\\n" "$*" "${PWD##*/}"\n', { mode: 0o755 });

  const run = () => {
    const result = spawnSync('bash', [script, extension], {
      encoding: 'utf8',
      env: { ...process.env, PATH: root + delimiter + process.env.PATH },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };

  assert.match(run(), /^npm run build in webview$/m, 'missing bundle');
  writeFileSync(bundle, 'built webview');
  for (const output of ['office-preview.js', 'office-preview.NOTICES.txt', 'webview.NOTICES.txt']) {
    writeFileSync(join(extension, 'media', output), 'built output');
  }
  utimesSync(bundle, 100, 100);
  assert.match(run(), /^npm run build in webview$/m, 'stale bundle');
  utimesSync(bundle, 300, 300);
  assert.equal(run(), '', 'fresh bundle');
  // Review of #1350: the build's own inputs count too.
  const lockfile = join(webview, 'package-lock.json');
  writeFileSync(lockfile, '{}');
  utimesSync(lockfile, 400, 400);
  assert.match(run(), /^npm run build in webview$/m, 'newer lockfile');
  utimesSync(lockfile, 200, 200);
  rmSync(join(extension, 'media', 'office-preview.js'));
  assert.match(run(), /^npm run build in webview$/m, 'missing Office preview despite a fresh main bundle');
});
