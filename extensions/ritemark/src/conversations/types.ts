import type { AgentId } from '../agent/types';
import { isRoleId } from '../roles/roleId';
import { RUNTIME_ORDER, isAgentId } from '../runtime/registry';
import {
  RUNTIME_CONTINUATION_DESCRIPTOR_VERSION,
  type RuntimeContinuationDescriptorV1,
} from '../runtime/continuation';
import {
  CONVERSATION_IDENTITY_COLOR_SLOT_COUNT,
  isConversationIdentityColorSlot,
} from './identityColor';
import {
  isExplicitThinkingEffort,
  isThinkingEffort,
  type ExplicitThinkingEffort,
  type ThinkingEffort,
} from '../runtime/thinkingEffort';
import {
  standaloneClaudeOAuthExpirationError,
  type RuntimeFailureKind,
} from '../runtime/runtimeErrorPresentation';
import {
  decodeRuntimeErrorDetail,
  isLimitKind,
  isRuntimeErrorKind,
  type LimitKind,
  type RuntimeErrorDetail,
  type RuntimeErrorKind,
} from '../runtime/turnFailureCopy';
import { fallbackTitleFromPrompt } from './ConversationTitlePolicy';

export const CONVERSATION_SCHEMA_VERSION = 1 as const;
export const CONVERSATION_INDEX_VERSION = 1 as const;

/** `legacy-ritemark` is display-only provenance; it is never dispatchable. */
export type RuntimeId = AgentId | 'legacy-ritemark';

export type ProjectScopeKindV1 =
  | 'single-root'
  | 'multi-root'
  | 'workspace-file'
  | 'no-folder'
  | 'unassigned-legacy';

export interface ProjectScopeDescriptorV1 {
  kind: ProjectScopeKindV1;
  workspaceFileUri: string | null;
  folderUris: string[];
}

export type ConversationLifecycleV1 =
  | { state: 'idle' }
  | { state: 'working'; activeTurnId: string }
  | {
      state: 'needs-user';
      activeTurnId: string;
      attentionKind: 'approval' | 'question' | 'plan-review';
    }
  | {
      state: 'interrupted';
      turnId: string | null;
      reason: 'restart' | 'cancelled' | 'failed' | 'deleted-running' | 'runtime-released';
    };

export interface ConversationEventBaseV1 {
  eventId: string;
  turnId: string;
  sequence: number;
  occurredAt: string;
  runtimeId: RuntimeId;
}

export interface ConversationAttachmentMetadataV1 {
  name: string;
  kind: string;
  mediaType: string | null;
  sizeBytes: number | null;
}

export interface UserMessageEventV1 extends ConversationEventBaseV1 {
  kind: 'user-message';
  text: string;
  mode: string | null;
  attachments: ConversationAttachmentMetadataV1[];
  /** Immutable accepted-turn snapshot. Missing in pre-Sprint-112 records = Auto. */
  thinkingEffort?: ThinkingEffort;
  /**
   * Sprint 128: set when the runtime opened this turn itself (Claude continuing
   * after background work finished). The text is a host-written line, not
   * something the user said: it is shown as the turn's header and never sent
   * to a model as context. Older clients ignore the field (Phase 0 D7).
   */
  /**
   * Sprint 194 R7: 'role-first' when a role wrote first, unasked (writes first). Its text is the host-written header
   * ("Writer wrote first"); the answer is the role's message.
   */
  origin?: 'background-task' | 'role-first';
  /** Set by the trusted phone handler, on the whole turn. */
  fromPhone?: true;
  /** Sprint 194: a `role-first` message that leaves the person something to say yes to (a draft to review). */
  waitsForYes?: true;
  /**
   * Sprint 186 R8: @Writer sent this message here from another chat; its chip "From: <title>" opens that chat.
   * Display only; older builds drop it.
   */
  from?: ConversationSourceRefV1;
}

/** Sprint 186 R8: the chat a message came from. The title is display text, capped; never a path or markup. */
export interface ConversationSourceRefV1 {
  conversationId: string;
  title: string;
}

/** Sprint 186 R8: a message this chat sent to a role's chat with @Writer ("Sent to Writer ↗"). */
export interface ConversationSentToV1 {
  at: string;
  roleId: string;
  conversationId: string;
}

export const SOURCE_TITLE_LIMIT = 200;
export const SENT_TO_LIMIT = 50;

/** A conversation id as the store mints them (a UUID); anything else is dropped from `from` and `sentTo`. */
export function isConversationIdLike(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Read leniently: a bad entry is dropped, never a reason to refuse the record. */
export function sourceRefOf(value: unknown): ConversationSourceRefV1 | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  if (!isConversationIdLike(v.conversationId) || typeof v.title !== 'string') return undefined;
  return { conversationId: v.conversationId, title: v.title.slice(0, SOURCE_TITLE_LIMIT) };
}

export function sentToOf(value: unknown): ConversationSentToV1[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries = value.flatMap((item): ConversationSentToV1[] => {
    if (!item || typeof item !== 'object') return [];
    const v = item as Record<string, unknown>;
    if (typeof v.at !== 'string' || Number.isNaN(Date.parse(v.at))) return [];
    if (typeof v.roleId !== 'string' || !isRoleId(v.roleId) || !isConversationIdLike(v.conversationId)) return [];
    return [{ at: v.at, roleId: v.roleId, conversationId: v.conversationId }];
  });
  return entries.length ? entries.slice(-SENT_TO_LIMIT) : undefined;
}

export interface LiveDeckStep {
  type: 'live_deck_updated' | 'live_deck_paused';
  message: string;
}

