/**
 * The rule Google's agent's permission requests pass before Ritemark's usual ones (Sprint 180 PR 3, E3; High tier).
 *
 * 1. A tool call that names a path outside the project's real root is refused (`checkProjectPaths`): agy wrote to
 *    `/private/tmp` once allowed (run 06), and with `writeTextFile` not advertised this is the only place to stop it.
 *    This covers reads too (live, 4 December, agy 1.5.24): `read_file` asks before reading outside the project, never
 *    inside, naming the file in `locations` and `rawInput.Path`, and the gate refuses the ask; a `~/…` path comes
 *    unexpanded and is refused as it is. agy lists and searches outside folders with `run_command` (`ls`, `grep`), which
 *    the gate can't check.
 * 2. In Auto, every call the gate didn't refuse is allowed, commands included, as Claude and ChatGPT do in Auto
 *    (#1225, Jarmo, 6 December 2026: "Auto tähendab, et ei pea approveima - ehk siis All in project"; this replaces
 *    his 4 December "commands always ask"). A command's own paths can't be checked, so in Auto a command can reach
 *    outside the project until the OS sandbox comes, the same as the other AIs.
 * In Asks first and Plans first:
 * 3. A command (ACP kind `execute`, agy's `run_command`) gets the approval card, with the full command from
 *    `rawInput.CommandLine` and its folder (run 08).
 * 4. A change or a read that names no path the gate can see (kind `edit`, `delete`, `move`, `read`, `search`) gets
 *    the card: the gate can't vouch for it (review round 1, finding 6; round 2, A).
 *    Ritemark's own tools are gated on their path keys only (round 2, B).
 * 5. Ritemark's usual rules decide only what Ritemark knows: a file call whose paths the gate checked, or one of
 *    Ritemark's own tools by its exact name. Any other kind (`other`, `fetch`, one agy adds later, a call with no kind,
 *    another server's tool) gets the card.
 * The board's tools are recognised by `isAgyBoardTool`: exact name, never a title, never a command or a change.
 * Everything here runs before the board's fast allow (AcpRuntime: an `ask` wins).
 *
 * vscode-free.
 */

import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import type { AcpPermissionRule } from '../acp/acpProfile';
import { checkProjectPaths, type RealPathFs } from './pathGate';

/** agy's shell tool (run 08). */
const COMMAND_TOOLS = new Set(['run_command']);

/** The ACP kinds that read. */
const READ_KINDS = new Set(['read', 'search']);
/** The ACP kinds that change files: Auto passes them only once the gate has seen and checked a path. */
const CHANGE_KINDS = new Set(['edit', 'delete', 'move']);
/** Kinds the board's own tools may never have: a board allowance must not carry a command or a file change. */
export const NEVER_BOARD_KINDS: ReadonlySet<string> = new Set(['execute', 'edit', 'delete', 'move']);

type ToolCall = RequestPermissionRequest['toolCall'] | undefined;

export interface GeminiRuleOptions {
  fsLike?: RealPathFs;
  /** Whether a call's name is one of Ritemark's own tools (`mcp_<server>_<tool>`, exact). */
  isRitemarkTool?: (name: string) => boolean;
  /** The chat's mode. In Auto nothing asks; only the gate's refusal stands (#1225). */
  approvalMode?: 'auto' | 'ask' | 'plan';
}

function nameOf(toolCall: ToolCall): string | undefined {
  const name = (toolCall as unknown as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' ? name : undefined;
}

function rawInputOf(toolCall: ToolCall): Record<string, unknown> | undefined {
  const input = toolCall?.rawInput;
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
}

/** Whether the tool call runs a command. */
export function isCommandCall(toolCall: ToolCall): boolean {
  if (!toolCall) return false;
  if (toolCall.kind === 'execute') return true;
  const raw = toolCall as unknown as Record<string, unknown>;
  const names = [raw.name, raw.toolName, raw.tool].filter((value): value is string => typeof value === 'string');
  return names.some((name) => COMMAND_TOOLS.has(name));
}

/** One argument as a POSIX shell would need it written, so the card shows the command that runs. */
function shellQuote(part: string): string {
  return /^[\w@%+=:,./-]+$/.test(part) ? part : `'${part.replace(/'/g, `'\\''`)}'`;
}

/** The command a call runs, as the card shows it: `rawInput.CommandLine` (or `command`), else agy's title. */
export function commandLineOf(toolCall: ToolCall): string | undefined {
  const input = rawInputOf(toolCall);
  if (input) {
    for (const key of ['CommandLine', 'commandLine', 'command']) {
      const value = input[key];
      if (typeof value === 'string' && value.trim()) return value;
      if (Array.isArray(value) && value.length && value.every((part) => typeof part === 'string')) {
        return (value as string[]).map(shellQuote).join(' ');
      }
    }
  }
  return toolCall?.title?.trim() || undefined;
}

/** The folder a command runs in, as agy names it (`rawInput.Cwd`), for the card. */
export function commandFolderOf(toolCall: ToolCall): string | undefined {
  const input = rawInputOf(toolCall);
  for (const key of ['Cwd', 'cwd']) {
    const value = input?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

/**
 * Whether the call is one of the board's own tools, as agy names it (`mcp_ritemark_board_<tool>`, run 04): the exact
 * name, a title that is `Run <name>` or none, and never a command or a file change. The title alone never counts.
 */
export function isAgyBoardTool(params: RequestPermissionRequest, boardToolNames: ReadonlySet<string>): boolean {
  const call = params.toolCall;
  const name = nameOf(call);
  if (!name || !boardToolNames.has(name)) return false;
  if (call?.kind && NEVER_BOARD_KINDS.has(call.kind)) return false;
  if (isCommandCall(call)) return false;
  const title = call?.title ?? '';
  return title === '' || title === `Run ${name}`;
}

export function geminiPermissionRule(
  params: RequestPermissionRequest,
  projectRoot: string,
  options: GeminiRuleOptions = {},
): AcpPermissionRule {
  const call = params.toolCall;
  const name = nameOf(call);
  const ritemarkTool = !!name && !!options.isRitemarkTool?.(name);
  const gate = checkProjectPaths(call as Parameters<typeof checkProjectPaths>[0], projectRoot, options.fsLike, { pathKeysOnly: ritemarkTool });
  if (!gate.allowed) return { action: 'refuse', reason: `outside the project: ${gate.outside}` };
  if (options.approvalMode === 'auto') return null;
  if (isCommandCall(call)) {
    const command = commandLineOf(call);
    const cwd = commandFolderOf(call);
    return { action: 'ask', ...(command ? { command } : {}), ...(cwd ? { cwd } : {}) };
  }
  if (ritemarkTool) return null;
  const kind = call?.kind ?? undefined;
  if (kind && (CHANGE_KINDS.has(kind) || READ_KINDS.has(kind))) return gate.paths.length > 0 ? null : { action: 'ask' };
  return { action: 'ask' };
}
