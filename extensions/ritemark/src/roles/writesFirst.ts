/**
 * Sprint 194 R7, R8: a role writes first. When a woken step leaves the person something to act on (a draft to
 * review, a step it dropped), the role writes one message in its own chat, unasked. At most one such message per
 * role per local day; several things that come at once fold into that one message, a line each. Never "still
 * working". Off when the role's card says "only when I ask" (`writesFirst: false`): the drafts still land in
 * Waiting for you, and the badge alone shows them.
 * vscode-free: the host passes storage and the chat.
 */
import type { AgentId } from '../agent/types';

export type WritesFirstItem =
  | { kind: 'drafted'; what: string }
  | { kind: 'dropped'; what: string; why: string };

export interface WritesFirstDeps {
  /** The local day (`yyyy-mm-dd`) the role last wrote first, if ever. */
  lastPosted(roleId: string): string | undefined;
  setLastPosted(roleId: string, day: string): Promise<void>;
  /** The role's switch: false means only when asked. */
  writesFirstOn(roleId: string): boolean;
  /** Post in the role's chat; false when its chat is busy (try again on a later pass). */
  post(input: { roleId: string; runtimeId: AgentId; header: string; text: string; title: string }): Promise<boolean>;
  now?(): Date;
}

export type WritesFirstOutcome = 'posted' | 'already-today' | 'off' | 'nothing' | 'busy';

function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const trimEnd = (text: string) => text.trim().replace(/[.!?]+$/, '');

/** One line for one thing (the Experience lead's register: what happened, where it is, plain). */
export function writesFirstLine(item: WritesFirstItem): string {
  return item.kind === 'drafted'
    ? `I drafted the follow-up for "${trimEnd(item.what)}". It's in Waiting for you to review; nothing was sent.`
    : `I dropped "${trimEnd(item.what)}": ${trimEnd(item.why)}.`;
}

/** The whole message: one line, or a short list when several things fold into it. */
export function writesFirstMessage(items: readonly WritesFirstItem[]): string {
  if (items.length === 1) return writesFirstLine(items[0]);
  return [`${items.length} things since you were last here:`, ...items.map((item) => `- ${writesFirstLine(item)}`)].join('\n');
}

export async function offerWritesFirst(
  role: { id: string; name: string; runtimeId: AgentId },
  items: readonly WritesFirstItem[],
  deps: WritesFirstDeps,
): Promise<WritesFirstOutcome> {
  if (!items.length) return 'nothing';
  if (!deps.writesFirstOn(role.id)) return 'off';
  const today = localDay(deps.now?.() ?? new Date());
  if (deps.lastPosted(role.id) === today) return 'already-today';
  const posted = await deps.post({
    roleId: role.id,
    runtimeId: role.runtimeId,
    header: `${role.name} wrote first`,
    text: writesFirstMessage(items),
    title: role.name,
  });
  if (!posted) return 'busy';
  await deps.setLastPosted(role.id, today);
  return 'posted';
}

// ── The host's chat, handed over once the AI sidebar exists ──

type RoleMessagePoster = (input: { roleId: string; runtimeId: AgentId; header: string; text: string; title: string }) => Promise<boolean>;

let poster: RoleMessagePoster | null = null;

/** The AI sidebar hands over how a role posts in its chat (UnifiedViewProvider); null when it goes away. */
export function setRoleMessagePoster(next: RoleMessagePoster | null): void {
  poster = next;
}

export function roleMessagePoster(): RoleMessagePoster | null {
  return poster;
}
