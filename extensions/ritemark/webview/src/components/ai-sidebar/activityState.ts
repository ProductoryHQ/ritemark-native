/**
 * Sprint 103 R7 (#161) — the single source for "what is this conversation
 * doing right now". Pure functions over ConversationState, no React.
 *
 * Contract (spec R7 / design.md §3):
 * - Amber ("blocked on you") is exclusively the three waiting states, and the
 *   thread rail's `attention` MUST agree with them — both derive from here.
 * - "Done" is only reported when the runtime reported turn completion AND no
 *   card is pending.
 * - No invented signals: where a runtime provides no authoritative
 *   background-work information, nothing is claimed.
 */

import type { ConversationState } from './conversationState';
import { isConversationRunning } from './conversationState';
import { backgroundStatusLabel } from './backgroundWork';
import type { AgentConversationTurn, CodexConversationTurn } from './types';

export type ConversationActivityState =
  | 'idle'
  | 'running'
  | 'waiting-approval'
  | 'waiting-input'
  | 'plan-review'
  | 'done'
  /** Sprint 128: the turn is done, but Claude's background work still runs. */
  | 'done-background'
  | 'failed'
  | 'cancelled'
  /** Sprint 128: the turn was stopped; background work still runs. */
  | 'stopped-background';

/**
 * Derive the activity state. Waiting states outrank running (the urgent
 * information is the blockage — same rule Sprint 99 set for the rail), and
 * running outranks any terminal state of an earlier turn.
 */
export function deriveActivityState(c: ConversationState): ConversationActivityState {
  // ── Waiting states (blocked on the user) ──
  // A Claude turn that already carries a terminal result cannot be waiting —
  // a cancelled/failed plan turn must read as its terminal state, not as
  // "waiting for review" forever (caught live in the Sprint 103 dev matrix).
  for (const turn of c.agentConversation) {
    if (turn.result) continue;
    if (turn.pendingPlanApproval) return 'plan-review';
    if (turn.isPlan && !turn.planHandled) return 'plan-review';
    if (turn.pendingQuestion) return 'waiting-input';
    if (turn.approval) return 'waiting-approval';
  }
  for (const turn of c.codexConversation) {
    // Codex plan review deliberately survives the turn result: the plan turn
    // COMPLETES and then waits for review — but only a successful completion
    // waits; an interrupted/failed turn does not.
    if (turn.requiresPlanReview && !turn.planHandled
      && (!turn.result || !turn.result.error) && turn.result?.status !== 'interrupted') {
      return 'plan-review';
    }
    if (turn.result) continue;
    if (turn.pendingQuestion) return 'waiting-input';
    if (turn.approval) return 'waiting-approval';
  }

  if (isConversationRunning(c)) return 'running';

  // ── Terminal state of the newest turn ──
  const lastAgent = c.agentConversation[c.agentConversation.length - 1];
  const lastCodex = c.codexConversation[c.codexConversation.length - 1];
  const last = !lastAgent ? lastCodex
    : !lastCodex ? lastAgent
    : (lastAgent.timestamp >= lastCodex.timestamp ? lastAgent : lastCodex);
  if (!last?.result) return c.backgroundTasks?.length ? 'done-background' : 'idle';

  // Sprint 128: Claude's background work outlives the turn. Done or Stopped
  // must say so — never a plain "Done" while work still runs. (Live set from
  // the SDK; waiting states above still outrank this.)
  const backgroundRunning = (c.backgroundTasks?.length ?? 0) > 0;
  // A turn the person stopped is Stopped, never Failed — live, and after a restart (Sprint 139, #376).
  if ((last.result as { stopped?: boolean }).stopped) return backgroundRunning ? 'stopped-background' : 'cancelled';
  const error = last.result.error;
  if (error) {
    if (/cancel/i.test(error)) return backgroundRunning ? 'stopped-background' : 'cancelled';
    return 'failed';
  }
  if (backgroundRunning) return 'done-background';
  // Codex results carry a status string. A live stop says 'interrupted'; a restored one
  // says 'cancelled' (the record's boundary), and both are a stop.
  const status = (last.result as { status?: string }).status;
  if (status === 'interrupted' || status === 'cancelled') return 'cancelled';
  if (status && status !== 'success' && status !== 'completed') return 'failed';
  return 'done';
}

/**
 * #1323: the turn ended with a step the person said no to and no words from the AI. A plain "Done" under it reads as
 * finished with nothing; the collapsed step line already says "you said no", so the status line adds nothing.
 */
export function silentAfterNo(turn: AgentConversationTurn | CodexConversationTurn): boolean {
  const text = 'streamingText' in turn ? turn.streamingText : turn.result?.text || turn.assistantText || '';
  return !text.trim() && turn.activities.some((activity) => activity.step?.status === 'declined');
}

export interface ActivityStatusPresentation {
  /** Design.md §3 icon name (webview icon pack). */
  icon: string;
  /** Semantic tone → color token mapping happens in the component. */
  tone: 'accent' | 'amber' | 'muted' | 'red' | 'faint';
  label: string;
  spin?: boolean;
}

export function presentActivityState(
  state: ConversationActivityState,
  opts?: { activeSeconds?: number; waitedSeconds?: number; liveActivity?: string; backgroundCount?: number; retryLine?: string }
): ActivityStatusPresentation | null {
  switch (state) {
    case 'running':
      // Sprint 143 (#544, R3a): the AI waits to try again after the provider turned the request away.
      if (opts?.retryLine) return { icon: 'clock', tone: 'amber', label: opts.retryLine };
      return {
        icon: 'circle-notch', tone: 'accent', spin: true,
        label: opts?.liveActivity ? `Working — ${opts.liveActivity}` : 'Working…',
      };
    case 'plan-review':
      return { icon: 'clipboard-text', tone: 'amber', label: 'Waiting for your review' };
    case 'waiting-input':
      return { icon: 'question', tone: 'amber', label: 'Needs your answer' };
    case 'waiting-approval':
      return { icon: 'shield-check', tone: 'amber', label: 'Waiting for approval' };
    case 'done':
      return {
        icon: 'check', tone: 'muted',
        // #488: a zero is a time nobody measured, never "Done in 0.0s".
        label: opts?.activeSeconds ? `Done in ${formatSeconds(opts.activeSeconds)}` : 'Done',
      };
    case 'failed':
      // Sprint 139 (#376): only "Failed", for every AI. The turn's one sentence is right above it.
      return { icon: 'x-circle', tone: 'red', label: 'Failed' };
    case 'cancelled':
      return { icon: 'x', tone: 'faint', label: 'Stopped' };
    case 'done-background':
      return { icon: 'robot', tone: 'accent', label: backgroundStatusLabel('Done', Math.max(1, opts?.backgroundCount ?? 1)) };
    case 'stopped-background':
      return { icon: 'robot', tone: 'faint', label: backgroundStatusLabel('Stopped', Math.max(1, opts?.backgroundCount ?? 1)) };
    case 'idle':
    default:
      return null;
  }
}

export function formatSeconds(totalSeconds: number): string {
  const seconds = Math.round(totalSeconds);
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${s}s`;
}
