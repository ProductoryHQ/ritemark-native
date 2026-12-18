/**
 * Sprint 198 PR 7 (#1241, step 1): what ChatGPT (Codex) and Gemini (agy) can use, read from their own files, for
 * Settings' "What each AI can use". Neither tells Ritemark at start what it has, so their homes are read: Codex's
 * `config.toml` (MCP servers, the account's plugins) and skills folders, and agy's `~/.gemini/config` (MCP servers,
 * skills, plugins). Claude's own skills folder is read only to tell its own skills from the ones it comes with.
 *
 * Read only: nothing here writes, creates or signs in to anything. A missing or unreadable file reads as nothing.
 * Every name is bounded as reach.ts bounds what an AI sends.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listSkillsInRoot } from '../agent/discovery';
import { REACH_LIMIT, type ReachItem } from './reach';

/** A file larger than this isn't a config file a person wrote; it reads as nothing. */
const FILE_LIMIT = 1024 * 1024;
const TEXT_LIMIT = 200;

function readSmall(file: string): string | undefined {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > FILE_LIMIT) return undefined;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** A display name: control characters removed, 1-64 characters (as reach.ts's `display`). */
function displayName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  return clean.length >= 1 && clean.length <= 64 ? clean : undefined;
}

const words = (value: string): string | undefined => (value ? value.slice(0, TEXT_LIMIT) : undefined);

/** Ritemark's own servers are Ritemark's row, never an AI's own. */
const isRitemarkServer = (name: string): boolean => /^ritemark[_-]/i.test(name);

function skillItems(root: string, extra: Partial<ReachItem>): ReachItem[] {
  return listSkillsInRoot(root).flatMap((skill) => {
    const name = displayName(skill.name);
    if (!name) return [];
    const description = words(skill.description);
    return [{ kind: 'skill' as const, name, origin: 'ai-own' as const, place: 'folder' as const, ...(description ? { description } : {}), ...extra }];
  });
}

/** Once per kind and name, the first kept; at most REACH_LIMIT. */
function unique(items: ReachItem[]): ReachItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.kind}:${item.name.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, REACH_LIMIT);
}

export interface CodexConfigReach {
  /** `[mcp_servers.<name>]` tables not turned off (`enabled = false`). */
  mcpServers: string[];
  /** `[plugins."<name>@<marketplace>"]` tables not turned off: the plugin's name. */
  plugins: string[];
}

/**
 * The two kinds of table Settings shows from Codex's `config.toml`. Not a TOML parser: only top-level table headers
 * (`[mcp_servers.figma]`, `[plugins."gmail@openai-curated"]`) and an `enabled = false` line inside them are read;
 * sub-tables (`[mcp_servers.figma.env]`) and every value are left alone, so no key or token is ever read into memory
 * beyond the line scan.
 */
export function parseCodexConfig(text: string): CodexConfigReach {
  const tables: Array<{ kind: 'mcp' | 'plugin'; name: string; enabled: boolean }> = [];
  let current: { kind: 'mcp' | 'plugin'; name: string; enabled: boolean } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      current = null;
      // `[mcp_servers.figma]`, `["mcp_servers"."figma"]`, `[ plugins . "gmail@x" ]`, with or without a `# comment`
      // The table's name bare or in matched quotes; an unmatched quote is no header (review 2 of #1394)
      const header = /^\[\s*(?:"(mcp_servers|plugins)"|(mcp_servers|plugins))\s*\.\s*(?:"([^"]+)"|([A-Za-z0-9_-]+))\s*\]\s*(?:#.*)?$/.exec(line);
      if (header) {
        current = { kind: (header[1] ?? header[2]) === 'mcp_servers' ? 'mcp' : 'plugin', name: header[3] ?? header[4], enabled: true };
        tables.push(current);
      }
      continue;
    }
    if (current && /^enabled\s*=\s*false\b/.test(line)) current.enabled = false;
  }
  const names = (kind: 'mcp' | 'plugin') => tables.filter((t) => t.kind === kind && t.enabled).flatMap((t) => {
    // A plugin is named `<plugin>@<marketplace>`: the plugin's own name is shown
    const name = displayName(kind === 'plugin' ? t.name.split('@')[0] : t.name);
    return name && !isRitemarkServer(name) ? [name] : [];
  });
  return { mcpServers: names('mcp'), plugins: names('plugin') };
}

/** A plugin id as a person reads it: `outlook-email` → `Outlook Email`. */
export function pluginLabel(id: string): string {
  return id.split(/[-_\s]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(' ') || id;
}

export interface AiHomes {
  home: string;
  /** `CODEX_HOME`, else `~/.codex`. */
  codexHome: string;
  /** `CLAUDE_CONFIG_DIR`, else `~/.claude`. */
  claudeDir: string;
  /** `XDG_CONFIG_HOME`, else `~/.config` (OpenCode's `opencode/opencode.json`). */
  xdgConfig: string;
}

export function aiHomes(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): AiHomes {
  return {
    home,
    codexHome: env.CODEX_HOME?.trim() || path.join(home, '.codex'),
    claudeDir: env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, '.claude'),
    xdgConfig: env.XDG_CONFIG_HOME?.trim() || path.join(home, '.config'),
  };
}

