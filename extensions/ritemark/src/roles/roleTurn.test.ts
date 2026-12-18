/** Sprint 186 R3, R4: a role turn's text, its hash and when the warm session is released. */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { saveRole } from './roleFiles';
import { roleSessionIsStale, roleTurnFor, withRoleContext } from './roleTurn';
import { STARTERS } from './starters';
import { createRuntimeCompatibilityFingerprint } from '../runtime/continuation';

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-role-turn-'));
try {
  saveRole(project, { ...STARTERS.writer, extra: {} });
  const first = roleTurnFor(project, 'writer');
  assert.ok(first.ok);
  if (!first.ok) throw new Error('unreachable');
  assert.equal(first.notesCount, 0);
  assert.ok(first.context.includes('Never:'));

  // The capability context comes first, then the role's.
  const sys = withRoleContext('CAPABILITIES', first);
  assert.ok(sys.startsWith('CAPABILITIES\n\n<ritemark-role name="Writer">'));
  assert.equal(withRoleContext('CAPABILITIES', null), 'CAPABILITIES');
  assert.equal(withRoleContext('CAPABILITIES', { ok: false, roleId: 'x', reason: 'r' }), 'CAPABILITIES');

  // Same files, same hash: the warm session stays. A hand edit to notes changes it: released.
  assert.equal(roleTurnFor(project, 'writer').ok && (roleTurnFor(project, 'writer') as typeof first).contextHash, first.contextHash);
  assert.equal(roleSessionIsStale(undefined, first), false, 'first turn in this window keeps the session');
  assert.equal(roleSessionIsStale(first.contextHash, first), false);
  const signed = roleTurnFor(project, 'writer', 'Your person signed Memo.md.');
  assert.ok(signed.ok && signed.context.includes('Your person signed Memo.md.'));
  assert.equal(roleSessionIsStale(first.contextHash, signed), true);
  fs.writeFileSync(path.join(project, '.agents', 'roles', 'writer', 'notes.md'), '2026-12-09 Short intros.\n');
  const second = roleTurnFor(project, 'writer');
  assert.ok(second.ok && second.notesCount === 1 && second.contextHash !== first.contextHash);
  assert.equal(roleSessionIsStale(first.contextHash, second), true);
  // A plain chat after a role chat, and the other way round.
  assert.equal(roleSessionIsStale('', first), true);
  assert.equal(roleSessionIsStale(first.contextHash, null), true);
  assert.equal(roleSessionIsStale('', null), false);

  // A missing or broken role: the turn runs without role text, with the reason.
  assert.deepEqual(roleTurnFor(project, 'nobody'), { ok: false, roleId: 'nobody', reason: "can't read this role file" });

  // The continuation fingerprint: unchanged for chats without a role, different per role text.
  const base = { runtimeId: 'codex' as const, scopeId: 's', runtimeVersion: '1', modelId: null, approvalMode: 'ask', planFirst: false, sandboxMode: null, approvalPolicy: null, authBinding: null, capabilityContextVersion: 1 };
  const plain = createRuntimeCompatibilityFingerprint('k', base as never);
  assert.equal(createRuntimeCompatibilityFingerprint('k', { ...base, roleContext: undefined } as never), plain);
  const a = createRuntimeCompatibilityFingerprint('k', { ...base, roleContext: first.contextHash } as never);
  const b = createRuntimeCompatibilityFingerprint('k', { ...base, roleContext: second.ok ? second.contextHash : '' } as never);
  assert.notEqual(a, plain);
  assert.notEqual(a, b);
} finally {
  fs.rmSync(project, { recursive: true, force: true });
}

// The provider wires all three: the text, the fingerprint and the stale-session release.
const provider = fs.readFileSync(path.join(__dirname, '..', 'views', 'UnifiedViewProvider.ts'), 'utf8');
assert.ok(provider.includes('extraSystemPrompt: withRoleContext(renderCapabilityContext('));
assert.ok(provider.includes('...(roleTurn?.ok ? { roleContext: roleTurn.contextHash } : {}),'));
assert.ok(/roleSessionIsStale\(this\._roleContextHashes\.get\(roleKey\), roleTurn\)\) \{\n\s+this\._disposeRuntimeSession\(conversationId, agentId as AgentId\);/.test(provider));
assert.ok(provider.indexOf('roleSessionIsStale(') < provider.indexOf('const session = await this._openRuntimeSession(conversationId, agentId as AgentId, runtime, sessionConfig);'));
// The rail hears "read its notes" only once the turn can no longer be stopped before it starts (PR 1250 review).
assert.ok(provider.indexOf("type: 'role/turn-context'") > provider.indexOf('sessionConfig.onCodexComplete?.({ status: \'interrupted\' });'));
assert.ok(provider.indexOf("type: 'role/turn-context'") < provider.indexOf('const roleKey = '));
// Every dispose path forgets the role text.
assert.ok(/_disposeRuntimeSessions\(conversationId: string\): void \{[\s\S]*?_roleContextHashes\.delete\(key\)/.test(provider));

console.log('roleTurn: ok');