export interface AssistantMessageEventV1 extends ConversationEventBaseV1 {
  kind: 'assistant-message';
  content: string;
  terminalStatus: 'completed' | 'failed' | 'cancelled' | null;
  /** Stable recovery metadata for a terminal runtime failure. */
  error?: string;
  failureKind?: RuntimeFailureKind;
  /**
   * Sprint 139 (E1, E2): what kind of failure `error` is, and what its card
   * needs. Optional and read leniently: 2.0.x ignores both, and a value this
   * build doesn't know is dropped, never a reason to quarantine the chat.
   * `failureKind` stays as it was: every 2.x build decodes it strictly.
   */
  errorKind?: RuntimeErrorKind;
  errorDetail?: RuntimeErrorDetail;
  /** Provider-observed applied value; absent/null means the provider did not expose it. */
  appliedThinkingEffort?: ExplicitThinkingEffort | null;
  /**
   * Sprint 136 (#488): the turn's working time in ms (its duration less the
   * time it waited on the person), so a restored chat shows the same "Done in"
   * as the live one. Absent in older records and when the runtime reported none.
   */
  activeDurationMs?: number;
  /**
   * Sprint 155: the workspace files this turn changed (written or edited, never
   * read), as absolute paths. Absent in older records and when the turn changed
   * nothing. Read leniently: a malformed value is dropped, never a reason to
   * quarantine the chat, and an older build simply ignores it.
   */
  filesModified?: string[];
  liveDeckSteps?: LiveDeckStep[];
}

export interface ActivityEventV1 extends ConversationEventBaseV1 {
  kind: 'activity';
  title: string;
  status: string | null;
  fileReferences: string[];
  planSteps: string[];
}

export interface AttentionEventV1 extends ConversationEventBaseV1 {
  kind: 'attention';
  attentionKind: 'approval' | 'question' | 'plan-review';
  prompt: string;
  summary: string | null;
  attentionState: 'pending' | 'resolved' | 'invalidated';
}

export interface BoundaryEventV1 extends ConversationEventBaseV1 {
  kind: 'boundary';
  boundaryKind: 'failed' | 'cancelled' | 'interrupted' | 'context-restored';
  message: string;
  /** Stable recovery metadata for a failed boundary. */
  failureKind?: RuntimeFailureKind;
  /** Sprint 139 (E1, E2): as on an assistant message. */
  errorKind?: RuntimeErrorKind;
  errorDetail?: RuntimeErrorDetail;
  /** Sprint 155: a turn that failed or was stopped may still have changed files; as on an assistant message. */
  filesModified?: string[];
  liveDeckSteps?: LiveDeckStep[];
}

export type DispatchReceiptStateV1 = 'not-sent' | 'ambiguous' | 'accepted';

/** Host-only transport certainty; contains no provider reference or content. */
export interface DispatchReceiptEventV1 extends ConversationEventBaseV1 {
  kind: 'dispatch-receipt';
  dispatchState: DispatchReceiptStateV1;
}

export type ConversationEventV1 =
  | UserMessageEventV1
  | AssistantMessageEventV1
  | ActivityEventV1
  | AttentionEventV1
  | BoundaryEventV1
  | DispatchReceiptEventV1;

export type ContinuationDescriptorsV1 = Partial<Record<AgentId, RuntimeContinuationDescriptorV1>>;

export interface MigrationProvenanceV1 {
  source: 'legacy-scoped' | 'legacy-global' | 'legacy-recovery';
  sourceKey: string;
  sourceId: string | null;
  checksum: string;
  migratedAt: string;
}

export interface ConversationComposerPreferencesV1 {
  thinkingEffortByRuntime: Partial<Record<AgentId, ThinkingEffort>>;
  /**
   * Sprint 139 (#417, R6): for each AI the chat has used, the model it last ran
   * or the person last chose in it, so the chat comes back on it. Optional and
   * read leniently: 2.0.x ignores it (and drops it when it writes the chat
   * back), and an entry that isn't a short string is dropped.
   */
  modelByRuntime?: Partial<Record<AgentId, string>>;
}

/** Sprint 139 (R6): a saved model id is at most this long. */
export const MAX_SAVED_MODEL_ID_CHARS = 256;

export interface ConversationRecordV1 {
  schemaVersion: typeof CONVERSATION_SCHEMA_VERSION;
  conversationId: string;
  scopeId: string;
  scope: ProjectScopeDescriptorV1;
  title: string;
  identityColorSlot: number;
  createdAt: string;
  lastActivityAt: string;
  revision: number;
  bindingGeneration: number;
  lifecycle: ConversationLifecycleV1;
  runtimeSummary: RuntimeId[];
  events: ConversationEventV1[];
  composerPreferences: ConversationComposerPreferencesV1;
  continuations?: ContinuationDescriptorsV1;
  migration?: MigrationProvenanceV1;
  /**
   * Sprint 134 (R3): when the person last had the chat in front on a shown
   * AI sheet. A reply that finished later is unread. Absent on chats from
   * before Sprint 134, which count as read.
   */
  readAt?: string;
  /**
   * Sprint 186 (R3): the role this chat runs as, the folder name under
   * `.agents/roles/`. Absent for a chat without a role and on chats from before
   * Sprint 186; older builds drop it.
   */
  roleId?: string;
  /** Sprint 186 R8: messages this chat sent to a role's chat with @Writer, the last 50; older builds drop it. */
  sentTo?: ConversationSentToV1[];
}

export interface TombstoneV1 {
  schemaVersion: typeof CONVERSATION_SCHEMA_VERSION;
  conversationId: string;
  scopeId: string;
  deletedGeneration: number;
  deletedAt: string;
}

export interface ConversationSummaryV1 {
  conversationId: string;
  scopeId: string;
  title: string;
  identityColorSlot: number;
  createdAt: string;
  lastActivityAt: string;
  revision: number;
  bindingGeneration: number;
  lifecycle: ConversationLifecycleV1;
  runtimeSummary: RuntimeId[];
  integrity: 'verified' | 'corrupt';
  lastVerifiedAt: string;
  /** Sprint 134 (R3): the record's `readAt`, so other windows count unread replies from the index. */
  readAt?: string;
  /** Sprint 134 (R3): when the newest reply finished (see {@link lastReplyAtOf}). */
  lastReplyAt?: string;
  /** Sprint 134 (R3): the title is still the chat's first message (no AI title, no rename), so Home quotes it. */
  titleIsFirstMessage?: true;
  /**
   * Sprint 155: the files this chat's turns changed, newest change first, one
   * entry per file (see {@link changedFilesOf}). Absent when the chat changed
   * nothing, or was last written before Sprint 155. The comment task's routing
   * and All chats read it from the index, without opening each record.
   */
  changedFiles?: ConversationChangedFileV1[];
  /**
   * Sprint 160 (#686): how the chat's last turn failed, while the chat is
   * interrupted by that failure (see {@link lastFailureOf}). The rail and the
   * chat list say "Limit reached" for a usage limit instead of "Interrupted".
   * Absent for any other state, for a failure with no kind (a chat from 2.0),
   * and in an index written before Sprint 160. Older builds drop it.
   */
  lastFailure?: ConversationLastFailureV1;
  /** Sprint 186 (R6): the record's `roleId`, so the rail marks the chat with the role's face from the index. */
  roleId?: string;
  /** Sprint 194: the newest message the role wrote unasked waits for the person's yes (its face's mark is red). */
  roleWaitsForYes?: true;
  /** Sprint 194: the newest reply answers no one: a role wrote it unasked, so Home says "<Role> wrote to you". */
  lastReplyUnasked?: true;
}

