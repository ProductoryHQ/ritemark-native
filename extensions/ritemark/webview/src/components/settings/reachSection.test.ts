/**
 * Sprint 186 R9 (PR 5b): "What each AI can use" and "Each AI's own". Run (from webview/): npx tsx src/components/settings/reachSection.test.ts
 */
import assert from 'node:assert/strict';
import { ageWords, filterEachAiOwn, reachColumns } from './ReachSection';
import type { EachAiOwnRowV1 } from '../../../../src/settings/reachSettings';

// The per-item table is tested in src/runtime/reachTable.test.ts and in reachTable.test.ts beside this file.

// Columns: the model menu's order, without an AI Settings hides (review of #1266)
assert.deepEqual(reachColumns({ gemini: true, opencode: true }), ['claude-code', 'codex', 'opencode', 'gemini']);
assert.deepEqual(reachColumns({ gemini: false, opencode: false }), ['claude-code', 'codex']);

assert.equal(ageWords(0, 30_000), 'just now');
assert.equal(ageWords(0, 5 * 60_000), '5 min ago');
assert.equal(ageWords(0, 130 * 60_000), '2 h ago');

// The place's search (name, id, path, description) and sort (name, recently modified)
const row = (name: string, extra: Partial<EachAiOwnRowV1> = {}): EachAiOwnRowV1 => ({
  kind: 'agent', id: name.toLowerCase(), name, description: '', filePath: `/w/.claude/agents/${name}.md`,
  displayPath: `.claude/agents/${name}.md`, scope: 'project', modifiedAt: 0, ...extra,
});
const rows = [row('Writer', { modifiedAt: 5 }), row('Auditor', { modifiedAt: 3, description: 'Checks sources' }), row('Deploy', { kind: 'command', displayPath: '~/.claude/commands/deploy.md', modifiedAt: 2 })];
assert.deepEqual(filterEachAiOwn(rows, '', 'name').map((r) => r.name), ['Auditor', 'Deploy', 'Writer']);
assert.deepEqual(filterEachAiOwn(rows, '', 'recent').map((r) => r.name), ['Writer', 'Auditor', 'Deploy']);
assert.deepEqual(filterEachAiOwn(rows, 'sources', 'name').map((r) => r.name), ['Auditor'], 'by description');
assert.deepEqual(filterEachAiOwn(rows, '~/.claude', 'name').map((r) => r.name), ['Deploy'], 'by path');
assert.deepEqual(filterEachAiOwn(rows, 'WRIT', 'name').map((r) => r.name), ['Writer'], 'by name, any case');
console.log('reachSection: ok');
