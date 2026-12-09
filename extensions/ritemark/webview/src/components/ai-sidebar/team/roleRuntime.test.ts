/**
 * Sprint 186 PR 4: a role that runs on another AI opens its chat on that AI. The head and the next turn read
 * `pendingRuntime`, so a Runs on with no model must move it too (before, only `selectedAgent` moved and an
 * OpenCode role's head said "Claude · Sonnet 5.5").
 *
 * Run with: npx tsx webview/src/components/ai-sidebar/team/roleRuntime.test.ts
 */
import assert from 'node:assert/strict';
import { useAISidebarStore, hydrateConversations } from '../store';
import { createConversationState } from '../conversationState';
import { vscode } from '../../../lib/vscode';
import type { TeamRoleV1 } from '../../../../../src/roles/teamTypes';

const posted: unknown[] = [];
vscode.postMessage = (m: unknown) => { posted.push(m); };
const initial = useAISidebarStore.getState();

const role = (runsOn?: TeamRoleV1['runsOn']): TeamRoleV1 => ({
  id: 'writer', name: 'Writer', serves: '', face: 'writer', startsWithSkills: [], never: '', body: '',
  notesCount: 0, notesTruncated: false, ...(runsOn ? { runsOn } : {}),
});

function fresh(extra: Record<string, unknown>): void {
  useAISidebarStore.setState(initial, true);
  const c = createConversationState('conv-1');
  hydrateConversations([c], c.id);
  useAISidebarStore.setState(extra as never);
}
const active = () => { const s = useAISidebarStore.getState(); return s.conversations[s.activeConversationId!]; };

// OpenCode with a key: the first model it offers.
fresh({
  teamRoles: [role({ runtime: 'opencode' })],
  acpProviders: { google: true, openai: false, anthropic: false, openrouter: false },
  byokProviderModels: { google: [{ id: 'gemini-x', label: 'Gemini X' }] },
});
useAISidebarStore.getState().openRoleChat('writer');
assert.equal(active().roleId, 'writer');
assert.equal(active().selectedAgent, 'opencode');
assert.equal(active().pendingRuntime.runtimeId, 'opencode', 'the head reads pendingRuntime');
assert.equal(active().pendingRuntime.modelId, 'google/gemini-x');
// The Experience lead (PR 1261 follow-up): a role's own AI is not "the AI last chosen" for plain chats.
assert.equal(useAISidebarStore.getState().lastChosenAgent, 'claude-code', 'opening Writer leaves the last chosen AI alone');
const select = posted.filter((m) => (m as { type?: string }).type === 'ai-select-agent').pop() as { remember?: boolean } | undefined;
assert.equal(select?.remember, false, 'and the host is told not to remember it');

// OpenCode with no key yet: still OpenCode, never a silent Claude.
fresh({ teamRoles: [role({ runtime: 'opencode' })] });
useAISidebarStore.getState().openRoleChat('writer');
assert.equal(active().pendingRuntime.runtimeId, 'opencode');
assert.equal(active().pendingRuntime.modelId, '');
// Review of #1262: the no-model branch doesn't make the role's AI the last chosen either.
assert.equal(useAISidebarStore.getState().lastChosenAgent, 'claude-code');
const noModel = posted.filter((m) => (m as { type?: string }).type === 'ai-select-agent').pop() as { remember?: boolean } | undefined;
assert.equal(noModel?.remember, false);

// No Runs on: the chat's AI stays.
fresh({ teamRoles: [role()] });
useAISidebarStore.getState().openRoleChat('writer');
assert.equal(active().pendingRuntime.runtimeId, 'claude-code');

// A person's own pick in a plain chat's model menu is remembered.
fresh({});
useAISidebarStore.getState().selectRuntimeModel('codex', 'gpt-x');
assert.equal(useAISidebarStore.getState().lastChosenAgent, 'codex');
const own = posted.filter((m) => (m as { type?: string }).type === 'ai-select-agent').pop() as { remember?: boolean } | undefined;
assert.equal(own?.remember, undefined, 'the host saves it');

console.log('roleRuntime: ok');
