import assert from 'node:assert/strict';
import { continuationPresentation } from './continuationPresentation';

const contextUnavailable = continuationPresentation({
  mode: 'context-unavailable',
  runtimeId: 'codex',
  truncated: false,
  unansweredPriorRequest: false,
});
assert.equal(contextUnavailable.title, "ChatGPT started over and doesn't see the earlier messages in this chat.");
assert.deepEqual(contextUnavailable.details, []);

// #1321: the history could not be carried over: the Experience lead's words, with the runtime's name.
const geminiLost = continuationPresentation({
  mode: 'context-unavailable',
  runtimeId: 'gemini',
  truncated: false,
  unansweredPriorRequest: false,
});
assert.equal(geminiLost.title, "Gemini started over and doesn't see the earlier messages in this chat.");

const unavailable = continuationPresentation({
  mode: 'runtime-unavailable',
  runtimeId: 'claude-code',
  truncated: false,
  unansweredPriorRequest: false,
});
assert.equal(unavailable.title, 'Claude isn’t available.');
assert.deepEqual(unavailable.details, ['Sign in, choose another agent, or start a new conversation.']);

console.log('continuationPresentation.test.ts: all tests passed');
