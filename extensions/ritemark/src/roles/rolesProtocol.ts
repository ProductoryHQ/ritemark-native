/**
 * Sprint 186 R6, R7: what the rail is told about the team, and what it asks.
 * Pure: the provider reads the files with `roleFiles` and posts this.
 */
import { quietDrafts } from './writesFirst';
import { listRoles, readNotes, type RoleEntry } from './roleFiles';
import { listFolderSkills } from '../agent/discovery';
import type { AgentId } from '../agent/types';
import { isThinkingEffort } from '../runtime/thinkingEffort';
import { TAKES_MESSAGES, takesMessagesOf, type RoleFieldsV1, type RoleRunsOn, type RolesListMessageV1, type TakesMessages, type TeamRoleV1, type UnreadableRoleV1 } from './teamTypes';

export type { RoleFieldsV1, RolesListMessageV1, TeamRoleV1, UnreadableRoleV1 };

/**
 * #1354: the project folders whose changes send `roles/list` again, relative to the project root. The list carries the
 * roles and the folder's skills (`listFolderSkills` reads `.claude/skills` and `.agents/skills`), so an open role
 * sheet's skill picker follows a skill added or removed while it is open.
 */
export const ROLES_LIST_WATCH_GLOBS: readonly string[] = ['.agents/roles/**', '.agents/skills/**', '.claude/skills/**'];

export function rolesListMessage(projectRoot: string | undefined, entries?: RoleEntry[]): RolesListMessageV1 {
  if (!projectRoot) return { type: 'roles/list', roles: [], unreadable: [], skills: [] };
  const list = entries ?? listRoles(projectRoot);
  const roles: TeamRoleV1[] = [];
  const unreadable: UnreadableRoleV1[] = [];
  for (const entry of list) {
    if ('cloudOnly' in entry) {
      roles.push({
        id: entry.id, name: entry.id, cloudOnly: true, face: '', startsWithSkills: [],
        never: '', body: '', notesCount: 0, notesTruncated: false, writesFirst: true, takesMessages: 'wake',
      });
      continue;
    }
    if (!entry.ok) {
      unreadable.push({ id: entry.id, unreadable: entry.reason });
      continue;
    }
    const { role } = entry;
    const notes = readNotes(projectRoot, role.id, true);
    const date = notes.last?.match(/^(\d{4}-\d{2}-\d{2})\b/)?.[1];
    roles.push({
      id: role.id,
      name: role.name,
      serves: role.serves,
      face: role.face,
      ...(role.runsOn ? { runsOn: role.runsOn } : {}),
      startsWithSkills: role.startsWithSkills,
      never: role.never,
      body: role.body,
      notesCount: notes.count,
      ...(date ? { lastNoteDate: date } : {}),
      notesTruncated: notes.truncated,
      writesFirst: role.writesFirst !== false,
      takesMessages: takesMessagesOf(role.takesMessages),
      ...(quietDrafts(role.id) ? { quietDrafts: quietDrafts(role.id) } : {}),
    });
  }
  return { type: 'roles/list', roles, unreadable, skills: listFolderSkills(projectRoot) };
}

const MAX_FIELD = 2_000;
const MAX_BODY = 50_000;

export function roleFieldsFrom(value: unknown, isAgentId: (v: unknown) => v is AgentId): RoleFieldsV1 | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const text = (x: unknown, max = MAX_FIELD) => (typeof x === 'string' ? x.trim().slice(0, max) : '');
  const name = text(v.name, 80);
  if (!name) return null;
  const runsOnRaw = v.runsOn as Record<string, unknown> | undefined;
  const model = text(runsOnRaw?.model, 256);
  const effort = runsOnRaw?.effort;
  const runsOn = runsOnRaw && isAgentId(runsOnRaw.runtime)
    ? { runtime: runsOnRaw.runtime, ...(model ? { model } : {}), ...(isThinkingEffort(effort) ? { effort } : {}) }
    : undefined;
  return {
    name,
    ...(typeof v.serves === 'string' ? { serves: v.serves.slice(0, MAX_FIELD) } : {}),
    face: text(v.face, 40),
    ...(runsOn ? { runsOn } : {}),
    startsWithSkills: Array.isArray(v.startsWithSkills)
      // Generous bounds: a saved role must never lose a skill name it already had (RC3, #1319).
      ? v.startsWithSkills.map((s) => text(s, 1_000)).filter(Boolean).slice(0, 200)
      : [],
    never: text(v.never),
    body: typeof v.body === 'string' ? v.body.slice(0, MAX_BODY) : '',
    // Never an explicit undefined: the host spreads these over the saved role, and that would wipe it.
    ...(typeof v.writesFirst === 'boolean' ? { writesFirst: v.writesFirst } : {}),
    // Same: only a known value is sent on; anything else leaves the saved one.
    ...(TAKES_MESSAGES.includes(v.takesMessages as TakesMessages) ? { takesMessages: v.takesMessages as TakesMessages } : {}),
  };
}

/** Sprint 186 R8: what a document's comment @ needs of a role: its name, face and the AI it runs on. */
export interface CommentRoleV1 {
  id: string;
  name: string;
  face: string;
  /**
   * Its own AI; absent when it names none (review of #1261: such a role runs on its chat's AI, which the host
   * decides at send, so the list doesn't guess one).
   */
  runtimeId?: AgentId;
  runsOn?: RoleRunsOn;
}

const commentRolesCache = new Map<string, CommentRoleV1[]>();

/**
 * The team for a document's comment @, read once and kept (review of #1261: a document's every edit builds its
 * payload). `invalidateCommentRoles` drops it when a role changes.
 */
export function commentRoles(projectRoot: string | undefined): CommentRoleV1[] {
  if (!projectRoot) return [];
  const key = projectRoot;
  const cached = commentRolesCache.get(key);
  if (cached) return cached;
  const roles = listRoleChoices(projectRoot);
  commentRolesCache.set(key, roles);
  return roles;
}

export function roleChoice(entry: RoleEntry): CommentRoleV1 | undefined {
  if (entry.ok) {
    const { id, name, face, runsOn } = entry.role;
    return { id, name, face, ...(runsOn ? { runtimeId: runsOn.runtime, runsOn } : {}) };
  }
  return 'cloudOnly' in entry ? { id: entry.id, name: entry.id, face: '' } : undefined;
}

export function listRoleChoices(projectRoot: string): CommentRoleV1[] {
  return listRoles(projectRoot).flatMap(entry => roleChoice(entry) ?? []);
}

export function invalidateCommentRoles(): void {
  commentRolesCache.clear();
}
