import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createWindow } from '@mixmark-io/domino';
import * as React from 'react';

const window = createWindow('<div id="root"></div>');
const { document } = window;
const messages: unknown[] = [];
Object.assign(globalThis, {
  window,
  document,
  React,
  acquireVsCodeApi: () => ({
    postMessage: (message: unknown) => messages.push(message),
    getState: () => undefined,
    setState: () => {},
  }),
});

const { createRoot } = await import('react-dom/client');
const { flushSync } = await import('react-dom');
const { RuntimeNotice } = await import('./RuntimeNotice');
const { TurnFailureCard } = await import('./TurnFailureCard');
const { useAISidebarStore } = await import('./store');
const { createConversationState } = await import('./conversationState');

const container = document.getElementById('root')!;
const root = createRoot(container);
function render(element: React.ReactElement) {
  messages.length = 0;
  flushSync(() => root.render(element));
}
function openFeedback() {
  const button = Array.from(container.querySelectorAll('button')).find(node => node.textContent === 'Tell us about this');
  assert.ok(button);
  const click = document.createEvent('MouseEvent');
  click.initEvent('click', true, true);
  button.dispatchEvent(click);
}
const expected = (quote?: { title: string; line: string }) => [{
  type: 'agent:openFeedback',
  options: { from: 'failure_card', ...(quote ? { quote } : {}) },
}];

test('failure notice opens feedback with the displayed title and line', () => {
  render(React.createElement(RuntimeNotice, {
    title: 'Claude sign-in didn’t finish',
    message: 'Please try signing in again.',
    feedback: true,
    detail: 'Private diagnostic shown for local troubleshooting',
    primaryAction: { label: 'Try again', tooltip: 'Try again', onAction: () => {} },
  }));
  assert.match(container.textContent ?? '', /Tell us about this\s*Try again/);
  openFeedback();
  assert.deepEqual(messages, expected({ title: 'Claude sign-in didn’t finish', line: 'Please try signing in again.' }));
});

test('classified Codex failure has feedback even without a recovery button', () => {
  render(React.createElement(TurnFailureCard, {
    runtimeId: 'codex', error: 'Private diagnostic', errorKind: 'network', isLatest: false,
  }));
  openFeedback();
  assert.deepEqual(messages, expected({
    title: "Ritemark couldn't reach ChatGPT",
    line: 'Check your connection, then send your message again.',
  }));
});

test('fallback failure links after the line and sends its visible words', () => {
  render(React.createElement(TurnFailureCard, {
    runtimeId: 'codex', error: 'Send your message again.', isLatest: true,
  }));
  assert.match(container.textContent ?? '', /^Send your message again\.\s*Tell us about this$/);
  openFeedback();
  assert.deepEqual(messages, expected({ title: 'ChatGPT couldn’t answer.', line: 'Send your message again.' }));
});

test('ordinary slash wording stays in the feedback quote', () => {
  const title = 'Claude limit';
  for (const message of [
    "You've used Claude's limit for now. It resets at 3pm (Europe/Tallinn).",
    'A/B', 'and/or', '/login', 'Error 404: /v1/messages', 'Open Notes.docx.',
  ]) {
    render(React.createElement(RuntimeNotice, { title, message, feedback: true }));
    openFeedback();
    assert.deepEqual(messages, expected({ title, line: message }), message);
  }
});

test('unsafe visible diagnostics never enter the feedback payload', () => {
  for (const error of [
    'Could not read /Users/example/file.txt', 'Could not read ./private/file.txt',
    'Could not read /a/b', 'Could not read /report.docx', 'Could not read ~/Notes',
    'Could not read ../Notes', 'Could not read a/b/c', 'Could not read dir/file.docx',
    'Could not read project/Private notes.docx',
    String.raw`Could not read C:\Notes`, String.raw`Could not read \\server\share`,
    'Request failed at https://example.test/?token=example', '{"error":"raw provider payload"}',
    'TypeError: raw renderer diagnostics',
  ]) {
    render(React.createElement(TurnFailureCard, {
      runtimeId: 'codex', error, isLatest: true,
    }));
    openFeedback();
    assert.deepEqual(messages, expected());
  }
});

test('successful notices have no failure link', () => {
  render(React.createElement(RuntimeNotice, {
    title: 'You’re signed in', message: 'Send your message again.', tone: 'success',
  }));
  assert.ok(!container.textContent?.includes('Tell us about this'));
});

