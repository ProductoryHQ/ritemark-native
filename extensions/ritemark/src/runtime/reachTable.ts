/**
 * Sprint 198 PR 7 (#1241, step 1): Settings' "What each AI can use" as the concept's per-item table
 * (ritemark-dev product/design/experience/experiences/reach): rows are what can be used, the columns are the AIs.
 * Groups: From Ritemark, This project's skills, Each AI's own; each own row says where it comes from in the concept's
 * words. A plugin is shown as what it brings. Pure and dependency-free apart from types, so the webview bundles it and
 * the fixtures test it.
 */
import { AGENTS, type AgentId } from '../agent/types';
import type { ReachItem } from './reach';

/** The part of Settings' reach message the table reads (`ReachSettingsV1`, structurally). */
export interface ReachTableData {
  ritemarkTools: Array<{ group: string; name: string; description: string }>;
  projectSkills: Array<{ name: string; description: string }>;
  byRuntime: Partial<Record<AgentId, { items: ReachItem[]; at: number }>>;
  fromFiles?: Partial<Record<AgentId, ReachItem[]>>;
  claudeFolderSkills?: string[];
}

/** A column's AI as AI accounts sees it: on this computer and signed in, or not (and why). */
export type ReachColumnState = 'ready' | 'checking' | 'signed-out' | 'needs-key' | 'broken' | 'not-installed' | 'getting' | 'cant-start';

/** An AI that can't run here (not on this computer, being fetched, or refused): Ritemark can't tell what it would use. */
const CANT_RUN: ReadonlySet<ReachColumnState> = new Set(['not-installed', 'getting', 'cant-start']);

export type ReachGroupId = 'ritemark' | 'project' | 'own';

export interface ReachTableRow {
  key: string;
  name: string;
  /** The row's second line: what it does (Ritemark's) or where it comes from. */
  source: string;
  /** Per column: true ✓, false —, null not known (the column's note says why). */
  has: Partial<Record<AgentId, boolean | null>>;
}

export interface ReachTableGroup {
  id: ReachGroupId;
  title: string;
  rows: ReachTableRow[];
}

export interface ReachColumnFoot {
  /** Its own list is not known (null cells): the table says what a blank means. */
  unknown?: boolean;
  /** It can run here (not missing, being fetched or refused): only these count for "Every AI here can use". */
  canRun?: boolean;
  /**
   * Its own list comes only from a signed-in start and it is signed out: what to do to see it (the Experience lead,
   * #1394). An AI whose list Ritemark reads from its files (ChatGPT) never gets it.
   */
  signIn?: string;
  /** Said in the column, under its name, when the AI can't be read or isn't ready. */
  note?: string;
  /** Its commands, which the table doesn't list as rows ("and N commands"); agents aren't counted. */
  extras: number;
  /** A file kind opens the AI's own settings file; `fallback` is shown when it has none (else "No file yet"). */
  manage: { kind: 'link'; label: string; url: string } | { kind: 'file'; label: string; fallback?: { label: string; url: string } };
}

export interface ReachTableModel {
  columns: AgentId[];
  groups: ReachTableGroup[];
  feet: Partial<Record<AgentId, ReachColumnFoot>>;
}

export const GROUP_TITLES: Record<ReachGroupId, string> = {
  ritemark: 'From Ritemark',
  project: "This project's skills",
  own: "Each AI's own",
};

/** Ritemark's tool groups, as the concept names them. */
const RITEMARK_ROWS: Record<string, { name: string; source: string }> = {
  browser: { name: 'Browser', source: 'Opens and reads web pages' },
  board: { name: 'Tasks', source: "The project's task board" },
  deck: { name: 'Decks', source: "Makes and changes the project's decks" },
  documents: { name: 'Documents', source: 'Reads Word, PDF and PowerPoint files' },
  roles: { name: 'Roles', source: "Plans a role's next steps" },
};

