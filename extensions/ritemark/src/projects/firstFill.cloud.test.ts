import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';
import { lastOpenTimes, readChatFolders } from './firstFill';

test('first fill keeps reading local records alongside an online-only file', async t => {
  const root = makeTempDir('cloud-first-fill-');
  const global = path.join(root, 'globalStorage', 'ritemark.ritemark');
  const records = path.join(global, 'conversations', 'v1', 'records');
  const onlineWorkspace = path.join(root, 'workspaceStorage', 'online');
  fs.mkdirSync(onlineWorkspace, { recursive: true });
  fs.mkdirSync(records, { recursive: true });
  const online = path.join(records, 'online.json');
  const metadata = path.join(onlineWorkspace, 'workspace.json');
  const record = (id: string) => JSON.stringify({
    scopeId: id, lastActivityAt: '2026-12-13', scope: { kind: 'single-root', folderUris: [`file:///${id}`] },
  });
  fs.writeFileSync(online, record('online'));
  fs.writeFileSync(path.join(records, 'local.json'), record('local'));
  fs.writeFileSync(metadata, '{"folder":"file:///online"}');
  mockCloudFiles(t, 'darwin', [online, metadata]);

  assert.deepEqual(fs.readdirSync(records).sort(), ['local.json', 'online.json']);
  assert.deepEqual(await readChatFolders(global), [{ uri: 'file:///local', lastActivityAt: '2026-12-13' }]);
  assert.equal((await lastOpenTimes(global, uri => uri.slice(7), 'darwin')).size, 0);
});

test('an evicted chat index does not cause a scan that would read conversation records', async t => {
  const root = makeTempDir('cloud-first-fill-index-');
  const base = path.join(root, 'conversations', 'v1');
  fs.mkdirSync(path.join(base, 'records'), { recursive: true });
  const index = path.join(base, 'index.json');
  const local = path.join(base, 'records', 'local.json');
  fs.writeFileSync(index, '{"entries":[]}');
  fs.writeFileSync(local, '{"scopeId":"local","lastActivityAt":"2026-12-13","scope":{"kind":"single-root","folderUris":["file:///local"]}}');
  mockCloudFiles(t, 'darwin', [index]);
  assert.deepEqual(await readChatFolders(root), []);
});
