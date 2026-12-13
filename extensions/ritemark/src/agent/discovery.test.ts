import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import { makeTempDir } from '../testing/tempDir';
import { discoverAgents, listProjectClaudeNames, listProjectSkills } from './discovery';

test('online-only instructions, agents, commands and skills keep their names', t => {
  const root = fs.realpathSync(makeTempDir('cloud-discovery-'));
  const files = ['AGENTS.md', 'CLAUDE.md', '.claude/agents/online.md', '.claude/commands/ask.md', '.agents/skills/report/SKILL.md']
    .map(relative => path.join(root, relative));
  for (const file of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '---\nname: read-me\ndescription: hidden\n---\n');
  }
  t.mock.method(os, 'homedir', () => root);
  mockCloudFiles(t, 'darwin', files);
  const agents = discoverAgents(root).filter(agent => agent.scope === 'project');
  assert.deepEqual(agents.map(agent => agent.id).sort(), ['AGENTS', 'CLAUDE', 'online']);
  assert.ok(agents.every(agent => !agent.hasFrontmatter));
  assert.deepEqual(listProjectClaudeNames(root), ['ask']);
  assert.deepEqual(listProjectSkills(root), [{ name: 'report', description: '' }]);
});
