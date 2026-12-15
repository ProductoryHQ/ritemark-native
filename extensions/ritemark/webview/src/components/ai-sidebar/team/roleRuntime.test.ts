/**
 * Sprint 186 PR 4: a role that runs on another AI opens its chat on that AI. The head and the next turn read
 * `pendingRuntime`, so a Runs on with no model must move it too (before, only `selectedAgent` moved and an
 * OpenCode role's head said "Claude · Sonnet 5.5").
 *
 * Run with: npx tsx webview/src/components/ai-sidebar/team/roleRuntime.test.ts
 */
import assert from 'node:assert/strict';
import { useAISidebarStore, hydrateConversations } from '../store';
import { changeRoleRuntime, roleEffortField, roleRunsOnSummary } from './roleRunsOn';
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

// Opening either sheet refreshes the folder's skills through the roles list.
fresh({ teamRoles: [role()] });
for (const sheet of [{ mode: 'make' }, { mode: 'edit', roleId: 'writer' }] as const) {
  const store = useAISidebarStore.getState();
  store.openRoleSheet(sheet);
  assert.deepEqual(posted[posted.length - 1], { type: 'roles/list-request' });
  const skills = [{ name: 'check-figures', description: 'Check the figures.' }];
  store.handleExtensionMessage({ type: 'roles/list', roles: [role()], unreadable: [], skills });
  assert.deepEqual(useAISidebarStore.getState().roleSkills, skills);
  assert.equal(useAISidebarStore.getState().roleSheet, sheet, 'the refresh leaves the open draft in place');
  store.closeRoleSheet();
}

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

// A role keeps its saved settings when picking the same AI, even if its list is temporarily empty.
const customSettings = { runtime: 'codex', model: 'custom-model', effort: 'high' } as const;
assert.deepEqual(changeRoleRuntime(customSettings, 'codex', []), customSettings);
assert.deepEqual(changeRoleRuntime(customSettings, 'claude-code', ['other-model']), { runtime: 'claude-code' });
assert.deepEqual(changeRoleRuntime(customSettings, 'claude-code', ['custom-model']), { runtime: 'claude-code', model: 'custom-model' });
assert.equal(changeRoleRuntime(customSettings, undefined, []), undefined);

fresh({ teamRoles: [role(customSettings)] });
useAISidebarStore.getState().openRoleChat('writer');
assert.equal(active().pendingRuntime.modelId, 'custom-model');
assert.equal(active().thinkingEffortByRuntime.codex, 'high');

const nextSettings = { runtime: 'codex', model: 'another-model', effort: 'low' } as const;
const writer = role(nextSettings);
useAISidebarStore.getState().saveRole(writer.id, writer);
const requestId = useAISidebarStore.getState().roleSave?.requestId;
assert.equal(active().pendingRuntime.modelId, 'custom-model', 'a card edit waits for the save to succeed');
useAISidebarStore.getState().handleExtensionMessage({ type: 'roles/saved', roleId: writer.id, requestId } as never);
assert.equal(active().pendingRuntime.modelId, 'another-model');
assert.equal(active().thinkingEffortByRuntime.codex, 'low');

// The role card uses the composer's names, including the version behind a saved alias.
const catalogs = {
  claude: [{ id: 'writer-model', aliases: ['writer-alias'], label: 'Opus', description: 'Opus 5.5 · Most capable' }],
  codex: [], gemini: [],
  acpProviders: { google: false, openai: false, anthropic: false, openrouter: false },
};
assert.equal(roleRunsOnSummary(undefined, catalogs), undefined);
assert.equal(roleRunsOnSummary({ runtime: 'claude-code' }, catalogs), undefined);
assert.equal(roleRunsOnSummary({ runtime: 'claude-code', effort: 'auto' }, catalogs), undefined);
assert.equal(roleRunsOnSummary({ runtime: 'claude-code', effort: 'high' }, catalogs), 'High');
assert.equal(roleRunsOnSummary({ runtime: 'claude-code', model: 'writer-alias', effort: 'auto' }, catalogs), 'Opus 5.5');
const claudeDefaults = { runtime: 'claude-code', model: 'writer-alias', effort: 'high' } as const;
assert.equal(roleRunsOnSummary(claudeDefaults, catalogs), 'Opus 5.5 · High');

