/**
 * Task-board protocol — the typed boundary between the board webviews (the
 * Tasks side bar, the Task board tab and a card's page in the editor) and the
 * extension host (Sprint 130, #119).
 *
 * `decodeBoardRequest` is the only place webview JSON becomes a board request.
 * Every field is checked and unknown fields are refused, so a webview bug shows
 * up as a named rejection instead of a half-applied change. The shapes follow
 * `../commentTasks/protocol.ts`.
 *
 * Contract: docs/development/releases/v1.14.0/sprint-130-task-board/
 *   technical-plan.md (W2) and design.md
 */

import type { AgentId } from '../agent/types';
import { RUNTIME_ORDER } from '../runtime/registry';
import type { RoleRunsOn } from '../roles/teamTypes';
import { isRoleId } from '../roles/roleId';
import { capabilitiesFor } from '../runtime/capabilities';
import type { RuntimeAvailabilityRecovery, RuntimeAvailabilityState } from '../runtime/availability';
import { CARD_STAGES, type CardAsk, type CardHistoryEntry, type CardResult, type CardReview, type CardStage } from './cardTypes';

export type { CardStage } from './cardTypes';

/**
 * Every placed runtime: giving a card to an agent is a person's choice, not an unattended run. An AI not yet placed
 * (Gemini until Sprint 180 PR 6) is not offered, and a card naming it is refused like any unknown agent.
 */
export const BOARD_AGENTS: readonly AgentId[] = RUNTIME_ORDER.filter((id) => capabilitiesFor(id).placed);

/** Largest inbound message the host will parse. A description is text; anything
 *  near this is a bug. */
export const MAX_BOARD_MESSAGE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT = 256 * 1024;

// ── Handoffs (machine-local, from the handoff ledger) ───────────────────────

/** Where a card's agent work stands on this computer. `waiting` is a card that
 *  will start by itself (after another card, when Doing has room, or when the
 *  AI sidebar has room); `conversation-gone` is a card whose conversation was
 *  deleted. */
export type HandoffState =
  | 'waiting'
  | 'accepting'
  | 'queued'
  | 'running'
  | 'needs-user'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'conversation-gone';

export const ACTIVE_HANDOFF_STATES: ReadonlySet<HandoffState> = new Set(['accepting', 'queued', 'running', 'needs-user']);
export const TERMINAL_HANDOFF_STATES: ReadonlySet<HandoffState> = new Set([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'conversation-gone',
]);

export type NeedsKind = 'approval' | 'question' | 'plan';

export type WaitReason =
  | { kind: 'conflict'; cardId: string }
  | { kind: 'slot' }
  | { kind: 'capacity' };

export interface CardHandoffView {
  state: HandoffState;
  runtimeId: AgentId;
  /** Sprint 186 R8: the role the card was given to; absent when given to an AI with no role. */
  roleId?: string;
  /** When the handoff entered `state`. */
  since: string;
  needs?: NeedsKind;
  waitFor?: WaitReason;
  /** A safe one-line reason for `failed`; never a raw provider error. */
  failure?: string;
  /** The card's conversation exists on this computer. */
  canOpen: boolean;
  conversationTitle?: string;
}

// ── Snapshot (host → webview) ───────────────────────────────────────────────

export type CallKind = 'needs-you' | 'decision' | 'review' | 'failed';
export type WhoMoves = 'you' | 'agent' | null;

export interface BoardCardView {
  id: string;
  title: string;
  doneWhen: string | null;
  stage: CardStage;
  rank: string;
  description: string;
  files: Array<{ path: string; exists: boolean }>;
  created: string | null;
  updated: string | null;
  result: CardResult | null;
  ask: CardAsk | null;
  draftApprovalLine?: string;
  review: CardReview | null;
  /** An agent is reviewing this idea now (machine-local, under a minute). */
  reviewing: { runtimeId: AgentId; since: string } | null;
  /** Why the last review did not come back; cleared when the next one starts. */
  reviewFailure: string | null;
  dropped: boolean;
  /** When it was archived ('' when unknown); null for a card on the board. */
  archived: string | null;
  history: CardHistoryEntry[];
  /** A copied card file shown under a fresh id until its next write. */
  copiedFrom: string | null;
  handoff: CardHandoffView | null;
  /** Derived, never stored. */
  move: WhoMoves;
  call: CallKind | null;
  /** The top To do card without active or waiting agent work. */
  nextUp: boolean;
  /** An agent is working on it: no Move to…, no Mark done, no Delete. */
  locked: boolean;
  /** `- [ ]` / `- [x]` lines in the description. */
  checkboxes: { done: number; total: number };
}

