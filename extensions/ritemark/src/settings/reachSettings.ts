/**
 * Sprint 186 R9 (PR 5b): what Settings › AI accounts shows of each AI's reach and of "Each AI's own" (Claude's
 * agents and commands, moved here from the Agents place). Read only; the rows' actions go to the library's own.
 */
import type { AgentColor } from '../agent/iconPack';
import { discoverAgents, discoverCommands, listProjectSkillNames } from '../agent/discovery';
import { lastReachByRuntime, type ReachItem } from '../runtime/reach';
import type { AgentId } from '../agent/types';

export interface EachAiOwnRowV1 {
  kind: 'agent' | 'command';
  id: string;
  name: string;
  description: string;
  filePath: string;
  /** "This project" (`.claude` in the folder) or the person's own (`~/.claude`). */
  scope: 'project' | 'user';
  /** An agent's colour, when its file chose one (Sprint 134 R24): drawn on its row, as the Agents place did. */
  color?: AgentColor;
}

export interface ReachSettingsV1 {
  type: 'settings:reach';
  ritemarkTools: Array<{ group: string; name: string; description: string }>;
  projectSkills: string[];
  /** Each AI's last reported list in this window; absent = not read yet. */
  byRuntime: Partial<Record<AgentId, { items: ReachItem[]; at: number }>>;
  eachAiOwn: EachAiOwnRowV1[];
}

/** `ritemarkTools`: Ritemark's own tools, from runtime/ritemarkTools.ts (given in, so this stays free of vscode). */
export function reachSettings(
  workspacePath: string | undefined,
  ritemarkTools: ReachSettingsV1['ritemarkTools'],
): ReachSettingsV1 {
  const agents: EachAiOwnRowV1[] = discoverAgents(workspacePath)
    .filter((agent) => !agent.isMainAgent)
    .map((agent): EachAiOwnRowV1 => ({
      kind: 'agent', id: agent.id, name: agent.name, description: agent.description, filePath: agent.filePath,
      scope: agent.scope === 'user' ? 'user' : 'project',
      ...(agent.chosenColor ? { color: agent.chosenColor } : {}),
    }));
  // Claude's own commands (`.claude/commands`, the project's and the person's); skills stay in the Agents place
  const commands: EachAiOwnRowV1[] = discoverCommands(workspacePath)
    .filter((command) => command.source === 'commands')
    .map((command) => ({ kind: 'command', id: command.id, name: command.name, description: command.description, filePath: command.filePath, scope: command.scope === 'user' ? 'user' : 'project' }));
  return {
    type: 'settings:reach',
    ritemarkTools,
    projectSkills: listProjectSkillNames(workspacePath),
    byRuntime: lastReachByRuntime(),
    eachAiOwn: [...agents, ...commands],
  };
}