// The model menu's picks only update the current chat, without changing the global Claude model.
fresh({ teamRoles: [role(claudeDefaults)] });
useAISidebarStore.getState().openRoleChat('writer');
const roleChatId = active().id;
assert.equal(active().pendingRuntime.modelId, 'writer-alias');
assert.equal(active().thinkingEffortByRuntime['claude-code'], 'high');

posted.length = 0;
const sidebar = useAISidebarStore.getState();
sidebar.selectRuntimeModel('claude-code', 'chat-override', { forRole: true });
sidebar.setThinkingEffort('low');
assert.equal(active().pendingRuntime.modelId, 'chat-override');
assert.equal(active().thinkingEffortByRuntime['claude-code'], 'low');
assert.deepEqual(useAISidebarStore.getState().teamRoles[0].runsOn, claudeDefaults);
assert.ok(!posted.some((message) => ['roles/save', 'ai-select-model'].includes((message as { type: string }).type)));

const newChat = createConversationState('conv-2');
hydrateConversations([active(), newChat], newChat.id);
sidebar.openRoleChat('writer', { fresh: true });
assert.equal(active().id, newChat.id);
assert.equal(active().pendingRuntime.modelId, 'writer-alias');
assert.equal(active().thinkingEffortByRuntime['claude-code'], 'high');
sidebar.switchConversation(roleChatId);
assert.equal(active().pendingRuntime.modelId, 'chat-override');
assert.equal(active().thinkingEffortByRuntime['claude-code'], 'low');

// A plain chat after a role uses the last plain AI and the app-wide Claude model.
for (const runtime of ['claude-code', 'codex'] as const) {
  fresh({
    teamRoles: [role(claudeDefaults)],
    lastChosenAgent: runtime,
    globalClaudeModel: 'plain-model',
    models: [...catalogs.claude, { id: 'plain-model', label: 'Plain model' }],
    codexModels: [{ id: 'codex-first', label: 'First' }, { id: 'codex-default', label: 'Default', isDefault: true }],
  });
  const state = useAISidebarStore.getState();
  state.openRoleChat('writer');
  const writerChat = active().id;
  state.requestNewThread();
  assert.notEqual(active().id, writerChat, 'even an empty role chat is not reused as a plain chat');
  assert.equal(active().roleId, undefined);
  assert.equal(active().selectedAgent, runtime);
  assert.equal(active().selectedModel, 'plain-model');
  assert.deepEqual(active().pendingRuntime, {
    runtimeId: runtime, modelId: runtime === 'claude-code' ? 'plain-model' : 'codex-default', mode: 'auto',
  });
  assert.deepEqual(active().thinkingEffortByRuntime, {});
}

// The sheet falls back to the composer's catalog stops and keeps an unavailable saved label.
const chatEffortTip = 'Thinking effort is chosen in a chat on this AI';
assert.deepEqual(roleEffortField('high', undefined, true, false), { stops: [], retained: 'high', tip: chatEffortTip });
assert.deepEqual(roleEffortField('auto', undefined, true, true), { stops: [], retained: 'auto', tip: chatEffortTip });
assert.deepEqual(roleEffortField('high', { levels: ['low'] }, true, false), {
  stops: ['low'], retained: 'high', tip: 'How much the model thinks',
});
assert.deepEqual(roleEffortField('high', { levels: ['low'] }, false, false), {
  stops: ['low'], retained: 'high', tip: 'How much the model thinks',
});
assert.deepEqual(roleEffortField('high', undefined, true, true, {
  selectable: ['high'], source: 'runtime-live', supportsAppliedValue: true,
}), { stops: ['high'], retained: undefined, tip: 'How much the model thinks' });

