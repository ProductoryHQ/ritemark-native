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
  | { kind: 'drafted'; what: string; runtimeId?: AgentId }
  | { kind: 'dropped'; what: string; why: string; runtimeId?: AgentId }
  | { kind: 'asked'; what: string; question: string; runtimeId?: AgentId };
// `runtimeId`: the AI the step ran on, kept with the item so a later pass can post it for a role with no Runs on
// (review of #1342, round 2).

export interface WritesFirstDeps {
  /** The local day (`yyyy-mm-dd`) the role last wrote first, if ever. */
  lastPosted(roleId: string): string | undefined;
  setLastPosted(roleId: string, day: string): Promise<void>;
  /** The role's switch: false means only when asked. */
  writesFirstOn(roleId: string): boolean;
  /** Post in the role's chat; false when its chat is busy (try again on a later pass). */
  post(input: { roleId: string; runtimeId: AgentId; header: string; text: string; title: string; waitsForYes: boolean }): Promise<boolean>;
  now?(): Date;
}

export type WritesFirstOutcome = 'posted' | 'already-today' | 'off' | 'nothing' | 'busy';

/**
 * The person's local calendar day: "once a day" is the day as they live it (the Mac's time zone), not UTC, so a
 * role that wrote at 23:50 may write again at 00:10. The review of #1342 asked for this to be said.
 */
function localDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const trimEnd = (text: string) => text.trim().replace(/[.!?]+$/, '');

/**
 * The step's sentence and the drop reason came from a role's file and an AI; the message is drawn as Markdown, so
 * they are escaped and can't make a link or a picture (review of #1342: the webview allows https images).
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, (c) => `\\${c}`).replace(/\s+/g, ' ');
}

const quoted = (text: string) => escapeMarkdown(trimEnd(text));

/** One line for one thing (the Experience lead's register: what happened, where it is, plain). */
export function writesFirstLine(item: WritesFirstItem): string {
  // The Experience lead's words (16 December 2026): what was not sent first, then where it is; a step not done
  // gives the person the action.
  if (item.kind === 'drafted') return `I drafted the follow-up to "${quoted(item.what)}". Nothing was sent; it's in Waiting for you.`;
  // A question keeps its "?"; one written as a request ends with "." (review of #1362, nit 3).
  if (item.kind === 'asked') return `I need your answer before I go on with "${quoted(item.what)}": ${quoted(item.question)}${/\?\s*$/.test(item.question) ? '?' : '.'} Answer it in Waiting for you.`;
  return `I didn't do "${quoted(item.what)}": ${quoted(item.why)}. Tell me if I should.`;
}

/** The whole message: one line, or a short list when several things fold into it. */
export function writesFirstMessage(items: readonly WritesFirstItem[]): string {
  if (items.length === 1) return writesFirstLine(items[0]);
  return [`${items.length} things since you were last here:`, ...items.map((item) => `- ${writesFirstLine(item)}`)].join('\n');
}

/**
 * The AI a role writes first on: the one its step just ran on, else its Runs on, else the one kept with a waiting
 * item. A role with no Runs on still posts what waited (review of #1342, round 2).
 */
export function writesFirstRuntime(
  fromStep: AgentId | null | undefined,
  runsOn: AgentId | undefined,
  items: readonly WritesFirstItem[],
): AgentId | undefined {
  return fromStep ?? runsOn ?? items.find((item) => item.runtimeId)?.runtimeId;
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
    // The name is capped where role.md is read (ROLE_NAME_LIMIT); it is shown, never sent to a model as words.
    header: `${role.name} wrote to you`,
    // A draft waits for the person's yes (its face's mark is red); a step not done alone never does.
    waitsForYes: items.some((item) => item.kind === 'drafted' || item.kind === 'asked'),
    text: writesFirstMessage(items),
    title: role.name,
  });
  if (!posted) return 'busy';
  await deps.setLastPosted(role.id, today);
  return 'posted';
}

// ── What waits between passes, and what the face shows when the role doesn't write (review of #1342) ──