/** Sprint 160 (#686): the kind of the failure that ended a chat's last turn, and whose turn it was. */
export interface ConversationLastFailureV1 {
  runtimeId: AgentId;
  kind: RuntimeErrorKind;
  /** For `limit`: what ran out (`errorDetail.limit`). */
  limit?: LimitKind;
  /** The model the failure named (`errorDetail.model`): OpenCode's rail tooltip names the model at its limit. */
  model?: string;
}

/** Sprint 155: one file a chat changed, and when its newest change finished. */
export interface ConversationChangedFileV1 {
  path: string;
  changedAt: string;
}

/** Sprint 155: the summary keeps this many changed files per chat; older ones fall off. */
export const MAX_SUMMARY_CHANGED_FILES = 50;

/** Sprint 155: one turn's event keeps at most this many changed files, as the summary does. */
export const MAX_TURN_CHANGED_FILES = MAX_SUMMARY_CHANGED_FILES;

export interface ConversationIndexV1 {
  schemaVersion: typeof CONVERSATION_INDEX_VERSION;
  updatedAt: string;
  entries: ConversationSummaryV1[];
}

export interface ConversationStoreDiagnostics {
  recordCount: number;
  tombstoneCount: number;
  corruptCount: number;
  quarantineCount: number;
  totalBytes: number;
  degraded: boolean;
  lastError: string | null;
  baseDir: string;
}

export interface ConversationCreateInputV1 {
  conversationId?: string;
  scopeId: string;
  scope: ProjectScopeDescriptorV1;
  title: string;
  createdAt?: string;
  lastActivityAt?: string;
  lifecycle?: ConversationLifecycleV1;
  events?: ConversationEventV1[];
  composerPreferences?: ConversationComposerPreferencesV1;
  continuations?: ContinuationDescriptorsV1;
  migration?: MigrationProvenanceV1;
  roleId?: string;
}

export interface ConversationCheckpointV1 {
  conversationId: string;
  bindingGeneration: number;
  expectedRevision?: number;
  title?: string;
  lifecycle?: ConversationLifecycleV1;
  appendEvents?: ConversationEventV1[];
  composerPreferences?: ConversationComposerPreferencesV1;
  continuationUpdate?: { runtimeId: AgentId; descriptor: RuntimeContinuationDescriptorV1 | null };
  /** Sprint 134 (R3): the chat was read up to this time. */
  readAt?: string;
}

export interface ConversationDeleteResultV1 {
  conversationId: string;
  undoToken: string;
  deletedAt: string;
}

/** Every runtime a stored conversation may name: today's runtimes and the pre-2.0 Ritemark chat. */
export const STORED_RUNTIME_IDS: ReadonlySet<RuntimeId> = new Set<RuntimeId>([...RUNTIME_ORDER, 'legacy-ritemark']);
const RUNTIME_IDS = STORED_RUNTIME_IDS;
const AGENT_RUNTIME_IDS = new Set<AgentId>(RUNTIME_ORDER);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SCOPE_ID_PATTERN = /^ps1-[0-9a-f]{40}$/;

export class ConversationCodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConversationCodecError';
  }
}

function fail(path: string, expectation: string): never {
  throw new ConversationCodecError(`${path} must be ${expectation}`);
}

function objectAt(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path, 'an object');
  return value as Record<string, unknown>;
}

function stringAt(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'a string');
  return value;
}

function nullableStringAt(value: unknown, path: string): string | null {
  if (value === null) return null;
  return stringAt(value, path);
}

function integerAt(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) fail(path, 'a non-negative safe integer');
  return value as number;
}

function identityColorSlotAt(value: unknown, path: string): number {
  if (!isConversationIdentityColorSlot(value)) {
    fail(path, `an integer from 0 to ${CONVERSATION_IDENTITY_COLOR_SLOT_COUNT - 1}`);
  }
  return value;
}

function isoAt(value: unknown, path: string): string {
  const result = stringAt(value, path);
  if (!result || !Number.isFinite(Date.parse(result))) fail(path, 'an ISO-8601 timestamp');
  return result;
}

function enumAt<T extends string>(value: unknown, path: string, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) fail(path, `one of ${values.join(', ')}`);
  return value as T;
}

function stringArrayAt(value: unknown, path: string): string[] {
  if (!Array.isArray(value)) fail(path, 'an array');
  return value.map((item, index) => stringAt(item, `${path}[${index}]`));
}

function runtimeAt(value: unknown, path: string): RuntimeId {
  const runtime = stringAt(value, path) as RuntimeId;
  if (!RUNTIME_IDS.has(runtime)) fail(path, 'a known runtime id');
  return runtime;
}

function agentRuntimeAt(value: unknown, path: string): AgentId {
  const runtime = stringAt(value, path) as AgentId;
  if (!AGENT_RUNTIME_IDS.has(runtime)) fail(path, 'a dispatchable runtime id');
  return runtime;
}

export function isConversationId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function assertConversationId(value: string): void {
  if (!isConversationId(value)) fail('conversationId', 'a UUID');
}

