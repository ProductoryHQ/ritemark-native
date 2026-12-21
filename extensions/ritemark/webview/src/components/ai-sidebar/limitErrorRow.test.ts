/**
 * #1322 follow-up: under a limit card, the provider's raw error is not kept as a row under "What OpenCode said".
 * Real steps stay, and a failure that isn't a limit keeps its error row.
 */
import assert from 'node:assert/strict';
import { decodeConversationRecordV1 } from '../../../../src/conversations/types';
import { projectConversation } from '../../../../src/conversations/protocol';
import { projectionToConversation } from './conversationProjection';
import { hydrateConversations, useAISidebarStore } from './store';
import type { AgentProgress, CodexConversationTurn } from './types';

const React = await import('react');
Object.assign(globalThis, { React });
const { renderToStaticMarkup } = await import('react-dom/server');
const { UnifiedConversationView } = await import('./UnifiedConversationView');
const { turnActivities } = await import('./CodexView');

const id = '00000000-0000-4000-8000-000000000003';
const at = '2026-12-21T10:00:00.000Z';
const raw = 'Internal error: You exceeded your current quota, please check your plan and billing details.';
const step: AgentProgress = {
  type: 'tool_use', tool: 'read', message: 'read', timestamp: 1,
  step: { id: 'r1', kind: 'read', path: '/ws/chapter-2.md', status: 'completed' },
};
const error: AgentProgress = { type: 'error', message: raw, timestamp: 2 };

function hydrate(result: CodexConversationTurn['result']) {
  const record = decodeConversationRecordV1({
    schemaVersion: 1, conversationId: id,
    scopeId: 'ps1-0000000000000000000000000000000000000000',
    scope: { kind: 'single-root', workspaceFileUri: null, folderUris: ['file:///ws'] },
    title: 'Check the chapter', identityColorSlot: 0, createdAt: at, lastActivityAt: at,
    revision: 1, bindingGeneration: 0, runtimeSummary: ['opencode'], composerPreferences: {},
    lifecycle: { state: 'working', activeTurnId: 'turn' },
    events: [{
      kind: 'user-message', eventId: 'user', turnId: 'turn', sequence: 0,
      occurredAt: at, runtimeId: 'opencode', text: 'Check the chapter', mode: 'agent', attachments: [],
    }],
  });
  const live = projectionToConversation(projectConversation(record));
  hydrateConversations([{ ...live,
    codexConversation: live.codexConversation.map((turn) => ({
      ...turn, runtime: 'opencode' as const, activities: [step, error], streamingText: '', isRunning: false, result,
    })),
  }], id);
  Object.assign(useAISidebarStore.getInitialState(), useAISidebarStore.getState());
  return renderToStaticMarkup(React.createElement(UnifiedConversationView));
}

// The view's rows: under a limit card the raw error goes, the real step stays.
const limit = { status: 'failed', error: raw, errorKind: 'limit' as const };
assert.deepEqual(turnActivities({ activities: [step, error], result: limit }), [step]);
assert.deepEqual(turnActivities({ activities: [step, error], result: { status: 'failed', error: raw, errorKind: 'provider' } }), [step, error], 'another failure keeps its error row');
assert.deepEqual(turnActivities({ activities: [step, error], result: { status: 'failed', error: raw } }), [step, error]);
assert.deepEqual(turnActivities({ activities: [step, error], result: { status: 'completed', errorKind: 'limit' } }), [step, error], 'no failure, no card');

// Rendered: no "What OpenCode said" fold under the limit card; the step's line stays.
const limitMarkup = hydrate(limit);
assert.doesNotMatch(limitMarkup, /What OpenCode said/, 'no raw quota row under a limit card');
assert.match(limitMarkup, /Read 1 Word document|1 action completed|Read chapter-2\.md/, 'the real step stays');
const providerMarkup = hydrate({ status: 'failed', error: raw, errorKind: 'provider' });
assert.match(providerMarkup, /What OpenCode said/, 'a failure that is not a limit keeps its error row');

console.log('Limit card: no raw provider error row under it; other failures keep theirs.');
