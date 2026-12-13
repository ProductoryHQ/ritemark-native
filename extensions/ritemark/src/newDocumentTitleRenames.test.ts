/**
 * Host tests for #744 (Sprint 183, PR 4): when a new document is renamed after its title. Only files Ritemark made;
 * when the last tab closes, not before (a split or second tab keeps it); never while an agent's turn runs; a re-check
 * right before the rename (dirty, changed, missing: it waits); it outlives a quit; and the link scan stops reading
 * when its time runs out, never reading a cloud placeholder.
 *
 * Run: npx tsx src/newDocumentTitleRenames.test.ts
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as path from 'node:path';
import { linkedInProject, MADE_KEY, TitleRenames, titleTabUpdater, WAITING_KEY, worthReading, type TitleRenameHost } from './newDocumentTitleRenames';

const dir = path.join(path.sep, 'p');
const untitled = path.join(dir, 'Untitled.md');
const titled = '# Project plan\n\nFirst week.\n';

const BORN = 1_700_000_000_000;

function fixture(options: { made?: string[]; files?: Record<string, string>; normalize?: (file: string) => string } = {}) {
  const store = new Map<string, unknown>([[MADE_KEY, Object.fromEntries((options.made ?? [untitled]).map(file => [file, BORN]))]]);
  const disk = new Map(Object.entries(options.files ?? { [untitled]: titled }));
  const born = new Map<string, number>();
  const tabs = new Map<string, number>();
  const dirty = new Set<string>();
  const renamed: string[] = [];
  const retries: Array<() => void> = [];
  const world = { agent: false, beforeRename: (): void => undefined, linked: false };
  const host: TitleRenameHost = {
    normalize: options.normalize ?? (file => file),
    bornAt: async file => disk.has(file) ? born.get(file) ?? BORN : undefined,
    state: { get: <T>(key: string) => store.get(key) as T | undefined, update: async (key, value) => { store.set(key, value); } },
    hasTab: file => (tabs.get(file) ?? 0) > 0,
    isDirty: file => dirty.has(file),
    agentWorking: () => world.agent,
    readText: async file => disk.get(file),
    taken: async (file, name) => disk.has(path.join(path.dirname(file), name)),
    linked: async () => {
      world.beforeRename();
      return world.linked;
    },
    rename: async (file, name) => {
      const to = path.join(path.dirname(file), name);
      disk.set(to, disk.get(file)!);
      disk.delete(file);
      renamed.push(`${path.basename(file)} -> ${name}`);
      return true;
    },
    later: retry => { retries.push(retry); },
  };
  return { store, disk, born, tabs, dirty, renamed, retries, world, host, renames: new TitleRenames(host) };
}

test('the last tab closing renames a saved file Ritemark made', async () => {
  const { renames, tabs, renamed } = fixture();
  tabs.set(untitled, 1);
  assert.equal(await renames.saved(untitled, titled), 'waiting');
  assert.deepEqual(renamed, []);
  tabs.set(untitled, 0);
  await renames.retryAll();
  assert.deepEqual(renamed, ['Untitled.md -> Project plan.md']);
  assert.equal(renames.isMade(untitled), false);
});

test('a split or a second tab keeps it from renaming until the last one closes', async () => {
  const { renames, tabs, renamed } = fixture();
  tabs.set(untitled, 2);
  await renames.saved(untitled, titled);
  tabs.set(untitled, 1);
  await renames.retryAll();
  assert.deepEqual(renamed, []);
  tabs.set(untitled, 0);
  await renames.retryAll();
  assert.deepEqual(renamed, ['Untitled.md -> Project plan.md']);
});

test('an Untitled.md Ritemark did not make keeps its name, title, save and closed tab notwithstanding', async () => {
  const { renames, renamed, store } = fixture({ made: [] });
  assert.equal(await renames.saved(untitled, titled), 'kept');
  await renames.retryAll();
  assert.deepEqual(renamed, []);
  // A lost record renames nothing either
  const lost = fixture();
  lost.store.delete(MADE_KEY);
  assert.equal(await lost.renames.saved(untitled, titled), 'kept');
  assert.deepEqual(lost.renamed, []);
  assert.equal(store.get(WAITING_KEY), undefined);
});

test('a rename or delete by anyone drops the file from the record', async () => {
  const { renames, tabs, renamed } = fixture({ made: [untitled, path.join(dir, 'Sub', 'Untitled.rtms')] });
  tabs.set(untitled, 1);
  await renames.saved(untitled, titled);
  await renames.gone(untitled);
  await renames.gone(path.join(dir, 'Sub'));
  assert.equal(renames.isMade(untitled), false);
  assert.equal(renames.isMade(path.join(dir, 'Sub', 'Untitled.rtms')), false);
  tabs.set(untitled, 0);
  await renames.retryAll();
  assert.deepEqual(renamed, []);
});

test('dirty, changed or missing at the re-check right before the rename: it waits', async () => {
  for (const change of ['dirty', 'changed', 'missing', 'tab'] as const) {
    const { renames, renamed, world, dirty, disk, tabs } = fixture();
    world.beforeRename = () => {
      if (change === 'dirty') dirty.add(untitled);
      if (change === 'changed') disk.set(untitled, titled + 'More.\n');
      if (change === 'missing') disk.delete(untitled);
      if (change === 'tab') tabs.set(untitled, 1);
    };
    assert.equal(await renames.saved(untitled, titled), 'waiting', change);
    assert.deepEqual(renamed, [], change);
    // Still waiting: once all is quiet it runs
    world.beforeRename = () => undefined;
    dirty.clear();
    tabs.clear();
    if (change === 'missing') continue;
    await renames.retryAll();
    assert.equal(renamed.length, 1, change);
  }
});

test('never while an agent\'s turn runs: it waits for the turn to end', async () => {
  const { renames, renamed, world, retries } = fixture();
  world.agent = true;
  assert.equal(await renames.saved(untitled, titled), 'waiting');
  assert.deepEqual(renamed, []);
  assert.equal(retries.length, 1);
  world.agent = false;
  retries[0]();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(renamed, ['Untitled.md -> Project plan.md']);
  // A turn that starts during the link scan stops it too
  const during = fixture();
  during.world.beforeRename = () => { during.world.agent = true; };
  assert.equal(await during.renames.saved(untitled, titled), 'waiting');
  assert.deepEqual(during.renamed, []);
});

test('a quit leaves the rename waiting in Ritemark\'s state; the next start does it when no tab came back', async () => {
  const before = fixture();
  before.tabs.set(untitled, 1);
  await before.renames.saved(untitled, titled);
  const after = new TitleRenames(before.host);
  before.tabs.clear();
  await after.retryAll();
  assert.deepEqual(before.renamed, ['Untitled.md -> Project plan.md']);
});

test('no title: nothing waits', async () => {
  const { renames, store } = fixture({ files: { [untitled]: 'Just words.\n' } });
  assert.equal(await renames.saved(untitled, 'Just words.\n'), 'kept');
  assert.deepEqual(store.get(WAITING_KEY) ?? {}, {});
});

test('the link scan is aborted when its time runs out, and no read continues', async () => {
  const reads: string[] = [];
  let signalSeen: AbortSignal | undefined;
  const started = Date.now();
  const linked = await linkedInProject(untitled, 'Untitled.md', {
    list: async () => ['/p/a.md', '/p/b.md', '/p/c.md'],
    worthReading: async () => true,
    read: (file, signal) => {
      reads.push(file);
      signalSeen = signal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    },
  }, 30);
  assert.equal(linked, true);
  assert.ok(Date.now() - started < 1000);
  assert.equal(signalSeen?.aborted, true);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(reads, ['/p/a.md']);
  // Found, and not found
  const files = { '/p/a.md': 'nothing', '/p/b.md': 'See [x](Untitled.md)' } as Record<string, string>;
  const scan = (list: string[]) => linkedInProject(untitled, 'Untitled.md', {
    list: async () => list, worthReading: async () => true, read: async file => files[file],
  }, 1000);
  assert.equal(await scan(['/p/a.md', '/p/b.md']), true);
  assert.equal(await scan(['/p/a.md', untitled]), false);
});

test('the scan reads only files changed since the file was made, and never a macOS cloud placeholder', () => {
  const madeAt = 1_000_000;
  assert.equal(worthReading('/p/other.md', { size: 10, blocks: 8, mtimeMs: madeAt + 1 }, madeAt, 'darwin'), true);
  assert.equal(worthReading('/p/other.md', { size: 10, blocks: 8, mtimeMs: madeAt - 60_000 }, madeAt, 'darwin'), false);
  assert.equal(worthReading('/p/other.md', { size: 10, blocks: 0, mtimeMs: madeAt + 1 }, madeAt, 'darwin'), false);
  assert.equal(worthReading('/p/other.md', { size: 0, blocks: 0, mtimeMs: madeAt + 1 }, madeAt, 'darwin'), true);
  assert.equal(worthReading('/p/other.md', { size: 10, mtimeMs: madeAt + 1 }, madeAt, 'win32'), true);
  assert.equal(worthReading('C:/Users/me/OneDrive/other.md', { size: 10, mtimeMs: madeAt + 1 }, madeAt, 'win32'), false);
  assert.equal(worthReading('/p/other.md', { size: 10, mtimeMs: madeAt - 60_000 }, madeAt, 'win32'), false);
});

test('a second window does not rename a file the first made and still has open', async () => {
  const first = fixture();
  first.tabs.set(untitled, 1);
  first.dirty.add(untitled);
  await first.renames.saved(untitled, titled);
  // The second window's records are its own workspace's: it made nothing, so it renames nothing
  const second = new TitleRenames({ ...first.host, state: { get: () => undefined, update: async () => undefined }, hasTab: () => false, isDirty: () => false });
  assert.equal(await second.saved(untitled, titled), 'kept');
  await second.start();
  await second.retryAll();
  assert.deepEqual(first.renamed, []);
});

test('Windows: "C:\\" from the home folder and "c:\\" from an event are one file', async () => {
  // VS Code's Uri.file(p).fsPath on Windows lower-cases the drive letter (the test runs on any disk, so with "/")
  const normalize = (file: string) => file.replace(/^([A-Z]):/, (_, drive: string) => `${drive.toLowerCase()}:`);
  const made = 'C:/Users/Mari/Documents/Ritemark/Untitled.md';
  const event = 'c:/Users/Mari/Documents/Ritemark/Untitled.md';
  const { renames, disk, store, tabs } = fixture({ made: [], files: { [event]: titled }, normalize });
  await renames.noteMade(made);
  assert.deepEqual(Object.keys(store.get(MADE_KEY) as object), [event]);
  assert.equal(renames.isMade(made), true);
  assert.equal(renames.isMade(event), true);
  tabs.set(event, 1);
  assert.equal(await renames.saved(event, titled), 'waiting');
  tabs.clear();
  await renames.retryAll();
  assert.ok(!disk.has(event));
});

test('at start a record of a missing file is dropped', async () => {
  const { renames, disk, store } = fixture();
  disk.delete(untitled);
  await renames.start();
  assert.deepEqual(store.get(MADE_KEY), {});
  // A new Untitled.md at that path from another app is not Ritemark's
  disk.set(untitled, titled);
  assert.equal(await renames.saved(untitled, titled), 'kept');
});

test('a file born at another time than its record is another file: its record goes, and nothing is renamed', async () => {
  const { renames, born, store, renamed } = fixture();
  born.set(untitled, BORN + 60_000);
  assert.equal(await renames.saved(untitled, titled), 'kept');
  assert.deepEqual(renamed, []);
  assert.deepEqual(store.get(MADE_KEY), {});
  const atStart = fixture();
  atStart.born.set(untitled, BORN + 1);
  await atStart.renames.start();
  assert.deepEqual(atStart.store.get(MADE_KEY), {});
});

test('a file kept for a link loses its record, and its tab title goes back to the file name', async () => {
  const { renames, world, renamed } = fixture();
  world.linked = true;
  let changes = 0;
  renames.onDidChange(() => { changes++; });
  assert.equal(await renames.saved(untitled, titled), 'kept');
  assert.deepEqual(renamed, []);
  assert.equal(renames.isMade(untitled), false);
  assert.equal(changes, 1);
});

test('the tab title is read again 300 ms after the last edit, not on every edit', () => {
  let clock = 0;
  const pending: Array<{ at: number; run: () => void; id: number }> = [];
  let ids = 0;
  const timers = {
    set: (run: () => void, ms: number) => { const id = ++ids; pending.push({ at: clock + ms, run, id }); return id; },
    clear: (id: unknown) => { const at = pending.findIndex(entry => entry.id === id); if (at >= 0) pending.splice(at, 1); },
  };
  const advance = (ms: number) => {
    clock += ms;
    for (const entry of pending.filter(item => item.at <= clock)) { timers.clear(entry.id); entry.run(); }
  };
  let reads = 0;
  let title: string | null = null;
  const written: string[] = [];
  const updater = titleTabUpdater(() => { reads++; return title; }, shown => written.push(shown), 300, timers);
  updater.now();
  assert.deepEqual(written, ['']);
  title = 'Proj';
  for (let key = 0; key < 10; key++) { updater.schedule(); advance(100); }
  assert.equal(reads, 1);
  title = 'Project plan';
  advance(300);
  assert.equal(reads, 2);
  assert.deepEqual(written, ['', 'Project plan']);
  updater.schedule();
  updater.dispose();
  advance(1000);
  assert.equal(reads, 2);
});
