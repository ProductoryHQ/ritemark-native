import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseInboxMessage, readInbox, writeInboxMessage, type InboxMessage } from './roleInbox';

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
  console.log('roles/roleInbox: all assertions passed');
} finally {
  fs.rmSync(project, { recursive: true, force: true });
}