export function decodeProjectScopeDescriptorV1(value: unknown, path = 'scope'): ProjectScopeDescriptorV1 {
  const input = objectAt(value, path);
  const kind = enumAt(input.kind, `${path}.kind`, [
    'single-root',
    'multi-root',
    'workspace-file',
    'no-folder',
    'unassigned-legacy',
  ] as const);
  const descriptor: ProjectScopeDescriptorV1 = {
    kind,
    workspaceFileUri: nullableStringAt(input.workspaceFileUri, `${path}.workspaceFileUri`),
    folderUris: stringArrayAt(input.folderUris, `${path}.folderUris`),
  };
  if (kind === 'no-folder' && (descriptor.workspaceFileUri !== null || descriptor.folderUris.length !== 0)) {
    fail(path, 'a canonical no-folder descriptor');
  }
  if (kind === 'unassigned-legacy' && descriptor.workspaceFileUri !== null) {
    fail(path, 'an unassigned legacy descriptor without a workspace file');
  }
  if (kind === 'single-root' && descriptor.folderUris.length !== 1) fail(path, 'a single-root descriptor');
  if (kind === 'multi-root' && descriptor.folderUris.length < 2) fail(path, 'a multi-root descriptor');
  if (kind === 'workspace-file' && descriptor.workspaceFileUri === null) fail(path, 'a workspace-file descriptor');
  return descriptor;
}

export function decodeConversationLifecycleV1(value: unknown, path = 'lifecycle'): ConversationLifecycleV1 {
  const input = objectAt(value, path);
  const state = enumAt(input.state, `${path}.state`, ['idle', 'working', 'needs-user', 'interrupted'] as const);
  if (state === 'idle') return { state };
  if (state === 'working') return { state, activeTurnId: stringAt(input.activeTurnId, `${path}.activeTurnId`) };
  if (state === 'needs-user') {
    return {
      state,
      activeTurnId: stringAt(input.activeTurnId, `${path}.activeTurnId`),
      attentionKind: enumAt(input.attentionKind, `${path}.attentionKind`, ['approval', 'question', 'plan-review'] as const),
    };
  }
  return {
    state,
    turnId: nullableStringAt(input.turnId, `${path}.turnId`),
    reason: enumAt(input.reason, `${path}.reason`, ['restart', 'cancelled', 'failed', 'deleted-running', 'runtime-released'] as const),
  };
}

function decodeEventBase(value: unknown, path: string): { input: Record<string, unknown>; base: ConversationEventBaseV1 } {
  const input = objectAt(value, path);
  return {
    input,
    base: {
      eventId: stringAt(input.eventId, `${path}.eventId`),
      turnId: stringAt(input.turnId, `${path}.turnId`),
      sequence: integerAt(input.sequence, `${path}.sequence`),
      occurredAt: isoAt(input.occurredAt, `${path}.occurredAt`),
      runtimeId: runtimeAt(input.runtimeId, `${path}.runtimeId`),
    },
  };
}

export function decodeConversationEventV1(value: unknown, path = 'event'): ConversationEventV1 {
  const { input, base } = decodeEventBase(value, path);
  const kind = enumAt(input.kind, `${path}.kind`, ['user-message', 'assistant-message', 'activity', 'attention', 'boundary', 'dispatch-receipt'] as const);
  if (kind === 'user-message') {
    if (!Array.isArray(input.attachments)) fail(`${path}.attachments`, 'an array');
    const thinkingEffort = input.thinkingEffort === undefined
      ? 'auto'
      : isThinkingEffort(input.thinkingEffort)
        ? input.thinkingEffort
        : fail(`${path}.thinkingEffort`, 'a canonical thinking effort');
    return {
      ...base,
      kind,
      text: stringAt(input.text, `${path}.text`),
      mode: nullableStringAt(input.mode, `${path}.mode`),
      attachments: input.attachments.map((attachment, index) => {
        const item = objectAt(attachment, `${path}.attachments[${index}]`);
        return {
          name: stringAt(item.name, `${path}.attachments[${index}].name`),
          kind: stringAt(item.kind, `${path}.attachments[${index}].kind`),
          mediaType: nullableStringAt(item.mediaType, `${path}.attachments[${index}].mediaType`),
          sizeBytes: item.sizeBytes === null ? null : integerAt(item.sizeBytes, `${path}.attachments[${index}].sizeBytes`),
        };
      }),
      thinkingEffort,
      ...(input.fromPhone === true ? { fromPhone: true as const } : {}),
      ...(input.origin === 'background-task' || input.origin === 'role-first' ? { origin: input.origin } : {}),
      ...(input.origin === 'role-first' && input.waitsForYes === true ? { waitsForYes: true as const } : {}),
      ...(sourceRefOf(input.from) ? { from: sourceRefOf(input.from)! } : {}),
    };
  }
  if (kind === 'assistant-message') {
    const content = stringAt(input.content, `${path}.content`);
    const terminalStatus = input.terminalStatus === null
      ? null
      : enumAt(input.terminalStatus, `${path}.terminalStatus`, ['completed', 'failed', 'cancelled'] as const);
    const appliedThinkingEffort = input.appliedThinkingEffort === undefined || input.appliedThinkingEffort === null
      ? null
      : isExplicitThinkingEffort(input.appliedThinkingEffort)
        ? input.appliedThinkingEffort
        : fail(`${path}.appliedThinkingEffort`, 'a canonical explicit thinking effort or null');
    // Compatibility repair for records written by the affected 1.10.0 RC.
    // Claude SDK 0.3.239 could wrap an expired OAuth session in a "success"
    // result, so the raw provider diagnostic was checkpointed as completed
    // assistant text. Normalize the exact unambiguous OAuth shape while
    // decoding so projection, model context, and later writes all agree.
    const legacyOAuthError = base.runtimeId === 'claude-code' && terminalStatus === 'completed'
      ? standaloneClaudeOAuthExpirationError(content)
      : undefined;
    if (legacyOAuthError) {
      return {
        ...base,
        kind,
        content: '',
        terminalStatus: 'failed',
        error: legacyOAuthError,
        failureKind: 'authentication',
        appliedThinkingEffort,
      };
    }
    return {
      ...base,
      kind,
      content,
      terminalStatus,
      ...(input.error === undefined ? {} : { error: stringAt(input.error, `${path}.error`) }),
      ...(input.failureKind === undefined ? {} : {
        failureKind: enumAt(input.failureKind, `${path}.failureKind`, ['authentication', 'api-key-authentication'] as const),
      }),
      ...lenientErrorFields(input),
      appliedThinkingEffort,
      ...(input.activeDurationMs === undefined ? {} : { activeDurationMs: integerAt(input.activeDurationMs, `${path}.activeDurationMs`) }),
      ...lenientFilesModified(input),
      ...lenientLiveDeckSteps(input),
    };
  }
  if (kind === 'activity') {
    return {
      ...base,
      kind,
      title: stringAt(input.title, `${path}.title`),
      status: nullableStringAt(input.status, `${path}.status`),
      fileReferences: stringArrayAt(input.fileReferences, `${path}.fileReferences`),
      planSteps: stringArrayAt(input.planSteps, `${path}.planSteps`),
    };
  }
  if (kind === 'attention') {
    return {
      ...base,
      kind,
      attentionKind: enumAt(input.attentionKind, `${path}.attentionKind`, ['approval', 'question', 'plan-review'] as const),
      prompt: stringAt(input.prompt, `${path}.prompt`),
      summary: nullableStringAt(input.summary, `${path}.summary`),
      attentionState: enumAt(input.attentionState, `${path}.attentionState`, ['pending', 'resolved', 'invalidated'] as const),
    };
  }
  if (kind === 'dispatch-receipt') {
    return {
      ...base,
      kind,
      runtimeId: agentRuntimeAt(input.runtimeId, `${path}.runtimeId`),
      dispatchState: enumAt(input.dispatchState, `${path}.dispatchState`, ['not-sent', 'ambiguous', 'accepted'] as const),
    };
  }
  return {
    ...base,
    kind,
    boundaryKind: enumAt(input.boundaryKind, `${path}.boundaryKind`, ['failed', 'cancelled', 'interrupted', 'context-restored'] as const),
    message: stringAt(input.message, `${path}.message`),
    ...(input.failureKind === undefined ? {} : {
      failureKind: enumAt(input.failureKind, `${path}.failureKind`, ['authentication', 'api-key-authentication'] as const),
    }),
    ...lenientErrorFields(input),
    ...lenientFilesModified(input),
    ...lenientLiveDeckSteps(input),
  };
}

