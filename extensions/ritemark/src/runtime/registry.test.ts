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
import { BOARD_AGENTS, type BoardCardView } from '../taskBoard/protocol';
import { ACTOR_OF_RUNTIME, runtimeOfActor } from '../taskBoard/cardTypes';
import { aiPeopleName, finishedLine } from '../../webview/src/components/tasks/taskCopy';
import { AI_ORDER, AI_NAMES } from '../guidance/readyRequest';
import { readLastReadyAi } from '../guidance/guidanceStore';
import { decodeHomeRequest } from '../projects/protocol';
import { STORED_RUNTIME_IDS, decodeLastFailure } from '../conversations/types';
import { countedAgentStep } from '../flows/flowTurnCounts';
import { agentFamily } from '../analytics/turnCounts';
import { providerOfRuntime, runtimeOfProvider, selectedAgentOnLeave } from '../welcome/welcomeState';
import { decodeCardHandoffRecord } from '../taskBoard/CardTaskStore';
import type { AgentId } from '../agent/types';

const TODAY = ['claude-code', 'codex', 'opencode'];
const source = (file: string) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// ── The registry ────────────────────────────────────────────────────────────

assert.deepEqual([...RUNTIME_ORDER], TODAY);
assert.equal(new Set(RUNTIME_ORDER).size, RUNTIME_ORDER.length, 'no runtime is listed twice');
for (const id of TODAY) assert.equal(isAgentId(id), true, id);
for (const other of ['gemini', 'legacy-ritemark', 'Claude', '', null, undefined, 1]) assert.equal(isAgentId(other), false, String(other));

// ── Labels and capabilities, unchanged ──────────────────────────────────────

assert.deepEqual(RUNTIME_LABELS, { 'claude-code': 'Claude', codex: 'ChatGPT', opencode: 'OpenCode' });
assert.deepEqual(RUNTIME_ORDER.map(aiPeopleName), ['Claude', 'ChatGPT', 'OpenCode']);
assert.deepEqual(ACTOR_OF_RUNTIME, { 'claude-code': 'claude', codex: 'codex', opencode: 'opencode' });
assert.deepEqual(['claude', 'codex', 'opencode', 'you', 'gemini'].map(runtimeOfActor), [...TODAY, undefined, undefined]);
for (const [by, label] of [['claude', 'Claude'], ['codex', 'ChatGPT'], ['opencode', 'OpenCode'], ['you', 'The agent']]) {
  const card = { result: { by, at: '', summary: '', files: [], check: [] } } satisfies Pick<BoardCardView, 'result'>;
  assert.equal(finishedLine(card as BoardCardView), `${label} finished`, by);
}
assert.match(source('../webview/src/components/ai-sidebar/conversationProjection.ts'), /return isAgentId\(runtime\) \? runtime : 'claude-code';/);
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

// Sites that used to keep their own copy, now reading the registry.
for (const id of TODAY) {
  const handoff = { schemaVersion: 1, cardId: 'abc123', taskId: 't1', runtimeId: id, state: 'running', since: '2026-12-04T00:00:00Z' };
  assert.equal(decodeCardHandoffRecord(handoff)?.runtimeId, id, `board hand-off ${id}`);
}
assert.equal(decodeCardHandoffRecord({ schemaVersion: 1, cardId: 'abc123', taskId: 't1', runtimeId: 'gemini', state: 'running', since: '2026-12-04T00:00:00Z' }), null);
assert.deepEqual(TODAY.map(providerOfRuntime), ['claude', 'chatgpt', 'opencode'], 'welcome providers');
assert.equal(providerOfRuntime('gemini'), null);
assert.deepEqual((['claude', 'chatgpt', 'opencode'] as const).map(runtimeOfProvider), TODAY);
assert.equal(selectedAgentOnLeave('chatgpt'), 'codex');
assert.match(source('views/UnifiedViewProvider.ts'), /const CATALOG_PROVIDER: Record<AgentId, 'anthropic' \| 'codex' \| 'opencode'> = \{ 'claude-code': 'anthropic', codex: 'codex', opencode: 'opencode' \};/);

// Usage events keep their allow-list exactly: a new runtime enters it only when the sprint adding it says so
// (`src/analytics/` is High tier). Until then its turns are not counted, which is the safe side.
assert.deepEqual(TODAY.map(agentFamily), ['claude', 'chatgpt', 'opencode']);
assert.equal(agentFamily('gemini'), null);
assert.match(source('analytics/events.ts'), /ai: 'claude-code' \| 'codex' \| 'opencode';/);

// Neither host nor webview files keep lists of their own: an array of the three ids, a union of exactly them, or a line comparing a
// value against all three. The exceptions are the registry, `AgentId` itself, and the usage-event allow-list above.
const IDS = ['claude-code', 'codex', 'opencode'];
const ID = `'(?:${IDS.join('|')})'`;
const arrayOfThree = (line: string) => line.includes('[') && IDS.every((id) => line.includes(`'${id}'`)) && new RegExp(`\\[\\s*${ID}\\s*,\\s*${ID}\\s*,\\s*${ID}`).test(line);
const unionOfThree = (line: string) => new RegExp(`(?<![|\\w'])\\s*${ID}\\s*\\|\\s*${ID}\\s*\\|\\s*${ID}(?:\\s*\\|\\s*(?:null|undefined))*\\s*(?![|\\w'])`).test(line)
  && IDS.every((id) => line.includes(`'${id}'`));
const comparesAll = (line: string) => IDS.every((id) => new RegExp(`[=!]==\\s*'${id}'`).test(line));
const sourceFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return sourceFiles(full);
  return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [full] : [];
});
const src = path.join(__dirname, '..');
const ALLOWED = new Set(['runtime/registry.ts:arrayOfThree', 'agent/types.ts:unionOfThree', 'analytics/events.ts:unionOfThree', 'analytics/turnCounts.ts:comparesAll']);
const handKept: string[] = [];
const webviewSrc = path.join(src, '..', 'webview', 'src');
for (const file of [...sourceFiles(src), ...sourceFiles(webviewSrc)]) {
  const rel = path.relative(src, file).split(path.sep).join('/');
  fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
    for (const [name, test] of [['arrayOfThree', arrayOfThree], ['unionOfThree', unionOfThree], ['comparesAll', comparesAll]] as const) {
      if (test(line) && !ALLOWED.has(`${rel}:${name}`)) handKept.push(`${rel}:${index + 1} ${name}`);
    }
  });
}
assert.deepEqual(handKept, [], 'only the registry lists the runtimes');
// The guard itself catches each shape.
assert.equal(arrayOfThree("const X = ['opencode', 'claude-code', 'codex'];"), true);
assert.equal(unionOfThree("  runtimeId: 'claude-code' | 'codex' | 'opencode';"), true);
assert.equal(unionOfThree("export type Surface = 'claude-code' | 'flow-llm' | 'codex' | 'opencode';"), false);
assert.equal(comparesAll("if (x !== 'claude-code' && x !== 'codex' && x !== 'opencode') return null;"), true);
assert.equal(comparesAll("<Picker visible={id === 'claude-code' || id === 'codex' || id === 'opencode'} />"), true);
assert.equal(comparesAll("if (agentId === 'opencode' || agentId === 'claude-code') {"), false);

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
