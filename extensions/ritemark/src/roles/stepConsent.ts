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
}

export type StepConsentAnswer = 'allow' | 'only-when-here';

/** The card's words (spec R2, the Experience lead's, 11 December 2026). */
export function stepConsentWords(question: Pick<StepConsentQuestion, 'roleName' | 'when' | 'what'>): { line: string; ask: string; allow: string; here: string } {
  const what = question.what.trim().replace(/[.!?]+$/, '');
  return {
    // "on Friday 9:00", but "today at 15:00" and "tomorrow at 9:00" take no "on".
    line: `${question.roleName} wants to come back to this on its own ${/^(today|tomorrow)\b/.test(question.when) ? '' : 'on '}${question.when}: ${what}.`,
    ask: "Let roles in this folder run booked steps while you're away? They draft and never send.",
    allow: 'Allow',
    here: "Only when I'm here",
  };
}

type Asker = (question: StepConsentQuestion) => void;
type Decider = (answer: StepConsentAnswer) => Promise<void>;

let asker: Asker | null = null;
let decider: Decider | null = null;

/** The AI sidebar shows the card (UnifiedViewProvider); null when it goes away. */
export function setStepConsentAsker(next: Asker | null): void {
  asker = next;
}

/** The daemon keeps the folder's answer (Sprint 107's consent); null when it goes away. */
export function setStepConsentDecider(next: Decider | null): void {
  decider = next;
}

export function askStepConsent(question: StepConsentQuestion): boolean {
  if (!asker) return false;
  asker(question);
  return true;
}

export async function decideStepConsent(answer: StepConsentAnswer): Promise<boolean> {
  if (!decider) return false;
  await decider(answer);
  return true;
}
