/**
 * #1322 / #1323: a turn whose step the person said no to, rendered for every runtime. The collapsed line never
 * counts the step as completed, and a turn with no words from the AI after the no has no empty "Done" under it.
 */
import assert from 'node:assert/strict';
import { decodeConversationRecordV1 } from '../../../../src/conversations/types';
import { projectConversation } from '../../../../src/conversations/protocol';
import { projectionToConversation } from './conversationProjection';
import { hydrateConversations, useAISidebarStore } from './store';
import type { AgentProgress } from './types';

const React = await import('react');
Object.assign(globalThis, { React });
const { renderToStaticMarkup } = await import('react-dom/server');
const { UnifiedConversationView } = await import('./UnifiedConversationView');

const id = '00000000-0000-4000-8000-000000000002';
const at = '2026-12-15T10:00:00.000Z';

function render() {
  // Zustand uses the initial snapshot for server rendering.
  Object.assign(useAISidebarStore.getInitialState(), useAISidebarStore.getState());
  return renderToStaticMarkup(React.createElement(UnifiedConversationView));
}

const no: AgentProgress = {
  type: 'tool_use', tool: 'Glob', message: 'ls articles', timestamp: 1,
  step: { id: 'ls', kind: 'folder', path: 'articles', status: 'declined' },
};
const ran: AgentProgress = {
  type: 'tool_use', tool: 'Bash', message: 'pwd', timestamp: 2,
  step: { id: 'pwd', kind: 'shell', command: 'pwd', status: 'completed' },
};

function hydrate(runtimeId: 'claude-code' | 'codex' | 'opencode' | 'gemini', activities: AgentProgress[], text: string) {
  const record = decodeConversationRecordV1({
    schemaVersion: 1, conversationId: id,
    scopeId: 'ps1-0000000000000000000000000000000000000000',
    scope: { kind: 'single-root', workspaceFileUri: null, folderUris: ['file:///project'] },
    title: 'List articles', identityColorSlot: 0, createdAt: at, lastActivityAt: at,
    revision: 1, bindingGeneration: 0, runtimeSummary: [runtimeId], composerPreferences: {},
    lifecycle: { state: 'working', activeTurnId: 'turn' },
    events: [{
      kind: 'user-message', eventId: 'user', turnId: 'turn', sequence: 0,
      occurredAt: at, runtimeId, text: 'Run ls articles', mode: 'agent', attachments: [],
    }],
  });
  const live = projectionToConversation(projectConversation(record));
  hydrateConversations([{ ...live,
    agentConversation: live.agentConversation.map((turn) => ({ ...turn, activities, isRunning: false, result: { text, filesModified: [] } })),
    codexConversation: live.codexConversation.map((turn) => ({
      ...turn, runtime: runtimeId === 'claude-code' ? undefined : runtimeId as 'codex' | 'opencode' | 'gemini',
      activities, streamingText: text, isRunning: false, result: { status: 'completed' },
    })),
  }], id);
  return render();
}

for (const runtimeId of ['gemini', 'codex', 'opencode', 'claude-code'] as const) {
  const claude = runtimeId === 'claude-code';

  // #1322: the refused step alone. Not "1 action completed".
  const silent = hydrate(runtimeId, [no], '');
  assert.doesNotMatch(silent, /actions? completed/, `${runtimeId}: a refused step is not completed`);
  assert.match(silent, claude ? /Activity \(1 step · you said no\)/ : /1 action · you said no/, `${runtimeId}: the summary says no`);
  // #1323: no words after the no, so no empty "Done" under the turn.
  assert.doesNotMatch(silent, />Done</, `${runtimeId}: no empty Done after a no`);

  // A mixed turn counts only the step that ran, and the AI's words keep the Done.
  const mixed = hydrate(runtimeId, [ran, no], "I didn't run it because you said no.");
  assert.match(mixed, claude ? /Activity \(2 steps · you said no to 1\)/ : /1 action completed · you said no to 1/, `${runtimeId}: mixed summary`);
  assert.match(mixed, /data-activity-state="done"/);
  assert.match(mixed, />Done</, `${runtimeId}: the AI answered, so Done stays`);

  // Nothing refused: unchanged.
  const plain = hydrate(runtimeId, [ran], '');
  if (!claude) assert.match(plain, /1 action completed/);
  assert.match(plain, />Done</, `${runtimeId}: a turn with no refused step keeps its Done`);
}

console.log('Said-no turns: never counted as completed, no empty Done, for all four runtimes.');
