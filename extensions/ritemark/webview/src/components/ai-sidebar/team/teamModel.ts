/**
 * Sprint 186 (R6, R7): the Team section's words and states. Pure, so tests
 * read it without React.
 */
import type { ConversationSummaryV1 } from '../../../../../src/conversations/types';
import { takesMessagesOf, type TakesMessages, type TeamRoleV1 } from '../../../../../src/roles/teamTypes';

/** After this many faces the section scrolls inside itself. */
export const TEAM_SCROLL_AFTER = 6;

interface LocalConversation {
  id: string;
  roleId?: string;
  agentConversation: Array<{ isRunning?: boolean }>;
  codexConversation: Array<{ isRunning?: boolean }>;
}

/** The role a chat runs as: set when the rail opened it, or read from the host's index. */
export function roleIdOfConversation(
  conversations: Record<string, LocalConversation>,
  hostConversations: Pick<ConversationSummaryV1, 'conversationId' | 'roleId'>[],
  conversationId: string | null | undefined,
): string | undefined {
  if (!conversationId) return undefined;
  return conversations[conversationId]?.roleId
    ?? hostConversations.find((summary) => summary.conversationId === conversationId)?.roleId;
}

export interface RoleStatus {
  working: boolean;
  /** Approval cards open in this role's chats (only approvals in 186). */
  waitingCount: number;
  /** Sprint 194 R7: one of this role's chats has a reply the person hasn't read (it wrote to them). */
  unread?: boolean;
  /** Sprint 194: and that unread message waits for the person's yes (a draft): the mark is red, not the accent. */
  unreadWaitsForYes?: boolean;
}

export function roleStatus(
  roleId: string,
  hostConversations: (Pick<ConversationSummaryV1, 'conversationId' | 'roleId' | 'lifecycle'> & Partial<Pick<ConversationSummaryV1, 'readAt' | 'lastReplyAt' | 'roleWaitsForYes'>>)[],
  conversations: Record<string, LocalConversation>,
  /** Sprint 194 R8.3: drafts waiting while the role's Writes first switch is off; the face alone shows them. */
  quietDrafts = 0,
): RoleStatus {
  let working = false;
  let waitingCount = 0;
  let unread = false;
  let unreadWaitsForYes = quietDrafts > 0;
  if (unreadWaitsForYes) unread = true;
  const seen = new Set<string>();
  for (const summary of hostConversations) {
    if (summary.roleId !== roleId) continue;
    seen.add(summary.conversationId);
    if (summary.lifecycle.state === 'working') working = true;
    if (summary.lifecycle.state === 'needs-user' && summary.lifecycle.attentionKind === 'approval') waitingCount += 1;
    if (summary.readAt && summary.lastReplyAt && summary.lastReplyAt > summary.readAt) {
      unread = true;
      if (summary.roleWaitsForYes) unreadWaitsForYes = true;
    }
  }
  for (const conversation of Object.values(conversations)) {
    if (conversation.roleId !== roleId || seen.has(conversation.id)) continue;
    if (conversation.agentConversation.some((t) => t.isRunning) || conversation.codexConversation.some((t) => t.isRunning)) working = true;
  }
  return { working, waitingCount, ...(unread ? { unread } : {}), ...(unreadWaitsForYes ? { unreadWaitsForYes } : {}) };
}

/** The face's tooltip: name and status in words, so colour is never the only signal. */
export function roleTooltip(name: string, status: RoleStatus): string {
  if (status.waitingCount > 0) return `${name} · waiting for your yes`;
  // The Experience lead (16 December 2026): a message that waits for a yes says so; any other says it wrote.
  if (status.unreadWaitsForYes) return `${name} · waits for your yes`;
  if (status.working) return `${name} · working`;
  if (status.unread) return `${name} · wrote to you`;
  return name;
}

/** The head's second line, with the model kept separate so it can fold away. */
export function roleHeadParts(aiLabel: string, modelLabel: string | null): { ai: string; model: string | null } {
  return { ai: aiLabel, model: modelLabel };
}

/** The whole line, "AI · model", for the tooltip and the width measurement. */
export function roleHeadLine(aiLabel: string, modelLabel: string | null): string {
  return modelLabel ? `${aiLabel} · ${modelLabel}` : aiLabel;
}