/** Optional turn metadata. Older records have no live page steps. */
function lenientLiveDeckSteps(input: Record<string, unknown>): { liveDeckSteps?: LiveDeckStep[] } {
  if (!Array.isArray(input.liveDeckSteps)) return {};
  const liveDeckSteps = input.liveDeckSteps.filter((step): step is LiveDeckStep =>
    step != null && (step.type === 'live_deck_updated' || step.type === 'live_deck_paused')
    && typeof step.message === 'string' && step.message.length > 0);
  return liveDeckSteps.length ? { liveDeckSteps } : {};
}

/**
 * Sprint 155: a turn's changed files, kept only when they are a list of
 * non-empty strings. Like the error fields, nothing here can fail a record.
 */
export function lenientFilesModified(input: Record<string, unknown>): { filesModified?: string[] } {
  const value = input.filesModified;
  if (!Array.isArray(value)) return {};
  const files = Array.from(new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0)))
    .slice(0, MAX_TURN_CHANGED_FILES);
  return files.length ? { filesModified: files } : {};
}

/**
 * Sprint 155: the files a chat's turns changed, newest change first, each file
 * once (at its newest change). Only finished turns' terminal events carry them.
 */
export function changedFilesOf(events: readonly ConversationEventV1[]): ConversationChangedFileV1[] {
  const newest = new Map<string, string>();
  for (const event of events) {
    if (event.kind !== 'assistant-message' && event.kind !== 'boundary') continue;
    for (const file of event.filesModified ?? []) {
      const before = newest.get(file);
      if (!before || before <= event.occurredAt) newest.set(file, event.occurredAt);
    }
  }
  return [...newest.entries()]
    .map(([file, changedAt]) => ({ path: file, changedAt }))
    .sort((a, b) => (a.changedAt === b.changedAt ? 0 : a.changedAt < b.changedAt ? 1 : -1))
    .slice(0, MAX_SUMMARY_CHANGED_FILES);
}

/** Sprint 155: the summary's changed files, read leniently from an index entry. */
export function decodeChangedFiles(value: unknown): ConversationChangedFileV1[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const files = value.filter((item): item is ConversationChangedFileV1 => (
    Boolean(item) && typeof item === 'object'
    && typeof (item as ConversationChangedFileV1).path === 'string' && (item as ConversationChangedFileV1).path.length > 0
    && typeof (item as ConversationChangedFileV1).changedAt === 'string'
  )).map((item) => ({ path: item.path, changedAt: item.changedAt }));
  return files.length ? files.slice(0, MAX_SUMMARY_CHANGED_FILES) : undefined;
}

/**
 * Sprint 160 (#686): the failure that interrupted the chat, read from the
 * failed turn's ending event (`errorKind`, `errorDetail.limit`). Only while
 * the lifecycle says the turn failed: a later turn, a stop or a restart
 * clears it.
 */
export function lastFailureOf(record: Pick<ConversationRecordV1, 'lifecycle' | 'events'>): ConversationLastFailureV1 | undefined {
  const { lifecycle } = record;
  if (lifecycle.state !== 'interrupted' || lifecycle.reason !== 'failed' || !lifecycle.turnId) return undefined;
  for (let index = record.events.length - 1; index >= 0; index -= 1) {
    const event = record.events[index];
    if (event.turnId !== lifecycle.turnId) continue;
    const failed = (event.kind === 'assistant-message' && event.terminalStatus === 'failed')
      || (event.kind === 'boundary' && event.boundaryKind === 'failed');
    if (!failed) continue;
    if (!event.errorKind || !AGENT_RUNTIME_IDS.has(event.runtimeId as AgentId)) return undefined;
    return {
      runtimeId: event.runtimeId as AgentId,
      kind: event.errorKind,
      ...(event.errorDetail?.limit ? { limit: event.errorDetail.limit } : {}),
      ...(event.errorDetail?.model ? { model: event.errorDetail.model } : {}),
    };
  }
  return undefined;
}

/** Sprint 160 (#686): the summary's last failure, read leniently from an index entry. */
export function decodeLastFailure(value: unknown): ConversationLastFailureV1 | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  if (typeof input.runtimeId !== 'string' || !AGENT_RUNTIME_IDS.has(input.runtimeId as AgentId)) return undefined;
  if (!isRuntimeErrorKind(input.kind)) return undefined;
  return {
    runtimeId: input.runtimeId as AgentId,
    kind: input.kind,
    ...(isLimitKind(input.limit) ? { limit: input.limit } : {}),
    ...(typeof input.model === 'string' && input.model.trim() && input.model.length <= MAX_SAVED_MODEL_ID_CHARS ? { model: input.model } : {}),
  };
}