export interface BoardCall {
  cardId: string;
  kind: CallKind;
  /** When the card started waiting on the user. */
  since: string;
}

export interface BoardRuntimeView {
  id: AgentId;
  label: string;
  usable: boolean;
  state: RuntimeAvailabilityState;
  /** Why it cannot be used, in one sentence; null when usable. */
  message: string | null;
  recovery: RuntimeAvailabilityRecovery;
}

/** Sprint 186 R8: a team role, for Give to and the card's face. */
export interface BoardRoleView {
  id: string;
  name: string;
  face: string;
  /** The AI the role names; absent means the board's own AI. */
  runtimeId?: AgentId;
  runsOn?: RoleRunsOn;
}

export interface BoardSnapshot {
  /** The project folder's name; null without a folder. */
  folder: string | null;
  enabled: boolean;
  /** The cards on the board; archived ones are in `archived`. */
  cards: BoardCardView[];
  /** Archived cards, the most recently archived first (D15): listed at the
   *  bottom of the Tasks side bar, off the board. */
  archived: BoardCardView[];
  /** Files in the task folder the board can't use. `message` is one plain sentence (Sprint 145, #596); `reason`
   *  picks the row's buttons (Try again for `read`, Open to fix it for `format`, Remove for all). A build that
   *  doesn't send `reason` gets today's row. */
  unreadable: Array<{ fileName: string; message: string; reason?: UnreadableReason }>;
  online?: Array<{ fileName: string; title: string }>;
  calls: BoardCall[];
  attention: { count: number; oldestSince: string | null; blocked: number };
  doing: { count: number; limit: number | null };
  runtimes: BoardRuntimeView[];
  /** The agent the board's buttons name; the user's last choice. */
  defaultRuntime: AgentId;
  /** Sprint 186 R8: the project's roles, listed first in Give to. An older host sends none. */
  roles?: BoardRoleView[];
  /** Sprint 194: the lines a card shows about its roles' steps (booked, edited by you, interrupted). An older host sends none. */
  steps?: BoardStepLineView[];
  /** The count of the store's changes this snapshot includes (Sprint 145, #597): a surface ignores a snapshot older
   *  than one it has, and a move it drew early ends at the first snapshot at or after the move's own revision. */
  revision?: number;
  /** Which store counted it: a store started again (the extension host restarted) counts from 0. */
  boardId?: string;
}

/** Sprint 194 PR 4b: one line about a role's step for a card (`src/roles/cardStepLines.ts`). */
export interface BoardStepLineView {
  cardId: string;
  roleId: string;
  kind: 'booked' | 'edited' | 'interrupted';
  text: string;
}

/**
 * Why the board can't use a file (Sprint 145, #596): it couldn't be read (`read`: a timeout, a permission, a cloud
 * drive still fetching it), its front matter is broken (`format`), or a newer Ritemark wrote it (`newer`).
 */
export type UnreadableReason = 'read' | 'format' | 'newer';

export const WIP_LIMIT_DEFAULT = 3;
export const WIP_LIMIT_MAX = 6;

// ── Answers ─────────────────────────────────────────────────────────────────

export type BoardErrorCode =
  | 'invalid-request'
  | 'payload-too-large'
  | 'no-folder'
  | 'disabled'
  | 'not-found'
  | 'unreadable'
  | 'invalid'
  | 'busy'
  | 'not-allowed'
  | 'runtime-unavailable'
  | 'no-conversation'
  | 'sidebar-unreachable'
  | 'write-failed'
  /** Remove: the system trash refused the file (Sprint 145, #596); the row says so. */
  | 'trash-refused';