/**
 * Where each AI's own things are managed: its own page (Claude, ChatGPT), or its settings file (OpenCode, Gemini; the
 * Experience lead, #1394). Under a table column the page link reads "Manage ↗" (ReachTable.tsx's `short`).
 */
export const MANAGE: Record<AgentId, ReachColumnFoot['manage']> = {
  'claude-code': { kind: 'link', label: 'Manage in Claude', url: 'https://claude.ai/settings/connectors' },
  codex: { kind: 'link', label: 'Manage in ChatGPT', url: 'https://chatgpt.com/#settings/Connectors' },
  // Gemini's own settings file, like OpenCode's; its customization docs only when it has none (the Experience lead, #1394)
  gemini: { kind: 'file', label: 'Open its file', fallback: { label: 'Manage in Gemini', url: 'https://antigravity.google/docs/cli/plugins' } },
  opencode: { kind: 'file', label: 'Open its file' },
};

const label = (id: AgentId): string => AGENTS[id].label;

/** Claude's connectors from the person's claude.ai account carry this prefix in its start message. */
const CLAUDE_ACCOUNT_PREFIX = 'claude.ai ';

interface OwnEntry {
  kind: 'skill' | 'connector';
  name: string;
  source: string;
}

/** One AI's own item as a row's name and its "where it comes from" line, or null when it isn't a table row. */
export function ownEntry(runtimeId: AgentId, item: ReachItem, claudeFolder: ReadonlySet<string> = new Set()): OwnEntry | null {
  if (item.origin !== 'ai-own' || (item.kind !== 'skill' && item.kind !== 'connector')) return null;
  const ai = label(runtimeId);
  let name = item.name;
  let place = item.place;
  let plugin = item.plugin;
  if (runtimeId === 'claude-code' && !place) {
    // Claude says it all in its start message: `claude.ai Gmail` is from the account, `plugin:skill` from a plugin
    if (item.kind === 'connector' && name.startsWith(CLAUDE_ACCOUNT_PREFIX)) {
      name = name.slice(CLAUDE_ACCOUNT_PREFIX.length).trim() || name;
      place = 'account';
    } else if (item.kind === 'connector' && /^plugin:[^:]+:./.test(name)) {
      // A plugin's MCP server: `plugin:<plugin>:<server>` (Claude Agent SDK sdk.d.ts, "scoped plugin:<plugin>:<server>
      // names"; review of #1394)
      const [, from, ...server] = name.split(':');
      plugin = from;
      name = server.join(':');
      place = 'plugin';
    } else if (item.kind === 'connector') {
      place = 'settings';
    } else if (name.includes(':')) {
      [plugin, name] = [name.slice(0, name.indexOf(':')), name.slice(name.indexOf(':') + 1)];
      place = 'plugin';
    } else {
      place = claudeFolder.has(name) ? 'folder' : 'built-in';
    }
  }
  const noun = item.kind === 'skill' ? 'Skill' : 'Connector';
  let source: string;
  if (place === 'account' && plugin) source = `Plugin in your ${ai} account`;
  else if (place === 'account') source = `${noun} in your ${ai} account`;
  else if (place === 'settings') source = `${noun} in your ${ai} settings`;
  else if (place === 'folder') source = `${noun} in your ${ai} folder`;
  else if (place === 'plugin') source = `${noun} from the ${plugin ?? ''} plugin`.replace(/\s+plugin$/, ' plugin');
  else if (place === 'built-in') source = `${noun} that comes with ${ai}`;
  else source = `${noun} in ${ai}`;
  return { kind: item.kind, name, source };
}

/** An AI's own items: what it reported in this window, then what Ritemark read from its files. Null: not known. */
export function ownItems(data: ReachTableData, runtimeId: AgentId): ReachItem[] | null {
  const reported = data.byRuntime[runtimeId]?.items;
  const files = data.fromFiles?.[runtimeId];
  if (!reported && !files) return null;
  return [...(reported ?? []), ...(files ?? [])];
}

