/**
 * Sprint 134 (R3, R6, W3): what waits for the person, in each project.
 *
 * A project's total is its board's calls plus its chats that need the person.
 * Every count comes from the same rules the board and the chat store already
 * use, read without opening the project:
 *   - a card's call: `BoardStore.list()` on the folder (read only) and this
 *     computer's hand-off records, through `callsOf`, the Tasks place's own
 *     rules. A hand-off still in flight in a project no live window holds is
 *     read as interrupted, as that project's next start would record it;
 *   - a chat's question or approval: `needs-user` in `index.json`, held by a
 *     live window (a crash leaves none behind);
 *   - a chat's unread reply (Jarmo, 19 October): its newest reply finished
 *     after the person last had it in front.
 * A chat a card runs in is counted through the card only.
 *
 * No `vscode` import.
 * Research: docs/development/releases/v2.0.0/sprint-134-project-at-the-centre/
 *   research/waiting-audit.md
 */

import * as fs from 'fs';
import * as path from 'path';
import { normalizeProjectUri, resolveProjectScope } from '../conversations/projectScope';
import { decodeConversationRecordV1, hasUnreadReply, isConversationIdLike } from '../conversations/types';
import { conversationStoreDir } from '../conversations/ConversationStore';
import { commentTaskStoreDir } from '../commentTasks/CommentTaskStore';
import { decodeCommentTaskRecordV1, isCommentTaskId, type CommentTaskIndexEntryV1 } from '../commentTasks/types';
import { liveTurnOwnerIds, turnOwnersDir } from '../conversations/turnOwners';
import { callsOf } from '../taskBoard/BoardController';
import { BoardStore } from '../taskBoard/BoardStore';
import type { Card } from '../taskBoard/cardFile';
import { cardTaskStoreDir, decodeCardHandoffRecord, handoffViewOf, type CardHandoffRecordV1 } from '../taskBoard/CardTaskStore';
import { ACTIVE_HANDOFF_STATES, type BoardCall, type CallKind, type CardHandoffView } from '../taskBoard/protocol';
import { liveProjectWindows, projectWindowsDir } from './projectWindows';
import { readRole } from '../roles/roleFiles';

export type ChatWaitKind = 'approval' | 'question' | 'plan-review' | 'reply';

export type WaitingItem =
  | { source: 'card'; kind: CallKind; cardId: string; title: string; since: string }
  | { source: 'chat'; kind: ChatWaitKind; conversationId: string; title: string; since: string; runtimeId: string | null; colorSlot: number | null; quoted?: boolean; role?: string; roleWaitsForYes?: boolean; commentReply?: true; face?: string };

export interface ProjectWaiting {
  /** The board's calls; undefined when the board can't be read, 0 with no board. */
  tasks: number | undefined;
  /** Chats that need the person; undefined when the chat store can't be read. */
  chats: number | undefined;
  /** What the projects list, the switcher and Home show; undefined rather than wrong. */
  total: number | undefined;
  /** Cards first, most urgent first; then chats, longest waiting first. */
  items: WaitingItem[];
}

/** The part of an `index.json` entry this module reads; older entries lack the last two. */
export interface ChatIndexEntry {
  conversationId: string;
  scopeId: string;
  title: string;
  lastActivityAt: string;
  lifecycle: { state: string; attentionKind?: string };
  readAt?: string;
  lastReplyAt?: string;
  /** The runtimes the chat used, oldest first: the last one is its AI now. */
  runtimeSummary?: string[];
  /** The chat's colour on the rail (its duotone bubble), 0–7. */
  identityColorSlot?: number;
  /** The title is still the chat's first message. */
  titleIsFirstMessage?: boolean;
  /** Sprint 186: the role whose chat it is. */
  roleId?: string;
  /** Sprint 194: the newest reply is a message the role wrote unasked. */
  lastReplyUnasked?: boolean;
  /** Sprint 194: and that message waits for the person's yes. */
  roleWaitsForYes?: boolean;
}

