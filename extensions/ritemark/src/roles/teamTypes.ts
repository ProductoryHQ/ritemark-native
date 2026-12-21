/**
 * Sprint 186 (R6, R7): the team as the rail sees it. Types and pure helpers only, so the
 * webview imports them without pulling in `fs`.
 */
import type { AgentId } from '../agent/types';
import type { ThinkingEffort } from '../runtime/thinkingEffort';

/**
 * Sprint 193 (Track B): whether other roles' messages wake this role. `wake`: its AI answers on its own (when it has an
 * unattended run and the folder allows it); `wait`: messages wait until the person opens its chat; `off`: other roles
 * can't write to it. Missing means `wake`.
 */
export type TakesMessages = 'wake' | 'wait' | 'off';

export const TAKES_MESSAGES: readonly TakesMessages[] = ['wake', 'wait', 'off'];

/** A missing or unknown value is `wake`. */
export function takesMessagesOf(value: unknown): TakesMessages {
  return value === 'wait' || value === 'off' ? value : 'wake';
}

export interface RoleRunsOn {
  runtime: AgentId;
  model?: string;
  effort?: ThinkingEffort;
}

export interface TeamRoleV1 {
  id: string;
  name: string;
  cloudOnly?: true;
  serves?: string;
  face: string;
  runsOn?: RoleRunsOn;
  startsWithSkills: string[];
  never: string;
  /** The role's instructions, for the edit sheet. */
  body: string;
  notesCount: number;
  /** The date at the start of the newest note, when it starts with one (YYYY-MM-DD). */
  lastNoteDate?: string;
  notesTruncated: boolean;
  /** Sprint 194 R8: false when the role writes only when asked; absent (older hosts) means true. */
  writesFirst?: boolean;
  /** Sprint 193 Track B: whether other roles' messages wake it; absent (older hosts) means `wake`. */
  takesMessages?: TakesMessages;
  /** Sprint 194 R8.3: drafts waiting for the person's yes while the switch is off; the face alone shows them. */
  quietDrafts?: number;
}

export interface UnreadableRoleV1 {
  id: string;
  unreadable: string;
}

export interface RoleSkill {
  name: string;
  description: string;
}

export interface RolesListMessageV1 {
  type: 'roles/list';
  roles: TeamRoleV1[];
  unreadable: UnreadableRoleV1[];
  skills: RoleSkill[];
}

/** The fields the sheet sends. The host bounds the editable prose. */
export interface RoleFieldsV1 {
  name: string;
  /** Legacy value carried through the sheet without editing. */
  serves?: string;
  face: string;
  runsOn?: RoleRunsOn;
  startsWithSkills: string[];
  never: string;
  body: string;
  /** Sprint 194 R8: the Writes first switch. Absent leaves the saved value as it is. */
  writesFirst?: boolean;
  /** Sprint 193 Track B: Messages from other roles. Absent leaves the saved value as it is. */
  takesMessages?: TakesMessages;
}

/** Sprint 186 (R3): told to the rail when a role's turn starts (the "read its notes" step). */
export interface RoleTurnContextMessageV1 {
  type: 'role/turn-context';
  conversationId: string;
  /** The turn this context belongs to: the step is drawn at its top (review of #1263). */
  conversationTurnId?: string;
  roleId: string;
  notesCount?: number;
  notesTruncated?: boolean;
  startsWithSkills?: string[];
  unreadable?: string;
}

export type StarterIdV1 = 'writer' | 'researcher' | 'checker';
