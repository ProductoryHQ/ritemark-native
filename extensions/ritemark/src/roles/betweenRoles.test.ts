/**
 * Sprint 193 (Track C): Project home's Between roles, read from a temp folder's inbox files: names and faces, the
 * card's title or none, the message count, a stopped thread, a thread at the limit, a message that waits, and
 * Stop and Restart (the limit's restart too).
 *
 * Run: node --import tsx src/roles/betweenRoles.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { makeTempDir } from '../testing/tempDir';
import { betweenRolesView, messageTime, restartBetweenRoles, stopBetweenRoles } from './betweenRoles';
import { checkSend, readThread } from './roleThreads';

const project = makeTempDir('rm-between-roles-');
const role = (id: string, name: string, face: string) => {
  fs.mkdirSync(path.join(project, '.agents', 'roles', id, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(project, '.agents', 'roles', id, 'role.md'), `---\nname: ${name}\nface: ${face}\n---\nDo the work.\n`);
};
role('writer', 'Writer', 'f03');
role('checker', 'Checker', 'f07');
role('editor', 'Editor', 'f11');

/** One message file, named as `writeInboxMessage` names it, at minute `minute` of 21 December 2026 (UTC). */
function message(fields: { from: string; to: string; thread?: string; hop: number; status?: string; card?: string; waitsUntil?: string; text?: string }, minute: number): string {
  const stem = `2026-12-21T09-${String(minute).padStart(2, '0')}-00.000Z-000000-${fields.from}`;
  const front = [
    `from: ${fields.from}`, `to: ${fields.to}`, ...(fields.card ? [`card: ${fields.card}`] : []),
    `thread: ${fields.thread ?? stem}`, `hop: ${fields.hop}`, `status: ${fields.status ?? 'read'}`,
    ...(fields.waitsUntil ? [`waitsUntil: '${fields.waitsUntil}'`] : []),
  ];
  fs.writeFileSync(path.join(project, '.agents', 'roles', fields.to, 'inbox', `${stem}.md`), `---\n${front.join('\n')}\n---\n${fields.text ?? `Message at ${minute}`}`);
  return stem;
}

// A thread about a card, 4 messages, back and forth
const northwind = message({ from: 'writer', to: 'checker', card: 'n12abc', hop: 1, text: 'Can you check the Northwind draft?' }, 1);
message({ from: 'checker', to: 'writer', thread: northwind, card: 'n12abc', hop: 2 }, 2);
message({ from: 'writer', to: 'checker', thread: northwind, card: 'n12abc', hop: 3 }, 3);
message({ from: 'checker', to: 'writer', thread: northwind, card: 'n12abc', hop: 4 }, 4);
// No card, one message, one that waits until tomorrow
const lonely = message({ from: 'editor', to: 'writer', hop: 1, waitsUntil: '2026-12-22' }, 10);
// A thread the person stopped
const stopped = message({ from: 'checker', to: 'editor', hop: 1, status: 'dropped' }, 5);
message({ from: 'editor', to: 'checker', thread: stopped, hop: 2, status: 'dropped' }, 6);
// A thread at the limit: 6 messages, nobody stopped it
const busy = message({ from: 'editor', to: 'checker', hop: 1 }, 20);
for (let hop = 2; hop <= 6; hop++) message({ from: hop % 2 ? 'editor' : 'checker', to: hop % 2 ? 'checker' : 'editor', thread: busy, hop }, 20 + hop);

const now = new Date(2026, 11, 21, 12, 0);
const titles: Record<string, string> = { n12abc: 'Northwind follow-up' };
const view = () => betweenRolesView(project, { cardTitle: (id) => titles[id], now });

