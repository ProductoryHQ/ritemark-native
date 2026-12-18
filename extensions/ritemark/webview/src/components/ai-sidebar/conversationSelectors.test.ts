import assert from 'node:assert/strict';
import { historyDotOf, railMarkOf, selectRailConversationIds } from './conversationSelectors';
import type { ConversationSummaryV1 } from '../../../../src/conversations/types';

const summary = (id: string, minute: number, state: 'idle' | 'working' | 'needs-user' = 'idle'): ConversationSummaryV1 => ({
  conversationId: id, scopeId: 'ps1-0000000000000000000000000000000000000000', title: id,
  identityColorSlot: minute % 24,
  createdAt: new Date(2026, 0, 1, 0, minute).toISOString(), lastActivityAt: new Date(2026, 0, 1, 0, minute).toISOString(),
  revision: 1, bindingGeneration: 0,
  lifecycle: state === 'idle' ? { state } : state === 'working' ? { state, activeTurnId: 'turn' } : { state, activeTurnId: 'turn', attentionKind: 'question' },
  runtimeSummary: ['codex'], integrity: 'verified', lastVerifiedAt: new Date().toISOString(),
});

const rows = [summary('old', 0), summary('a', 1), summary('b', 2), summary('c', 3), summary('d', 4), summary('e', 5, 'working'), summary('f', 6, 'needs-user')];
assert.deepEqual(selectRailConversationIds(rows, ['a'], 'b'), ['a', 'f', 'e', 'd', 'c', 'b']);
assert.deepEqual(selectRailConversationIds(rows, ['missing', 'a', 'a'], null), ['a', 'f', 'e', 'd', 'c', 'b']);
assert.deepEqual(
  selectRailConversationIds(rows, ['a'], 'c'),
  selectRailConversationIds(rows, ['a'], 'b'),
  'clicking among recent conversations does not reorder them',
);
assert.deepEqual(
  selectRailConversationIds(rows, ['a'], 'old'),
  ['a', 'f', 'e', 'd', 'c', 'b', 'old'],
  'an older current conversation is appended without disturbing recent order',
);
// Sprint 134 (R3): the rail's dot. Amber for a question or approval and for a reply not yet read;
// the accent while working; a chat without a read marker counts as read.
const at = (state: string, readAt?: string, lastReplyAt?: string) => ({ lifecycle: { state }, readAt, lastReplyAt }) as Parameters<typeof railMarkOf>[0];
assert.deepEqual(
  [
    railMarkOf(at('needs-user')),
    railMarkOf(at('working', '2026-10-19T08:00:00.000Z', '2026-10-19T09:00:00.000Z')),
    railMarkOf(at('idle', '2026-10-19T08:00:00.000Z', '2026-10-19T09:00:00.000Z')),
    railMarkOf(at('idle', '2026-10-19T09:00:00.000Z', '2026-10-19T08:00:00.000Z')),
    railMarkOf(at('idle', undefined, '2026-10-19T09:00:00.000Z')),
    railMarkOf(at('interrupted')),
  ],
  ['needs-you', 'working', 'unread', null, null, null],
);
// Sprint 194 (the Experience lead, 16 December 2026): the history icon's dot. A plain chat stays amber; a role's chat
// is red while its message waits for a yes and the accent while only unread. Red, then amber, then the accent.
{
  const unread = { readAt: '2026-12-18T08:00:00.000Z', lastReplyAt: '2026-12-18T09:00:00.000Z' };
  const s = (fields: Record<string, unknown>) => ({ lifecycle: { state: 'idle' }, ...fields }) as Parameters<typeof historyDotOf>[0][number];
  assert.equal(historyDotOf([]), null);
  assert.equal(historyDotOf([s({ ...unread })]), 'needs-you');
  assert.equal(historyDotOf([s({ ...unread, roleId: 'writer' })]), 'role-unread');
  assert.equal(historyDotOf([s({ ...unread, roleId: 'writer', roleWaitsForYes: true })]), 'role-yes');
  assert.equal(historyDotOf([s({ roleId: 'writer', roleWaitsForYes: true })]), null, 'a yes already seen marks nothing');
  assert.equal(historyDotOf([s({ ...unread, roleId: 'writer' }), s({ ...unread })]), 'needs-you');
  assert.equal(historyDotOf([s({ ...unread }), s({ ...unread, roleId: 'writer', roleWaitsForYes: true })]), 'role-yes');
  assert.equal(historyDotOf([s({ lifecycle: { state: 'working' } }), s({ ...unread, roleId: 'writer' })]), 'role-unread');
  assert.equal(historyDotOf([s({ lifecycle: { state: 'working' } })]), 'working');
}
console.log('conversationSelectors tests passed');