export type BoardAnswer =
  /** `revision` (a move): a snapshot with this revision or later shows it. */
  | { ok: true; cardId?: string; waiting?: WaitReason; count?: number; revision?: number }
  | { ok: false; code: BoardErrorCode; message: string; recovery?: RuntimeAvailabilityRecovery }
  /** Give to would start a second agent on a file another card's agent is changing. */
  | { ok: false; code: 'conflict'; message: string; withCardId: string; withTitle: string; file: string }
  /** Give to on a card outside Doing while Doing is at its limit. */
  | { ok: false; code: 'doing-full'; message: string; count: number; limit: number };

export type BoardHostMessage =
  | { type: 'board/state'; snapshot: BoardSnapshot }
  | { type: 'board/result'; requestId: string; answer: BoardAnswer }
  /** The board tab should show this view (opened from the side bar). */
  | { type: 'board/focus'; tab?: BoardTab }
  /** The card whose page is the active editor tab, for the side bar's highlight; null when none. */
  | { type: 'board/active-page'; cardId: string | null }
  /** One of the project head's rows on Tasks ran (Sprint 134, R17): show the add field or the search field, with the keyboard in it. */
  | { type: 'board/head'; row: BoardHeadRow };

/** The rows of the project's head on Tasks: New task (`ritemark.tasks.newTask`) and Search (`ritemark.tasks.search`). */
export type BoardHeadRow = 'new-task' | 'search';

// ── Requests (webview → host) ───────────────────────────────────────────────

/** `page` is a card open as a page in the Ritemark editor (design.md §5). */
export type BoardSurface = 'sidebar' | 'panel' | 'page';

/** The Task board tab's views. */
export type BoardTab = 'calls' | 'board' | 'ideas' | 'log';
export const BOARD_TABS: readonly BoardTab[] = ['calls', 'board', 'ideas', 'log'];

export type BoardRequest =
  | { type: 'board/ready'; surface: BoardSurface }
  | { type: 'board/add'; requestId: string; title: string; stage: CardStage }
  | {
      type: 'board/update';
      requestId: string;
      cardId: string;
      title?: string;
      doneWhen?: string;
      description?: string;
      files?: string[];
    }
  | { type: 'board/move'; requestId: string; cardId: string; stage: CardStage; beforeCardId?: string; atEnd?: boolean }
  | { type: 'board/mark-done'; requestId: string; cardId: string }
  | { type: 'board/delete'; requestId: string; cardId: string }
  | { type: 'board/drop'; requestId: string; cardId: string }
  | { type: 'board/archive'; requestId: string; cardId: string }
  | { type: 'board/restore'; requestId: string; cardId: string }
  /** Archive every card in Done. */
  | { type: 'board/archive-done'; requestId: string }
  | { type: 'board/bring-back'; requestId: string; cardId: string }
  | { type: 'board/give'; requestId: string; cardId: string; runtimeId: AgentId; force?: boolean; overLimit?: boolean; roleId?: string }
  | { type: 'board/queue'; requestId: string; cardId: string; runtimeId: AgentId; roleId?: string }
  | { type: 'board/wait'; requestId: string; cardId: string; runtimeId: AgentId; roleId?: string }
  | { type: 'board/unwait'; requestId: string; cardId: string }
  | { type: 'board/follow-up'; requestId: string; cardId: string; text: string; runtimeId?: AgentId }
  | { type: 'board/answer'; requestId: string; cardId: string; optionIndex: number }
  | { type: 'board/retry'; requestId: string; cardId: string; runtimeId?: AgentId }
  | { type: 'board/stop'; requestId: string; cardId: string }
  | { type: 'board/open-conversation'; requestId: string; cardId: string }
  | { type: 'board/review-idea'; requestId: string; cardId: string; runtimeId: AgentId }
  | { type: 'board/accept-review'; requestId: string; cardId: string }
  | { type: 'board/set-wip'; requestId: string; limit: number | null }
  | { type: 'board/open'; tab?: BoardTab }
  | { type: 'board/add-files'; cardId: string }
  | { type: 'board/open-file'; path: string }
  /** Open a card's page; `fileName` names a card file that won't read, which opens as a plain document.
   *  `focus`: opened from the keyboard, so the page takes the focus (W16). */
  | { type: 'board/open-card'; cardId?: string; fileName?: string; focus?: boolean }
  /** A file the board couldn't read (Sprint 145, #596): read it again (Try again), or move it to the system trash
   *  (Remove, after the board's question). `fileName` must be an unreadable file of this board. */
  | { type: 'board/retry-file'; requestId: string; fileName: string }
  | { type: 'board/remove-file'; requestId: string; fileName: string }
  | { type: 'board/recover'; action: BoardRecoverAction };

