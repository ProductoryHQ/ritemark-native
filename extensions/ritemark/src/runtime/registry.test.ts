/**
 * Sprint 180 PR 3a: one runtime registry. Pins every list that now derives from
 * `RUNTIME_ORDER` exactly as it was before the registry, so the refactor
 * changes no behaviour: order, labels, capabilities, defaults and the
 * unattended paths. When Gemini is added (PR 3), this test is where its rows
 * are pinned too.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { RUNTIME_ORDER, isAgentId } from './registry';
import { RUNTIME_CAPABILITIES, capabilitiesFor } from './capabilities';
import { RUNTIME_LABELS, listReadyAlternatives, type RuntimeAvailabilities } from './availability';
import { BOARD_AGENTS } from '../taskBoard/protocol';
import { AI_ORDER, AI_NAMES } from '../guidance/readyRequest';
import { readLastReadyAi } from '../guidance/guidanceStore';
import { decodeHomeRequest } from '../projects/protocol';
import { STORED_RUNTIME_IDS, decodeLastFailure } from '../conversations/types';
import { countedAgentStep } from '../flows/flowTurnCounts';
import type { AgentId } from '../agent/types';

const TODAY = ['claude-code', 'codex', 'opencode'];
const source = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// ── The registry ────────────────────────────────────────────────────────────

assert.deepEqual([...RUNTIME_ORDER], TODAY);
for (const id of TODAY) assert.equal(isAgentId(id), true, id);
for (const other of ['gemini', 'legacy-ritemark', 'Claude', '', null, undefined, 1]) assert.equal(isAgentId(other), false, String(other));

// ── Labels and capabilities, unchanged ──────────────────────────────────────

assert.deepEqual(RUNTIME_LABELS, { 'claude-code': 'Claude', codex: 'ChatGPT', opencode: 'OpenCode' });
assert.deepEqual(AI_NAMES, { 'claude-code': 'Claude', codex: 'ChatGPT', opencode: 'OpenCode' });
assert.deepEqual(Object.keys(RUNTIME_CAPABILITIES), TODAY);
assert.deepEqual(RUNTIME_CAPABILITIES, {
  'claude-code': { planFirst: true, liveModeSwitch: true, structuredPlanSteps: false, thinkingEffortSource: 'model-catalog', browserContext: true, backgroundWork: true, unattendedRun: true },
  codex: { planFirst: true, liveModeSwitch: false, structuredPlanSteps: true, thinkingEffortSource: 'model-catalog', browserContext: true, backgroundWork: false, unattendedRun: true },
  opencode: { planFirst: false, liveModeSwitch: false, structuredPlanSteps: false, thinkingEffortSource: 'runtime-live', browserContext: false, backgroundWork: false, unattendedRun: true },
});
assert.equal(capabilitiesFor('gemini' as AgentId).unattendedRun, false, 'an unknown runtime never runs unattended');

// ── Each derived list, as it was ────────────────────────────────────────────

assert.deepEqual([...BOARD_AGENTS], TODAY, 'task board');
assert.deepEqual([...AI_ORDER], TODAY, 'ready request fallback order');
assert.deepEqual([...STORED_RUNTIME_IDS], [...TODAY, 'legacy-ritemark'], 'stored conversations');

const ready: RuntimeAvailabilities = Object.fromEntries(TODAY.map((id) => [id, { state: 'ready', usable: true, detail: null }])) as RuntimeAvailabilities;
assert.deepEqual(listReadyAlternatives(ready, 'codex'), ['claude-code', 'opencode'], 'availability keeps its order');

for (const id of TODAY) {
  assert.equal(readLastReadyAi({ get: () => id } as never), id, `guidance memory keeps ${id}`);
  assert.deepEqual(decodeHomeRequest({ type: 'home/sign-in', ai: id }), { ok: true, request: { type: 'home/sign-in', ai: id } }, `Home ${id}`);
  assert.deepEqual(decodeLastFailure({ runtimeId: id, kind: 'limit' }), { runtimeId: id, kind: 'limit' }, `conversation failure ${id}`);
}
assert.equal(readLastReadyAi({ get: () => 'gemini' } as never), undefined);
assert.deepEqual(decodeHomeRequest({ type: 'home/sign-in', ai: 'gemini' }), { ok: false, reason: 'home/sign-in: ai must be claude-code, codex or opencode' }, 'Home refusal text unchanged');
assert.equal(decodeLastFailure({ runtimeId: 'gemini', kind: 'limit' }), undefined);

// Lists in modules that import `vscode`, read from source.
const status = source('ai/aiStatusItem.ts');
assert.match(status, /const PROBE_COST: Record<AgentId, number> = \{ opencode: 0, 'claude-code': 1, codex: 2 \};/, 'AI status probes OpenCode, then Claude, then ChatGPT');
assert.match(status, /return isAgentId\(value\) \? value : 'claude-code';/, 'AI status falls back to Claude');
assert.match(source('conversations/protocol.ts'), /const DISPATCHABLE_RUNTIME_IDS = new Set<AgentId>\(RUNTIME_ORDER\);/);
assert.match(source('views/UnifiedViewProvider.ts'), /RUNTIME_ORDER\.map\(\(id\): \[AgentId, AgentRuntime\] => \[id, createRuntime\(id\)\]\)/);

// No host file keeps a list of its own.
const hostFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return hostFiles(full);
  return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
});
const src = path.join(__dirname, '..');
const handKept = hostFiles(src).filter((file) => /\[\s*'claude-code',\s*'codex',\s*'opencode'/.test(fs.readFileSync(file, 'utf8')));
assert.deepEqual(handKept.map((file) => path.relative(src, file)), [path.join('runtime', 'registry.ts')], 'only the registry lists the runtimes');

// ── Unattended paths ────────────────────────────────────────────────────────

// Scheduled agents: still Claude by default, and the handler refuses a runtime without `unattendedRun`.
const handler = source('daemon/handlers/AgentTaskHandler.ts');
assert.match(handler, /runtimeId: AgentId = 'claude-code'\)/, 'scheduled agents default to Claude');
assert.match(handler, /if \(!capabilitiesFor\(runtimeId\)\.unattendedRun\) \{\n\s+throw/);
assert.match(source('daemon/Scheduler.ts'), /return new AgentTaskHandler\(id, config, filePath\);/, 'the scheduler passes no runtime');

// Flows: the agent node types are Claude and ChatGPT, both unattended; a runtime without it is refused, uncounted.
assert.match(source('flows/types.ts'), /type: 'trigger' \| 'llm-prompt' \| 'image-prompt' \| 'save-file' \| 'claude-code' \| 'codex';/);
for (const id of ['claude-code', 'codex'] as const) assert.equal(capabilitiesFor(id).unattendedRun, true, id);

void (async () => {
  const counted: string[] = [];
  const count = (_key: string, runtimeId: string, _source: string, outcome: string) => { counted.push(`${runtimeId}:${outcome}`); };
  assert.equal(await countedAgentStep('codex', undefined, async () => 'done', count), 'done');
  assert.deepEqual(counted, ['codex:arrived']);
  let ran = false;
  await assert.rejects(countedAgentStep('gemini' as AgentId, undefined, async () => { ran = true; }, count), /does not run Flow steps/);
  assert.equal(ran, false);
  assert.deepEqual(counted, ['codex:arrived'], 'a refused step is not counted');
  console.log('runtime registry: all checks passed');
})().catch((error) => { console.error(error); process.exit(1); });