const ATTENTION_KINDS: ReadonlySet<string> = new Set(['approval', 'question', 'plan-review']);

export { hasUnreadReply };

function lastRuntime(entry: ChatIndexEntry): string | null {
  const runtimes = Array.isArray(entry.runtimeSummary) ? entry.runtimeSummary.filter((id) => typeof id === 'string') : [];
  return runtimes[runtimes.length - 1] ?? null;
}

/** A chat titled by its first message is quoted on Home: Claude replied to “…” (the Experience lead, 19 October). */
function quotedOf(entry: ChatIndexEntry): { quoted?: boolean } {
  return entry.titleIsFirstMessage === true ? { quoted: true } : {};
}

function colorSlotOf(entry: ChatIndexEntry): number | null {
  return typeof entry.identityColorSlot === 'number' && Number.isInteger(entry.identityColorSlot) && entry.identityColorSlot >= 0 ? entry.identityColorSlot : null;
}

/** A project's chats that need the person: questions and approvals, then unread replies. */
export function chatsWaiting(
  entries: readonly ChatIndexEntry[],
  scopeId: string,
  heldByLiveWindow: ReadonlySet<string>,
  cardConversationIds: ReadonlySet<string>,
  /** Sprint 194: a role's name, for "<Role> wrote to you" (the Experience lead, 16 December 2026). */
  roleName: (roleId: string) => string | undefined = () => undefined,
): Extract<WaitingItem, { source: 'chat' }>[] {
  const items: Extract<WaitingItem, { source: 'chat' }>[] = [];
  for (const entry of entries) {
    if (entry.scopeId !== scopeId || cardConversationIds.has(entry.conversationId)) continue;
    const { lifecycle } = entry;
    if (lifecycle.state === 'needs-user' && lifecycle.attentionKind && ATTENTION_KINDS.has(lifecycle.attentionKind)) {
      if (heldByLiveWindow.has(entry.conversationId)) {
        items.push({ source: 'chat', kind: lifecycle.attentionKind as ChatWaitKind, conversationId: entry.conversationId, title: entry.title, since: entry.lastActivityAt, runtimeId: lastRuntime(entry), colorSlot: colorSlotOf(entry), ...quotedOf(entry) });
        continue;
      }
    }
    if (hasUnreadReply(entry)) {
      const role = entry.lastReplyUnasked === true && entry.roleId ? roleName(entry.roleId) : undefined;
      items.push({ source: 'chat', kind: 'reply', conversationId: entry.conversationId, title: entry.title, since: entry.lastReplyAt!, runtimeId: lastRuntime(entry), colorSlot: colorSlotOf(entry), ...quotedOf(entry), ...(role ? { role, ...(entry.roleWaitsForYes === true ? { roleWaitsForYes: true } : {}) } : {}) });
    }
  }
  // Questions and approvals first, longest waiting first, since they hold work up; then unread replies, newest first
  // (the Experience lead, 19 October).
  const asks = items.filter((item) => item.kind !== 'reply').sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0));
  // Sprint 194 (the Experience lead, 18 December 2026): replies that came the same minute put a role's message waiting
  // for a yes first, as Home shows the same "just now" for all of them.
  const minute = (since: string) => since.slice(0, 16);
  const replies = items.filter((item) => item.kind === 'reply').sort((a, b) =>
    (minute(a.since) > minute(b.since) ? -1 : minute(a.since) < minute(b.since) ? 1 : 0)
    || Number(b.roleWaitsForYes === true) - Number(a.roleWaitsForYes === true)
    || (a.since > b.since ? -1 : a.since < b.since ? 1 : 0));
  return [...asks, ...replies];
}

/**
 * The hand-off views of a project's records. In a project no live window
 * holds, work still marked in flight ended with that window: it reads as
 * interrupted, as `CardHandoffLedger.recover` records it on the next start.
 */
