/**
 * Sprint 193 (Track C): Project home's "Between roles" section, read from the inbox files through
 * `roleThreads.ts`. No `vscode` import, so every rule is tested from a temp folder.
 *
 * A thread that has reached the hop limit is shown as stopped even before the person stopped it:
 * no role can write in it again until the person restarts it. Restarting such a thread stops it
 * first, so `restartThread` gives it THREAD_HOP_LIMIT more, as for a thread the person stopped.
 */
import * as path from 'path';
import type { HomeRoleThread } from '../projects/protocol';
import { readRole } from './roleFiles';
import { localDay } from './roleInbox';
import { THREAD_HOP_LIMIT, listThreads, readThread, restartThread, stopThread, type RoleThread } from './roleThreads';

/** When a message file was written, from its name (`<ISO time with dashes>-<seq>-<from>.md`); null if unknown. */
export function messageTime(file: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2}(?:\.\d+)?)Z-/.exec(path.basename(file));
  if (!m) return null;
  const at = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** The thread can't take another message: the person stopped it, or it reached the hop limit. */
export function threadHalted(thread: RoleThread): boolean {
  return thread.stopped || thread.hopsSinceRestart >= THREAD_HOP_LIMIT;
}

export interface BetweenRolesOptions {
  /** The board's card title for a card id; undefined when unknown (no board, a card gone). */
  cardTitle?: (cardId: string) => string | undefined;
  now?: Date;
}

/** Every thread between roles in the folder, newest first, as Project home draws it. */
export function betweenRolesView(projectRoot: string, options: BetweenRolesOptions = {}): HomeRoleThread[] {
  const today = localDay(options.now ?? new Date());
  const roles = new Map<string, { name: string; face?: string }>();
  const role = (id: string) => {
    let hit = roles.get(id);
    if (!hit) {
      const entry = readRole(projectRoot, id);
      // A role that is gone keeps its id as its name, so the thread still reads.
      hit = entry.ok ? { name: entry.role.name || id, ...(entry.role.face ? { face: entry.role.face } : {}) } : { name: id };
      roles.set(id, hit);
    }
    return hit;
  };
  return listThreads(projectRoot).map((thread) => {
    const from = role(thread.from);
    const to = role(thread.to);
    const waiting = thread.messages.filter((m) => m.waitsUntil && m.waitsUntil > today);
    const waitsUntil = waiting.map((m) => m.waitsUntil!).sort()[0] ?? null;
    const cardTitle = thread.card ? options.cardTitle?.(thread.card)?.trim() || null : null;
    return {
      id: thread.thread,
      from: thread.from,
      to: thread.to,
      fromName: from.name,
      toName: to.name,
      fromFace: from.face ?? null,
      toFace: to.face ?? null,
      card: thread.card ?? null,
      cardTitle,
      count: thread.messages.length,
      hopsSinceRestart: thread.hopsSinceRestart,
      stopped: threadHalted(thread),
      atLimit: thread.hopsSinceRestart >= THREAD_HOP_LIMIT,
      waitsUntil,
      waitingCount: waiting.length,
      messages: thread.messages.map((m) => ({
        from: m.from,
        fromName: role(m.from).name,
        face: role(m.from).face ?? null,
        text: m.text,
        time: messageTime(m.path),
      })),
    };
  });
}

/** The person's Stop on a row. True when the thread is stopped afterwards. */
export function stopBetweenRoles(projectRoot: string, thread: string): boolean {
  return stopThread(projectRoot, thread);
}

/**
 * The person's Restart in an unfolded stopped thread: THREAD_HOP_LIMIT more messages. A thread that
 * reached the limit without the person's Stop is stopped first, so the restart mark is written the same way.
 */
export function restartBetweenRoles(projectRoot: string, thread: string): boolean {
  const current = readThread(projectRoot, thread);
  if (!current || !threadHalted(current)) return false;
  if (!current.stopped && !stopThread(projectRoot, thread)) return false;
  return restartThread(projectRoot, thread);
}