/** Leave every other selection in place, including skills whose folders are missing. */
export function toggleRoleSkill(selected: string[], name: string): string[] {
  return selected.includes(name) ? selected.filter((skill) => skill !== name) : [...selected, name];
}

/** The card's memory line: "Remembers 4 notes, the last on 1 Dec." */
export function roleMemoryLine(role: Pick<TeamRoleV1, 'notesCount' | 'lastNoteDate' | 'notesTruncated'>): string {
  if (role.notesCount === 0) return 'No notes yet.';
  const count = `${role.notesCount} note${role.notesCount === 1 ? '' : 's'}`;
  const last = role.lastNoteDate ? `, the last on ${shortDate(role.lastNoteDate)}` : '';
  return `Remembers ${count}${last}.${role.notesTruncated ? ' Older notes not read.' : ''}`;
}

/**
 * Sprint 186 R3 (tasks.md L23): the step a role's turn shows, from the host's `role/turn-context`: what it read
 * before it started. Older notes left out and an unreadable role file are said, never hidden.
 */
export function roleStepLine(name: string, context: { notesCount?: number; notesTruncated?: boolean; startsWithSkills?: string[]; unreadable?: string }): string {
  if (context.unreadable) return `${name}'s role file can't be read, so this turn ran without it.`;
  const count = context.notesCount ?? 0;
  const read = count === 0
    ? `${name} read the role. No notes yet.`
    : `${name} read the role and ${count} note${count === 1 ? '' : 's'}${context.notesTruncated ? ' (older notes left out)' : ''}.`;
  // Review of #1263 (tasks.md L23 "and the skill used"): the skills the role starts with, as its file names them.
  const skills = context.startsWithSkills?.filter(Boolean) ?? [];
  return skills.length ? `${read} Starts with ${skills.join(', ')}.` : read;
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
  return month ? `${d} ${month}${y !== new Date().getFullYear() ? ` ${y}` : ''}` : iso;
}

/** What a starter row in the + menu says under its name. */
export const STARTER_LINES = {
  writer: 'Drafts in your voice',
  researcher: 'Finds and cites sources',
  checker: 'Checks a draft before you sign',
} as const;

/**
 * Sprint 186 R8: one line on what a role does, for the @ list (the Experience lead, PR 1260): a starter's own line,
 * else the first sentence of its instructions, else a plain fallback.
 */
export function roleLine(role: Pick<TeamRoleV1, 'id' | 'body'>): string {
  const starter = (STARTER_LINES as Record<string, string>)[role.id];
  if (starter) return starter;
  const first = role.body.split('\n').map((l) => l.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean);
  if (!first) return 'A role on your team';
  const sentence = first.split(/(?<=[.!?])\s/)[0].replace(/[.!?]$/, '');
  return sentence.length > 48 ? `${sentence.slice(0, 47).trimEnd()}…` : sentence;
}

/** Sprint 193 Track B: the card's "Messages from other roles" control. */
export const TAKES_MESSAGES_LABEL = 'Messages from other roles';

export const TAKES_MESSAGES_CHOICES: ReadonlyArray<{ value: TakesMessages; label: string }> = [
  { value: 'wake', label: 'Answer on its own' },
  { value: 'wait', label: 'Wait for me' },
  { value: 'off', label: 'Off' },
];

/** The help line under the control, with the role's name in it. */
export function takesMessagesLine(name: string, value: TakesMessages): string {
  const who = name.trim();
  switch (value) {
    case 'wait': return `Messages wait until you open ${who || 'this role'}'s chat.`;
    case 'off': return `Other roles can't write to ${who || 'this role'}.`;
    default: return `${who || 'This role'} answers when another role writes to it.`;
  }
}

/** Why "Answer on its own" is off on an AI with no unattended run (Gemini today). */
export function takesMessagesWakeTip(aiLabel: string): string {
  return `${aiLabel} can't work on its own yet, so messages wait for you.`;
}

/**
 * What the control shows. On an AI with no unattended run a saved `wake` waits for the person (the core does the
 * same), so the control shows "Wait for me" without rewriting the file; choosing an AI that can run brings it back.
 */
export function takesMessagesShown(value: unknown, canRunUnattended: boolean): TakesMessages {
  const saved = takesMessagesOf(value);
  return saved === 'wake' && !canRunUnattended ? 'wait' : saved;
}
