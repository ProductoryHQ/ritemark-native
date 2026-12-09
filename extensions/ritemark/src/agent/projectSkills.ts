/**
 * Sprint 186 R5: the project's shared `.agents/skills` folder reaches Claude.
 *
 * Codex, OpenCode and Gemini (agy) read `<project>/.agents/skills` by
 * themselves; Claude Code reads only `.claude/skills`. The shipped SDK loads a
 * local plugin whose root is `<project>/.agents`, and a plugin's skills live in
 * its `skills/` folder, so the folder needs no copy, link or manifest (G2,
 * research/live-checks.md). Claude lists these skills as `.agents:<name>`.
 *
 * Ritemark never creates `.agents/skills`: with no folder, no plugin is passed.
 */
import * as fs from 'fs';
import * as path from 'path';

export interface ProjectSkillsPlugin {
  type: 'local';
  path: string;
}

/**
 * The plugin entry for `<workspace>/.agents`, or none when the project has no
 * `.agents/skills` folder, when either is a link (a link could point outside
 * the project), or when the run does not read project settings (the title
 * generator and other one-off calls pass `settingSources: []`).
 */
export function projectSkillsPlugins(
  workspacePath: string | undefined,
  settingSources: readonly string[],
): ProjectSkillsPlugin[] {
  if (!workspacePath || !settingSources.includes('project')) {
    return [];
  }
  const agentsDir = path.join(workspacePath, '.agents');
  const skillsDir = path.join(agentsDir, 'skills');
  try {
    if (!fs.lstatSync(agentsDir).isDirectory() || !fs.lstatSync(skillsDir).isDirectory()) {
      return [];
    }
  } catch {
    return [];
  }
  return [{ type: 'local', path: agentsDir }];
}
