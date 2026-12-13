import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';
import { DeckIndex, namedDecks } from './librarySearch';
import { BUILT_IN_THEME_PATH, BUILT_IN_THEME_TEXT } from './deckTheme';
import { DeckLibrary } from './DeckLibrary';

let listed: Array<{ fsPath: string }> = [];
const host = Module as unknown as { _load: (name: string, ...args: unknown[]) => unknown };
const load = host._load;
host._load = (name, ...args) => name === 'vscode' ? {
  RelativePattern: class {},
  workspace: { findFiles: async () => listed, textDocuments: [] },
} : load(name, ...args);
const { workspaceDeckFiles } = require('./deckDocuments') as typeof import('./deckDocuments');
host._load = load;

for (const platform of ['darwin', 'win32'] as const) {
  test(`the deck library finds cloud-only decks by name on ${platform}`, async t => {
    const temp = fs.realpathSync(makeTempDir('cloud-deck-'));
    const root = path.join(temp, 'OneDrive');
    fs.mkdirSync(root);
    const file = path.join(root, 'Online.rtms');
    fs.writeFileSync(file, 'Hidden content');
    listed = [{ fsPath: file }];
    const reads = mockCloudFiles(t, platform, [file], { allowReads: true });

    const files = workspaceDeckFiles(root);
    const library = new DeckLibrary(files);
    assert.deepEqual((await files.list()).map(deck => deck.path), ['Online.rtms']);
    assert.equal(await files.read('Online.rtms', true), null);
    assert.deepEqual((await library.listDecks()).map(deck => [deck.name, deck.slides]), [['Online', []]]);
    assert.equal((await library.listDecks({ query: 'online' })).length, 1);
    assert.equal((await library.listDecks({ query: 'hidden content' })).length, 0);
    const indexed = await new DeckIndex(files).decks();
    assert.deepEqual(indexed.map(deck => deck.summary.name), ['Online']);
    assert.deepEqual(namedDecks(indexed, 'online').decks.map(deck => deck.name), ['Online']);
    assert.deepEqual(reads, []);
    assert.equal(await files.read('Online.rtms'), 'Hidden content');
    assert.deepEqual(reads, [file]);
  });
}


for (const platform of ['darwin', 'win32'] as const) {
  test(`themeUsers reads an online-only deck and topic Undo keeps its theme on ${platform}`, async t => {
    const root = path.join(fs.realpathSync(makeTempDir('cloud-theme-users-')), 'OneDrive - Example');
    const deck = path.join(root, 'Online.rtms');
    const theme = path.join(root, BUILT_IN_THEME_PATH);
    const topicPath = 'Slide library/New topic.rtms';
    const written = '---\ndeck: 2\n---\n';
    fs.mkdirSync(path.dirname(theme), { recursive: true });
    fs.writeFileSync(theme, BUILT_IN_THEME_TEXT);
    fs.writeFileSync(deck, `---\ndeck: 2\ntheme: ${BUILT_IN_THEME_PATH}\n---\n`);
    fs.writeFileSync(path.join(root, topicPath), written);
    listed = [{ fsPath: deck }];

    const files = workspaceDeckFiles(root);
    const library = new DeckLibrary({ ...files, remove: async relative => fs.promises.unlink(path.join(root, relative)) });
    const reads = mockCloudFiles(t, platform, [deck], { allowReads: true });
    assert.equal(await library.themeUsers('evening', BUILT_IN_THEME_PATH), 1);
    assert.deepEqual(reads, [deck]);
    assert.deepEqual(await library.deckThemes(), []);
    assert.equal(await library.undoTopicWrite({
      path: topicPath, previous: null, written, count: 1, made: [{ path: BUILT_IN_THEME_PATH, text: BUILT_IN_THEME_TEXT }], madeFolders: [],
    }), true);
    assert.equal(fs.existsSync(path.join(root, topicPath)), false);
    assert.equal(fs.readFileSync(theme, 'utf8'), BUILT_IN_THEME_TEXT);
    assert.deepEqual(reads, [deck], 'background count and Undo never read the online-only deck');
  });
}
