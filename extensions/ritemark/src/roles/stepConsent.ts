/**
 * Sprint 194 R2: when a role books a step in a folder that hasn't answered whether booked steps may run while the
 * person is away, the booking reply asks, right there in the chat (the Experience lead, 11 December 2026). The
 * folder-wide consent is Sprint 107's; this only asks for it at the moment it matters.
 * vscode-free: the sidebar hands over how it asks, the daemon how the answer is kept.
 */

export interface StepConsentQuestion {
  conversationId: string;
  roleName: string;
  /** "Friday at 9:00", as the booking reply says it. */
  when: string;
  what: string;
  /** Sprint 193: the card's first line when the question comes from a message, not a booked step. */
  line?: string;
}

export type StepConsentAnswer = 'allow' | 'only-when-here';

/**
 * The card's words (spec R2, the Experience lead's, 11 December 2026). The answer is Sprint 107's folder consent, so
 * it names scheduled agents too (the Experience lead, 17 December 2026, review of #1362).
 */
export function stepConsentWords(question: Pick<StepConsentQuestion, 'roleName' | 'when' | 'what' | 'line'>): { line: string; ask: string; allow: string; here: string } {
  const what = question.what.trim().replace(/[.!?]+$/, '');
  return {
    // "on Friday 9:00", but "today at 15:00" and "tomorrow at 9:00" take no "on".
    line: question.line ?? `${question.roleName} wants to come back to this on its own ${/^(today|tomorrow)\b/.test(question.when) ? '' : 'on '}${question.when}: ${what}.`,
    ask: "Let roles and scheduled agents in this folder run while you're away? Roles draft and never send.",
    allow: 'Allow',
    here: "Only when I'm here",
  };
}

/** Shows the card; false when there is no sidebar to show it in. */
type Asker = (question: StepConsentQuestion) => boolean;
type Decider = (answer: StepConsentAnswer) => Promise<void>;

let asker: Asker | null = null;
let decider: Decider | null = null;
/** The chats that were asked and not yet answered: an answer counts only while one is waiting (review of #1362, nit 2). */
const pending = new Set<string>();

/** The AI sidebar shows the card (UnifiedViewProvider); null when it goes away. */
export function setStepConsentAsker(next: Asker | null): void {
  asker = next;
}

/** The daemon keeps the folder's answer (Sprint 107's consent); null when it goes away. */
export function setStepConsentDecider(next: Decider | null): void {
  decider = next;
}

/** True only when the card was shown (review of #1362, Important 2). */
export function askStepConsent(question: StepConsentQuestion): boolean {
  if (!asker || !asker(question)) return false;
  pending.add(question.conversationId);
  return true;
}

/** Keeps the answer when a question is waiting; one answer settles every chat's card. */
export async function decideStepConsent(answer: StepConsentAnswer): Promise<boolean> {
  if (!decider || pending.size === 0) return false;
  await decider(answer);
  pending.clear();
  return true;
}

/** Tests only. */
export function resetStepConsentForTests(): void {
  pending.clear();
}
