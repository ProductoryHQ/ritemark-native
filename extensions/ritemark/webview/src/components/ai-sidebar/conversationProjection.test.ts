import assert from 'node:assert/strict';
import { GEMINI_MODEL_IDS, toOpenCodeModelId } from '../../../../src/ai/modelConfig';
import type { ConversationProjectionV1 } from '../../../../src/conversations/protocol';
import { projectionToConversation, reconciledOpenCodeModel, reconcileRestoredModels, type RestoreCatalogs } from './conversationProjection';

const GOOGLE_NEON = toOpenCodeModelId('google', GEMINI_MODEL_IDS.NEON_4);
const GOOGLE_ARGON = toOpenCodeModelId('google', GEMINI_MODEL_IDS.ARGON_4);

const projection: ConversationProjectionV1 = {
  schemaVersion: 1,
  conversationId: '00000000-0000-4000-8000-000000000001',
  scopeId: 'ps1-0000000000000000000000000000000000000000',
  scope: { kind: 'single-root', workspaceFileUri: null, folderUris: ['file:///project'] },
  title: 'Visible title',
  identityColorSlot: 0,
  createdAt: '2026-08-23T10:00:00.000Z',
  lastActivityAt: '2026-08-23T10:03:00.000Z',
  revision: 3,
  bindingGeneration: 0,
  lifecycle: { state: 'idle' },
  runtimeSummary: ['codex'],
  composerPreferences: { thinkingEffortByRuntime: { codex: 'high' } },
  events: [
    {
      kind: 'user-message', eventId: 'user-1', turnId: 'turn-1', sequence: 0,
      occurredAt: '2026-08-23T10:00:00.000Z', runtimeId: 'codex',
      text: 'Visible user request', mode: 'plan', attachments: [],
    },
    {
      kind: 'assistant-message', eventId: 'assistant-1', turnId: 'turn-1', sequence: 1,
      occurredAt: '2026-08-23T10:01:00.000Z', runtimeId: 'codex',
      content: 'Proposed plan', terminalStatus: 'completed',
    },
    {
      kind: 'assistant-message', eventId: 'assistant-2', turnId: 'turn-1', sequence: 2,
      occurredAt: '2026-08-23T10:03:00.000Z', runtimeId: 'codex',
      content: 'Implemented result', terminalStatus: 'completed',
    },
    {
      kind: 'boundary', eventId: 'boundary-1', turnId: 'turn-1', sequence: 3,
      occurredAt: '2026-08-23T10:03:01.000Z', runtimeId: 'codex',
      boundaryKind: 'context-restored',
      message: 'Continuing with Codex. Previous messages were included as context.',
    },
  ],
};

const restored = projectionToConversation(projection);
assert.equal(restored.codexConversation.length, 1);
assert.equal(restored.codexConversation[0].userPrompt, 'Visible user request');
assert.equal(restored.codexConversation[0].streamingText, 'Proposed plan\n\nImplemented result');
assert.equal(restored.codexConversation[0].result?.status, 'completed');
assert.deepEqual(restored.transcriptBoundaries, [{
  id: 'boundary-1',
  turnId: 'turn-1',
  runtimeId: 'codex',
  timestamp: Date.parse('2026-08-23T10:03:01.000Z'),
  message: 'Continuing with Codex. Previous messages were included as context.',
}]);

const authProjection = structuredClone(projection);
authProjection.revision += 2;
authProjection.lifecycle = { state: 'interrupted', turnId: 'turn-auth', reason: 'failed' };
authProjection.runtimeSummary.push('claude-code');
authProjection.events.push(
  {
    kind: 'user-message', eventId: 'user-auth', turnId: 'turn-auth', sequence: 4,
    occurredAt: '2026-08-23T10:04:00.000Z', runtimeId: 'claude-code',
    text: 'Continue with Claude', mode: 'agent', attachments: [],
  },
  {
    kind: 'boundary', eventId: 'boundary-auth', turnId: 'turn-auth', sequence: 5,
    occurredAt: '2026-08-23T10:04:01.000Z', runtimeId: 'claude-code',
    boundaryKind: 'failed',
    message: 'Claude did not accept your API key. Update it in AI Settings, then resend your message.',
    failureKind: 'api-key-authentication',
  },
);
const restoredAuth = projectionToConversation(authProjection);
const restoredAuthTurn = restoredAuth.agentConversation[restoredAuth.agentConversation.length - 1];
assert.equal(restoredAuthTurn?.result?.failureKind, 'api-key-authentication');
assert.equal(
  restoredAuthTurn?.result?.error,
  'Claude did not accept your API key. Update it in AI Settings, then resend your message.',
  'reload restores the friendly error and API-key recovery category from the canonical boundary',
);

