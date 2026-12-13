// safeMatter: front matter that would run code is refused, never run (security, 13 Dec 2026).
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { safeMatter, stringifyFrontMatter } from './safeMatter';
import { joinFrontMatter, splitFrontMatter } from '../editorSync/frontMatter';
import { parseRole } from '../roles/roleFiles';

const g = globalThis as { RITEMARK_FM_RAN?: number };
const RUN = 'globalThis.RITEMARK_FM_RAN = 1; ({ name: "x" })';

for (const lang of ['js', 'javascript', 'coffee', 'coffeescript', 'cson']) {
  test(`---${lang} front matter is refused and never run`, () => {
    g.RITEMARK_FM_RAN = 0;
    assert.throws(() => safeMatter(`---${lang}\n${RUN}\n---\nbody\n`));
    assert.equal(g.RITEMARK_FM_RAN, 0);
  });
}

test('YAML and JSON front matter read as before', () => {
  assert.deepEqual(safeMatter('---\ntitle: A\n---\nbody\n').data, { title: 'A' });
  assert.deepEqual(safeMatter('---json\n{"title": "B"}\n---\nbody\n').data, { title: 'B' });
  assert.deepEqual(safeMatter('no front matter\n').data, {});
});

test('opening a document with ---js front matter runs nothing and keeps its text', () => {
  g.RITEMARK_FM_RAN = 0;
  const text = `---js\n${RUN}\n---\n# Title\n`;
  const split = splitFrontMatter(text);
  assert.equal(g.RITEMARK_FM_RAN, 0);
  assert.equal(split.hasProperties, false);
  assert.ok(split.content.includes('# Title'));
});

test('a role.md with ---js front matter is not a role and runs nothing', () => {
  g.RITEMARK_FM_RAN = 0;
  assert.throws(() => parseRole('r', `---js\n${RUN}\n---\nnotes\n`));
  assert.equal(g.RITEMARK_FM_RAN, 0);
});

test('only safeMatter.ts imports gray-matter in the extension host', () => {
  const root = path.join(__dirname, '..');
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)
        && /from ['"]gray-matter['"]|require\(['"]gray-matter['"]\)/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
    }
  };
  walk(root);
  assert.deepEqual(hits, [path.join('utils', 'safeMatter.ts')]);
});

test('writing properties over a body that starts with ---js runs nothing', () => {
  g.RITEMARK_FM_RAN = 0;
  const body = `---js\n${RUN}\n---\nbody\n`;
  try { stringifyFrontMatter(body, { title: 'T' }); } catch { /* refused is fine */ }
  try { joinFrontMatter(body, { title: 'T' } as never); } catch { /* refused is fine */ }
  assert.equal(g.RITEMARK_FM_RAN, 0);
  assert.match(stringifyFrontMatter('plain body\n', { title: 'T' }), /^---\ntitle: T\n---\nplain body/);
});
