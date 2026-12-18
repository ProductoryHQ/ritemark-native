/**
 * Sprint 198 PR 7 (#1241): the per-item table: groups, where each thing comes from, missing-AI states, the layout.
 * Run: npx tsx src/runtime/reachTable.test.ts
 */
import assert from 'node:assert/strict';
import { claudeReach } from './reach';
import { columnNote, ownEntry, reachBlocks, reachLayout, reachTable, type ReachTableData } from './reachTable';

// Claude as its start message says it (the fixture shape of reach.test.ts)
const claude = claudeReach({
  skills: ['pakkumise-tegija', 'simplify', 'project:cite-sources', 'docs-kit:outline'],
  slash_commands: ['compact', 'review'],
  mcp_servers: [{ name: 'claude.ai Notion', status: 'connected' }, { name: 'figma', status: 'connected' }, { name: 'ritemark_browser' }],
}, null, ['ritemark_browser']);

const data: ReachTableData = {
  ritemarkTools: [
    { group: 'browser', name: 'browser_open', description: '' },
    { group: 'browser', name: 'browser_read', description: '' },
    { group: 'board', name: 'card_add', description: '' },
  ],
  projectSkills: [{ name: 'cite-sources', description: 'Cite' }],
  byRuntime: { 'claude-code': { items: claude, at: 1 } },
  fromFiles: {
    codex: [
      { kind: 'connector', name: 'Gmail', origin: 'ai-own', place: 'account', plugin: 'gmail' },
      { kind: 'connector', name: 'figma', origin: 'ai-own', place: 'settings' },
      { kind: 'skill', name: 'koosoleku-memo', origin: 'ai-own', place: 'folder' },
    ],
    gemini: [],
  },
  claudeFolderSkills: ['pakkumise-tegija'],
};
const columns = ['claude-code', 'codex', 'opencode', 'gemini'] as const;
const model = reachTable(data, [...columns], { 'claude-code': 'ready', codex: 'ready', opencode: 'needs-key', gemini: 'not-installed' });

// Groups in the concept's order and words
assert.deepEqual(model.groups.map((g) => g.title), ['From Ritemark', "This project's skills", "Each AI's own"]);
const ritemark = model.groups[0].rows;
assert.deepEqual(ritemark.map((r) => [r.name, r.source]), [['Browser', 'Opens and reads web pages'], ['Tasks', "The project's task board"]], 'one row per tool group');
assert.deepEqual(ritemark[0].has, { 'claude-code': true, codex: true, opencode: true, gemini: null }, 'every AI gets Ritemark’s; one that can’t run is blank, not —');

const project = model.groups[1].rows;
assert.deepEqual(project.map((r) => [r.name, r.source]), [['cite-sources', '.agents/skills in this folder']]);
assert.equal(project[0].has.codex, true);

const own = Object.fromEntries(model.groups[2].rows.map((r) => [r.name, r]));
assert.deepEqual(Object.keys(own), ['figma', 'Gmail', 'koosoleku-memo', 'Notion', 'outline', 'pakkumise-tegija', 'simplify']);
assert.equal(own.Notion.source, 'Connector in your Claude account', 'claude.ai prefix: the account');
assert.equal(own.Gmail.source, 'Plugin in your ChatGPT account', 'a ChatGPT plugin, as what it brings');
assert.equal(own['pakkumise-tegija'].source, 'Skill in your Claude folder');
assert.equal(own.simplify.source, 'Skill that comes with Claude', 'not in the folder: it comes with Claude');
assert.equal(own.outline.source, 'Skill from the docs-kit plugin');
assert.equal(own['koosoleku-memo'].source, 'Skill in your ChatGPT folder');
assert.equal(own.figma.source, 'Connector in your Claude settings · Connector in your ChatGPT settings', 'one row, both sources');
assert.deepEqual(own.figma.has, { 'claude-code': true, codex: true, opencode: null, gemini: null });
assert.deepEqual(own.Notion.has, { 'claude-code': true, codex: false, opencode: null, gemini: null }, '— where known, nothing where not');
assert.ok(!model.groups[2].rows.some((r) => r.name.startsWith('ritemark')), 'Ritemark’s own server is never an AI’s own');

