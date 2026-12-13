import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';
import { DeckIndex, namedDecks } from './librarySearch';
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
