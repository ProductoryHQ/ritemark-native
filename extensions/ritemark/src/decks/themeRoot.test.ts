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
