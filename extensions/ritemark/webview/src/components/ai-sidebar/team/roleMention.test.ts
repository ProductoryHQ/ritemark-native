/**
 * Sprint 186 R8: @ lists the team before the agent files; @Writer sends one message as Writer, then is cleared.
 * Run with: npx tsx webview/src/components/ai-sidebar/team/roleMention.test.ts
 */
import assert from 'node:assert/strict';
import { useAISidebarStore, hydrateConversations } from '../store';
import { createConversationState } from '../conversationState';
import { mentionRows } from '../AgentMentionPopup';
import { vscode } from '../../../lib/vscode';
import type { TeamRoleV1 } from '../../../../../src/roles/teamTypes';
import type { AgentDefinition } from '../agentRegistry';

const role = (id: string, name: string): TeamRoleV1 => ({
  id, name, serves: '', face: id, startsWithSkills: [], never: '', body: '', notesCount: 0, notesTruncated: false,
});
const agent = (id: string, name: string) => ({ id, name, description: '', filePath: `/x/${id}.md` }) as unknown as AgentDefinition;

// The list: roles first, then the agent files; a query narrows both.
const roles = [role('writer', 'Writer'), role('fact-checker', 'Fact Checker')];
const agents = [agent('reviewer', 'reviewer'), agent('writing-coach', 'writing-coach')];
assert.deepEqual(mentionRows(roles, agents, '').map((r) => r.kind), ['role', 'role', 'agent', 'agent']);
assert.deepEqual(mentionRows(roles, agents, 'wri').map((r) => (r.kind === 'role' ? r.role.id : r.agent.id)), ['writer', 'writing-coach']);
assert.deepEqual(mentionRows(roles, agents, 'check').map((r) => (r.kind === 'role' ? r.role.id : r.agent.id)), ['fact-checker']);

// @Writer: the next message carries roleId once; the chat's own role is untouched.
const posted: Array<Record<string, unknown>> = [];
vscode.postMessage = (m: unknown) => { posted.push(m as Record<string, unknown>); };
const c = createConversationState('conv-1', { selectedAgent: 'claude-code', selectedModel: 'm' });
hydrateConversations([c], c.id);
useAISidebarStore.setState({ teamRoles: roles } as never);
const store = useAISidebarStore.getState();
store.setMentionedRole('writer');
assert.deepEqual(useAISidebarStore.getState().mentionedRole, { conversationId: 'conv-1', roleId: 'writer' });
useAISidebarStore.getState().sendAgentMessage('Draft the intro');
const first = posted.filter((m) => m.type === 'agent-execute');
assert.equal(first.length, 1, 'the message was sent');
assert.equal(first[0].roleId, 'writer', 'it runs as Writer');
assert.equal(useAISidebarStore.getState().mentionedRole, null, 'the chip is gone once sent');
assert.equal(useAISidebarStore.getState().conversations['conv-1'].roleId, undefined, 'the chat is not rebound');

console.log('roleMention: ok');
