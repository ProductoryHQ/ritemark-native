import assert from 'node:assert/strict';
import { vscode } from '../../lib/vscode';
import { createConversationState } from './conversationState';
import { useAISidebarStore } from './store';
import type { ComposerSignInResult } from '../../../../src/views/agentSidebarProtocol';

const initial = useAISidebarStore.getState();
const state = useAISidebarStore.getState;
const posted: Array<Record<string, unknown>> = [];
vscode.postMessage = (message) => { posted.push(message as Record<string, unknown>); };
const text = '  First line\nSecond line  ';
const chatId = initial.activeConversationId!;
const codexStatus = { ...initial.codexStatus, enabled: true, state: 'needs-auth' } as const;
const onboardingStatus = {
  platform: 'darwin', wingetAvailable: false, gitInstalled: true, nodeInstalled: true,
  gitRequired: false, nodeRequired: false, claudeCliInstalled: false, claudeCliAuthenticated: false,
  codexCliInstalled: true, codexCliAuthenticated: false, hasOpenAiKey: false, hasAnthropicKey: false, anyAgentReady: false,
} as const;
const signedOut = { state: 'needs-auth', usable: false, detail: null } as const;
const geminiReady = { state: 'ready', usable: true, detail: null } as const;

function beginReadiness() {
  useAISidebarStore.setState(initial, true);
  state().handleExtensionMessage({
    type: 'agent-setup:complete',
    status: {
      state: 'not-installed', cliInstalled: false, runnable: false, authenticated: false,
      authMethod: null, diagnostics: [], repairAction: null, error: null,
    },
  });
  state().handleExtensionMessage({ type: 'codex:status', status: codexStatus });
  state().handleExtensionMessage({ type: 'onboarding:status', status: onboardingStatus });
}

function reset() {
  beginReadiness();
  state().handleExtensionMessage({ type: 'gemini:availability', availability: signedOut });
  assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'codex');
  posted.length = 0;
}

function press(draft = text) {
  assert.equal(state().startComposerSignIn(draft, false), true);
  return state().composerSignIn!;
}

function result(outcome: ComposerSignInResult['outcome'], patch: Partial<ComposerSignInResult> = {}) {
  const { requestId, conversationId, runtimeId } = state().composerSignIn!;
  return { type: 'composer:sign-in-result', requestId, conversationId, runtimeId, outcome, ...patch } as const;
}

function readReady() {
  state().handleExtensionMessage({ type: 'codex:status', status: { ...codexStatus, state: 'ready' } });
}

function claudeReady() {
  state().handleExtensionMessage({
    type: 'agent-setup:complete',
    status: {
      state: 'ready', cliInstalled: true, runnable: true, authenticated: true,
      authMethod: 'claude-oauth', diagnostics: [], repairAction: null, error: null,
    },
  });
}

function sendIfReady(draft = text, dictating = false) {
  state().sendAfterComposerSignIn(draft, dictating, () => state().sendCodexMessage(draft.trim()));
}

const sent = () => posted.filter((message) => message.type === 'agent-execute');

beginReadiness();
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code', 'no Gemini report yet');
state().handleExtensionMessage({
  type: 'gemini:availability', availability: { state: 'checking', usable: false, detail: null },
});
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code', 'Gemini still checking');
state().handleExtensionMessage({ type: 'gemini:availability', availability: geminiReady });
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code', 'Gemini is the only ready AI');
state().handleExtensionMessage({ type: 'gemini:availability', availability: signedOut });
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code', 'the first-chat decision is made once');

beginReadiness();
useAISidebarStore.setState({ opencodeEnabled: true });
state().handleExtensionMessage({ type: 'gemini:availability', availability: signedOut });
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code', 'OpenCode providers have not arrived');
state().handleExtensionMessage({
  type: 'acp-providers', enabled: true,
  providers: { google: false, openai: false, anthropic: false, openrouter: false },
});
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'codex', 'the last report can enable the first-chat default');

beginReadiness();
state().handleExtensionMessage({
  type: 'agent:runtime-status-error', runtimeId: 'claude-code', generation: state().bootstrapGeneration,
  revision: state().sidebarStatusRevisions['claude-code'] + 1, error: 'Could not check Claude',
});
state().handleExtensionMessage({ type: 'gemini:availability', availability: signedOut });
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code', 'a failed probe does not default to ChatGPT');
assert.equal(state().firstSignInRuntimeDecided, false, 'the first chat can still use a later readiness answer');

