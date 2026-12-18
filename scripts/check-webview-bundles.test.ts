import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const checker = fileURLToPath(new URL('./check-webview-bundles.sh', import.meta.url));

test('bundle checker accepts the minimum sizes and reports each broken invariant', (t) => {
  const media = mkdtempSync(join(tmpdir(), 'webview bundles-'));
  t.after(() => rmSync(media, { recursive: true, force: true }));

  const write = (name: string, text: string) => writeFileSync(join(media, name), text);
  const check = () => spawnSync('bash', [checker, media], { encoding: 'utf8' });

  write('webview.js', 'ai-sidebar'.padEnd(500000));
  write('office-preview.js', 'ritemark-docx ritemark-pptx'.padEnd(200000));
  write('webview.NOTICES.txt', 'Notices');
  write('office-preview.NOTICES.txt', 'Notices');
  let result = check();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout, '');

  write('webview.js', '@tailwind base lastRenderedPageBreak data-pptx-background-image'.padEnd(499999));
  write('office-preview.js', '@tailwind base'.padEnd(199999));
  write('webview.NOTICES.txt', '');
  rmSync(join(media, 'office-preview.NOTICES.txt'));
  result = check();
  const errors = [
    'ERROR: webview.js too small (499999 bytes, need >500KB)',
    'ERROR: office-preview.js too small (199999 bytes, need >200KB)',
    'ERROR: media/webview.NOTICES.txt missing or empty (run npm run build in extensions/ritemark/webview)',
    'ERROR: media/office-preview.NOTICES.txt missing or empty (run npm run build in extensions/ritemark/webview)',
    'ERROR: webview.js contains raw @tailwind (CSS not processed)',
    'ERROR: office-preview.js contains raw @tailwind (CSS not processed)',
    'ERROR: webview.js missing ai-sidebar routing key (bundle stale or AI panel removed)',
    'ERROR: office-preview.js missing the Word viewer (ritemark-docx) - bundle stale or stubbed',
    'ERROR: webview.js contains the Word renderer; it belongs in office-preview.js only',
    'ERROR: office-preview.js missing the PowerPoint viewer (ritemark-pptx) - bundle stale or stubbed',
    'ERROR: webview.js contains the PowerPoint renderer; it belongs in office-preview.js only',
  ];
  assert.equal(result.status, errors.length, result.stderr || result.stdout);
  assert.equal(result.stdout, errors.join('\n') + '\n');
});

test('local validation permits a clean checkout but rejects a partial build', (t) => {
  const media = mkdtempSync(join(tmpdir(), 'webview local-'));
  t.after(() => rmSync(media, { recursive: true, force: true }));
  const check = (...args: string[]) => spawnSync('bash', [checker, media, ...args], { encoding: 'utf8' });

  assert.notEqual(check().status, 0, 'CI requires all generated outputs');
  assert.equal(check('--if-built').status, 0, 'local validation allows a clean checkout');

  // A lone notices file is already a partial build.
  writeFileSync(join(media, 'webview.NOTICES.txt'), 'Notices');
  assert.notEqual(check('--if-built').status, 0, 'one output alone is a partial build');

  writeFileSync(join(media, 'webview.js'), 'ai-sidebar'.padEnd(500000));
  const result = check('--if-built');
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /office-preview\.js too small/);
  assert.match(result.stdout, /office-preview\.NOTICES\.txt missing or empty/);
});
