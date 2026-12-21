/**
 * Sprint 193 (PR 2): what a role's chat shows of its messages with other roles. Read from the inbox files through
 * `allRoleMessages`; nothing else is stored. Pure apart from those reads, so the tests run on a temp folder.
 */
import * as path from 'path';
import { listRoles } from './roleFiles';
import { localDay } from './roleInbox';
import { allRoleMessages } from './roleThreads';
import type { RoleChatMessageV1, RoleChatPartyV1 } from './teamTypes';

/** When a message was written (ms), from its file name (`<ISO time with - for :>-<seq>-<from>.md`); null when unreadable. */
export function writtenAt(file: string): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2}(?:\.\d+)?)Z-/.exec(path.basename(file));
  if (!m) return null;
  const at = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`);
  return Number.isNaN(at) ? null : at;
}

/**
 * The messages from or to `roleId`, oldest first. A message to the role that waits for a later day (over a sender's
 * cap) is left out until that day: the role hasn't been given it yet. The sender still sees it as sent.
 */
export function roleChatMessages(projectRoot: string, roleId: string, now: Date = new Date()): RoleChatMessageV1[] {
  const parties = new Map<string, RoleChatPartyV1>();
  for (const entry of listRoles(projectRoot)) {
    if (entry.ok === true) parties.set(entry.role.id, { id: entry.role.id, name: entry.role.name, face: entry.role.face });
  }
  const party = (id: string): RoleChatPartyV1 => parties.get(id) ?? { id, name: id, face: '' };
  const today = localDay(now);
  const out: RoleChatMessageV1[] = [];
  for (const msg of allRoleMessages(projectRoot)) {
    if (msg.from === msg.to) continue;
    const direction = msg.to === roleId ? 'in' : msg.from === roleId ? 'out' : null;
    if (!direction) continue;
    if (direction === 'in' && msg.waitsUntil && msg.waitsUntil > today) continue;
    const at = writtenAt(msg.path);
    if (at === null) continue;
    out.push({
      id: path.basename(msg.path).replace(/\.md$/, ''),
      thread: msg.thread,
      at,
      direction,
      from: party(msg.from),
      to: party(msg.to),
      ...(msg.card ? { card: { id: msg.card } } : {}),
      text: msg.text.trim(),
    });
  }
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/** The cards the messages name, for the board to title. */
export function cardIdsOf(messages: readonly RoleChatMessageV1[]): string[] {
  return [...new Set(messages.flatMap((m) => (m.card ? [m.card.id] : [])))];
}

/** The messages with their cards' titles; a card the board can't name keeps its id alone. */
export function withCardTitles(messages: readonly RoleChatMessageV1[], titles: ReadonlyMap<string, string>): RoleChatMessageV1[] {
  return messages.map((m) => {
    const title = m.card ? titles.get(m.card.id) : undefined;
    return m.card && title ? { ...m, card: { id: m.card.id, title } } : m;
  });
}
