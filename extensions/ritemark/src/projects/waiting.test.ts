/**
 * Sprint 134 (R3, R6, S8–S12, S62): what waits, in a project read from disk.
 * Run: npx tsx src/projects/waiting.test.ts
 */

import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { resolveProjectScope } from '../conversations/projectScope';
import { conversationStoreDir } from '../conversations/ConversationStore';
import { summarizeConversationRecord, type ConversationRecordV1 } from '../conversations/types';
import { commentTaskStoreDir } from '../commentTasks/CommentTaskStore';
import { summarizeCommentTask, type CommentTaskRecordV1 } from '../commentTasks/types';
import { saveRole } from '../roles/roleFiles';
import { STARTERS } from '../roles/starters';
import { waitingItems } from './homeState';
import { serializeCard, type Card } from '../taskBoard/cardFile';
import { cardTaskStoreDir, type CardHandoffRecordV1 } from '../taskBoard/CardTaskStore';
import { chatsWaiting, hasUnreadReply, WaitingReader, type ChatIndexEntry } from './waiting';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-waiting-'));
const globalStoragePath = path.join(root, 'globalStorage');
const folderPath = path.join(root, 'Sales proposal Q4');
const folderUri = pathToFileURL(folderPath).toString();
const scopeId = resolveProjectScope({ folderUris: [folderUri] }).scopeId;

