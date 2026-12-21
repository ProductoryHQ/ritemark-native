/** Sprint 193 (PR 2): the messages a role's chat shows, with names, faces, cards and times. */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeInboxMessage } from './roleInbox';
import { cardIdsOf, roleChatMessages, withCardTitles, writtenAt } from './roleChatMessages';

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-chat-messages-'));
const role = (id: string, name: string, face: string) => {
  fs.mkdirSync(path.join(project, '.agents', 'roles', id), { recursive: true });
  fs.writeFileSync(path.join(project, '.agents', 'roles', id, 'role.md'), `---\nname: ${name}\nface: ${face}\n---\nWork.\n`);
};
try {
  assert.equal(writtenAt('/x/2026-12-21T10-15-30.250Z-000000-writer.md'), Date.parse('2026-12-21T10:15:30.250Z'));
  assert.equal(writtenAt('/x/notes.md'), null);

  role('writer', 'Writer', 'face-03');
  role('checker', 'Checker', 'face-07');
  role('researcher', 'Researcher', 'face-01');
  const now = new Date(2026, 11, 21, 10, 0);
  const first = writeInboxMessage(project, { from: 'writer', to: 'checker', thread: 't1', hop: 1, status: 'read', card: 'n12abc', text: 'Please check the draft.\n' });
  writeInboxMessage(project, { from: 'checker', to: 'writer', thread: 't1', hop: 2, status: 'new', card: 'n12abc', reply_to: path.basename(first, '.md'), text: 'Two numbers are off.' });
  writeInboxMessage(project, { from: 'researcher', to: 'checker', thread: 't2', hop: 1, status: 'new', text: 'Sources are in.' });
  writeInboxMessage(project, { from: 'writer', to: 'checker', thread: 't3', hop: 1, status: 'new', waitsUntil: '2026-12-22', text: 'Tomorrow.' });
  writeInboxMessage(project, { from: '@phone', to: 'writer', thread: 'p1', hop: 0, status: 'new', text: 'From the phone.' });

  const writer = roleChatMessages(project, 'writer', now);
  assert.deepEqual(writer.map((m) => [m.direction, m.from.id, m.to.id, m.text]), [
    ['out', 'writer', 'checker', 'Please check the draft.'],
    ['in', 'checker', 'writer', 'Two numbers are off.'],
    // The sender sees a message that waits for tomorrow as sent.
    ['out', 'writer', 'checker', 'Tomorrow.'],
  ], 'Writer sees what it sent and Checker\'s answer, oldest first; never the phone');
  assert.deepEqual(writer[1].from, { id: 'checker', name: 'Checker', face: 'face-07' });
  assert.deepEqual(writer[0].to, { id: 'checker', name: 'Checker', face: 'face-07' });
  assert.deepEqual(writer[0].card, { id: 'n12abc' });
  assert.equal(writer[0].thread, 't1');
  assert.equal(writer[0].id, path.basename(first, '.md'));
  assert.ok(writer.every((m, i) => i === 0 || m.at >= writer[i - 1].at), 'oldest first');

  const checker = roleChatMessages(project, 'checker', now);
  assert.deepEqual(checker.map((m) => [m.direction, m.from.name, m.text]), [
    ['in', 'Writer', 'Please check the draft.'],
    ['out', 'Checker', 'Two numbers are off.'],
    ['in', 'Researcher', 'Sources are in.'],
  ], 'a message waiting for a later day is not in the receiver\'s chat yet');
  assert.equal(checker[2].card, undefined);
  // The next day it is.
  assert.ok(roleChatMessages(project, 'checker', new Date(2026, 11, 22, 9, 0)).some((m) => m.text === 'Tomorrow.'));
  // Nothing for a role nobody wrote to.
  assert.deepEqual(roleChatMessages(project, 'nobody', now), []);

  // Card titles from the board; an unknown card keeps its id alone.
  assert.deepEqual(cardIdsOf(checker), ['n12abc']);
  const titled = withCardTitles(checker, new Map([['n12abc', 'Northwind follow-up']]));
  assert.deepEqual(titled[0].card, { id: 'n12abc', title: 'Northwind follow-up' });
  assert.deepEqual(withCardTitles(checker, new Map())[0].card, { id: 'n12abc' });
  console.log('roles/roleChatMessages: all assertions passed');
} finally {
  fs.rmSync(project, { recursive: true, force: true });
}
