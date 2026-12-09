/** Sprint 186 (R3): a chat's optional roleId survives the store; older and odd records load unchanged. */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConversationStore } from './ConversationStore';
import { resolveProjectScope } from './projectScope';

const scope = resolveProjectScope({ folderUris: ['file:///fixtures/project'], platform: 'darwin' });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function run(): Promise<void> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ritemark-role-chats-'));
  let next = 1;
  const deps = { now: () => new Date('2026-12-09T12:00:00.000Z'), randomId: () => uuid(next++) };
  try {
    const dir = path.join(temp, 'main');
    const store = new ConversationStore(dir, deps);
    const withRole = await store.create({ scopeId: scope.scopeId, scope: scope.descriptor, title: 'Writer', roleId: 'writer' });
    const plain = await store.create({ scopeId: scope.scopeId, scope: scope.descriptor, title: 'Plain' });
    assert.equal(withRole.roleId, 'writer');
    assert.equal('roleId' in plain, false);

    // A fresh store reads both back, record and index.
    const again = new ConversationStore(dir, deps);
    assert.equal((await again.get(withRole.conversationId))?.roleId, 'writer');
    assert.equal('roleId' in ((await again.get(plain.conversationId)) ?? {}), false);
    const byId = new Map((await again.list(scope.scopeId)).map((s) => [s.conversationId, s]));
    assert.equal(byId.get(withRole.conversationId)?.roleId, 'writer');
    assert.equal(byId.get(plain.conversationId)?.roleId, undefined);

    // A roleId that isn't a folder name is dropped; the chat still loads.
    const files = (fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => path.join(dir, f));
    const recordFile = files.find((f) => f.endsWith('.json') && fs.statSync(f).isFile()
      && (() => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).conversationId === plain.conversationId; } catch { return false; } })());
    assert.ok(recordFile, 'found the plain chat record');
    const raw = JSON.parse(fs.readFileSync(recordFile!, 'utf8'));
    raw.roleId = '../evil';
    fs.writeFileSync(recordFile!, JSON.stringify(raw));
    const third = new ConversationStore(dir, deps);
    const odd = await third.get(plain.conversationId);
    assert.ok(odd, 'still loads');
    assert.equal(odd?.roleId, undefined);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  console.log('conversation roleId: ok');
}

void run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
