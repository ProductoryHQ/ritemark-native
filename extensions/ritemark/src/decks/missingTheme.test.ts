/**
 * Sprint 183 PR 1 (#1177): a deck whose theme isn't on this computer. Its theme reads by a name, not an id, wherever it
 * shows, and the deck counts nowhere in the Theme menu. A theme two decks use says "2 decks", including a project copy
 * that took another id than the one the decks name.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';
import { BUILT_IN_THEME_PATH, deckCountLabel, missingThemeName, themeEntries, themeKeyOf, themeOfEntry } from './deckTheme';

const host = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const load = host._load;
host._load = (name, ...rest) => name === 'vscode' ? {
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  workspace: { getWorkspaceFolder: () => undefined, workspaceFolders: undefined },
} : load(name, ...rest);
const { lookupTheme, projectThemeFiles, projectThemeListing, projectThemeReferences, resolveAssetsIn } = require('./deckPages') as typeof import('./deckPages');
host._load = load;

const LIB = 'Slide library/Themes';
const FERN = `${LIB}/Fern.theme.md`;
const FERN_TEXT = '---\nname: Fern\nid: fern\n---\n';
const noYours = { read: async () => null };

test('a missing theme reads by its name: an id as words with a capital, a path by its file name', () => {
  assert.equal(missingThemeName('productory'), 'Productory');
  assert.equal(missingThemeName('fernhollow-bank'), 'Fernhollow bank');
  assert.equal(missingThemeName('õhtu-öö'), 'Õhtu öö');
  assert.equal(missingThemeName(`${LIB}/Productory.theme.md`), 'Productory');
  assert.equal(missingThemeName('Slide library\\Themes\\Fernhollow Bank.THEME.md'), 'Fernhollow Bank');
});

test('the lookup names a missing theme that way, for the button, the bar line and the Publish sheet alike', async () => {
  const root = makeTempDir('ritemark-missing-theme-');
  fs.mkdirSync(path.join(root, LIB), { recursive: true });
  assert.deepEqual((await lookupTheme(root, 'fernhollow-bank', noYours)).missing, { name: 'Fernhollow bank' });
  assert.deepEqual((await lookupTheme(root, 'productory', noYours)).missing, { name: 'Productory' });
  assert.deepEqual((await lookupTheme(root, `${LIB}/Productory.theme.md`, noYours)).missing, { name: 'Productory' });
  assert.equal((await lookupTheme(root, 'evening', noYours)).missing, undefined);
  assert.equal((await lookupTheme(root, null, noYours)).missing, undefined);
});

test('a deck whose theme is missing counts nowhere; Evening counts only the decks that chose it', () => {
  const decks = ['fern', FERN, 'gone', `${LIB}/Gone.theme.md`, null, 'evening', BUILT_IN_THEME_PATH, 'not a theme']
  const entries = themeEntries([{ path: FERN, text: FERN_TEXT }], decks);
  assert.deepEqual(entries.map(entry => [entry.path, entry.decks]), [[BUILT_IN_THEME_PATH, 4], [FERN, 2]]);
  assert.equal(deckCountLabel(entries.find(entry => entry.path === FERN)!.decks), '2 decks');
  // Still drawn in Evening: only the count leaves it out.
  assert.equal(themeKeyOf('gone', entries), BUILT_IN_THEME_PATH);
});

test('the Theme menu counts: a missing id counts nowhere, and two decks on one theme count 2', async () => {
  const root = makeTempDir('ritemark-theme-counts-');
  fs.mkdirSync(path.join(root, LIB), { recursive: true });
  fs.writeFileSync(path.join(root, FERN), FERN_TEXT);
  const files = await projectThemeFiles(root, Infinity);
  const decks = ['fern', 'fern', 'gone', null];
  const references = await projectThemeReferences(root, decks, files, noYours, { missing: 'nowhere' });
  const counted = decks.flatMap(named => !named || !references.has(named) ? [named] : references.get(named) ? [references.get(named)!] : []);
  assert.deepEqual(themeEntries(files, counted).map(entry => [entry.path, entry.decks]), [[BUILT_IN_THEME_PATH, 1], [FERN, 2]]);
  // Readers that ask which decks draw Evening's file still get the missing one there.
  assert.equal((await projectThemeReferences(root, ['gone'], files, noYours)).get('gone'), BUILT_IN_THEME_PATH);
});

test("a project copy that took another id is the decks' theme: drawn, ticked and counted, never \"No decks\"", async () => {
  const root = makeTempDir('ritemark-theme-from-id-');
  fs.mkdirSync(path.join(root, LIB), { recursive: true });
  const copyPath = `${LIB}/Productory.theme.md`;
  const copyText = '---\nname: Productory\nid: productory-2\nfrom-id: productory\n---\n';
  fs.writeFileSync(path.join(root, copyPath), copyText);
  const files = await projectThemeFiles(root, Infinity);
  const saved = { root, path: 'saved.theme.md', name: 'Productory', id: 'productory', stamp: '', text: '---\nname: Productory\nid: productory\n---\n' };
  const yours = { read: async (id: string) => id === 'productory' ? saved : null };
  for (const store of [yours, noYours]) {
    const found = await lookupTheme(root, 'productory', store as never);
    assert.equal(found.file?.path, copyPath);
    assert.equal(found.missing, undefined);
  }
  const decks = ['productory', 'productory'];
  const references = await projectThemeReferences(root, decks, files, yours as never, { missing: 'nowhere' });
  const counted = decks.flatMap(named => references.get(named) ? [references.get(named)!] : []);
  const entries = themeEntries(files, counted);
  assert.equal(deckCountLabel(entries.find(entry => entry.path === copyPath)!.decks), '2 decks');
  assert.equal(themeKeyOf('productory', entries), copyPath);
  // A file with the id itself still comes first.
  const sameId = [...files, { path: `${LIB}/Other.theme.md`, text: '---\nname: Other\nid: productory\n---\n' }];
  assert.equal(themeKeyOf('productory', themeEntries(sameId, [])), `${LIB}/Other.theme.md`);
});

test('the Theme menu lists an online-only theme by filename and choosing it reads its contents', async t => {
  const root = fs.realpathSync(makeTempDir('cloud-theme-'));
  fs.mkdirSync(path.join(root, LIB), { recursive: true });
  const file = path.join(root, FERN);
  fs.writeFileSync(file, FERN_TEXT);
  const reads = mockCloudFiles(t, 'darwin', [file], { allowReads: true });
  assert.deepEqual(await projectThemeFiles(root, Infinity, true), []);
  const row = themeEntries(await projectThemeListing(root), [FERN]).find(entry => entry.path === FERN);
  assert.ok(row?.cloudOnly);
  assert.equal(row.text, null);
  assert.equal(row.decks, 1);
  assert.equal(themeOfEntry(row).name, 'Fern');
  assert.equal((await lookupTheme(root, FERN, noYours, undefined, true)).missing, undefined);
  assert.equal((await lookupTheme(root, 'fern', noYours, undefined, true)).missing, undefined);
  assert.deepEqual(reads, []);
  assert.equal((await lookupTheme(root, FERN, noYours)).file?.text, FERN_TEXT);
  assert.deepEqual(reads, [file]);
});

test('a background preview leaves an online-only picture out of the webview', t => {
  const root = fs.realpathSync(makeTempDir('cloud-preview-'));
  const picture = path.join(root, 'online.png');
  fs.writeFileSync(picture, 'picture bytes');
  mockCloudFiles(t, 'darwin', [picture]);
  const webview = { asWebviewUri: (uri: { fsPath: string }) => uri.fsPath } as unknown as Parameters<typeof resolveAssetsIn>[1];
  assert.deepEqual(resolveAssetsIn(root, webview, ['online.png'], true), {});
  assert.ok(resolveAssetsIn(root, webview, ['online.png'])['online.png']);
});
