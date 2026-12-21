import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseInboxMessage, readInbox, updateInboxMessage, writeInboxMessage, writtenDay, type InboxMessage } from './roleInbox';

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-inbox-'));
try {
  const message: InboxMessage = {
    from: '@phone', to: 'writer', thread: 'thread-1', hop: 0, status: 'new',
    card: 'a1b2c3', reply_to: 'earlier', via: 'telegram', update: 42, forwarded: false,
    text: '---js\nThis is just message text.\n\nSecond paragraph.',
  };
  const first = writeInboxMessage(project, message);
  assert.match(path.basename(first), /-phone\.md$/);
  assert.deepEqual(parseInboxMessage(fs.readFileSync(first, 'utf8')), message);
  const second = writeInboxMessage(project, { ...message, update: 43 });
  assert.notEqual(first, second);
  assert.deepEqual(readInbox(project, 'writer').map((m) => m.update), [42, 43]);
  const role: InboxMessage = { from: 'editor', to: 'writer', thread: 'thread-2', hop: 1, status: 'held', text: 'Check the draft.' };
  const roleFile = writeInboxMessage(project, role);
  assert.deepEqual(parseInboxMessage(fs.readFileSync(roleFile, 'utf8')), role);
  assert.doesNotMatch(fs.readFileSync(roleFile, 'utf8'), /via:|update:|forwarded:/);
  assert.throws(() => writeInboxMessage(project, { ...message, to: '../outside' }));
  assert.throws(() => writeInboxMessage(project, { ...message, from: '@other' }));
  assert.throws(() => writeInboxMessage(project, { ...message, text: 'x'.repeat(4097) }));
  assert.throws(() => writeInboxMessage(project, { ...role, text: 'x'.repeat(2001) }));
  writeInboxMessage(project, { ...message, text: 'x'.repeat(4096) });
  writeInboxMessage(project, { ...role, text: 'x'.repeat(2000) });
  assert.equal(parseInboxMessage('---\nfrom: "@phone"\nto: ../outside\n---\nHi'), null);
  fs.symlinkSync(path.dirname(first), path.join(project, '.agents', 'roles', 'linked'));
  assert.throws(() => writeInboxMessage(project, { ...message, to: 'linked' }));
  assert.deepEqual(readInbox(project, 'linked'), []);
  // Sprint 193: waitsUntil and restartedAtHop round-trip; the status changes in place, only inside the addressed inbox.
  const later = writeInboxMessage(project, { ...role, thread: 'thread-3', waitsUntil: '2026-12-22', text: 'Tomorrow.' });
  assert.equal(parseInboxMessage(fs.readFileSync(later, 'utf8'))?.waitsUntil, '2026-12-22');
  assert.throws(() => writeInboxMessage(project, { ...role, waitsUntil: 'soon' }));
  assert.equal(updateInboxMessage(project, later, { status: 'dropped', restartedAtHop: 6 }), true);
  const changed = parseInboxMessage(fs.readFileSync(later, 'utf8'))!;
  assert.equal(changed.status, 'dropped');
  assert.equal(changed.restartedAtHop, 6);
  assert.equal(changed.text, 'Tomorrow.');
  const stray = path.join(project, 'stray.md');
  fs.copyFileSync(later, stray);
  assert.equal(updateInboxMessage(project, stray, { status: 'read' }), false);
  assert.match(writtenDay(later) ?? '', /^\d{4}-\d{2}-\d{2}$/);
  console.log('roles/roleInbox: all assertions passed');
} finally {
  fs.rmSync(project, { recursive: true, force: true });
}