// The columns say what they can't show
assert.equal(model.feet['claude-code']?.note, undefined);
assert.equal(model.feet['claude-code']?.extras, 2, 'its commands are counted, not rows');
assert.equal(model.feet.gemini?.note, 'Not on this computer');
assert.equal(model.feet.opencode?.note, 'Needs an API key');
assert.equal(model.feet.opencode?.unknown, true);
assert.equal(model.feet.gemini?.unknown, true, 'not on this computer: not known');
// Gemini's agent being fetched or refused: its own words, and blank cells (review of #1394)
for (const [state, note] of [['getting', 'Getting…'], ['cant-start', "Can't start"]] as const) {
  const m = reachTable(data, ['gemini'], { gemini: state });
  assert.equal(m.feet.gemini?.note, note);
  assert.equal(m.groups[0].rows[0].has.gemini, null, `${state}: Ritemark’s tools blank, not —`);
}
assert.deepEqual(model.feet.opencode?.manage, { kind: 'file', label: 'Open its file' });
assert.deepEqual(model.feet.gemini?.manage, { kind: 'file', label: 'Open its file', fallback: { label: 'Manage in Gemini', url: 'https://antigravity.google/docs/cli/plugins' } }, 'Gemini opens its file; the docs only without one');
assert.equal(model.feet.codex?.manage.kind === 'link' && model.feet.codex.manage.label, 'Manage in ChatGPT');
assert.equal(columnNote('codex', 'signed-out', true), 'Not signed in');
assert.equal(columnNote('claude-code', 'ready', false), 'Known after a chat with Claude');
assert.equal(columnNote('claude-code', 'checking', false), 'Checking…');

// Before Claude has chatted here, its own are not known (null, not —)
const fresh = reachTable({ ...data, byRuntime: {} }, ['claude-code', 'codex'], { 'claude-code': 'ready', codex: 'ready' });
assert.equal(fresh.groups[2].rows.find((r) => r.name === 'Gmail')?.has['claude-code'], null);

// An own item that is a command or an agent is no row
assert.equal(ownEntry('opencode', { kind: 'command', name: 'init', origin: 'ai-own' }), null);