// Sprint 136 (#488): a restored Claude turn keeps its working time, and an
// older record without one gets no metrics, so the status line says "Done".
const timedProjection = structuredClone(projection);
timedProjection.runtimeSummary = ['claude-code'];
timedProjection.events = [
  {
    kind: 'user-message', eventId: 'user-t1', turnId: 'turn-t1', sequence: 0,
    occurredAt: '2026-08-23T10:00:00.000Z', runtimeId: 'claude-code',
    text: 'Sum up the brief', mode: 'agent', attachments: [],
  },
  {
    kind: 'assistant-message', eventId: 'assistant-t1', turnId: 'turn-t1', sequence: 1,
    occurredAt: '2026-08-23T10:00:30.000Z', runtimeId: 'claude-code',
    content: 'The brief asks for four modules.', terminalStatus: 'completed', activeDurationMs: 8000,
  },
  {
    kind: 'user-message', eventId: 'user-t2', turnId: 'turn-t2', sequence: 2,
    occurredAt: '2026-08-23T10:01:00.000Z', runtimeId: 'claude-code',
    text: 'And the budget?', mode: 'agent', attachments: [],
  },
  {
    kind: 'assistant-message', eventId: 'assistant-t2', turnId: 'turn-t2', sequence: 3,
    occurredAt: '2026-08-23T10:01:20.000Z', runtimeId: 'claude-code',
    content: 'It is in Budget.csv.', terminalStatus: 'completed',
  },
];
const timed = projectionToConversation(timedProjection);
assert.equal(timed.agentConversation[0].result?.metrics?.durationMs, 8000, 'the saved working time comes back');
assert.equal(timed.agentConversation[1].result?.metrics, undefined, 'no saved time: no metrics, never a zero');

// Sprint 139 (#376, S21): a restored failed turn says the same sentence and draws the same card.
const failedProjection = structuredClone(projection);
failedProjection.lifecycle = { state: 'interrupted', turnId: 'turn-model', reason: 'failed' };
failedProjection.runtimeSummary = ['codex', 'claude-code'];
failedProjection.events.push(
  {
    kind: 'user-message', eventId: 'user-model', turnId: 'turn-model', sequence: 4,
    occurredAt: '2026-08-23T10:05:00.000Z', runtimeId: 'codex', text: 'Again', mode: 'agent', attachments: [],
  },
  {
    kind: 'boundary', eventId: 'boundary-model', turnId: 'turn-model', sequence: 5,
    occurredAt: '2026-08-23T10:05:01.000Z', runtimeId: 'codex', boundaryKind: 'failed',
    message: "ChatGPT couldn't use GPT-6.1 Sol. It isn't available in Ritemark right now.",
    errorKind: 'model', errorDetail: { model: 'gpt-6.1-sol' },
  },
  {
    kind: 'user-message', eventId: 'user-net', turnId: 'turn-net', sequence: 6,
    occurredAt: '2026-08-23T10:06:00.000Z', runtimeId: 'claude-code', text: 'Hi', mode: 'agent', attachments: [],
  },
  {
    kind: 'boundary', eventId: 'boundary-net', turnId: 'turn-net', sequence: 7,
    occurredAt: '2026-08-23T10:06:01.000Z', runtimeId: 'claude-code', boundaryKind: 'failed',
    message: "Ritemark couldn't reach Claude. Check your connection, then send your message again.", errorKind: 'network',
  },
);
const restoredFailed = projectionToConversation(failedProjection);
assert.deepEqual(restoredFailed.codexConversation[1].result, {
  status: 'failed',
  error: "ChatGPT couldn't use GPT-6.1 Sol. It isn't available in Ritemark right now.",
  errorKind: 'model',
  errorDetail: { model: 'gpt-6.1-sol' },
}, "ChatGPT's restored failure keeps its sentence and card (2.0 restored only the status)");
assert.equal(restoredFailed.agentConversation[0].result?.errorKind, 'network');
assert.equal(restoredFailed.codexConversation[0].result?.error, undefined, 'a completed turn carries no failure');

