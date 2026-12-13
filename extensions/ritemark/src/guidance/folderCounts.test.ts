import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';
import { countsLine, listFileNames } from './folderCounts';

for (const platform of ['darwin', 'win32'] as const) {
  test(`folder counts include online-only names on ${platform}`, async t => {
    const root = path.join(makeTempDir('cloud-count-'), 'OneDrive');
    fs.mkdirSync(root);
    const file = path.join(root, 'Online.pdf');
    fs.writeFileSync(file, 'data');
    mockCloudFiles(t, platform, [file]);
    const { names, more } = await listFileNames(root);
    assert.deepEqual(names, ['Online.pdf']);
    assert.equal(countsLine(names, more), '1 file: 1 PDF.');
  });
}
