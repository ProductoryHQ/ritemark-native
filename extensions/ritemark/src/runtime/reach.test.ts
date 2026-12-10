/**
 * Sprint 186 R9 (PR 5a): fixture tests for what each AI can reach, from Claude's init (+ supportedCommands) and
 * from ACP's available_commands_update. Run: npx tsx src/runtime/reach.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { acpReach, claudeReach, REACH_LIMIT } from './reach';
import { discoverCommands, listProjectClaudeNames, listProjectSkillNames } from '../agent/discovery';

// Claude: a real-shaped init (SDK 0.3.337 SDKSystemMessage), names only.
const init = {
  type: 'system', subtype: 'init', session_id: 's1',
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

// Review of #1265: the project's own .claude skills (no prefix in init) are the project's, not Claude's own.
assert.deepEqual(claudeReach({ skills: ['house-style'], slash_commands: ['deploy'] }, null, [], ['house-style', 'deploy']).map((i) => i.origin), ['project', 'project']);

// Bounds: names are identifiers, words are cut, lists capped.
const long = 'x'.repeat(500);
const bounded = acpReach([
  { name: 'ok', description: long, input: { hint: long } },
  { name: 'has space' }, { name: 'a'.repeat(65) }, { name: '<script>' },
  ...Array.from({ length: 300 }, (_, i) => ({ name: `c${i}` })),
], []);
assert.equal(bounded[0].description?.length, 200);
assert.equal(bounded[0].hint?.length, 200);
assert.ok(bounded.every((i) => /^[\w:.-]{1,64}$/.test(i.name)), 'odd names dropped');
assert.ok(bounded.length <= REACH_LIMIT);

// Through the real discovery (review of #1265): ids, not display names, so ACP's `cite-sources` is the project's.
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-reach-'));
fs.mkdirSync(path.join(ws, '.agents', 'skills', 'cite-sources'), { recursive: true });
// `name` as the Agent Skills spec has it (the folder's name); the list shows it as "Cite Sources"
fs.writeFileSync(path.join(ws, '.agents', 'skills', 'cite-sources', 'SKILL.md'), '---\nname: cite-sources\ndescription: Cite every claim\n---\nBody\n');
// no `name` at all: the hyphenated folder is the id
fs.mkdirSync(path.join(ws, '.agents', 'skills', 'meeting-notes'), { recursive: true });
fs.writeFileSync(path.join(ws, '.agents', 'skills', 'meeting-notes', 'SKILL.md'), '---\ndescription: Notes from a meeting\n---\nBody\n');
fs.mkdirSync(path.join(ws, '.claude', 'skills', 'house-style'), { recursive: true });
fs.writeFileSync(path.join(ws, '.claude', 'skills', 'house-style', 'SKILL.md'), '---\nname: house-style\ndescription: Our style\n---\nBody\n');
assert.deepEqual(listProjectSkillNames(ws).sort(), ['cite-sources', 'meeting-notes']);
assert.ok(discoverCommands(ws).some((c) => c.id === 'cite-sources' && c.name !== c.id), 'the display name differs from the id ACP sends');
assert.deepEqual(acpReach([{ name: 'cite-sources', description: 'x', input: null }], listProjectSkillNames(ws))[0].origin, 'project');
assert.ok(listProjectClaudeNames(ws).includes('house-style'));
// 'shared' only for a skill in .agents too: a Claude-only skill stays Claude's (it used to read "This project" everywhere)
const found = discoverCommands(ws);
assert.equal(found.find((c) => c.id === 'house-style')?.provenance, 'claude');
assert.equal(found.find((c) => c.id === 'cite-sources')?.provenance, 'codex');
fs.rmSync(ws, { recursive: true, force: true });

// Review of #1265: names in any script, and connectors/agents as display text.
assert.deepEqual(acpReach([{ name: 'müügitulu-eeldus', description: 'x', input: null }], []).map((i) => i.name), ['müügitulu-eeldus']);
assert.deepEqual(claudeReach({
  skills: ['müügitulu-eeldus'],
  agents: ['Code Reviewer', 'x'.repeat(65), 'bad\u0007bell'],
  mcp_servers: [{ name: 'claude.ai Gmail' }, { name: '' }, { name: 'a'.repeat(65) }],
}, null, []).map((i) => `${i.kind}:${i.name}`), ['skill:müügitulu-eeldus', 'agent:Code Reviewer', 'agent:badbell', 'connector:claude.ai Gmail']);

console.log('reach: ok');
