import assert from 'node:assert/strict';
import { buildActivePlanViewModel } from './activePlan';
import {
  applyCodexPlanApproval,
  applyCodexPlanUpdate,
  buildCodexApprovedPlanPrompt,
  finalizeCodexTurnResult,
  getActiveApprovedPlanForClaude,
  getActiveApprovedPlanForCodex,
} from './lifecycle';
import type { AgentConversationTurn, CodexConversationTurn } from './types';

function makeTurn(overrides: Partial<CodexConversationTurn>): CodexConversationTurn {
  return {
    id: overrides.id || 'turn-1',
    userPrompt: overrides.userPrompt || 'Improve the document',
    requestedPlanMode: overrides.requestedPlanMode,
    activeFilePath: overrides.activeFilePath,
    attachments: overrides.attachments,
    streamingText: overrides.streamingText || '',
    activities: overrides.activities || [],
    approval: overrides.approval,
    pendingQuestion: overrides.pendingQuestion,
    executionContinuation: overrides.executionContinuation,
    requiresPlanReview: overrides.requiresPlanReview,
    planText: overrides.planText,
    planExplanation: overrides.planExplanation,
    planSteps: overrides.planSteps,
    planHandled: overrides.planHandled ?? false,
    planDecision: overrides.planDecision,
    result: overrides.result,
    isRunning: overrides.isRunning ?? false,
    timestamp: overrides.timestamp ?? 1,
  };
}

function makeAgentTurn(overrides: Partial<AgentConversationTurn>): AgentConversationTurn {
  return {
    id: overrides.id || 'agent-turn-1',
    userPrompt: overrides.userPrompt || 'Improve the document',
    activeFilePath: overrides.activeFilePath,
    attachments: overrides.attachments,
    activities: overrides.activities || [],
    subagents: overrides.subagents,
    result: overrides.result,
    isRunning: overrides.isRunning ?? false,
    isPlan: overrides.isPlan ?? false,
    planHandled: overrides.planHandled ?? false,
    planDecision: overrides.planDecision,
    planText: overrides.planText,
    pendingQuestion: overrides.pendingQuestion,
    pendingPlanApproval: overrides.pendingPlanApproval,
    timestamp: overrides.timestamp ?? 1,
  };
}

function testActivePlanFallbackPromotesFirstItemToInProgress() {
  const model = buildActivePlanViewModel(
    `
Plan:
1. Review current section order
2. Add missing approval limits
3. Tighten wording in exceptions
    `,
    undefined,
    true
  );

  assert.ok(model, 'fallback plan text should build a view model');
  assert.equal(model?.summary, '1 in progress · 2 pending');
  assert.equal(model?.steps[0].status, 'inProgress');
  assert.equal(model?.steps[1].status, 'pending');
}

function testActivePlanUsesStructuredStatusesWhenAvailable() {
  const model = buildActivePlanViewModel('', [
    { step: 'Review section order', status: 'completed' },
    { step: 'Add missing approval limits', status: 'inProgress' },
    { step: 'Tighten wording in exceptions', status: 'pending' },
  ]);

  assert.ok(model, 'structured plan should build a view model');
  assert.equal(model?.summary, '1 in progress · 1 pending · 1 done');
  assert.deepEqual(
    model?.steps.map((step) => step.status),
    ['completed', 'inProgress', 'pending']
  );
}

function testActivePlanParsesMarkdownChecklistStatuses() {
  const model = buildActivePlanViewModel(
    `Working checklist:
- [x] Review structure
- [x] Identify overlaps
- [ ] Draft rewrite outline`,
    undefined,
    false
  );

  assert.ok(model, 'markdown checklist should build a view model');
  assert.equal(model?.summary, '1 pending · 2 done');
  assert.deepEqual(
    model?.steps.map((step) => step.status),
    ['completed', 'completed', 'pending']
  );
}

function testActivePlanCanForceCompletedFallback() {
  const model = buildActivePlanViewModel(
    `1. Review structure
2. Edit sections
3. Final pass`,
    undefined,
    false,
    true
  );

  assert.ok(model, 'forced-complete fallback should build a view model');
  assert.equal(model?.summary, '3 done');
  assert.deepEqual(
    model?.steps.map((step) => step.status),
    ['completed', 'completed', 'completed']
  );
}

function testActivePlanPrefersChecklistBlockOverLaterHeadings() {
  const model = buildActivePlanViewModel(
    `Jätkan — siin on konkreetne pakett.

### Töö-checklist
- ✅ Struktuur
- ✅ Sisu täpsus
- ▶️ Täpne uus sõnastus

---

## 6) Alkoholi reegli dubleerimise vähendamine

Soovitus: jäta detailne alkoholireegel ainult p 5 alla.`,
    undefined,
    false
  );

  assert.ok(model, 'emoji checklist should build a view model');
  assert.equal(model?.summary, '1 in progress · 2 done');
  assert.deepEqual(
    model?.steps.map((step) => step.label),
    ['Struktuur', 'Sisu täpsus', 'Täpne uus sõnastus']
  );
  assert.deepEqual(
    model?.steps.map((step) => step.status),
    ['completed', 'completed', 'inProgress']
  );
}

