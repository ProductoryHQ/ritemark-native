/**
 * Sprint 194 R9: the Toolbox's Scheduled rows for the steps roles booked. Pure, so the tests run without the host.
 *
 * Each open step is one row: the role's initial, the sentence, and when it's due. A due step that waits says why,
 * in the Experience lead's words (spec R6, 11 December 2026): "Due · waits for you to open <Role>" when its AI can't
 * run on its own or the folder said "Only when I'm here", and "Waits until tomorrow" when today's caps are full
 * (spec R5.2).
 */
import { stepTimeWords, type RoleStep } from './roleSteps';
import type { StepWait } from '../daemon/StepScheduler';

export interface ScheduledStepRow {
  /** `<roleId>/<stepId>`, the key the Toolbox sends back. */
  key: string;
  roleId: string;
  stepId: string;
  roleName: string;
  card?: string;
  what: string;
  /** The row's second line: when it's due, or that a due step waits. */
  line: string;
  /** The tooltip: the role, the sentence, and the full reason a due step waits. */
  tip: string;
  due: boolean;
}

/** Why a due step waits, in the row's words; null when it may run on the next pass. */
export function waitWords(wait: StepWait | undefined, roleName: string): string | null {
  switch (wait) {
    case 'runs-with-person':
    case 'no-consent':
      return `Due · waits for you to open ${roleName}`;
    case 'cap-role':
    case 'cap-project':
      return 'Waits until tomorrow';
    default:
      return null;
  }
}

/**
 * The row's own short words (the Experience lead, 18 December 2026): "Due · waits for you", since a long role name
 * would cut "open <Role>" at the Toolbox's width; the tooltip keeps the full reason.
 */
export function shortWaitWords(wait: StepWait | undefined): string | null {
  switch (wait) {
    case 'runs-with-person':
    case 'no-consent':
      return 'Due · waits for you';
    case 'cap-role':
    case 'cap-project':
      return 'Waits until tomorrow';
    default:
      return null;
  }
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

export function scheduledStepRows(
  steps: readonly RoleStep[],
  waits: ReadonlyMap<string, StepWait>,
  now: Date,
  roleName: (roleId: string) => string | undefined,
): ScheduledStepRow[] {
  return steps.map((step) => {
    const key = `${step.roleId}/${step.id}`;
    const name = roleName(step.roleId) ?? step.roleId;
    const when = new Date(step.when);
    const due = when.getTime() <= now.getTime();
    const wait = due ? waits.get(key) : undefined;
    const words = due ? shortWaitWords(wait) ?? 'Due now' : stepTimeWords(when, now);
    const reason = due ? waitWords(wait, name) : null;
    return {
      key,
      roleId: step.roleId,
      stepId: step.id,
      roleName: name,
      ...(step.card ? { card: step.card } : {}),
      what: step.what,
      line: capital(words),
      tip: `${name}: ${step.what}\n${capital(reason ?? words)}`,
      due,
    };
  });
}