export function handoffViewsFor(records: readonly CardHandoffRecordV1[], heldByLiveWindow: boolean): Map<string, CardHandoffView> {
  const views = new Map<string, CardHandoffView>();
  for (const record of records) {
    const view = handoffViewOf(record);
    if (heldByLiveWindow || !ACTIVE_HANDOFF_STATES.has(record.state)) {
      views.set(record.cardId, view);
      continue;
    }
    const { needs: _needs, ...ended } = view;
    views.set(record.cardId, { ...ended, state: 'interrupted' });
  }
  return views;
}

export function cardItems(calls: readonly BoardCall[], titleOf: (cardId: string) => string): Extract<WaitingItem, { source: 'card' }>[] {
  return calls.map((call): Extract<WaitingItem, { source: 'card' }> => ({ source: 'card', kind: call.kind, cardId: call.cardId, title: titleOf(call.cardId), since: call.since }));
}

export function summarize(tasks: Extract<WaitingItem, { source: 'card' }>[] | undefined, chats: Extract<WaitingItem, { source: 'chat' }>[] | undefined): ProjectWaiting {
  return {
    tasks: tasks?.length,
    chats: chats?.length,
    total: tasks && chats ? tasks.length + chats.length : undefined,
    items: [...(tasks ?? []), ...(chats ?? [])],
  };
}

export interface WaitingReaderOptions {
  globalStoragePath: string;
  /** Off with the `task-board` flag: no task counts, chats still count (R13). */
  boardEnabled: () => boolean;
  isAlive?: (pid: number) => boolean;
  now?: () => number;
  /** Other projects are read when shown, then kept this long (ms). */
  cacheMs?: number;
}

/** The board of the open project, from its live controller, so Home and the tab never lag it. */
export interface LiveBoard {
  calls: readonly BoardCall[];
  titleOf(cardId: string): string;
  /** The conversations its cards run in (from the ledger). */
  conversationIds: ReadonlySet<string>;
}

/**
 * Reads what waits in any project from what this computer already has.
 * Reads only: nothing here writes, renames or removes a file.
 */
export class WaitingReader {
  private readonly cache = new Map<string, { at: number; value: ProjectWaiting }>();
  private readonly now: () => number;

  constructor(private readonly options: WaitingReaderOptions) {
    this.now = options.now ?? Date.now;
  }

  /** `index.json` as it is; undefined when it can't be read, empty when there is none. */
  async readChatIndex(): Promise<ChatIndexEntry[] | undefined> {
    const file = path.join(this.options.globalStoragePath, 'conversations', 'v1', 'index.json');
    let text: string;
    try {
      text = await fs.promises.readFile(file, 'utf8');
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : undefined;
    }
    try {
      const value = JSON.parse(text) as { entries?: unknown };
      if (!Array.isArray(value.entries)) return undefined;
      return value.entries.filter((entry): entry is ChatIndexEntry => {
        const e = entry as Partial<ChatIndexEntry> | null;
        return Boolean(e && typeof e.conversationId === 'string' && typeof e.scopeId === 'string' && typeof e.title === 'string'
          && typeof e.lastActivityAt === 'string' && e.lifecycle && typeof e.lifecycle.state === 'string');
      });
    } catch {
      return undefined;
    }
  }

  /** A project's hand-off records, decoded; a record that doesn't decode is skipped, never moved. */
  async readHandoffs(folderPath: string): Promise<CardHandoffRecordV1[]> {
    const dir = cardTaskStoreDir(this.options.globalStoragePath, folderPath);
    let names: string[];
    try {
      names = await fs.promises.readdir(dir);
    } catch {
      return [];
    }
    const records: CardHandoffRecordV1[] = [];
    for (const name of names) {
      if (!name.endsWith('.json') || name.includes('.tmp-')) continue;
      try {
        const record = decodeCardHandoffRecord(JSON.parse(await fs.promises.readFile(path.join(dir, name), 'utf8')));
        if (record) records.push(record);
      } catch {
        // Unreadable: the project's own board moves it aside when it opens.
      }
    }
    return records;
  }

