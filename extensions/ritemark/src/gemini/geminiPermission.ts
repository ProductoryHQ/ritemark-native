/**
 * The rule Google's agent's permission requests pass before Ritemark's usual ones (Sprint 180 PR 3, E3; High tier).
 *
 * 1. A tool call that names a path outside the project's real root is refused (`checkProjectPaths`): agy wrote to
 *    `/private/tmp` once allowed (run 06), and with `writeTextFile` not advertised this is the only place to stop it.
 * 2. A command (ACP kind `execute`, agy's `run_command`) always gets the approval card, in Auto too, with the full
 *    command from `rawInput.CommandLine` (run 08): a command can write anywhere without naming a path.
 * Anything else follows the usual rules (the board's tools, Auto, the card).
 *
 * vscode-free.
 */

import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import type { AcpPermissionRule } from '../acp/acpProfile';
import { checkProjectPaths, type RealPathFs } from './pathGate';

/** agy's shell tool (run 08). */
const COMMAND_TOOLS = new Set(['run_command']);

/** Whether the tool call runs a command. */
export function isCommandCall(toolCall: RequestPermissionRequest['toolCall'] | undefined): boolean {
  if (!toolCall) return false;
  if (toolCall.kind === 'execute') return true;
  const raw = toolCall as unknown as Record<string, unknown>;
  const names = [raw.name, raw.toolName, raw.tool].filter((value): value is string => typeof value === 'string');
  return names.some((name) => COMMAND_TOOLS.has(name));
}

/** The command a call runs, as the card shows it: `rawInput.CommandLine` (or `command`), else agy's title. */
export function commandLineOf(toolCall: RequestPermissionRequest['toolCall'] | undefined): string | undefined {
  const input = toolCall?.rawInput;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    for (const key of ['CommandLine', 'commandLine', 'command']) {
      const value = (input as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.trim()) return value;
      if (Array.isArray(value) && value.every((part) => typeof part === 'string') && value.length) return value.join(' ');
    }
  }
  return toolCall?.title?.trim() || undefined;
}

export function geminiPermissionRule(
  params: RequestPermissionRequest,
  projectRoot: string,
  fsLike?: RealPathFs,
): AcpPermissionRule {
  const gate = checkProjectPaths(params.toolCall as Parameters<typeof checkProjectPaths>[0], projectRoot, fsLike);
  if (!gate.allowed) return { action: 'refuse', reason: `outside the project: ${gate.outside}` };
  if (isCommandCall(params.toolCall)) {
    const command = commandLineOf(params.toolCall);
    return command ? { action: 'ask', command } : { action: 'ask' };
  }
  return null;
}
