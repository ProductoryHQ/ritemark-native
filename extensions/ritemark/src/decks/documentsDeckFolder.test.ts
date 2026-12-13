import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deckPictureFolderName } from './deckFileName';

const patch = path.resolve(__dirname, '../../../../patches/vscode/023-ritemark-deck-folder-nesting.patch');
const source = 'src/vs/workbench/contrib/files/common/ritemarkDeckFolder.ts';
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ritemark-deck-folder-test-'));

try {
  // Load the shell's actual matcher even when the VS Code submodule is unpopulated.
  execFileSync('git', ['apply', '--include=' + source, patch], { cwd: scratch });
  const { deckFolderNameKey, isDeckFolderDestination, matchDeckFolders } = require(path.join(scratch, source));

  const entry = (name: string, isDirectory = false, isSymbolicLink = false) => ({ name, isDirectory, isSymbolicLink });
  const deck = entry('Café.rtms');
  const folder = entry(deckPictureFolderName(deck.name), true);
  const legacy = entry('Earlier.deck.md');
  const legacyFolder = entry(deckPictureFolderName(legacy.name), true);
  const orphan = entry('Orphan.rtms.files', true);
  const ordinary = entry('images', true);
  const plainFile = entry('Earlier.deck.md.files');
  const normalize = (name: string) => deckFolderNameKey(name, false, true);
  const exact = (name: string) => deckFolderNameKey(name, true, false);

  assert.deepEqual(matchDeckFolders([deck, folder, legacy, legacyFolder, orphan, ordinary], exact),
    new Map([[deck, folder], [legacy, legacyFolder]]));
  assert.deepEqual(matchDeckFolders([legacy, plainFile, orphan], exact), new Map());
  assert.deepEqual(matchDeckFolders([deck, entry(folder.name, true, true)], exact), new Map());

  const variant = entry(folder.name.toUpperCase().normalize('NFD'), true);
  assert.deepEqual(matchDeckFolders([deck, variant], normalize), new Map([[deck, variant]]));
  assert.deepEqual(matchDeckFolders([deck, variant], exact), new Map());
  assert.deepEqual(matchDeckFolders([deck, folder, variant], normalize), new Map(), 'ambiguous folder names stay siblings');

  assert.equal(isDeckFolderDestination(deck.name, variant.name + '/images', normalize), true);
  assert.equal(isDeckFolderDestination(deck.name, variant.name + '/images', exact), false);
  assert.equal(isDeckFolderDestination(deck.name, '../other/' + folder.name, normalize), false);
  assert.equal(isDeckFolderDestination(deck.name, folder.name + '-old', normalize), false);
  assert.equal(isDeckFolderDestination('readme.md', 'readme.md.files', normalize), false);

  console.log('documentsDeckFolder: 11 checks passed');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
