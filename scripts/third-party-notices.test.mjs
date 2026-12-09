// Sprint 186 (review of #1264): the bundles' third-party notices are complete. Every package section carries its
// licence text (the package's own file, the declared licence's standard text, or an explicit "not found" marker),
// never a bare header; webview.js credits its assets first; packages are in code-unit order (no locale).
// Run: node --test scripts/third-party-notices.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const media = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../extensions/ritemark/media');
const SEP = `\n\n${'='.repeat(78)}\n\n`;
const sections = (file) => fs.readFileSync(path.join(media, file), 'utf8').trimEnd().split(SEP);

for (const [file, fixed] of [['webview.NOTICES.txt', 2], ['office-preview.NOTICES.txt', 1]]) {
  test(`${file}: no package section is a bare header`, () => {
    const packages = sections(file).slice(fixed);
    assert.ok(packages.length > 0);
    const bare = packages.filter((s) => !s.trim().includes('\n'));
    assert.deepEqual(bare, []);
  });
  test(`${file}: packages in code-unit order`, () => {
    const names = sections(file).slice(fixed).map((s) => s.split('\n')[0]);
    const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    assert.deepEqual(names, sorted);
  });
}

test('webview.NOTICES.txt credits its assets first: the faces and the fonts with the OFL text', () => {
  const assets = sections('webview.NOTICES.txt')[1];
  assert.match(assets, /^Assets in this bundle/);
  assert.match(assets, /Notionists by Zoish - CC0 1\.0/);
  assert.match(assets, /Sofia Sans 4\.101/);
  assert.match(assets, /Carlito: Copyright 2013 The Carlito Project Authors/);
  assert.match(assets, /SIL OPEN FONT LICENSE Version 1\.1/);
});