/** The column's note: the AI's state first, then whether its own list is known yet. */
export function columnNote(runtimeId: AgentId, state: ReachColumnState, known: boolean): string | undefined {
  if (state === 'not-installed') return 'Not on this computer';
  // AI accounts' words for Gemini's agent being fetched or refused (the Experience lead, #1288)
  if (state === 'getting') return 'Getting…';
  if (state === 'cant-start') return "Can't start";
  if (state === 'signed-out') return 'Not signed in';
  if (state === 'needs-key') return 'Needs an API key';
  if (state === 'broken') return 'Not working now';
  if (state === 'checking') return 'Checking…';
  if (!known) return `Known after a chat with ${label(runtimeId)}`;
  return undefined;
}

/** The table, from the host's data and each column's state (pure, tested). */
export function reachTable(data: ReachTableData, columns: AgentId[], states: Partial<Record<AgentId, ReachColumnState>>): ReachTableModel {
  // A column whose AI can't run is blank everywhere, never — (review of #1394): what it would use isn't known
  const usable = (id: AgentId) => !CANT_RUN.has(states[id] ?? 'ready');
  const every = (value: boolean) => Object.fromEntries(columns.map((id) => [id, usable(id) ? value : null])) as Partial<Record<AgentId, boolean | null>>;

  // From Ritemark: one row per tool group this window offers, for every AI (RitemarkToolsInjector gives all four)
  const groupsSeen = [...new Set(data.ritemarkTools.map((tool) => tool.group))];
  const ritemark: ReachTableRow[] = groupsSeen.map((group) => {
    const words = RITEMARK_ROWS[group] ?? { name: group[0].toUpperCase() + group.slice(1), source: 'From Ritemark' };
    return { key: `ritemark:${group}`, name: words.name, source: words.source, has: every(true) };
  });

  // This project's skills: `.agents/skills`, read by all four; then the project skills only some AIs read
  const project: ReachTableRow[] = data.projectSkills.map((skill) => ({
    key: `project:${skill.name.toLowerCase()}`, name: skill.name, source: '.agents/skills in this folder', has: every(true),
  }));
  const projectKeys = new Set(project.map((row) => row.key));
  const own = new Map<string, ReachTableRow & { sources: string[] }>();
  const claudeFolder = new Set(data.claudeFolderSkills ?? []);
  const feet: Partial<Record<AgentId, ReachColumnFoot>> = {};

  for (const id of columns) {
    const items = usable(id) ? ownItems(data, id) : null;
    feet[id] = {
      note: columnNote(id, states[id] ?? 'ready', items !== null), unknown: items === null, canRun: usable(id), extras: 0, manage: MANAGE[id],
      ...(states[id] === 'signed-out' && items === null ? { signIn: `Sign in to see ${label(id)}'s own skills and connectors.` } : {}),
    };
    for (const item of items ?? []) {
      if (item.origin === 'project') {
        // Only skills are project skill rows (review of #1394): a project command (`.claude/commands`) is counted as a
        // command, as the AI's own are; an agent is left out
        if (item.kind === 'command') feet[id]!.extras += 1;
        if (item.kind !== 'skill') continue;
        const key = `project:${item.name.toLowerCase()}`;
        if (projectKeys.has(key)) continue;
        let row = project.find((r) => r.key === key);
        if (!row) {
          row = { key, name: item.name, source: `Skill in this project's ${id === 'claude-code' ? '.claude' : 'own'} folder`, has: {} };
          project.push(row);
        }
        row.has[id] = true;
        continue;
      }
      if (item.origin !== 'ai-own') continue;
      const entry = ownEntry(id, item, claudeFolder);
      if (!entry) {
        // Its own commands aren't rows; the column counts them ("and N commands"). Agents are left out.
        if (item.kind === 'command') feet[id]!.extras += 1;
        continue;
      }
      const key = `${entry.kind}:${entry.name.toLowerCase()}`;
      const row = own.get(key) ?? { key: `own:${key}`, name: entry.name, source: '', sources: [], has: {} };
      row.has[id] = true;
      if (!row.sources.includes(entry.source)) row.sources.push(entry.source);
      own.set(key, row);
    }
  }

  // A cell is — only where the column's own list is known; otherwise null, and the column's note says why
  const fill = (rows: ReachTableRow[], knownFor: (id: AgentId) => boolean) => {
    for (const row of rows) for (const id of columns) if (row.has[id] === undefined) row.has[id] = knownFor(id) ? false : null;
  };
  const known = (id: AgentId) => usable(id) && ownItems(data, id) !== null;
  fill(project, known);
  const ownRows = [...own.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ sources, ...row }) => ({ ...row, source: sources.join(' · ') }));
  fill(ownRows, known);

  const groups: ReachTableGroup[] = [
    { id: 'ritemark' as const, title: GROUP_TITLES.ritemark, rows: ritemark },
    { id: 'project' as const, title: GROUP_TITLES.project, rows: project },
    { id: 'own' as const, title: GROUP_TITLES.own, rows: ownRows },
  ];
  return { columns, groups, feet };
}

