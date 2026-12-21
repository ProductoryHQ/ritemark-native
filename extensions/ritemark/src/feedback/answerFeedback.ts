import type { AgentId } from '../agent/types';
import { failureFeedbackPrefill } from './feedbackQuoteSafety';
import type { FeedbackEvent } from '../analytics/consent';
import { isConversationId, type AssistantMessageEventV1, type ConversationRecordV1 } from '../conversations/types';
import type { GuidanceStore } from '../guidance/guidanceStore';
import type {
  AnswerFeedbackResult,
  AnswerFeedbackTarget,
  AnswerReaction,
  AnswerReactionResult,
  AnswerReactionsMessage,
  OpenAnswerFeedbackMessage,
} from './answerFeedbackProtocol';

// The feedback sheet's prefill limit also bounds the inline field.
const MAX_FEEDBACK_TEXT = 2_000;

function recordOf(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

function decodeReference(raw: unknown): AnswerFeedbackTarget | null {
  const { conversationId, turnId } = recordOf(raw);
  if (typeof conversationId !== 'string' || !isConversationId(conversationId) || typeof turnId !== 'string' || !turnId.trim()) return null;
  return { conversationId, turnId };
}

type SidebarFeedbackOpenOptions = Exclude<OpenAnswerFeedbackMessage['options'], { from: 'failure_card' }>
  | { from: 'failure_card'; quote?: { title: string; line: string }; text?: string };

export function decodeSidebarFeedbackOpen(raw: unknown): SidebarFeedbackOpenOptions | null {
  const { from, kind, turn, withAnswer, text, quote, failure } = recordOf(raw);
  if (from === 'failure_card') {
    const { title, line } = recordOf(quote);
    // The sheet independently validates the quote's contents and bounds.
    const prefill = failureFeedbackPrefill(failure);
    return {
      from,
      ...(typeof title === 'string' && typeof line === 'string' ? { quote: { title, line } } : {}),
      ...(prefill ? { text: prefill } : {}),
    };
  }
  if (from !== 'thumb' || kind !== 'ai-issue' || withAnswer !== true || typeof text !== 'string' || text.length > MAX_FEEDBACK_TEXT) return null;
  const ref = decodeReference(turn);
  return ref ? { from, kind, turn: ref, withAnswer, text } : null;
}

type CompletedAnswer = AssistantMessageEventV1 & { runtimeId: AgentId };

function completedAnswers(record: ConversationRecordV1, onlyTurnId?: string): Map<string, CompletedAnswer | null> {
  const { lifecycle, events } = record;
  const answers = new Map<string, CompletedAnswer | null>();
  if (lifecycle.state === 'working' || lifecycle.state === 'needs-user') answers.set(lifecycle.activeTurnId, null);
  if (lifecycle.state === 'interrupted' && lifecycle.turnId) answers.set(lifecycle.turnId, null);
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    const { turnId } = event;
    if (onlyTurnId !== undefined && turnId !== onlyTurnId) continue;
    if (event.kind !== 'assistant-message' && (event.kind !== 'boundary' || event.boundaryKind === 'context-restored')) continue;
    // Older approved plans could record two terminal replies under one id.
    // The id must identify a single visible answer.
    answers.set(turnId, !answers.has(turnId) && event.kind === 'assistant-message'
      && event.terminalStatus === 'completed' && event.content.trim() && event.runtimeId !== 'legacy-ritemark'
      ? { ...event, runtimeId: event.runtimeId }
      : null);
  }
  return answers;
}

export function findCompletedAnswer(record: ConversationRecordV1, turnId: string): CompletedAnswer | null {
  return completedAnswers(record, turnId).get(turnId) ?? null;
}

interface AnswerFeedbackDependencies {
  guidance: GuidanceStore;
  activeConversation(): string | null;
  readConversation(conversationId: string): Promise<ConversationRecordV1>;
  trackAnswerReaction(reaction: AnswerReaction, ai: AgentId): Promise<boolean>;
  sendFeedback(events: ReadonlyArray<FeedbackEvent>): Promise<boolean>;
}

export class AnswerFeedbackHost {
  private readonly reacting = new Set<string>();
  private readonly sending = new Set<string>();

  constructor(private readonly deps: AnswerFeedbackDependencies) {}

  async snapshot(conversationId: string): Promise<AnswerReactionsMessage | null> {
    if (!isConversationId(conversationId) || this.deps.activeConversation() !== conversationId) return null;
    const record = await this.deps.readConversation(conversationId).catch(() => null);
    if (this.deps.activeConversation() !== conversationId) return null;
    const eligibleTurnIds = record?.conversationId === conversationId
      ? [...completedAnswers(record)].filter(([, answer]) => answer !== null).map(([turnId]) => turnId)
      : [];
    const eligible = new Set(eligibleTurnIds);
    const reactions = this.deps.guidance.answerReactionsOf(conversationId).filter(mark => eligible.has(mark.turnId));
    return { type: 'agent:answerReactions', conversationId, reactions, eligibleTurnIds };
  }

  async react(raw: unknown): Promise<AnswerReactionResult | null> {
    const ref = decodeReference(raw);
    const { reaction } = recordOf(raw);
    if (!ref || (reaction !== 'up' && reaction !== 'down' && reaction !== 'none')) return null;
    const result: AnswerReactionResult = { type: 'agent:answerReactionResult', ...ref, reaction, accepted: false, sent: false };
    const key = JSON.stringify([ref.conversationId, ref.turnId]);
    if (this.reacting.has(key)) return result;
    this.reacting.add(key);
    try {
      const answer = await this.activeAnswer(ref);
      if (!answer) return result;
      result.accepted = await this.deps.guidance.changeAnswerReaction(ref, reaction);
      if (!result.accepted) return result;
      if (reaction === 'up') await this.deps.guidance.notePositiveReaction();
      result.sent = await this.deps.trackAnswerReaction(reaction, answer.runtimeId);
      if (result.sent && reaction !== 'none') await this.deps.guidance.noteAnswerReactionSent(ref, reaction);
    } catch {
      // Report only the mark and delivery state reached before a storage or transport failure.
    } finally {
      this.reacting.delete(key);
    }
    return result;
  }

  async send(raw: unknown): Promise<AnswerFeedbackResult | null> {
    const ref = decodeReference(raw);
    if (!ref) return null;
    const result: AnswerFeedbackResult = { type: 'agent:answerFeedbackResult', ...ref, sent: false };
    const { text } = recordOf(raw);
    if (typeof text !== 'string' || text.length > MAX_FEEDBACK_TEXT || !text.trim()) return result;
    const key = JSON.stringify([ref.conversationId, ref.turnId]);
    if (this.sending.has(key)) return result;
    this.sending.add(key);
    try {
      if (await this.activeAnswer(ref)) {
        result.sent = await this.deps.sendFeedback([
          { name: 'feedback_sent', properties: { message: text.trim(), from: 'thumb' } },
        ]);
      }
    } catch {
      // An unsent message stays available for retry in the webview.
    } finally {
      this.sending.delete(key);
    }
    return result;
  }

  async activeAnswer(ref: AnswerFeedbackTarget): Promise<ReturnType<typeof findCompletedAnswer>> {
    if (this.deps.activeConversation() !== ref.conversationId) return null;
    const record = await this.deps.readConversation(ref.conversationId).catch(() => null);
    return record?.conversationId === ref.conversationId && this.deps.activeConversation() === ref.conversationId
      ? findCompletedAnswer(record, ref.turnId)
      : null;
  }
}
