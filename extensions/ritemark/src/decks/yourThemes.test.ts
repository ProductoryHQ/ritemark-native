import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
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

const provenance = { id: 'fern', stamp: '12-' + 'a'.repeat(64) };
const changedProvenance = { ...provenance, stamp: '14-' + 'b'.repeat(64) };

test('copy provenance survives a new store, resolves project aliases and compares the expected state', async t => {
  const f = await fixture(t);
  await f.write('name: Fern');
  assert.equal(await f.store.copyProvenance(f.absolute), null);
  await assert.rejects(fs.access(f.root));
  await f.store.setCopyProvenance(f.absolute, provenance, null);
  const alias = path.join(f.base, 'alias');
  await fs.symlink(f.project, alias, 'junction');
  const aliasFile = path.join(alias, f.file);
  const reopened = new YourThemes(f.root);
  assert.deepEqual(await reopened.copyProvenance(aliasFile), provenance);
  await assert.rejects(reopened.setCopyProvenance(aliasFile, changedProvenance, null));
  await reopened.setCopyProvenance(aliasFile, changedProvenance, provenance);
  await fs.unlink(f.absolute);
  await assert.rejects(reopened.setCopyProvenance(f.absolute, null, provenance));
  await reopened.setCopyProvenance(f.absolute, null, changedProvenance);
  assert.equal(await reopened.copyProvenance(aliasFile), null);
});

test('a refreshed copy survives the 2000-entry cap and the oldest other entry is evicted', async t => {
  const f = await fixture(t);
  const folder = await fs.realpath(f.folder);
  const file = (i: number) => path.join(folder, i + '.theme.md');
  await fs.writeFile(file(0), 'first');
  await fs.writeFile(file(2000), 'last');
  await f.store.setCopyProvenance(file(0), provenance);
  const ledger = path.join(f.root, 'copies.json');
  const keyFolder = path.dirname(JSON.parse(await fs.readFile(ledger, 'utf8'))[0].path);
  const key = (i: number) => path.join(keyFolder, i + '.theme.md').split(path.sep).join('/');
  const entries = Array.from({ length: 2000 }, (_, i) => ({ path: key(i), ...provenance }));
  await fs.writeFile(ledger, JSON.stringify(entries));
  await f.store.setCopyProvenance(file(0), changedProvenance, provenance);
  await f.store.setCopyProvenance(file(2000), provenance);
  const kept = JSON.parse(await fs.readFile(ledger, 'utf8'));
  assert.equal(kept.length, 2000);
  assert.equal(kept[0].path, key(2));
  assert.deepEqual(kept.slice(-2), [{ path: key(0), ...changedProvenance }, { path: key(2000), ...provenance }]);
});

test('a linked ledger, linked store or linked writer lock cannot modify a file outside the store', async t => {
  const f = await fixture(t);
  await f.write('name: Fern');
  await fs.mkdir(f.root, { recursive: true });
  const ledger = path.join(f.root, 'copies.json');
  const outside = path.join(f.base, 'outside.json');
  await fs.writeFile(outside, '[]');
  await fs.symlink(outside, ledger);
  await assert.rejects(f.store.copyProvenance(f.absolute));
  await assert.rejects(f.store.setCopyProvenance(f.absolute, provenance));
  assert.equal(await fs.readFile(outside, 'utf8'), '[]');
  assert.ok((await fs.lstat(ledger)).isSymbolicLink());
  await fs.unlink(ledger);
  const lock = path.join(f.root, 'copies.json.lock');
  await fs.symlink(f.base, lock, 'junction');
  await assert.rejects(f.store.setCopyProvenance(f.absolute, provenance));
  assert.ok((await fs.lstat(lock)).isSymbolicLink());
  await fs.unlink(lock);
  await fs.rmdir(f.root);
  await fs.symlink(f.base, f.root, 'junction');
  await assert.rejects(f.store.setCopyProvenance(f.absolute, provenance));
  await assert.rejects(fs.access(path.join(f.base, 'copies.json')));
});

