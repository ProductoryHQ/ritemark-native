/**
 * Google's agent as a Ritemark runtime (Sprint 180 PR 3): the shared ACP runtime on Google's profile. One agy process
 * per window serves every Gemini conversation, as OpenCode's does; approvals, the board's tools, changed files, resume
 * and the thinking control are `AcpRuntime`'s. What is Google's (finding and checking agy, the path gate and the
 * command rule, the Gemini-only model list) is in `geminiProfile.ts`.
 *
 * Not placed yet (`RUNTIME_CAPABILITIES.gemini.placed` is false): no list a person sees offers Gemini until its
 * sign-in (PR 4) and placement (PR 6). Until then its readiness is `disabled`, so nothing counts it as an AI that can
 * answer, and nothing starts agy to ask.
 */

import * as path from 'path';
import * as vscode from 'vscode';
import { AcpRuntime } from '../acp/AcpRuntime';
import type { AcpAgentBinary } from '../acp/acpProfile';
import type { RuntimeStatus } from '../runtime/AgentRuntime';
import type { Readiness } from '../runtime/readiness';
import { ReadinessTracker } from '../runtime/readinessTracker';
import { BOARD_TOOL_GROUP, agyToolName, allRitemarkToolGroups } from '../runtime/ritemarkTools';
import { createAgyLocator, geminiProfile, type GeminiLocateOptions } from './geminiProfile';

let downloadRoot: string | undefined;

/** Where Ritemark keeps the agy it downloads: `<global storage>/agy` (technical plan, Workstream 2). Set at activation. */
export function setGeminiStorage(globalStoragePath: string): void {
  downloadRoot = path.join(globalStoragePath, 'agy');
}

/** One of Ritemark's own tools as agy names it, exactly (`mcp_ritemark_board_list_cards`); never a prefix match. */
function isRitemarkToolName(name: string): boolean {
  return allRitemarkToolGroups().some((group) => group.tools.some((tool) => agyToolName(group, tool.name) === name));
}

/** The board's own tools as agy names them; the board's fast allow matches only these, exactly. */
function boardToolNames(): Set<string> {
  return new Set(BOARD_TOOL_GROUP.tools.map((tool) => agyToolName(BOARD_TOOL_GROUP, tool.name)));
}

const NOT_PLACED: Readiness = { state: 'disabled', usable: false, detail: null, how: null };

export class GeminiRuntime extends AcpRuntime {
  private readonly _locate: () => Promise<AcpAgentBinary>;
  private readonly _geminiReadiness = new ReadinessTracker();

  constructor(options: GeminiLocateOptions = {}) {
    const locate = createAgyLocator({
      settingPath: () => vscode.workspace.getConfiguration('ritemark.gemini').get<string>('agentPath'),
      downloadRoot: () => downloadRoot,
      ...options,
    });
    super(geminiProfile(locate, { isRitemarkTool: isRitemarkToolName, boardToolNames: boardToolNames() }));
    this._locate = locate;
  }

  /** The checked copy of agy, or why there is none. Its sign-in is read in PR 4; a turn without one fails with agy's own error. */
  async getStatus(): Promise<RuntimeStatus> {
    const binary = await this._locate();
    if (!binary.ok) return { ready: false, authState: 'not-installed', diagnostics: [binary.message] };
    return {
      ready: true,
      authState: 'authenticated',
      ...(binary.version ? { version: binary.version } : {}),
      diagnostics: [`Google's agent: ${binary.path}`, 'Google sign-in is not checked before PR 4.'],
    };
  }

  /** Not offered yet: `disabled`, without starting agy (PR 4 reads the sign-in, PR 6 places Gemini). */
  async readiness(): Promise<Readiness> {
    this._geminiReadiness.note(NOT_PLACED);
    return NOT_PLACED;
  }

  lastReadiness(): Readiness | null {
    return this._geminiReadiness.last;
  }

  onDidChangeReadiness(listener: (answer: Readiness) => void): () => void {
    return this._geminiReadiness.onDidChange(listener);
  }

  dispose(): void {
    this._geminiReadiness.dispose();
    super.dispose();
  }
}
