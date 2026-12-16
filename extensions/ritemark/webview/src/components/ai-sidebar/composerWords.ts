/**
 * The composer's words for its controls and recovery cards (Sprint 182, the Experience lead's "⚡ and ✦ in words",
 * 4 December 2026, for Jarmo's "these two icons next to dropdown are not self evident what they do").
 */
import type { ThinkingEffort, ThinkingEffortCapability } from './types';

export function signInRecoveryWords(ai: string, alternative: string | null, signedInBefore: boolean) {
  if (signedInBefore) {
    const signIn = `Sign in again to continue with ${ai}.`;
    return {
      title: `${ai} is signed out`,
      message: alternative ? `${signIn} Or continue this conversation with ${alternative}.` : signIn,
    };
  }
  const signIn = `Sign in to continue with ${ai}`;
  return {
    title: `${ai} isn't signed in yet.`,
    message: alternative ? `${signIn}, or continue with ${alternative}.` : `${signIn}.`,
  };
}

/** The mode's words (Sprint 182, the Experience lead's "⚡ and ✦ in words"): "Manual" never shows */
export const MODE_WORDS = { ask: 'Asks first', auto: 'Auto', plan: 'Plans first' } as const;
export type ComposerModeValue = keyof typeof MODE_WORDS;

/** What each mode does, naming the chat's AI */
export function modeLine(mode: ComposerModeValue, ai: string): string {
  if (mode === 'ask') return `${ai} asks before each change to your files and each command.`;
  if (mode === 'auto') return `${ai} works without asking. You review what it did.`;
  return `${ai} writes a plan and waits for your approval. It turns off when you approve a plan.`;
}

/** The prompt box's placeholder with Plans first on, naming the chat's AI as the mode's lines do (#1206) */
export function planFirstPlaceholder(ai: string): string {
  return `Describe the task — ${ai} will plan first and wait for your approval…`;
}

/**
 * The approval card's line (#1225, the Experience lead, 6 December 2026): the mode shows only when it is the reason
 * for asking, as "Asks first". In Auto or Plans first the line names only what is asked about. "Manual" never shows.
 */
export function approvalLine(isCommand: boolean, mode: ComposerModeValue): string {
  const what = isCommand ? 'Command' : 'File change';
  return mode === 'ask' ? `${what} · ${MODE_WORDS.ask}` : what;
}

export const EFFORT_LABELS: Record<ThinkingEffort, string> = {
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra',
  max: 'Max',
  ultra: 'Ultra',
};

/** The Thinking section's stops: Auto, then the levels the model has. None when it has no levels: no section. */
export function effortStops(capability: ThinkingEffortCapability | null | undefined): ThinkingEffort[] {
  const levels = capability?.selectable ?? [];
  return levels.length > 0 ? ['auto', ...levels] : [];
}

/** What follows the model's name in its label: " · High", or nothing on Auto or for a model without that level. */
export function effortSuffix(value: ThinkingEffort, capability: ThinkingEffortCapability | null | undefined): string {
  if (value === 'auto') return '';
  return effortStops(capability).includes(value) ? ` · ${EFFORT_LABELS[value]}` : '';
}
