import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { CODEX_MODEL_IDS } from '../../../../src/ai/modelConfig';
import { AGENTS, type AgentId } from '../../../../src/agent/types';
import { RUNTIME_CAPABILITIES } from '../../../../src/runtime/capabilities';
import { useAISidebarStore, hydrateConversations, selectActiveConversation } from './store';
import {
  createConversationState,
  isRuntimeHandoff,
  type ConversationState,
} from './conversationState';
import { resolveAIIdentity } from './aiDisclosure';
import { vscode } from '../../lib/vscode';
import type { AgentConversationTurn, CodexConversationTurn, ExtensionMessage } from './types';

const initialState = useAISidebarStore.getState();

function resetStore(): void {
  useAISidebarStore.setState(initialState, true);
}

/**
 * Sprint 99: conversation state lives in `conversations[id]`, not in top-level
 * store fields. Seed through the conversation map — writing the flat mirror
 * fields directly no longer reaches the source of truth.
 */
function seedActiveConversation(partial: Partial<ConversationState> = {}): string {
  const conversation = createConversationState('conv-active', partial);
  hydrateConversations([conversation], conversation.id);
  return conversation.id;
}

test('editing an online role loads its real fields before opening the sheet', () => {
  const posted: Array<{ type: string; requestId: string; roleId: string }> = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = message => { posted.push(message as typeof posted[number]); };
  try {
    const role = { id: 'writer', name: 'writer', serves: '', face: '', startsWithSkills: [], never: '', body: '', notesCount: 0, notesTruncated: false };
    const state = useAISidebarStore.getState();
    state.handleExtensionMessage({ type: 'roles/list', roles: [{ ...role, cloudOnly: true }], unreadable: [], skills: [] });
    state.openRoleSheet({ mode: 'edit', roleId: role.id });
    assert.equal(useAISidebarStore.getState().roleSheet, null);
    assert.deepEqual(posted.map(({ type, roleId }) => [type, roleId]), [['roles/load', role.id]]);
    const loaded = { ...role, name: 'Writer', body: 'Write the actual brief.' };
    state.handleExtensionMessage({ type: 'roles/loaded', requestId: posted[0].requestId, role: loaded });
    assert.deepEqual(useAISidebarStore.getState().roleSheet, { mode: 'edit', roleId: role.id });
    assert.deepEqual(useAISidebarStore.getState().teamRoles, [loaded]);
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
});

function makeCodexTurn(overrides: Partial<CodexConversationTurn> = {}): CodexConversationTurn {
  return {
    id: 'codex-turn-1',
    userPrompt: 'Do the task',
    streamingText: '',
    activities: [],
    planText: '',
    planSteps: [],
    planHandled: false,
    isRunning: false,
    timestamp: 1,
    executionContinuation: false,
    requiresPlanReview: false,
    ...overrides,
  };
}

function makeAgentTurn(overrides: Partial<AgentConversationTurn> = {}): AgentConversationTurn {
  return {
    id: 'agent-turn-1',
    userPrompt: 'Do the task',
    activities: [],
    isRunning: false,
    isPlan: false,
    planHandled: false,
    timestamp: 1,
    ...overrides,
  };
}

// ── setPendingRuntime ──────────────────────────────────────────────────────────

function testSetPendingRuntimeMergesPartialUpdate() {
  try {
    seedActiveConversation({
      pendingRuntime: { runtimeId: 'claude-code', modelId: 'claude-sonnet-4-5', mode: 'ask' },
    });

    useAISidebarStore.getState().setPendingRuntime({ runtimeId: 'codex' });

    const { pendingRuntime } = selectActiveConversation(useAISidebarStore.getState());
    assert.equal(pendingRuntime.runtimeId, 'codex', 'runtimeId should update');
    assert.equal(pendingRuntime.modelId, 'claude-sonnet-4-5', 'modelId should be preserved');
    assert.equal(pendingRuntime.mode, 'ask', 'mode should be preserved');
  } finally {
    resetStore();
  }
}

function testSetPendingRuntimeModeOnly() {
  try {
    seedActiveConversation({
      pendingRuntime: { runtimeId: 'codex', modelId: 'o4-mini', mode: 'auto' },
    });

    useAISidebarStore.getState().setPendingRuntime({ mode: 'plan' });

    const { pendingRuntime } = selectActiveConversation(useAISidebarStore.getState());
    assert.equal(pendingRuntime.runtimeId, 'codex', 'runtimeId should be preserved');
    assert.equal(pendingRuntime.modelId, 'o4-mini', 'modelId should be preserved');
    assert.equal(pendingRuntime.mode, 'plan', 'mode should update');
  } finally {
    resetStore();
  }
}

// ── cancelRequest routing ──────────────────────────────────────────────────────

function testCancelRequestRoutesToCodexWhenCodexIsRunning() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };

  try {
    seedActiveConversation({
      selectedAgent: 'codex',
      codexConversation: [makeCodexTurn({ isRunning: true })],
      agentConversation: [],
    });

    useAISidebarStore.getState().cancelRequest();

    assert.ok(
      posted.some((m) => typeof m === 'object' && m !== null && 'type' in m && (m as { type: string; agentId?: string }).type === 'agent-cancel' && (m as { type: string; agentId?: string }).agentId === 'codex'),
      'cancelRequest must send agent-cancel with agentId=codex when Codex has a running turn'
    );
    assert.ok(
      !posted.some((m) => typeof m === 'object' && m !== null && 'type' in m && (m as { type: string; agentId?: string }).type === 'agent-cancel' && (m as { type: string; agentId?: string }).agentId === 'claude-code'),
      'cancelRequest must not send agent-cancel with agentId=claude-code when only Codex is running'
    );
    const { codexConversation } = selectActiveConversation(useAISidebarStore.getState());
    assert.equal(codexConversation[0].isRunning, false, 'cancelled Codex turn must be marked not running');
    assert.equal(codexConversation[0].result?.error, 'Cancelled by user');
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testCancelRequestRoutesToClaudeWhenClaudeIsRunning() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };

  try {
    seedActiveConversation({
      agentConversation: [makeAgentTurn({ isRunning: true })],
      codexConversation: [],
    });

    useAISidebarStore.getState().cancelRequest();

    assert.ok(
      posted.some((m) => typeof m === 'object' && m !== null && 'type' in m && (m as { type: string; agentId?: string }).type === 'agent-cancel' && (m as { type: string; agentId?: string }).agentId === 'claude-code'),
      'cancelRequest must send agent-cancel with agentId=claude-code when Claude has a running turn'
    );
    assert.ok(
      !posted.some((m) => typeof m === 'object' && m !== null && 'type' in m && (m as { type: string; agentId?: string }).type === 'agent-cancel' && (m as { type: string; agentId?: string }).agentId === 'codex'),
      'cancelRequest must not send agent-cancel with agentId=codex when only Claude is running'
    );
    const { agentConversation } = selectActiveConversation(useAISidebarStore.getState());
    assert.equal(agentConversation[0].isRunning, false, 'cancelled Claude turn must be marked not running');
    assert.equal(agentConversation[0].result?.error, 'Cancelled by user');
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testCancelRequestPrefersCodexWhenBothRuntimesHaveRunningTurns() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };

  try {
    seedActiveConversation({
      selectedAgent: 'codex',
      codexConversation: [makeCodexTurn({ isRunning: true })],
      agentConversation: [makeAgentTurn({ isRunning: true })],
    });

    useAISidebarStore.getState().cancelRequest();

    assert.ok(
      posted.some((m) => typeof m === 'object' && m !== null && 'type' in m && (m as { type: string; agentId?: string }).type === 'agent-cancel' && (m as { type: string; agentId?: string }).agentId === 'codex'),
      'cancelRequest must target Codex first when both runtimes have running turns'
    );
    assert.ok(
      !posted.some((m) => typeof m === 'object' && m !== null && 'type' in m && (m as { type: string; agentId?: string }).type === 'agent-cancel' && (m as { type: string; agentId?: string }).agentId === 'claude-code'),
      'cancelRequest must not double-cancel Claude when Codex is already targeted'
    );
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testCancelRequestIsNoOpWhenNeitherRuntimeIsRunning() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };

  try {
    seedActiveConversation({
      codexConversation: [makeCodexTurn({ isRunning: false })],
      agentConversation: [makeAgentTurn({ isRunning: false })],
    });

    useAISidebarStore.getState().cancelRequest();

    assert.ok(
      !posted.some((m) => typeof m === 'object' && m !== null && 'type' in m && (m as { type: string }).type === 'agent-cancel'),
      'cancelRequest must not send agent-cancel when neither runtime is running'
    );
    assert.equal(posted.length, 0, 'cancelRequest must post no messages when neither runtime is running');
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

// ── cross-runtime handoff (OpenCode was the odd one out) ────────────────────────

function testCrossRuntimeChangeIsAnImmediateHandoffForNonEmptyConversation() {
  const nonEmpty = createConversationState('non-empty', {
    pendingRuntime: { runtimeId: 'claude-code', modelId: '', mode: 'auto' },
    agentConversation: [makeAgentTurn()],
  });
  assert.equal(isRuntimeHandoff(nonEmpty, 'opencode'), true);
  assert.equal(isRuntimeHandoff(nonEmpty, 'claude-code'), false);

  const empty = createConversationState('empty', {
    pendingRuntime: { runtimeId: 'claude-code', modelId: '', mode: 'auto' },
  });
  assert.equal(isRuntimeHandoff(empty, 'codex'), false);
}

function testTranscriptRestorationUsesDurableBoundaryInsteadOfBanner() {
  try {
    seedActiveConversation();
    useAISidebarStore.getState().handleExtensionMessage({
      type: 'conversation/continuation-state',
      conversationId: 'conv-active',
      turnId: 'turn-2',
      runtimeId: 'codex',
      state: {
        mode: 'transcript-restored',
        truncated: true,
        unansweredPriorRequest: true,
      },
    });

    assert.equal(
      selectActiveConversation(useAISidebarStore.getState()).continuationNotice,
      null,
      'transcript restoration is disclosed only by the durable inline boundary',
    );
    assert.deepEqual(
      selectActiveConversation(useAISidebarStore.getState()).transcriptBoundaries.map(({ turnId, runtimeId, message }) => ({ turnId, runtimeId, message })),
      [{
        turnId: 'turn-2',
        runtimeId: 'codex',
        message: "ChatGPT started over and doesn't see some older messages in this chat.",
      }],
      'same-runtime fallback says only what was not carried over, never "Continuing with" nor the unanswered line (#1321)',
    );

    // #1321: the history was carried over in full: no line at all.
    useAISidebarStore.getState().handleExtensionMessage({
      type: 'conversation/continuation-state',
      conversationId: 'conv-active',
      turnId: 'turn-3',
      runtimeId: 'gemini',
      state: { mode: 'transcript-restored', truncated: false, unansweredPriorRequest: true },
    });
    assert.equal(
      selectActiveConversation(useAISidebarStore.getState()).transcriptBoundaries.some(({ turnId }) => turnId === 'turn-3'),
      false,
      "Gemini's restart with the history carried over stays quiet",
    );

    useAISidebarStore.getState().handleExtensionMessage({
      type: 'conversation/continuation-state',
      conversationId: 'conv-active',
      runtimeId: 'codex',
      state: { mode: 'context-unavailable' },
    });
    assert.deepEqual(selectActiveConversation(useAISidebarStore.getState()).continuationNotice, {
      mode: 'context-unavailable',
      runtimeId: 'codex',
      truncated: false,
      unansweredPriorRequest: false,
    });
    useAISidebarStore.getState().dismissContinuationNotice('conv-active');
    assert.equal(selectActiveConversation(useAISidebarStore.getState()).continuationNotice, null);
  } finally {
    resetStore();
  }
}

function testPersonMadeSwitchKeepsContinuingLine() {
  try {
    // #1321: the person's own switch marked the turn (withRuntimeSwitchBoundary); the adapter's report keeps the line.
    seedActiveConversation({
      transcriptBoundaries: [{
        id: 'runtime-switch-turn-9',
        turnId: 'turn-9',
        runtimeId: 'gemini',
        timestamp: 1,
        message: 'Continuing with Gemini. Previous messages were included as context.',
      }],
    });
    useAISidebarStore.getState().handleExtensionMessage({
      type: 'conversation/continuation-state',
      conversationId: 'conv-active',
      turnId: 'turn-9',
      runtimeId: 'gemini',
      state: { mode: 'transcript-restored', truncated: false, unansweredPriorRequest: false },
    });
    assert.deepEqual(
      selectActiveConversation(useAISidebarStore.getState()).transcriptBoundaries.map(({ turnId, message }) => ({ turnId, message })),
      [{ turnId: 'turn-9', message: 'Continuing with Gemini. Previous messages were included as context.' }],
      'a switch the person made keeps one "Continuing with" line',
    );
  } finally {
    resetStore();
  }
}

function testFailedRuntimeCanBeStoppedAndHandedToAnotherAgent() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    seedActiveConversation({
      selectedAgent: 'codex',
      pendingRuntime: { runtimeId: 'codex', modelId: 'gpt-5.6-codex', mode: 'auto' },
      selectedModel: 'claude-opus-4-1',
      codexConversation: [makeCodexTurn({
        id: 'unanswered-codex-turn',
        userPrompt: 'Complete the Credit24 task',
        isRunning: true,
      })],
    });

    // The confirmation action stops the old runtime before applying the new
    // selection, so the composer does not queue behind a runtime that is down.
    useAISidebarStore.getState().cancelRequest();
    useAISidebarStore.getState().selectAgent('claude-code');
    useAISidebarStore.getState().setPendingRuntime({ runtimeId: 'claude-code', modelId: 'claude-opus-4-1' });
    useAISidebarStore.getState().sendAgentMessage('Solve it yourself');

    assert.ok(posted.some((message) => (
      typeof message === 'object' && message !== null
      && (message as { type?: string }).type === 'agent-cancel'
      && (message as { agentId?: string }).agentId === 'codex'
    )), 'handoff stops the unresponsive runtime');
    assert.ok(posted.some((message) => (
      typeof message === 'object' && message !== null
      && (message as { type?: string }).type === 'agent-execute'
      && (message as { agentId?: string; prompt?: string }).agentId === 'claude-code'
      && (message as { prompt?: string }).prompt === 'Solve it yourself'
    )), 'the new instruction is dispatched once to the selected runtime');
    const active = selectActiveConversation(useAISidebarStore.getState());
    const latestAgentTurn = active.agentConversation[active.agentConversation.length - 1];
    assert.equal(active.codexConversation[0].isRunning, false);
    assert.equal(latestAgentTurn?.userPrompt, 'Solve it yourself');
    assert.equal(latestAgentTurn?.isRunning, true);
    assert.deepEqual(active.transcriptBoundaries.map(({ turnId, runtimeId, message }) => ({ turnId, runtimeId, message })), [{
      turnId: latestAgentTurn.id,
      runtimeId: 'claude-code',
      message: 'Continuing with Claude. Previous messages were included as context.',
    }], 'the handoff disclosure appears immediately with the newly sent user turn');
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testOpenCodeLeavesCanonicalHandoffContextToHost() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };

  try {
    // A conversation where Claude answered first, then the user switches to OpenCode.
    seedActiveConversation({
      opencodeSelectedModel: 'opencode:openrouter/some-model',
      pendingRuntime: { runtimeId: 'opencode', modelId: 'opencode:openrouter/some-model', mode: 'auto' },
      agentConversation: [makeAgentTurn({
        userPrompt: 'Summarise the README',
        result: { text: 'The README describes a markdown editor.', filesModified: [], metrics: { durationMs: 0, costUsd: null, model: null } },
        timestamp: 1,
      })],
      codexConversation: [],
    });

    useAISidebarStore.getState().sendOpenCodeMessage('and what would you do?');

    const exec = posted.find((m): m is { type: string; agentId: string; prompt: string } =>
      typeof m === 'object' && m !== null && (m as { type?: string }).type === 'agent-execute'
      && (m as { agentId?: string }).agentId === 'opencode');
    assert.ok(exec, 'sendOpenCodeMessage must post an agent-execute for opencode');
    assert.equal(exec!.prompt, 'and what would you do?',
      'the webview must send the current request once and leave canonical transcript framing to the host');
    assert.doesNotMatch(exec!.prompt, /markdown editor|handled by Claude/i,
      'the removed webview preamble must not duplicate the host continuation pack');

    // The chat bubble shows the raw prompt, not the wrapped one.
    const { codexConversation } = selectActiveConversation(useAISidebarStore.getState());
    assert.equal(codexConversation[codexConversation.length - 1].userPrompt, 'and what would you do?',
      'the visible bubble must show the raw prompt, not the handoff wrapper');
    assert.equal(
      selectActiveConversation(useAISidebarStore.getState()).transcriptBoundaries[0]?.message,
      'Continuing with OpenCode. Previous messages were included as context.',
      'the runtime switch boundary must render immediately rather than waiting for a reload',
    );
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testOpenCodeTransmitsAttachmentsAndHonoursActiveFileRemoval() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };

  try {
    seedActiveConversation({
      opencodeSelectedModel: 'opencode:anthropic/claude-sonnet-5',
      pendingRuntime: { runtimeId: 'opencode', modelId: 'anthropic/claude-sonnet-5', mode: 'ask' },
    });
    useAISidebarStore.setState({ activeFilePath: '/workspace/private-notes.md' });

    const attachment = {
      id: 'attachment-1',
      kind: 'text' as const,
      name: 'brief.md',
      data: '# Brief',
      mediaType: 'text/markdown',
    };
    useAISidebarStore.getState().sendOpenCodeMessage(
      'Review the attached brief',
      [attachment],
      { skipActiveFile: true },
    );

    const exec = posted.find((message): message is {
      type: string;
      agentId: string;
      skipActiveFile?: boolean;
      attachments?: typeof attachment[];
    } => typeof message === 'object' && message !== null
      && (message as { type?: string }).type === 'agent-execute'
      && (message as { agentId?: string }).agentId === 'opencode');
    assert.ok(exec, 'OpenCode must post an agent-execute message');
    assert.equal(exec.skipActiveFile, true, 'dismissed active-file context must reach the host');
    assert.deepEqual(exec.attachments, [attachment], 'OpenCode attachments must reach the runtime payload');

    const { codexConversation } = selectActiveConversation(useAISidebarStore.getState());
    const turn = codexConversation[codexConversation.length - 1];
    assert.equal(turn.activeFilePath, undefined, 'dismissed active file must not appear in the visible turn metadata');
    assert.deepEqual(turn.attachments, [attachment], 'the visible OpenCode turn must retain attachment metadata');
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testSelectingCodexEmitsOnlyTheSelectionIntent() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    seedActiveConversation({ selectedAgent: 'claude-code' });
    useAISidebarStore.getState().selectAgent('codex');

    assert.deepEqual(posted, [{
      type: 'ai-select-agent',
      agentId: 'codex',
      conversationId: 'conv-active',
    }], 'runtime selection must not add a webview-owned readiness refresh');
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testRuntimeAndModelSelectionIsAtomic() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    seedActiveConversation({
      selectedAgent: 'claude-code',
      selectedModel: 'claude-opus-5[1m]',
      codexSelectedModel: 'gpt-old',
      pendingRuntime: { runtimeId: 'claude-code', modelId: 'claude-opus-5[1m]', mode: 'ask' },
    });

    useAISidebarStore.getState().selectRuntimeModel('codex', 'gpt-5.6-sol');

    const active = selectActiveConversation(useAISidebarStore.getState());
    assert.equal(active.selectedAgent, 'codex');
    assert.equal(active.codexSelectedModel, 'gpt-5.6-sol');
    assert.deepEqual(active.pendingRuntime, {
      runtimeId: 'codex',
      modelId: 'gpt-5.6-sol',
      mode: 'ask',
    });
    assert.deepEqual(posted, [{
      type: 'ai-select-agent',
      agentId: 'codex',
      conversationId: 'conv-active',
    }]);
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testOnboardingSelectionUsesAtomicRuntimeAndModel() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    seedActiveConversation({
      selectedAgent: 'claude-code',
      codexSelectedModel: 'stale-codex-model',
      pendingRuntime: { runtimeId: 'claude-code', modelId: 'claude-opus-5[1m]', mode: 'ask' },
    });
    useAISidebarStore.setState({
      codexModels: [{ id: 'gpt-5.6-sol', label: 'GPT-5.6-Sol', description: 'Test model' }],
      onboardingStatus: {
        platform: 'darwin',
        wingetAvailable: false,
        gitInstalled: true,
        nodeInstalled: true,
        gitRequired: false,
        nodeRequired: false,
        claudeCliInstalled: true,
        claudeCliAuthenticated: false,
        codexCliInstalled: true,
        codexCliAuthenticated: true,
        hasOpenAiKey: false,
        hasAnthropicKey: false,
        anyAgentReady: true,
      },
    });

    useAISidebarStore.getState().dismissOnboarding();

    const active = selectActiveConversation(useAISidebarStore.getState());
    assert.equal(active.selectedAgent, 'codex');
    assert.equal(active.codexSelectedModel, 'gpt-5.6-sol');
    assert.equal(active.pendingRuntime.runtimeId, 'codex');
    assert.equal(active.pendingRuntime.modelId, 'gpt-5.6-sol');
    assert.ok(posted.some((message) => (
      typeof message === 'object'
      && message !== null
      && (message as { type?: string }).type === 'ai-select-agent'
    )));
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

// ── The host's model echo (seen 2026-10-02) ───────────────────────────────────
//
// The bootstrap carries `ritemark.ai.selectedModel`: ONE app-wide value, the last
// Claude model picked in any thread or window. It can lag the pick being made:
// a Codex → Claude pick posts `ai-select-agent` and then `ai-select-model`, and
// the host answers the first with a bootstrap before it has saved the second.
// That echo used to replace the thread's Claude model: the button and the menu's
// check mark showed the old model, the AI disclosure the picked one, and an idle
// send carried the old one.

const CLAUDE_CATALOG = [
  { id: 'opus[1m]', label: 'Opus 5 with 1M context', description: 'Best for everyday, complex tasks', tier: 'high' as const, deprecated: false, order: 0, isDefault: true },
  { id: 'sonnet', label: 'Sonnet 5', description: 'Fast & capable', tier: 'medium' as const, deprecated: false, order: 1 },
  { id: 'haiku', label: 'Haiku 4.5', description: 'Quick & light', tier: 'low' as const, deprecated: false, order: 2 },
];
const CODEX_CATALOG = [
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol', description: 'Reliable agentic workhorse', tier: 'high' as const, deprecated: false, order: 0 },
];

function hostBootstrap(
  selectedAgent: AgentId,
  selectedModel: string,
  models = CLAUDE_CATALOG,
): Extract<ExtensionMessage, { type: 'agent:bootstrap' }> {
  return {
    type: 'agent:bootstrap',
    generation: 1,
    agenticEnabled: true,
    parallelChatsEnabled: true,
    durableAgentConversations: true,
    composerThinkingEffortEnabled: true,
    codexEnabled: true,
    opencodeEnabled: false,
    selectedAgent,
    selectedModel,
    agents: Object.values(AGENTS),
    models,
    codexModels: CODEX_CATALOG,
    hasSeenWelcome: true,
    claudeSdkVersion: null,
    runtimeCapabilities: RUNTIME_CAPABILITIES,
  };
}

function deliver(message: ExtensionMessage): void {
  useAISidebarStore.getState().handleExtensionMessage(message);
}

/**
 * The Claude model each composer surface uses, read the way ChatInput reads it:
 * the model button and the menu's check mark (`selectedModel`), the AI
 * disclosure (`resolveAIIdentity`), a prompt queued while a turn runs
 * (`pendingRuntime.modelId`), and an idle send (the store's `agent-execute`).
 */
function claudeModelOnEverySurface(posted: unknown[]) {
  const state = useAISidebarStore.getState();
  const active = selectActiveConversation(state);
  const button = (state.models.find((model) => model.id === active.selectedModel) ?? state.models[0]).id;
  const disclosure = resolveAIIdentity({
    runtimeId: active.pendingRuntime.runtimeId,
    pendingModelId: active.pendingRuntime.modelId,
    claudeModelId: button,
    claudeModels: state.models,
    codexModels: state.codexModels,
  }).modelId;
  const queued = active.pendingRuntime.modelId ?? active.selectedModel;
  state.sendAgentMessage('Which model answers?');
  const execute = posted.find((message) => (message as { type?: string }).type === 'agent-execute') as { model?: string } | undefined;
  return { button, disclosure, queued, sent: execute?.model };
}

function testClaudePickAfterCodexSurvivesTheHostsLateEcho() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    deliver(hostBootstrap('claude-code', 'sonnet'));
    useAISidebarStore.getState().selectRuntimeModel('codex', 'gpt-5.6-sol');
    deliver(hostBootstrap('codex', 'sonnet'));
    posted.length = 0;

    useAISidebarStore.getState().selectRuntimeModel('claude-code', 'opus[1m]');
    // Sprint 144 (P3): the chat's new AI also reaches the status bar through `conversation/active`.
    assert.deepEqual(
      posted.map((message) => (message as { type: string }).type).filter((type) => type !== 'conversation/active'),
      ['ai-select-agent', 'ai-select-model'],
    );
    // The host answers `ai-select-agent` before `ai-select-model` is saved.
    deliver(hostBootstrap('claude-code', 'sonnet'));

    assert.deepEqual(
      claudeModelOnEverySurface(posted),
      { button: 'opus[1m]', disclosure: 'opus[1m]', queued: 'opus[1m]', sent: 'opus[1m]' },
      'the late echo of the previous model must not replace the Claude model just picked',
    );
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testALaterBootstrapKeepsTheThreadsOwnClaudeModel() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    deliver(hostBootstrap('claude-code', 'sonnet'));
    useAISidebarStore.getState().selectRuntimeModel('claude-code', 'haiku');
    // Another window or thread picked Opus since; a catalog refresh, a sign-in
    // or a Settings change re-sends the bootstrap with that app-wide value.
    deliver(hostBootstrap('claude-code', 'opus[1m]'));

    assert.deepEqual(
      claudeModelOnEverySurface(posted),
      { button: 'haiku', disclosure: 'haiku', queued: 'haiku', sent: 'haiku' },
      'a bootstrap refresh must not replace the open thread’s own Claude model',
    );
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testACatalogFallbackMovesEveryComposerSurfaceTogether() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    deliver(hostBootstrap('claude-code', 'sonnet'));
    useAISidebarStore.getState().selectRuntimeModel('claude-code', 'haiku');
    // The catalog no longer offers Haiku: the thread falls back to the host's
    // model, and the model the next turn runs follows the button.
    deliver(hostBootstrap('claude-code', 'sonnet', CLAUDE_CATALOG.filter((model) => model.id !== 'haiku')));

    assert.deepEqual(
      claudeModelOnEverySurface(posted),
      { button: 'sonnet', disclosure: 'sonnet', queued: 'sonnet', sent: 'sonnet' },
    );
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

const CODEX_CATALOG_62 = [
  { id: CODEX_MODEL_IDS.SOL_6_2, label: 'GPT-6.2 Sol', description: 'Fast, go-to model for coding and everyday work (recommended)', tier: 'high' as const, deprecated: false, order: 0, isDefault: true },
  { id: CODEX_MODEL_IDS.ASTRA_6_2, label: 'GPT-6.2 Astra', description: 'Most capable for complex coding and professional work', tier: 'high' as const, deprecated: false, order: 1 },
  { id: CODEX_MODEL_IDS.SOL_6_1, label: 'GPT-6.1 Sol', description: 'Previous generation for coding and everyday work', tier: 'high' as const, deprecated: false, order: 2 },
  { id: CODEX_MODEL_IDS.ASTRA, label: 'GPT-6 Astra', description: 'Previous generation for complex coding and professional work', tier: 'high' as const, deprecated: false, order: 3 },
  ...CODEX_CATALOG.map((model) => ({ ...model, order: 4 })),
];

function codexModelSent(posted: unknown[]): string | undefined {
  posted.length = 0;
  useAISidebarStore.getState().sendCodexMessage('Which model answers?');
  const execute = posted.find((message) => (message as { type?: string }).type === 'agent-execute') as { model?: string } | undefined;
  return execute?.model;
}

function testANewCodexDefaultStartsFreshThreadsAndKeepsOpenOnes() {
  const posted: unknown[] = [];
  const originalPostMessage = vscode.postMessage;
  vscode.postMessage = (message: unknown) => { posted.push(message); };
  try {
    // A fresh start: the blank thread takes the declared default, not the first row.
    deliver({ ...hostBootstrap('codex', 'sonnet'), codexModels: [...CODEX_CATALOG_62].reverse() });
    assert.equal(selectActiveConversation(useAISidebarStore.getState()).codexSelectedModel, CODEX_MODEL_IDS.SOL_6_2);
    assert.equal(codexModelSent(posted), CODEX_MODEL_IDS.SOL_6_2);
    resetStore();

    // A thread already on the previous default keeps it when the catalog
    // switches defaults under it (a feed or live-probe refresh).
    deliver({ ...hostBootstrap('codex', 'sonnet'), codexModels: [{ ...CODEX_CATALOG_62[2], isDefault: true }] });
    const openId = useAISidebarStore.getState().activeConversationId!;
    deliver({ ...hostBootstrap('codex', 'sonnet'), codexModels: CODEX_CATALOG_62 });
    const open = useAISidebarStore.getState().conversations[openId];
    assert.equal(open.codexSelectedModel, CODEX_MODEL_IDS.SOL_6_1);
    assert.equal(open.pendingRuntime.modelId, CODEX_MODEL_IDS.SOL_6_1);
    assert.equal(codexModelSent(posted), CODEX_MODEL_IDS.SOL_6_1);
  } finally {
    vscode.postMessage = originalPostMessage;
    resetStore();
  }
}

function testApprovedPlanExecutesWithItsOwnTurnId() {
  const posted: unknown[] = [];
  const originalPost = vscode.postMessage;
  vscode.postMessage = (message) => { posted.push(message); };
  try {
    const id = seedActiveConversation({
      codexConversation: [makeCodexTurn({
        id: 'plan-turn', requestedPlanMode: true, requiresPlanReview: true,
        streamingText: 'Review the draft.', result: { status: 'success' },
      })],
    });
    useAISidebarStore.getState().approveCodexPlan('plan-turn');
    const [plan, execution] = selectActiveConversation(useAISidebarStore.getState()).codexConversation;
    assert.equal(plan.id, 'plan-turn');
    assert.equal(plan.streamingText, 'Review the draft.');
    assert.equal(plan.planDecision, 'approved');
    assert.notEqual(execution.id, plan.id);
    const request = posted.find((message) => (message as { type: string }).type === 'agent-execute') as
      | { conversationId: string; conversationTurnId: string; approvedPlanTurnId: string; prompt: string;
          displayPrompt: string; conversationContinuation: boolean; planFirst: boolean }
      | undefined;
    assert.ok(request);
    assert.equal(request.conversationId, id);
    assert.equal(request.approvedPlanTurnId, plan.id);
    assert.equal(request.conversationTurnId, execution.id);
    assert.equal(request.displayPrompt, execution.userPrompt);
    assert.equal(request.conversationContinuation, true);
    assert.equal(request.planFirst, false);
    assert.match(request.prompt, /Approved plan:\nReview the draft\./);
  } finally {
    vscode.postMessage = originalPost;
    resetStore();
  }
}

function main() {
  testSetPendingRuntimeMergesPartialUpdate();
  testSetPendingRuntimeModeOnly();
  testCancelRequestRoutesToCodexWhenCodexIsRunning();
  testCancelRequestRoutesToClaudeWhenClaudeIsRunning();
  testCancelRequestPrefersCodexWhenBothRuntimesHaveRunningTurns();
  testCancelRequestIsNoOpWhenNeitherRuntimeIsRunning();
  testCrossRuntimeChangeIsAnImmediateHandoffForNonEmptyConversation();
  testTranscriptRestorationUsesDurableBoundaryInsteadOfBanner();
  testPersonMadeSwitchKeepsContinuingLine();
  testFailedRuntimeCanBeStoppedAndHandedToAnotherAgent();
  testOpenCodeLeavesCanonicalHandoffContextToHost();
  testOpenCodeTransmitsAttachmentsAndHonoursActiveFileRemoval();
  testSelectingCodexEmitsOnlyTheSelectionIntent();
  testRuntimeAndModelSelectionIsAtomic();
  testOnboardingSelectionUsesAtomicRuntimeAndModel();
  testClaudePickAfterCodexSurvivesTheHostsLateEcho();
  testALaterBootstrapKeepsTheThreadsOwnClaudeModel();
  testACatalogFallbackMovesEveryComposerSurfaceTogether();
  testANewCodexDefaultStartsFreshThreadsAndKeepsOpenOnes();
  testApprovedPlanExecutesWithItsOwnTurnId();
  console.log('Runtime switching tests passed.');
}

main();

// Readiness belongs to the runtime that owns the turn, even across a handoff.
try {
  const openCode = makeCodexTurn({ runtime: 'opencode', isRunning: true });
  const openThread = createConversationState('open', { selectedAgent: 'codex', codexConversation: [openCode] });
  const codexThread = createConversationState('codex', {
    selectedAgent: 'opencode',
    codexConversation: [makeCodexTurn({ runtime: 'codex', isRunning: true })],
  });
  hydrateConversations([openThread, codexThread], openThread.id);
  useAISidebarStore.getState().handleExtensionMessage({
    type: 'codex:status',
    status: {
      enabled: true, state: 'needs-auth', version: null, authMethod: null,
      email: null, plan: null, error: null, diagnostics: [], repairCommand: null,
      binaryPath: null, compatibility: null,
    },
  });
  const { conversations } = useAISidebarStore.getState();
  assert.deepEqual(conversations.open.codexConversation[0], openCode);
  assert.equal(conversations.codex.codexConversation[0].result?.error, 'ChatGPT is not ready.');
} finally {
  resetStore();
}

console.log('Runtime switching tests passed.');


test('a missing saved plan ends the approved plan’s continuation in chat', async () => {
  const load = createRequire(import.meta.url);
  const Module = load('node:module');
  const originalLoad = Module._load;
  const subscribe = () => ({ dispose() {} });
  const vscodeStub = {
    EventEmitter: class { event = subscribe; },
    TerminalLink: class {},
    commands: { executeCommand: async () => undefined },
    workspace: {
      onDidChangeConfiguration: subscribe,
      getConfiguration: () => ({ get: () => undefined }),
      createFileSystemWatcher: () => ({ onDidCreate: subscribe, onDidDelete: subscribe, dispose() {} }),
      onDidDeleteFiles: subscribe,
      onDidRenameFiles: subscribe,
      onDidCreateFiles: subscribe,
      onDidChangeTextDocument: subscribe,
    },
    window: { tabGroups: { onDidChangeTabs: subscribe, onDidChangeTabGroups: subscribe }, onDidChangeActiveColorTheme: subscribe },
    extensions: { onDidChange: subscribe },
  };
  Module._load = function (request: string, ...args: unknown[]) {
    return request === 'vscode' ? vscodeStub : originalLoad.call(this, request, ...args);
  };
  let UnifiedViewProvider: { prototype: object };
  try {
    ({ UnifiedViewProvider } = load('../../../../src/views/UnifiedViewProvider'));
  } finally {
    Module._load = originalLoad;
  }

  const provider = Object.assign(Object.create(UnifiedViewProvider.prototype), {
    _viewGeneration: 0,
    _liveThinkingEffortCapabilities: new Map(),
    _conversationCheckpointQueues: new Map(),
    _conversationController: {
      currentRolloutMode: async () => 'host',
      savedComposerModel: async () => undefined,
      runtimeConversation: async () => ({ events: [] }),
    },
  });
  const hostMessages: ExtensionMessage[] = [];
  let receive!: (message: unknown) => Promise<void>;
  const view = {
    visible: false,
    webview: {
      onDidReceiveMessage: (handler: typeof receive) => { receive = handler; },
      postMessage: async (message: ExtensionMessage) => {
        hostMessages.push(message);
        deliver(message);
        return true;
      },
    },
    onDidChangeVisibility: subscribe,
    onDidDispose: subscribe,
  };
  const originalPost = vscode.postMessage;
  const requests: unknown[] = [];
  vscode.postMessage = (message) => { requests.push(message); };

  try {
    void provider.resolveWebviewView(view, {}, {});
    seedActiveConversation({
      codexConversation: [makeCodexTurn({
        id: 'saved-plan', requestedPlanMode: true, requiresPlanReview: true,
        streamingText: 'Review the draft.', result: { status: 'success' },
      })],
    });
    useAISidebarStore.getState().approveCodexPlan('saved-plan');
    const request = requests.find((message) => (message as { type: string }).type === 'agent-execute');
    assert.ok(request);
    const [, pending] = selectActiveConversation(useAISidebarStore.getState()).codexConversation;
    assert.equal(pending.isRunning, true);

    await receive(request);

    assert.ok(hostMessages.some((message) => message.type === 'conversation/store-status'
      && message.message?.endsWith('Approved plan has no matching conversation turn')));
    const result = hostMessages.find((message) => message.type === 'codex-result');
    assert.ok(result, 'the host sends a terminal result for the rejected continuation');
    assert.equal(result.turnId, pending.id);
    assert.match(result.error ?? '', /couldn.t continue this plan.*send your request again/i);
    const [plan, execution] = selectActiveConversation(useAISidebarStore.getState()).codexConversation;
    assert.equal(plan.planDecision, 'approved');
    assert.equal(execution.result?.error, result.error);
    assert.equal(execution.isRunning, false);
  } finally {
    provider._endViewResolve?.end();
    vscode.postMessage = originalPost;
    resetStore();
  }
});


test('a turn-scoped Codex result leaves a newer turn running', () => {
  try {
    const id = seedActiveConversation({
      codexConversation: [
        makeCodexTurn({ id: 'continuation', isRunning: true }),
        makeCodexTurn({ id: 'newer', isRunning: true }),
      ],
    });
    deliver({ type: 'codex-result', conversationId: id, turnId: 'continuation', status: 'error', error: 'Could not continue.' });
    const [continuation, newer] = selectActiveConversation(useAISidebarStore.getState()).codexConversation;
    assert.equal(continuation.isRunning, false);
    assert.equal(continuation.result?.error, 'Could not continue.');
    assert.equal(newer.isRunning, true);
  } finally {
    resetStore();
  }
});
