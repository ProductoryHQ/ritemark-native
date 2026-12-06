/**
 * #1227: an answer on the approval card goes to the AI whose turn asked.
 *
 * Gemini and OpenCode both run on ACP, so their requests share "acp-" ids, and the host finds the session by the
 * answer's agentId. A Gemini answer sent as "opencode" found no session, so Gemini waited for it forever after Approve.
 *
 * Run: npx tsx webview/src/components/ai-sidebar/acpApprovalRoute.test.ts
 */
import assert from 'node:assert/strict';

const posted: Array<Record<string, unknown>> = [];
Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  acquireVsCodeApi: () => ({ postMessage: (message: Record<string, unknown>) => posted.push(message), getState() {}, setState() {} }),
});
const { useAISidebarStore } = await import('./store');
const { createConversationState } = await import('./conversationState');

function asking(runtime: 'codex' | 'opencode' | 'gemini', requestId: string): void {
  useAISidebarStore.setState({
    activeConversationId: 'chat',
    conversations: {
      chat: createConversationState('chat', {
        codexConversation: [{
          id: 'turn', timestamp: 1, userPrompt: 'kuhu jõudsid', activities: [], isRunning: true, streamingText: '', runtime,
          approval: { approvalType: 'command', requestId, command: 'ls -la "CONTENT/articles"', workingDir: '' },
        }],
      }),
    },
  });
}

function answer(runtime: 'codex' | 'opencode' | 'gemini', requestId: string, approved: boolean): Record<string, unknown> {
  asking(runtime, requestId);
  posted.length = 0;
  useAISidebarStore.getState().handleCodexApproval(requestId, approved);
  const sent = posted.find((message) => message.type === 'agent-approve');
  assert.ok(sent, `${runtime}: the answer is sent`);
  assert.equal(useAISidebarStore.getState().conversations.chat.codexConversation[0].approval, undefined, `${runtime}: the card goes away`);
  return sent;
}

const gemini = answer('gemini', 'acp-1', true);
assert.equal(gemini.agentId, 'gemini', "Gemini's Approve reaches Gemini's session (#1227)");
assert.equal(gemini.approved, true);
assert.equal(answer('gemini', 'acp-2', false).agentId, 'gemini', "and so does Gemini's Reject");
assert.equal(answer('opencode', 'acp-1', true).agentId, 'opencode', 'OpenCode is unchanged');
assert.equal(answer('codex', '17', true).agentId, 'codex', 'ChatGPT is unchanged');

// The asking turn is gone (a reload): the chat's own runtime decides, never a fixed "opencode"
{
  useAISidebarStore.setState({
    activeConversationId: 'chat',
    conversations: {
      chat: createConversationState('chat', {
        pendingRuntime: { runtimeId: 'gemini', modelId: '', mode: 'ask' },
        codexConversation: [],
      }),
    },
  });
  posted.length = 0;
  useAISidebarStore.getState().handleCodexApproval('acp-3', true);
  assert.equal(posted.find((message) => message.type === 'agent-approve')?.agentId, 'gemini', 'a Gemini chat without the asking turn');
}

console.log("✓ the card's answer goes to the AI whose turn asked (#1227)");