// A chat saved by 2.0 kept ChatGPT's raw envelope: restored, it is unwrapped, never JSON (review finding).
const twoZeroFailure = structuredClone(projection);
twoZeroFailure.events.push(
  {
    kind: 'user-message', eventId: 'user-old', turnId: 'turn-old', sequence: 4,
    occurredAt: '2026-08-23T10:05:00.000Z', runtimeId: 'codex', text: 'Old', mode: 'agent', attachments: [],
  },
  {
    kind: 'boundary', eventId: 'boundary-old', turnId: 'turn-old', sequence: 5,
    occurredAt: '2026-08-23T10:05:01.000Z', runtimeId: 'codex', boundaryKind: 'failed',
    message: '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-6.1-sol\' model is not supported when using Codex with a ChatGPT account."}}',
  },
);
const restoredTwoZero = projectionToConversation(twoZeroFailure);
assert.equal(
  restoredTwoZero.codexConversation[1].result?.error,
  "The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account.",
);
assert.equal(restoredTwoZero.codexConversation[1].result?.errorKind, undefined, 'no kind is invented for an old record');

// A turn the person stopped comes back as a stop, for every AI (Sprint 140's QA found ChatGPT's read Failed).
const stoppedProjection = structuredClone(projection);
stoppedProjection.runtimeSummary = ['codex', 'claude-code'];
stoppedProjection.events.push(
  { kind: 'user-message', eventId: 'u-s1', turnId: 't-s1', sequence: 4, occurredAt: '2026-08-23T10:07:00.000Z', runtimeId: 'codex', text: 'Stop me', mode: 'agent', attachments: [] },
  { kind: 'boundary', eventId: 'b-s1', turnId: 't-s1', sequence: 5, occurredAt: '2026-08-23T10:07:01.000Z', runtimeId: 'codex', boundaryKind: 'cancelled', message: 'The turn was cancelled.' },
  { kind: 'user-message', eventId: 'u-s2', turnId: 't-s2', sequence: 6, occurredAt: '2026-08-23T10:08:00.000Z', runtimeId: 'claude-code', text: 'Stop me too', mode: 'agent', attachments: [] },
  { kind: 'boundary', eventId: 'b-s2', turnId: 't-s2', sequence: 7, occurredAt: '2026-08-23T10:08:01.000Z', runtimeId: 'claude-code', boundaryKind: 'cancelled', message: 'The turn was cancelled.' },
);
const restoredStops = projectionToConversation(stoppedProjection);
assert.equal(restoredStops.codexConversation[1].result?.status, 'cancelled');
assert.equal(restoredStops.codexConversation[1].result?.error, undefined, 'a stop carries no failure sentence');
assert.equal(restoredStops.agentConversation[0].result?.stopped, true);
assert.equal(restoredStops.agentConversation[0].result?.error, undefined);