// A switch with no catalog model still waits for confirmation, carrying effort to the new AI.
fresh({ teamRoles: [role({ runtime: 'opencode', effort: 'high' })] });
const background = useAISidebarStore.getState();
background.restoreActiveConversation({
  backgroundTasks: [{ taskId: 'background-one' }],
  thinkingEffortByRuntime: { 'claude-code': 'low' },
});
background.openRoleChat('writer');
assert.equal(active().pendingRuntime.runtimeId, 'claude-code');
assert.deepEqual(active().thinkingEffortByRuntime, { 'claude-code': 'low' });
assert.equal(useAISidebarStore.getState().backgroundSwitch?.options?.effort, 'high');
background.cancelBackgroundSwitch();
assert.deepEqual(active().thinkingEffortByRuntime, { 'claude-code': 'low' });
background.openRoleChat('writer', { fresh: true });
background.confirmBackgroundSwitch();
assert.equal(active().pendingRuntime.runtimeId, 'opencode');
assert.equal(active().pendingRuntime.modelId, '');
assert.deepEqual(active().thinkingEffortByRuntime, { 'claude-code': 'low', opencode: 'high' });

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

// Review of #1262, through the real path: a role's chat reopened from History (conversation/get) stays the role's,
// and its AI is not remembered as the last chosen.
{
  fresh({});
  useAISidebarStore.setState({ lastChosenAgent: 'claude-code', conversationRolloutMode: 'host-canonical' } as never);
  const ID = '44444444-4444-4444-8444-444444444444';
  useAISidebarStore.setState({ hostConversations: [{ conversationId: ID, title: 'Writer’s draft', roleId: 'writer', lastActivityAt: '2026-12-09T10:00:00.000Z' }] } as never);
  posted.length = 0;
  // Outside VS Code the bridge logs its conversation requests: that is the request History sends.
  const requests: Array<Record<string, unknown>> = [];
  const log = console.log;
  console.log = (...args: unknown[]) => {
    if (args[0] === '[Bridge] Would send conversation request:') requests.push(args[1] as Record<string, unknown>);
    else log(...args);
  };
  useAISidebarStore.getState().loadSavedConversation(ID);
  console.log = log;
  const get = requests.find((m) => m.type === 'conversation/get' && m.conversationId === ID);
  assert.ok(get, 'History asks the host for the chat');
  const requestId = get!.requestId;
  useAISidebarStore.getState().handleExtensionMessage({
    type: 'conversation/result', requestId, operation: 'conversation/get', ok: true,
    data: { conversation: {
      schemaVersion: 1, conversationId: ID, scopeId: 'ps1-0000000000000000000000000000000000000000',
      scope: { kind: 'single-root', workspaceFileUri: null, folderUris: ['file:///project'] },
      title: 'Writer’s draft', identityColorSlot: 0, createdAt: '2026-12-09T10:00:00.000Z', lastActivityAt: '2026-12-09T10:00:00.000Z',
      revision: 1, bindingGeneration: 0, lifecycle: { state: 'idle' }, runtimeSummary: ['opencode'],
      composerPreferences: { thinkingEffortByRuntime: {}, modelByRuntime: { opencode: 'google/gemini-x' } },
      roleId: 'writer',
      events: [{ kind: 'user-message', eventId: 'u1', turnId: 't1', sequence: 0, occurredAt: '2026-12-09T10:00:00.000Z', runtimeId: 'opencode', text: 'Draft it', mode: 'auto', attachments: [] }],
    } },
  } as never);
  const s = useAISidebarStore.getState();
  assert.equal(s.conversations[ID]?.roleId, 'writer', 'the restored chat is still Writer’s');
  assert.equal(s.lastChosenAgent, 'claude-code', 'its AI is not the last chosen');
  const restoreSelect = posted.filter((m) => (m as { type?: string }).type === 'ai-select-agent').pop() as { remember?: boolean } | undefined;
  assert.equal(restoreSelect?.remember, false, 'and the host is told not to remember it');
}

console.log('roleRuntime: ok');