test('copy provenance accepts real case aliases and refuses changed managed folders or file links', async t => {
  const f = await fixture(t);
  await f.write('name: Fern');
  const outside = path.join(f.base, 'outside.theme.md');
  await fs.writeFile(outside, 'other');
  await fs.unlink(f.absolute);
  await fs.symlink(outside, f.absolute);
  await assert.rejects(f.store.copyProvenance(f.absolute));
  await assert.rejects(f.store.setCopyProvenance(f.absolute, provenance));
  await fs.unlink(f.absolute);
  await f.write('name: Fern');
  await f.store.setCopyProvenance(f.absolute, provenance);
  const alternate = path.join(f.project, f.file.toLowerCase());
  if (await fs.stat(alternate).then(() => true, () => false)) {
    assert.deepEqual(await f.store.copyProvenance(alternate), provenance);
    const [entry] = JSON.parse(await fs.readFile(path.join(f.root, 'copies.json'), 'utf8'));
    assert.equal(entry.path, entry.path.toLowerCase());
  } else {
    const lower = path.join(f.folder, path.basename(f.absolute).toLowerCase());
    await fs.writeFile(lower, 'distinct file');
    assert.equal(await f.store.copyProvenance(lower), null);
  }
  const moved = path.join(f.base, 'elsewhere');
  await fs.rename(f.folder, moved);
  await fs.symlink(moved, f.folder, 'junction');
  await assert.rejects(f.store.copyProvenance(f.absolute));
  await assert.rejects(f.store.setCopyProvenance(f.absolute, changedProvenance));
});

for (const damage of ['invalid JSON', 'invalid structure', 'invalid stamp', 'over entry cap', 'over byte cap', 'unreadable permissions']) {
  test(`a record with ${damage} is set aside and a fresh write proves only its own copy`, async t => {
    if (damage === 'unreadable permissions' && (process.platform === 'win32' || process.getuid?.() === 0)) {
      return t.skip('POSIX read permissions required');
    }
    const f = await fixture(t);
    await f.write('name: Fern');
    await f.store.add(f.project, f.file);
    const personal = (await f.store.read('fern'))!;
    const forged = path.join(f.folder, 'Forged.theme.md');
    const before = await fs.readFile(f.absolute, 'utf8');
    await fs.writeFile(forged, before);
    const ledger = path.join(f.root, 'copies.json');
    const [entry] = JSON.parse(await fs.readFile(ledger, 'utf8'));
    let content = JSON.stringify([entry]);
    switch (damage) {
      case 'invalid JSON': content = '[{'; break;
      case 'invalid structure': content = '{}'; break;
      case 'invalid stamp': content = JSON.stringify([{ ...entry, stamp: 'bad' }]); break;
      case 'over entry cap': content = JSON.stringify(Array.from({ length: 2001 }, (_, i) => ({ ...entry, path: entry.path + i }))); break;
      case 'over byte cap': content = ' '.repeat(16 * 1024 * 1024 + 1); break;
    }
    await fs.writeFile(ledger, content);
    if (damage === 'unreadable permissions') await fs.chmod(ledger, 0);
    const fresh = path.join(f.folder, 'Fresh.theme.md');
    await fs.writeFile(fresh, '---\nname: Fresh\n---\n');
    if (damage === 'invalid JSON') {
      // Add reads provenance before it writes. A damaged record must not block the normal entry point.
      assert.ok((await f.store.add(f.project, THEMES_FOLDER + '/Fresh.theme.md')).ok);
    } else {
      await f.store.setCopyProvenance(fresh, provenance, null);
    }
    const backups = (await fs.readdir(f.root)).filter(name => /^copies-unreadable-\d+\.json$/.test(name));
    assert.equal(backups.length, 1);
    const backup = path.join(f.root, backups[0]);
    if (damage === 'unreadable permissions') await fs.chmod(backup, 0o600);
    assert.equal(await fs.readFile(backup, 'utf8'), content);
    assert.equal(JSON.parse(await fs.readFile(ledger, 'utf8')).length, 1);
    assert.ok(await f.store.copyProvenance(fresh));
    assert.equal(await f.store.copyProvenance(f.absolute), null);
    assert.equal(await f.store.copyProvenance(forged), null);
    assert.equal(await f.store.replaceForSave(f.project, THEMES_FOLDER + '/Forged.theme.md', before, before, () => {}), null);
    assert.deepEqual(await f.store.read('fern'), personal);
  });
}