function testCodexPlanApprovalCreatesContinuationTurn() {
  const turns = [
    makeTurn({
      id: 'plan-turn',
      userPrompt: 'Refactor the document',
      planText: '1. Review structure\n2. Edit sections',
      result: { status: 'completed' },
      timestamp: 10,
    }),
  ];

  const { conversation, prompt } = applyCodexPlanApproval(turns, 'plan-turn', () => 'continuation-turn');

  assert.ok(prompt, 'plan approval should emit a continuation prompt');
  assert.match(prompt || '', /Continue the task now instead of re-planning/);
  assert.match(prompt || '', /update step statuses as you progress/);
  assert.equal(conversation.length, 2, 'approval should append a continuation turn');
  assert.equal(conversation[0].planHandled, true);
  assert.equal(conversation[0].planDecision, 'approved');
  assert.equal(conversation[1].id, 'continuation-turn');
  assert.equal(conversation[1].userPrompt, 'Continue with approved plan');
  assert.equal(conversation[1].isRunning, true);
}

function testActiveApprovedPlanPrefersLiveExecutionSteps() {
  const approvedTurn = makeTurn({
    id: 'plan-turn',
    planHandled: true,
    planDecision: 'approved',
    planText: '1. Review structure\n2. Edit sections',
    timestamp: 10,
  });

  const liveExecutionTurn = makeTurn({
    id: 'exec-turn',
    userPrompt: 'Continue with approved plan',
    planSteps: [
      { step: 'Review structure', status: 'completed' },
      { step: 'Edit sections', status: 'inProgress' },
    ],
    planText: '1. Review structure\n2. Edit sections',
    isRunning: true,
    timestamp: 20,
  });

  const activePlan = getActiveApprovedPlanForCodex([approvedTurn, liveExecutionTurn]);

  assert.ok(activePlan, 'approved plan should be derivable');
  assert.equal(activePlan?.isRunning, true);
  assert.deepEqual(
    activePlan?.planSteps?.map((step) => step.status),
    ['completed', 'inProgress']
  );
}

function testActiveApprovedPlanUsesLiveStreamingFallback() {
  const approvedTurn = makeTurn({
    id: 'plan-turn',
    planHandled: true,
    planDecision: 'approved',
    planText: '1. Review structure\n2. Edit sections',
    timestamp: 10,
  });

  const liveExecutionTurn = makeTurn({
    id: 'exec-turn',
    userPrompt: 'Continue with approved plan',
    streamingText: `Working checklist:
- [x] Review structure
- [ ] Edit sections`,
    isRunning: true,
    timestamp: 20,
  });

  const activePlan = getActiveApprovedPlanForCodex([approvedTurn, liveExecutionTurn]);

  assert.ok(activePlan, 'approved plan should be derivable');
  assert.equal(activePlan?.isRunning, true);
  const model = buildActivePlanViewModel(activePlan?.planText || '', activePlan?.planSteps, activePlan?.isRunning);
  assert.equal(model?.summary, '1 pending · 1 done');
  assert.deepEqual(
    model?.steps.map((step) => step.status),
    ['completed', 'pending']
  );
}

function testClaudeApprovedPlanUsesCompletedResultOverlay() {
  const approvedTurn = makeAgentTurn({
    id: 'claude-plan-turn',
    isPlan: true,
    planHandled: true,
    planDecision: 'approved',
    planText: `1. Review structure
2. Edit sections
3. Final pass`,
    result: {
      text: `1. Fixed wording
2. Adjusted structure
3. Re-checked consistency`,
      filesModified: [],
      metrics: { durationMs: 1000, costUsd: null, model: null },
    },
    isRunning: false,
    timestamp: 10,
  });

  const activePlan = getActiveApprovedPlanForClaude([approvedTurn]);

  assert.ok(activePlan, 'approved Claude plan should be derivable');
  assert.equal(activePlan?.allCompleted, true);
  const model = buildActivePlanViewModel(
    activePlan?.planText || '',
    activePlan?.planSteps,
    activePlan?.isRunning,
    activePlan?.allCompleted
  );
  assert.equal(model?.summary, '3 done');
}

function testBuildCodexApprovedPlanPromptKeepsOriginalRequest() {
  const prompt = buildCodexApprovedPlanPrompt(
    'Update the policy document',
    '1. Review structure\n2. Edit sections'
  );

  assert.match(prompt, /Original task context:/);
  assert.match(prompt, /Update the policy document/);
  assert.match(prompt, /Approved plan:/);
}