/** The narrow layout: the rows every AI here shares, once, then each AI's own (the Experience lead, #1394). */
export interface ReachBlocks {
  /** From Ritemark and This project's skills, the rows no AI here lacks: shown once, without marks. */
  shared: ReachTableGroup[];
  perAi: Partial<Record<AgentId, {
    note?: string;
    /** Its own rows, and project rows only some AIs read. */
    rows: ReachTableRow[];
    /** Its own list is known and holds nothing. */
    empty: boolean;
  }>>;
}

export const SHARED_TITLE = 'Every AI here can use';

export function reachBlocks(model: ReachTableModel): ReachBlocks {
  // Only what every AI that can run here positively has (✓); a blank is not a ✓ (review of #1394, round 2). An AI that
  // can't run here (not on this computer, being fetched, refused) isn't "here", so it doesn't split the shared rows.
  const here = model.columns.filter((id) => model.feet[id]?.canRun !== false);
  // No AI can run here yet (a newcomer's first minute): the shared block still lists what Ritemark and the project give,
  // checked against every column, where a blank doesn't split a row off (review of #1394)
  const everyone = (row: ReachTableRow) => here.length > 0
    ? here.every((id) => row.has[id] === true)
    : model.columns.every((id) => row.has[id] !== false);
  const shared = model.groups
    .filter((group) => group.id !== 'own')
    .map((group) => ({ ...group, rows: group.rows.filter(everyone) }))
    .filter((group) => group.rows.length > 0);
  const perAi: ReachBlocks['perAi'] = {};
  for (const id of model.columns) {
    const notShared = model.groups.filter((g) => g.id === 'project').flatMap((g) => g.rows).filter((row) => !everyone(row) && row.has[id] === true);
    const own = model.groups.filter((g) => g.id === 'own').flatMap((g) => g.rows).filter((row) => row.has[id] === true);
    const rows = [...notShared, ...own];
    perAi[id] = { note: model.feet[id]?.note, rows, empty: rows.length === 0 && !model.feet[id]?.unknown };
  }
  return { shared, perAi };
}

/**
 * The Experience lead's rule (18 December, #1241): below 480 px, one block per AI, with no horizontal scroll. A table
 * whose columns don't fit (each AI's single-line "Manage in …" needs its width) also becomes blocks.
 */
export const REACH_BLOCKS_BELOW = 480;
const NAME_COLUMN_PX = 150;
const AI_COLUMN_PX = 84;
export function reachLayout(width: number, columnCount = 4): 'table' | 'blocks' {
  if (width <= 0) return 'table';
  return width < Math.max(REACH_BLOCKS_BELOW, NAME_COLUMN_PX + columnCount * AI_COLUMN_PX) ? 'blocks' : 'table';
}
