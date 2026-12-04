/**
 * Sprint 103 R6 — per-runtime capability map. THE single source for which
 * mode controls the webview may render for a runtime. No component may
 * hardcode runtime ids for capability checks; consume this map instead.
 *
 * Truth rule (spec R6): a capability is declared only when the runtime can
 * technically honor it — never for label parity.
 */
import type { AgentId } from '../agent/types';

export interface RuntimeCapabilities {
  /**
   * An enforceable plan-first contract exists: the runtime plans in a
   * no-write phase and presents a reviewable plan before executing.
   * Claude: native SDK `permissionMode: 'plan'`. Codex: native
   * `collaborationMode: 'plan'` on a read-only sandbox. OpenCode: none —
   * the audit found no plan contract (ACP session-modes probe pending).
   */
  planFirst: boolean;
  /** Autonomy can change mid-thread without losing conversation context. */
  liveModeSwitch: boolean;
  /** Runtime may emit structured plan steps (turn/plan/updated) as enhancement. */
  structuredPlanSteps: boolean;
  /** Where the Composer gets model/session-specific effort choices. */
  thinkingEffortSource: 'model-catalog' | 'runtime-live';
  /**
   * The host sends the shared browser tab (URL, title, page summary, and the
   * annotation screenshot) with this runtime's turns. Claude and Codex: yes.
   * OpenCode: no — ACP has never been sent browser context. The Composer's
   * browser chip and the AI information dialog read this same flag.
   */
  browserContext: boolean;
  /**
   * Sprint 128: the runtime reports work that keeps running after a turn's
   * result (background subagents and commands), can stop one such task, and
   * may open a turn of its own when that work finishes. Claude Code only.
   */
  backgroundWork: boolean;
  /**
   * Sprint 180 PR 3a: the runtime may run with no person watching: a Flow's
   * agent step or a scheduled agent. Read by `countedAgentStep` (Flows) and
   * `AgentTaskHandler` (scheduled agents), which refuse a runtime without it.
   * True for the three runtimes that existed before Gemini; the conversations,
   * the board and the chat sheet are interactive and do not read it.
   */
  unattendedRun: boolean;
  /**
   * Sprint 180 PR 3: the runtime is shown where a person picks or signs in to an AI (the board's Give split button,
   * Home's cards, the sheet's starting places). Gemini's is false until its sign-in (PR 4) and placement (PR 6) are
   * in; lists that only decode, store or probe an id take every runtime.
   */
  placed: boolean;
}

export const RUNTIME_CAPABILITIES: Record<AgentId, RuntimeCapabilities> = {
  'claude-code': { planFirst: true, liveModeSwitch: true, structuredPlanSteps: false, thinkingEffortSource: 'model-catalog', browserContext: true, backgroundWork: true, unattendedRun: true, placed: true },
  'codex': { planFirst: true, liveModeSwitch: false, structuredPlanSteps: true, thinkingEffortSource: 'model-catalog', browserContext: true, backgroundWork: false, unattendedRun: true, placed: true },
  'opencode': { planFirst: false, liveModeSwitch: false, structuredPlanSteps: false, thinkingEffortSource: 'runtime-live', browserContext: false, backgroundWork: false, unattendedRun: true, placed: true },
  // Sprint 180: Google's agent (agy) over ACP. No unattended run (its terms and sign-in are the person's), no browser
  // context (as OpenCode); placed in PR 6, with no feature flag (Jarmo, 4 December 2026).
  'gemini': { planFirst: false, liveModeSwitch: false, structuredPlanSteps: false, thinkingEffortSource: 'runtime-live', browserContext: false, backgroundWork: false, unattendedRun: false, placed: true },
};

export function capabilitiesFor(agentId: AgentId): RuntimeCapabilities {
  return RUNTIME_CAPABILITIES[agentId] ?? {
    planFirst: false,
    liveModeSwitch: false,
    structuredPlanSteps: false,
    thinkingEffortSource: 'runtime-live',
    browserContext: false,
    backgroundWork: false,
    unattendedRun: false,
    placed: false,
  };
}