  /** A project's cards, as its board reads them; undefined when its task folder can't be read. */
  async readCards(folderPath: string): Promise<Card[] | undefined> {
    try {
      const entries = await new BoardStore(folderPath).list();
      return entries.flatMap((entry) => (entry.kind === 'card' ? [entry.card] : []));
    } catch {
      return undefined;
    }
  }

  /** Match unread replies to their durable comment hand-off, by turn (a chat can also have ordinary replies). */
  private async commentReplies(
    chats: Extract<WaitingItem, { source: 'chat' }>[], scopeId: string, roleName: (id: string) => string | undefined,
    roleFace: (id: string) => string | undefined = () => undefined,
  ): Promise<Extract<WaitingItem, { source: 'chat' }>[]> {
    const replies = new Set(chats.filter((item) => item.kind === 'reply').map((item) => item.conversationId));
    if (!replies.size) return chats;
    const tasksDir = commentTaskStoreDir(this.options.globalStoragePath);
    const conversationsDir = conversationStoreDir(this.options.globalStoragePath);
    const tasks = new Map<string, CommentTaskIndexEntryV1[]>();
    try {
      const index = JSON.parse(await fs.promises.readFile(path.join(tasksDir, 'index.json'), 'utf8'));
      if (!Array.isArray(index?.entries)) return chats;
      for (const entry of index.entries as CommentTaskIndexEntryV1[]) {
        if (!entry || entry.scopeId !== scopeId || !replies.has(entry.conversationId)
          || typeof entry.taskId !== 'string' || !isCommentTaskId(entry.taskId)) continue;
        const entries = tasks.get(entry.conversationId) ?? [];
        entries.push(entry);
        tasks.set(entry.conversationId, entries);
      }
    } catch {
      return chats;
    }
    // The existing reply order is newest first. Keep the newest reply for each document URI, including its open-chat target.
    const documents = new Set<string>();
    const items: typeof chats = [];
    for (const item of chats) {
      const candidates = item.kind === 'reply' ? tasks.get(item.conversationId) : undefined;
      const comment = candidates && await this.readCommentReply(item, candidates, scopeId, conversationsDir, tasksDir);
      if (!comment) {
        items.push(item);
        continue;
      }
      if (documents.has(comment.document)) continue;
      documents.add(comment.document);
      const role = comment.roleId ? roleName(comment.roleId) : undefined;
      // Sprint 198 (the Experience lead): the row names the role, so it shows the role's face, the same in every chat.
      const face = role && comment.roleId ? roleFace(comment.roleId) : undefined;
      items.push({ source: 'chat', kind: 'reply', conversationId: item.conversationId, title: comment.title, since: item.since,
        runtimeId: comment.runtimeId, colorSlot: item.colorSlot, commentReply: true, ...(role ? { role, ...(face ? { face } : {}) } : {}) });
    }
    return items;
  }

  private async readCommentReply(
    item: Extract<WaitingItem, { source: 'chat' }>, candidates: CommentTaskIndexEntryV1[], scopeId: string,
    conversationsDir: string, tasksDir: string,
  ) {
    if (!isConversationIdLike(item.conversationId)) return undefined;
    try {
      const record = decodeConversationRecordV1(JSON.parse(await fs.promises.readFile(path.join(conversationsDir, 'records', `${item.conversationId}.json`), 'utf8')));
      if (record.scopeId !== scopeId || record.conversationId !== item.conversationId) return undefined;
      const reply = [...record.events].reverse().find((event) => event.occurredAt === item.since
        && ((event.kind === 'assistant-message' && (event.terminalStatus === 'completed' || event.terminalStatus === 'failed'))
          || (event.kind === 'boundary' && event.boundaryKind === 'failed')));
      if (!reply) return undefined;
      const candidate = candidates.find((entry) => entry.conversationTurnId === reply.turnId);
      if (!candidate) return undefined;
      const task = decodeCommentTaskRecordV1(JSON.parse(await fs.promises.readFile(path.join(tasksDir, 'records', `${candidate.taskId}.json`), 'utf8')));
      if (task.source.scopeId !== scopeId || task.destination.conversationId !== item.conversationId || task.turn.conversationTurnId !== reply.turnId) return undefined;
      return {
        document: normalizeProjectUri(task.source.documentUri),
        title: decodeURIComponent(path.posix.basename(new URL(task.source.documentUri).pathname)).replace(/\.md$/i, ''),
        roleId: task.assignment.roleId,
        runtimeId: reply.runtimeId,
      };
    } catch {
      // A missing or unreadable hand-off leaves the existing unread chat item intact.
      return undefined;
    }
  }