function card(id: string, fields: Partial<Card>): void {
  const base: Card = { id, title: `Card ${id}`, stage: 'todo', rank: 'i', files: [], history: [], description: '', ...fields };
  const dir = path.join(folderPath, '.ritemark', 'tasks');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}-card.md`), serializeCard(base));
}

function handoff(cardId: string, state: CardHandoffRecordV1['state'], conversationId: string | null, extra: Partial<CardHandoffRecordV1> = {}): void {
  const dir = cardTaskStoreDir(globalStoragePath, folderPath);
  fs.mkdirSync(dir, { recursive: true });
  const record: CardHandoffRecordV1 = {
    schemaVersion: 1, cardId, taskId: `t-${cardId}`, runtimeId: 'claude-code', conversationId, conversationTitle: null,
    turnId: null, state, since: '2026-10-19T08:00:00.000Z', createdAt: '2026-10-19T07:00:00.000Z', updatedAt: '2026-10-19T08:00:00.000Z', ...extra,
  };
  fs.writeFileSync(path.join(dir, `${cardId}.json`), JSON.stringify(record));
}

function chat(conversationId: string, fields: Partial<ChatIndexEntry> = {}): ChatIndexEntry {
  return { conversationId, scopeId, title: `Chat ${conversationId}`, lastActivityAt: '2026-10-19T09:00:00.000Z', lifecycle: { state: 'idle' }, ...fields };
}

function writeIndex(entries: unknown[] | string): void {
  const dir = path.join(globalStoragePath, 'conversations', 'v1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), typeof entries === 'string' ? entries : JSON.stringify({ schemaVersion: 1, entries }));
}

function writeJson(dir: string, name: string, value: unknown): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
}

const alive = new Set([111, 333]);
const isAlive = (pid: number): boolean => alive.has(pid);
let boardOn = true;

async function main(): Promise<void> {
  // ── The unread rule ──
  assert.equal(hasUnreadReply({}), false, 'no marker: read (chats from before this build)');
  assert.equal(hasUnreadReply({ lastReplyAt: '2026-10-19T09:00:00.000Z' }), false);
  assert.equal(hasUnreadReply({ readAt: '2026-10-19T08:00:00.000Z', lastReplyAt: '2026-10-19T09:00:00.000Z' }), true);
  assert.equal(hasUnreadReply({ readAt: '2026-10-19T09:00:00.000Z', lastReplyAt: '2026-10-19T09:00:00.000Z' }), false);

  // ── A board with every kind of call ──
  card('aaaaa1', { stage: 'doing', result: { by: 'claude', at: '2026-10-19T07:30:00.000Z', summary: 'Done', files: [], check: [] } });
  card('aaaaa2', { ask: { by: 'claude', at: '2026-10-19T07:10:00.000Z', question: 'Which?', options: [] } });
  card('aaaaa3', { stage: 'done', archived: '2026-10-19T06:00:00.000Z', ask: { by: 'claude', at: '2026-10-19T07:00:00.000Z', question: 'Old', options: [] } });
  card('aaaaa4', { stage: 'doing', title: 'Card left running' });
  card('aaaaa5', { stage: 'done' });
  card('aaaaa6', { stage: 'doing' });
  handoff('aaaaa4', 'running', 'card-chat');
  handoff('aaaaa6', 'failed', 'card-chat-2', { failure: 'It stopped.' });

  writeIndex([
    chat('c-approval', { lifecycle: { state: 'needs-user', attentionKind: 'approval' }, lastActivityAt: '2026-10-19T09:01:00.000Z' }),
    chat('c-stale', { lifecycle: { state: 'needs-user', attentionKind: 'question' } }),
    chat('c-unread', { readAt: '2026-10-19T08:00:00.000Z', lastReplyAt: '2026-10-19T08:30:00.000Z' }),
    chat('c-read', { readAt: '2026-10-19T09:00:00.000Z', lastReplyAt: '2026-10-19T08:30:00.000Z' }),
    chat('c-old', { lastReplyAt: '2026-10-19T08:30:00.000Z' }),
    chat('card-chat', { readAt: '2026-10-19T08:00:00.000Z', lastReplyAt: '2026-10-19T08:30:00.000Z' }),
    chat('c-elsewhere', { scopeId: 'ps1-another', lifecycle: { state: 'needs-user', attentionKind: 'question' } }),
    { conversationId: 'broken' },
  ]);
  const owners = path.join(globalStoragePath, 'conversations', 'owners');
  writeJson(owners, '111.json', ['c-approval', 'c-elsewhere']);
  writeJson(owners, '222.json', ['c-stale']);

  const reader = new WaitingReader({ globalStoragePath, boardEnabled: () => boardOn, isAlive });

  // S8–S11, S62: in no live window, the card left running is a failed call.
  {
    const waiting = await reader.read(folderUri, folderPath);
    assert.deepEqual(waiting.items.map((item) => `${item.source}:${item.kind}:${'cardId' in item ? item.cardId : item.conversationId}`), [
      'card:decision:aaaaa2',
      'card:review:aaaaa1',
      'card:failed:aaaaa4',
      'card:failed:aaaaa6',
      'chat:approval:c-approval', // questions and approvals before unread replies (the Experience lead, 19 October)
      'chat:reply:c-unread',
    ]);
    assert.equal(waiting.tasks, 4);
    assert.equal(waiting.chats, 2, 'a stale question, a read chat, an old chat and a card’s chat are not counted');
    assert.equal(waiting.total, 6);
    assert.equal(waiting.items[2].title, 'Card left running');
  }

  // A live window holds the project: the running card is the agent's move.
  {
    writeJson(path.join(globalStoragePath, 'projects', 'v1', 'windows'), '333.json', { folderUri: folderUri.replace(/\/$/, '') + '/' });
    writeJson(path.join(globalStoragePath, 'projects', 'v1', 'windows'), '444.json', { folderUri: 'file:///elsewhere' });
    const waiting = await reader.read(folderUri, folderPath);
    assert.equal(waiting.tasks, 3);
    assert.ok(!waiting.items.some((item) => item.source === 'card' && item.cardId === 'aaaaa4'));
  }

  // R13, S22: the board flag off counts no tasks; chats still count.
  {
    boardOn = false;
    const waiting = await reader.read(folderUri, folderPath);
    assert.deepEqual([waiting.tasks, waiting.chats, waiting.total], [0, 2, 2]);
    boardOn = true;
  }

  // The open project's live board wins over the files.
  {
    const waiting = await reader.read(folderUri, folderPath, {
      calls: [{ cardId: 'live01', kind: 'needs-you', since: '2026-10-19T06:00:00.000Z' }],
      titleOf: () => 'From the controller',
      conversationIds: new Set(['c-unread', 'card-chat', 'card-chat-2']),
    });
    assert.deepEqual([waiting.tasks, waiting.chats], [1, 1]);
    assert.equal(waiting.items[0].title, 'From the controller');
  }

  // No board at all: zero, never unknown.
  {
    const empty = path.join(root, 'Empty');
    fs.mkdirSync(empty);
    const waiting = await reader.read(pathToFileURL(empty).toString(), empty);
    assert.deepEqual([waiting.tasks, waiting.chats, waiting.total], [0, 0, 0]);
  }

  // A task folder that can't be read: no count, rather than a wrong one.
  if (process.getuid?.() !== 0) {
    const tasks = path.join(folderPath, '.ritemark', 'tasks');
    fs.chmodSync(tasks, 0o000);
    try {
      const waiting = await reader.read(folderUri, folderPath);
      assert.equal(waiting.tasks, undefined);
      assert.equal(waiting.total, undefined);
      assert.equal(waiting.chats, 2, 'its chats are still known');
    } finally {
      fs.chmodSync(tasks, 0o755);
    }
  }

  // An index that can't be read: no count anywhere; none at all: no chats.
  {
    writeIndex('{ not json');
    const broken = await reader.read(folderUri, folderPath);
    assert.equal(broken.chats, undefined);
    assert.equal(broken.total, undefined);
    fs.rmSync(path.join(globalStoragePath, 'conversations', 'v1', 'index.json'));
    const none = await reader.read(folderUri, folderPath);
    assert.equal(none.chats, 0);
  }

  // Other projects are read once per show, then kept for 30 s.
  {
    let now = 1_000;
    const cached = new WaitingReader({ globalStoragePath, boardEnabled: () => true, isAlive, now: () => now });
    const first = await cached.readMany([{ folderUri, folderPath }]);
    card('aaaaa7', { ask: { by: 'claude', at: '2026-10-19T09:30:00.000Z', question: 'New?', options: [] } });
    now += 10_000;
    assert.equal((await cached.readMany([{ folderUri, folderPath }])).get(folderUri)?.tasks, first.get(folderUri)?.tasks);
    now += 25_000;
    assert.equal((await cached.readMany([{ folderUri, folderPath }])).get(folderUri)?.tasks, (first.get(folderUri)?.tasks ?? 0) + 1);
  }

  // Nothing read was written to: no record moved aside, no owner file removed.
  {
    fs.writeFileSync(path.join(cardTaskStoreDir(globalStoragePath, folderPath), 'zzzzzz.json'), '{ not json');
    await reader.read(folderUri, folderPath);
    assert.ok(fs.existsSync(path.join(cardTaskStoreDir(globalStoragePath, folderPath), 'zzzzzz.json')));
    assert.ok(fs.existsSync(path.join(owners, '222.json')), 'a dead window’s claims are skipped, not removed');
  }

  // The chats rule on its own: the scope and a card's chat.
  {
    const items = chatsWaiting([chat('x', { scopeId: 'ps1-other', readAt: 'a', lastReplyAt: 'b' })], scopeId, new Set(), new Set());
    assert.deepEqual(items, []);
  }

  // The order (the Experience lead, 19 October): questions and approvals first, longest waiting first; then unread
  // replies, newest first. Each chat carries its colour on the rail.
  {
    const items = chatsWaiting([
      chat('old-reply', { readAt: '2026-10-19T08:00:00.000Z', lastReplyAt: '2026-10-19T08:10:00.000Z', identityColorSlot: 2 }),
      chat('new-reply', { readAt: '2026-10-19T08:00:00.000Z', lastReplyAt: '2026-10-19T08:50:00.000Z', identityColorSlot: 5 }),
      chat('question', { lifecycle: { state: 'needs-user', attentionKind: 'question' }, lastActivityAt: '2026-10-19T08:30:00.000Z' }),
    ], scopeId, new Set(['question']), new Set());
    assert.deepEqual(items.map((item) => [item.conversationId, item.kind, item.colorSlot]), [
      ['question', 'question', null],
      ['new-reply', 'reply', 5],
      ['old-reply', 'reply', 2],
    ]);
  }

  // A chat titled by its first message is quoted on Home (the Experience lead, 19 October); a named one is not.
  {
    const items = chatsWaiting([
      chat('first-message', { readAt: '2026-10-19T08:00:00.000Z', lastReplyAt: '2026-10-19T08:50:00.000Z', titleIsFirstMessage: true }),
      chat('named', { readAt: '2026-10-19T08:00:00.000Z', lastReplyAt: '2026-10-19T08:40:00.000Z' }),
    ], scopeId, new Set(), new Set());
    assert.deepEqual(items.map((item) => [item.conversationId, item.quoted === true]), [['first-message', true], ['named', false]]);
  }

  // Sprint 194: a role's unread message it wrote unasked carries the role's name, for "<Role> wrote to you";
  // a reply the person asked for, or a role that can't be read, carries none.
  {
    const names: Record<string, string> = { writer: 'Writer' };
    const items = chatsWaiting([
      chat('unasked', { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T09:00:00.000Z', roleId: 'writer', lastReplyUnasked: true }),
      chat('asked', { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T08:50:00.000Z', roleId: 'writer' }),
      chat('yes', { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T08:55:00.000Z', roleId: 'writer', lastReplyUnasked: true, roleWaitsForYes: true }),
      chat('gone', { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T08:40:00.000Z', roleId: 'checker', lastReplyUnasked: true }),
    ], scopeId, new Set(), new Set(), (id) => names[id]);
    assert.deepEqual(items.map((item) => [item.conversationId, item.role ?? null, item.roleWaitsForYes ?? false]), [['unasked', 'Writer', false], ['yes', 'Writer', true], ['asked', null, false], ['gone', null, false]]);
  }

  // Replies of the same minute: a role's message waiting for a yes first (the Experience lead, 18 December 2026);
  // across minutes, newest first as before.
  {
    const items = chatsWaiting([
      chat('researcher', { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T09:00:40.000Z', roleId: 'researcher', lastReplyUnasked: true }),
      chat('writer', { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T09:00:10.000Z', roleId: 'writer', lastReplyUnasked: true, roleWaitsForYes: true }),
      chat('older', { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T08:59:00.000Z', roleId: 'checker', lastReplyUnasked: true, roleWaitsForYes: true }),
    ], scopeId, new Set(), new Set(), (id) => id);
    assert.deepEqual(items.map((item) => item.conversationId), ['writer', 'researcher', 'older']);
  }

  // #1311: use the assignment and document of the actual unread turn, including existing on-disk records.
  {
    saveRole(folderPath, { ...STARTERS.checker, extra: {} });
    const scope = resolveProjectScope({ folderUris: [folderUri] });
    const tasks: CommentTaskRecordV1[] = [];
    const conversations: ConversationRecordV1[] = [];
    const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const start = '2026-10-19T08:00:00.000Z';
    const reply = (n: number, file: string, roleId?: string, followup = false) => {
      const conversationId = uuid(n);
      const turnId = `turn-${n}`;
      const at = `2026-10-19T09:0${n}:00.000Z`;
      const title = 'Is this line backed by the';
      const base = { turnId, runtimeId: 'claude-code' as const };
      const conversation: ConversationRecordV1 = {
        schemaVersion: 1, conversationId, scopeId, scope: scope.descriptor, title, createdAt: start, lastActivityAt: at,
        identityColorSlot: 0, revision: 1, bindingGeneration: 0, lifecycle: { state: 'idle' }, runtimeSummary: ['claude-code'],
        composerPreferences: { thinkingEffortByRuntime: {} }, readAt: start, ...(roleId ? { roleId } : {}),
        events: [
          { ...base, kind: 'user-message', eventId: 'ask', sequence: 0, occurredAt: start, text: title, mode: null, attachments: [] },
          { ...base, kind: 'assistant-message', eventId: 'answer', sequence: 1, occurredAt: at, content: 'Yes', terminalStatus: 'completed' },
        ],
      };
      if (followup) {
        conversation.lastActivityAt = '2026-10-19T10:00:00.000Z';
        conversation.events.push({ ...base, turnId: 'other-turn', kind: 'assistant-message', eventId: 'other-answer', sequence: 2,
          occurredAt: conversation.lastActivityAt, content: 'Another reply', terminalStatus: 'completed' });
      }
      const sha256 = '0'.repeat(64);
      const task: CommentTaskRecordV1 = {
        schemaVersion: 1, taskId: uuid(100 + n), bindingGeneration: 1, requestId: `request-${n}`, createdAt: start, updatedAt: at,
        source: { documentUri: pathToFileURL(path.join(folderPath, file)).toString(), scopeId, scope: scope.descriptor,
          displayPath: file, documentVersion: 1, contentSha256: sha256 },
        comments: [{ commentId: `c-note${n}-x`, kind: 'mark', note: title, instruction: title }],
        assignment: { alias: 'claude', runtimeId: 'claude-code', surface: 'rail', ...(roleId ? { roleId } : {}) },
        runtime: { modelId: null, approvalMode: 'auto', planFirst: false, thinkingEffort: 'auto' },
        destination: { conversationId, bindingGeneration: 0, titleSnapshot: title, created: true },
        turn: { conversationTurnId: turnId }, prompt: { text: title, sha256 },
        lifecycle: { state: 'completed', since: at, terminalEventId: 'answer', summary: 'Yes' }, history: [],
      };
      conversations.push(conversation);
      tasks.push(task);
    };
    reply(1, 'Proposals/Handover proposal.md', 'checker');
    reply(2, 'Proposals/Handover proposal.md', 'checker');
    reply(3, 'Other/Handover proposal.md'); // same basename, different document
    reply(4, 'Interview notes.md', 'checker', true); // later ordinary reply in the same chat
    reply(5, 'Review.MD', 'deleted-role');
    const conversationsDir = conversationStoreDir(globalStoragePath);
    const tasksDir = commentTaskStoreDir(globalStoragePath);
    for (const record of conversations) writeJson(path.join(conversationsDir, 'records'), `${record.conversationId}.json`, record);
    for (const task of tasks) writeJson(path.join(tasksDir, 'records'), `${task.taskId}.json`, task);
    writeIndex(conversations.map((record) => summarizeConversationRecord(record, record.lastActivityAt)));
    writeJson(tasksDir, 'index.json', { schemaVersion: 1, entries: tasks.map(summarizeCommentTask) });
    const result = await reader.read(folderUri, folderPath, { calls: [], titleOf: () => '', conversationIds: new Set() });
    assert.equal(result.total, 4, 'one row and count per document with unread replies, plus the ordinary chat');
    // Sprint 198: a role's comment reply carries the role's face; no role (or a deleted one) carries none.
    assert.deepEqual(waitingItems(result).map(({ id, title, role, ai, commentReply, quoted, face }) => [id, title, role, ai, commentReply, quoted, face]), [
      [`chat:${uuid(4)}`, 'Is this line backed by the', undefined, 'Claude', undefined, true, undefined],
      [`chat:${uuid(5)}`, 'Review', undefined, 'Claude', true, undefined, undefined],
      [`chat:${uuid(3)}`, 'Handover proposal', undefined, 'Claude', true, undefined, undefined],
      [`chat:${uuid(2)}`, 'Handover proposal', 'Checker', 'Claude', true, undefined, STARTERS.checker.face],
    ]);
  }

  fs.rmSync(root, { recursive: true, force: true });
  console.log('projects/waiting: all assertions passed');
}

main().catch((error) => {
  fs.rmSync(root, { recursive: true, force: true });
  console.error(error);
  process.exit(1);
});
