/**
 * Sprint 186 R9 (PR 5b): what Settings › AI accounts shows of each AI's reach and of "Each AI's own" (Claude's
 * agents and commands, moved here from the Agents place). Read only; the rows' actions go to the library's own,
 * and only for a file this list holds (`findEachAiOwnRow`).
 */
import * as os from 'os';
import * as path from 'path';
import { discoverAgents, discoverCommands, listProjectSkills, validateAgentFrontmatter } from '../agent/discovery';
import { lastReachByRuntime, type ReachItem } from '../runtime/reach';
import { aiHomes, claudeFolderSkills, codexReachFromFiles, geminiConfigFile, geminiReachFromFiles, opencodeConfigFile, type AiHomes } from '../runtime/reachFiles';
import type { AgentColor } from '../agent/iconPack';
import type { AgentId } from '../agent/types';

export interface EachAiOwnRowV1 {
  kind: 'agent' | 'command';
  id: string;
  name: string;
  description: string;
  filePath: string;
  /** The path as the Agents place showed it in its tooltip: relative to the project, or from `~`. */
  displayPath: string;
  /** "This project" (`.claude` in the folder) or the person's own (`~/.claude`). */
  scope: 'project' | 'user';
  /** For "Recently modified" (the place's sort). */
  modifiedAt: number;
  /** The place's warning for an agent: its first frontmatter problem, or no description. */
  warn?: string;
  /** An agent's colour, when its file chose one (Sprint 134 R24): drawn on its row's icon, as the place did. */
  color?: AgentColor;
}

export interface ReachSettingsV1 {
  type: 'settings:reach';
  ritemarkTools: Array<{ group: string; name: string; description: string }>;
  projectSkills: Array<{ name: string; description: string }>;
  /** Each AI's last reported list in this window; absent = not read yet. */
  byRuntime: Partial<Record<AgentId, { items: ReachItem[]; at: number }>>;
  eachAiOwn: EachAiOwnRowV1[];
  /** The row menu's words for revealing a file on this system (the place's W18 label). */
  revealLabel: string;
  /**
   * Sprint 198 PR 7 (#1241): what ChatGPT and Gemini have, read from their own files (they report nothing at start).
   * Optional, so a message without it reads as before.
   */
  fromFiles?: Partial<Record<AgentId, ReachItem[]>>;
  /** The skills in Claude's own folder, by name: the others Claude lists come with it. */
  claudeFolderSkills?: string[];
  /** Whether OpenCode has a settings file to open (the host finds it again on the click; the path never comes back). */
  opencodeFileFound?: boolean;
  /** Whether Gemini has its settings file (`~/.gemini/config/mcp_config.json`) to open, found the same way. */
  geminiFileFound?: boolean;
}

export interface ReachSettingsOptions {
  ritemarkTools: ReachSettingsV1['ritemarkTools'];
  revealLabel: string;
  /** For the path shown in a row's tooltip; the real home by default. */
  homePath?: string;
  /** Where the AIs keep their files (Sprint 198 PR 7); from the environment by default. */
  aiHomes?: AiHomes;
}

function displayPathOf(filePath: string, scope: 'project' | 'user', workspacePath: string | undefined, homePath: string): string {
  if (scope === 'project' && workspacePath) {
    const rel = path.relative(workspacePath, filePath);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
  }
  const fromHome = path.relative(homePath, filePath);
  if (!fromHome.startsWith('..') && !path.isAbsolute(fromHome)) return path.join('~', fromHome);
  return filePath;
}

/** Claude's agents and commands, as the Agents place's Agents and Commands sections listed them (both scopes). */
export function eachAiOwnRows(workspacePath: string | undefined, homePath: string = os.homedir()): EachAiOwnRowV1[] {
  const agents = discoverAgents(workspacePath)
    .filter((agent) => !agent.isMainAgent)
    .map((agent): EachAiOwnRowV1 => {
      const scope = agent.scope === 'user' ? 'user' : 'project';
      const warn = validateAgentFrontmatter(agent)[0] || (!agent.hasFrontmatter ? 'Add a description in its frontmatter' : '');
      return {
        kind: 'agent', id: agent.id, name: agent.name, description: agent.description, filePath: agent.filePath,
        displayPath: displayPathOf(agent.filePath, scope, workspacePath, homePath), scope, modifiedAt: agent.modifiedAt,
        ...(warn ? { warn } : {}),
        ...(agent.chosenColor ? { color: agent.chosenColor } : {}),
      };
    });
  // Claude's own commands (`.claude/commands`, the project's and the person's); skills stay in the Agents place
  const commands = discoverCommands(workspacePath)
    .filter((command) => command.source === 'commands')
    .map((command): EachAiOwnRowV1 => {
      const scope = command.scope === 'user' ? 'user' : 'project';
      return {
        kind: 'command', id: command.id, name: command.name, description: command.description, filePath: command.filePath,
        displayPath: displayPathOf(command.filePath, scope, workspacePath, homePath), scope, modifiedAt: command.modifiedAt,
      };
    });
  return [...agents, ...commands];
}

/**
 * The row a Settings action may act on: the given path must be, once resolved, one of the listed agent or command
 * files, and an agent id must be that row's (review of #1266: a message with any other path does nothing).
 */
export function findEachAiOwnRow(
  workspacePath: string | undefined,
  filePath: unknown,
  agentId?: unknown,
  homePath: string = os.homedir(),
): EachAiOwnRowV1 | undefined {
  if (typeof filePath !== 'string' || !filePath || !path.isAbsolute(filePath)) return undefined;
  const wanted = path.resolve(filePath);
  const row = eachAiOwnRows(workspacePath, homePath).find((candidate) => path.resolve(candidate.filePath) === wanted);
  if (!row) return undefined;
  if (agentId !== undefined && (row.kind !== 'agent' || agentId !== row.id)) return undefined;
  return row;
}

export function reachSettings(workspacePath: string | undefined, options: ReachSettingsOptions): ReachSettingsV1 {
  return {
    type: 'settings:reach',
    ritemarkTools: options.ritemarkTools,
    projectSkills: listProjectSkills(workspacePath, { allSkills: true }),
    byRuntime: lastReachByRuntime(),
    eachAiOwn: eachAiOwnRows(workspacePath, options.homePath),
    revealLabel: options.revealLabel,
    ...aiFiles(options.aiHomes ?? aiHomes(), workspacePath),
  };
}

/** Sprint 198 PR 7: the AIs' own files, read only. */
function aiFiles(homes: AiHomes, workspacePath: string | undefined): Pick<ReachSettingsV1, 'fromFiles' | 'claudeFolderSkills' | 'opencodeFileFound' | 'geminiFileFound'> {
  return {
    opencodeFileFound: Boolean(opencodeConfigFile(homes, workspacePath)),
    geminiFileFound: Boolean(geminiConfigFile(homes)),
    fromFiles: { codex: codexReachFromFiles(homes), gemini: geminiReachFromFiles(homes) },
    claudeFolderSkills: claudeFolderSkills(homes),
  };
}
