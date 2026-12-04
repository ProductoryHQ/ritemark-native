import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';
import { makeTempDir } from '../testing/tempDir';

const home = fs.realpathSync(makeTempDir('ritemark-theme-root-'));
const project = path.join(home, 'P');
const folder = path.join(project, 'Decks');
const deck = path.join(folder, 'a.rtms');
const library = 'Slide library';
const named = 'Slide library/Themes/x.rtmt';
let workspace: string | undefined;
const host = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const load = host._load;
host._load = (name, ...rest) => name === 'vscode' ? {
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  workspace: {
    getWorkspaceFolder: () => workspace && { uri: { fsPath: workspace } },
    get workspaceFolders() { return workspace ? [{}] : undefined; },
  },
} : load(name, ...rest);
const { themeRootOf, deckThemeFor, readThemeFileOrEvening } = require('./deckPages') as typeof import('./deckPages');
host._load = load;

fs.mkdirSync(path.join(project, library, 'Themes'), { recursive: true });
fs.mkdirSync(folder);
fs.writeFileSync(deck, `---\ndeck: 1\ntheme: ${named}\n---\n`);
fs.writeFileSync(path.join(project, named), 'theme');

test('a nested deck finds its named theme, or the nearest Slide library for an unnamed theme', () => {
  assert.equal(themeRootOf(deck, named, home), project);
  assert.equal(themeRootOf(deck, null, home), project);
  fs.mkdirSync(path.join(folder, library));
  assert.equal(themeRootOf(deck, null, home), folder);
  assert.equal(themeRootOf(deck, named, home), project);
});

test('the containing window folder wins even when a nearer theme exists', () => {
  try {
    workspace = project;
    assert.equal(themeRootOf(deck, named, home), project);
    workspace = home;
    assert.equal(themeRootOf(deck, named, home), home);
  } finally { workspace = undefined; }
});

test('missing themes, home and its ancestors, parent traversal and outside links cannot select a root', () => {
  assert.equal(themeRootOf(deck, 'missing.theme.md', home), folder);
  fs.writeFileSync(path.join(home, 'home.theme.md'), 'theme');
  assert.equal(themeRootOf(deck, 'home.theme.md', home), folder);
  assert.equal(themeRootOf(deck, 'home.theme.md', project), folder);
  assert.equal(themeRootOf(deck, '../home.theme.md', home), folder);
  fs.symlinkSync(path.join(home, 'home.theme.md'), path.join(project, 'link.theme.md'));
  assert.equal(themeRootOf(deck, 'link.theme.md', home), folder);
});

