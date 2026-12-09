/**
 * Sprint 186 R9 (PR 5b): "Each AI's own" moved, never removed (CLAUDE.md hard rule 1). Every agent and command the
 * Agents place showed (its Agents and Commands sections) is a row in Settings, with its file for every action.
 * Run: npx tsx src/settings/reachSettings.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { discoverAgents, discoverCommands } from '../agent/discovery';
import { recordReach } from '../runtime/reach';
import { reachSettings } from './reachSettings';

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-each-ai-own-'));
fs.mkdirSync(path.join(ws, '.claude', 'agents'), { recursive: true });
fs.mkdirSync(path.join(ws, '.claude', 'commands'), { recursive: true });
fs.writeFileSync(path.join(ws, '.claude', 'agents', 'reviewer.md'), '---\nname: reviewer\ndescription: Reviews a draft\n---\nYou review.\n');
fs.writeFileSync(path.join(ws, '.claude', 'commands', 'deploy.md'), '---\ndescription: Deploy the site\n---\nDeploy.\n');
fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# Instructions\n');
fs.mkdirSync(path.join(ws, '.agents', 'skills', 'cite-sources'), { recursive: true });
fs.writeFileSync(path.join(ws, '.agents', 'skills', 'cite-sources', 'SKILL.md'), '---\nname: cite-sources\ndescription: Cite\n---\nBody\n');

// What the Agents place's Agents and Commands sections listed (AgentLibraryViewProvider: agents that are not
// instruction files, and every discovered command).
const before = [
  ...discoverAgents(ws).filter((agent) => !agent.isMainAgent).map((agent) => agent.filePath),
  ...discoverCommands(ws).filter((command) => command.source === 'commands').map((command) => command.filePath),
].sort();
const TOOLS = [{ group: 'board', name: 'card_add', description: 'Adds a card' }];
const data = reachSettings(ws, TOOLS);
const after = data.eachAiOwn.map((row) => row.filePath).sort();
assert.deepEqual(after, before, 'every agent and command is still reachable, by its file');
assert.ok(data.eachAiOwn.some((row) => row.kind === 'agent' && row.name.toLowerCase().includes('reviewer') && row.scope === 'project'));
assert.ok(data.eachAiOwn.some((row) => row.kind === 'command' && row.id === 'deploy'));
assert.ok(!data.eachAiOwn.some((row) => row.filePath.endsWith('CLAUDE.md')), 'instruction files stay in the Agents place');
assert.ok(!data.eachAiOwn.some((row) => row.filePath.includes(`${path.sep}.agents${path.sep}`)), 'the project’s skills stay in the Agents place');

// The table's data
assert.ok(data.ritemarkTools.length > 0);
assert.deepEqual(data.projectSkills, ['cite-sources']);
recordReach('opencode', [{ kind: 'command', name: 'init', origin: 'ai-own' }], 1000);
assert.deepEqual(reachSettings(ws, TOOLS).byRuntime.opencode, { items: [{ kind: 'command', name: 'init', origin: 'ai-own' }], at: 1000 });

fs.rmSync(ws, { recursive: true, force: true });
console.log('reachSettings: ok');