  /**
   * What waits in one project. `folderUri` is the folder's `uri.toString()`,
   * `folderPath` its `fsPath`. The open project passes its live board.
   */
  async read(folderUri: string, folderPath: string, live?: LiveBoard, index?: ChatIndexEntry[] | undefined): Promise<ProjectWaiting> {
    const isAlive = this.options.isAlive;
    const chatIndex = index !== undefined ? index : await this.readChatIndex();
    const owners = liveTurnOwnerIds(turnOwnersDir(this.options.globalStoragePath), isAlive);
    let tasks: Extract<WaitingItem, { source: 'card' }>[] | undefined = [];
    let cardConversations: ReadonlySet<string> = new Set<string>();
    const boardOn = this.options.boardEnabled();
    if (live) {
      cardConversations = live.conversationIds;
      tasks = boardOn ? cardItems(live.calls, (id) => live.titleOf(id)) : [];
    } else {
      const records = await this.readHandoffs(folderPath);
      cardConversations = new Set(records.flatMap((record) => (record.conversationId ? [record.conversationId] : [])));
      if (boardOn) {
        const cards = await this.readCards(folderPath);
        if (cards) {
          const windows = new Set([...liveProjectWindows(projectWindowsDir(this.options.globalStoragePath), isAlive)].map((uri) => normalizeProjectUri(uri)));
          const handoffs = handoffViewsFor(records, windows.has(normalizeProjectUri(folderUri)));
          const titles = new Map(cards.map((card) => [card.id, card.title]));
          tasks = cardItems(callsOf(cards, handoffs), (id) => titles.get(id) ?? '');
        } else {
          tasks = undefined;
        }
      }
    }
    const scopeId = resolveProjectScope({ folderUris: [folderUri] }).scopeId;
    const roleOf = (roleId: string) => {
      const entry = readRole(folderPath, roleId);
      return entry.ok ? entry.role : undefined;
    };
    const roleName = (roleId: string) => roleOf(roleId)?.name;
    const roleFace = (roleId: string) => roleOf(roleId)?.face || undefined;
    const chats = chatIndex
      ? await this.commentReplies(chatsWaiting(chatIndex, scopeId, owners, cardConversations, roleName), scopeId, roleName, roleFace)
      : undefined;
    return summarize(tasks, chats);
  }

  /** Other projects' counts, read once per show and kept for a short while. */
  async readMany(projects: readonly { folderUri: string; folderPath: string }[]): Promise<Map<string, ProjectWaiting>> {
    const result = new Map<string, ProjectWaiting>();
    const stale = projects.filter((project) => {
      const hit = this.cache.get(project.folderUri);
      if (hit && this.now() - hit.at < (this.options.cacheMs ?? 30_000)) {
        result.set(project.folderUri, hit.value);
        return false;
      }
      return true;
    });
    if (stale.length === 0) return result;
    const index = await this.readChatIndex();
    await Promise.all(stale.map(async (project) => {
      const value = await this.read(project.folderUri, project.folderPath, undefined, index);
      this.cache.set(project.folderUri, { at: this.now(), value });
      result.set(project.folderUri, value);
    }));
    return result;
  }

  /** Forget cached counts, for example when the window gains focus. */
  invalidate(): void {
    this.cache.clear();
  }
}