/**
 * Sprint 155: which chat last changed this file, and when. `samePath` decides
 * whether a stored path names the file (the host compares real paths).
 */
export function lastChatToChange(
  summaries: readonly Pick<ConversationSummaryV1, 'conversationId' | 'changedFiles'>[],
  file: string,
  samePath: (stored: string, file: string) => boolean = (a, b) => a === b,
): { conversationId: string; changedAt: string } | null {
  let best: { conversationId: string; changedAt: string } | null = null;
  for (const summary of summaries) {
    const hit = summary.changedFiles?.find((entry) => samePath(entry.path, file));
    if (hit && (!best || hit.changedAt > best.changedAt)) best = { conversationId: summary.conversationId, changedAt: hit.changedAt };
  }
  return best;
}

/**
 * Sprint 139 (E2): `errorKind` and `errorDetail`, kept only when this build
 * knows them. Unlike `failureKind`, nothing here can fail a record.
 */
function lenientErrorFields(input: Record<string, unknown>): { errorKind?: RuntimeErrorKind; errorDetail?: RuntimeErrorDetail } {
  if (!isRuntimeErrorKind(input.errorKind)) return {};
  const errorDetail = decodeRuntimeErrorDetail(input.errorDetail);
  return { errorKind: input.errorKind, ...(errorDetail ? { errorDetail } : {}) };
}

function decodeContinuation(value: unknown, path: string): RuntimeContinuationDescriptorV1 {
  const input = objectAt(value, path);
  const descriptorVersion = input.descriptorVersion === undefined
    ? RUNTIME_CONTINUATION_DESCRIPTOR_VERSION
    : integerAt(input.descriptorVersion, `${path}.descriptorVersion`);
  if (descriptorVersion !== RUNTIME_CONTINUATION_DESCRIPTOR_VERSION) {
    fail(`${path}.descriptorVersion`, `${RUNTIME_CONTINUATION_DESCRIPTOR_VERSION}`);
  }
  return {
    descriptorVersion,
    runtimeId: agentRuntimeAt(input.runtimeId, `${path}.runtimeId`),
    nativeReference: stringAt(input.nativeReference, `${path}.nativeReference`),
    scopeId: stringAt(input.scopeId, `${path}.scopeId`),
    runtimeVersion: stringAt(input.runtimeVersion, `${path}.runtimeVersion`),
    adapterContractVersion: integerAt(input.adapterContractVersion, `${path}.adapterContractVersion`),
    modelId: nullableStringAt(input.modelId, `${path}.modelId`),
    compatibilityFingerprint: stringAt(input.compatibilityFingerprint, `${path}.compatibilityFingerprint`),
    coveredThroughEventId: nullableStringAt(input.coveredThroughEventId, `${path}.coveredThroughEventId`),
    capturedAt: isoAt(input.capturedAt, `${path}.capturedAt`),
  };
}

function decodeContinuations(value: unknown, path: string): ContinuationDescriptorsV1 {
  const input = objectAt(value, path);
  const descriptors: ContinuationDescriptorsV1 = {};
  for (const [key, raw] of Object.entries(input)) {
    const runtimeId = agentRuntimeAt(key, `${path}.${key}`);
    const descriptor = decodeContinuation(raw, `${path}.${key}`);
    if (descriptor.runtimeId !== runtimeId) fail(`${path}.${key}.runtimeId`, `equal to map key ${runtimeId}`);
    descriptors[runtimeId] = descriptor;
  }
  return descriptors;
}

/** Sprint 109 migration input: preserved but deliberately incompatible. */
function decodeLegacyContinuation(
  value: unknown,
  scopeId: string,
): ContinuationDescriptorsV1 {
  const input = objectAt(value, 'continuation');
  const runtimeId = agentRuntimeAt(input.runtimeId, 'continuation.runtimeId');
  return {
    [runtimeId]: {
      descriptorVersion: RUNTIME_CONTINUATION_DESCRIPTOR_VERSION,
      runtimeId,
      nativeReference: stringAt(input.nativeReference, 'continuation.nativeReference'),
      scopeId,
      runtimeVersion: 'legacy-unknown',
      adapterContractVersion: integerAt(input.compatibilityVersion, 'continuation.compatibilityVersion'),
      modelId: null,
      compatibilityFingerprint: 'legacy-incompatible',
      coveredThroughEventId: null,
      capturedAt: isoAt(input.capturedAt, 'continuation.capturedAt'),
    },
  };
}

function decodeMigration(value: unknown, path: string): MigrationProvenanceV1 {
  const input = objectAt(value, path);
  return {
    source: enumAt(input.source, `${path}.source`, ['legacy-scoped', 'legacy-global', 'legacy-recovery'] as const),
    sourceKey: stringAt(input.sourceKey, `${path}.sourceKey`),
    sourceId: nullableStringAt(input.sourceId, `${path}.sourceId`),
    checksum: stringAt(input.checksum, `${path}.checksum`),
    migratedAt: isoAt(input.migratedAt, `${path}.migratedAt`),
  };
}

function decodeComposerPreferences(value: unknown, path: string): ConversationComposerPreferencesV1 {
  if (value === undefined) return { thinkingEffortByRuntime: {} };
  const input = objectAt(value, path);
  const raw = input.thinkingEffortByRuntime === undefined
    ? {}
    : objectAt(input.thinkingEffortByRuntime, `${path}.thinkingEffortByRuntime`);
  const thinkingEffortByRuntime: Partial<Record<AgentId, ThinkingEffort>> = {};
  for (const [key, effort] of Object.entries(raw)) {
    const runtimeId = agentRuntimeAt(key, `${path}.thinkingEffortByRuntime.${key}`);
    if (!isThinkingEffort(effort)) fail(`${path}.thinkingEffortByRuntime.${key}`, 'a canonical thinking effort');
    thinkingEffortByRuntime[runtimeId] = effort;
  }
  const modelByRuntime = decodeModelByRuntime(input.modelByRuntime);
  return { thinkingEffortByRuntime, ...(modelByRuntime ? { modelByRuntime } : {}) };
}

