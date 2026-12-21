/**
 * Sprint 193 (PR 2): which of a role's chats shows a message between roles, and where in it. Pure, so the tests run
 * without the store.
 *
 * A role may have several chats. A message shows in the role's chat that was the newest when it was written: the chat
 * with the latest start at or before the message. So a message written during a chat, or after its last turn and
 * before the next chat began, shows in it, and anything after the newest chat began shows in the newest. A message
 * older than every chat of the role shows in its oldest chat. Each message shows in exactly one chat.
 */
import type { ConversationSummaryV1 } from '../../../../../src/conversations/types';
import type { RoleChatMessageV1 } from '../../../../../src/roles/teamTypes';

export interface RoleChatSpan {
  id: string;
  /** When the chat began (ms): its creation or its first turn, whichever is earlier. */
  start: number;
}

/** The role's chats with their starts, from the host's list and the chats loaded here. */
export function roleChatSpans(
  roleId: string,
  summaries: readonly Pick<ConversationSummaryV1, 'conversationId' | 'roleId' | 'createdAt'>[],
  conversations: Readonly<Record<string, { id: string; roleId?: string; createdAt: number; firstTurnAt?: number }>>,
): RoleChatSpan[] {
  const starts = new Map<string, number>();
  const note = (id: string, at: number | undefined) => {
    if (at === undefined || !Number.isFinite(at)) return;
    const known = starts.get(id);
    starts.set(id, known === undefined ? at : Math.min(known, at));
  };
  const roleOf = new Map(summaries.map((s) => [s.conversationId, s.roleId]));
  for (const summary of summaries) {
    if (summary.roleId === roleId) note(summary.conversationId, Date.parse(summary.createdAt));
  }
  for (const chat of Object.values(conversations)) {
    if ((chat.roleId ?? roleOf.get(chat.id)) !== roleId) continue;
    note(chat.id, chat.createdAt);
    note(chat.id, chat.firstTurnAt);
  }
  return [...starts.entries()].map(([id, start]) => ({ id, start })).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

/** The messages `chatId` shows (see the rule above), oldest first. */
export function roleMessagesForChat(
  messages: readonly RoleChatMessageV1[],
  chatId: string,
  spans: readonly RoleChatSpan[],
): RoleChatMessageV1[] {
  const index = spans.findIndex((span) => span.id === chatId);
  if (index < 0) return [];
  const from = index === 0 ? -Infinity : spans[index].start;
  const to = index === spans.length - 1 ? Infinity : spans[index + 1].start;
  return messages.filter((m) => m.at >= from && m.at < to).sort((a, b) => a.at - b.at);
}

/** The messages from `from` up to the next turn at `to`, as `sentToBetween` places the @role notes. */
export function roleMessagesBetween(messages: readonly RoleChatMessageV1[], from: number, to: number): RoleChatMessageV1[] {
  return messages.filter((m) => m.at >= from && m.at < to);
}

/** The header of a message another role wrote: "Writer wrote about Northwind follow-up", or "Writer wrote". */
export function roleWroteWords(message: Pick<RoleChatMessageV1, 'from' | 'card'>): { lead: string; card?: string } {
  const title = message.card?.title;
  return title ? { lead: `${message.from.name} wrote about `, card: title } : { lead: `${message.from.name} wrote` };
}
