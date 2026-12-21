/**
 * Sprint 193 (PR 3): a message wakes the role it is sent to, through Sprint 194's booked steps.
 *
 * A wake is a booked step whose `thread` field names the thread it answers. It runs under the same
 * folder consent, caps and reach as any booked step: it reads, may draft into its card's draft, and
 * may answer in its own thread only. One open wake per thread is enough: the run reads every new
 * message in the role's inbox.
 */
import { capabilitiesFor } from '../runtime/capabilities';
import { isAgentId } from '../runtime/registry';
import { StepError, bookStep, listRoleSteps, localIso, saveStep, type RoleStep } from './roleSteps';

const MINUTE = 60_000;

export interface WakeInput {
  roleId: string;
  /** The receiver's own AI (role.md runsOn), or the sender's when the role runs on the chat's AI. */
  runtime: string;
  thread: string;
  senderName: string;
  card?: string;
  /** Over a cap: the day the message counts for; the role wakes then at 9:00. */
  waitsUntil?: string;
}

/** The step a message woke, if it is one. */
export function wakeThreadOf(step: Pick<RoleStep, 'extra'>): string | undefined {
  const thread = step.extra?.thread;
  return typeof thread === 'string' && thread ? thread : undefined;
}

/**
 * Book the wake. Returns the step, or null when the role can't wake on its own (its AI has no
 * unattended run) or a wake for this thread is already booked. The caller checks the folder's
 * consent and the role's `takesMessages` first.
 */
export function bookMessageWake(projectRoot: string, input: WakeInput, now: Date = new Date()): RoleStep | null {
  if (!isAgentId(input.runtime) || !capabilitiesFor(input.runtime).unattendedRun) return null;
  const open = listRoleSteps(projectRoot, input.roleId).filter((s) => s.status === 'booked');
  if (open.some((s) => wakeThreadOf(s) === input.thread)) return null;
  const when = input.waitsUntil ? `${input.waitsUntil}T09:00` : localIso(new Date(now.getTime() + MINUTE)).slice(0, 16);
  const what = `Answer ${input.senderName}'s message`;
  // One open step per card (Sprint 194): when the card already has one, the wake goes without the card.
  const cardFree = input.card && !open.some((s) => s.card === input.card);
  let step: RoleStep;
  try {
    step = bookStep(projectRoot, { roleId: input.roleId, when, what, ...(cardFree ? { card: input.card } : {}), by: input.runtime }, { now });
  } catch (error) {
    if (error instanceof StepError) return null;
    throw error;
  }
  const woken = { ...step, extra: { ...step.extra, thread: input.thread } };
  saveStep(projectRoot, woken);
  return woken;
}
