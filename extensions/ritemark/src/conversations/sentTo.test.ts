/**
 * Sprint 186 R8 (review of #1260, H): @Writer's "From:" on the message and "Sent to Writer" on the source chat,
 * through the controller and the store, plus the host's call that writes the note.
 * Run with: npx tsx src/conversations/sentTo.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConversationController } from './ConversationController';
import { ConversationStore } from './ConversationStore';
import { resolveProjectScope } from './projectScope';
import { SENT_TO_LIMIT } from './types';

function uuid(value: number): string {
  return `30000000-0000-4000-8000-${value.toString().padStart(12, '0')}`;
}

async function run(): Promise<void> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ritemark-sent-to-'));
  const scope = resolveProjectScope({ folderUris: ['file:///fixtures/project'], platform: 'darwin' });
  let nextId = 1;
  let clock = Date.parse('2026-12-09T09:00:00.000Z');
  const now = () => new Date(clock);
  const store = new ConversationStore(temp, { randomId: () => uuid(nextId++), now });
  const controller = new ConversationController({ store, currentScope: () => scope, randomId: () => uuid(nextId++), now });
  try {
    const source = await controller.acceptRuntimeTurn({ agentId: 'opencode', text: 'Plan the launch' });
    clock += 1000;
    // The role's chat: its first message says where it came from (the title is capped, a bad ref dropped).
    const writer = await controller.acceptRuntimeTurn({
      agentId: 'opencode', text: 'Make this into a memo', roleId: 'writer',
      from: { conversationId: source.conversationId, title: `Plan ${'x'.repeat(300)}` },
    });
    const first = writer.events.find((e) => e.kind === 'user-message') as { from?: { conversationId: string; title: string } };
    assert.equal(first.from?.conversationId, source.conversationId);
    assert.equal(first.from?.title.length, 200);
    const bad = await controller.acceptRuntimeTurn({ agentId: 'opencode', text: 'x', from: { conversationId: '../etc', title: 'T' } });
    assert.equal((bad.events.find((e) => e.kind === 'user-message') as { from?: unknown }).from, undefined);

    // The source chat notes it; not activity, so it keeps its place.
    const before = await store.get(source.conversationId);
    await controller.addSentTo(source.conversationId, { roleId: 'writer', conversationId: writer.conversationId });
    const after = await store.get(source.conversationId);
    assert.deepEqual(after?.sentTo?.map((e) => [e.roleId, e.conversationId]), [['writer', writer.conversationId]]);
    assert.equal(after?.lastActivityAt, before?.lastActivityAt, 'a note is not activity');
    assert.equal(after?.revision, (before?.revision ?? 0) + 1);
    // Bad ids are refused; the store keeps only the last SENT_TO_LIMIT.
    await controller.addSentTo(source.conversationId, { roleId: '../x', conversationId: writer.conversationId });
    await controller.addSentTo('not-an-id', { roleId: 'writer', conversationId: writer.conversationId });
    assert.equal((await store.get(source.conversationId))?.sentTo?.length, 1);
    for (let i = 0; i < SENT_TO_LIMIT + 5; i++) {
      clock += 1000;
      await store.addSentTo(source.conversationId, { at: now().toISOString(), roleId: 'writer', conversationId: writer.conversationId });
    }
    assert.equal((await store.get(source.conversationId))?.sentTo?.length, SENT_TO_LIMIT);
    assert.equal(await store.addSentTo(uuid(9999), { at: now().toISOString(), roleId: 'writer', conversationId: writer.conversationId }), null, 'no such chat');

    // The host writes the note once the role's chat is accepted, from the message's `from` (source order).
    const host = fs.readFileSync(path.join(__dirname, '..', 'views', 'UnifiedViewProvider.ts'), 'utf8');
    const at = host.indexOf('if (acceptedConversation?.roleId && message.from');
    assert.ok(at > 0 && host.indexOf('this._conversationController.addSentTo(', at) > at, 'the host notes "Sent to" in the source chat');
    assert.ok(at > host.indexOf('const acceptedConversation'), 'after the role chat has its id');
    console.log('sentTo.test.ts: all tests passed');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