for (const [stale, pid] of [['an aged marker with a live PID', process.ppid], ['a leftover marker with this process’s PID', process.pid]] as const) {
  test(`a lock with ${stale} is recovered`, async t => {
    const f = await fixture(t);
    await f.write('name: Fern');
    const lock = path.join(f.root, 'copies.json.lock');
    process.kill(pid, 0);
    const owner = pid + '-' + randomUUID();
    const marker = path.join(lock, owner);
    const partial = path.join(f.root, '.copies-' + owner + '.tmp');
    await fs.mkdir(lock, { recursive: true });
    await fs.writeFile(marker, '');
    await fs.writeFile(partial, '[');
    if (pid !== process.pid) {
      const aged = new Date(Date.now() - 61_000);
      await fs.utimes(marker, aged, aged);
    }
    await f.store.setCopyProvenance(f.absolute, provenance);
    assert.deepEqual(await f.store.copyProvenance(f.absolute), provenance);
    await assert.rejects(fs.access(lock), { code: 'ENOENT' });
    await assert.rejects(fs.access(partial), { code: 'ENOENT' });
  });
}

test('a new writer recovers a dead host’s lock and incomplete temporary file', async t => {
  const f = await fixture(t);
  await f.write('name: Fern');
  const { stdout } = await promisify(execFile)(process.execPath, ['-p', 'process.pid']);
  const owner = stdout.trim() + '-' + randomUUID();
  const lock = path.join(f.root, 'copies.json.lock');
  const partial = path.join(f.root, '.copies-' + owner + '.tmp');
  await fs.mkdir(lock, { recursive: true });
  await fs.writeFile(path.join(lock, owner), '');
  await fs.writeFile(partial, '[{');
  await f.store.setCopyProvenance(f.absolute, provenance);
  assert.deepEqual(await f.store.copyProvenance(f.absolute), provenance);
  await assert.rejects(fs.access(lock));
  await assert.rejects(fs.access(partial));
});

test('independent hosts updating one ledger preserve both sets of entries', async t => {
  const f = await fixture(t);
  const update = `
    const { YourThemes } = require(process.argv[1]);
    const store = new YourThemes(process.argv[2]);
    const provenance = JSON.parse(process.argv[4]);
    (async () => {
      for (let i = 0; i < 8; i++) {
        const file = process.argv[3] + i + '.theme.md';
        await require('node:fs/promises').writeFile(file, 'copy');
        await store.setCopyProvenance(file, provenance);
      }
    })().catch(e => { console.error(e); process.exitCode = 1; });
  `;
  await Promise.all(['one', 'two'].map(name => promisify(execFile)(process.execPath, [
    '--import', 'tsx', '-e', update, require.resolve('./yourThemes'), f.root, path.join(f.folder, name), JSON.stringify(provenance),
  ])));
  const entries = JSON.parse(await fs.readFile(path.join(f.root, 'copies.json'), 'utf8'));
  assert.equal(new Set(entries.map((entry: { path: string }) => entry.path)).size, 16);
});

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

test('copy history restores only the provenance that existed before each change', async t => {
  const f = await fixture(t);
  await f.write('name: Fern');
  await f.store.add(f.project, f.file);
  const project = path.join(f.base, 'picked');
  await fs.mkdir(project);
  const copy = await f.store.pick(project, 'fern');
  const target = path.join(project, copy.path);
  const initial = { id: 'fern', stamp: (await f.store.read('fern'))!.stamp };
  assert.deepEqual(await f.store.copyProvenance(target), initial);
  await copy.undo!(async () => false, () => {});
  assert.equal(await f.store.copyProvenance(target), null);
  await copy.redo!();
  assert.deepEqual(await f.store.copyProvenance(target), initial);

  await f.write('name: Fern\naccent: "#123456"');
  await f.store.replace(f.project, f.file, 'fern');
  const newer = await f.store.useNewer(project, 'fern');
  const latest = { id: 'fern', stamp: (await f.store.read('fern'))!.stamp };
  assert.notEqual(latest.stamp, initial.stamp);
  assert.deepEqual(await f.store.copyProvenance(target), latest);
  await newer.undo!(async () => true, () => {});
  assert.deepEqual(await f.store.copyProvenance(target), initial);
});
