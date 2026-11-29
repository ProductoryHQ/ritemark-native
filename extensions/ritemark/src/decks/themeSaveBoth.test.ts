import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import Module from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';
import type * as vscode from 'vscode';
import { makeTempDir } from '../testing/tempDir';
import { parseTheme, THEMES_FOLDER } from './deckTheme';
import type { ThemeHostMessage } from './themeProtocol';
import { YourThemes } from './yourThemes';

test('saving in the theme tab updates the known personal copy, and Undo restores both original looks', async () => {
  const base = await fs.realpath(makeTempDir('ritemark-theme-save-both-'));
  const root = path.join(base, 'project');
  const relative = THEMES_FOLDER + '/Fern.theme.md';
  const file = path.join(root, relative);
  const store = new YourThemes(path.join(base, 'themes'));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, '---\nname: Fern\nid: original-fern\n---\n');
  await store.add(root, relative);
  // The project uses another local id and is a version behind the copy in Your themes.
  await fs.writeFile(file, '---\nname: Fern\nid: local-fern\n---\n');
  await store.replace(root, relative, 'original-fern');
  const before = await fs.readFile(file, 'utf8');
  const second = path.join(base, 'second');
  await fs.mkdir(second);
  const picked = await store.pick(second, 'original-fern');
  const secondFile = path.join(second, picked.path);
  await fs.writeFile(secondFile, (await fs.readFile(secondFile, 'utf8')).replace('name: Fern', 'name: Newer Fern'));
  await store.replace(second, picked.path, 'original-fern');
  const personalBefore = (await store.read('original-fern'))!;
  const decks = Array.from({ length: 6 }, (_, index) => path.join(root, index + '.rtms'));
  await Promise.all(decks.map((deck, index) => fs.writeFile(deck, '---\ndeck: 1\ntheme: ' + (index % 2 ? relative : 'local-fern') + '\n---\n')));
  let text = before;
  let dirty = false;
  const uri = (fsPath: string) => ({ scheme: 'file', fsPath, toString: () => fsPath });
  const event = () => ({ dispose() {} });
  let willSave!: (event: vscode.TextDocumentWillSaveEvent) => void;
  let didSave!: (document: vscode.TextDocument) => void;
  class Range { constructor(readonly start: number, readonly end: number) {} }
  class WorkspaceEdit {
    range!: Range;
    value!: string;
    replace(_uri: unknown, range: Range, value: string) { this.range = range; this.value = value; }
  }
  const mock = {
    Range, WorkspaceEdit, Uri: { file: uri },
    RelativePattern: class { constructor(readonly base: string) {} },
    EventEmitter: class { event = event; dispose() {} },
    workspace: {
      // A theme tab opened from Finder still counts decks by local id or path in the containing project.
      getWorkspaceFolder: () => undefined, workspaceFolders: [], textDocuments: [],
      findFiles: async (pattern: { base: string }) => { assert.equal(pattern.base, root); return decks.map(uri); },
      onDidChangeTextDocument: event,
      onWillSaveTextDocument: (handler: typeof willSave) => { willSave = handler; return event(); },
      onDidSaveTextDocument: (handler: typeof didSave) => { didSave = handler; return event(); },
      createFileSystemWatcher: () => ({ ...event(), onDidChange: event, onDidCreate: event, onDidDelete: event }),
      applyEdit: async (edit: WorkspaceEdit) => {
        text = text.slice(0, edit.range.start) + edit.value + text.slice(edit.range.end);
        dirty = true;
        return true;
      },
    },
  };
  const host = Module as unknown as { _load: (name: string, ...args: unknown[]) => unknown };
  const load = host._load;
  host._load = (name, ...args) => name === 'vscode' ? mock : load(name, ...args);
  let ThemePages: typeof import('./themePages').ThemePages;
  let DeckPages: typeof import('./deckPages').DeckPages;
  try {
    ({ ThemePages } = require('./themePages'));
    ({ DeckPages } = require('./deckPages'));
  } finally { host._load = load; }
  const deckPages = new DeckPages(() => null, null, store);
  const pages = new ThemePages(() => null, deckPages, store);
  const doc = {
    uri: uri(file), getText: () => text, get isDirty() { return dirty; }, positionAt: (offset: number) => offset,
    save: async () => {
      const edits: Promise<vscode.TextEdit[]>[] = [];
      willSave({ document: doc, waitUntil: (work: Promise<vscode.TextEdit[]>) => edits.push(work) } as unknown as vscode.TextDocumentWillSaveEvent);
      assert.deepEqual((await Promise.all(edits)).flat(), []);
      await fs.writeFile(file, text);
      dirty = false;
      didSave(doc);
      return true;
    },
  } as vscode.TextDocument;
  type Notice = Extract<ThemeHostMessage, {type: 'theme/notice'}>;
  let resolveNotice!: (notice: Notice) => void;
  const nextNotice = () => new Promise<Notice>(resolve => { resolveNotice = resolve; });
  const webview = { postMessage: async (message: ThemeHostMessage) => {
    if (message.type === 'theme/notice') resolveNotice(message);
    return true;
  } } as vscode.Webview;
  const panel = { webview } as vscode.WebviewPanel;
  let view = pages.connect(doc, panel);
  try {
    const draft = before.replace('name: Fern', 'name: Fernhollow');
    const save = async (edited = draft) => {
      dirty = true;
      text = edited;
      const notice = nextNotice();
      await pages.handle(doc, webview, { type: 'theme/save' });
      return notice;
    };
    const notice = await save();
    assert.equal(notice.text, 'Saved here and in your themes. 6 decks have the new look.');
    assert.ok(notice.token);
    const yours = (await store.read('original-fern'))!;
    assert.equal(yours.name, 'Fernhollow');
    text = await fs.readFile(file, 'utf8'); // VS Code has reloaded the stamped file.
    assert.equal(parseTheme(text).fromStamp, yours.stamp);
    assert.equal(parseTheme(text).id, 'local-fern');
    await pages.handle(doc, webview, { type: 'theme/undo-save', token: notice.token });
    assert.equal(await fs.readFile(file, 'utf8'), before);
    assert.equal((await store.read('original-fern'))!.text, personalBefore.text);
    assert.ok(dirty);
    assert.equal(text, draft);

    const another = await save();
    const local = await fs.readFile(file, 'utf8');
    text = local;
    await fs.writeFile(secondFile, (await fs.readFile(secondFile, 'utf8')).replace('Newer Fern', 'Newest Fern'));
    await store.replace(second, picked.path, 'original-fern');
    await pages.handle(doc, webview, { type: 'theme/undo-save', token: another.token });
    assert.equal(await fs.readFile(file, 'utf8'), local);
    assert.equal((await store.read('original-fern'))!.name, 'Newest Fern');

    // An independently created theme with the same name and id still needs Add and the Replace question.
    view.dispose();
    text = '---\nname: Newest Fern\nid: original-fern\n---\n';
    await fs.writeFile(file, text);
    view = pages.connect(doc, panel);
    const independent = await save(text.replace('name:', 'bg: "#002244"\nname:'));
    assert.match(independent.text, /^Newest Fern is saved\./);
    assert.equal((await store.read('original-fern'))!.name, 'Newest Fern');
    assert.doesNotMatch((await store.read('original-fern'))!.text, /#002244/);

    // The menu has just confirmed Add. Saving (and renaming) before the watcher reloads still uses the known id.
    await store.replace(root, relative, 'original-fern');
    const afterAdd = await save(text.replace('Newest Fern', 'Fern at home'));
    assert.match(afterAdd.text, /^Saved here and in your themes\./);
    assert.equal((await store.read('original-fern'))!.name, 'Fern at home');
  } finally {
    view.dispose();
    pages.dispose();
    deckPages.dispose();
  }
});