/** Sprint 139 (E2): never a reason to quarantine a chat: anything this build can't use is dropped. */
function decodeModelByRuntime(value: unknown): Partial<Record<AgentId, string>> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const models: Partial<Record<AgentId, string>> = {};
  for (const [key, model] of Object.entries(value as Record<string, unknown>)) {
    if (!isAgentId(key)) continue;
    if (typeof model !== 'string' || !model.trim() || model.length > MAX_SAVED_MODEL_ID_CHARS) continue;
    models[key] = model;
  }
  return Object.keys(models).length > 0 ? models : undefined;
}

/** Sprint 139 (R6): the composer preferences with one AI's model saved, or unchanged when it already is. */
export function withSavedModel(
  preferences: ConversationComposerPreferencesV1,
  runtimeId: AgentId,
  modelId: string | undefined,
): ConversationComposerPreferencesV1 {
  if (!modelId || modelId.length > MAX_SAVED_MODEL_ID_CHARS || preferences.modelByRuntime?.[runtimeId] === modelId) return preferences;
  return { ...preferences, modelByRuntime: { ...(preferences.modelByRuntime ?? {}), [runtimeId]: modelId } };
}

function validateRecordRelationships(record: ConversationRecordV1): void {
  assertConversationId(record.conversationId);
  if (!SCOPE_ID_PATTERN.test(record.scopeId)) fail('scopeId', 'a ps1 scope id');
  if (record.title.trim().length === 0) fail('title', 'non-empty');
  if (record.lastActivityAt < record.createdAt) fail('lastActivityAt', 'at or after createdAt');
  const runtimes = new Set<RuntimeId>();
  let previousSequence = -1;
  for (const event of record.events) {
    if (event.sequence <= previousSequence) fail('events', 'strictly increasing sequence values');
    previousSequence = event.sequence;
    runtimes.add(event.runtimeId);
  }
  if (new Set(record.events.map((event) => event.eventId)).size !== record.events.length) {
    fail('events', 'unique eventId values');
  }
  if (new Set(record.runtimeSummary).size !== record.runtimeSummary.length) fail('runtimeSummary', 'deduplicated');
  if ([...runtimes].some((runtime) => !record.runtimeSummary.includes(runtime))) {
    fail('runtimeSummary', 'to include every event runtime');
  }
  const userTurns = new Map(record.events
    .filter((event): event is UserMessageEventV1 => event.kind === 'user-message')
    .map((event) => [event.turnId, event]));
  const dispatchOrder: DispatchReceiptStateV1[] = ['not-sent', 'ambiguous', 'accepted'];
  const dispatchCount = new Map<string, number>();
  for (const event of record.events) {
    if (event.kind !== 'dispatch-receipt') continue;
    const user = userTurns.get(event.turnId);
    if (!user || user.runtimeId !== event.runtimeId || user.sequence >= event.sequence) {
      fail('events', 'dispatch receipts to follow a matching user message');
    }
    const count = dispatchCount.get(event.turnId) ?? 0;
    if (event.dispatchState !== dispatchOrder[count]) {
      fail('events', 'dispatch receipt states ordered as not-sent, ambiguous, accepted');
    }
    dispatchCount.set(event.turnId, count + 1);
  }
  for (const [runtimeId, descriptor] of Object.entries(record.continuations ?? {}) as Array<[AgentId, RuntimeContinuationDescriptorV1]>) {
    if (descriptor.runtimeId !== runtimeId) fail(`continuations.${runtimeId}.runtimeId`, `equal to map key ${runtimeId}`);
    if (descriptor.scopeId !== record.scopeId) fail(`continuations.${runtimeId}.scopeId`, 'equal to record scopeId');
    if (descriptor.coveredThroughEventId !== null) {
      const covered = record.events.find((event) => event.eventId === descriptor.coveredThroughEventId);
      // Coverage belongs to the canonical transcript, not to the provider that
      // authored the covered event. After an explicit cross-runtime handoff a
      // fresh Codex/Claude/OpenCode session may legitimately cover the last
      // completed answer written by another runtime through fallback context.
      if (!covered || covered.kind !== 'assistant-message' || covered.terminalStatus !== 'completed') {
        fail(`continuations.${runtimeId}.coveredThroughEventId`, 'a completed assistant event in the canonical transcript');
      }
    }
  }
}

