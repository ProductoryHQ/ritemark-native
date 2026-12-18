/**
 * Sprint 194 PR 4b: the lines a card shows about the steps roles booked for it. Pure, so the tests run without the host.
 *
 * - **booked** (spec R9.3, roles frame 5): the role's open step, one line below the card.
 * - **edited** (spec R4.2): the person edited the draft, so the woken run left it alone; the step file notes
 *   `edited-by-person`. The words are the spec's: "You edited the draft; <Role> left it alone."
 * - **interrupted**: a run started (`ran`) but never finished, because Ritemark closed or crashed mid-run. The step
 *   is never run again (review of #1340, finding 4), so the card says so instead of waiting for it.
 */
import { stepTimeWords, type RoleStep } from './roleSteps';

export type CardStepLineKind = 'booked' | 'edited' | 'interrupted';

export interface CardStepLine {
  cardId: string;
  roleId: string;
  kind: CardStepLineKind;
  text: string;
}

/** The lines for every card with a step, newest finished first after the open one; at most one of each kind per card. */
export function cardStepLines(
  steps: readonly RoleStep[],
  now: Date,
  roleName: (roleId: string) => string | undefined,
): CardStepLine[] {
  const lines: CardStepLine[] = [];
  const seen = new Set<string>();
  const add = (step: RoleStep, kind: CardStepLineKind, text: string) => {
    const key = `${step.card}:${kind}`;
    if (!step.card || seen.has(key)) return;
    seen.add(key);
    lines.push({ cardId: step.card, roleId: step.roleId, kind, text });
  };
  // Newest first, so a card shows its latest edited or interrupted step only.
  const byNewest = [...steps].sort((a, b) => Date.parse(b.when) - Date.parse(a.when));
  // A card whose newest finished step ran without being stopped shows no older "edited" line (review of #1377, nit 3).
  const settled = new Set<string>();
  for (const step of byNewest) {
    const name = roleName(step.roleId) ?? step.roleId;
    const ran = typeof step.extra.ran === 'string' && step.extra.ran;
    if (step.status === 'booked' && !ran) {
      add(step, 'booked', `${name} comes back ${stepTimeWords(new Date(step.when), now)}: ${step.what}`);
    } else if ((step.status === 'booked' || step.status === 'late') && ran) {
      // The Experience lead's words (18 December 2026): what didn't happen, then what to do, as the writes-first line
      add(step, 'interrupted', `${name} didn't finish "${step.what}": Ritemark closed while it was working. Ask ${name} to try again.`);
    } else if (step.status === 'done' && step.extra.note === 'edited-by-person') {
      if (step.card && !settled.has(step.card)) add(step, 'edited', `You edited the draft; ${name} left it alone.`);
    }
    if (step.card && step.status === 'done') settled.add(step.card);
  }
  // The open step first, then what happened.
  const order: Record<CardStepLineKind, number> = { booked: 0, interrupted: 1, edited: 2 };
  return lines.sort((a, b) => order[a.kind] - order[b.kind]);
}
