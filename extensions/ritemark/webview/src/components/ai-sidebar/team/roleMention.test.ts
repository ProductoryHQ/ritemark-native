/**
 * Sprint 186 R8: @ lists the team before the agent files; @Writer sends one message as Writer, then is cleared.
 * Run with: npx tsx webview/src/components/ai-sidebar/team/roleMention.test.ts
 */
import assert from 'node:assert/strict';
import { useAISidebarStore, hydrateConversations } from '../store';
import { createConversationState } from '../conversationState';
import { mentionRows } from '../AgentMentionPopup';
import { sentToBetween } from '../UnifiedConversationView';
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

// @Writer (the Experience lead, 9 December): Send takes the message to Writer's own chat, on Writer's AI, with
// "From: <chat>" and that chat's last answer as context. The source chat changes nothing.
const posted: Array<Record<string, unknown>> = [];
vscode.postMessage = (m: unknown) => { posted.push(m as Record<string, unknown>); };
const SOURCE = '11111111-2222-4333-8444-555555555555';
const source = createConversationState(SOURCE, {
  selectedAgent: 'claude-code',
  selectedModel: 'm',
  agentConversation: [{ id: 't1', conversationId: SOURCE, userPrompt: 'Plan the launch', activities: [], isRunning: false, isPlan: false, planHandled: false, timestamp: 1, result: { text: 'Here is the plan: three steps.', filesModified: [] } } as never],
});
hydrateConversations([source], SOURCE);
useAISidebarStore.setState({
  teamRoles: [{ ...roles[0], runsOn: { runtime: 'opencode' } }, roles[1]],
  acpProviders: { google: true, openai: false, anthropic: false, openrouter: false },
  byokProviderModels: { google: [{ id: 'gemini-x', label: 'Gemini X' }] },
} as never);
useAISidebarStore.getState().setMentionedRole('writer');
assert.equal(useAISidebarStore.getState().sendToRole('writer', 'Make this into a memo'), true);
const s = useAISidebarStore.getState();
const target = s.conversations[s.activeConversationId!];
assert.notEqual(target.id, SOURCE, 'Writer’s own chat is in front');
assert.equal(target.roleId, 'writer');
assert.equal(target.pendingRuntime.runtimeId, 'opencode', 'on Writer’s AI');
const sent = posted.filter((m) => m.type === 'agent-execute');
assert.equal(sent.length, 1);
assert.equal(sent[0].conversationId, target.id);
assert.equal(sent[0].agentId, 'opencode');
assert.deepEqual(sent[0].from, { conversationId: SOURCE, title: 'Plan the launch' });
assert.ok(String(sent[0].prompt).includes('Here is the plan: three steps.'), 'the last answer goes as context');
assert.ok(String(sent[0].prompt).endsWith('Make this into a memo'));
assert.deepEqual(target.codexConversation[target.codexConversation.length - 1]?.from, { conversationId: SOURCE, title: 'Plan the launch' }, 'the chip shows at once');
assert.equal(target.codexConversation[target.codexConversation.length - 1]?.userPrompt, 'Make this into a memo', 'the context is not shown');
const after = s.conversations[SOURCE];
assert.equal(after.agentConversation.length, 1, 'the source chat got no message');
assert.equal(after.selectedAgent, 'claude-code', 'nor another AI');
assert.equal(after.roleId, undefined, 'nor a role');
assert.deepEqual(after.sentTo?.map((n) => [n.roleId, n.conversationId]), [['writer', target.id]], 'it shows "Sent to Writer" at once');
assert.equal(s.mentionedRole, null);
assert.equal(s.roleHandoff, null);
// A role no longer on the team sends nothing.
assert.equal(useAISidebarStore.getState().sendToRole('editor', 'x'), false);

// "Sent to Writer ↗" sits after the turn it followed, and before the next one.
const notes = [{ at: 5, roleId: 'writer', conversationId: 'a' }, { at: 15, roleId: 'writer', conversationId: 'b' }, { at: 0, roleId: 'writer', conversationId: 'c' }];
assert.deepEqual(sentToBetween(notes, -Infinity, 1).map((n) => n.conversationId), ['c']);
assert.deepEqual(sentToBetween(notes, 1, 10).map((n) => n.conversationId), ['a']);
assert.deepEqual(sentToBetween(notes, 10, Infinity).map((n) => n.conversationId), ['b']);
assert.deepEqual(sentToBetween(undefined, 0, 1), []);

console.log('roleMention: ok');
