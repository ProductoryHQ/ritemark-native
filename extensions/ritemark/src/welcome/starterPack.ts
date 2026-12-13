import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

const PROJECT_ONLY_SKILLS: readonly string[] = [
  'transcript-to-memo',
  'compare-returned-word-file',
  'on-client-word-template',
  'on-powerpoint-template',
  'second-opinion',
];

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

async function reserveDirectory(folder: string): Promise<boolean> {
  try {
    await fsp.mkdir(folder);
    return true;
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false;
    throw error;
  }
}

/** Seed only after the caller has created a fresh project or sample copy. */
export async function seedProjectSkills(extensionPath: string, project: string): Promise<void> {
  const source = path.join(extensionPath, 'starter-pack', 'skills');
  const agents = path.join(project, '.agents');
  const skills = path.join(agents, 'skills');
  for (const name of PROJECT_ONLY_SKILLS) {
    const sourceFile = path.join(source, name, 'SKILL.md');
    const destination = path.join(skills, name);
    try {
      // Check the source first in case this build lacks the starter-pack files.
      await fsp.access(sourceFile);
      // Do not seed through a link into another folder.
      if (!await reserveDirectory(agents) && !(await fsp.lstat(agents)).isDirectory()) return;
      if (!await reserveDirectory(skills) && !(await fsp.lstat(skills)).isDirectory()) return;
      if (!await reserveDirectory(destination)) continue;
      try {
        await fsp.copyFile(sourceFile, path.join(destination, 'SKILL.md'), fs.constants.COPYFILE_EXCL);
      } catch (error) {
        // Remove only an empty reservation that we made.
        await fsp.rmdir(destination).catch(() => undefined);
        throw error;
      }
    } catch (error) {
      // A missing starter file or a failed copy should not keep the project from opening.
      console.warn(`[Ritemark] Could not seed project skill ${name}:`, error);
    }
  }
}

/**
 * Seed Anthropic's skill-creator and Ritemark-authored starters into ~/.claude/
 * on first run, so a brand-new install doesn't open to an empty Agent Library.
 *
 * Detection (all must be true):
 *   - ~/.claude/skills/ is empty or absent
 *   - ~/.claude/agents/ is empty or absent
 *   - ~/.ritemark/starter-pack-seeded marker file does not exist
 *
 * The marker is the durable signal: if a user later clears their library, we
 * do not re-seed — they own their copy. Existing files are never overwritten.
 */
export function seedStarterPackOnFirstRun(extensionPath: string, home: string): void {
  try {
    const userClaudeRoot = path.join(home, '.claude');
    const skillsDir = path.join(userClaudeRoot, 'skills');
    const agentsDir = path.join(userClaudeRoot, 'agents');
    const markerPath = path.join(home, '.ritemark', 'starter-pack-seeded');

    if (fs.existsSync(markerPath)) return;
    const skillsBusy = fs.existsSync(skillsDir) && fs.readdirSync(skillsDir).length > 0;
    const agentsBusy = fs.existsSync(agentsDir) && fs.readdirSync(agentsDir).length > 0;
    if (skillsBusy || agentsBusy) return;

    const starterRoot = path.join(extensionPath, 'starter-pack');
    if (!fs.existsSync(starterRoot)) return;

    fs.mkdirSync(skillsDir, { recursive: true });
    fs.mkdirSync(agentsDir, { recursive: true });

    const copySkills = path.join(starterRoot, 'skills');
    if (fs.existsSync(copySkills)) {
      for (const entry of fs.readdirSync(copySkills, { withFileTypes: true })) {
        if (PROJECT_ONLY_SKILLS.includes(entry.name)) continue;
        const target = path.join(skillsDir, entry.name);
        if (fs.existsSync(target)) continue;
        copyRecursive(path.join(copySkills, entry.name), target);
      }
    }
    const copyAgents = path.join(starterRoot, 'agents');
    if (fs.existsSync(copyAgents)) {
      for (const entry of fs.readdirSync(copyAgents, { withFileTypes: true })) {
        const target = path.join(agentsDir, entry.name);
        if (fs.existsSync(target)) continue;
        copyRecursive(path.join(copyAgents, entry.name), target);
      }
    }

    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(
      markerPath,
      JSON.stringify({ seededAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
  } catch (err) {
    // Best-effort: a failed seed should never block extension activation.
    // Marker file is intentionally not written so the next launch retries.
    console.warn('[Ritemark] starter-pack seed failed:', err);
  }
}

function copyRecursive(src: string, dest: string): void {
  const stat = fs.statSync(src);
  try {
    if (stat.isDirectory()) fs.mkdirSync(dest);
    else if (stat.isFile()) fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return;
    throw error;
  }
  if (stat.isDirectory()) {
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      copyRecursive(path.join(src, entry.name), path.join(dest, entry.name));
    }
  }
}
