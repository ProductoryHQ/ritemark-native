/** Sprint 186 R8: `@writer` in a comment is for Writer, on Writer's AI. Run: npx tsx webview/src/extensions/comment/commentAssignee.test.ts */
import assert from 'node:assert/strict'
import { detectAssignee, stripAssigneeMention, mentionSourceWith } from './commentModel'
import { summarizeComments } from './commentIndex'
const roles = [{ id: 'writer', name: 'Writer', face: 'writer', runtimeId: 'opencode' }, { id: 'claude', name: 'Claude role', face: 'x', runtimeId: 'codex' }, { id: 'fact-checker', name: 'Fact Checker', face: 'c', runtimeId: 'claude-code' }]
assert.deepEqual(detectAssignee('@writer make it warmer', roles), { alias: 'opencode', roleId: 'writer' })
assert.deepEqual(detectAssignee('ask @claude, then @writer', roles), { alias: 'claude' })
assert.deepEqual(detectAssignee('@fact-checker: check it', roles), { alias: 'claude', roleId: 'fact-checker' })
assert.equal(detectAssignee('mail writer@x.com', roles), null)
assert.equal(detectAssignee('@writer2 hi', roles), null)
assert.equal(stripAssigneeMention('@writer: make it warmer', { alias: 'opencode', roleId: 'writer' }), 'make it warmer')
assert.ok(new RegExp(mentionSourceWith(roles), 'gi').test('@fact-checker'))
// The Comments menu's AI groups leave a role's comment out: "Send all to Claude" never sends Writer's.
const summary = summarizeComments([
  { key: 'a', kind: 'node', note: '@writer x', alias: 'opencode', roleId: 'writer', instruction: 'x', position: 1 },
  { key: 'b', kind: 'node', note: '@opencode y', alias: 'opencode', instruction: 'y', position: 2 },
])
assert.equal(summary.assigned, 2)
assert.deepEqual(summary.byAgent.map((g) => [g.alias, g.comments.map((c) => c.key)]), [['opencode', ['b']]])
console.log('commentAssignee: ok')
