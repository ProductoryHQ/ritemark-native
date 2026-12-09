/**
 * Sprint 186 R8: Give to lists the team first; a role whose AI is not ready is switched off with that AI's reason.
 * Run with: npx tsx webview/src/components/tasks/giveRoles.test.ts
 */
import assert from 'node:assert/strict'
import type { BoardRuntimeView } from '../../../../src/taskBoard/protocol'
import { cardRole, giveRoleRows } from './giveRoles'

const rt = (id: BoardRuntimeView['id'], label: string, usable: boolean, state: BoardRuntimeView['state'] = usable ? 'ready' : 'needs-auth'): BoardRuntimeView =>
  ({ id, label, usable, state, message: usable ? null : 'x', recovery: 'none' as BoardRuntimeView['recovery'] })
const snapshot = {
  defaultRuntime: 'claude-code' as const,
  runtimes: [rt('claude-code', 'Claude', true), rt('codex', 'ChatGPT', false), rt('opencode', 'OpenCode', true), rt('gemini', 'Gemini', false, 'not-installed')],
  roles: [
    { id: 'writer', name: 'Writer', face: 'writer', runtimeId: 'opencode' as const },
    { id: 'checker', name: 'Checker', face: 'checker' },
    { id: 'researcher', name: 'Researcher', face: 'researcher', runtimeId: 'codex' as const },
    { id: 'scout', name: 'Scout', face: 'scout', runtimeId: 'gemini' as const },
  ],
}
const rows = giveRoleRows(snapshot)
assert.deepEqual(rows.map((r) => [r.id, r.runtimeId, r.usable, r.note]), [
  ['writer', 'opencode', true, 'on OpenCode'],
  ['checker', 'claude-code', true, 'on Claude'],
  ['researcher', 'codex', false, 'ChatGPT · Sign in required'],
  ['scout', 'gemini', false, 'Gemini · Not installed'],
])
assert.deepEqual(giveRoleRows({ ...snapshot, roles: undefined }), [], 'an older host sends no roles')
assert.equal(cardRole({ handoff: { roleId: 'writer' } }, snapshot)?.name, 'Writer')
assert.equal(cardRole({ handoff: { roleId: 'gone' } }, snapshot), null)
assert.equal(cardRole({ handoff: null }, snapshot), null)
console.log('giveRoles: ok')
