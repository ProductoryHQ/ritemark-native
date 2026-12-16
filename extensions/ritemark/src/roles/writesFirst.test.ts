/**
 * Sprint 194 R7, R8: a role writes first (scenarios S13–S15). The folded message, once a day, the switch, the
 * role's chat (postRoleMessage: unread, never a user bubble, and still context), and the face's mark.
 * Run: npx tsx src/roles/writesFirst.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ConversationController } from '../conversations/ConversationController';
import { ConversationStore } from '../conversations/ConversationStore';
import { resolveProjectScope } from '../conversations/projectScope';
import { buildNormalizedContextPack } from '../conversations/contextPack';
import { projectConversation } from '../conversations/protocol';
import { decodeConversationRecordV1, hasUnreadReply, summarizeConversationRecord } from '../conversations/types';
import { offerWritesFirst, writesFirstMessage, type WritesFirstDeps } from './writesFirst';
import { parseRole, serializeRole } from './roleFiles';
import { roleFieldsFrom } from './rolesProtocol';
import { roleStatus, roleTooltip } from '../../webview/src/components/ai-sidebar/team/teamModel';
import { projectionToConversation } from '../../webview/src/components/ai-sidebar/conversationProjection';
import { isAgentId } from '../runtime/registry';

const uuid = (n: number) => `30000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

async function run(): Promise<void> {
  // ── The message: one thing, or several folded into one (S13) ──
  assert.equal(
    writesFirstMessage([{ kind: 'drafted', what: 'Check whether Northwind replied.' }]),
    'I drafted the follow-up for "Check whether Northwind replied". It\'s in Waiting for you to review; nothing was sent.',
  );
  const three = writesFirstMessage([
    { kind: 'drafted', what: 'Northwind' },
    { kind: 'dropped', what: 'Call Acme', why: 'They replied on Thursday.' },
    { kind: 'drafted', what: 'Globex' },
  ]);
  assert.equal(three.split('\n').length, 4);
  assert.match(three, /^3 things since you were last here:\n- /);
  assert.doesNotMatch(three, /still working/i);

  // ── Once a day, the switch, a busy chat (S14, S15) ──
  const posts: string[] = [];
  const memory: Record<string, string> = {};
  let on = true;
  let busy = false;
  let clock = new Date(2026, 11, 18, 9, 5);
  const deps: WritesFirstDeps = {
    lastPosted: (id) => memory[id],
    setLastPosted: async (id, day) => { memory[id] = day; },
    writesFirstOn: () => on,
    post: async (input) => { if (busy) return false; posts.push(`${input.header}|${input.text}`); return true; },
    now: () => clock,
  };
  const writer = { id: 'writer', name: 'Writer', runtimeId: 'claude-code' as const };
  const item = [{ kind: 'drafted' as const, what: 'Northwind' }];
  assert.equal(await offerWritesFirst(writer, [], deps), 'nothing');
  busy = true;
  assert.equal(await offerWritesFirst(writer, item, deps), 'busy');
  busy = false;
  assert.equal(await offerWritesFirst(writer, item, deps), 'posted');
  assert.equal(posts[0].split('|')[0], 'Writer wrote first');
  assert.equal(await offerWritesFirst(writer, item, deps), 'already-today');
  clock = new Date(2026, 11, 19, 9, 5);
  on = false;
  assert.equal(await offerWritesFirst(writer, item, deps), 'off');
  on = true;
  assert.equal(await offerWritesFirst(writer, item, deps), 'posted');
  assert.equal(posts.length, 2);

  // ── role.md keeps the switch; the sheet's fields carry it without wiping it (R8) ──
  const role = parseRole('writer', '---\nname: Writer\nwritesFirst: false\nmine: keep\n---\nWrites.\n');
  assert.equal(role.writesFirst, false);
  assert.match(serializeRole(role), /writesFirst: false\nmine: keep/);
  assert.doesNotMatch(serializeRole({ ...role, writesFirst: true }), /writesFirst/);
  assert.equal(parseRole('writer', '---\nname: Writer\n---\n').writesFirst, undefined);
  assert.equal(roleFieldsFrom({ name: 'Writer', writesFirst: false }, isAgentId)?.writesFirst, false);
  assert.equal('writesFirst' in roleFieldsFrom({ name: 'Writer' }, isAgentId)!, false);

  // ── The role's chat: one finished turn, unread, a header not a user bubble, and still context ──
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-writes-first-'));
  const scope = resolveProjectScope({ folderUris: ['file:///fixtures/project'], platform: 'darwin' });
  let id = 1;
  let t = Date.parse('2026-12-18T07:05:00.000Z');
  const now = () => new Date(t);
  const store = new ConversationStore(temp, { randomId: () => uuid(id++), now });
  let inFront: string | null = null;
  const controller = new ConversationController({ store, currentScope: () => scope, randomId: () => uuid(id++), now, isInFront: (c) => c === inFront });
  try {
    const first = await controller.postRoleMessage({ roleId: 'writer', runtimeId: 'codex', header: 'Writer wrote first', text: 'I drafted the follow-up.', title: 'Writer' });
    assert.ok(first);
    assert.equal(first.roleId, 'writer');
    assert.equal(first.lifecycle.state, 'idle');
    const summary = summarizeConversationRecord(first, now().toISOString());
    assert.equal(hasUnreadReply(summary), true);
    const user = first.events.find((e) => e.kind === 'user-message');
    assert.equal(user?.kind === 'user-message' && user.origin, 'role-first');
    // It survives a save and a load.
    assert.equal(decodeConversationRecordV1(JSON.parse(JSON.stringify(first))).events.length, 2);
    // A second message goes to the same chat; in front, it is read at once.
    t += 60_000;
    inFront = first.conversationId;
    const second = await controller.postRoleMessage({ roleId: 'writer', runtimeId: 'codex', header: 'Writer wrote first', text: 'Again.', title: 'Writer' });
    assert.equal(second?.conversationId, first.conversationId);
    assert.equal(hasUnreadReply(summarizeConversationRecord(second!, now().toISOString())), false);
    // The model sees it (as the role's own message after a header), never as words the person said.
    const pack = buildNormalizedContextPack(second!);
    assert.ok(JSON.stringify(pack).includes('I drafted the follow-up.'));
    // The transcript draws a header, not a user bubble (Claude and Codex both).
    const projected = projectionToConversation(projectConversation(second!));
    assert.equal(projected.codexConversation[0].origin, 'role-first');
    // The face's mark and tooltip.
    const unreadSummary = { ...summary };
    const status = roleStatus('writer', [unreadSummary], {});
    assert.equal(status.unread, true);
    assert.equal(roleTooltip('Writer', status), 'Writer · wrote to you');
    assert.equal(roleStatus('writer', [{ ...unreadSummary, readAt: unreadSummary.lastReplyAt }], {}).unread, undefined);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  console.log('roles/writesFirst: all assertions passed');
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