test('the model switched success card has no failure link', () => {
  useAISidebarStore.setState({
    activeConversationId: 'switched',
    conversations: { switched: createConversationState('switched', { selectedModel: 'fallback' }) },
    defaultClaudeModel: 'fallback',
  });
  render(React.createElement(TurnFailureCard, {
    runtimeId: 'claude-code', error: 'Model unavailable', errorKind: 'model',
    errorDetail: { model: 'unavailable' }, isLatest: true,
  }));
  assert.match(container.textContent ?? '', /Now using fallback/);
  assert.doesNotMatch(container.textContent ?? '', /Tell us about this/);
});

test('Claude plan-limit card starts and cancels the existing ChatGPT sign-in, and reports a limit', () => {
  const turn = {
    id: 'limited', userPrompt: 'Rewrite this paragraph', timestamp: 1, isRunning: false,
    result: { error: 'At limit', errorKind: 'limit', errorDetail: { limit: 'plan' } },
  } as const;
  const chat = createConversationState('limit-chat', {
    selectedAgent: 'claude-code', selectedModel: 'previous-model',
    pendingRuntime: { runtimeId: 'claude-code', modelId: 'previous-model', mode: 'auto' },
    agentConversation: [turn as never],
  });
  const hydrated = { phase: 'ready', error: null, refreshing: false } as const;
  useAISidebarStore.setState({
    activeConversationId: chat.id, conversations: { [chat.id]: chat }, isOnline: true,
    runtimeHydration: { 'claude-code': hydrated, codex: hydrated, opencode: hydrated, gemini: hydrated },
    setupStatus: { state: 'ready', cliInstalled: true, runnable: true, authenticated: true, authMethod: 'claude-oauth', diagnostics: [], repairAction: null, error: null },
    codexStatus: { ...useAISidebarStore.getState().codexStatus, enabled: true, state: 'needs-auth' },
    codexModels: [{ id: 'alternate-model', label: 'Alternate', description: '' }],
    geminiAvailability: { state: 'not-installed', usable: false, detail: null },
    opencodeEnabled: false,
  });
  const props = {
    runtimeId: 'claude-code', error: 'At limit', errorKind: 'limit', errorDetail: { limit: 'plan' },
    isLatest: true, userPrompt: turn.userPrompt, turnId: turn.id,
  } as const;
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === label);
  const click = (label: string) => {
    const node = button(label);
    assert.ok(node, label);
    const event = document.createEvent('MouseEvent');
    event.initEvent('click', true, true);
    flushSync(() => node.dispatchEvent(event));
  };
  render(React.createElement(TurnFailureCard, props));
  assert.match(container.textContent ?? '', /Try again later. To keep going now, sign in to ChatGPT. Any ChatGPT plan works, free included./);
  click('Continue with ChatGPT');
  assert.equal(useAISidebarStore.getState().composerSignIn?.runtimeId, 'codex');
  assert.ok(button('Waiting for ChatGPT…')?.hasAttribute('disabled'));
  assert.ok(button('Waiting for ChatGPT…')?.querySelector('.animate-spin'));
  // ChatGPT's sign-in shows in the message box, so the card keeps only its Waiting button (Experience lead, 21 Dec).
  assert.doesNotMatch(container.textContent ?? '', /Finish signing in/);
  assert.equal(button('Cancel'), undefined);
  flushSync(() => useAISidebarStore.getState().cancelComposerSignIn());
  assert.ok(button('Continue with ChatGPT'));
  assert.match(container.textContent ?? '', /ChatGPT sign-in didn't finish./);
  assert.equal(useAISidebarStore.getState().conversations[chat.id].pendingRuntime.modelId, 'previous-model');
  messages.length = 0;
  openFeedback();
  assert.deepEqual(messages, [{
    type: 'agent:openFeedback', options: {
      from: 'failure_card',
      quote: { title: "You've used Claude's limit for now", line: 'Try again later. To keep going now, sign in to ChatGPT. Any ChatGPT plan works, free included.' },
      failure: { runtimeId: 'claude-code', limit: 'plan' },
    },
  }]);
  render(React.createElement(TurnFailureCard, { ...props, isLatest: false }));
  assert.equal(button('Continue with ChatGPT'), undefined);
  assert.doesNotMatch(container.textContent ?? '', /sign in to ChatGPT/);
});

test.after(() => root.unmount());

test('the extension test runner includes both feedback suites', () => {
  const runner = fileURLToPath(new URL('../../../../scripts/run-test-shard.mjs', import.meta.url));
  const commands = execFileSync(process.execPath, [runner, '--list'], { encoding: 'utf8' }).trimEnd().split('\n');
  assert.ok(commands.includes('npx tsx webview/src/components/ai-sidebar/answerFeedback.test.ts'));
  assert.ok(commands.includes('npx tsx webview/src/components/ai-sidebar/failureFeedback.test.ts'));
});