// Sprint 139 (#417, R6): a chat comes back on its own model, not the open chat's (S33–S36).
const openChat = projectionToConversation(projection);
openChat.selectedModel = 'claude-opus-5-5';
openChat.codexSelectedModel = 'gpt-5.6-sol';
openChat.opencodeSelectedModel = 'opencode:openai/gpt-5.6';
const savedModelProjection = structuredClone(projection);
savedModelProjection.composerPreferences = {
  thinkingEffortByRuntime: {},
  modelByRuntime: { codex: 'gpt-6-luna', opencode: GOOGLE_NEON },
};
const ownModel = projectionToConversation(savedModelProjection, openChat);
assert.equal(ownModel.codexSelectedModel, 'gpt-6-luna', "the older chat shows its own model, not the open chat's (S36)");
assert.equal(ownModel.opencodeSelectedModel, `opencode:${GOOGLE_NEON}`);
assert.equal(ownModel.selectedModel, 'claude-opus-5-5', 'an AI the chat never used keeps the current pick');
assert.equal(ownModel.pendingRuntime.modelId, 'gpt-6-luna', 'the composer runs the model its button shows');
const fromTwoZero = projectionToConversation(projection, openChat);
assert.equal(fromTwoZero.codexSelectedModel, 'gpt-5.6-sol', 'a chat saved by 2.0 behaves as before (S39)');

const catalogs: RestoreCatalogs = {
  claude: [{ id: 'claude-sonnet-5', label: 'Sonnet 5', description: '' }, { id: 'claude-opus-5-5', label: 'Opus 5.5', description: '' }],
  claudeDefault: 'claude-sonnet-5',
  codex: [{ id: 'gpt-6-luna', label: 'GPT-6 Luna', description: '' }, { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', description: '', isDefault: true }],
  opencodeEnabled: true,
  acpProviders: { google: true, openai: false, anthropic: false, openrouter: false },
  byok: { google: [{ id: GEMINI_MODEL_IDS.NEON_4, label: 'Gemini 4 Neon', description: '' }, { id: GEMINI_MODEL_IDS.ARGON_4, label: 'Gemini 4 Argon', description: '', hidden: true }] },
};
const kept = reconcileRestoredModels(ownModel, catalogs);
assert.equal(kept.codexSelectedModel, 'gpt-6-luna', 'a saved model the catalog offers is kept');
assert.equal(kept.opencodeSelectedModel, `opencode:${GOOGLE_NEON}`);
const retired = structuredClone(ownModel);
retired.codexSelectedModel = 'gpt-5.5-retired';
retired.pendingRuntime = { ...retired.pendingRuntime, modelId: 'gpt-5.5-retired' };
retired.opencodeSelectedModel = 'opencode:google/gemini-2-old';
const fellBack = reconcileRestoredModels(retired, catalogs);
assert.equal(fellBack.codexSelectedModel, 'gpt-5.6-sol', "a model no longer offered falls back to the catalog's default (S38)");
assert.equal(fellBack.pendingRuntime.modelId, 'gpt-5.6-sol');
assert.equal(fellBack.opencodeSelectedModel, `opencode:${GOOGLE_NEON}`);
assert.equal(reconcileRestoredModels(retired, { ...catalogs, claude: [] }), retired, 'before the catalog arrives, nothing changes');
// The bootstrap's rule for OpenCode is the same one. Hidden saved picks still resolve.
assert.equal(reconciledOpenCodeModel(`opencode:${GOOGLE_ARGON}`, catalogs), `opencode:${GOOGLE_ARGON}`);
assert.equal(reconciledOpenCodeModel(`opencode:${GOOGLE_NEON}`, catalogs), `opencode:${GOOGLE_NEON}`, 'offered: kept');
assert.equal(reconciledOpenCodeModel('opencode:google/gemini-2-old', catalogs), `opencode:${GOOGLE_NEON}`, 'retired: the first configured');
assert.equal(reconciledOpenCodeModel('', catalogs), `opencode:${GOOGLE_NEON}`, 'none yet: the first configured');
assert.equal(reconciledOpenCodeModel('opencode:google/gemini-2-old', { opencodeEnabled: true, acpProviders: undefined, byok: undefined }),
  'opencode:google/gemini-2-old', 'no OpenCode catalog yet: kept');

// Review of #1262: a role's chat stays the role's when the host sends it back (History, a restart).
assert.equal(projectionToConversation({ ...projection, roleId: 'writer' }).roleId, 'writer');
assert.equal(projectionToConversation(projection).roleId, undefined);

console.log('conversationProjection.test.ts: all tests passed');
