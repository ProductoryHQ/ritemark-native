import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import Module from 'node:module';
import * as path from 'path';
import { test, type TestContext } from 'node:test';
import { parseTheme, THEMES_FOLDER } from './deckTheme';
import { YourThemes, isNewerThemeStamp } from './yourThemes';

async function fixture(t: TestContext) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'your-themes-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const project = path.join(base, 'project');
  const folder = path.join(project, THEMES_FOLDER);
  const root = path.join(base, '.ritemark', 'themes');
  const trashed: string[] = [];
  const store = new YourThemes(root, async absolute => {
    trashed.push(absolute);
    await fs.rename(absolute, path.join(base, 'trash'));
  });
  await fs.mkdir(folder, { recursive: true });
  const file = THEMES_FOLDER + '/Fernhollow.theme.md';
  const absolute = path.join(project, file);
  const write = (lines: string) => fs.writeFile(absolute, '---\n' + lines + '\n---\n');
  return { base, project, folder, root, trashed, store, file, absolute, write };
}

test('read and list leave the folder unmade; Add copies both logos and tracks the originating project', async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.store.list(), []);
  assert.equal(await f.store.read('fernhollow-bank'), null);
  await assert.rejects(fs.access(f.root));
  const svg = '<svg viewBox="0 0 3 2"></svg>';
  await fs.writeFile(path.join(f.folder, 'fern.svg'), svg);
  await fs.writeFile(path.join(f.folder, 'other.svg'), '<svg></svg>');
  await f.write('name: Fernhollow Bank\nlogo: fern.svg\nlogo-for-light: other.svg');
  const added = await f.store.add(f.project, f.file);
  assert.equal(added.ok, true);
  const stored = (await f.store.read('fernhollow-bank'))!;
  const theme = parseTheme(stored.text);
  assert.equal(theme.id, 'fernhollow-bank');
  assert.equal(parseTheme(await fs.readFile(f.absolute, 'utf8')).fromStamp, stored.stamp);
  const picture = (name: string) => fs.readFile(path.resolve(stored.root, path.dirname(stored.path), name), 'utf8');
  assert.equal(await picture(theme.logo!.file), svg);
  assert.equal(await picture(theme.logo!.second!.file), '<svg></svg>');
  assert.deepEqual((await f.store.list()).map(x => x.id), [stored.id]);
  await f.store.remove(stored.id);
  assert.equal(f.trashed.length, 1);
  assert.equal(await f.store.read(stored.id), null);
  assert.ok(await fs.stat(f.absolute));
});

test('pick, confirm a same-name replacement, and use newer preserve the id and the project path', async t => {
  const f = await fixture(t);
  await f.write('name: Fernhollow Bank');
  await f.store.add(f.project, f.file);
  const other = path.join(f.base, 'other');
  await fs.mkdir(other);
  const copy = await f.store.pick(other, 'fernhollow-bank');
  const absolute = path.join(other, copy.path);
  const before = parseTheme(await fs.readFile(absolute, 'utf8'));
  assert.equal(before.id, 'fernhollow-bank');
  assert.ok(before.fromStamp);
  await f.write('name: Fernhollow Bank\naccent: "#000010"');
  assert.deepEqual(await f.store.add(f.project, f.file), { ok: false, replace: { name: 'Fernhollow Bank', id: copy.id } });
  await assert.rejects(f.store.replace(f.project, f.file, 'other'));
  assert.equal((await f.store.read(copy.id))!.stamp, before.fromStamp);
  await f.store.replace(f.project, f.file, copy.id);
  const next = (await f.store.read(copy.id))!;
  assert.equal(isNewerThemeStamp(next.stamp, before.fromStamp), true);
  assert.equal((await f.store.useNewer(other, copy.id)).path, copy.path);
  const after = parseTheme(await fs.readFile(absolute, 'utf8'));
  assert.equal(after.fromStamp, next.stamp);
  assert.equal(after.accent, '#000010');
});

test('distinct names sharing a slug get distinct ids, including ids already taken in the project', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.folder, 'Other.theme.md'), '---\nname: Other\nid: fern-bank\n---\n');
  await f.write('name: Fern Bank');
  const first = await f.store.add(f.project, f.file);
  assert.ok(first.ok && first.id === 'fern-bank-2');
  await f.write('name: Fern-Bank');
  const next = await f.store.add(f.project, f.file);
  assert.ok(next.ok && next.id === 'fern-bank-3');
});

test('reject unsafe names, logo paths, symlink escapes and oversized files before creating the store', async t => {
  const f = await fixture(t);
  const outside = path.join(f.base, 'outside.svg');
  await fs.writeFile(outside, '<svg></svg>');
  await fs.symlink(outside, path.join(f.folder, 'link.svg'));
  for (const fields of ['name: ../outside', 'name: Fern\nlogo: ../outside.svg',
    'name: Fern\nlogo-for-light: ' + outside, 'name: Fern\nlogo: link.svg', 'name: Fern\n' + 'x'.repeat(65536)]) {
    await f.write(fields);
    await assert.rejects(f.store.add(f.project, f.file));
  }
  await assert.rejects(fs.access(f.root));
  await f.write('name: Fern');
  await fs.mkdir(path.dirname(f.root));
  await fs.symlink(f.base, f.root);
  await assert.rejects(f.store.add(f.project, f.file));
  await assert.rejects(f.store.remove('../outside'));
});

