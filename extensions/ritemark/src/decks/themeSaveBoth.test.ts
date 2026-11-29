import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import Module from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';
import type * as vscode from 'vscode';
import { makeTempDir } from '../testing/tempDir';
import { parseTheme, THEMES_FOLDER } from './deckTheme';
import { withThemeMetadata } from './themeFile';
import type { ThemeHostMessage } from './themeProtocol';
import { YourThemes } from './yourThemes';

test('saving in the theme tab updates the known personal copy, and Undo restores both original looks', async t => {
  const base = await fs.realpath(makeTempDir('ritemark-theme-save-both-'));
  const root = path.join(base, 'project');
  const relative = THEMES_FOLDER + '/Fern.theme.md';
  let file = path.join(root, relative);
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
  let version = 1;
  const reasons = { Manual: 1, AfterDelay: 2, FocusOut: 3 };
  let saveReason = reasons.Manual;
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
    Range, WorkspaceEdit, Uri: { file: uri }, TextDocumentSaveReason: reasons,
    RelativePattern: class { constructor(readonly base: string) {} },
    EventEmitter: class { event = event; fire() {} dispose() {} },
    workspace: {
      // A theme tab opened from Finder still counts decks by local id or path in the containing project.
      getWorkspaceFolder: () => mock.workspace.workspaceFolders[0], workspaceFolders: [] as { uri: ReturnType<typeof uri> }[],
      textDocuments: [] as vscode.TextDocument[],
      findFiles: async (pattern: { base: string }) => decks.filter(deck => path.dirname(deck) === pattern.base).map(uri),
      onDidChangeTextDocument: event,
      onWillSaveTextDocument: (handler: typeof willSave) => { willSave = handler; return event(); },
      onDidSaveTextDocument: (handler: typeof didSave) => { didSave = handler; return event(); },
      createFileSystemWatcher: () => ({ ...event(), onDidChange: event, onDidCreate: event, onDidDelete: event }),
      applyEdit: async (edit: WorkspaceEdit) => {
        text = text.slice(0, edit.range.start) + edit.value + text.slice(edit.range.end);
        dirty = true;
        version++;
        return true;
      },
    },
  };
  const host = Module as unknown as { _load: (name: string, ...args: unknown[]) => unknown };
  const load = host._load;
  host._load = (name, ...args) => name === 'vscode' ? mock : load(name, ...args);
  let ThemePages: typeof import('./themePages').ThemePages;
  let DeckPages: typeof import('./deckPages').DeckPages;
  let themeAi: typeof import('./themeAi');
  try {
    ({ ThemePages } = require('./themePages'));
    ({ DeckPages } = require('./deckPages'));
    themeAi = require('./themeAi');
  } finally { host._load = load; }
  const deckPages = new DeckPages(() => null, null, store);
  const pages = new ThemePages(() => null, deckPages, store);
  const doc = {
    get uri() { return uri(file); }, getText: () => text, get isDirty() { return dirty; }, get version() { return version; },
    positionAt: (offset: number) => offset,
    save: async () => {
      const edits: Promise<vscode.TextEdit[]>[] = [];
      willSave({ document: doc, reason: saveReason, waitUntil: (work: Promise<vscode.TextEdit[]>) => edits.push(work) } as unknown as vscode.TextDocumentWillSaveEvent);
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
      version++;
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

    await t.test('AI writes to an open document stay in the project and a later user save updates both', async () => {
      text = await fs.readFile(file, 'utf8');
      const shared = await store.read('original-fern');
      const localLook = text.replace('#002244', '#334455');
      const notice = nextNotice();
      assert.ok(await themeAi.writeOpen(doc, localLook));
      assert.match((await notice).text, /^Fern at home is saved\./);
      assert.equal(await fs.readFile(file, 'utf8'), localLook);
      assert.deepEqual(await store.read('original-fern'), shared);
      dirty = true;
      const aiDraft = localLook.replace('#334455', '#445566');
      assert.ok(await themeAi.writeOpen(doc, aiDraft));
      assert.ok(dirty);
      const delayed = nextNotice();
      saveReason = reasons.FocusOut;
      await doc.save();
      saveReason = reasons.Manual;
      assert.match((await delayed).text, /^Fern at home is saved\./);
      assert.deepEqual(await store.read('original-fern'), shared);
      const manual = await save(localLook.replace('#334455', '#112233'));
      assert.match(manual.text, /^Saved here and in your themes\./);
      assert.match((await store.read('original-fern'))!.text, /#112233/);
    });

    await t.test('the AI tool edits a clean open theme in its project', async () => {
      mock.workspace.workspaceFolders.push({ uri: uri(root) });
      mock.workspace.textDocuments.push(doc);
      text = await fs.readFile(file, 'utf8');
      const shared = await store.read('original-fern');
      const ai = new themeAi.ThemeAi(() => ({ deckThemeList: async () => [] }) as never, deckPages, pages);
      try {
        const result = await ai.setDeckTheme(null, { name: 'Fern at home', fields: { accent: '#332211' }, decks: [] });
        assert.equal(result.isError, undefined);
        assert.match(await fs.readFile(file, 'utf8'), /#332211/);
        assert.deepEqual(await store.read('original-fern'), shared);
      } finally {
        ai.dispose();
        mock.workspace.workspaceFolders.length = 0;
        mock.workspace.textDocuments.length = 0;
      }
    });

    await t.test('a deferred auto-save keeps an AI draft local until the user edits or manually saves it', async () => {
      mock.workspace.workspaceFolders.push({ uri: uri(root) });
      mock.workspace.textDocuments.push(doc);
      const ai = new themeAi.ThemeAi(() => ({ deckThemeList: async () => [] }) as never, deckPages, pages);
      const agentDraft = async (accent: string) => {
        text = await fs.readFile(file, 'utf8');
        const result = await ai.setDraftColours(null, relative, { accent });
        assert.equal(result.isError, undefined);
        assert.ok(dirty);
      };
      const saveDraft = async (reason: number) => {
        saveReason = reason;
        const notice = nextNotice();
        await doc.save();
        return notice;
      };
      try {
        const personal = await store.read('original-fern');
        for (const [reason, accent] of [[reasons.AfterDelay, '#56789A'], [reasons.FocusOut, '#6789AB']] as const) {
          await agentDraft(accent);
          assert.match((await saveDraft(reason)).text, /^Fern at home is saved\./);
          assert.equal(parseTheme(await fs.readFile(file, 'utf8')).accent, accent);
          assert.deepEqual(await store.read('original-fern'), personal);
        }
        await agentDraft('#789ABC');
        assert.match((await saveDraft(reasons.Manual)).text, /^Saved here and in your themes\./);
        assert.equal(parseTheme((await store.read('original-fern'))!.text).accent, '#789ABC');

        await agentDraft('#89ABCD');
        await pages.handle(doc, webview, { type: 'theme/set', changes: { accent: '#9ABCDE' } });
        assert.match((await saveDraft(reasons.AfterDelay)).text, /^Saved here and in your themes\./);
        assert.equal(parseTheme((await store.read('original-fern'))!.text).accent, '#9ABCDE');
      } finally {
        ai.dispose();
        saveReason = reasons.Manual;
        mock.workspace.workspaceFolders.length = 0;
        mock.workspace.textDocuments.length = 0;
      }
    });

    await t.test('a missing pre-save snapshot cannot use the previously cached copy', async () => {
      text = await fs.readFile(file, 'utf8');
      const shared = await store.read('original-fern');
      await fs.unlink(file);
      const localOnly = await save(text.replace('Fern at home', 'Fern at work'));
      assert.match(localOnly.text, /^Fern at work is saved\./);
      assert.equal(localOnly.token, undefined);
      assert.equal(parseTheme(await fs.readFile(file, 'utf8')).name, 'Fern at work');
      assert.deepEqual(await store.read('original-fern'), shared);
    });

    await t.test('a picked copy saves both even after another project has shared a newer look', async () => {
      view.dispose();
      const third = path.join(base, 'third');
      await fs.mkdir(third);
      const copy = await store.pick(third, 'original-fern');
      file = path.join(third, copy.path);
      text = await fs.readFile(file, 'utf8');
      view = pages.connect(doc, panel);
      await fs.writeFile(secondFile, (await fs.readFile(secondFile, 'utf8')).replace('Newest Fern', 'Fern restored'));
      await store.replace(second, picked.path, 'original-fern');
      assert.notEqual(parseTheme(text).fromStamp, (await store.read('original-fern'))!.stamp);
      const manual = await save(text.replace('name: ' + copy.name, 'name: Fern in print'));
      assert.match(manual.text, /^Saved here and in your themes\./);
      const saved = (await store.read('original-fern'))!;
      assert.equal(saved.name, 'Fern in print');
      assert.deepEqual(await store.copyProvenance(file), { id: saved.id, stamp: saved.stamp });
    });

    await t.test('an imported project and a restored older file save and undo locally', async () => {
      const personal = await store.read('original-fern');
      assert.ok(personal);
      const otherPath = THEMES_FOLDER + '/Paper.theme.md';
      await fs.writeFile(path.join(root, otherPath), '---\nname: Paper\nid: paper\n---\n');
      await store.add(root, otherPath);
      const paper = await store.read('paper');
      assert.ok(paper);
      const pickedFile = file;
      const pickedText = await fs.readFile(file, 'utf8');
      const imported = path.join(base, 'imported', relative);
      await fs.mkdir(path.dirname(imported), { recursive: true });
      const unissued = withThemeMetadata(pickedText, { 'from-id': 'original-fern', 'from-stamp': 'not-issued' });
      const differentId = withThemeMetadata(pickedText, { 'from-id': paper.id });
      // The menu's explicit Replace is never an ordinary tab save's authority.
      const menuReplace = t.mock.method(store, 'replace', async () => { throw new Error('Unexpected menu replacement'); });
      for (const [target, previous] of [[imported, pickedText], [imported, unissued], [pickedFile, before], [pickedFile, differentId]]) {
        view.dispose();
        file = target;
        text = previous;
        dirty = false;
        await fs.writeFile(file, text);
        view = pages.connect(doc, panel);
        const ordinary = await save(text.replace(/^name: .*$/m, 'name: Fern on paper'));
        assert.match(ordinary.text, /^Fern on paper is saved\./);
        assert.equal(menuReplace.mock.callCount(), 0);
        assert.ok(ordinary.token);
        assert.equal(parseTheme(await fs.readFile(file, 'utf8')).name, 'Fern on paper');
        assert.deepEqual(await store.read('original-fern'), personal);
        assert.deepEqual(await store.read('paper'), paper);
        assert.deepEqual(await store.copyProvenance(file), file === imported ? null : { id: personal.id, stamp: personal.stamp });
        await pages.handle(doc, webview, { type: 'theme/undo-save', token: ordinary.token });
        assert.equal(await fs.readFile(file, 'utf8'), previous);
        assert.deepEqual(await store.read('original-fern'), personal);
        assert.deepEqual(await store.read('paper'), paper);
      }
    });
  } finally {
    view.dispose();
    pages.dispose();
    deckPages.dispose();
  }
});