reset();
state().setComposerDraft(chatId, text);
state().setComposerEmpty(false);
claudeReady();
assert.equal(state().activeConversationId, chatId);
assert.equal(state().conversations[chatId].selectedAgent, 'claude-code');
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code');
assert.equal(state().composerDrafts[chatId], text);
assert.equal(sent().length, 0);

reset();
state().selectRuntimeModel('codex', '', { forSignIn: true });
claudeReady();
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'codex', 'an explicit pick of the current AI sticks');

reset();
state().sendCodexMessage('An earlier message');
assert.equal(state().conversations[chatId].codexConversation.length, 1);
const newChatId = state().createConversation();
assert.notEqual(newChatId, chatId);
assert.equal(state().conversations[newChatId].pendingRuntime.runtimeId, 'codex');
claudeReady();
assert.equal(state().conversations[newChatId].pendingRuntime.runtimeId, 'claude-code', 'a new no-AI chat follows readiness too');
state().switchConversation(chatId);
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'codex', 'a chat with messages keeps its AI');

for (const end of ['stop', 'failed'] as const) {
  reset();
  const pending = press();
  claudeReady();
  assert.equal(state().composerSignIn, pending);
  assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'codex');
  if (end === 'stop') state().cancelComposerSignIn();
  else state().handleExtensionMessage(result(end));
  assert.equal(state().composerSignIn, null);
  assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code');
  assert.equal(state().composerDrafts[chatId], text);
  assert.equal(sent().length, 0);
}

reset();
state().handleExtensionMessage({ type: 'codex:status', status: { ...codexStatus, state: 'auth-in-progress' } });
const { requestId, conversationId, runtimeId } = press();
const browserOpened = { type: 'composer:sign-in-browser-state', requestId, conversationId, runtimeId, opened: true } as const;
state().reopenComposerSignIn();
assert.equal(posted.some(({ type }) => type === 'composer:reopen-sign-in'), false);
state().handleExtensionMessage({ ...browserOpened, requestId: 'another-press' });
assert.equal(state().composerSignIn?.browserOpened, false);
state().handleExtensionMessage(browserOpened);
assert.equal(state().composerSignIn?.browserOpened, true);
state().reopenComposerSignIn();
assert.deepEqual(posted[posted.length - 1], { type: 'composer:reopen-sign-in', requestId, conversationId, runtimeId });
assert.equal(state().startComposerSignIn(text, false), false);
assert.equal(posted.filter((message) => message.type === 'composer:sign-in').length, 1, 'a press during Home’s sign-in still asks the host to join');
claudeReady();
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'codex', 'Claude cannot take over a pending ChatGPT send');
state().handleExtensionMessage(result('ready', { runtimeId: 'claude-code' }));
state().handleExtensionMessage(result('ready', { requestId: 'from-another-window' }));
state().handleExtensionMessage(result('ready', { conversationId: 'another-chat' }));
readReady();
sendIfReady();
assert.equal(sent().length, 0, 'readiness alone and unmatched results never release the composer');
const matching = result('ready');
state().handleExtensionMessage({ ...browserOpened, opened: false });
assert.equal(state().composerSignIn?.browserOpened, false, 'the notice clears before the host refreshes status');
state().handleExtensionMessage(matching);
state().handleExtensionMessage(browserOpened);
assert.equal(state().composerSignIn?.browserOpened, false, 'late browser notices stay hidden');
sendIfReady(text, true);
assert.equal(sent().length, 0, 'dictation still holds the automatic send');
sendIfReady();
state().handleExtensionMessage(matching);
sendIfReady();
assert.equal(sent().length, 1);
assert.equal(sent()[0].conversationId, chatId);
assert.equal(sent()[0].agentId, 'codex');
assert.equal(sent()[0].displayPrompt, text.trim());
assert.equal(state().composerDrafts[chatId], undefined);