{
  const threads = view();
  assert.deepEqual(threads.map((t) => t.id), [busy, lonely, stopped, northwind], 'newest activity first');
  const byId = new Map(threads.map((t) => [t.id, t]));

  const nw = byId.get(northwind)!;
  assert.equal(nw.fromName, 'Writer');
  assert.equal(nw.toName, 'Checker');
  assert.equal(nw.fromFace, 'f03');
  assert.equal(nw.toFace, 'f07');
  assert.equal(nw.card, 'n12abc');
  assert.equal(nw.cardTitle, 'Northwind follow-up', 'the board’s title for the card');
  assert.equal(nw.count, 4, 'every message in the thread');
  assert.equal(nw.stopped, false);
  assert.equal(nw.atLimit, false);
  assert.equal(nw.waitsUntil, null);
  assert.deepEqual(nw.messages.map((m) => [m.fromName, m.face]), [['Writer', 'f03'], ['Checker', 'f07'], ['Writer', 'f03'], ['Checker', 'f07']], 'oldest first, each with its face');
  assert.equal(nw.messages[0].text, 'Can you check the Northwind draft?');
  assert.equal(nw.messages[0].time, '2026-12-21T09:01:00.000Z');

  const one = byId.get(lonely)!;
  assert.equal(one.card, null);
  assert.equal(one.cardTitle, null, 'no card: no title');
  assert.equal(one.count, 1);
  assert.equal(one.waitsUntil, '2026-12-22', 'a message waits until tomorrow');
  assert.equal(one.waitingCount, 1);

  const st = byId.get(stopped)!;
  assert.equal(st.stopped, true);
  assert.equal(st.atLimit, false, 'stopped by the person, not at the limit');

  const full = byId.get(busy)!;
  assert.equal(full.hopsSinceRestart, 6);
  assert.equal(full.stopped, true, 'a thread at the limit takes no more messages, so it shows as stopped');
  assert.equal(full.atLimit, true);

  // A card the board doesn't know: the row leaves the middle part out
  assert.equal(betweenRolesView(project, { now }).find((t) => t.id === northwind)!.cardTitle, null);
  // A waiting day that has come is no longer waiting
  assert.equal(betweenRolesView(project, { now: new Date(2026, 11, 22, 9) }).find((t) => t.id === lonely)!.waitsUntil, null);
}

// Stop: every file of the thread is dropped, in both inboxes
{
  assert.equal(stopBetweenRoles(project, northwind), true);
  const thread = readThread(project, northwind)!;
  assert.ok(thread.messages.every((m) => m.status === 'dropped'));
  assert.equal(view().find((t) => t.id === northwind)!.stopped, true);
  assert.deepEqual(checkSend(project, { from: 'checker', replyTo: northwind }), { ok: false, reason: 'stopped' });
}

// Restart: back to read, 6 more messages
{
  assert.equal(restartBetweenRoles(project, northwind), true);
  const row = view().find((t) => t.id === northwind)!;
  assert.equal(row.stopped, false);
  assert.equal(row.hopsSinceRestart, 0);
  assert.equal(checkSend(project, { from: 'checker', replyTo: northwind }).ok, true);
  assert.equal(restartBetweenRoles(project, northwind), false, 'a thread that isn’t stopped isn’t restarted');
}

// Restart at the limit: the thread is stopped first, then gets 6 more
{
  assert.deepEqual(checkSend(project, { from: 'editor', replyTo: busy }), { ok: false, reason: 'hops' });
  assert.equal(restartBetweenRoles(project, busy), true);
  const row = view().find((t) => t.id === busy)!;
  assert.equal(row.stopped, false);
  assert.equal(row.atLimit, false);
  assert.equal(row.count, 6, 'the row still counts every message');
  const next = checkSend(project, { from: 'editor', replyTo: busy });
  assert.ok(next.ok && next.hop === 7, 'the seventh message may be written now');
}

assert.equal(stopBetweenRoles(project, 'no-such-thread'), false);
assert.equal(restartBetweenRoles(project, 'no-such-thread'), false);
assert.equal(messageTime('/x/notes.md'), null);

// No roles folder: no threads
assert.deepEqual(betweenRolesView(makeTempDir('rm-between-none-')), []);

console.log('betweenRoles tests passed');
