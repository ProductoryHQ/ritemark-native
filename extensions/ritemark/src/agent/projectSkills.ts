/**
 * Sprint 186 R5: the project's shared `.agents/skills` folder reaches Claude.
 *
 * Codex, OpenCode and Gemini (agy) read `<project>/.agents/skills` by
 * themselves; Claude Code reads only `.claude/skills`. The shipped SDK loads a
 * local plugin, and a plugin's skills live in its `skills/` folder (G2,
 * research/live-checks.md).
 *
 * The plugin root is a folder Ritemark owns, holding only a manifest and a
 * `skills` link to `<project>/.agents/skills`. Never `<project>/.agents`
 * itself: Claude would then also start the MCP servers in `.agents/.mcp.json`
 * without asking and load its agents, commands and hooks (PR 1249 review).
 * Claude lists these skills as `project:<name>`.
 *
 * Ritemark never creates `.agents/skills`: with no folder, no plugin is passed.
 * The choice is made when a conversation starts; a folder made during a
 * conversation reaches Claude in the next one.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface ProjectSkillsPlugin {
  type: 'local';
  path: string;
}

/** The plugin name Claude puts before each skill: `project:<skill>`. */
export const PROJECT_SKILLS_PLUGIN_NAME = 'project';

/** Where Ritemark keeps the plugin root for one project (outside the project). */
export function projectSkillsPluginRoot(workspacePath: string, baseDir = os.tmpdir()): string {
  const id = crypto.createHash('sha256').update(path.resolve(workspacePath)).digest('hex').slice(0, 16);
  return path.join(baseDir, 'ritemark-project-skills', id);
}

/**
 * The plugin entry for `<workspace>/.agents/skills`, or none when the project
 * has no such folder, when `.agents` or `skills` is a link (a link could point
 * outside the project), or when the run does not read project settings (the
 * title generator and other one-off calls pass `settingSources: []`).
 * `settingSources` is left as it is, so the person's own `.claude/skills` still load.
 */
export function projectSkillsPlugins(
  workspacePath: string | undefined,
  settingSources: readonly string[],
  baseDir?: string,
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
    const root = projectSkillsPluginRoot(workspacePath, baseDir);
    ensurePluginRoot(root, skillsDir);
    return [{ type: 'local', path: root }];
  } catch {
    return [];
  }
}

function ensurePluginRoot(root: string, skillsDir: string): void {
  const manifestDir = path.join(root, '.claude-plugin');
  fs.mkdirSync(manifestDir, { recursive: true });
  const manifest = path.join(manifestDir, 'plugin.json');
  const body = JSON.stringify({ name: PROJECT_SKILLS_PLUGIN_NAME });
  if (!fs.existsSync(manifest) || fs.readFileSync(manifest, 'utf8') !== body) {
    fs.writeFileSync(manifest, body);
  }
  const link = path.join(root, 'skills');
  let current: string | undefined;
  try {
    current = fs.readlinkSync(link);
  } catch {
    current = undefined;
  }
  if (current !== undefined && path.resolve(root, current) === path.resolve(skillsDir)) {
    return;
  }
  fs.rmSync(link, { force: true, recursive: false });
  // 'junction' lets Windows link a folder without admin rights; macOS ignores it.
  fs.symlinkSync(skillsDir, link, 'junction');
}
