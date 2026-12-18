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
  /** Sprint 198 PR 7 (#1241): where an AI's own thing lives, when Ritemark read it from that AI's files. Optional. */
  place?: ReachPlace;
  /** The plugin that brings it (`place: 'plugin'`, or a ChatGPT account plugin). */
  plugin?: string;
}

/**
 * Sprint 198 PR 7: an AI's own thing, by where it lives: its account (a cloud connector or plugin), its settings file
 * (an MCP server), its own folder (a skill), a plugin, or the AI itself (a skill it comes with).
 */
export type ReachPlace = 'account' | 'settings' | 'folder' | 'plugin' | 'built-in';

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

/** What an AI sends is bounded (review of #1265): a name is a short identifier, words are cut, lists are capped. */
// A /command or skill name: letters and digits of any script (`müügitulu-eeldus`), _ : . - (review of #1265)
const NAME = /^[\p{L}\p{N}_:.-]{1,64}$/u;
// An agent's or connector's name is display text ("claude.ai Gmail"): 1-64 characters, control characters removed
const display = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  return clean.length >= 1 && clean.length <= 64 ? clean : undefined;
};
const displays = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((v) => { const d = display(v); return d ? [d] : []; }) : []);
const TEXT_LIMIT = 200;
export const REACH_LIMIT = 200;
const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value.slice(0, TEXT_LIMIT) : undefined);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && NAME.test(v)) : []);

/**
 * Claude's reach from its init message (names) and, when it came, `supportedCommands()` (descriptions).
 * `ritemarkServers` are the MCP servers Ritemark itself gives Claude: their tools are Ritemark's, not Claude's own.
 */
export function claudeReach(
  init: ClaudeInitLike,
  commands: ClaudeCommandLike[] | null,
  ritemarkServers: readonly string[],
  /** The project's own `.claude` skills and commands: Claude names them with no prefix, but they are the project's. */
  projectNames: readonly string[] = [],
): ReachItem[] {
  const ownProject = new Set(projectNames);
  const described = new Map<string, { description?: string; hint?: string }>();
  for (const command of (commands ?? []).slice(0, REACH_LIMIT)) {
    if (typeof command.name !== 'string') continue;
    const description = text(command.description);
    const hint = text(command.argumentHint);
    described.set(command.name.replace(/^\//, ''), { ...(description ? { description } : {}), ...(hint ? { hint } : {}) });
  }
  const items: ReachItem[] = [];
  const skills = new Set(strings(init.skills));
  for (const skill of skills) {
    const prefixed = skill.startsWith(PROJECT_PREFIX);
    const name = prefixed ? skill.slice(PROJECT_PREFIX.length) : skill;
    const project = prefixed || ownProject.has(name);
    items.push({ kind: 'skill', name, origin: project ? 'project' : 'ai-own', ...(described.get(skill) ?? described.get(name) ?? {}) });
  }
  for (const command of strings(init.slash_commands)) {
    // A skill is also offered as a command; it is listed once, as the skill.
    if (skills.has(command)) continue;
    const prefixed = command.startsWith(PROJECT_PREFIX);
    const name = prefixed ? command.slice(PROJECT_PREFIX.length) : command;
    const project = prefixed || ownProject.has(name);
    items.push({ kind: 'command', name, origin: project ? 'project' : 'ai-own', ...(described.get(command) ?? {}) });
  }
  for (const agent of displays(init.agents)) items.push({ kind: 'agent', name: agent, origin: 'ai-own' });
  const ritemark = new Set(ritemarkServers);
  if (Array.isArray(init.mcp_servers)) {
    for (const server of init.mcp_servers) {
      const name = display((server as { name?: unknown })?.name);
      if (!name || ritemark.has(name)) continue;
      items.push({ kind: 'connector', name, origin: 'ai-own' });
    }
  }
  return items.slice(0, REACH_LIMIT);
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
  return commands.slice(0, REACH_LIMIT).flatMap((command) => {
    if (typeof command.name !== 'string' || !NAME.test(command.name)) return [];
    const hint = command.input ? text(command.input.hint) : undefined;
    const description = text(command.description);
    return [{
      kind: project.has(command.name) ? 'skill' as const : 'command' as const,
      name: command.name,
      origin: project.has(command.name) ? 'project' as const : 'ai-own' as const,
      ...(description ? { description } : {}),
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

/**
 * Sprint 186 R9 (PR 5b): the last list each AI reported in this window, for Settings' "What each AI can use".
 * The chat sidebar and Settings are separate panels, so it lives here, in the extension host.
 */
export interface ReachRegistryEntry {
  items: ReachItem[];
  /** When it was read (ms). */
  at: number;
}

const lastReach = new Map<AgentId, ReachRegistryEntry>();
const reachListeners = new Set<() => void>();

export function recordReach(runtimeId: AgentId, items: ReachItem[], at: number = Date.now()): void {
  lastReach.set(runtimeId, { items, at });
  for (const listener of reachListeners) listener();
}

export function lastReachByRuntime(): Partial<Record<AgentId, ReachRegistryEntry>> {
  return Object.fromEntries(lastReach) as Partial<Record<AgentId, ReachRegistryEntry>>;
}

export function onReachRecorded(listener: () => void): () => void {
  reachListeners.add(listener);
  return () => reachListeners.delete(listener);
}
