import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fs from 'node:fs/promises';
import Module from 'node:module';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { makeTempDir } from '../testing/tempDir';
import { joinFrontMatter, splitFrontMatter } from '../editorSync/frontMatter';
import { BUILT_IN_THEME_PATH, BUILT_IN_THEME_TEXT, parseTheme, themeEntries, themeKeyOf, themePathOf } from './deckTheme';
import { availableThemeId, newThemeText, themeTextWith, withThemeMetadata } from './themeFile';

const legacy = "---\r\nname: 'Fernhollow Bank'\r\n# Notes\r\n---\r\n";
const fern = 'Slide library/Themes/Fernhollow Bank.theme.md';

test('new themes get lowercase ids, with suffixes for collisions and independent identity when copied', () => {
  const copy = newThemeText('Fernhollow.. Bank!', 'copy', BUILT_IN_THEME_TEXT, ['fernhollow-bank', 'fernhollow-bank-2']);
  assert.equal(parseTheme(copy).id, 'fernhollow-bank-3');
  assert.equal(parseTheme(newThemeText('Fernhollow Bank', 'paper', '')).id, 'fernhollow-bank');
  assert.equal(availableThemeId('Õhtu & Öö', []), 'õhtu-öö');
  const full = 'a'.repeat(80);
  assert.equal(availableThemeId(full, [full]), 'a'.repeat(78) + '-2');
  const linked = withThemeMetadata(copy, { stamp: '123-sha', 'from-stamp': '122-sha', 'from-id': 'shared' });
  assert.equal(parseTheme(linked).fromId, 'shared');
  const savedAs = newThemeText('Another', 'copy', linked);
  assert.equal(parseTheme(savedAs).id, 'another');
  assert.doesNotMatch(savedAs, /stamp:|from-id:/);
});

test('opening and editing an id-less theme does not assign an id, and a written id survives a rename', () => {
  assert.equal(parseTheme(legacy).id, undefined);
  assert.equal(themeTextWith(legacy, {}), legacy);
  const written = withThemeMetadata(legacy, { id: 'fernhollow-bank' });
  assert.equal(written.replace('id: fernhollow-bank\r\n', ''), legacy);
  assert.equal(parseTheme(themeTextWith(written, { name: 'New Name' })).id, 'fernhollow-bank');
  assert.equal(parseTheme(BUILT_IN_THEME_TEXT).id, 'evening');
  const bom = '\uFEFF' + legacy;
  assert.equal(parseTheme(bom).name, 'Evening', 'a legacy path keeps its previous appearance');
  const bomCopy = withThemeMetadata(bom, { id: 'fernhollow-bank' });
  assert.equal(bomCopy[0], '\uFEFF');
  assert.equal(parseTheme(bomCopy).name, 'Fernhollow Bank');
});

test('a path still counts its own file, and ids count the project entry including Evening; a missing id counts nowhere', () => {
  const entries = themeEntries([{ path: fern, text: withThemeMetadata(legacy, { id: 'fern' }) }], ['fern', fern, 'evening', 'unavailable']);
  assert.equal(themePathOf('fern'), 'fern');
  assert.equal(themeKeyOf('fern', entries), fern);
  assert.equal(entries.find(entry => entry.path === fern)?.decks, 2);
  assert.equal(entries.find(entry => entry.path === BUILT_IN_THEME_PATH)?.decks, 1, "'unavailable' is drawn in Evening but didn't choose it (#1177)");
});

test('picking a bare id replaces a quoted path without disturbing comments or reading a numeric id as a number', () => {
  const before = '---\n# Sales deck\ndeck: 2\ntheme: "Slide library/Themes/Evening.theme.md"\n---\n\nBody.\n';
  for (const id of ['õhtu-öö', 'fernhollow-bank', '0123', 'true']) {
    const picked = joinFrontMatter({ deck: 2, theme: id }, 'Body.', before);
    assert.equal(picked, before.replace('"Slide library/Themes/Evening.theme.md"', id));
    assert.equal(splitFrontMatter(picked).properties.theme, id);
    assert.equal(joinFrontMatter(splitFrontMatter(picked).properties, 'Body.', picked), picked);
    assert.ok(joinFrontMatter({ deck: 2, theme: id }, 'Body.').includes(`\ntheme: ${id}\n`));
  }
});

test('the theme tab assigns an id on first save, and simultaneous makes use distinct ids in their decks', async () => {
  const root = makeTempDir('ritemark-theme-ids-');
  const folder = path.join(root, 'Slide library/Themes');
  await fs.mkdir(folder, { recursive: true });
  const uri = (fsPath: string) => ({ fsPath, scheme: 'file', toString: () => fsPath });
  const event = () => ({ dispose() {} });
  let onSave!: (event: vscode.TextDocumentWillSaveEvent) => void;
  const mock = {
    Uri: { file: uri },
    TextDocumentSaveReason: { Manual: 1 },
    Range: class {},
    TextEdit: { replace: (_range: unknown, newText: string) => ({ newText }) },
    commands: { executeCommand: async () => {} },
    workspace: {
      getWorkspaceFolder: () => ({ uri: uri(root) }),
      workspaceFolders: [{ uri: uri(root) }],
      onDidChangeTextDocument: event, onDidSaveTextDocument: event,
      onWillSaveTextDocument: (handler: typeof onSave) => { onSave = handler; return event(); },
      createFileSystemWatcher: () => ({ ...event(), onDidChange: event, onDidCreate: event, onDidDelete: event }),
    },
  };
  const host = Module as unknown as { _load: (name: string, ...args: unknown[]) => unknown };
  const load = host._load;
  host._load = (name, ...args) => name === 'vscode' ? mock : load(name, ...args);
  let ThemePages: typeof import('./themePages').ThemePages;
  try { ({ ThemePages } = require('./themePages')); } finally { host._load = load; }
  const picked: string[] = [];
  const pages = new ThemePages(() => null, { useTheme: (_file: string, id: string) => { picked.push(id); return true; } } as never);
  try {
    const document = { uri: uri(path.join(root, 'Test.rtms')), getText: () => '---\ndeck: 2\n---\n' } as vscode.TextDocument;
    const names = ['Fern Hollow', 'Fern-Hollow'];
    const made = await Promise.all(names.map(name => pages.make(document, { name, start: 'paper', use: true })));
    assert.ok(made.every(result => result.ok));
    assert.deepEqual(picked.sort(), ['fern-hollow', 'fern-hollow-2']);
    for (const name of names) assert.ok(picked.includes(parseTheme(await fs.readFile(path.join(folder, name + '.theme.md'), 'utf8')).id!));

    const old = path.join(folder, 'Fern.theme.md');
    await fs.writeFile(old, legacy);
    const doc = { uri: uri(old), isDirty: false, getText: () => legacy, positionAt: (offset: number) => offset };
    pages.connect(doc as unknown as vscode.TextDocument, {} as vscode.WebviewPanel);
    assert.equal(await fs.readFile(old, 'utf8'), legacy);
    doc.isDirty = true;
    let edit: Promise<vscode.TextEdit[]> | undefined;
    onSave({ document: doc, reason: mock.TextDocumentSaveReason.Manual, waitUntil: (p: Promise<vscode.TextEdit[]>) => { edit = p; } } as unknown as vscode.TextDocumentWillSaveEvent);
    assert.equal(parseTheme((await edit)![0].newText).id, 'fernhollow-bank');
  } finally {
    pages.dispose();
  }
});