reset();
assert.equal(state().startComposerSignIn(text, true), false);
assert.equal(posted.length, 0, 'dictation holds the initial press');
press();
const late = result('ready');
state().cancelComposerSignIn();
assert.equal(posted[posted.length - 1]?.type, 'composer:cancel-sign-in');
state().handleExtensionMessage(late);
readReady();
sendIfReady();
assert.equal(state().composerDrafts[chatId], text);
assert.equal(sent().length, 0);

for (const outcome of ['failed', 'timed-out', 'stopped'] as const) {
  reset();
  const pending = press();
  state().handleExtensionMessage(result(outcome));
  sendIfReady();
  assert.equal(state().composerSignIn, null);
  assert.equal(state().composerSignInFailure, outcome === 'stopped' ? null : outcome);
  assert.equal(state().composerDrafts[chatId], text);
  assert.equal(sent().length, 0);
  assert.notEqual(press().requestId, pending.requestId, 'a retry owns a fresh request');
  assert.equal(state().composerSignInFailure, null);
}

reset();
press();
const beforeSwitch = result('ready');
useAISidebarStore.setState({ conversations: { ...state().conversations, other: createConversationState('other') } });
state().switchConversation('other');
state().handleExtensionMessage(beforeSwitch);
readReady();
sendIfReady();
assert.equal(state().composerDrafts[chatId], text);
assert.equal(sent().length, 0);

reset();
const point = 'What is here?';
state().fillComposer(point, point.length, { readyRequest: 'what_is_here', startingPoint: 'project' });
press(point);
state().handleExtensionMessage(result('ready'));
sendIfReady(point);
assert.equal(sent().length, 0, 'an acknowledgement before local runtime readiness waits');
readReady();
sendIfReady(point);
assert.deepEqual(posted.filter((message) => message.type === 'guidance/origin' || message.type === 'agent-execute').map(
  (message) => [message.type, message.conversationId, message.readyRequest, message.startingPoint, message.displayPrompt],
), [
  ['guidance/origin', chatId, 'what_is_here', { place: 'project', text: point }, undefined],
  ['agent-execute', chatId, undefined, undefined, point],
]);

for (const runtime of ['gemini', 'opencode'] as const) {
  for (const readyAtClose of [true, false]) {
    reset();
    useAISidebarStore.setState({
      opencodeEnabled: true,
      runtimeHydration: { ...state().runtimeHydration, opencode: { phase: 'ready', error: null, refreshing: false } },
      geminiAvailability: { state: 'needs-auth', usable: false, detail: null },
      byokProviderModels: { google: [{ id: 'test-model', label: 'Test model', description: '' }] },
    });
    state().selectRuntimeModel(runtime, '', { forSignIn: true });
    assert.equal(press().runtimeId, runtime);
    const closed = result(readyAtClose ? 'ready' : 'stopped');
    const ready = () => {
      if (runtime === 'gemini') state().handleExtensionMessage({
        type: 'gemini:availability', availability: { state: 'ready', usable: true, detail: null },
      });
      else state().handleExtensionMessage({ type: 'acp-providers', enabled: true, providers: { google: true, openai: false, anthropic: false, openrouter: false } });
    };
    const send = () => state().sendAfterComposerSignIn(text, false, () => {
      if (runtime === 'gemini') state().sendGeminiMessage(text.trim());
      else state().sendOpenCodeMessage(text.trim());
    });
    if (readyAtClose) ready();
    send();
    assert.equal(sent().length, 0, 'Settings still open');
    state().handleExtensionMessage(closed);
    if (!readyAtClose) ready();
    send();
    assert.deepEqual(sent().map((message) => [message.agentId, message.displayPrompt]), readyAtClose ? [[runtime, text.trim()]] : []);
    assert.equal(state().composerDrafts[chatId], readyAtClose ? undefined : text);
  }
}
console.log('composer sign-in store tests passed');

function limitChat() {
  reset();
  claudeReady();
  state().selectRuntimeModel('claude-code', 'previous-claude-model');
  const chat = state().conversations[chatId];
  useAISidebarStore.setState({
    codexModels: [{ id: 'alternate-model', label: 'Alternate', description: '' }],
    conversations: {
      ...state().conversations,
      [chatId]: {
        ...chat,
        agentConversation: [{
          id: 'limited-turn', conversationId: chatId, userPrompt: text, timestamp: 1,
          isRunning: false, isPlan: false, planHandled: false, activities: [],
          result: { error: 'At limit', errorKind: 'limit', errorDetail: { limit: 'plan' }, text: '', filesModified: [] },
        }] as typeof chat.agentConversation,
      },
    },
  });
  posted.length = 0;
}

