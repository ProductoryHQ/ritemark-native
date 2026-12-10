/**
 * Sprint 186 R9 (PR 5a): THIS chat's / list, grouped by where each command comes from.
 * Run (from webview/): npx tsx src/components/ai-sidebar/slashCommands.test.ts
 */
import assert from 'node:assert/strict';
import { BUILTIN_COMMANDS, chatCommands } from './slashCommands';
import type { DiscoveredCommand } from './types';

const d = (id: string, provenance: DiscoveredCommand['provenance'], scope: DiscoveredCommand['scope'] = 'project', source: DiscoveredCommand['source'] = 'skills'): DiscoveredCommand =>
  ({ id, name: id, description: `${id} words`, source, filePath: `/x/${id}`, provenance, scope });
const discovered = [
  d('cite-sources', 'codex'),            // .agents/skills: every AI
  d('both', 'shared'),                   // in .agents and .claude
  d('deploy', 'claude', 'project', 'commands'), // .claude/commands: Claude only
  d('my-habit', 'claude', 'user'),       // ~/.claude: Claude's own
  d('clear', 'codex'),                   // a built-in's name: the built-in wins
];
const byOrigin = (list: ReturnType<typeof chatCommands>) => ({
  ritemark: list.filter((c) => c.origin === 'ritemark').length,
  project: list.filter((c) => c.origin === 'project').map((c) => c.id),
  own: list.filter((c) => c.origin === 'ai-own').map((c) => c.id),
});

// Claude: everything, plus what Claude reported (its own commands; a project skill it reports is not repeated)
const claude = chatCommands(discovered, [
  { kind: 'command', name: 'review', origin: 'ai-own', description: 'Review the diff' },
  { kind: 'skill', name: 'cite-sources', origin: 'project' },
  { kind: 'agent', name: 'Explore', origin: 'ai-own' },
  { kind: 'connector', name: 'linear', origin: 'ai-own' },
], 'claude-code');
assert.deepEqual(byOrigin(claude), { ritemark: BUILTIN_COMMANDS.length, project: ['cite-sources', 'both', 'deploy'], own: ['my-habit', 'review'] });
assert.equal(claude.filter((c) => c.id === 'clear').length, 1, 'a built-in is never shadowed');

// OpenCode: no .claude commands any more (they used to show in every chat), plus OpenCode's own from ACP
const opencode = chatCommands(discovered, [{ kind: 'command', name: 'init', origin: 'ai-own', description: 'Create AGENTS.md' }], 'opencode');
assert.deepEqual(byOrigin(opencode), { ritemark: BUILTIN_COMMANDS.length, project: ['cite-sources', 'both'], own: ['init'] });

// Codex: the project's skills only; nothing read from ChatGPT
assert.deepEqual(byOrigin(chatCommands(discovered, undefined, 'codex')).own, []);

console.log('slashCommands: ok');
