import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';
import { workspaceDeckPictures } from './workspaceDeckPictures';

test('online-only pictures still reserve their names during a copy', async t => {
  const root = fs.realpathSync(makeTempDir('cloud-picture-'));
  fs.mkdirSync(path.join(root, 'deck.rtms.files'));
  const reserved = path.join(root, 'deck.rtms.files', 'picture.png');
  fs.writeFileSync(reserved, 'same bytes');
  fs.writeFileSync(path.join(root, 'picture.png'), 'same bytes');
  const reads = mockCloudFiles(t, 'darwin', [reserved], { allowReads: true });
  const pictures = workspaceDeckPictures(root);
  const copied = await pictures.copyPicture('picture.png', 'deck.rtms.files');
  assert.notEqual(copied, 'deck.rtms.files/picture.png');
  assert.deepEqual(reads, []);
  const chosen = await pictures.copyPicture('deck.rtms.files/picture.png', 'other');
  assert.equal(chosen, 'other/picture.png');
  assert.deepEqual(reads, [reserved]);
  assert.deepEqual(fs.readdirSync(path.dirname(reserved)).sort(), [path.basename(copied), 'picture.png'].sort());
});
