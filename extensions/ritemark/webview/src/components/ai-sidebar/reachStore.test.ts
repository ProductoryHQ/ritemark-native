/**
 * Sprint 186 R9 (review of #1265): each chat's reach is kept per AI, so a late report from the chat's earlier AI
 * never replaces its current AI's list; a deleted chat drops it.
 * Run (from webview/): npx tsx src/components/ai-sidebar/reachStore.test.ts
 */
import assert from 'node:assert/strict';
import { useAISidebarStore } from './store';

const CHAT = '66666666-6666-4666-8666-666666666666';
const reach = (runtimeId: string, name: string) => useAISidebarStore.getState().handleExtensionMessage({
  type: 'agent:reach', conversationId: CHAT, runtimeId, items: [{ kind: 'command', name, origin: 'ai-own' }],
} as never);

reach('opencode', 'init');
reach('claude-code', 'review'); // late, from the chat's earlier AI
const byAi = useAISidebarStore.getState().reachByConversation[CHAT];
assert.deepEqual(byAi?.opencode?.map((i) => i.name), ['init'], 'OpenCode’s list stays');
assert.deepEqual(byAi?.['claude-code']?.map((i) => i.name), ['review'], 'Claude’s is kept apart');
reach('opencode', 'share');
assert.deepEqual(useAISidebarStore.getState().reachByConversation[CHAT]?.opencode?.map((i) => i.name), ['share'], 'a new report replaces');

useAISidebarStore.getState().handleExtensionMessage({
  type: 'conversation/result', requestId: 'x', operation: 'conversation/delete', ok: true, data: { conversationId: CHAT, undoToken: 'u' },
} as never);
assert.equal(useAISidebarStore.getState().reachByConversation[CHAT], undefined, 'a deleted chat drops its reach');
console.log('reachStore: ok');
