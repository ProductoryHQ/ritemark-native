import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';
import { joinFrontMatter, splitFrontMatter } from '../editorSync/frontMatter';
import { makeTempDir } from '../testing/tempDir';
import type { DeckHostMessage } from './deckProtocol';
import type * as vscode from 'vscode';

test('a connected deck adds, confirms replacement, picks, updates and removes a shared theme', async t => {
  const home = makeTempDir('ritemark-your-theme-requests-');
  const projects = ['one', 'two'].map(name => path.join(home, name));
  const relative = 'Slide library/Themes/Fern.theme.md';
  for (const project of projects) fs.mkdirSync(path.dirname(path.join(project, relative)), { recursive: true });
  let root = projects[0];
  const file = path.join(root, relative);
  fs.writeFileSync(file, '---\nname: Fern\nbg: "#123456"\nlogo: fern.svg\nlogo-for-light: light.svg\n---\n');
  fs.writeFileSync(path.join(path.dirname(file), 'fern.svg'), '<svg></svg>');
  fs.writeFileSync(path.join(path.dirname(file), 'light.svg'), '<svg viewBox="0 0 2 1"></svg>');
  const disposable = { dispose() {} };
  const mock = {
    Uri: { file: (fsPath: string) => ({ fsPath, scheme: 'file' }) },
    EventEmitter: class { event = () => disposable; fire() {} dispose() {} },
    workspace: {
      get workspaceFolders() { return [{ uri: mock.Uri.file(root) }]; },
      textDocuments: [] as Array<{ isDirty: boolean; uri: { fsPath: string; scheme: string } }>,
      getConfiguration: () => ({ get: () => true }),
      getWorkspaceFolder: () => mock.workspace.workspaceFolders[0],
      onDidChangeTextDocument: () => disposable,
    },
  };
  const host = Module as unknown as { _load: (name: string, ...args: unknown[]) => unknown };
  const load = host._load;
  host._load = (name, ...args) => name === 'vscode' ? mock : load(name, ...args);
  const { DeckPages } = require('./deckPages') as typeof import('./deckPages');
  const { YourThemes } = require('./yourThemes') as typeof import('./yourThemes');
  host._load = load;
  let trashNumber = 0;
  const store = new YourThemes(path.join(home, 'store'), async file => { await fs.promises.rename(file, path.join(home, 'trashed-' + (++trashNumber) + '-' + path.basename(file))); });
  const state = new Map<string, string>();
  const workspaceState = { get: (key: string) => state.get(key), update: async (key: string, value: string) => { state.set(key, value); } };
  let otherDecks: Array<{ path: string; theme: string }> = [];
  const { DeckLibrary } = require('./DeckLibrary') as typeof import('./DeckLibrary');
  const library = new DeckLibrary({
    list: async () => ['Talk.rtms', ...otherDecks.map(entry => entry.path)].map(path => ({ path, modified: 0 })),
    read: async file => {
      if (file === 'Talk.rtms') return deck;
      const other = otherDecks.find(entry => entry.path === file);
      return other ? '---\ndeck: 1\ntheme: ' + other.theme + '\n---\n' : null;
    },
    write: async () => { throw new Error('Theme actions never write other decks'); },
  });
  const pages = new DeckPages(() => library, null, store, workspaceState as vscode.Memento);
  let deck = '---\ndeck: 1\ntheme: evening\n---\n';
  const document = {
    get uri() { return mock.Uri.file(path.join(root, 'Talk.rtms')); },
    getText: () => deck,
  } as vscode.TextDocument;
  const messages: DeckHostMessage[] = [];
  const webview = { asWebviewUri: (uri: vscode.Uri) => uri, async postMessage(message: DeckHostMessage) {
    messages.push(message);
    if (message.type === 'deck/use-theme') {
      const { properties, content } = splitFrontMatter(deck);
      deck = joinFrontMatter({ ...properties, theme: message.path }, content, deck);
    }
    return true;
  } } as vscode.Webview;
  const connected = pages.connect(document, { active: false, webview, onDidChangeViewState: () => disposable } as unknown as vscode.WebviewPanel);
  async function request(input: Record<string, unknown>) {
    messages.length = 0;
    await pages.handle(document, webview, input);
    return messages.find(message => message.type === input.type);
  }
  try {
    const add = { type: 'deck/your-theme-add', path: relative };
    mock.workspace.textDocuments.push({ isDirty: true, uri: mock.Uri.file(file) });
    const unsaved = await request(add);
    assert.ok(unsaved && 'problem' in unsaved && unsaved.problem);
    assert.equal((await store.list()).length, 0);
    mock.workspace.textDocuments.length = 0;
    assert.deepEqual(await request(add), { type: add.type, ok: true, id: 'fern', name: 'Fern' });
    const firstMenu = await request({ type: 'deck/themes' });
    assert.ok(firstMenu?.type === 'deck/themes' && firstMenu.yours.length === 0 && firstMenu.themes.some(t => t.path === relative && t.yourId === 'fern'));
    assert.deepEqual(await request(add), { type: add.type, ok: false, replace: { id: 'fern', name: 'Fern' } });
    root = projects[1];
    // This deck came from another computer. It already draws Fern directly from the store.
    deck = deck.replace('theme: evening', 'theme: fern');
    const menu = await request({ type: 'deck/themes' });
    assert.ok(menu?.type === 'deck/themes');
    assert.deepEqual(menu.yours.map(({ id, name }) => ({ id, name })), [{ id: 'fern', name: 'Fern' }]);
    assert.equal(menu.themes.find(entry => entry.id === 'evening')?.decks, 0);
    deck = deck.replace('theme: fern', 'theme: evening');
    const pick = { type: 'deck/your-theme-pick', id: 'fern' };
    assert.deepEqual(await request(pick), { ...pick, ok: true, name: 'Fern' });
    await t.test('a new copy and its pictures follow Undo and Redo', async () => {
      const picked = messages.find(message => message.type === 'deck/use-theme');
      assert.ok(picked?.type === 'deck/use-theme' && picked.undo, 'a new project copy gives the pick an Undo');
      const folder = path.dirname(path.join(root, relative));
      const pickedText = fs.readFileSync(path.join(root, relative), 'utf8');
      const ownLogo = /^logo: (.+)$/m.exec(pickedText)![1];
      const sharedLogo = /^logo-for-light: (.+)$/m.exec(pickedText)![1];
      fs.writeFileSync(path.join(folder, 'Paper.theme.md'), '---\nname: Paper\nlogo: ' + sharedLogo + '\n---\n');
      deck = deck.replace('theme: fern', 'theme: evening'); // editor applies its existing property Undo
      await request({ type: 'deck/your-theme-undo', token: picked.undo });
      assert.equal(fs.existsSync(path.join(root, relative)), false, 'unused project copy removed');
      assert.equal(fs.existsSync(path.join(folder, ownLogo)), false);
      assert.ok(fs.existsSync(path.join(folder, sharedLogo)), 'a second theme uses this logo');
      deck = deck.replace('theme: evening', 'theme: fern'); // editor reapplies its property step
      await request({ type: 'deck/your-theme-redo', token: picked.undo });
      assert.equal(fs.readFileSync(path.join(root, relative), 'utf8'), pickedText, 'Redo brings back the original copy');
      assert.equal(fs.readFileSync(path.join(folder, ownLogo), 'utf8'), '<svg></svg>');
      deck = deck.replace('theme: fern', 'theme: evening');
      await request({ type: 'deck/your-theme-undo', token: picked.undo });
      assert.equal(fs.existsSync(path.join(root, relative)), false);
      await request(pick);
      const pickedAgain = messages.find(message => message.type === 'deck/use-theme');
      assert.ok(pickedAgain?.type === 'deck/use-theme' && pickedAgain.undo);
      otherDecks = [{ path: 'Also.rtms', theme: relative }];
      deck = deck.replace('theme: fern', 'theme: evening');
      await request({ type: 'deck/your-theme-undo', token: pickedAgain.undo });
      assert.ok(fs.existsSync(path.join(root, relative)), 'another deck names the copy by path');
      await request(pick);
      assert.match(deck, /^theme: fern$/m);
      assert.match(fs.readFileSync(path.join(root, relative), 'utf8'), /^from-stamp: /m);
    });
    root = projects[0];
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('#123456', '#abcdef'));
    assert.deepEqual(await request({ ...add, replace: 'fern' }), { type: add.type, ok: true, id: 'fern', name: 'Fern' });
    root = projects[1];
    await t.test('Keep this look is remembered in this project until the next stamp', async () => {
      const oldCopy = fs.readFileSync(path.join(root, relative), 'utf8');
      const status = () => request({ type: 'deck/theme', path: 'fern' });
      const offered = await status();
      assert.ok(offered?.type === 'deck/theme' && offered.newer?.stamp);
      await request({ type: 'deck/your-theme-keep', id: 'fern', stamp: offered.newer.stamp });
      const dismissed = await status();
      assert.ok(dismissed?.type === 'deck/theme' && dismissed.newer?.dismissed);
      root = path.join(home, 'three');
      fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
      fs.writeFileSync(path.join(root, relative), oldCopy);
      const otherProject = await status();
      assert.ok(otherProject?.type === 'deck/theme' && otherProject.newer && !otherProject.newer.dismissed);
      root = projects[0];
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('#abcdef', '#aabbcc'));
      await request({ ...add, replace: 'fern' });
      root = projects[1];
      const offeredAgain = await status();
      assert.ok(offeredAgain?.type === 'deck/theme' && offeredAgain.newer && !offeredAgain.newer.dismissed);
      assert.notEqual(offeredAgain.newer.stamp, offered.newer.stamp);
    });
    root = projects[1];
    otherDecks = [{ path: 'Also.rtms', theme: relative }];
    await t.test('Use the newer version counts id and path users and restores the previous project look', async () => {
      const newer = { type: 'deck/your-theme-use-newer', id: 'fern' };
      const before = fs.readFileSync(path.join(root, relative), 'utf8');
      const updated = await request(newer);
      assert.ok(updated?.type === newer.type && 'decks' in updated && updated.decks === 2 && updated.undo);
      assert.match(fs.readFileSync(path.join(root, relative), 'utf8'), /#aabbcc/);
      await request({ type: 'deck/your-theme-undo', token: updated.undo });
      assert.equal(fs.readFileSync(path.join(root, relative), 'utf8'), before);
    });
    await t.test('Remove and Undo restore the saved version while every project copy stays in place', async () => {
      const remove = { type: 'deck/your-theme-remove', id: 'fern' };
      const saved = await store.read('fern');
      const removed = await request(remove);
      assert.ok(removed?.type === remove.type && 'undo' in removed && removed.undo && removed.name === 'Fern');
      assert.equal(await store.read('fern'), null);
      await request({ type: 'deck/your-theme-undo', token: removed.undo });
      assert.deepEqual(await store.read('fern'), saved);
      assert.match(deck, /^theme: fern$/m);
      assert.ok(fs.existsSync(path.join(root, relative)));
    });
    const gone = await request({ type: 'deck/your-theme-pick', id: 'gone' });
    assert.ok(gone && 'problem' in gone && gone.problem);
    await t.test('the deck draws the selected project file when two themes have the same id', async () => {
      const copyPath = 'Slide library/Themes/Z-copy.theme.md';
      const original = fs.readFileSync(path.join(root, relative), 'utf8');
      const copy = '---\nid: fern\nname: Alpine\nbackground: "#FFEEDD"\n---\n';
      fs.writeFileSync(path.join(root, copyPath), copy);
      const menu = await request({ type: 'deck/themes' });
      assert.ok(menu?.type === 'deck/themes');
      const rows = menu.themes.filter(row => row.id === 'fern');
      assert.deepEqual(rows.map(row => row.sharedIdPath), [relative, relative]);
      const drawn = await request({ type: 'deck/theme', path: copyPath });
      assert.ok(drawn?.type === 'deck/theme' && drawn.text === copy);
      assert.equal(fs.readFileSync(path.join(root, relative), 'utf8'), original);
      assert.equal(fs.readFileSync(path.join(root, copyPath), 'utf8'), copy);
    });
    await t.test('a missing saved logo still allows Trash and gives the deck no Undo token', async () => {
      const saved = (await store.read('fern'))!;
      const logo = /^logo: (.+)$/m.exec(saved.text)![1];
      fs.unlinkSync(path.join(saved.root, logo));
      const remove = { type: 'deck/your-theme-remove', id: 'fern' };
      assert.deepEqual(await request(remove), { ...remove, ok: true, name: 'Fern' });
      assert.equal(await store.read('fern'), null);
      assert.ok(fs.existsSync(path.join(home, 'trashed-' + trashNumber + '-' + path.basename(saved.root))));
      assert.ok(fs.existsSync(path.join(root, relative)));
    });
  } finally {
    connected.dispose();
    pages.dispose();
  }
});