// The narrow-width rule: below 480 px, blocks; a table whose four columns don't fit, blocks too
assert.equal(reachLayout(400, 4), 'blocks');
assert.equal(reachLayout(479, 2), 'blocks');
assert.equal(reachLayout(480, 2), 'table');
assert.equal(reachLayout(485, 4), 'blocks', 'four columns need 486 px');
assert.equal(reachLayout(520, 4), 'table', 'Settings’ 520 px column holds the table');
assert.equal(reachLayout(0, 4), 'table', 'before it is measured');
// The narrow layout: shared rows once, then each AI's own (the Experience lead, #1394)
const withClaudeOnly = reachTable({ ...data, projectSkills: [], byRuntime: { 'claude-code': { items: [...claude, { kind: 'skill', name: 'house-style', origin: 'project' }], at: 1 } } }, [...columns], { 'claude-code': 'ready', codex: 'ready', opencode: 'ready', gemini: 'ready' });
const blocks = reachBlocks(withClaudeOnly);
assert.deepEqual(blocks.shared.map((g) => [g.title, g.rows.map((r) => r.name)]), [['From Ritemark', ['Browser', 'Tasks']]], 'rows every AI can use, once');
assert.deepEqual(blocks.perAi['claude-code']?.rows.map((r) => r.name), ['cite-sources', 'house-style', 'figma', 'Notion', 'outline', 'pakkumise-tegija', 'simplify'], 'project skills only Claude reads go in its block');
const sharedSkill = reachBlocks(model);
assert.deepEqual(sharedSkill.shared.map((g) => [g.title, g.rows.map((r) => r.name)]), [['From Ritemark', ['Browser', 'Tasks']], ["This project's skills", ['cite-sources']]], '.agents/skills is shared; Gemini, which can’t run, doesn’t split it off');
assert.deepEqual(blocks.perAi.codex?.rows.map((r) => r.name), ['figma', 'Gmail', 'koosoleku-memo']);
assert.equal(blocks.perAi.gemini?.empty, true, 'known and nothing: “none found”');
assert.equal(blocks.perAi.opencode?.empty, false, 'not known yet: no “none found”');
// Only skills are project skill rows; project commands count as commands; agents are left out (review of #1394)
const kinds = reachTable({ ...data, projectSkills: [], fromFiles: {}, byRuntime: { 'claude-code': { items: [
  { kind: 'command', name: 'release', origin: 'project' },
  { kind: 'skill', name: 'house-style', origin: 'project' },
  { kind: 'agent', name: 'reviewer', origin: 'project' },
  { kind: 'agent', name: 'Explore', origin: 'ai-own' },
  { kind: 'command', name: 'compact', origin: 'ai-own' },
], at: 1 } } }, ['claude-code'], { 'claude-code': 'ready' });
assert.deepEqual(kinds.groups[1].rows.map((r) => r.name), ['house-style'], 'a .claude/commands file is no project skill');
assert.equal(kinds.feet['claude-code']?.extras, 2, 'two commands, no agents');
// A Claude plugin's MCP server: `plugin:<plugin>:<server>` (review of #1394)
assert.deepEqual(ownEntry('claude-code', { kind: 'connector', name: 'plugin:docs-kit:drive', origin: 'ai-own' }), { kind: 'connector', name: 'drive', source: 'Connector from the docs-kit plugin' });
assert.equal(ownEntry('claude-code', { kind: 'connector', name: 'figma', origin: 'ai-own' })?.source, 'Connector in your Claude settings');
// Signed out with its list unknown: how to see it; a list read from files (ChatGPT) never gets the line (#1394)
const signedOut = reachTable({ ...data, byRuntime: {} }, ['claude-code', 'codex'], { 'claude-code': 'signed-out', codex: 'signed-out' });
assert.equal(signedOut.feet['claude-code']?.signIn, "Sign in to see Claude's own skills and connectors.");
assert.equal(signedOut.feet.codex?.signIn, undefined, 'ChatGPT’s list comes from its files');
assert.equal(reachTable(data, ['claude-code'], { 'claude-code': 'signed-out' }).feet['claude-code']?.signIn, undefined, 'a list it already gave needs no sign-in line');
// A blank is not a ✓: a .claude project skill only Claude reported (OpenCode unknown, blank) goes to Claude's block
const blank = reachBlocks(reachTable({ ...data, projectSkills: [], fromFiles: {}, byRuntime: { 'claude-code': { items: [{ kind: 'skill', name: 'house-rules', origin: 'project' }], at: 1 } } }, ['claude-code', 'opencode'], { 'claude-code': 'ready', opencode: 'ready' }));
assert.deepEqual(blank.shared.map((g) => g.id), ['ritemark'], 'not shared');
assert.deepEqual(blank.perAi['claude-code']?.rows.map((r) => r.name), ['house-rules']);
assert.deepEqual(blank.perAi.opencode?.rows, []);
// No AI can run here: the shared block still lists Ritemark's rows and the project's skills (review of #1394)
const none = reachBlocks(reachTable({ ...data, byRuntime: {}, fromFiles: {} }, [...columns], { 'claude-code': 'not-installed', codex: 'not-installed', opencode: 'not-installed', gemini: 'getting' }));
assert.deepEqual(none.shared.map((g) => [g.title, g.rows.map((r) => r.name)]), [['From Ritemark', ['Browser', 'Tasks']], ["This project's skills", ['cite-sources']]]);
console.log('reachTable: ok');
