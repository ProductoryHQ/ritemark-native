/**
 * Google's agent as an ACP profile (Sprint 180 PR 3): how `AcpRuntime` finds, starts and guards it. vscode-free, so
 * the finding and checking run under `npx tsx`.
 *
 * - **Finding:** `resolveAgy` in spec R2's order (Settings, PATH, Google's install folder, Ritemark's download), and
 *   every copy passes `checkAgy` (Google's signature, then `initialize`) before it starts. Nothing skips the signature.
 *   An accepted copy is remembered by its path, size and modification time, so a session start doesn't probe again.
 * - **Starting:** `agy acp --disable-telemetry`; the person's own environment, plus the update switch for Ritemark's
 *   downloaded copy. No provider keys: agy signs in to Google itself.
 * - **Files:** neither `readTextFile` nor `writeTextFile` is offered; agy reads and writes the disk itself, inside the
 *   project, which the permission rule keeps it to.
 * - **Models:** only Gemini 4 Neon, Carbon and Hydrogen; Medium thinking to start.
 * - **Mode:** agy's own permission mode pinned to Default on every session, so it asks and the rule sees every ask.
 */

import * as fs from 'fs/promises';
import type { AcpAgentBinary, AcpAgentProfile } from '../acp/acpProfile';
import type { GeminiInstall } from './geminiSettingsTypes';
import {
  AGY_ACP_ARGS,
  agyEnv,
  agyCheckMessage,
  agyHomebrewRefusalMessage,
  agyIncompatibleMessage,
  checkAgy,
  resolveAgy,
  type AgyHandshakeCheck,
  type AgyLocation,
  type AgyResolution,
} from './agyBinary';
import { GEMINI_DEFAULT_THOUGHT_LEVEL, GEMINI_MODEL_PREFIX, isOfferedGeminiModel, noteGeminiModels } from './geminiModels';
import { geminiTurnFailure } from './geminiFailures';
import { geminiPermissionRule, isAgyBoardTool } from './geminiPermission';

export const GEMINI_AGENT_NAME = 'Gemini';

export interface GeminiLocateOptions {
  /** `ritemark.gemini.agentPath`, read when the agent is looked for. */
  settingPath?: () => string | undefined;
  /** The folder Ritemark downloads agy into (the extension's global storage); undefined before activation. */
  downloadRoot?: () => string | undefined;
  /** Injected for tests. */
  resolve?: (options: Parameters<typeof resolveAgy>[0]) => Promise<AgyResolution>;
  check?: (location: AgyLocation) => Promise<AgyHandshakeCheck>;
  stat?: (file: string) => Promise<{ size: number; mtimeMs: number }>;
}

/** The sentence a missing or refused copy gets. */
export function agyMissingMessage(resolution: Extract<AgyResolution, { location: null }>): string {
  if (resolution.refused) return agyHomebrewRefusalMessage(resolution.refused.reason);
  if (resolution.settingProblem === 'not-absolute') return "The path to Google's agent in Settings isn't a full path.";
  if (resolution.settingProblem === 'not-found') return "Google's agent isn't at the path set in Settings.";
  return "Google's agent isn't on this computer yet.";
}

/** The same unresolved install state for Settings and the runtime's availability. */
export function unresolvedAgyInstall(resolution: Extract<AgyResolution, { location: null }>, settingPath?: string): Extract<GeminiInstall, { state: 'missing' | 'refused' }> {
  const message = agyMissingMessage(resolution);
  if (resolution.refused) return { state: 'refused', message, source: 'path', path: resolution.refused.path, getAgent: true };
  return { state: 'missing', message, ...(settingPath ? { settingPath } : {}) };
}

const NO_DOWNLOAD_ROOT = '';

/** Find and check Google's agent; accepted copies are remembered by path, size and modification time. */
export function createAgyLocator(options: GeminiLocateOptions = {}): () => Promise<AcpAgentBinary> {
  const accepted = new Map<string, { size: number; mtimeMs: number; version: string }>();
  const resolve = options.resolve ?? resolveAgy;
  const check = options.check ?? ((location: AgyLocation) => checkAgy(location));
  const stat = options.stat ?? (async (file: string) => {
    const info = await fs.stat(file);
    return { size: info.size, mtimeMs: info.mtimeMs };
  });

  return async () => {
    const settingPath = options.settingPath?.()?.trim();
    const resolution = await resolve({ settingPath, downloadRoot: options.downloadRoot?.() ?? NO_DOWNLOAD_ROOT });
    if (!resolution.location) {
      const install = unresolvedAgyInstall(resolution, settingPath);
      if (install.state === 'refused') return { ok: false, message: install.message, refused: true, getAgent: install.getAgent };
      return { ok: false, message: install.message, ...(!install.settingPath && !resolution.settingProblem ? { getAgent: true as const } : {}) };
    }
    const location = resolution.location;

    let identity: { size: number; mtimeMs: number };
    try {
      identity = await stat(location.path);
    } catch {
      return { ok: false, refused: true, message: "Google's agent could not be started." };
    }
    const known = accepted.get(location.path);
    let version: string;
    if (known && known.size === identity.size && known.mtimeMs === identity.mtimeMs) {
      version = known.version;
    } else {
      accepted.delete(location.path);
      const result = await check(location);
      if (!result.ok) return { ok: false, refused: true, message: agyCheckMessage(location, result) };
      version = result.version;
      accepted.set(location.path, { ...identity, version });
    }

    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(agyEnv(location, {}))) {
      if (typeof value === 'string') env[key] = value;
    }
    return { ok: true, path: location.path, args: [...AGY_ACP_ARGS], pathEntries: [], env, version, source: location.source };
  };
}

/** agy's permission mode Ritemark requires: Default asks before edits and commands (run 03), so the rule sees them. */
export const AGY_REQUIRED_MODE = { configId: 'mode', value: 'default' } as const;

export interface GeminiToolNames {
  /** Whether a call's name is one of Ritemark's own tools as agy names it, exactly. */
  isRitemarkTool?: (name: string) => boolean;
  /** The board's own tools as agy names them (`mcp_ritemark_board_<tool>`). */
  boardToolNames?: ReadonlySet<string>;
}

export function geminiProfile(
  locate: () => Promise<AcpAgentBinary>,
  tools: GeminiToolNames = {},
): AcpAgentProfile {
  const boardToolNames = tools.boardToolNames ?? new Set<string>();
  return {
    id: 'gemini',
    name: GEMINI_AGENT_NAME,
    modelPrefix: GEMINI_MODEL_PREFIX,
    binary: locate,
    openCodePermission: false,
    advertiseFs: { readTextFile: false, writeTextFile: false },
    passesKeys: false,
    onModelOptions: (options) => noteGeminiModels(options),
    preferredThoughtLevel: GEMINI_DEFAULT_THOUGHT_LEVEL,
    acceptsModel: isOfferedGeminiModel,
    requiredMode: AGY_REQUIRED_MODE,
    // Sprint 192 (#1233): agy's models all see pictures.
    sendsPictures: true,
    // Sprint 180 PR 5 (R7): a quota refusal and Google's failure texts end the turn as a failure, not an answer
    failedTurn: geminiTurnFailure,
    isBoardTool: (params) => isAgyBoardTool(params, boardToolNames),
    permissionRule: (params, workspaceRoot, approvalMode) => geminiPermissionRule(params, workspaceRoot, { isRitemarkTool: tools.isRitemarkTool, approvalMode }),
  };
}
