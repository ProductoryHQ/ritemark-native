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
import { clearQuietForFront, escapeMarkdown, offerWritesFirst, writesFirstRuntime, addQuietDrafts, pendingItems, quietDrafts, clearQuietDrafts, setWritesFirstMemory, settleWritesFirst, writesFirstMessage, writesFirstLine, type WritesFirstDeps } from './writesFirst';
import { ROLE_NAME_LIMIT, parseRole, serializeRole } from './roleFiles';
import { roleFieldsFrom } from './rolesProtocol';
import { roleStatus, roleTooltip } from '../../webview/src/components/ai-sidebar/team/teamModel';
import { projectionToConversation } from '../../webview/src/components/ai-sidebar/conversationProjection';
import { isAgentId } from '../runtime/registry';

const uuid = (n: number) => `30000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

async function run(): Promise<void> {
  // ── The message: one thing, or several folded into one (S13) ──
  assert.equal(
    writesFirstMessage([{ kind: 'drafted', what: 'Check whether Northwind replied.' }]),
    'I drafted the follow-up to "Check whether Northwind replied". Nothing was sent; it\'s in Waiting for you.',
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
  assert.equal(posts[0].split('|')[0], 'Writer wrote to you');
  assert.match(writesFirstMessage([{ kind: 'dropped', what: 'Call Acme', why: 'They replied.' }]), /^I didn't do "Call Acme": They replied\. Tell me if I should\.$/);
  assert.equal(await offerWritesFirst(writer, item, deps), 'already-today');
  clock = new Date(2026, 11, 19, 9, 5);
  on = false;
  assert.equal(await offerWritesFirst(writer, item, deps), 'off');
  on = true;
  assert.equal(await offerWritesFirst(writer, item, deps), 'posted');
  assert.equal(posts.length, 2);

  // ── What can't be posted waits; with the switch off the face shows the drafts (review of #1342, S15) ──
  {
    const store: Record<string, unknown> = {};
    setWritesFirstMemory({ get: <T,>(k: string) => store[k] as T | undefined, update: async (k, v) => { store[k] = v; } });
    const day: Record<string, string> = {};
    let switchOn = true;
    let chatBusy = true;
    const sent: string[] = [];
    const d2: WritesFirstDeps = {
      lastPosted: (r) => day[r], setLastPosted: async (r, v) => { day[r] = v; }, writesFirstOn: () => switchOn,
      post: async (input) => { if (chatBusy) return false; sent.push(input.text); return true; },
      now: () => new Date(2026, 11, 20, 9, 0),
    };
    const checker = { id: 'checker', name: 'Checker', runtimeId: 'claude-code' as const };
    assert.equal(await settleWritesFirst(checker, [{ kind: 'drafted', what: 'A' }], d2), 'busy');
    assert.equal(pendingItems('checker').length, 1);
    chatBusy = false;
    assert.equal(await settleWritesFirst(checker, [{ kind: 'drafted', what: 'B' }], d2), 'posted');
    assert.match(sent[0], /^2 things since you were last here:/);
    assert.equal(pendingItems('checker').length, 0);
    // A second thing the same day waits for tomorrow instead of being lost.
    assert.equal(await settleWritesFirst(checker, [{ kind: 'dropped', what: 'C', why: 'gone' }], d2), 'already-today');
    assert.equal(pendingItems('checker').length, 1);
    // Off: nothing is posted, and the drafts show on the face until the chat is opened.
    switchOn = false;
    day.checker = '';
    assert.equal(await settleWritesFirst(checker, [{ kind: 'drafted', what: 'D' }, { kind: 'drafted', what: 'E' }], d2), 'off');
    assert.equal(sent.length, 1);
    assert.equal(quietDrafts('checker'), 2);
    const quiet = roleStatus('checker', [], {}, quietDrafts('checker'));
    assert.equal(quiet.unreadWaitsForYes, true);
    assert.equal(roleTooltip('Checker', quiet), 'Checker · waits for your yes');
    assert.equal(await clearQuietDrafts('checker'), true);
    assert.equal(quietDrafts('checker'), 0);
    setWritesFirstMemory(null);
  }

  // ── Review of #1342, round 2 ──
  {
    // A role with no Runs on still posts what waited: the AI is kept with the item.
    assert.equal(writesFirstRuntime(null, undefined, [{ kind: 'drafted', what: 'A', runtimeId: 'codex' }]), 'codex');
    assert.equal(writesFirstRuntime('claude-code', 'codex', []), 'claude-code');
    assert.equal(writesFirstRuntime(null, 'gemini', []), 'gemini');
    assert.equal(writesFirstRuntime(null, undefined, [{ kind: 'drafted', what: 'A' }]), undefined);
    // The step's words and the reason can't make a link or a picture.
    const line = writesFirstMessage([{ kind: 'dropped', what: '![x](https://evil.example/p.png)', why: '[click](https://evil.example)' }]);
    assert.doesNotMatch(line, /(^|[^\\])!\[|(^|[^\\])\]\(/);
    assert.equal(escapeMarkdown('a*b_c'), 'a\\*b\\_c');
    // The quiet mark clears by role id while that role is in front, even with no saved chat.
    const store: Record<string, unknown> = {};
    setWritesFirstMemory({ get: <T,>(k: string) => store[k] as T | undefined, update: async (k, v) => { store[k] = v; } });
    await addQuietDrafts('writer', 2);
    assert.equal(await clearQuietForFront(undefined, true), false);
    assert.equal(await clearQuietForFront('writer', false), false);
    assert.equal(quietDrafts('writer'), 2);
    assert.equal(await clearQuietForFront('writer', true), true);
    assert.equal(quietDrafts('writer'), 0);
    setWritesFirstMemory(null);
  }

  // ── Spec R7, third trigger: a woken step that needs the person ──
  assert.equal(
    writesFirstMessage([{ kind: 'asked', what: 'Send the Northwind draft', question: 'Which address should it go to?' }]),
    'I need your answer before I go on with "Send the Northwind draft": Which address should it go to? Answer it in Waiting for you.',
  );
  assert.equal(
    writesFirstLine({ kind: 'asked', what: 'Send it', question: 'Please confirm the address.' }),
    'I need your answer before I go on with "Send it": Please confirm the address. Answer it in Waiting for you.',
  );
  {
    const asks: boolean[] = [];
    await offerWritesFirst({ id: 'r', name: 'R', runtimeId: 'codex' }, [{ kind: 'asked', what: 'A', question: 'B' }], {
      lastPosted: () => undefined, setLastPosted: async () => undefined, writesFirstOn: () => true,
      post: async (input) => { asks.push(input.waitsForYes); return true; },
    });
    assert.deepEqual(asks, [true]);
  }

  // ── A role name is capped; it never reaches a model as the person's words ──
  assert.equal(parseRole('x', `---\nname: ${'N'.repeat(500)}\n---\n`).name.length, ROLE_NAME_LIMIT);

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
    const first = await controller.postRoleMessage({ roleId: 'writer', runtimeId: 'codex', header: 'Writer wrote to you', text: 'I drafted the follow-up.', title: 'Writer', waitsForYes: true });
    assert.ok(first);
    assert.equal(first.roleId, 'writer');
    assert.equal(first.lifecycle.state, 'idle');
    const summary = summarizeConversationRecord(first, now().toISOString());
    assert.equal(hasUnreadReply(summary), true);
    // Home reads it as "Writer wrote to you", not as a reply (the Experience lead, 16 December 2026).
    assert.equal(summary.lastReplyUnasked, true);
    const user = first.events.find((e) => e.kind === 'user-message');
    assert.equal(user?.kind === 'user-message' && user.origin, 'role-first');
    // It survives a save and a load.
    assert.equal(decodeConversationRecordV1(JSON.parse(JSON.stringify(first))).events.length, 2);
    // A second message goes to the same chat; in front, it is read at once.
    t += 60_000;
    inFront = first.conversationId;
    const second = await controller.postRoleMessage({ roleId: 'writer', runtimeId: 'codex', header: 'Writer wrote to you', text: 'Again.', title: 'Writer' });
    assert.equal(second?.conversationId, first.conversationId);
    assert.equal(hasUnreadReply(summarizeConversationRecord(second!, now().toISOString())), false);
    // The model sees it (as the role's own message after a header), never as words the person said.
    const pack = JSON.stringify(buildNormalizedContextPack(second!));
    assert.ok(pack.includes('I drafted the follow-up.'));
    // The header names the role and is host-written: it is never sent as a user request (review of #1342).
    assert.equal(pack.includes('Writer wrote to you'), false);
    assert.equal(pack.includes('[User request'), false);
    assert.ok(pack.includes('[No user request: the role wrote first, unasked'));
    // The transcript draws a header, not a user bubble (Claude and Codex both).
    const projected = projectionToConversation(projectConversation(second!));
    assert.equal(projected.codexConversation[0].origin, 'role-first');
    const phone = await controller.postRoleMessage({ roleId: 'writer', runtimeId: 'codex', header: 'From the train', text: 'Here is the draft.', title: 'Writer', userMessage: true, fromPhone: true });
    assert.ok(phone);
    const phoneRecord = decodeConversationRecordV1(JSON.parse(JSON.stringify(phone)));
    const phoneTurn = projectionToConversation(projectConversation(phoneRecord)).codexConversation.at(-1)!;
    assert.equal(phoneTurn.fromPhone, true);
    assert.equal(phoneTurn.origin, undefined);
    assert.equal(phoneTurn.userPrompt, 'From the train');
    assert.equal(phoneTurn.streamingText, 'Here is the draft.');
    assert.equal(projected.codexConversation[0].fromPhone, undefined);
    // The face's mark and tooltip.
    const unreadSummary = { ...summary };
    assert.equal(summary.roleWaitsForYes, true);
    const status = roleStatus('writer', [unreadSummary], {});
    assert.equal(status.unread, true);
    assert.equal(status.unreadWaitsForYes, true);
    assert.equal(roleTooltip('Writer', status), 'Writer · waits for your yes');
    const readOnly = roleStatus('writer', [{ ...unreadSummary, roleWaitsForYes: undefined }], {});
    assert.equal(readOnly.unreadWaitsForYes, undefined);
    assert.equal(roleTooltip('Writer', readOnly), 'Writer · wrote to you');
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
