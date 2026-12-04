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

console.log('openChatAiReport: all assertions passed');