function testApprovedContinuationPlanUpdateDoesNotReenterReview() {
  const continuationTurn = makeTurn({
    id: 'exec-turn',
    userPrompt: 'Continue with approved plan',
    executionContinuation: true,
    isRunning: true,
    timestamp: 20,
  });

  const updatedTurn = applyCodexPlanUpdate(continuationTurn, {
    explanation: 'Continue execution using the approved plan.',
    plan: [
      { step: 'Review structure', status: 'completed' },
      { step: 'Edit sections', status: 'inProgress' },
    ],
  });

  assert.equal(
    updatedTurn.requiresPlanReview,
    false,
    'approved continuation turn must stay in execute mode instead of re-entering plan review'
  );
  assert.deepEqual(
    updatedTurn.planSteps?.map((step) => step.status),
    ['completed', 'inProgress']
  );
}

function testPlanModeResultWithoutStructuredUpdateStillRequiresReview() {
  const turn = makeTurn({
    id: 'plan-turn',
    userPrompt: 'Work in plan mode first. Ask one question, then make a short 3-step plan.',
    requestedPlanMode: true,
    streamingText: `3-step plan

1. Review the current structure
2. Propose a clearer section order
3. Add a compact validation checklist`,
    isRunning: true,
    timestamp: 30,
  });

  const finalizedTurn = finalizeCodexTurnResult(turn, { status: 'completed' });

  assert.equal(
    finalizedTurn.requiresPlanReview,
    true,
    'a plan-mode turn that ends with plain-text plan output must still enter review even without codex-plan-update'
  );
  assert.equal(finalizedTurn.isRunning, false);

  // Sprint 139: a failure keeps the provider's own words in the activity details, and its kind.
  const failedTurn = finalizeCodexTurnResult(turn, {
    status: 'failed',
    error: "ChatGPT couldn't use GPT-5.4 Mini. It isn't available in Ritemark right now.",
    errorKind: 'model',
    errorDetail: { model: 'gpt-5.4-mini' },
    rawError: '{"type":"error","status":400}',
  });
  assert.equal(failedTurn.activities[failedTurn.activities.length - 1]?.type, 'error');
  assert.equal(failedTurn.activities[failedTurn.activities.length - 1]?.message, '{"type":"error","status":400}');
  assert.deepEqual(failedTurn.result, {
    status: 'failed',
    error: "ChatGPT couldn't use GPT-5.4 Mini. It isn't available in Ritemark right now.",
    errorKind: 'model',
    errorDetail: { model: 'gpt-5.4-mini' },
  });

  // Sprint 180 PR 5 (review of #1200): a failure the agent wrote as the turn's text streamed in as an answer first;
  // once the turn is a failure, those words are the error's (in the details), not an answer above the card
  const googleText = 'Your AI credits balance is too low to continue.';
  const streamedFailure = finalizeCodexTurnResult(makeTurn({ runtime: 'gemini', isRunning: true, streamingText: `${googleText}\n` }), {
    status: 'error', error: 'Your Google AI credits have run out. …', errorKind: 'limit', rawError: googleText,
  });
  assert.equal(streamedFailure.streamingText, '', "Google's text is folded out of the answer");
  assert.equal(streamedFailure.activities[streamedFailure.activities.length - 1]?.message, googleText, 'and kept in the details');
  const answerThenFailure = finalizeCodexTurnResult(makeTurn({ runtime: 'gemini', isRunning: true, streamingText: 'Here is half of it.' }), {
    status: 'error', error: 'x', errorKind: 'limit', rawError: googleText,
  });
  assert.equal(answerThenFailure.streamingText, 'Here is half of it.', "words that aren't the error stay");
}

function testOpenCodeFailureClearsApproval() {
  const turn = makeTurn({
    runtime: 'opencode',
    isRunning: true,
    approval: { approvalType: 'command', requestId: 'acp-1', command: 'run' },
  });
  const failed = finalizeCodexTurnResult(turn, { status: 'error', error: 'OpenCode did not respond' });
  assert.equal(failed.approval, undefined);
  assert.equal(failed.isRunning, false);
  assert.equal(failed.result?.status, 'error');
}

// Sprint 103 R1 (D4): prompt-text plan-mode detection removed — plan-first is
// explicit UI state only, so there is nothing to sniff-test anymore.

function main() {
  testActivePlanFallbackPromotesFirstItemToInProgress();
  testActivePlanUsesStructuredStatusesWhenAvailable();
  testActivePlanParsesMarkdownChecklistStatuses();
  testActivePlanCanForceCompletedFallback();
  testActivePlanPrefersChecklistBlockOverLaterHeadings();
  testCodexPlanApprovalCreatesContinuationTurn();
  testActiveApprovedPlanPrefersLiveExecutionSteps();
  testActiveApprovedPlanUsesLiveStreamingFallback();
  testClaudeApprovedPlanUsesCompletedResultOverlay();
  testBuildCodexApprovedPlanPromptKeepsOriginalRequest();
  testApprovedContinuationPlanUpdateDoesNotReenterReview();
  testPlanModeResultWithoutStructuredUpdateStillRequiresReview();
  testOpenCodeFailureClearsApproval();
  console.log('Webview lifecycle tests passed.');
}

main();