/** ChatGPT (Codex): its MCP servers and the account's plugins from `config.toml`, its skills from its folders. */
export function codexReachFromFiles(homes: AiHomes): ReachItem[] {
  const config = parseCodexConfig(readSmall(path.join(homes.codexHome, 'config.toml')) ?? '');
  return unique([
    ...config.mcpServers.map((name): ReachItem => ({ kind: 'connector', name, origin: 'ai-own', place: 'settings' })),
    ...config.plugins.map((id): ReachItem => ({ kind: 'connector', name: pluginLabel(id), origin: 'ai-own', place: 'account', plugin: id })),
    // Codex reads the person's skills from its home and from ~/.agents/skills
    ...skillItems(homes.codexHome, {}),
    ...skillItems(path.join(homes.home, '.agents'), {}),
  ]);
}

/** agy's `mcp_config.json`: the `mcpServers` map's names, without a server turned off (`disabled: true`). */
export function mcpConfigServers(text: string | undefined): string[] {
  if (!text) return [];
  try {
    const servers = (JSON.parse(text) as { mcpServers?: unknown })?.mcpServers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
    return Object.entries(servers as Record<string, unknown>).flatMap(([key, value]) => {
      if ((value as { disabled?: unknown } | null)?.disabled === true) return [];
      const name = displayName(key);
      return name && !isRitemarkServer(name) ? [name] : [];
    });
  } catch {
    return [];
  }
}

/** Gemini (agy): `~/.gemini/config`'s MCP servers, skills, and the skills and servers its plugins bring. */
export function geminiReachFromFiles(homes: AiHomes): ReachItem[] {
  const config = path.join(homes.home, '.gemini', 'config');
  const items: ReachItem[] = [
    ...mcpConfigServers(readSmall(path.join(config, 'mcp_config.json'))).map((name): ReachItem => ({ kind: 'connector', name, origin: 'ai-own', place: 'settings' })),
    ...skillItems(config, {}),
  ];
  let plugins: string[] = [];
  try {
    plugins = fs.readdirSync(path.join(config, 'plugins'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    // No plugins folder
  }
  for (const dir of plugins.slice(0, 50)) {
    const plugin = displayName(dir);
    if (!plugin) continue;
    const root = path.join(config, 'plugins', dir);
    items.push(...skillItems(root, { place: 'plugin', plugin }));
    for (const name of mcpConfigServers(readSmall(path.join(root, 'mcp_config.json')))) {
      items.push({ kind: 'connector', name, origin: 'ai-own', place: 'plugin', plugin });
    }
  }
  return unique(items);
}

/** The skills in Claude's own folder (`~/.claude/skills`), by name: the rest it lists come with Claude. */
export function claudeFolderSkills(homes: AiHomes): string[] {
  return listSkillsInRoot(homes.claudeDir).flatMap((skill) => { const name = displayName(skill.name); return name ? [name] : []; }).slice(0, REACH_LIMIT);
}

/**
 * OpenCode's settings file, for the column's "Open its file": the project's `opencode.json(c)` first, then the
 * person's own. Undefined when there is none; Ritemark never makes one.
 */
export function opencodeConfigFile(homes: AiHomes, workspacePath: string | undefined): string | undefined {
  const candidates = [
    ...(workspacePath ? [path.join(workspacePath, 'opencode.json'), path.join(workspacePath, 'opencode.jsonc')] : []),
    path.join(homes.xdgConfig, 'opencode', 'opencode.json'),
    path.join(homes.xdgConfig, 'opencode', 'opencode.jsonc'),
  ];
  return candidates.find((file) => { try { return fs.statSync(file).isFile(); } catch { return false; } });
}

/**
 * Gemini's settings file, for its column's "Open its file" (the Experience lead on #1394): agy's
 * `~/.gemini/config/mcp_config.json`. Undefined when there is none; Ritemark never makes one.
 */
export function geminiConfigFile(homes: AiHomes): string | undefined {
  const file = path.join(homes.home, '.gemini', 'config', 'mcp_config.json');
  try { return fs.statSync(file).isFile() ? file : undefined; } catch { return undefined; }
}

/** The file "Open its file" opens for an AI, found here on the host; never a path from the page. */
export function reachConfigFile(ai: unknown, homes: AiHomes, workspacePath: string | undefined): string | undefined {
  if (ai === 'opencode') return opencodeConfigFile(homes, workspacePath);
  if (ai === 'gemini') return geminiConfigFile(homes);
  return undefined;
}
