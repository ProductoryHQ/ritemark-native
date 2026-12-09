/** Sprint 186 R5: `.agents/skills` reaches Claude as a local plugin, only when the project has it. */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { projectSkillsPluginRoot, projectSkillsPlugins } from './projectSkills';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-project-skills-'));
const all = ['user', 'project', 'local'];
const base = path.join(root, 'plugin-roots');

try {
  // No folder: no plugin, and nothing is created.
  const empty = path.join(root, 'empty');
  fs.mkdirSync(empty);
  assert.deepEqual(projectSkillsPlugins(empty, all, base), []);
  assert.equal(fs.existsSync(path.join(empty, '.agents')), false, 'Ritemark creates no .agents folder');

  // .agents without skills: no plugin.
  const rolesOnly = path.join(root, 'roles-only');
  fs.mkdirSync(path.join(rolesOnly, '.agents', 'roles'), { recursive: true });
  assert.deepEqual(projectSkillsPlugins(rolesOnly, all, base), []);

  // .agents/skills: the plugin root is .agents.
  const withSkills = path.join(root, 'with-skills');
  fs.mkdirSync(path.join(withSkills, '.agents', 'skills', 'probe'), { recursive: true });
  fs.writeFileSync(path.join(withSkills, '.agents', '.mcp.json'), '{"mcpServers":{}}');
  const pluginRoot = projectSkillsPluginRoot(withSkills, base);
  assert.deepEqual(projectSkillsPlugins(withSkills, all, base), [{ type: 'local', path: pluginRoot }]);
  // The plugin root is Ritemark's, outside the project, and holds only the manifest and the skills link:
  // never .agents itself, whose .mcp.json, agents, commands and hooks Claude would load too.
  assert.ok(!pluginRoot.startsWith(withSkills), 'plugin root is outside the project');
  assert.deepEqual(fs.readdirSync(pluginRoot).sort(), ['.claude-plugin', 'skills']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(pluginRoot, '.claude-plugin', 'plugin.json'), 'utf8')), { name: 'project' });
  assert.equal(fs.realpathSync(path.join(pluginRoot, 'skills')), fs.realpathSync(path.join(withSkills, '.agents', 'skills')));
  // A second call reuses it.
  assert.deepEqual(projectSkillsPlugins(withSkills, all, base), [{ type: 'local', path: pluginRoot }]);
  // Another project gets its own root.
  assert.notEqual(projectSkillsPluginRoot(path.join(root, 'other'), base), pluginRoot);

  // A run that reads no project settings (title generator) gets none.
  assert.deepEqual(projectSkillsPlugins(withSkills, [], base), []);
  assert.deepEqual(projectSkillsPlugins(withSkills, ['user'], base), []);
  assert.deepEqual(projectSkillsPlugins(undefined, all, base), []);

  // A link for .agents or for skills is not followed (it could point outside the project).
  const outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(outside, 'skills'), { recursive: true });
  const linked = path.join(root, 'linked');
  fs.mkdirSync(linked);
  fs.symlinkSync(outside, path.join(linked, '.agents'));
  assert.deepEqual(projectSkillsPlugins(linked, all, base), []);
  const linkedSkills = path.join(root, 'linked-skills');
  fs.mkdirSync(path.join(linkedSkills, '.agents'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'skills'), path.join(linkedSkills, '.agents', 'skills'));
  assert.deepEqual(projectSkillsPlugins(linkedSkills, all, base), []);

  // The person's own .claude/skills: a .claude folder alone gives no plugin, and settingSources is not changed
  // (Claude reads .claude/skills through it; the live init check listed both folders' skills, research/live-checks.md).
  const both = path.join(root, 'both');
  fs.mkdirSync(path.join(both, '.claude', 'skills', 'mine'), { recursive: true });
  assert.deepEqual(projectSkillsPlugins(both, all, base), []);
  const sources = ['user', 'project', 'local'];
  projectSkillsPlugins(withSkills, sources, base);
  assert.deepEqual(sources, ['user', 'project', 'local']);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

// Both Claude option builders pass it, after settingSources.
const runner = fs.readFileSync(path.join(__dirname, 'AgentRunner.ts'), 'utf8');
assert.equal((runner.match(/\.\.\.withProjectSkills\(/g) ?? []).length, 2, 'one-shot and session runs both pass .agents/skills');
// Each sits after settingSources and never replaces it.
assert.equal([...runner.matchAll(/settingSources: [^\n]+\n\s+\.\.\.withProjectSkills\(/g)].length, 2);

console.log('projectSkills: ok');
