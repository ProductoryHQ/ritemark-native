/**
 * Which ACP agent an `AcpRuntime` drives (Sprint 180 PR 3). OpenCode and Google's agent share the ACP runtime, its
 * manager, its approvals and its tools; what differs is here. OpenCode's profile is the default, so an OpenCode runtime
 * behaves and reads exactly as before.
 */

import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import type { AgentId } from '../agent/types';
import type { AcpAdvertisedFs } from './acpClient';
import { findBundledAgentRuntime, findBundledOpenCodePathEntries, readBundledRuntimeVersion } from '../utils/bundledAgentRuntime';
import { noteOpenCodeModels } from '../ai/modelCatalog';

/** The agent's program, found and checked; or why it can't run. */
export type AcpAgentBinary =
  | { ok: true; path: string; args?: string[]; pathEntries?: string[]; env?: Record<string, string>; version?: string; source?: string }
  | { ok: false; message: string; refused?: true; getAgent?: true };

/**
 * A rule an agent's permission requests pass before Ritemark's usual ones (the board's tools, Auto, the card):
 * refuse the call outright, or always show the card even in Auto (with the command to show, if any).
 */
export type AcpPermissionRule = { action: 'refuse'; reason: string } | { action: 'ask'; command?: string; cwd?: string } | null;

export interface AcpAgentProfile {
  id: AgentId;
  /** The agent's name in messages: "Starting OpenCode…". */
  name: string;
  /** The prefix of the composite model value the sheet sends ("opencode:<provider>/<model>"). */
  modelPrefix: string;
  /** Find and check the agent's program. */
  binary(): Promise<AcpAgentBinary>;
  /** OpenCode's own `OPENCODE_PERMISSION` lever; another agent gets no such variable. */
  openCodePermission: boolean;
  /** How Ritemark names itself at `initialize`; default OpenCode's unchanged payload. */
  clientInfo?: { name: string; version: string };
  /** The file calls offered at `initialize`; default both (OpenCode). */
  advertiseFs?: AcpAdvertisedFs;
  /** The person's provider keys go to the agent's process (OpenCode's BYOK); Google's agent signs in itself. */
  passesKeys: boolean;
  /** The agent's own model list, from a session's `model` option. */
  onModelOptions?(options: Array<{ value: string; name?: string }>): void;
  /** The thinking level a new session starts at, when the agent offers it (Gemini: Medium; E2). */
  preferredThoughtLevel?: string;
  /** Whether Ritemark offers this model for the agent; a model it doesn't is refused before the turn. */
  acceptsModel?(model: string): boolean;
  /**
   * The agent's own permission mode, set on every new and resumed session before it is used; a session whose agent
   * doesn't offer it or won't take it fails (Gemini: `mode` = `default`, so agy asks and Ritemark's rule sees the asks).
   */
  requiredMode?: { configId: string; value: string };
  /**
   * Sprint 192 (#1233): pictures go to the agent as ACP image blocks when it says it takes them. Off by default: ACP
   * answers for the whole agent, and OpenCode's answer doesn't say whether the person's model sees pictures, so OpenCode
   * keeps sending only the picture's name until that can be told per model.
   */
  sendsPictures?: boolean;
  /** Whether a permission request is one of the board's own tools; default: OpenCode's title rule (`isBoardToolPermission`). */
  isBoardTool?(params: RequestPermissionRequest): boolean;
  /** Before the usual approval rules; null lets them decide. */
  permissionRule?(params: RequestPermissionRequest, workspaceRoot: string, approvalMode?: 'auto' | 'ask' | 'plan'): AcpPermissionRule;
  /**
   * Sprint 180 PR 5 (R7): the error a turn that ended really failed with, when the agent ended it as a stop reason or
   * as chat text rather than an ACP error (Gemini: `refusal` when the quota ran out, and Google's failure texts).
   * Undefined for an answer. Default: none, so OpenCode's turns end as they always have.
   */
  failedTurn?(stopReason: string | undefined, lastAgentMessage: string | undefined): string | undefined;
}

export const OPENCODE_PROFILE: AcpAgentProfile = {
  id: 'opencode',
  name: 'OpenCode',
  modelPrefix: 'opencode:',
  async binary() {
    const runtime = findBundledAgentRuntime('opencode');
    if (!runtime) return { ok: false, message: 'OpenCode runtime not found. Reinstall Ritemark to restore the bundled agent.' };
    return {
      ok: true,
      path: runtime.path,
      pathEntries: findBundledOpenCodePathEntries(runtime.path),
      version: readBundledRuntimeVersion(runtime.path) ?? undefined,
    };
  },
  openCodePermission: true,
  passesKeys: true,
  // Sprint 141 R10: OpenCode's own model list feeds the model menu.
  onModelOptions: (options) => noteOpenCodeModels(options),
};