test('a symlinked Slide library cannot create a Themes directory outside the project on pick', async t => {
  const f = await fixture(t);
  await f.write('name: Fern');
  await f.store.add(f.project, f.file);
  const other = path.join(f.base, 'other');
  await fs.mkdir(other);
  await fs.symlink(f.base, path.join(other, 'Slide library'));
  await assert.rejects(f.store.pick(other, 'fern'));
  await assert.rejects(fs.access(path.join(f.base, 'Themes')));
});

test('a stable id collision leaves both project ids intact; their saved versions can still be updated', async t => {
  const first = await fixture(t);
  const second = await fixture(t);
  await first.write('name: Fern Bank\nid: fern-bank');
  await second.write('name: Fern-Bank\nid: fern-bank');
  await first.store.add(first.project, first.file);
  const added = await first.store.add(second.project, second.file);
  assert.ok(added.ok && added.id === 'fern-bank-2');
  const local = parseTheme(await fs.readFile(second.absolute, 'utf8'));
  assert.equal(local.id, 'fern-bank');
  assert.equal(local.fromId, 'fern-bank-2');
  const third = path.join(second.base, 'third');
  await fs.mkdir(third);
  const copy = await first.store.pick(third, 'fern-bank-2');
  assert.equal(copy.id, 'fern-bank-2');
  const thirdFile = path.join(third, copy.path);
  await fs.writeFile(thirdFile, (await fs.readFile(thirdFile, 'utf8')).replace('name: Fern-Bank', 'name: Fern-Bank\naccent: "#001234"'));
  await first.store.replace(third, copy.path, 'fern-bank-2');
  const updated = await first.store.useNewer(second.project, 'fern-bank');
  assert.equal(updated.id, 'fern-bank');
  assert.equal(parseTheme(await fs.readFile(second.absolute, 'utf8')).accent, '#001234');
  assert.equal(parseTheme((await first.store.read('fern-bank'))!.text).name, 'Fern Bank');
});

test('a confirmed same-name replacement retains both established ids', async t => {
  const first = await fixture(t);
  const second = await fixture(t);
  await first.write('name: Fern\nid: older-fern');
  await second.write('name: Fern\nid: forest');
  await first.store.add(first.project, first.file);
  assert.deepEqual(await first.store.add(second.project, second.file), {ok: false, replace: {id: 'older-fern', name: 'Fern'}});
  await first.store.replace(second.project, second.file, 'older-fern');
  const local = parseTheme(await fs.readFile(second.absolute, 'utf8'));
  assert.equal(local.id, 'forest');
  assert.equal(local.fromId, 'older-fern');
  assert.equal((await first.store.pick(second.project, 'older-fern')).id, 'forest');
  assert.equal((await first.store.list()).length, 1);
});

test('a malformed store entry reserves its place; another project file may be too large to read', async t => {
  const f = await fixture(t);
  const occupied = path.join(f.root, 'theme-fern');
  await fs.mkdir(occupied, {recursive: true});
  await fs.writeFile(path.join(occupied, 'theme.theme.md'), 'damaged theme');
  await fs.writeFile(path.join(f.folder, 'Huge.theme.md'), 'x'.repeat(65537));
  await fs.writeFile(f.absolute, '\uFEFF---\r\nname: Fern\r\n---\r\n');
  const added = await f.store.add(f.project, f.file);
  assert.ok(added.ok && added.id === 'fern-2');
  assert.deepEqual((await f.store.list()).map(x => x.id), ['fern-2']);
  assert.ok((await fs.readFile(f.absolute, 'utf8')).startsWith('\uFEFF---\r\n'));
});

test('the default remove asks VS Code to Trash the whole theme directory', async t => {
  const f = await fixture(t);
  const store = new YourThemes(f.root);
  await f.write('name: Fern');
  await store.add(f.project, f.file);
  const saved = (await store.read('fern'))!;
  const calls: unknown[] = [];
  const host = Module as unknown as { _load: (name: string, ...args: unknown[]) => unknown };
  const original = host._load;
  host._load = (name, ...args) => name === 'vscode' ? {
    Uri: { file: (fsPath: string) => ({ fsPath }) },
    workspace: { fs: { delete: (...args: unknown[]) => { calls.push(args); } } },
  } : original(name, ...args);
  try {
    await store.remove('fern');
    assert.deepEqual(calls, [[{ fsPath: saved.root }, { recursive: true, useTrash: true }]]);
  } finally {
    host._load = original;
  }
});

test('a project theme edited while Add or Use newer was running keeps its contents', async t => {
  const f = await fixture(t);
  await f.write('name: Fern');
  const original = await fs.readFile(f.absolute, 'utf8');
  const guard = () => { throw new Error('Unsaved theme'); };
  await assert.rejects(f.store.add(f.project, f.file, guard), /Unsaved theme/);
  assert.deepEqual(await f.store.list(), []);
  assert.equal(await fs.readFile(f.absolute, 'utf8'), original);
  await f.store.add(f.project, f.file);
  const other = path.join(f.base, 'other');
  await fs.mkdir(other);
  const picked = await f.store.pick(other, 'fern');
  const pickedFile = path.join(other, picked.path);
  const before = await fs.readFile(pickedFile, 'utf8');
  await f.write('name: Fern\naccent: "#002222"');
  await f.store.replace(f.project, f.file, 'fern');
  await assert.rejects(f.store.useNewer(other, 'fern', guard), /Unsaved theme/);
  assert.equal(await fs.readFile(pickedFile, 'utf8'), before);
});
