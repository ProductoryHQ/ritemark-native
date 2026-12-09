/**
 * Review of #1263 (tasks.md L23): a role's step is drawn at the top of ITS turn, never under the answers; it names
 * the skills the role starts with; a role gone from the team shows none; a deleted chat drops it.
 * Run with (from webview/): npx tsx src/components/ai-sidebar/team/roleStep.test.ts
 */
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { useAISidebarStore, hydrateConversations } from '../store';
import { createConversationState } from '../conversationState';
import { roleStepLine } from './teamModel';

const { renderToStaticMarkup } = await import('react-dom/server');
const { UnifiedConversationView } = await import('../UnifiedConversationView');

const CHAT = '55555555-5555-4555-8555-555555555555';
const turn = (id: string, prompt: string, answer: string, timestamp: number) => ({
  id, conversationId: CHAT, userPrompt: prompt, activities: [], isRunning: false, isPlan: false, planHandled: false, timestamp,
  result: { text: answer, filesModified: [] },
});
const chat = createConversationState(CHAT, {
  roleId: 'writer',
  agentConversation: [turn('t1', 'FIRST PROMPT', 'FIRST ANSWER', 1), turn('t2', 'SECOND PROMPT', 'SECOND ANSWER', 2)] as never,
});
hydrateConversations([chat], CHAT);
const roles = [{ id: 'writer', name: 'Writer', serves: '', face: 'writer', startsWithSkills: [], never: '', body: '', notesCount: 0, notesTruncated: false }];
// A server render reads the store's initial state.
Object.assign(useAISidebarStore.getInitialState(), {
  ...useAISidebarStore.getState(),
  teamRoles: roles,
  roleTurnContexts: { [CHAT]: { roleId: 'writer', turnId: 't2', notesCount: 3, startsWithSkills: ['cite-sources'] } },
});
const html = renderToStaticMarkup(createElement(UnifiedConversationView));
const step = html.indexOf('data-role-step');
assert.ok(step > 0, 'the step is drawn');
assert.ok(html.indexOf('FIRST ANSWER') < step, 'after the earlier turn');
assert.ok(step < html.indexOf('SECOND PROMPT'), 'at the top of its own turn, before its prompt');
assert.ok(step < html.indexOf('SECOND ANSWER'), 'never under the answer');
assert.ok(html.includes('Writer read the role and 3 notes. Starts with cite-sources.'));

// A role gone from the team: no step.
Object.assign(useAISidebarStore.getInitialState(), { teamRoles: [] });
assert.ok(!renderToStaticMarkup(createElement(UnifiedConversationView)).includes('data-role-step'), 'a removed role shows no step');

// The wording, skills included.
assert.equal(roleStepLine('Writer', { notesCount: 0, startsWithSkills: ['a', 'b'] }), 'Writer read the role. No notes yet. Starts with a, b.');

// A deleted chat drops its step.
useAISidebarStore.setState({ roleTurnContexts: { [CHAT]: { roleId: 'writer', turnId: 't2' } } } as never);
useAISidebarStore.getState().handleExtensionMessage({
  type: 'conversation/result', requestId: 'x', operation: 'conversation/delete', ok: true, data: { conversationId: CHAT, undoToken: 'u' },
} as never);
assert.equal(useAISidebarStore.getState().roleTurnContexts[CHAT], undefined);

console.log('roleStep: ok');
