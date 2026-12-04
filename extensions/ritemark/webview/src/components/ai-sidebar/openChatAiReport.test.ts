/**
 * Sprint 181 (#746): what the open chat tells the status bar's AI item. A Claude turn that failed on its API key is a
 * refused key ("Claude: check API key"), not an ended sign-in ("Claude: sign in again").
 *
 * Run: npx tsx webview/src/components/ai-sidebar/openChatAiReport.test.ts
 */
import assert from 'node:assert/strict';
import { createConversationState, openChatAiReport } from './conversationState';

const failedTurn = (failureKind: 'authentication' | 'api-key-authentication') => ({
  id: `turn-${failureKind}`,
  isRunning: false,
  activities: [],
  result: { text: '', filesModified: [], error: 'refused', failureKind, errorKind: 'sign-in' as const },
});

const onKey = createConversationState('key', { selectedAgent: 'claude-code', agentConversation: [failedTurn('api-key-authentication')] as never });
assert.deepEqual(openChatAiReport(onKey), { agentId: 'claude-code', signInEnded: true, keyRefused: true });

const ended = createConversationState('ended', { selectedAgent: 'claude-code', agentConversation: [failedTurn('authentication')] as never });
assert.deepEqual(openChatAiReport(ended), { agentId: 'claude-code', signInEnded: true, keyRefused: false });

const fresh = createConversationState('fresh', { selectedAgent: 'claude-code' });
assert.deepEqual(openChatAiReport(fresh), { agentId: 'claude-code', signInEnded: false, keyRefused: false });

// ChatGPT on the key set up in Codex: its card's detail says the refusal was the key's
const codexTurn = (apiKey: boolean) => ({
  id: `codex-${apiKey}`,
  isRunning: false,
  runtime: 'codex' as const,
  result: { status: 'error', error: 'refused', errorKind: 'sign-in' as const, ...(apiKey ? { errorDetail: { apiKey: true as const } } : {}) },
});
const chatgptKey = createConversationState('chatgpt-key', { selectedAgent: 'codex', codexConversation: [codexTurn(true)] as never });
assert.deepEqual(openChatAiReport(chatgptKey), { agentId: 'codex', signInEnded: true, keyRefused: true });
const chatgptAccount = createConversationState('chatgpt-account', { selectedAgent: 'codex', codexConversation: [codexTurn(false)] as never });
assert.deepEqual(openChatAiReport(chatgptAccount), { agentId: 'codex', signInEnded: true, keyRefused: false });

console.log('openChatAiReport: all assertions passed');