export type BoardRecoverAction = 'sign-in-claude' | 'sign-in-codex' | 'settings' | 'open-folder';

export type BoardRequestType = BoardRequest['type'];

export class BoardProtocolError extends Error {
  constructor(
    readonly code: 'invalid-request' | 'payload-too-large',
    message: string,
  ) {
    super(message);
    this.name = 'BoardProtocolError';
  }
}

function invalid(message: string): never {
  throw new BoardProtocolError('invalid-request', message);
}

/** Field rules per request type: the decoder refuses any other field. */
type FieldRule = 'requestId' | 'cardId' | 'stage' | 'runtime' | 'roleId' | 'text' | 'shortText' | 'bool' | 'files' | 'index' | 'limit' | 'path' | 'fileName' | 'surface' | 'recover' | 'tab';

const FIELDS: Record<BoardRequestType, { required: Record<string, FieldRule>; optional?: Record<string, FieldRule> }> = {
  'board/ready': { required: { surface: 'surface' } },
  'board/add': { required: { requestId: 'requestId', title: 'shortText', stage: 'stage' } },
  'board/update': {
    required: { requestId: 'requestId', cardId: 'cardId' },
    optional: { title: 'shortText', doneWhen: 'shortText', description: 'text', files: 'files' },
  },
  'board/move': {
    required: { requestId: 'requestId', cardId: 'cardId', stage: 'stage' },
    optional: { beforeCardId: 'cardId', atEnd: 'bool' },
  },
  'board/mark-done': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/delete': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/drop': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/archive': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/restore': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/archive-done': { required: { requestId: 'requestId' } },
  'board/bring-back': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/give': {
    required: { requestId: 'requestId', cardId: 'cardId', runtimeId: 'runtime' },
    optional: { force: 'bool', overLimit: 'bool', roleId: 'roleId' },
  },
  'board/queue': { required: { requestId: 'requestId', cardId: 'cardId', runtimeId: 'runtime' }, optional: { roleId: 'roleId' } },
  'board/wait': { required: { requestId: 'requestId', cardId: 'cardId', runtimeId: 'runtime' }, optional: { roleId: 'roleId' } },
  'board/unwait': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/follow-up': {
    required: { requestId: 'requestId', cardId: 'cardId', text: 'text' },
    optional: { runtimeId: 'runtime' },
  },
  'board/answer': { required: { requestId: 'requestId', cardId: 'cardId', optionIndex: 'index' } },
  'board/retry': { required: { requestId: 'requestId', cardId: 'cardId' }, optional: { runtimeId: 'runtime' } },
  'board/stop': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/open-conversation': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/review-idea': { required: { requestId: 'requestId', cardId: 'cardId', runtimeId: 'runtime' } },
  'board/accept-review': { required: { requestId: 'requestId', cardId: 'cardId' } },
  'board/set-wip': { required: { requestId: 'requestId', limit: 'limit' } },
  'board/open': { required: {}, optional: { tab: 'tab' } },
  'board/add-files': { required: { cardId: 'cardId' } },
  'board/open-file': { required: { path: 'path' } },
  'board/open-card': { required: {}, optional: { cardId: 'cardId', fileName: 'fileName', focus: 'bool' } },
  'board/retry-file': { required: { requestId: 'requestId', fileName: 'fileName' } },
  'board/remove-file': { required: { requestId: 'requestId', fileName: 'fileName' } },
  'board/recover': { required: { action: 'recover' } },
};

const CARD_ID = /^[a-z0-9]{6}$/;