export function decodeConversationRecordV1(value: unknown): ConversationRecordV1 {
  const input = objectAt(value, 'record');
  if (input.schemaVersion !== CONVERSATION_SCHEMA_VERSION) fail('schemaVersion', '1');
  if (!Array.isArray(input.runtimeSummary)) fail('runtimeSummary', 'an array');
  if (!Array.isArray(input.events)) fail('events', 'an array');
  const record: ConversationRecordV1 = {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    conversationId: stringAt(input.conversationId, 'conversationId'),
    scopeId: stringAt(input.scopeId, 'scopeId'),
    scope: decodeProjectScopeDescriptorV1(input.scope),
    title: stringAt(input.title, 'title'),
    identityColorSlot: identityColorSlotAt(input.identityColorSlot, 'identityColorSlot'),
    createdAt: isoAt(input.createdAt, 'createdAt'),
    lastActivityAt: isoAt(input.lastActivityAt, 'lastActivityAt'),
    revision: integerAt(input.revision, 'revision'),
    bindingGeneration: integerAt(input.bindingGeneration, 'bindingGeneration'),
    lifecycle: decodeConversationLifecycleV1(input.lifecycle),
    runtimeSummary: input.runtimeSummary.map((runtime, index) => runtimeAt(runtime, `runtimeSummary[${index}]`)),
    events: input.events.map((event, index) => decodeConversationEventV1(event, `events[${index}]`)),
    composerPreferences: decodeComposerPreferences(input.composerPreferences, 'composerPreferences'),
  };
  if (input.continuations !== undefined) {
    record.continuations = decodeContinuations(input.continuations, 'continuations');
  } else if (input.continuation !== undefined) {
    record.continuations = decodeLegacyContinuation(input.continuation, record.scopeId);
  }
  if (input.migration !== undefined) record.migration = decodeMigration(input.migration, 'migration');
  // Sprint 134 (R3): a marker that doesn't read as a time is dropped, never a reason to quarantine the chat.
  if (typeof input.readAt === 'string' && !Number.isNaN(Date.parse(input.readAt))) record.readAt = input.readAt;
  // Sprint 186 (R3): an id that isn't a role folder name is dropped, never a reason to quarantine the chat.
  if (typeof input.roleId === 'string' && isRoleId(input.roleId)) record.roleId = input.roleId;
  const sentTo = sentToOf(input.sentTo);
  if (sentTo) record.sentTo = sentTo;

  const repairedOAuthEvents = record.events.filter(
    (event): event is AssistantMessageEventV1 => event.kind === 'assistant-message'
      && event.runtimeId === 'claude-code'
      && event.terminalStatus === 'failed'
      && event.failureKind === 'authentication'
      && Boolean(standaloneClaudeOAuthExpirationError(event.error)),
  );
  if (repairedOAuthEvents.length > 0) {
    const repairedEventIds = new Set(repairedOAuthEvents.map((event) => event.eventId));
    const claudeContinuation = record.continuations?.['claude-code'];
    if (claudeContinuation?.coveredThroughEventId
      && repairedEventIds.has(claudeContinuation.coveredThroughEventId)) {
      delete record.continuations?.['claude-code'];
      if (record.continuations && Object.keys(record.continuations).length === 0) {
        delete record.continuations;
      }
    }

    if (standaloneClaudeOAuthExpirationError(record.title)) {
      const firstUserPrompt = record.events.find(
        (event): event is UserMessageEventV1 => event.kind === 'user-message',
      )?.text;
      if (firstUserPrompt) record.title = fallbackTitleFromPrompt(firstUserPrompt);
    }

    const latestTerminal = [...record.events].reverse().find(
      (event) => (event.kind === 'assistant-message' && event.terminalStatus !== null)
        || event.kind === 'boundary',
    );
    if (record.lifecycle.state === 'idle'
      && latestTerminal
      && repairedEventIds.has(latestTerminal.eventId)) {
      record.lifecycle = {
        state: 'interrupted',
        turnId: latestTerminal.turnId,
        reason: 'failed',
      };
    }
  }
  validateRecordRelationships(record);
  return record;
}

export function decodeTombstoneV1(value: unknown): TombstoneV1 {
  const input = objectAt(value, 'tombstone');
  if (input.schemaVersion !== CONVERSATION_SCHEMA_VERSION) fail('tombstone.schemaVersion', '1');
  const result: TombstoneV1 = {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    conversationId: stringAt(input.conversationId, 'tombstone.conversationId'),
    scopeId: stringAt(input.scopeId, 'tombstone.scopeId'),
    deletedGeneration: integerAt(input.deletedGeneration, 'tombstone.deletedGeneration'),
    deletedAt: isoAt(input.deletedAt, 'tombstone.deletedAt'),
  };
  assertConversationId(result.conversationId);
  return result;
}

/**
 * Sprint 134 (R3): when the chat's newest reply finished: an assistant message
 * that completed or failed, or a failed turn. A reply the person stopped and a
 * turn a restart ended are not replies.
 */
/**
 * Sprint 136 (#488): a turn's working time from the runtime's metrics, or
 * undefined when none was measured (the host's `{ durationMs: 0 }` stand-in).
 */
export function turnActiveDurationMs(
  metrics: { durationMs: number; waitedMs?: number } | undefined,
): number | undefined {
  if (!metrics || !Number.isFinite(metrics.durationMs) || metrics.durationMs <= 0) return undefined;
  return Math.max(0, Math.round(metrics.durationMs - (metrics.waitedMs ?? 0)));
}

export function lastReplyAtOf(events: readonly ConversationEventV1[]): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.kind === 'assistant-message' && (event.terminalStatus === 'completed' || event.terminalStatus === 'failed')) return event.occurredAt;
    if (event.kind === 'boundary' && event.boundaryKind === 'failed') return event.occurredAt;
  }
  return undefined;
}

/** Sprint 134 (R3): the newest reply came after the person last read the chat. No marker: read. */
export function hasUnreadReply(summary: { readAt?: string; lastReplyAt?: string }): boolean {
  return typeof summary.readAt === 'string' && typeof summary.lastReplyAt === 'string' && summary.lastReplyAt > summary.readAt;
}

export function summarizeConversationRecord(record: ConversationRecordV1, verifiedAt: string): ConversationSummaryV1 {
  const lastReplyAt = lastReplyAtOf(record.events);
  const firstMessage = record.events.find((event): event is UserMessageEventV1 => event.kind === 'user-message')?.text;
  const titleIsFirstMessage = Boolean(firstMessage?.trim()) && record.title === fallbackTitleFromPrompt(firstMessage!);
  const changedFiles = changedFilesOf(record.events);
  const lastFailure = lastFailureOf(record);
  const lastRoleFirst = [...record.events].reverse().find((event): event is UserMessageEventV1 => event.kind === 'user-message' && event.origin === 'role-first');
  const lastAsk = [...record.events].reverse().find((event): event is UserMessageEventV1 => event.kind === 'user-message');
  return {
    conversationId: record.conversationId,
    scopeId: record.scopeId,
    title: record.title,
    identityColorSlot: record.identityColorSlot,
    createdAt: record.createdAt,
    lastActivityAt: record.lastActivityAt,
    revision: record.revision,
    bindingGeneration: record.bindingGeneration,
    lifecycle: record.lifecycle,
    runtimeSummary: [...record.runtimeSummary],
    integrity: 'verified',
    lastVerifiedAt: verifiedAt,
    ...(record.readAt ? { readAt: record.readAt } : {}),
    ...(record.roleId ? { roleId: record.roleId } : {}),
    ...(lastReplyAt ? { lastReplyAt } : {}),
    ...(titleIsFirstMessage ? { titleIsFirstMessage: true as const } : {}),
    ...(changedFiles.length ? { changedFiles } : {}),
    ...(lastFailure ? { lastFailure } : {}),
    ...(lastRoleFirst?.waitsForYes ? { roleWaitsForYes: true as const } : {}),
    ...(record.roleId && lastAsk?.origin === 'role-first' ? { lastReplyUnasked: true as const } : {}),
  };
}