limitChat();
assert.equal(state().startLimitSignIn('older-turn'), false);
assert.equal(state().startLimitSignIn('limited-turn'), true);
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'codex');
assert.equal(state().conversations[chatId].pendingRuntime.modelId, 'alternate-model');
assert.equal(state().composerFill?.text, text);
assert.equal(state().composerSignIn?.text, text);
assert.equal(state().composerSignIn?.ready, false);
assert.equal(state().startLimitSignIn('limited-turn'), false);
assert.equal(posted.filter(m => m.type === 'composer:sign-in').length, 1);
sendIfReady();
assert.equal(sent().length, 0);
const limitReady = result('ready');
readReady();
state().handleExtensionMessage(limitReady);
assert.equal(state().composerSignIn?.ready, true);
sendIfReady('previous composer draft');
assert.equal(state().composerSignIn?.ready, true, 'wait for the card fill to render');
sendIfReady();
sendIfReady();
assert.deepEqual(sent().map(m => [m.agentId, m.displayPrompt]), [['codex', text.trim()]]);
assert.equal(state().composerSignIn, null);
assert.equal(state().limitSignInFailures[chatId], undefined);

// Once the card's fill has rendered, words that differ at ready end the sign-in and stay as the draft:
// nothing is sent and the box never stays in sign-in mode (Chief of Staff review, 21 Dec).
limitChat();
assert.equal(state().startLimitSignIn('limited-turn'), true);
state().takeComposerFill();
state().handleExtensionMessage(result('ready'));
readReady();
sendIfReady('edited words');
assert.equal(state().composerSignIn, null);
assert.equal(state().composerDrafts[chatId], 'edited words');
assert.equal(sent().length, 0);

for (const outcome of ['cancel', 'stopped', 'failed', 'timed-out', 'could-not-start'] as const) {
  limitChat();
  assert.equal(state().startLimitSignIn('limited-turn'), true);
  const oldReady = result('ready');
  if (outcome === 'cancel') state().cancelComposerSignIn();
  else state().handleExtensionMessage(result(outcome));
  assert.equal(state().composerSignIn, null);
  assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code');
  assert.equal(state().conversations[chatId].pendingRuntime.modelId, 'previous-claude-model');
  assert.deepEqual(state().limitSignInFailures[chatId], { turnId: 'limited-turn', runtimeId: 'codex' });
  assert.equal(state().composerSignInFailure, null, 'the card owns the failure line');
  assert.equal(state().composerDrafts[chatId], text);
  state().handleExtensionMessage(oldReady);
  sendIfReady();
  assert.equal(sent().length, 0);
  assert.equal(state().startLimitSignIn('limited-turn'), true);
  assert.equal(state().limitSignInFailures[chatId], undefined);
}

limitChat();
assert.equal(state().startLimitSignIn('limited-turn'), true);
useAISidebarStore.setState({ conversations: { ...state().conversations, other: createConversationState('other') } });
state().switchConversation('other');
assert.equal(state().composerSignIn, null);
assert.equal(state().conversations[chatId].pendingRuntime.runtimeId, 'claude-code');
assert.equal(state().conversations[chatId].pendingRuntime.modelId, 'previous-claude-model');
assert.equal(state().activeConversationId, 'other');

limitChat();
state().handleExtensionMessage({ type: 'codex:status', status: { ...codexStatus, state: 'disabled' } });
assert.equal(state().startLimitSignIn('limited-turn'), true);
assert.equal(state().composerSignIn?.runtimeId, 'gemini');
state().handleExtensionMessage({ type: 'gemini:availability', availability: geminiReady });
state().handleExtensionMessage(result('ready'));
state().sendAfterComposerSignIn(text, false, () => state().sendGeminiMessage(text.trim()));
assert.deepEqual(sent().map(m => [m.agentId, m.displayPrompt]), [['gemini', text.trim()]]);
console.log('limit card sign-in store tests passed');
