/**
 * Sprint 186 R9 (PR 5a): fixture tests for what each AI can reach, from Claude's init (+ supportedCommands) and
 * from ACP's available_commands_update. Run: npx tsx src/runtime/reach.test.ts
 */
import assert from 'node:assert/strict';
import { acpReach, claudeReach } from './reach';

// Claude: a real-shaped init (SDK 0.3.337 SDKSystemMessage), names only.
const init = {
  type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 's1',
  tools: ['Read', 'Edit', 'mcp__ritemark-board__card_add'],
  skills: ['project:cite-sources', 'pdf'],
  slash_commands: ['project:cite-sources', 'pdf', 'review', 'compact'],
  agents: ['general-purpose', 'Explore'],
  mcp_servers: [{ name: 'ritemark-board', status: 'connected', source: 'sdk' }, { name: 'linear', status: 'connected', source: 'user' }],
  plugins: [{ name: 'project', path: '/x' }],
};
const supported = [
  { name: 'review', description: 'Review the current diff', argumentHint: '<target>' },
  { name: 'project:cite-sources', description: 'Cite every claim' },
];
assert.deepEqual(claudeReach(init, supported, ['ritemark-board']), [
  { kind: 'skill', name: 'cite-sources', origin: 'project', description: 'Cite every claim' },
  { kind: 'skill', name: 'pdf', origin: 'ai-own' },
  { kind: 'command', name: 'review', origin: 'ai-own', description: 'Review the current diff', hint: '<target>' },
  { kind: 'command', name: 'compact', origin: 'ai-own' },
  { kind: 'agent', name: 'general-purpose', origin: 'ai-own' },
  { kind: 'agent', name: 'Explore', origin: 'ai-own' },
  { kind: 'connector', name: 'linear', origin: 'ai-own' },
], 'project skills by their prefix, Ritemark’s own servers left out, a skill listed once');
// Before supportedCommands answers: names only, nothing breaks on odd input.
assert.equal(claudeReach({ skills: 'nope', slash_commands: [1, null, 'x'], mcp_servers: [null, {}] }, null, []).length, 1);

// ACP: OpenCode's / Gemini's update, as @agentclientprotocol/sdk 1.4 AvailableCommand.
assert.deepEqual(acpReach([
  { name: 'init', description: 'Create AGENTS.md', input: null },
  { name: 'cite-sources', description: 'Cite every claim', input: { hint: '<file>' } },
  { name: '', description: 'dropped' },
  { description: 'no name' } as never,
], ['cite-sources']), [
  { kind: 'command', name: 'init', origin: 'ai-own', description: 'Create AGENTS.md' },
  { kind: 'skill', name: 'cite-sources', origin: 'project', description: 'Cite every claim', hint: '<file>' },
]);

console.log('reach: ok');
