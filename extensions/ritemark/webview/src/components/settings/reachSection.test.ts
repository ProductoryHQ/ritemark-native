/**
 * Sprint 186 R9 (PR 5b): the "What each AI can use" cells. Run (from webview/): npx tsx src/components/settings/reachSection.test.ts
 */
import assert from 'node:assert/strict';
import { reachCells } from './ReachSection';

const data = {
  type: 'settings:reach' as const,
  ritemarkTools: Array.from({ length: 9 }, (_, i) => ({ group: 'board', name: `t${i}`, description: '' })),
  projectSkills: ['cite-sources'],
  byRuntime: { opencode: { items: [{ kind: 'command' as const, name: 'init', origin: 'ai-own' as const }, { kind: 'skill' as const, name: 'cite-sources', origin: 'project' as const }], at: 1 } },
  eachAiOwn: [],
};
assert.deepEqual(reachCells(data, 'opencode'), { ritemark: 9, project: 1, own: 1 }, 'its own tools only, not the project’s it also reported');
assert.deepEqual(reachCells(data, 'claude-code'), { ritemark: 9, project: 1, own: null }, 'not known yet');
assert.deepEqual(reachCells(data, 'codex'), { ritemark: 9, project: 1, own: null }, 'ChatGPT: never read, managed in ChatGPT');
console.log('reachSection: ok');