function decodeField(key: string, rule: FieldRule, value: unknown): unknown {
  switch (rule) {
    case 'requestId':
      if (typeof value !== 'string' || value.length === 0 || value.length > 128) invalid(`${key} must be 1–128 characters`);
      return value;
    case 'cardId':
      if (typeof value !== 'string' || !CARD_ID.test(value)) invalid(`${key} must be a card id`);
      return value;
    case 'stage':
      if (!(CARD_STAGES as readonly unknown[]).includes(value)) invalid(`${key} must be one of ${CARD_STAGES.join(', ')}`);
      return value;
    case 'runtime':
      if (!(BOARD_AGENTS as readonly unknown[]).includes(value)) invalid(`${key} must be one of ${BOARD_AGENTS.join(', ')}`);
      return value;
    case 'roleId':
      if (typeof value !== 'string' || !isRoleId(value)) invalid(`${key} must be a role id`);
      return value;
    case 'shortText':
      if (typeof value !== 'string' || value.length > 4096) invalid(`${key} must be text of at most 4096 characters`);
      return value;
    case 'text':
      if (typeof value !== 'string') invalid(`${key} must be text`);
      if (value.length > MAX_TEXT) throw new BoardProtocolError('payload-too-large', `${key} is too long`);
      return value;
    case 'bool':
      if (typeof value !== 'boolean') invalid(`${key} must be true or false`);
      return value;
    case 'files':
      if (!Array.isArray(value) || value.length > 100 || value.some((item) => typeof item !== 'string' || item.length > 1024)) {
        invalid(`${key} must be a list of paths`);
      }
      return [...value];
    case 'index':
      if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > 9) invalid(`${key} must be an option number`);
      return value;
    case 'limit':
      if (value !== null && (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > WIP_LIMIT_MAX)) {
        invalid(`${key} must be 1–${WIP_LIMIT_MAX} or null`);
      }
      return value;
    case 'path':
      if (typeof value !== 'string' || value.length === 0 || value.length > 1024) invalid(`${key} must be a path`);
      return value;
    case 'fileName':
      if (typeof value !== 'string' || !/^[^/\\]{1,255}\.md$/.test(value) || value.startsWith('.')) invalid(`${key} must be a card file name`);
      return value;
    case 'tab':
      if (!(BOARD_TABS as readonly unknown[]).includes(value)) invalid(`${key} must be one of ${BOARD_TABS.join(', ')}`);
      return value;
    case 'surface':
      if (value !== 'sidebar' && value !== 'panel' && value !== 'page') invalid(`${key} must be sidebar, panel or page`);
      return value;
    case 'recover':
      if (value !== 'sign-in-claude' && value !== 'sign-in-codex' && value !== 'settings' && value !== 'open-folder') {
        invalid(`${key} must be a known recovery`);
      }
      return value;
  }
}

export function isBoardRequest(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string' &&
    Object.prototype.hasOwnProperty.call(FIELDS, (value as { type: string }).type)
  );
}

/**
 * Validate one inbound message. Throws `BoardProtocolError`; the caller never
 * sees a partially decoded request.
 */
export function decodeBoardRequest(value: unknown): BoardRequest {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid('message must be an object');
  const input = value as Record<string, unknown>;
  const type = input.type;
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(FIELDS, type)) invalid('type must be a known board request');
  const rules = FIELDS[type as BoardRequestType];
  const out: Record<string, unknown> = { type };
  for (const [key, rule] of Object.entries(rules.required)) {
    if (!(key in input)) invalid(`${key} is required`);
    out[key] = decodeField(key, rule, input[key]);
  }
  for (const [key, rule] of Object.entries(rules.optional ?? {})) {
    if (input[key] !== undefined) out[key] = decodeField(key, rule, input[key]);
  }
  for (const key of Object.keys(input)) {
    if (key !== 'type' && !(key in rules.required) && !(key in (rules.optional ?? {}))) invalid(`${key} is not part of ${type}`);
  }
  if (type === 'board/open-card' && (out.cardId === undefined) === (out.fileName === undefined)) {
    invalid('board/open-card needs exactly one of cardId or fileName');
  }
  return out as BoardRequest;
}