/** A Memento-like store (the folder's workspace state). */
export interface WritesFirstMemory {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

const PENDING_KEY = 'ritemark.writesFirst.pending';
const QUIET_KEY = 'ritemark.writesFirst.quiet';
/** At most this many things wait per role; the oldest go first. */
const PENDING_LIMIT = 20;

let memory: WritesFirstMemory | null = null;
const quietListeners = new Set<() => void>();

/** The daemon hands over the folder's workspace state (null when it goes away). */
export function setWritesFirstMemory(next: WritesFirstMemory | null): void {
  memory = next;
}

/** Things a role couldn't post yet (already wrote today, or its chat was busy), kept for the next pass. */
export function pendingItems(roleId: string): WritesFirstItem[] {
  return memory?.get<Record<string, WritesFirstItem[]>>(PENDING_KEY)?.[roleId] ?? [];
}

export async function setPendingItems(roleId: string, items: readonly WritesFirstItem[]): Promise<void> {
  if (!memory) return;
  const all = { ...(memory.get<Record<string, WritesFirstItem[]>>(PENDING_KEY) ?? {}) };
  if (items.length) all[roleId] = items.slice(-PENDING_LIMIT);
  else delete all[roleId];
  await memory.update(PENDING_KEY, all);
}

export function rolesWithPending(): string[] {
  return Object.keys(memory?.get<Record<string, WritesFirstItem[]>>(PENDING_KEY) ?? {});
}

/**
 * Spec R8.3: with the switch off the role writes nothing, and its face alone shows what waits for the person's yes.
 * The count of such drafts per role, until the person opens that role's chat.
 */
export function quietDrafts(roleId: string): number {
  return memory?.get<Record<string, number>>(QUIET_KEY)?.[roleId] ?? 0;
}

export async function addQuietDrafts(roleId: string, count: number): Promise<void> {
  if (!memory || count <= 0) return;
  const all = { ...(memory.get<Record<string, number>>(QUIET_KEY) ?? {}) };
  all[roleId] = (all[roleId] ?? 0) + count;
  await memory.update(QUIET_KEY, all);
  for (const listener of quietListeners) listener();
}

export async function clearQuietDrafts(roleId: string): Promise<boolean> {
  if (!memory || !quietDrafts(roleId)) return false;
  const all = { ...(memory.get<Record<string, number>>(QUIET_KEY) ?? {}) };
  delete all[roleId];
  await memory.update(QUIET_KEY, all);
  for (const listener of quietListeners) listener();
  return true;
}

/**
 * The role whose chat is in front on a shown sidebar has nothing quiet left to show: clear its mark. Called when
 * the front changes and when quiet drafts arrive (review of #1342, round 2: by role id, so a role whose chat isn't
 * saved yet clears too).
 */
export async function clearQuietForFront(roleId: string | undefined, visible: boolean): Promise<boolean> {
  if (!roleId || !visible) return false;
  return clearQuietDrafts(roleId);
}

export function onQuietDraftsChanged(listener: () => void): { dispose(): void } {
  quietListeners.add(listener);
  return { dispose: () => quietListeners.delete(listener) };
}

/**
 * One pass for one role: what waited plus what is new. Posted: nothing waits any more. Off: nothing is posted, and
 * the drafts among them show on the face. Already today, or a busy chat: everything waits for a later pass.
 */
export async function settleWritesFirst(
  role: { id: string; name: string; runtimeId: AgentId },
  fresh: readonly WritesFirstItem[],
  deps: WritesFirstDeps,
): Promise<WritesFirstOutcome> {
  const items = [...pendingItems(role.id), ...fresh];
  const outcome = await offerWritesFirst(role, items, deps);
  if (outcome === 'posted' || outcome === 'nothing') await setPendingItems(role.id, []);
  else if (outcome === 'off') {
    await setPendingItems(role.id, []);
    await addQuietDrafts(role.id, items.filter((item) => item.kind === 'drafted' || item.kind === 'asked').length);
  } else await setPendingItems(role.id, items);
  return outcome;
}

// ── The host's chat, handed over once the AI sidebar exists ──

type RoleMessagePoster = (input: { roleId: string; runtimeId: AgentId; header: string; text: string; title: string; waitsForYes: boolean; userMessage?: true; fromPhone?: true }) => Promise<boolean>;

let poster: RoleMessagePoster | null = null;

/** The AI sidebar hands over how a role posts in its chat (UnifiedViewProvider); null when it goes away. */
export function setRoleMessagePoster(next: RoleMessagePoster | null): void {
  poster = next;
}

export function roleMessagePoster(): RoleMessagePoster | null {
  return poster;
}
