/**
 * Sprint 180 PR 5 (R7): Google's own failure texts, and when a Gemini turn that ended is really a failure.
 *
 * agy writes some failures as the turn's chat text rather than as an ACP error, and ends a turn whose quota ran out
 * with `stopReason: "refusal"` (the spike's README, point 6). Ritemark would show such a turn as an answer. A turn is a
 * failure when it ended with `refusal`, or when its whole last message is one of the texts below.
 *
 * The texts are Google's, read from agy 1.5.24's binary and its changelog (4 December 2026): a working Pro account
 * can't produce them, so live check E5 could not record them. Each is matched against the whole message, anchored, so
 * an answer that talks about a quota or a region stays an answer.
 *
 * vscode-free: the classifier (`runtime/runtimeErrorPresentation.ts`) and its tests import it.
 */

/** What a Gemini failure is about, beyond today's kinds (the Development manager's smaller path: set sentences). */
export type GeminiFailureReason = 'quota' | 'credits' | 'region' | 'subscription' | 'blocked' | 'verify' | 'refused';

/** Google's text for a model whose quota is used up (agy 1.5.24). */
export const GEMINI_QUOTA_TEXT = 'You have exhausted your quota on this model.';

const FAILURE_TEXTS: ReadonlyArray<{ reason: GeminiFailureReason; pattern: RegExp }> = [
  { reason: 'quota', pattern: /^You have exhausted your quota on this model\.?$/i },
  { reason: 'credits', pattern: /^Your AI credits balance is too low to continue\.?$/i },
  // A Gemini Enterprise account's empty prepaid wallet (agy's changelog)
  { reason: 'credits', pattern: /^Your organization's prepaid balance is insufficient\./i },
  { reason: 'region', pattern: /^Account ineligible:.*\blocation_not_eligible\b/i },
  { reason: 'subscription', pattern: /^(?:Account ineligible|Ineligible tier):/i },
  { reason: 'blocked', pattern: /^Your account is blocked due to a Terms of Service violation\./i },
  { reason: 'verify', pattern: /^Verify your account to continue\./i },
];

/** agy's own sentence for a turn it ended on an error it didn't name (before 1.5.22, and still for some). */
const GENERIC_FAILURE = /^Agent execution terminated due to error\.?$/i;

/** The longest whole message that can be one of Google's failure texts (each is a sentence or two, maybe a link). */
const MAX_FAILURE_CHARS = 400;

/** Which of Google's failure texts `text` is, when the whole text is one; undefined for anything else. */
export function geminiFailureReason(text: string | undefined): GeminiFailureReason | undefined {
  const said = text?.trim();
  if (!said || said.length > MAX_FAILURE_CHARS) return undefined;
  return FAILURE_TEXTS.find(({ pattern }) => pattern.test(said))?.reason;
}

/**
 * The error a Gemini turn ended with, when it ended as a failure the protocol didn't call one: Google's own text, as the
 * raw error (the classifier gives the sentence, and the text goes to the turn's details). Undefined for an answer.
 *
 * A `refusal` is ACP's "the agent refuses to continue": a used-up quota ends that way (the spike's sources), but so can
 * a model's safety block, and that was never checked live (the Development manager's review of #1200). So a refusal
 * with no words is the quota's; one with Google's quota text is too; one with other short words is a failure in those
 * words (the provider card, with Google's sentence); one with a longer reply is that reply, shown as the answer.
 */
export function geminiTurnFailure(stopReason: string | undefined, lastAgentMessage: string | undefined): string | undefined {
  const said = lastAgentMessage?.trim();
  if (stopReason === 'refusal') {
    if (!said) return GEMINI_QUOTA_TEXT;
    return said.length <= MAX_FAILURE_CHARS ? said : undefined;
  }
  if (!said || said.length > MAX_FAILURE_CHARS) return undefined;
  if (geminiFailureReason(said) || GENERIC_FAILURE.test(said)) return said;
  return undefined;
}
