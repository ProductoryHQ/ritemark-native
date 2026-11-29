import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';
import { joinFrontMatter, splitFrontMatter } from '../editorSync/frontMatter';
import { makeTempDir } from '../testing/tempDir';
import type { DeckHostMessage } from './deckProtocol';
import type * as vscode from 'vscode';

test('a connected deck adds, confirms replacement, picks, updates and removes a shared theme', async () => {
  const home = makeTempDir('ritemark-your-theme-requests-');
  const projects = ['one', 'two'].map(name => path.join(home, name));
  const relative = 'Slide library/Themes/Fern.theme.md';
  for (const project of projects) fs.mkdirSync(path.dirname(path.join(project, relative)), { recursive: true });
  let root = projects[0];
  const file = path.join(root, relative);
  fs.writeFileSync(file, '---\nname: Fern\nbg: "#123456"\n---\n');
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
  const store = new YourThemes(path.join(home, 'store'), async file => { await fs.promises.rename(file, path.join(home, 'trash')); });
  const pages = new DeckPages(() => null, null, store);
  let deck = '---\ndeck: 1\ntheme: evening\n---\n';
  const document = {
    get uri() { return mock.Uri.file(path.join(root, 'Talk.rtms')); },
    getText: () => deck,
  } as vscode.TextDocument;
  const messages: DeckHostMessage[] = [];
  const webview = { async postMessage(message: DeckHostMessage) {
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
    assert.match(deck, /^theme: fern$/m);
    assert.match(fs.readFileSync(path.join(root, relative), 'utf8'), /^from-stamp: /m);

    root = projects[0];
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('#123456', '#abcdef'));
    assert.deepEqual(await request({ ...add, replace: 'fern' }), { type: add.type, ok: true, id: 'fern', name: 'Fern' });
    root = projects[1];
    const newer = { type: 'deck/your-theme-use-newer', id: 'fern' };
    assert.deepEqual(await request(newer), { ...newer, ok: true, name: 'Fern' });
    assert.match(fs.readFileSync(path.join(root, relative), 'utf8'), /#abcdef/);
    const remove = { type: 'deck/your-theme-remove', id: 'fern' };
    assert.deepEqual(await request(remove), { ...remove, ok: true });
    assert.match(deck, /^theme: fern$/m);
    assert.ok(fs.existsSync(path.join(root, relative)));
    const gone = await request({ type: 'deck/your-theme-pick', id: 'gone' });
    assert.ok(gone && 'problem' in gone && gone.problem);
  } finally {
    connected.dispose();
    pages.dispose();
  }
});
