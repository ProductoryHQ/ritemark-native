/**
 * Sprint 186 R9 (PR 5a): what a chat's AI can reach, and where each thing comes from: Ritemark's own tools, the
 * project's skills (`.agents/skills`), or the AI's own (Claude's init and commands; OpenCode's and Gemini's ACP
 * `available_commands_update`). Read only: Ritemark never signs in to anyone's connectors. Pure, so the fixtures
 * test it without a runtime.
 */
import type { AgentId } from '../agent/types';

export type ReachOrigin = 'ritemark' | 'project' | 'ai-own';
export type ReachKind = 'tool' | 'skill' | 'command' | 'agent' | 'connector';

export interface ReachItem {
  kind: ReachKind;
  name: string;
  description?: string;
  /** The argument hint a command shows ("<file>"), when the AI gives one. */
  hint?: string;
  origin: ReachOrigin;
}

/** The part of Claude's `system/init` message the reach reads (SDK 0.3.x `SDKSystemMessage`). */
export interface ClaudeInitLike {
  tools?: unknown;
  skills?: unknown;
  slash_commands?: unknown;
  agents?: unknown;
  mcp_servers?: unknown;
}

/** A command as Claude's `supportedCommands()` gives it: the descriptions init lacks. */
export interface ClaudeCommandLike {
  name?: unknown;
  description?: unknown;
  argumentHint?: unknown;
}

/** The project's skills are given to Claude as the plugin `project` (agent/projectSkills.ts). */
const PROJECT_PREFIX = 'project:';

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length > 0) : []);

/**
 * Claude's reach from its init message (names) and, when it came, `supportedCommands()` (descriptions).
 * `ritemarkServers` are the MCP servers Ritemark itself gives Claude: their tools are Ritemark's, not Claude's own.
 */
export function claudeReach(init: ClaudeInitLike, commands: ClaudeCommandLike[] | null, ritemarkServers: readonly string[]): ReachItem[] {
  const described = new Map<string, { description?: string; hint?: string }>();
  for (const command of commands ?? []) {
    if (typeof command.name !== 'string') continue;
    described.set(command.name.replace(/^\//, ''), {
      ...(typeof command.description === 'string' && command.description ? { description: command.description } : {}),
      ...(typeof command.argumentHint === 'string' && command.argumentHint ? { hint: command.argumentHint } : {}),
    });
  }
  const items: ReachItem[] = [];
  const skills = new Set(strings(init.skills));
  for (const skill of skills) {
    const project = skill.startsWith(PROJECT_PREFIX);
    const name = project ? skill.slice(PROJECT_PREFIX.length) : skill;
    items.push({ kind: 'skill', name, origin: project ? 'project' : 'ai-own', ...(described.get(skill) ?? described.get(name) ?? {}) });
  }
  for (const command of strings(init.slash_commands)) {
    // A skill is also offered as a command; it is listed once, as the skill.
    if (skills.has(command)) continue;
    const project = command.startsWith(PROJECT_PREFIX);
    const name = project ? command.slice(PROJECT_PREFIX.length) : command;
    items.push({ kind: 'command', name, origin: project ? 'project' : 'ai-own', ...(described.get(command) ?? {}) });
  }
  for (const agent of strings(init.agents)) items.push({ kind: 'agent', name: agent, origin: 'ai-own' });
  const ritemark = new Set(ritemarkServers);
  if (Array.isArray(init.mcp_servers)) {
    for (const server of init.mcp_servers) {
      const name = (server as { name?: unknown })?.name;
      if (typeof name !== 'string' || !name || ritemark.has(name)) continue;
      items.push({ kind: 'connector', name, origin: 'ai-own' });
    }
  }
  return items;
}

/** The part of ACP's `AvailableCommand` the reach reads. */
export interface AcpCommandLike {
  name?: unknown;
  description?: unknown;
  input?: { hint?: unknown } | null;
}

/**
 * OpenCode's or Gemini's commands from ACP `available_commands_update` (each update replaces the list). ACP says
 * nothing of origin: a command named like one of the project's skills is the project's, the rest the AI's own.
 */
export function acpReach(commands: AcpCommandLike[], projectSkills: readonly string[]): ReachItem[] {
  const project = new Set(projectSkills);
  return commands.flatMap((command) => {
    if (typeof command.name !== 'string' || !command.name) return [];
    const hint = command.input && typeof command.input.hint === 'string' && command.input.hint ? command.input.hint : undefined;
    return [{
      kind: project.has(command.name) ? 'skill' as const : 'command' as const,
      name: command.name,
      origin: project.has(command.name) ? 'project' as const : 'ai-own' as const,
      ...(typeof command.description === 'string' && command.description ? { description: command.description } : {}),
      ...(hint ? { hint } : {}),
    }];
  });
}

/** A chat's reach as the sidebar hears it: one AI, one chat; `items` replaces the chat's last list. */
export interface ReachSnapshotV1 {
  type: 'agent:reach';
  conversationId: string;
  runtimeId: AgentId;
  items: ReachItem[];
}