test('the deck view receives the project theme, font selection and loadable logo', async () => {
  const theme = 'Slide library/Themes/Brand.theme.md';
  const text = '---\nname: Brand\nheading-font: Inter\nlogo: mark.svg\n---\n';
  fs.writeFileSync(path.join(project, theme), text);
  fs.writeFileSync(path.join(project, library, 'Themes', 'mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10"/></svg>');
  const view = { asWebviewUri: () => { throw Error('a sibling logo is outside the standalone editor’s localResourceRoots'); } };
  const read = await deckThemeFor(deck, theme, view as never);
  assert.equal(read.text, text);
  assert.match(read.logo ?? '', /^data:image\/svg\+xml;base64,/);
});

test('a discovered project still refuses an oversized theme and a theme linked outside it', async () => {
  const large = 'large.theme.md';
  fs.writeFileSync(path.join(project, large), Buffer.alloc(64 * 1024 + 1));
  assert.equal(themeRootOf(deck, large, home), project);
  assert.equal(await readThemeFileOrEvening(project, large), null);
  const outside = path.join(home, 'outside.theme.md');
  fs.writeFileSync(outside, '---\nname: Outside\n---');
  fs.symlinkSync(outside, path.join(project, 'outside.theme.md'));
  assert.equal(await readThemeFileOrEvening(project, 'outside.theme.md'), null);
});

test('a nested standalone deck with a theme id uses the nearest project library', () => {
  const nested = path.join(project, 'Clients', 'Spring');
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(themeRootOf(path.join(nested, 'pitch.rtms'), 'fernhollow-bank', home), project);
});

test('lookup keeps paths literal and resolves ids through project, your themes, then Evening', async () => {
  const { lookupTheme } = require('./deckPages') as typeof import('./deckPages');
  const root = makeTempDir('ritemark-theme-lookup-');
  const lib = 'Slide library/Themes';
  fs.mkdirSync(path.join(root, lib), { recursive: true });
  const id = 'fernhollow-bank';
  const fromStamp = `1700000000000-${'a'.repeat(64)}`;
  const stamp = `1700000001000-${'b'.repeat(64)}`;
  const storeTheme = { root: home, path: 'copy.theme.md', name: 'Fernhollow Bank', id, stamp, text: '---\nname: Fernhollow Bank\nid: fernhollow-bank\n---\n' };
  const store = { read: async (key: string) => key === id ? storeTheme : null };
  const ownPath = `${lib}/Renamed.theme.md`;
  const own = `---\nname: Renamed\nid: ${id}\nfrom-stamp: ${fromStamp}\n---\n`;
  const evening = '---\nname: Our Evening\n---\n';
  const eveningPath = path.join(root, lib, 'Evening.theme.md');
  const direct = 'other.theme.md';
  fs.writeFileSync(eveningPath, evening);
  fs.writeFileSync(path.join(root, direct), '---\nname: Path only\n---\n');
  assert.equal((await lookupTheme(root, direct, store)).file?.text, fs.readFileSync(path.join(root, direct), 'utf8'));
  const absent = await lookupTheme(root, 'absent.theme.md', store);
  assert.equal(absent.file?.text, evening);
  // A deck naming its theme by path (every deck before 2.4) is told too, by the file's name (R5, #1152).
  assert.deepEqual(absent.missing, { name: 'absent' });
  assert.deepEqual((await lookupTheme(root, `${lib}/Productory.theme.md`, store)).missing, { name: 'Productory' });
  assert.equal((await lookupTheme(root, `${lib}/Evening.theme.md`, store)).missing, undefined);
  assert.equal((await lookupTheme(root, null, store)).missing, undefined);
  const miss = await lookupTheme(root, 'gone', store);
  // An id reads as a name (#1177); the deck's line keeps the id.
  assert.deepEqual(miss.missing, { name: 'Gone' });
  assert.equal(miss.file?.text, evening);
  assert.equal((await lookupTheme(root, 'evening', store)).missing, undefined);
  const yours = await lookupTheme(root, id, store);
  assert.equal(yours.file?.text, storeTheme.text);
  assert.equal(yours.file?.root, home);
  fs.writeFileSync(path.join(root, ownPath), own);
  for (const key of [id, ownPath]) {
    const selected = await lookupTheme(root, key, store);
    assert.equal(selected.file?.text, own);
    assert.equal(selected.file?.path, ownPath);
    assert.deepEqual(selected.newer, { name: 'Fernhollow Bank', id, stamp });
    assert.equal(selected.missing, undefined);
  }
  fs.writeFileSync(path.join(root, ownPath), own.replace(fromStamp, stamp));
  assert.equal((await lookupTheme(root, id, store)).newer, undefined);
  fs.unlinkSync(eveningPath);
  const fallback = await lookupTheme(root, 'gone', store);
  assert.deepEqual(fallback.missing, { name: 'Gone' });
  assert.equal(fallback.file, null);
  assert.equal(fs.readFileSync(path.join(root, direct), 'utf8'), '---\nname: Path only\n---\n');
});

test('a store-only theme embeds its checked logos in the workspace view and supplies the same bytes to publishing', async () => {
  const { deckThemeAndLogo } = require('./deckPages') as typeof import('./deckPages');
  const root = makeTempDir('ritemark-theme-render-');
  const id = 'stored-brand';
  const text = `---\nname: Brand\nid: ${id}\nlogo: mark.svg\nlogo-for-light: light.svg\n---\n`;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10"/></svg>';
  for (const name of ['mark.svg', 'light.svg']) fs.writeFileSync(path.join(root, name), svg);
  const store = { read: async () => ({ root, path: 'theme.theme.md', text, id, name: 'Brand', stamp: '' }) };
  const webview = { asWebviewUri: () => { throw Error('the personal folder is outside localResourceRoots'); } };
  workspace = project;
  try {
    const view = await deckThemeFor(deck, id, webview as never, id, store);
    const page = await deckThemeAndLogo(deck, id, true, store);
    assert.equal(view.text, text);
    assert.equal(page.text, view.text);
    assert.equal(view.logo, 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'));
    assert.equal(view.secondLogo, view.logo);
    assert.equal(page.logo.state === 'found' && page.logo.bytes.toString(), svg);
    assert.equal(page.secondLogo.state === 'found' && page.secondLogo.bytes.toString(), svg);
    assert.ok(page.files.includes(path.join(root, 'theme.theme.md')));
  } finally { workspace = undefined; }
});
