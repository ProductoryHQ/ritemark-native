/** Sprint 186 R5: `.agents/skills` reaches Claude as a local plugin, only when the project has it. */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { projectSkillsPlugins } from './projectSkills';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-project-skills-'));
const all = ['user', 'project', 'local'];

try {
  // No folder: no plugin, and nothing is created.
  const empty = path.join(root, 'empty');
  fs.mkdirSync(empty);
  assert.deepEqual(projectSkillsPlugins(empty, all), []);
  assert.equal(fs.existsSync(path.join(empty, '.agents')), false, 'Ritemark creates no .agents folder');

  // .agents without skills: no plugin.
  const rolesOnly = path.join(root, 'roles-only');
  fs.mkdirSync(path.join(rolesOnly, '.agents', 'roles'), { recursive: true });
  assert.deepEqual(projectSkillsPlugins(rolesOnly, all), []);

  // .agents/skills: the plugin root is .agents.
  const withSkills = path.join(root, 'with-skills');
  fs.mkdirSync(path.join(withSkills, '.agents', 'skills', 'probe'), { recursive: true });
  assert.deepEqual(projectSkillsPlugins(withSkills, all), [{ type: 'local', path: path.join(withSkills, '.agents') }]);

  // A run that reads no project settings (title generator) gets none.
  assert.deepEqual(projectSkillsPlugins(withSkills, []), []);
  assert.deepEqual(projectSkillsPlugins(withSkills, ['user']), []);
  assert.deepEqual(projectSkillsPlugins(undefined, all), []);

  // A link for .agents or for skills is not followed (it could point outside the project).
  const outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(outside, 'skills'), { recursive: true });
  const linked = path.join(root, 'linked');
  fs.mkdirSync(linked);
  fs.symlinkSync(outside, path.join(linked, '.agents'));
  assert.deepEqual(projectSkillsPlugins(linked, all), []);
  const linkedSkills = path.join(root, 'linked-skills');
  fs.mkdirSync(path.join(linkedSkills, '.agents'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'skills'), path.join(linkedSkills, '.agents', 'skills'));
  assert.deepEqual(projectSkillsPlugins(linkedSkills, all), []);

  // The person's own .claude/skills is untouched: Claude still reads it through settingSources.
  const both = path.join(root, 'both');
  fs.mkdirSync(path.join(both, '.claude', 'skills', 'mine'), { recursive: true });
  assert.deepEqual(projectSkillsPlugins(both, all), []);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

// Both Claude option builders pass it, after settingSources.
const runner = fs.readFileSync(path.join(__dirname, 'AgentRunner.ts'), 'utf8');
assert.equal((runner.match(/\.\.\.withProjectSkills\(/g) ?? []).length, 2, 'one-shot and session runs both pass .agents/skills');

console.log('projectSkills: ok');
