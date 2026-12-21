/**
 * AI Sidebar Store (Zustand)
 *
 * Central state management for the AI sidebar.
 * Handles messages from the extension and provides actions for components.
 *
 * Sprint 99 (R5): the store holds N conversations, not one. `conversations` is
 * the source of truth; `activeConversationId` says which one the user is looking
 * at. There are NO flat conversation fields — anything that belongs to a thread
 * lives in `ConversationState` and is written through the conversation helpers
 * below. Views read the visible thread with `useActiveConversation()`.
 */

import type { RuntimeAvailability } from '../../../../src/runtime/availability';
import { create } from 'zustand';
import { answerFeedbackStore } from './answerFeedbackState';
import { defaultCodexModelId } from './modelPresentation';
import { RUNTIME_LABELS } from '../../../../src/runtime/availability';
import { isAgentId, RUNTIME_ORDER } from '../../../../src/runtime/registry';
import { deriveRuntimeAvailabilities, resolveAvailableRuntimeModel, type RuntimeAvailabilities } from './runtimeAvailability';
import { composerSendMode, firstSignInRuntime, hasUnknownReadiness, limitSignInAlternative } from './composerSignIn';
import { dictationHoldsSend } from './dictatedText';
import type { ComposerSignInRequest, ComposerSignInResult } from '../../../../src/views/agentSidebarProtocol';
import { vscode } from '../../lib/vscode';
import {
  listConversations,
  loadConversation,
  saveConversation,
  generateId,
  generateTitle,
  setWorkspaceContext,
  selectLegacyStorageScope,
  setLegacyStorageReadOnly,
  discoverLegacyConversationCandidates,
  buildLegacyMigrationBatches,
  type SavedConversationV2,
} from './chatHistoryStorage';
import type {
  ConversationInitializeResult,
  ConversationProjectionV1,
  ConversationRequest,
} from '../../../../src/conversations/protocol';
import { sendConversationRequest } from '../../bridge';
import type { ConversationSummaryV1 } from '../../../../src/conversations/types';
import type { ChatDocumentView } from './chatDocument';
import type {
  CommentTaskEnqueueMessage,
  CommentTaskEnqueueOutcome,
} from '../../../../src/commentTasks/protocol';
import type { LegacyRitemarkConversationRun } from './conversationModel';
import { applyCodexPlanApproval, applyCodexPlanUpdate, decodeRuntimeRetry, finalizeCodexTurnResult } from './lifecycle';
import {
  createConversationState,
  isConversationEmpty,
  isRuntimeHandoff,
  openChatAiReport,
  policyOf,
  type ConversationState,
  type PendingRuntimeSelection,
} from './conversationState';
import { clearSlot, setSlot, type ComposerSlots } from './composerQueue';
import { roleDefaultModel } from './team/roleRunsOn';
import { roleIdOfConversation } from './team/teamModel';
import type { RoleMessagesMessageV1, RoleRunsOn, RoleFieldsV1, RoleSkill, StarterIdV1, TeamRoleV1, UnreadableRoleV1 } from '../../../../src/roles/teamTypes';
import {
  enqueueItem,
  removeItem as removeQueueItem,
  updateItemPrompt,
  moveItem as moveQueueItem,
  markStatus as markQueueStatus,
  requeueFailed,
  nextDispatchable,
  isReadyToDrain,
  queueFor,
  type PromptQueues,
  type QueueItem,
} from './promptQueue';
import { isHiddenToolActivity, updateStep } from './stepLabel';
import { deriveActivityState } from './activityState';
import { applyTaskProgress, endRunningCards, markCardStopping, tasksEndedLine } from './backgroundWork';
import { resolveInboundConversationId } from './conversationRouting';
import { MAX_PINNED_CONVERSATIONS } from './conversationActionsModel';
import { projectionToConversation, reconciledOpenCodeModel, reconcileRestoredModels, type RestoreCatalogs } from './conversationProjection';
import { appendStreamedText } from '../../../../src/agent/types';
import type { StartingPlace, StartingPlacesByAgent, StartingReadyRequest } from '../../../../src/guidance/startingPlace';
import { signInAttentionOf, type SheetSignInAi, type SheetSignInRequest, type SheetSignInView } from '../../../../src/views/agentSidebarProtocol';
import { requestTurnReveal } from './turnReveal';
import { slideAtSendOf, type CurrentSlide, type SlideAtSend } from '../../../../src/decks/currentSlide';
import type {
  AgentId,
  AgentInfo,
  ThemeChangeChipView,
  ModelOption,
  ChatMessage,
  EditorSelection,
  WidgetData,
  AgentConversationTurn,
  AgentPlanApprovalRequest,
  AgentQuestion,
  CodexConversationTurn,
  CodexSidebarStatus,
  CodexQuestion,
  FileAttachment,
  DiscoveredAgent,
  DiscoveredCommand,
  AgentEnvironmentStatus,
  SetupStatus,
  ExtensionMessage,
  SubagentProgress,
  AgentProgress,
  BackgroundTaskSummary,
  OnboardingStatus,
  OnboardingDependency,
  OnboardingInstallState,
  AcpProviderFlags,
  ByokModelOption,
  RuntimeCapabilityFlags,
  ThinkingEffort,
  ThinkingEffortCapability,
} from './types';

export type { ConversationState, PendingRuntimeSelection } from './conversationState';

export type ClaudeLoginState = 'idle' | 'pending' | 'success' | 'error';

/** Sprint 140 (R5): the host's request for a visible chat (`UnifiedViewProvider.startChat`). */
export interface ChatStartMessage {
  runtimeId: AgentId;
  text: string;
  send: boolean;
  /** For a fill: where the cursor waits; the end of `text` when absent. */
  cursor?: number;
  origin?: 'what_is_here' | 'what_for';
  /** Sprint 142 (R5b): a chat this request opened before: open it again, and put the text back only into an empty box. */
  conversationId?: string;
  fill?: 'if-empty';
}

/**
 * Sprint 142 (R5b; experience 35): what reopening a chat for Home's ready request does to its box (pure, tested): the
 * request goes back in, the cursor where the request says, only when the box is empty; the person's own words stay.
 */
export function refillOnReopen(box: string, request: { text: string; cursor?: number }): { text: string; cursor: number } | null {
  if (box.trim() !== '') return null;
  return { text: request.text, cursor: request.cursor ?? request.text.length };
}

/** Sprint 162 PR 5: a theme change's chip as the host sends it, checked field by field. */
function themeChipOf(value: unknown): ThemeChangeChipView | null {
  if (!value || typeof value !== 'object') return null;
  const chip = value as Partial<ThemeChangeChipView>;
  if (typeof chip.id !== 'string' || (chip.kind !== 'theme' && chip.kind !== 'draft') || typeof chip.themeName !== 'string') return null;
  return { id: chip.id, kind: chip.kind, themeName: chip.themeName };
}

/** Sprint 183 PR 8: the host's ready request for the empty sheet, if it is one of its three kinds; anything else is none. */
function startingReadyRequestFrom(value: unknown): StartingReadyRequest | null {
  if (!value || typeof value !== 'object') return null;
  const request = value as Record<string, unknown>;
  if (request.kind !== 'files' && request.kind !== 'empty' && request.kind !== 'sample') return null;
  return {
    kind: request.kind,
    ...(typeof request.text === 'string' ? { text: request.text } : {}),
    ...(typeof request.cursor === 'number' ? { cursor: request.cursor } : {}),
  };
}

/** The empty sheet's places as the host names them in startingPlace.ts. */
const STARTING_PLACES: readonly StartingPlace[] = ['project', 'empty_project', 'word_or_pdf', 'short_text', 'long_text', 'table', 'sample', 'theme'];

let msgCounter = 0;
function nextId(): string {
  return `msg-${++msgCounter}-${Date.now()}`;
}

/**
 * Add the immediate visual copy of the host-owned runtime boundary. The host
 * persists the same boundary atomically with the accepted turn; a later
 * canonical projection replaces this optimistic item instead of duplicating
 * it. Keeping this local makes the disclosure appear with the user bubble,
 * not only after reopening the conversation.
 */
function withRuntimeSwitchBoundary(
  conversation: ConversationState,
  runtimeId: AgentId,
  turnId: string,
  timestamp: number,
): ConversationState['transcriptBoundaries'] {
  const latestClaude = conversation.agentConversation[conversation.agentConversation.length - 1];
  const latestCodex = conversation.codexConversation[conversation.codexConversation.length - 1];
  const latest = !latestClaude
    ? latestCodex && { runtimeId: latestCodex.runtime ?? 'codex' as const, timestamp: latestCodex.timestamp }
    : !latestCodex || latestClaude.timestamp >= latestCodex.timestamp
      ? { runtimeId: 'claude-code' as const, timestamp: latestClaude.timestamp }
      : { runtimeId: latestCodex.runtime ?? 'codex' as const, timestamp: latestCodex.timestamp };
  if (!latest || latest.runtimeId === runtimeId) return conversation.transcriptBoundaries;
  return [
    ...conversation.transcriptBoundaries.filter((boundary) => boundary.turnId !== turnId),
    {
      id: `runtime-switch-${turnId}`,
      turnId,
      runtimeId,
      timestamp,
      message: `Continuing with ${RUNTIME_LABELS[runtimeId]}. Previous messages were included as context.`,
    },
  ];
}

/**
 * Tell the host to throw away a conversation's runtime session.
 *
 * Sprint 99 (E4): this is NOT a switch-time operation any more. Switching threads
 * is a view change and must never tear a session down. It fires only when a
 * conversation is genuinely discarded — /clear, delete, or an explicit close —
 * and it targets exactly ONE conversation, never "all providers".
 */
function resetProviderSession(conversationId: string): void {
  vscode.postMessage({ type: 'conversation:reset', conversationId });
}

function focusComposerSoon(): void {
  if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => {
    // Wait through the panel-unmount frame. Otherwise the browser may move
    // focus back to <body> when the selected row disappears after we focus.
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')?.focus();
    });
  });
}

const DEFAULT_CODEX_STATUS: CodexSidebarStatus = {
  enabled: false,
  state: 'disabled',
  version: null,
  authMethod: null,
  email: null,
  plan: null,
  error: null,
  diagnostics: [],
  repairCommand: null,
  binaryPath: null,
  compatibility: null,
};

// ── Context window estimation ─────────────────────────────────────────
// Disabled: our heuristics were inaccurate and too aggressive.
// AI agents (Claude Code, Codex) manage their own context via compaction.
// Claude Code emits compact_boundary events which we already display.
// TODO: revisit with per-turn input_tokens from SDK if needed.

function computeContextState(_turns: AgentConversationTurn[]) {
  return { estimatedTokens: 0, contextUsagePercent: 0, showContextWarning: false };
}

function reconciledModelId(models: ModelOption[], id: string): string | undefined {
  return models.find((model) => (
    model.id === id
    || model.resolvedModel === id
    || model.aliases?.includes(id)
  ))?.id;
}

function getCodexCompatibilityNoticeKey(status: CodexSidebarStatus): string | null {
  const compatibility = status.compatibility;
  if (status.state !== 'ready' || !compatibility || compatibility.state === 'compatible') {
    return null;
  }

  const caps = compatibility.capabilities;
  return [
    status.version ?? 'unknown',
    compatibility.state,
    caps.approvals ? 'approvals' : 'no-approvals',
    caps.requestUserInput ? 'question' : 'no-question',
    caps.planUpdates ? 'plan' : 'no-plan',
  ].join(':');
}

/** Stamp `conversationId` onto turns rehydrated from storage (pre-Sprint-99 saves lack it). */
function stampConversationId<T extends { conversationId?: string }>(turns: T[], conversationId: string): T[] {
  return turns.map((t) => (t.conversationId === conversationId ? t : { ...t, conversationId }));
}

interface RuntimeModelSelectionOptions {
  forSignIn?: boolean;
  confirmed?: boolean;
  forRole?: boolean;
  effort?: ThinkingEffort;
  limitSignInTurnId?: string;
}

interface LimitSignInRecovery {
  turnId: string;
  previousRuntime: PendingRuntimeSelection;
}

type ComposerSignIn = Omit<ComposerSignInRequest, 'type'> & {
  text: string;
  ready: boolean;
  browserOpened: boolean;
  limitRecovery?: LimitSignInRecovery;
};

type RoleSheetState =
  | { mode: 'make'; starter?: StarterIdV1 }
  | { mode: 'edit'; roleId: string; focus?: 'model' };

interface AISidebarState {
  workspacePath?: string;
  // ── Connection state (APP-GLOBAL) ──
  hasApiKey: boolean;
  isOnline: boolean;
  isCheckingConnectivity: boolean;
  ready: boolean;
  bootstrapGeneration: number;
  bootstrapError: string | null;
  sidebarStatusRevisions: Record<AgentId | 'discovery', number>;
  signedInBefore: AgentId[];
  /**
   * Sprint 108: `phase` is the LAST KNOWN answer for a runtime — it only
   * moves to 'checking' when nothing has been learned yet (genuine first
   * load). `refreshing` is the separate "a probe is in flight right now"
   * flag; a re-check must not discard a known ready/error phase, only flag
   * that a fresher answer is on the way. See runtimeAvailability.ts for how
   * a known phase overrides (or doesn't) the underlying status objects.
   */
  runtimeHydration: Record<AgentId, { phase: 'checking' | 'ready' | 'error'; error: string | null; refreshing: boolean }>;

  // ── Agent config: catalogs + availability (APP-GLOBAL) ──
  agenticEnabled: boolean;
  /**
   * Sprint 99 kill-switch (R15). When false the sidebar behaves as it did before
   * parallel chats: no rail, one conversation at a time, and "new chat" replaces
   * rather than adds. Defaults to TRUE so a config message that never arrives
   * cannot silently disable a shipped feature — the host turns it off explicitly.
   */
  agents: AgentInfo[];
  models: ModelOption[];

  // ── Editor context (APP-GLOBAL — one active editor regardless of thread count) ──
  selection: EditorSelection;
  activeFilePath: string | null;
  /** A task card's title, shown in the chip instead of its file path (#477). */
  activeFileLabel: string | null;
  /** The slide the person is on when the active file is an open deck (17 November): the chip names it. */
  activeSlide: CurrentSlide | null;
  currentBrowserContext: { url: string; title?: string; sharedWithAgent?: boolean; annotationMode?: boolean; screenshotPreview?: { dataUrl: string } | null; error?: string } | null;
  /** Sprint 134 (R20): the share question about the page in front, waiting above the message box. */
  browserShareQuestion: { pageId: string; title: string } | null;
  answerBrowserShareQuestion: (answer: 'share' | 'notNow', withoutAsking: boolean) => void;
  /** Sprint 194 R2: a booking's consent question, shown in the chat it was asked in, above the message box. */
  stepConsentQuestion: { conversationId: string; line: string; ask: string; allow: string; here: string } | null;
  answerStepConsent: (answer: 'allow' | 'only-when-here') => void;

  // ── Conversations (Sprint 99 R5 — the source of truth) ──
  /** Every OPEN conversation, keyed by id. */
  conversations: Record<string, ConversationState>;
  /** Which conversation the sidebar is currently showing. */
  activeConversationId: string | null;

  // ── Codex runtime status (APP-GLOBAL — one binary, one auth) ──
  codexEnabled: boolean;
  codexModels: ModelOption[];
  /** Sprint 139 (R4): the catalog's Claude default, which a refused-model card offers. */
  defaultClaudeModel: string;
  globalClaudeModel: string;
  codexStatus: CodexSidebarStatus;
  dismissedCodexNoticeKey: string | null;

  // ── OpenCode / ACP availability (APP-GLOBAL) ──
  opencodeEnabled: boolean;
  acpProviders: AcpProviderFlags;
  byokProviderModels: Record<string, ByokModelOption[]> | undefined;

  // ── Sprint 103 R6: per-runtime capability map (APP-GLOBAL, host-provided) ──
  runtimeCapabilities: Record<string, RuntimeCapabilityFlags>;
  /** Default-on host kill-switch; false removes UI and sends Auto. */
  composerThinkingEffortEnabled: boolean;
  /** Live session capabilities keyed by durable conversation and runtime. */
  thinkingEffortCapabilities: Record<string, Partial<Record<AgentId, ThinkingEffortCapability>>>;
  /** Concise non-blocking invalidation/downgrade notices, isolated by conversation. */
  thinkingEffortNotices: Record<string, string>;

  // ── Chat history (APP-GLOBAL) ──
  savedConversations: SavedConversationV2[];
  showHistoryPanel: boolean;
  /**
   * Sprint 133 (R6): the welcome's landing — "Ask Claude about this project"
   * in the new chat's message box, until that chat has a message.
   */
  landingPlaceholder: { conversationId: string; runtimeId: AgentId; text: string } | null;
  /** The landing waits until its runtime's model is known (OpenCode's needs the providers' keys first). */
  pendingLanding: { runtimeId: AgentId; text: string; since: number; start?: ChatStartMessage; statusChatId?: string } | null;
  openLandingChat: (runtimeId: AgentId, text: string, fromStatus?: boolean) => void;
  applyPendingLanding: () => void;
  /**
   * Sprint 140 (R5): the host's "open a visible chat with this request in this AI": a new chat in front (a blank
   * one reused), the AI chosen, then the text sent at once or put in the box with the cursor at its end.
   */
  startChatFromHost: (request: ChatStartMessage) => void;
  /** Sprint 140 (R8): the empty sheet's starting place, from the host; Sprint 183 PR 8: and the ready request while it is due. */
  startingPlace: { places: StartingPlacesByAgent; hasAbout: boolean; readyRequest: StartingReadyRequest | null } | null;
  /** Sprint 140 (R8, D4): a fill for the composer of one chat, with where the cursor waits; ChatInput takes it. */
  composerFill: { conversationId: string; text: string; cursor: number; nonce: number } | null;
  // ── Sprint 186 (R6, R7): the team ──
  teamRoles: TeamRoleV1[];
  teamUnreadable: UnreadableRoleV1[];
  roleSkills: RoleSkill[];
  /** The make/edit sheet: a starter or blank to make, or a role to edit. */
  roleSheet: RoleSheetState | null;
  /** The role card opened from the head. */
  roleCardOpen: boolean;
  /** A save the sheet waits on, and its failure words. */
  roleSave: { requestId: string; error?: string; then?: { open: boolean; fill?: string }; applyRunsOn?: { conversationId: string; value: RoleRunsOn } } | null;
  /** The newest "read its notes" fact per chat, from the host. */
  /** The model's name as the composer shows it, for the role head (one naming, never a catalogue id). */
  composerModelLabel: string;
  /** A team action that failed and says why (a remove the trash refused). */
  teamNotice: string | null;
  dismissTeamNotice: () => void;
  setComposerModelLabel: (label: string) => void;
  /** Sprint 186 R9: per chat, what its AI said it can reach (skills, commands, agents, connectors), for its / list. */
  /**
   * Keyed by chat AND AI (review of #1265): a late report from a chat's earlier AI never replaces what its current
   * AI said.
   */
  reachByConversation: Record<string, Partial<Record<AgentId, Array<{ kind: string; name: string; description?: string; hint?: string; origin: 'ritemark' | 'project' | 'ai-own' }>>>>;
  /** Sprint 186 R3: per chat, what its latest role turn read first; `turnId` places the step at the top of that turn. */
  roleTurnContexts: Record<string, { roleId: string; turnId?: string; notesCount?: number; notesTruncated?: boolean; startsWithSkills?: string[]; unreadable?: string }>;
  /** Sprint 193 (PR 2): the messages between roles of the role whose chat asked for them (`roles/messages-request`). */
  roleMessages: RoleMessagesMessageV1 | null;
  /** Open a role's latest chat, or a new one; `fresh` always starts a new one; `fill` puts words in its box. */
  openRoleChat: (roleId: string, options?: { fresh?: boolean; fill?: string }) => void;
  /**
   * A role's Runs on with no model: the open chat moves to that AI with the chat's own model for it, or the first
   * one it offers, so the head and the next turn both say that AI (not just `selectedAgent`).
   */
  selectRoleRuntime: (runtimeId: AgentId, effort?: ThinkingEffort) => void;
  /** Make a role (a starter, or the sheet's fields) and, when asked, open its chat. */
  makeRole: (input: { starter?: StarterIdV1; fields?: RoleFieldsV1 }, then?: { open: boolean; fill?: string }) => void;
  saveRole: (roleId: string, fields: RoleFieldsV1) => void;
  removeRole: (roleId: string) => void;
  openRoleSheet: (sheet: RoleSheetState) => void;
  closeRoleSheet: () => void;
  setRoleCardOpen: (open: boolean) => void;
  /** Put words in the open chat's box, focused, the cursor at `cursor`; `origin` tells the host where they came from. */
  fillComposer: (text: string, cursor: number, origin?: { readyRequest?: 'what_is_here' | 'what_for'; startingPoint?: StartingPlace; fromHome?: true }) => void;
  /**
   * Sprint 143 (#544, R3a): Continue with <AI> on the waiting line and the busy card: stop this chat's turn if it
   * still runs, continue the chat with that AI, and put the message back in the box.
   */
  continueWithAlternative: (runtimeId: AgentId, modelId: string, text: string) => void;
  takeComposerFill: () => void;
  /** Sprint 140 (D4): the open chat's box holds no words, so the starting points show. */
  composerEmpty: boolean;
  setComposerEmpty: (empty: boolean) => void;
  conversationRolloutMode: 'unknown' | 'legacy' | 'host-canonical' | 'host-compat';
  /**
   * Sprint 152 (R5): how many conversations the sidebar asked for as it started (the one it showed before a reload, the
   * store's selected one) are still on their way; both can be at once. Until they land the view can't tell the chat
   * from the sign-in (startLook.ts).
   */
  startConversationsPending: number;
  /** Current host flag; absent on an older host means enabled. */
  durableAgentConversationsEnabled: boolean;
  hostConversations: ConversationSummaryV1[];
  earlierConversations: ConversationSummaryV1[];
  pinnedConversationIds: string[];
  conversationStoreNotice: string | null;
  /**
   * Sprint 155 (PR 2): each chat's document (the newest file it changed that still exists) and its icon, from the
   * host's `chat-documents`; a chat without one is absent. `frontDocumentPath` is the document in front, as the
   * host compares it, which All chats orders by.
   */
  chatDocuments: Record<string, ChatDocumentView>;
  frontDocumentPath: string | null;
  openedSourceLink: { id: string; path: string } | null;
  /** Sprint 155 (PR 2): the person's click on the head's icon; the host brings the chat's document forward. */
  bringChatDocumentForward: (conversationId: string) => void;

  // ── Composer state, keyed per thread (Sprint 99 R14 / E5) ──
  /**
   * Queued follow-up prompt per conversation. Lives in the store rather than in
   * `ChatInput` state because the rail needs it too: a thread with a queued
   * prompt is NOT idle and must not offer a close × (Resolved Gap 4).
   */
  promptQueues: PromptQueues;
  /** Unsent draft text per conversation, so switching threads loses nothing. */
  composerDrafts: ComposerSlots;
  /**
   * Sprint 104 (#162): enqueue a captured prompt for its target conversation.
   * Returns 'full' (cap 10) without mutating anything, else 'queued'.
   */
  enqueuePrompt: (item: Omit<QueueItem, 'id' | 'status' | 'createdAt'>) => 'queued' | 'full';
  /*
   * Sprint 117 (R1/R6): there is deliberately NO comment-task ledger here any
   * more. The Sprint 105 `commentTasks` record lived in webview memory, was
   * keyed by queue item id, and was finalised per CONVERSATION rather than per
   * turn — so one terminal event marked every running comment task done (audit
   * F16, F22). The host owns the ledger; the sidebar only runs the queue.
   */
  removeQueued: (conversationId: string, itemId: string) => void;
  editQueued: (conversationId: string, itemId: string, displayText: string, prompt: string) => void;
  moveQueued: (conversationId: string, itemId: string, direction: -1 | 1) => void;
  retryQueued: (conversationId: string, itemId: string) => void;
  /** Explicit user resume after a failed/cancelled turn paused the queue. */
  resumeQueue: (conversationId: string) => void;
  /** Dispatch the head item when the target conversation is truly ready. */
  maybeDrainQueue: (conversationId: string) => void;
  setComposerDraft: (conversationId: string, text: string) => void;
  composerSignIn: ComposerSignIn | null;
  limitSignInFailures: Record<string, { turnId: string; runtimeId: AgentId }>;
  startLimitSignIn: (turnId: string, confirmed?: boolean) => boolean;
  composerSignInFailure: Exclude<ComposerSignInResult['outcome'], 'ready' | 'stopped'> | null;
  startComposerSignIn: (text: string, dictating: boolean, limitRecovery?: LimitSignInRecovery) => boolean;
  cancelComposerSignIn: () => void;
  reopenComposerSignIn: () => void;
  sendAfterComposerSignIn: (text: string, dictating: boolean, send: () => void) => void;

  // ── Setup state (Claude Code) (APP-GLOBAL) ──
  setupStatus: SetupStatus | null;
  environmentStatus: AgentEnvironmentStatus | null;
  setupInProgress: boolean;
  setupError: string | null;
  /** Chat-visible lifecycle for the shared browser sign-in flow. */
  claudeLoginState: ClaudeLoginState;
  /** Failed turn whose recovery card started the current browser sign-in. */
  claudeLoginTurnId: string | null;
  /** Acknowledged recovered turns stay out of the transcript after navigation/reload. */
  dismissedAuthRecoveryTurnIds: string[];
  hasSeenWelcome: boolean;
  claudeSdkVersion: string | null;

  // ── Onboarding state (APP-GLOBAL) ──
  onboardingStatus: OnboardingStatus | null;
  firstSignInRuntimeDecided: boolean;
  onboardingDismissed: boolean;
  onboardingInstallStates: Record<OnboardingDependency, OnboardingInstallState>;
  /**
   * Sprint 160 (#696): what each sign-in card on "Almost there!" shows beyond its AI's state, from the host
   * (`onboarding:sign-in`): whether the running sign-in's page can open again, and the card's line.
   */
  sheetSignIns: Record<SheetSignInAi, SheetSignInView>;
  /** Pictures with ChatGPT (#800): the card to be found, and since when (`signInAttention.ts`). */
  signInAttention: { ai: SheetSignInAi; since: number } | null;

  // ── Discovered agents/commands from .claude/ (APP-GLOBAL) ──
  discoveredAgents: DiscoveredAgent[];
  discoveredCommands: DiscoveredCommand[];

  // ── Pinned agent (set via Launch Chat from Agent Library) (APP-GLOBAL) ──
  /**
   * Sprint 186 R8: @Writer in the composer: Send takes the message to that role's own chat (the Experience lead,
   * 9 December: "@ someone = take it to them"). The chip shows it until it is sent or removed.
   */
  mentionedRole: { conversationId: string; roleId: string } | null;
  setMentionedRole: (roleId: string | null) => void;
  /**
   * The AI the person last chose (the host's `selectedAgent`): a role that names no AI starts a new chat there, as
   * a comment's @writer does (review of #1261: one rule).
   */
  lastChosenAgent: AgentId;
  /** The message on its way into the role's chat: taken by that chat's send (`takeRoleHandoff`). */
  roleHandoff: { conversationId: string; from?: { conversationId: string; title: string }; context?: string } | null;
  /**
   * Open the role's chat (its latest, or a new one when that is busy) and send `prompt` there on the role's AI, with
   * a "From:" chip and this chat's last answer as context. The source chat changes nothing; the host notes
   * "Sent to Writer" in it. False when the role is gone.
   */
  sendToRole: (roleId: string, prompt: string, options?: RoleSendOptions) => boolean;
  /** The AI an @role message would run on now: the role's own, else the chat it would land in (review of #1260, E). */
  roleSendRuntime: (roleId: string) => AgentId | null;
  pinnedAgent: string | null;
  pinnedAgentContent: string | null;
  pinnedAgentDismissal: string | null;
  setPinnedAgent: (agentId: string | null) => void;
  clearPinnedAgentContent: () => void;
  clearPinnedAgentDismissal: () => void;
  requestPinAgent: (agentId: string, filePath: string) => void;

  // ── Appearance (APP-GLOBAL) ──
  chatFontSize: number;

  // ── Multi-conversation actions (Sprint 99) ──
  /** Create a new empty thread and make it active. Never touches existing threads. */
  createConversation: () => string;
  /** Switch which thread the sidebar shows. Never resets or tears down anything. */
  switchConversation: (id: string) => void;
  /** Ids of every open thread, in creation order. */
  listOpenConversations: () => string[];
  /** User pressed "+". Refocus an existing blank or create a conversation. */
  requestNewThread: () => void;
  /** Restore persisted transcript fields into the active thread (webview state restore). */
  restoreActiveConversation: (partial: Partial<ConversationState>) => void;

  // ── Actions ──
  selectAgent: (agentId: AgentId) => void;
  selectModel: (modelId: string) => void;
  /** Atomically apply the runtime + its model to the active conversation. */
  /**
   * `forRole`: a role's own AI (opening Writer, who runs on OpenCode). It moves this chat only and leaves "the AI
   * last chosen" alone: that is the person's pick for plain chats (the Experience lead, PR 1261 follow-up).
   */
  selectRuntimeModel: (runtimeId: AgentId, modelId: string, options?: RuntimeModelSelectionOptions) => void;
  /**
   * Sprint 128 (R9): a model or runtime switch that would end Claude's running
   * background work waits here for the user's answer in a dialog.
   */
  backgroundSwitch: { conversationId: string; runtimeId: AgentId; modelId: string; taskCount: number; options?: RuntimeModelSelectionOptions } | null;
  confirmBackgroundSwitch: () => void;
  cancelBackgroundSwitch: () => void;
  setPendingRuntime: (partial: Partial<PendingRuntimeSelection>) => void;
  setThinkingEffort: (effort: ThinkingEffort) => void;
  clearThinkingEffortNotice: () => void;
  sendAgentMessage: (prompt: string, attachments?: FileAttachment[], options?: { skipActiveFile?: boolean; skipBrowserContext?: boolean; hiddenContext?: string; mentionedAgentPaths?: string[]; slideAtSend?: SlideAtSend | null }) => void;
  cancelRequest: () => void;
  /** Sprint 128: stop one background task (its card's stop button). */
  stopBackgroundTask: (conversationId: string, subagent: SubagentProgress) => void;
  /**
   * Detach the editor selection from the chat input context. Does NOT clear
   * the editor's actual selection — only the chat-side reference. Sprint 62
   * S5 default behaviour (per bonus-track tracking doc, Open Question).
   */
  dismissSelectedContext: () => void;
  /**
   * Build the LLM-facing prompt block describing the current editor
   * selection. Returns undefined if no selection. Used internally by
   * sendAgentMessage and sendCodexMessage to inject selection context
   * into the hidden prompt prefix without showing it in the chat bubble.
   */
  buildSelectionContextBlock: () => string | undefined;
  applyWidget: (widget: WidgetData) => void;
  discardWidget: (messageId: string) => void;
  configureApiKey: () => void;
  clearChat: () => void;
  startInstall: () => void;
  startLogin: (recoveryTurnId?: string) => void;
  dismissAuthRecovery: (turnId: string) => void;
  openApiKeySettings: () => void;
  openGitDownload: () => void;
  openNodeDownload: () => void;
  recheckSetup: () => void;
  approvePlan: (turnId: string) => void;
  rejectPlan: (turnId: string, feedback?: string) => void;
  answerAgentQuestion: (turnId: string, question: AgentQuestion, answers: Record<string, string>) => void;
  dismissWelcome: () => void;
  /** `slideAtSend`: the deck slide the composer's chip showed (17 November); left out, the host reads the slide in front. */
  sendCodexMessage: (prompt: string, attachments?: FileAttachment[], requestedMode?: 'auto' | 'ask' | 'plan', skipBrowserContext?: boolean, skipActiveFile?: boolean, slideAtSend?: SlideAtSend | null) => void;
  selectCodexModel: (modelId: string) => void;
  /** Select an OpenCode model. compositeValue is the full "opencode:<provider>/<model>" string. */
  selectOpenCodeModel: (compositeValue: string) => void;
  /** Send a message to the OpenCode (ACP) runtime. */
  sendOpenCodeMessage: (prompt: string, attachments?: FileAttachment[], options?: { skipActiveFile?: boolean; slideAtSend?: SlideAtSend | null }) => void;
  /** Sprint 180 PR 6: a Gemini turn, on the same ACP path as OpenCode's. */
  sendGeminiMessage: (prompt: string, attachments?: FileAttachment[], options?: { skipActiveFile?: boolean; slideAtSend?: SlideAtSend | null }) => void;
  /** Sprint 180 PR 6: the Gemini models agy offers, by its names (the host sends them; empty before the first answer). */
  geminiModels: Array<{ value: string; name: string }>;
  /** Sprint 180 PR 6: Gemini's readiness from the host (agy's own answer); null before the first. */
  geminiAvailability: RuntimeAvailability | null;
  handleCodexApproval: (requestId: string | number, approved: boolean, alwaysAllow?: boolean) => void;
  /** Respond to a Claude Ask-mode file-write/shell-command approval card. */
  handleAgentToolApproval: (requestId: string, approved: boolean) => void;
  answerCodexQuestion: (turnId: string, question: CodexQuestion, answers: Record<string, string>) => void;
  approveCodexPlan: (turnId: string) => void;
  /** Sprint 103 R5: with feedback → "Keep planning" (new plan-mode turn); without → discard. */
  discardCodexPlan: (turnId: string, feedback?: string) => void;
  startCodexLogin: () => void;
  logoutCodex: () => void;
  refreshCodexStatus: () => void;
  repairCodex: () => void;
  dismissCodexNotice: (key: string) => void;
  dismissContinuationNotice: (conversationId: string) => void;
  dismissCurrentPlan: (key: string) => void;
  reloadWindow: () => void;
  openAgentSettings: () => void;
  recheckConnectivity: () => void;

  // ── Onboarding actions ──
  installDependency: (dep: OnboardingDependency) => void;
  recheckDependencies: () => void;
  dismissOnboarding: () => void;
  /** Sprint 160 (#696): a sign-in card's Cancel, the same stop as Home's. */
  cancelSignIn: (ai: SheetSignInAi) => void;
  /** Sprint 160 (#696): a sign-in card's "Open the page again". */
  reopenSignIn: (ai: SheetSignInAi) => void;

  // ── Chat history actions ──
  loadConversationList: () => void;
  saveCurrentConversation: () => void;
  loadSavedConversation: (id: string) => void;
  startNewConversation: () => void;
  toggleHistoryPanel: () => void;
  setPinnedConversationIds: (ids: string[]) => void;
  pinConversation: (id: string) => void;
  unpinConversation: (id: string) => void;
  renameHostConversation: (id: string, title: string) => void;
  moveEarlierConversation: (id: string) => void;
  deleteHostConversation: (id: string, stopRunning?: boolean, recovery?: boolean) => void;

  // ── Internal: message handler ──
  handleExtensionMessage: (message: ExtensionMessage) => void;
}

type ConversationRequestWithoutId = ConversationRequest extends infer Request
  ? Request extends { requestId: string }
    ? Omit<Request, 'requestId'>
    : never
  : never;

function postConversationRequest(message: ConversationRequestWithoutId): void {
  sendConversationRequest({ ...message, requestId: nextId() } as ConversationRequest);
}

/** Sprint 186 (R6): the role's newest chat, open or saved. */
/** A chat id the host minted (a UUID): only such a chat can be opened from a "From:" chip. */
const SAVED_CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function conversationIsBusy(conversation: ConversationState): boolean {
  return conversation.agentConversation.some((t) => t.isRunning) || conversation.codexConversation.some((t) => t.isRunning);
}

/** What a composer send carries besides its words; an @role send passes it on (review of #1260, B). */
export interface RoleSendOptions {
  attachments?: FileAttachment[];
  skipActiveFile?: boolean;
  skipBrowserContext?: boolean;
  slideAtSend?: SlideAtSend | null;
}

/** Start a plain chat using the app-wide choices when leaving a role chat. */
function plainChatSelection(state: AISidebarState, runtimeId = state.lastChosenAgent): Partial<ConversationState> {
  const selectedModel = reconciledModelId(state.models, state.globalClaudeModel)
    ?? reconciledModelId(state.models, state.defaultClaudeModel)
    ?? state.models[0]?.id
    ?? (state.globalClaudeModel || state.defaultClaudeModel);
  const codexSelectedModel = defaultCodexModelId(state.codexModels) ?? '';
  const geminiSelectedModel = state.geminiModels[0]?.value ?? '';
  const modelId = resolveAvailableRuntimeModel(runtimeId, {
    claude: selectedModel, codex: codexSelectedModel, opencode: '', gemini: geminiSelectedModel,
  }, {
    claude: state.models, codex: state.codexModels, opencode: state.byokProviderModels,
    acpProviders: state.acpProviders, gemini: state.geminiModels,
  }) ?? (runtimeId === 'claude-code' ? selectedModel : '');
  return {
    selectedAgent: runtimeId, selectedModel, codexSelectedModel, geminiSelectedModel,
    opencodeSelectedModel: runtimeId === 'opencode' && modelId ? `opencode:${modelId}` : '',
    pendingRuntime: { runtimeId, modelId, mode: 'auto' },
  };
}

function composerAvailabilities(state: AISidebarState) {
  return deriveRuntimeAvailabilities({ ...state, geminiAvailability: state.geminiAvailability ?? undefined });
}

function readyChatDefault(state: AISidebarState, availabilities: RuntimeAvailabilities): AgentId | undefined {
  return availabilities[state.lastChosenAgent].usable ? state.lastChosenAgent
    : RUNTIME_ORDER.find((id) => availabilities[id].usable);
}

/** The role's latest chat when it is loaded and free: an @role message lands there, else in a new chat. */
function freeRoleChat(state: Pick<AISidebarState, 'conversations' | 'hostConversations'>, roleId: string): ConversationState | undefined {
  const latest = latestRoleConversationId(state, roleId);
  const chat = latest ? state.conversations[latest] : undefined;
  return chat && !conversationIsBusy(chat) ? chat : undefined;
}

function latestRoleConversationId(state: Pick<AISidebarState, 'conversations' | 'hostConversations'>, roleId: string): string | null {
  let best: { id: string; at: number } | null = null;
  for (const summary of state.hostConversations) {
    if (summary.roleId !== roleId) continue;
    const at = Date.parse(summary.lastActivityAt);
    if (!best || at > best.at) best = { id: summary.conversationId, at };
  }
  for (const conversation of Object.values(state.conversations)) {
    if (conversation.roleId !== roleId) continue;
    if (!best || conversation.createdAt > best.at) best = { id: conversation.id, at: conversation.createdAt };
  }
  return best?.id ?? null;
}

const initialConversation = createConversationState(generateId());

/** Sprint 130: `conversation/get` requests made for a card's background load, by request id. */
const backgroundLoads = new Map<string, (projection: ConversationProjectionV1 | null) => void>();
/** Sprint 130 (W13): host tasks stopped before their prompt reached a queue. */
const droppedTasks = new Set<string>();

let legacyInventorySent = false;
type LegacyMigrationBatch = ReturnType<typeof discoverLegacyConversationCandidates>;
let pendingLegacyMigrationBatches: LegacyMigrationBatch[] = [];

function startLegacyInventoryMigration(candidates: LegacyMigrationBatch): void {
  legacyInventorySent = true;
  pendingLegacyMigrationBatches = buildLegacyMigrationBatches(candidates);
  const first = pendingLegacyMigrationBatches.shift();
  if (first) postConversationRequest({ type: 'legacy/import-batch', records: first });
}

/** Test-only: allow a fresh migration handshake in the same process. */
export function resetConversationMigrationGuardForTest(): void {
  legacyInventorySent = false;
  pendingLegacyMigrationBatches = [];
}

export const useAISidebarStore = create<AISidebarState>((set, get) => {
  let pendingRoleLoad: { requestId: string; roleId: string; onLoaded: () => void } | undefined;

  function loadRole(roleId: string, onLoaded: () => void) {
    const requestId = nextId();
    pendingRoleLoad = { requestId, roleId, onLoaded };
    vscode.postMessage({ type: 'roles/load', requestId, roleId });
  }

  // ── Conversation write helpers ───────────────────────────────────────────
  // Everything that mutates a conversation goes through these so the active
  // conversation's mirror can never drift from the map.

  /** Commit a whole conversation object, refreshing the mirror when it is active. */
  function commitConversation(next: ConversationState): void {
    const state = get();
    set({ conversations: { ...state.conversations, [next.id]: next } });
  }

  /**
   * Apply a partial update to ONE conversation. No-ops (with no warning — the
   * caller already resolved the id) if the conversation is not open.
   */
  function patchConversation(
    id: string | null,
    updater: (conversation: ConversationState) => Partial<ConversationState> | null,
  ): void {
    if (!id) return;
    const conversation = get().conversations[id];
    if (!conversation) return;
    const partial = updater(conversation);
    if (!partial) return;
    commitConversation({ ...conversation, ...partial });
  }

  function followReadyChatDefault(): void {
    const state = get();
    const chat = activeConversation();
    if (!chat?.usesNoAiDefault || state.composerSignIn || state.pendingLanding || state.landingPlaceholder
      || !isConversationEmpty(chat) || chat.sentTo?.length || queueFor(state.promptQueues, chat.id).length
      || roleIdOfConversation(state.conversations, state.hostConversations, chat.id)) return;

    const runtimeId = readyChatDefault(state, composerAvailabilities(state));
    if (!runtimeId) return;
    const selection = runtimeId === chat.pendingRuntime.runtimeId ? undefined : plainChatSelection(state, runtimeId);
    patchConversation(chat.id, () => ({
      ...selection,
      usesNoAiDefault: false,
      ...(selection?.pendingRuntime ? {
        pendingRuntime: { ...chat.pendingRuntime, runtimeId, modelId: selection.pendingRuntime.modelId },
      } : {}),
    }));
  }

  function finishComposerSignIn(pending: ComposerSignIn, outcome: Exclude<ComposerSignInResult['outcome'], 'ready'>): void {
    const { conversationId, runtimeId, limitRecovery } = pending;
    const state = get();
    set({
      composerSignIn: null,
      composerSignInFailure: limitRecovery || outcome === 'stopped' ? null : outcome,
      ...(limitRecovery ? {
        limitSignInFailures: { ...state.limitSignInFailures, [conversationId]: { turnId: limitRecovery.turnId, runtimeId } },
      } : {}),
    });
    const chat = get().conversations[conversationId];
    if (limitRecovery && chat?.pendingRuntime.runtimeId === runtimeId) {
      const previous = limitRecovery.previousRuntime;
      if (get().activeConversationId === conversationId) {
        get().selectRuntimeModel(previous.runtimeId, previous.modelId, { forSignIn: true, confirmed: true });
      } else {
        // Switching chats also stops sign-in. Restore the departed chat without selecting it in the host.
        patchConversation(conversationId, () => ({ selectedAgent: previous.runtimeId, pendingRuntime: previous }));
        const summary = get().hostConversations.find((item) => item.conversationId === conversationId);
        if (summary && get().conversationRolloutMode !== 'legacy' && previous.modelId) {
          postConversationRequest({
            type: 'conversation/set-composer-preference', conversationId,
            bindingGeneration: summary.bindingGeneration, agentId: previous.runtimeId, modelId: previous.modelId,
          });
        }
      }
    }
    followReadyChatDefault();
  }

  /** Patch the last turn of a conversation's Claude transcript. */
  function patchLastAgentTurn(
    id: string | null,
    updater: (turn: AgentConversationTurn) => AgentConversationTurn | null,
    options: { requireRunning?: boolean } = { requireRunning: true },
  ): void {
    patchConversation(id, (conversation) => {
      const conv = [...conversation.agentConversation];
      const lastTurn = conv[conv.length - 1];
      if (!lastTurn) return null;
      if (options.requireRunning && !lastTurn.isRunning) return null;
      const nextTurn = updater(lastTurn);
      if (!nextTurn) return null;
      conv[conv.length - 1] = nextTurn;
      return { agentConversation: conv };
    });
  }

  /** Patch a Codex/OpenCode turn, defaulting to the latest for unscoped messages. */
  function patchCodexTurn(
    id: string | null,
    updater: (turn: CodexConversationTurn) => CodexConversationTurn | null,
    options: { requireRunning?: boolean; turnId?: string } = { requireRunning: true },
  ): void {
    patchConversation(id, (conversation) => {
      const conv = [...conversation.codexConversation];
      const index = options.turnId === undefined ? conv.length - 1 : conv.findIndex((turn) => turn.id === options.turnId);
      const turn = conv[index];
      if (!turn) return null;
      if (options.requireRunning && !turn.isRunning) return null;
      const nextTurn = updater(turn);
      if (!nextTurn) return null;
      conv[index] = nextTurn;
      return { codexConversation: conv };
    });
  }

  /** The conversation the composer is bound to (spec R14: the ACTIVE thread). */
  /**
   * Sprint 180 PR 6: one ACP turn, OpenCode's or Gemini's (the same turn shape and host message; `model` bare).
   * Was sendOpenCodeMessage's body.
   */
  /**
   * Sprint 186 R8: the message @Writer carried into Writer's chat. Taken once by the send that goes there: the
   * prompt gets the source chat's last answer as context, and the turn (and its record) say where it came from.
   */
  function takeRoleHandoff(conversationId: string, turnId: string, fullPrompt: string): { prompt: string; from?: { conversationId: string; title: string } } {
    const handoff = get().roleHandoff;
    if (!handoff || handoff.conversationId !== conversationId) return { prompt: fullPrompt };
    set({ roleHandoff: null });
    if (handoff.from) {
      const from = handoff.from;
      patchConversation(conversationId, (c) => ({
        agentConversation: c.agentConversation.map((t) => (t.id === turnId ? { ...t, from } : t)),
        codexConversation: c.codexConversation.map((t) => (t.id === turnId ? { ...t, from } : t)),
      }));
    }
    return {
      prompt: handoff.context ? `${handoff.context}\n\n---\n\n${fullPrompt}` : fullPrompt,
      ...(handoff.from ? { from: handoff.from } : {}),
    };
  }

  function sendAcpTurn(
    runtime: 'opencode' | 'gemini',
    model: string,
    prompt: string,
    attachments?: FileAttachment[],
    options?: { skipActiveFile?: boolean; slideAtSend?: SlideAtSend | null },
  ): void {
    const conversation = activeConversation();
    if (!conversation) return;
    // Sprint 99 (E3): per-conversation guard.
    const lastTurn = conversation.codexConversation[conversation.codexConversation.length - 1];
    if (lastTurn?.isRunning) return;

    const selectionBlock = get().buildSelectionContextBlock();
    const fullPrompt = selectionBlock
      ? `${selectionBlock}\n\n---\n\n${prompt}`
      : prompt;


    const turn: CodexConversationTurn = {
      id: nextId(),
      conversationId: conversation.id,
      runtime,
      userPrompt: prompt,
      thinkingEffort: get().composerThinkingEffortEnabled
        ? conversation.thinkingEffortByRuntime[runtime] ?? 'auto'
        : 'auto',
      requestedPlanMode: false,
      activeFilePath: options?.skipActiveFile ? undefined : get().activeFilePath || undefined,
      activeFileLabel: options?.skipActiveFile ? undefined : get().activeFileLabel ?? undefined,
      attachments,
      streamingText: '',
      activities: [],
      pendingQuestion: undefined,
      executionContinuation: false,
      requiresPlanReview: false,
      planText: '',
      planExplanation: undefined,
      planSteps: [],
      planHandled: false,
      planDecision: undefined,
      isRunning: true,
      timestamp: Date.now(),
    };

    patchConversation(conversation.id, (c) => ({
      codexConversation: [...c.codexConversation, turn],
      transcriptBoundaries: withRuntimeSwitchBoundary(c, runtime, turn.id, turn.timestamp),
    }));
    vscode.postMessage({
      type: 'agent-execute',
      conversationId: conversation.id,
      conversationTurnId: turn.id,
      agentId: runtime,
      // The chat bubble shows the raw `prompt` (turn.userPrompt); the model
      // receives the handoff/selection-wrapped `fullPrompt`, same as Codex.
      ...takeRoleHandoff(conversation.id, turn.id, fullPrompt),
      displayPrompt: prompt,
      model,
      approvalMode: conversation.pendingRuntime.mode,
      thinkingEffort: turn.thinkingEffort ?? 'auto',
      skipActiveFile: options?.skipActiveFile,
      slideAtSend: options?.skipActiveFile ? null : options?.slideAtSend,
      attachments: attachments?.map((attachment) => ({
        id: attachment.id,
        kind: attachment.kind,
        name: attachment.name,
        data: attachment.data,
        mediaType: attachment.mediaType,
      })),
    });
  }

  function activeConversation(): ConversationState | null {
    const state = get();
    return state.activeConversationId ? state.conversations[state.activeConversationId] ?? null : null;
  }

  /** Resolve an inbound message to a target conversation id, or null to drop it. */
  function routeInbound(message: { type: string; conversationId?: string }): string | null {
    const state = get();
    return resolveInboundConversationId(message, {
      knownConversationIds: state.conversations,
      activeConversationId: state.activeConversationId,
    });
  }

  /** Persist ONE conversation. Background threads autosave without touching the active one. */
  function persistConversation(id: string): void {
    const state = get();
    if (state.conversationRolloutMode !== 'legacy') return;
    const conversation = state.conversations[id];
    if (!conversation) return;

    const hasContent = !isConversationEmpty(conversation);
    if (!hasContent) return;

    const title = generateTitle(
      conversation.agentConversation,
      conversation.chatMessages,
      conversation.codexConversation,
    );
    const now = Date.now();
    const existingConv = state.savedConversations.find((c) => c.id === id);

    saveConversation({
      id,
      title,
      agentId: conversation.selectedAgent,
      createdAt: existingConv?.createdAt || conversation.createdAt || now,
      updatedAt: now,
      agentConversation: conversation.agentConversation,
      codexConversation: conversation.codexConversation,
      chatMessages: conversation.chatMessages,
      conversationHistory: conversation.conversationHistory,
      // Sprint 103 R8: persist the thread's policy — a reload must never
      // silently widen Manual back to Auto.
      turnPolicy: {
        mode: conversation.pendingRuntime.mode,
        planFirst: conversation.pendingRuntime.planFirst === true,
      },
    });

    set({ savedConversations: listConversations() });
  }

  /**
   * Drop the conversation being switched away from if the user never used it
   * (spec R10: "an empty thread you switch away from is quietly auto-discarded").
   * Never discards the last remaining thread.
   */
  function discardIfEmptyOnSwitchAway(leavingId: string | null, arrivingId: string): Record<string, ConversationState> | null {
    const state = get();
    if (!leavingId || leavingId === arrivingId) return null;
    const leaving = state.conversations[leavingId];
    if (!leaving || !isConversationEmpty(leaving) || state.composerSignIn?.conversationId === leavingId) return null;
    if (Object.keys(state.conversations).length <= 1) return null;
    const next = { ...state.conversations };
    delete next[leavingId];
    return next;
  }

  /**
   * Repopulate the rail from the persisted open-thread set (R13).
   *
   * Threads whose stored record has gone (pruned by the 50-conversation cap, or
   * deleted) are simply skipped. The thread the user is already looking at is
   * kept active; it is only replaced when it is an untouched blank and there is
   * real restored work to show instead.
   */
  // ── Sprint 104 (#162) / Sprint 117: queue dispatch ─────────────────────

  /**
   * Sprint 117 (R5): put a captured item into ITS conversation's queue.
   *
   * Returns the queue's real answer. Draining is deliberately NOT done here so
   * the caller can acknowledge before a dispatch goes out — the host's
   * acceptance sequence wants the enqueue ack before the turn (D6).
   */
  function enqueueCaptured(
    input: Omit<QueueItem, 'id' | 'status' | 'createdAt'>,
  ): { outcome: 'queued' | 'full'; item: QueueItem } {
    const item: QueueItem = { ...input, id: nextId(), status: 'queued', createdAt: Date.now() };
    const result = enqueueItem(get().promptQueues, item);
    if (result.outcome === 'full') return { outcome: 'full', item };
    set({ promptQueues: result.queues });
    return { outcome: 'queued', item };
  }

  /**
   * Dispatch one captured queue item to ITS OWN conversation — which may be a
   * background thread. Mirrors the send functions' turn shapes but reads
   * nothing from the active conversation: everything was frozen at enqueue.
   */
  function dispatchQueueItem(item: QueueItem): void {
    const state = get();
    const conversation = state.conversations[item.conversationId];
    if (!conversation) {
      // Target thread is gone — drop the item rather than misroute it.
      set({ promptQueues: removeQueueItem(state.promptQueues, item.conversationId, item.id) });
      return;
    }
    try {
      set({ promptQueues: markQueueStatus(get().promptQueues, item.conversationId, item.id, 'sending') });
      // Sprint 117 (R1/R6): a comment task arrives with the turn id the HOST
      // already minted. Using it verbatim is what lets a terminal event find
      // exactly this task instead of every running one (audit F22).
      const turnId = item.conversationTurnId ?? nextId();
      if (item.runtimeId === 'claude-code') {
        const turn: AgentConversationTurn = {
          id: turnId,
          conversationId: item.conversationId,
          userPrompt: item.displayText,
          thinkingEffort: item.thinkingEffort,
          activeFilePath: item.sourceDisplayPath,
          attachments: item.attachments,
          activities: [],
          isRunning: true,
          isPlan: false,
          planHandled: false,
          planDecision: undefined,
          planText: '',
          pendingQuestion: undefined,
          pendingPlanApproval: undefined,
          timestamp: Date.now(),
        };
        patchConversation(item.conversationId, (c) => ({
          agentConversation: [...c.agentConversation, turn],
          transcriptBoundaries: withRuntimeSwitchBoundary(c, 'claude-code', turn.id, turn.timestamp),
        }));
        vscode.postMessage({
          type: 'agent-execute',
          conversationId: item.conversationId,
          conversationTurnId: turn.id,
          agentId: 'claude-code',
          prompt: item.prompt,
          displayPrompt: item.displayText,
          // Model drift fix: pin the frozen model — never let the CLI's own
          // user config decide (falls back to the conversation selection).
          model: item.modelId || get().conversations[item.conversationId]?.selectedModel || undefined,
          attachments: item.attachments?.map((att) => ({ id: att.id, kind: att.kind, name: att.name, data: att.data, mediaType: att.mediaType })),
          approvalMode: item.autonomy,
          planFirst: item.planFirst,
          thinkingEffort: item.thinkingEffort,
          skipActiveFile: item.skipActiveFile,
          skipBrowserContext: item.skipBrowserContext,
          slideAtSend: item.skipActiveFile ? null : item.slideAtSend,
          mentionedAgentPaths: item.mentionedAgentPaths,
          // Sprint 117 (audit F11/F12): a comment turn names its own task and
          // its own document. Composer items send neither, so the host keeps
          // resolving the active file for them exactly as before.
          ...(item.taskId ? { taskId: item.taskId } : {}),
          ...(item.roleId ? { roleId: item.roleId } : {}),
          ...(item.source === 'card' ? { taskKind: 'card' } : {}),
          ...(item.sourceDisplayPath ? { sourceDisplayPath: item.sourceDisplayPath } : {}),
        });
      } else {
        const turn: CodexConversationTurn = {
          id: turnId,
          conversationId: item.conversationId,
          userPrompt: item.displayText,
          thinkingEffort: item.thinkingEffort,
          // Sprint 180 PR 6 (review of #1201): a queued Gemini prompt is drawn as Gemini's turn
          runtime: item.runtimeId === 'opencode' || item.runtimeId === 'gemini' ? item.runtimeId : 'codex',
          requestedPlanMode: item.planFirst,
          activeFilePath: item.sourceDisplayPath,
          attachments: item.attachments,
          streamingText: '',
          activities: [],
          pendingQuestion: undefined,
          executionContinuation: false,
          requiresPlanReview: false,
          planText: '',
          planExplanation: undefined,
          planSteps: [],
          planHandled: false,
          planDecision: undefined,
          isRunning: true,
          timestamp: Date.now(),
        };
        patchConversation(item.conversationId, (c) => ({
          codexConversation: [...c.codexConversation, turn],
          transcriptBoundaries: withRuntimeSwitchBoundary(c, item.runtimeId, turn.id, turn.timestamp),
        }));
        vscode.postMessage({
          type: 'agent-execute',
          conversationId: item.conversationId,
          conversationTurnId: turn.id,
          agentId: item.runtimeId,
          prompt: item.prompt,
          displayPrompt: item.displayText,
          model: item.modelId,
          approvalMode: item.autonomy,
          planFirst: item.planFirst,
          thinkingEffort: item.thinkingEffort,
          skipActiveFile: item.skipActiveFile,
          skipBrowserContext: item.skipBrowserContext,
          slideAtSend: item.skipActiveFile ? null : item.slideAtSend,
          attachments: item.attachments?.map((att) => ({ id: att.id, kind: att.kind, name: att.name, data: att.data, mediaType: att.mediaType })),
          ...(item.taskId ? { taskId: item.taskId } : {}),
          ...(item.roleId ? { roleId: item.roleId } : {}),
          ...(item.source === 'card' ? { taskKind: 'card' } : {}),
          ...(item.sourceDisplayPath ? { sourceDisplayPath: item.sourceDisplayPath } : {}),
        });
      }
      set({ promptQueues: removeQueueItem(get().promptQueues, item.conversationId, item.id) });
      // No local status write: `running` is the host's conclusion from the
      // conversation record for this exact turn (Sprint 117 D7).
    } catch (err) {
      // Keep the item visible with its error — never silently discard (R3).
      const reason = err instanceof Error ? err.message : String(err);
      set({
        promptQueues: markQueueStatus(get().promptQueues, item.conversationId, item.id, 'failed', reason),
      });
      // Sprint 130 (G6): a task's owner hears it, so its comment or card says
      // Failed instead of Queued forever.
      if (item.taskId) vscode.postMessage({ type: 'comment-task/dispatch-failed', taskId: item.taskId, message: reason });
    }
  }

  /**
   * Sprint 117 (R4, D5): run an accepted comment task in the conversation the
   * HOST named. The sidebar no longer picks a destination of its own — the old
   * "first ready thread of that runtime, else a new background thread" rule
   * (audit F20) chose silently and could never be shown to the user. The host
   * binds the conversation that is open in this sidebar at acceptance time.
   */
  function handleCommentTaskEnqueue(message: CommentTaskEnqueueMessage): void {
    const answer = (outcome: CommentTaskEnqueueOutcome, conversationId?: string): void => {
      vscode.postMessage({
        type: 'comment-task/enqueue-result',
        taskId: message.taskId,
        outcome,
        ...(conversationId ? { conversationId } : {}),
      });
    };

    // Sprint 130 (G2): a task-board card on its first handoff gets a NEW
    // conversation of its own. It joins the open set (the rail shows it while
    // it works) without becoming the open one, so the user's conversation and
    // focus stay where they are.
    // Sprint 155: a comment's new chat comes with the id the host chose, so a
    // second comment on the same document joins it before its first turn.
    if (message.newConversation) {
      const hostId = message.newConversation.conversationId;
      if (hostId && get().conversations[hostId]) {
        queueCommentTask(message, hostId, answer);
        return;
      }
      const conversation = createConversationState(hostId || generateId(), {
        selectedAgent: message.runtimeId,
        pendingRuntime: { runtimeId: message.runtimeId, modelId: message.modelId ?? '', mode: message.autonomy === 'ask' ? 'ask' : 'auto' },
      });
      set({ conversations: { ...get().conversations, [conversation.id]: conversation } });
      queueCommentTask(message, conversation.id, answer);
      return;
    }

    // The named conversation, never the visible one.
    if (get().conversations[message.conversationId]) {
      queueCommentTask(message, message.conversationId, answer);
      return;
    }
    // Sprint 130 (P1): a card's conversation is usually only in history after
    // a restart. Load it in the background (no switch, no focus) and queue
    // there. Sprint 155: a comment's too — its task goes to its document's
    // chat, which may be one the rail no longer holds. A chat that is not in
    // history either is still reported honestly rather than redirected (R1).
    if (get().conversationRolloutMode !== 'legacy') {
      loadConversationInBackground(message.conversationId, (loaded) => {
        if (loaded) queueCommentTask(message, message.conversationId, answer);
        else answer('no-conversation');
      });
      return;
    }
    answer('no-conversation');
  }

  /** Sprint 139 (R6): the model lists a restored chat is checked against. */
  function applyRoleRunsOn(runsOn: RoleRunsOn) {
    const state = get();
    const model = runsOn.model ?? roleDefaultModel(runsOn.runtime, {
      claude: state.models,
      codex: state.codexModels,
      opencode: state.byokProviderModels,
      acpProviders: state.acpProviders,
      gemini: state.geminiModels,
    }, state.defaultClaudeModel);
    const effort = runsOn.effort ?? 'auto';
    if (model) {
      state.selectRuntimeModel(runsOn.runtime, model, { forRole: true, effort });
    } else {
      state.selectRoleRuntime(runsOn.runtime, effort);
    }
  }

  function restoreCatalogs(): RestoreCatalogs {
    const state = get();
    return {
      claude: state.models,
      claudeDefault: state.defaultClaudeModel,
      codex: state.codexModels,
      opencodeEnabled: state.opencodeEnabled,
      acpProviders: state.acpProviders,
      byok: state.byokProviderModels,
    };
  }

  /** Load a conversation from durable history into the open set without opening it. */
  function loadConversationInBackground(conversationId: string, done: (loaded: boolean) => void): void {
    const requestId = nextId();
    backgroundLoads.set(requestId, (projection) => {
      if (!projection) {
        done(false);
        return;
      }
      const restored = reconcileRestoredModels(projectionToConversation(projection, undefined), restoreCatalogs());
      // The user may have opened it meanwhile; never replace a live copy.
      if (!get().conversations[restored.id]) {
        set({ conversations: { ...get().conversations, [restored.id]: restored } });
      }
      done(Boolean(get().conversations[conversationId]));
    });
    sendConversationRequest({ type: 'conversation/get', conversationId, requestId } as ConversationRequest);
  }

  function queueCommentTask(
    message: CommentTaskEnqueueMessage,
    conversationId: string,
    answer: (outcome: CommentTaskEnqueueOutcome, conversationId?: string) => void,
  ): void {
    // Stopped while its conversation loaded (W13): taken as queued, then
    // removed at once, as a drop of a queued prompt would be.
    if (droppedTasks.delete(message.taskId)) {
      answer('queued', conversationId);
      vscode.postMessage({ type: 'comment-task/dequeued', taskId: message.taskId });
      return;
    }
    const { outcome, item } = enqueueCaptured({
      conversationId,
      runtimeId: message.runtimeId,
      autonomy: message.autonomy,
      planFirst: false,
      modelId: message.modelId ?? undefined,
      thinkingEffort: (message.thinkingEffort as ThinkingEffort) ?? 'auto',
      prompt: message.prompt,
      displayText: message.displayText,
      source: message.sourceKind === 'card' ? 'card' : 'comment',
      taskId: message.taskId,
      conversationTurnId: message.conversationTurnId,
      ...(message.sourceDisplayPath ? { sourceDisplayPath: message.sourceDisplayPath } : {}),
      // Sprint 161: a comment on a deck's slide names its slide, as the composer's chip names one (checked field by field).
      ...(message.slideAtSend ? { slideAtSend: slideAtSendOf(message.slideAtSend) } : {}),
      ...(typeof message.roleId === 'string' && message.roleId ? { roleId: message.roleId } : {}),
    });

    // Audit F17: the queue's `full` answer used to be dropped on the floor and
    // the user was told the work was queued. It is now the reply.
    // The conversation id says where it was queued, so only a queued answer carries it.
    answer(outcome, outcome === 'queued' ? conversationId : undefined);
    if (outcome !== 'queued') return;
    // A host task is the user's own "run this now" (a comment's Send; a card's
    // Give, Retry, Ask for changes or answer). A turn the user stopped, or one
    // that failed, pauses this conversation's queue, which would otherwise hold
    // the task at Queued until Resume. When the task is next in line it runs
    // as Resume would; prompts the user queued earlier still wait for Resume.
    if (nextDispatchable(get().promptQueues, item.conversationId)?.id === item.id) get().resumeQueue(item.conversationId);
    else get().maybeDrainQueue(item.conversationId);
  }

  /**
   * Sprint 117: host→sidebar control messages handled ahead of the main
   * `ExtensionMessage` switch, so the comment-task bridge stays in one place.
   * Both variants are declared in the union, so this narrows properly.
   * Returns true when the message was consumed.
   */
  function handleHostControlMessage(message: ExtensionMessage): boolean {
    if (message.type === 'comment-task/enqueue') {
      handleCommentTaskEnqueue(message satisfies CommentTaskEnqueueMessage);
      return true;
    }

    // A stopped card's prompt that has not started yet leaves its queue, as if
    // the user had removed it there (the host hears `comment-task/dequeued`).
    // A prompt still on its way (its conversation loading from history) is
    // dropped when it arrives.
    if (message.type === 'comment-task/drop') {
      let found = false;
      for (const [conversationId, items] of Object.entries(get().promptQueues)) {
        const item = items.find((candidate) => candidate.taskId === message.taskId && candidate.status === 'queued');
        if (item) {
          found = true;
          get().removeQueued(conversationId, item.id);
        }
      }
      if (!found) droppedTasks.add(message.taskId);
      return true;
    }

    // "Open conversation" on a comment: show the task's own destination (R4).
    if (message.type === 'conversation/select') {
      if (message.conversationId) {
        // Sprint 148 (R8): from search, the matching message's turn is shown once the chat is drawn.
        requestTurnReveal(message.conversationId, typeof message.turnId === 'string' ? message.turnId : null);
        get().loadSavedConversation(message.conversationId);
      }
      return true;
    }

    return false;
  }

  return {
    // ── Initial state ──
    hasApiKey: false,
    isOnline: true,
    isCheckingConnectivity: false,
    ready: false,
    bootstrapGeneration: 0,
    bootstrapError: null,
    sidebarStatusRevisions: { 'claude-code': 0, codex: 0, opencode: 0, gemini: 0, discovery: 0 },
    runtimeHydration: {
      'claude-code': { phase: 'checking', error: null, refreshing: false },
      codex: { phase: 'checking', error: null, refreshing: false },
      opencode: { phase: 'checking', error: null, refreshing: false },
      // Gemini's own availability report carries its checking state.
      gemini: { phase: 'ready', error: null, refreshing: false },
    },

    agenticEnabled: false,
    agents: [],
    models: [],

    selection: { text: '', isEmpty: true, from: 0, to: 0 },
    activeFilePath: null,
    activeFileLabel: null,
    activeSlide: null,
    currentBrowserContext: null,
    browserShareQuestion: null,
    answerBrowserShareQuestion: (answer, withoutAsking) => {
      const question = get().browserShareQuestion;
      if (!question) return;
      set({ browserShareQuestion: null });
      vscode.postMessage({ type: 'browser:share-answer', pageId: question.pageId, answer, withoutAsking });
    },

    stepConsentQuestion: null,
    answerStepConsent: (answer) => {
      if (!get().stepConsentQuestion) return;
      set({ stepConsentQuestion: null });
      vscode.postMessage({ type: 'role/consent-answer', answer });
    },

    conversations: { [initialConversation.id]: initialConversation },
    activeConversationId: initialConversation.id,

    codexEnabled: false,
    codexModels: [],
    defaultClaudeModel: '',
    globalClaudeModel: '',
    codexStatus: DEFAULT_CODEX_STATUS,
    dismissedCodexNoticeKey: null,

    opencodeEnabled: false,
    acpProviders: { google: false, openai: false, anthropic: false, openrouter: false },
    byokProviderModels: undefined,

    // Mirrors src/runtime/capabilities.ts until the first agent:config arrives.
    runtimeCapabilities: {
      'claude-code': { planFirst: true, liveModeSwitch: true, structuredPlanSteps: false, thinkingEffortSource: 'model-catalog', browserContext: true, backgroundWork: true, unattendedRun: true, placed: true },
      'codex': { planFirst: true, liveModeSwitch: false, structuredPlanSteps: true, thinkingEffortSource: 'model-catalog', browserContext: true, backgroundWork: false, unattendedRun: true, placed: true },
      'opencode': { planFirst: false, liveModeSwitch: false, structuredPlanSteps: false, thinkingEffortSource: 'runtime-live', browserContext: false, backgroundWork: false, unattendedRun: true, placed: true },
      'gemini': { planFirst: false, liveModeSwitch: false, structuredPlanSteps: false, thinkingEffortSource: 'runtime-live', browserContext: false, backgroundWork: false, unattendedRun: false, placed: true },
    },
    composerThinkingEffortEnabled: true,
    thinkingEffortCapabilities: {},
    thinkingEffortNotices: {},

    savedConversations: [],
    showHistoryPanel: false,
    landingPlaceholder: null,
    pendingLanding: null,
    startingPlace: null,
    composerFill: null,
    teamRoles: [],
    teamUnreadable: [],
    roleSkills: [],
    roleSheet: null,
    roleCardOpen: false,
    roleSave: null,
    roleTurnContexts: {},
    roleMessages: null,
    reachByConversation: {},
    composerModelLabel: '',
    teamNotice: null,
    composerEmpty: true,
    conversationRolloutMode: 'unknown',
    startConversationsPending: 0,
    durableAgentConversationsEnabled: true,
    hostConversations: [],
    earlierConversations: [],
    pinnedConversationIds: [],
    conversationStoreNotice: null,
    chatDocuments: {},
    frontDocumentPath: null,
    openedSourceLink: null,

    promptQueues: {},
    composerDrafts: {},
    setupStatus: null,
    environmentStatus: null,
    setupInProgress: false,
    setupError: null,
    claudeLoginState: 'idle',
    claudeLoginTurnId: null,
    dismissedAuthRecoveryTurnIds: [],
    hasSeenWelcome: false,
    claudeSdkVersion: null,

    onboardingStatus: null,
    firstSignInRuntimeDecided: false,
    onboardingDismissed: false,
    onboardingInstallStates: {
      'git': 'unknown',
      'node': 'unknown',
      'claude-cli': 'unknown',
      'codex-cli': 'unknown',
    },
    sheetSignIns: { claude: { page: false, line: null }, chatgpt: { page: false, line: null } },
    signInAttention: null,

    chatFontSize: 13,
    discoveredAgents: [],
    discoveredCommands: [],
    mentionedRole: null,
    roleHandoff: null,
    lastChosenAgent: 'claude-code',
    roleSendRuntime: (roleId) => {
      const state = get();
      const role = state.teamRoles.find((r) => r.id === roleId);
      if (!role) return null;
      if (role.runsOn) return role.runsOn.runtime;
      // Its chat's AI, or for a new chat the AI last chosen (one rule with a comment's @writer).
      return freeRoleChat(state, roleId)?.pendingRuntime.runtimeId ?? state.lastChosenAgent;
    },

    sendToRole: (roleId, prompt, options) => {
      const state = get();
      if (!state.teamRoles.some((r) => r.id === roleId)) return false;
      const source = state.activeConversationId ? state.conversations[state.activeConversationId] : null;
      // Review of #1260 (C): a chat's own role is not sent to itself.
      if (source?.roleId === roleId) return false;
      const sourceTurns = source ? [...source.agentConversation, ...source.codexConversation].sort((a, b) => a.timestamp - b.timestamp) : [];
      const title = (state.hostConversations.find((c) => c.conversationId === source?.id)?.title || sourceTurns[0]?.userPrompt || 'a chat')
        .replace(/\s+/g, ' ').trim().slice(0, 200);
      // Only a saved chat can be opened from the chip; an empty one has nothing to point back to.
      const from = source && sourceTurns.length > 0 && SAVED_CHAT_ID.test(source.id) ? { conversationId: source.id, title } : undefined;
      // Review of #1260 (G): the last finished answer, never one still streaming.
      const finished = sourceTurns.filter((t) => !t.isRunning);
      const last = finished[finished.length - 1];
      const lastAnswer = last ? ('result' in last && last.result && 'text' in last.result ? last.result.text : 'streamingText' in last ? last.streamingText : '') : '';
      const context = lastAnswer?.trim()
        ? `[This message was sent from the chat "${title}". That chat's last answer, for context:]\n\n${lastAnswer.trim().slice(-6000)}`
        : undefined;
      set({ mentionedRole: null });
      // The role's latest chat when it is here and free, else a new one (a busy chat would hold the message back).
      const latestChat = freeRoleChat(get(), roleId);
      if (latestChat) {
        get().switchConversation(latestChat.id);
        set({ roleCardOpen: false, showHistoryPanel: false });
      } else {
        get().openRoleChat(roleId, { fresh: true });
        // A role that names no AI: a new chat starts on the AI last chosen.
        if (!state.teamRoles.find((r) => r.id === roleId)?.runsOn) get().selectRoleRuntime(state.lastChosenAgent);
      }
      const target = activeConversation();
      if (!target) return false;
      set({ roleHandoff: { conversationId: target.id, ...(from ? { from } : {}), ...(context ? { context } : {}) } });
      const runtime = target.pendingRuntime.runtimeId;
      const attachments = options?.attachments?.length ? options.attachments : undefined;
      const sendOptions = { skipActiveFile: options?.skipActiveFile, slideAtSend: options?.slideAtSend };
      if (runtime === 'opencode') get().sendOpenCodeMessage(prompt, attachments, sendOptions);
      else if (runtime === 'gemini') get().sendGeminiMessage(prompt, attachments, sendOptions);
      else if (runtime === 'codex') get().sendCodexMessage(prompt, attachments, target.pendingRuntime.mode, options?.skipBrowserContext, options?.skipActiveFile, options?.slideAtSend);
      else get().sendAgentMessage(prompt, attachments, { ...sendOptions, skipBrowserContext: options?.skipBrowserContext });
      // Review of #1260 (D): a send that could not start leaves nothing half-taken, and the words stay in the box.
      if (get().roleHandoff?.conversationId === target.id) {
        set({ roleHandoff: null });
        return false;
      }
      // The source chat shows "Sent to Writer ↗" at once; the host saves the same note when Writer's chat has its id.
      if (from) {
        patchConversation(from.conversationId, (c) => ({
          sentTo: [...(c.sentTo ?? []), { at: Date.now(), roleId, conversationId: target.id }].slice(-50),
        }));
      }
      return true;
    },
    setMentionedRole: (roleId) => {
      const conversationId = get().activeConversationId;
      set({ mentionedRole: roleId && conversationId ? { conversationId, roleId } : null });
    },
    pinnedAgent: null,
    pinnedAgentContent: null,
    pinnedAgentDismissal: null,
    setPinnedAgent: (agentId) => {
      const current = get().pinnedAgent;
      if (!agentId && current) {
        set({ pinnedAgent: null, pinnedAgentContent: null, pinnedAgentDismissal: current });
      } else {
        set({ pinnedAgent: agentId, pinnedAgentContent: null, pinnedAgentDismissal: null });
      }
    },
    clearPinnedAgentContent: () => set({ pinnedAgentContent: null }),
    clearPinnedAgentDismissal: () => set({ pinnedAgentDismissal: null }),
    requestPinAgent: (agentId, filePath) => {
      vscode.postMessage({ type: 'pin-agent-request', agentId, filePath });
    },

    // ── Multi-conversation actions (Sprint 99) ──

    createConversation: () => {
      const state = get();
      const previous = state.activeConversationId ? state.conversations[state.activeConversationId] : null;

      const previousRole = roleIdOfConversation(state.conversations, state.hostConversations, previous?.id);
      // R10: "+" refocuses the existing plain blank.
      if (previous && !previousRole && isConversationEmpty(previous)) {
        return previous.id;
      }

      // Inherit the runtime/model selection so a new thread starts on whatever
      // the user was last using rather than resetting to the Claude default.
      const availabilities = composerAvailabilities(state);
      const signInRuntime = firstSignInRuntime(availabilities);
      const defaultRuntime = signInRuntime ?? (previousRole || previous?.usesNoAiDefault
        ? readyChatDefault(state, availabilities)
        : undefined);
      const conversation = createConversationState(generateId(), previousRole || defaultRuntime ? {
        ...plainChatSelection(state, defaultRuntime),
        usesNoAiDefault: Boolean(signInRuntime),
      } : {
        selectedAgent: previous?.selectedAgent ?? 'claude-code',
        selectedModel: previous?.selectedModel ?? '',
        codexSelectedModel: previous?.codexSelectedModel ?? '',
        opencodeSelectedModel: previous?.opencodeSelectedModel ?? '',
        pendingRuntime: previous?.pendingRuntime ?? { runtimeId: 'claude-code', modelId: '', mode: 'auto' },
      });

      set({
        conversations: { ...state.conversations, [conversation.id]: conversation },
        activeConversationId: conversation.id,
      });
      return conversation.id;
    },

    switchConversation: (id) => {
      const state = get();
      const target = state.conversations[id];
      if (!target) return;
      if (id === state.activeConversationId) {
        set({ showHistoryPanel: false });
        focusComposerSoon();
        return;
      }

      // Sprint 99 (E4): NO resetProviderSessions() here. Switching is a view
      // change — every other thread keeps streaming.
      const pruned = discardIfEmptyOnSwitchAway(state.activeConversationId, id);
      set({
        ...(pruned ? { conversations: pruned } : {}),
        activeConversationId: id,
        showHistoryPanel: false,
      });
      followReadyChatDefault();
      focusComposerSoon();
    },

    listOpenConversations: () => {
      const conversations = get().conversations;
      return Object.values(conversations)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((c) => c.id);
    },

    requestNewThread: () => {
      const state = get();
      const existingEmpty = Object.values(state.conversations)
        .sort((a, b) => a.createdAt - b.createdAt)
        .find((conversation) => isConversationEmpty(conversation)
          && !roleIdOfConversation(state.conversations, state.hostConversations, conversation.id));
      if (existingEmpty) {
        if (existingEmpty.id !== state.activeConversationId) get().switchConversation(existingEmpty.id);
        set({ showHistoryPanel: false });
        return;
      }
      get().startNewConversation();
    },

    // ── Sprint 104 (#162): bounded per-conversation prompt queue ──────────

    enqueuePrompt: (input) => {
      const { outcome, item } = enqueueCaptured(input);
      if (outcome === 'full') return 'full';
      // Idle target → the item should not sit in the queue a moment longer.
      get().maybeDrainQueue(item.conversationId);
      return 'queued';
    },

    removeQueued: (conversationId, itemId) => {
      // Sprint 117 (R6): dropping a queued comment item is the user cancelling
      // that task. The host records it; nothing is decided here.
      const removed = queueFor(get().promptQueues, conversationId).find((i) => i.id === itemId);
      set({ promptQueues: removeQueueItem(get().promptQueues, conversationId, itemId) });
      if (removed?.taskId) {
        vscode.postMessage({ type: 'comment-task/dequeued', taskId: removed.taskId });
      }
    },

    editQueued: (conversationId, itemId, displayText, prompt) => {
      set({ promptQueues: updateItemPrompt(get().promptQueues, conversationId, itemId, displayText, prompt) });
    },

    moveQueued: (conversationId, itemId, direction) => {
      set({ promptQueues: moveQueueItem(get().promptQueues, conversationId, itemId, direction) });
    },

    retryQueued: (conversationId, itemId) => {
      set({ promptQueues: requeueFailed(get().promptQueues, conversationId, itemId) });
      get().maybeDrainQueue(conversationId);
    },

    resumeQueue: (conversationId) => {
      // Explicit user action after a failed/cancelled turn paused the queue:
      // force-dispatch the head item (readiness gate deliberately bypassed for
      // the paused states only — running/waiting states still block).
      const conversation = get().conversations[conversationId];
      if (!conversation) return;
      const state = deriveActivityState(conversation);
      if (state === 'running' || state === 'plan-review' || state === 'waiting-input' || state === 'waiting-approval') return;
      const item = nextDispatchable(get().promptQueues, conversationId);
      if (item) dispatchQueueItem(item);
    },

    maybeDrainQueue: (conversationId) => {
      const conversation = get().conversations[conversationId];
      if (!conversation) return;
      if (!isReadyToDrain(deriveActivityState(conversation))) return;
      const item = nextDispatchable(get().promptQueues, conversationId);
      if (item) dispatchQueueItem(item);
    },

    composerSignIn: null,
    composerSignInFailure: null,
    limitSignInFailures: {},
    startLimitSignIn: (turnId, confirmed) => {
      const state = get();
      const chat = activeConversation();
      if (!chat || state.composerSignIn || !state.isOnline || conversationIsBusy(chat)) return false;
      const turn = chat.agentConversation[chat.agentConversation.length - 1];
      const lastOther = chat.codexConversation[chat.codexConversation.length - 1];
      if (!turn || turn.id !== turnId || (lastOther && lastOther.timestamp > turn.timestamp)
        || turn.result?.errorKind !== 'limit' || turn.result.errorDetail?.limit !== 'plan'
        || !turn.userPrompt.trim()) return false;
      const runtimeId = limitSignInAlternative(composerAvailabilities(state));
      if (!runtimeId) return false;
      const modelId = resolveAvailableRuntimeModel(runtimeId, {
        claude: chat.selectedModel, codex: chat.codexSelectedModel, opencode: chat.opencodeSelectedModel,
        gemini: chat.geminiSelectedModel,
      }, {
        claude: state.models, codex: state.codexModels, opencode: state.byokProviderModels,
        acpProviders: state.acpProviders, gemini: state.geminiModels,
      }) ?? '';
      const limitRecovery = { turnId, previousRuntime: chat.pendingRuntime };
      get().selectRuntimeModel(runtimeId, modelId, { forSignIn: true, confirmed, limitSignInTurnId: turnId });
      if (get().backgroundSwitch?.options?.limitSignInTurnId === turnId
        || get().conversations[chat.id]?.pendingRuntime.runtimeId !== runtimeId) return false;
      if (!get().startComposerSignIn(turn.userPrompt, false, limitRecovery)) return false;
      get().fillComposer(turn.userPrompt, turn.userPrompt.length);
      return true;
    },
    startComposerSignIn: (text, dictating, limitRecovery) => {
      const state = get();
      const chat = activeConversation();
      if (!chat || state.composerSignIn || !state.isOnline || !text.trim()
        || dictationHoldsSend(dictating, false)) return false;
      const runtimeId = chat.pendingRuntime.runtimeId;
      const availabilities = composerAvailabilities(state);
      if (limitRecovery ? limitSignInAlternative(availabilities) !== runtimeId
        : composerSendMode(runtimeId, availabilities, false) !== 'sign-in-and-send') return false;
      const request = { requestId: generateId(), conversationId: chat.id, runtimeId };
      set({
        composerSignIn: { ...request, text, ready: false, browserOpened: false, ...(limitRecovery ? { limitRecovery } : {}) },
        ...(limitRecovery ? { limitSignInFailures: Object.fromEntries(Object.entries(state.limitSignInFailures).filter(([id]) => id !== chat.id)) } : {}),
        composerSignInFailure: null,
        composerDrafts: setSlot(state.composerDrafts, chat.id, text),
      });
      vscode.postMessage({ type: 'composer:sign-in', ...request } satisfies ComposerSignInRequest);
      return true;
    },
    cancelComposerSignIn: () => {
      const pending = get().composerSignIn;
      if (!pending) return;
      const { requestId, conversationId, runtimeId } = pending;
      finishComposerSignIn(pending, 'stopped');
      if (!pending.ready) vscode.postMessage({
        type: 'composer:cancel-sign-in', requestId, conversationId, runtimeId,
      } satisfies ComposerSignInRequest);
    },
    reopenComposerSignIn: () => {
      const pending = get().composerSignIn;
      if (!pending?.browserOpened || pending.ready) return;
      const { requestId, conversationId, runtimeId } = pending;
      vscode.postMessage({
        type: 'composer:reopen-sign-in', requestId, conversationId, runtimeId,
      } satisfies ComposerSignInRequest);
    },
    sendAfterComposerSignIn: (text, dictating, send) => {
      const state = get();
      const pending = state.composerSignIn;
      const chat = activeConversation();
      if (!pending?.ready || pending.conversationId !== chat?.id || pending.runtimeId !== chat.pendingRuntime.runtimeId
        || !state.isOnline || dictationHoldsSend(dictating, false)
        || !composerAvailabilities(state)[pending.runtimeId].usable) return;
      const unchanged = pending.text === text;
      // The card fills the composer asynchronously. A fast sign-in can finish before that fill renders, so
      // wait only while the fill is still pending; after it, changed words end the sign-in and stay as a draft.
      if (pending.limitRecovery && !unchanged && state.composerFill?.conversationId === chat.id) return;
      set({
        composerSignIn: null,
        composerDrafts: unchanged ? clearSlot(state.composerDrafts, chat.id) : setSlot(state.composerDrafts, chat.id, text),
      });
      if (unchanged) send();
      else followReadyChatDefault();
    },

    setComposerDraft: (conversationId, text) => {
      const drafts = get().composerDrafts;
      set({
        composerDrafts: text
          ? setSlot(drafts, conversationId, text)
          : clearSlot(drafts, conversationId),
      });
    },

    restoreActiveConversation: (partial) => {
      const active = activeConversation();
      if (!active) return;
      const merged: ConversationState = { ...active, ...partial, id: active.id };
      merged.agentConversation = stampConversationId(merged.agentConversation, merged.id);
      merged.codexConversation = stampConversationId(merged.codexConversation, merged.id);
      commitConversation(merged);
    },

    // ── Actions ──

    selectAgent: (agentId) => {
      set({ lastChosenAgent: agentId });
      patchConversation(get().activeConversationId, () => ({ selectedAgent: agentId, usesNoAiDefault: false }));
      vscode.postMessage({ type: 'ai-select-agent', agentId, conversationId: get().activeConversationId });
    },

    selectModel: (modelId) => {
      set({ globalClaudeModel: modelId });
      patchConversation(get().activeConversationId, () => ({ selectedModel: modelId }));
      vscode.postMessage({ type: 'ai-select-model', modelId, conversationId: get().activeConversationId });
    },

    selectRuntimeModel: (runtimeId, modelId, options) => {
      const conversation = activeConversation();
      if (!conversation || (!modelId && !options?.forRole && !options?.forSignIn)) return;

      // Sprint 128 (R9): Claude's session is rebuilt for another model and
      // closed for another runtime, which ends its background work. Ask first.
      const taskCount = conversation.backgroundTasks.length;
      const endsClaudeSession = conversation.selectedAgent === 'claude-code'
        && (runtimeId !== 'claude-code' || modelId !== conversation.selectedModel);
      if (taskCount > 0 && endsClaudeSession && !options?.confirmed) {
        set({ backgroundSwitch: { conversationId: conversation.id, runtimeId, modelId, taskCount, ...(options ? { options } : {}) } });
        return;
      }

      if (isRuntimeHandoff(conversation, runtimeId)) get().cancelRequest();
      if (conversation.id === initialConversation.id && !get().firstSignInRuntimeDecided) {
        set({ firstSignInRuntimeDecided: true });
      }

      const openCodeComposite = runtimeId === 'opencode' && modelId
        ? (modelId.startsWith('opencode:') ? modelId : `opencode:${modelId}`)
        : conversation.opencodeSelectedModel;
      const pendingModelId = runtimeId === 'opencode' && modelId
        ? openCodeComposite.slice('opencode:'.length)
        : modelId;

      patchConversation(conversation.id, (current) => ({
        usesNoAiDefault: false,
        selectedAgent: runtimeId,
        selectedModel: runtimeId === 'claude-code' && modelId ? modelId : current.selectedModel,
        codexSelectedModel: runtimeId === 'codex' && modelId ? modelId : current.codexSelectedModel,
        opencodeSelectedModel: openCodeComposite,
        geminiSelectedModel: runtimeId === 'gemini' && modelId ? modelId.replace(/^gemini:/, '') : current.geminiSelectedModel,
        pendingRuntime: {
          ...current.pendingRuntime,
          runtimeId,
          modelId: runtimeId === 'gemini' ? modelId.replace(/^gemini:/, '') : pendingModelId,
        },
      }));

      if (conversation.selectedAgent !== runtimeId) {
        if (!options?.forRole) set({ lastChosenAgent: runtimeId });
        vscode.postMessage({ type: 'ai-select-agent', agentId: runtimeId, conversationId: conversation.id, ...(options?.forRole ? { remember: false } : {}) });
      }
      // This message writes the global Claude model. Role selections belong to this conversation.
      if (!options?.forRole && runtimeId === 'claude-code' && conversation.selectedModel !== modelId) {
        set({ globalClaudeModel: modelId });
        vscode.postMessage({ type: 'ai-select-model', modelId, conversationId: conversation.id });
      }
      // Sprint 139 (#417, R6): a saved chat remembers the pick, even if nothing is sent before a restart.
      const summary = get().hostConversations.find((item) => item.conversationId === conversation.id);
      if (summary && get().conversationRolloutMode !== 'legacy' && pendingModelId) {
        postConversationRequest({
          type: 'conversation/set-composer-preference',
          conversationId: conversation.id,
          bindingGeneration: summary.bindingGeneration,
          agentId: runtimeId,
          modelId: pendingModelId,
        });
      }
      if (options?.effort) get().setThinkingEffort(options.effort);
    },

    backgroundSwitch: null,
    confirmBackgroundSwitch: () => {
      const pending = get().backgroundSwitch;
      set({ backgroundSwitch: null });
      if (pending && pending.conversationId === get().activeConversationId) {
        if (pending.options?.limitSignInTurnId) get().startLimitSignIn(pending.options.limitSignInTurnId, true);
        else get().selectRuntimeModel(pending.runtimeId, pending.modelId, { ...pending.options, confirmed: true });
      }
    },
    cancelBackgroundSwitch: () => set({ backgroundSwitch: null }),

    setPendingRuntime: (partial) => {
      patchConversation(get().activeConversationId, (c) => ({
        pendingRuntime: { ...c.pendingRuntime, ...partial },
      }));
    },

    setThinkingEffort: (effort) => {
      const state = get();
      const conversation = activeConversation();
      if (!conversation) return;
      const runtimeId = conversation.pendingRuntime.runtimeId;
      patchConversation(conversation.id, (current) => ({
        thinkingEffortByRuntime: { ...current.thinkingEffortByRuntime, [runtimeId]: effort },
      }));
      const summary = state.hostConversations.find((item) => item.conversationId === conversation.id);
      if (summary && state.conversationRolloutMode !== 'legacy') {
        postConversationRequest({
          type: 'conversation/set-composer-preference',
          conversationId: conversation.id,
          bindingGeneration: summary.bindingGeneration,
          agentId: runtimeId,
          thinkingEffort: effort,
        });
      }
    },

    clearThinkingEffortNotice: () => {
      const conversationId = get().activeConversationId;
      if (!conversationId) return;
      const { [conversationId]: _removed, ...thinkingEffortNotices } = get().thinkingEffortNotices;
      set({ thinkingEffortNotices });
    },

    sendAgentMessage: (prompt, attachments?, options?) => {
      const state = get();
      const conversation = activeConversation();
      if (!conversation) return;

      // Sprint 99 (E3): the guard consults the TARGET conversation. A running
      // thread A must not block sending in idle thread B.
      const lastTurn = conversation.agentConversation[conversation.agentConversation.length - 1];
      if (lastTurn?.isRunning) return;

      const activeFile = (!options?.skipActiveFile && state.activeFilePath) ? state.activeFilePath : undefined;

      // Selection context comes BEFORE the pinned-agent hidden context so the
      // agent's role instructions (if any) can frame their response around the
      // selected text. The order is:
      //   [Selection context] → [Pinned agent instructions] → prompt
      const selectionBlock = get().buildSelectionContextBlock();
      const hiddenPieces = [
        selectionBlock,
        options?.hiddenContext,
      ].filter((p): p is string => Boolean(p));
      const fullPrompt = hiddenPieces.length > 0
        ? `${hiddenPieces.join('\n\n---\n\n')}\n\n---\n\n${prompt}`
        : prompt;

      const turn: AgentConversationTurn = {
        id: nextId(),
        conversationId: conversation.id,
        userPrompt: prompt,
        thinkingEffort: state.composerThinkingEffortEnabled
          ? conversation.thinkingEffortByRuntime['claude-code'] ?? 'auto'
          : 'auto',
        activeFilePath: activeFile,
        activeFileLabel: activeFile ? state.activeFileLabel ?? undefined : undefined,
        attachments,
        activities: [],
        isRunning: true,
        isPlan: false,
        planHandled: false,
        planDecision: undefined,
        planText: '',
        pendingQuestion: undefined,
        pendingPlanApproval: undefined,
        timestamp: Date.now(),
      };

      patchConversation(conversation.id, (c) => ({
        agentConversation: [...c.agentConversation, turn],
        transcriptBoundaries: withRuntimeSwitchBoundary(c, 'claude-code', turn.id, turn.timestamp),
      }));

      // Send attachments as serializable payload (strip thumbnails for extension)
      const attachmentPayload = attachments?.map((att) => ({
        id: att.id,
        kind: att.kind,
        name: att.name,
        data: att.data,
        mediaType: att.mediaType,
      }));
      // Sprint 103 R1: two-axis policy on the wire (legacy 'plan' normalized).
      const claudePolicy = policyOf(conversation.pendingRuntime);
      vscode.postMessage({
        type: 'agent-execute',
        conversationId: conversation.id,
        conversationTurnId: turn.id,
        agentId: 'claude-code',
        ...takeRoleHandoff(conversation.id, turn.id, fullPrompt),
        displayPrompt: prompt,
        // Model drift fix: always pin the UI-selected model.
        model: conversation.selectedModel || undefined,
        attachments: attachmentPayload,
        approvalMode: claudePolicy.autonomy,
        planFirst: claudePolicy.planFirst,
        thinkingEffort: turn.thinkingEffort ?? 'auto',
        skipActiveFile: options?.skipActiveFile,
        skipBrowserContext: options?.skipBrowserContext,
        mentionedAgentPaths: options?.mentionedAgentPaths,
        slideAtSend: options?.skipActiveFile ? null : options?.slideAtSend,
      });
    },

    dismissSelectedContext: () => {
      set({ selection: { text: '', isEmpty: true, from: 0, to: 0 } });
    },

    /**
     * Build the hidden prompt block that tells the LLM about the currently-
     * selected text. Used by sendAgentMessage and sendCodexMessage so the
     * agent actually receives the selection — without this, the docked tab
     * is purely cosmetic and the LLM has no idea what text the user means
     * by "this".
     *
     * Format chosen for clarity to the LLM:
     *   - Plain-text [Selection context] header (no XML — works equally well
     *     across Claude and Codex models)
     *   - Explicit instruction that the request applies to this selection
     *     "unless explicitly indicated otherwise" — gives the LLM permission
     *     to override when the user's prompt clearly references something
     *     else
     *   - Selected text rendered as a blockquote so multi-line content
     *     stays readable and won't be confused with the user's request
     *   - User request: prefix is the conventional separator the agent
     *     instructions can latch onto
     */
    buildSelectionContextBlock: () => {
      const state = get();
      const { selection, activeFilePath } = state;
      if (selection.isEmpty || !selection.text) return undefined;
      // The policy is per-thread: frame the block for the thread the
      // composer is bound to (the active one). Sprint 103 R1: plan framing
      // comes from the Plan chip, not a third mode value.
      const pending = activeConversation()?.pendingRuntime;
      const planFraming = pending ? policyOf(pending).planFirst : false;

      const fileLine = activeFilePath ? `File: ${activeFilePath}\n` : '';

      // Build an unambiguous fingerprint by wrapping the selection in
      // sentinels and showing it inside its surrounding context. The agent
      // can then locate the selection by matching the FULL window
      // (contextBefore + selection + contextAfter), which is unique within
      // the file even when the selected word itself isn't (e.g. "runtime"
      // in body vs frontmatter — same word, different sentences around it).
      const hasContext = Boolean(selection.contextBefore || selection.contextAfter);
      const contextWindow = hasContext
        ? `${selection.contextBefore ?? ''}<<<SELECTION>>>${selection.text}<<</SELECTION>>>${selection.contextAfter ?? ''}`
        : null;

      // Mode-aware framing. Without explicit "use your file editing tools"
      // language, models default to chat replies even when the user clearly
      // asks for a modification. Tested 2026-05-07: weaker wording produced
      // chat suggestions instead of apply_patch calls; strong directive
      // language fixes the mode but earlier line-number disambiguation
      // pointed at the wrong occurrence — replaced with a context window.
      const isEditMode = !planFraming;
      const header = isEditMode
        ? '[Selection context — Edit mode]'
        : '[Selection context — Plan mode]';
      const instruction = isEditMode
        ? [
            'The user has selected text in the active file (shown below',
            'wrapped in <<<SELECTION>>>...<<</SELECTION>>> sentinels with',
            'surrounding context).',
            'You are in EDIT MODE — MODIFY this exact selection in the file',
            'using your file editing tools (apply_patch). To find the right',
            'spot, match the SURROUNDING CONTEXT below — do NOT search for',
            'just the selected word, because the same word may appear in',
            'frontmatter, headings, or other paragraphs.',
            'Do NOT just suggest changes in chat — make the actual file',
            'edit. Reply text should briefly confirm what you changed.',
          ].join('\n')
        : [
            'The user has selected text in the active file (shown below',
            'wrapped in <<<SELECTION>>>...<<</SELECTION>>> sentinels with',
            'surrounding context).',
            'You are in PLAN MODE — propose changes to this selection using',
            'your plan tools. Do NOT make file edits yet; wait for plan',
            'approval before applying anything.',
          ].join('\n');

      const contextSection = contextWindow
        ? [
            fileLine + 'Surrounding context (selection wrapped in sentinels):',
            '',
            contextWindow,
          ].join('\n')
        : [
            fileLine + 'Selected text:',
            '',
            selection.text.split('\n').map((line) => `> ${line}`).join('\n'),
          ].join('\n');

      return [
        header,
        instruction,
        '',
        contextSection,
        '',
        '---',
        '',
        'User request:',
      ].join('\n');
    },

    stopBackgroundTask: (conversationId, subagent) => {
      if (!subagent.taskId) return;
      vscode.postMessage({ type: 'agent-stop-task', conversationId, agentId: 'claude-code', taskId: subagent.taskId, cardId: subagent.id });
      patchConversation(conversationId, (c) => ({ agentConversation: markCardStopping(c.agentConversation, subagent.id) }));
    },

    cancelRequest: () => {
      const conversation = activeConversation();
      if (!conversation) return;
      const conversationId = conversation.id;

      // Route by active turn, not selectedAgent — supports mixed-runtime conversations
      const hasRunningCodex = conversation.codexConversation.some((t) => t.isRunning);
      const hasRunningClaude = conversation.agentConversation.some((t) => t.isRunning);

      if (hasRunningCodex) {
        // Cancel the runtime that owns the running turn, not the (possibly switched)
        // picker selection — Codex and OpenCode both live in codexConversation.
        const runningTurn = [...conversation.codexConversation].reverse().find((t) => t.isRunning);
        const agentId = runningTurn?.runtime ?? 'codex';
        vscode.postMessage({ type: 'agent-cancel', conversationId, agentId });
        patchCodexTurn(conversationId, (last) => ({
          ...last,
          isRunning: false,
          result: { status: 'interrupted', error: 'Cancelled by user' },
        }));
      } else if (hasRunningClaude) {
        vscode.postMessage({ type: 'agent-cancel', conversationId, agentId: 'claude-code' });
        patchLastAgentTurn(conversationId, (last) => ({
          ...last,
          isRunning: false,
          result: { text: '', filesModified: [], metrics: { durationMs: 0, costUsd: null, model: null }, error: 'Cancelled by user' },
        }));
      }
    },

    applyWidget: (widget) => {
      vscode.postMessage({
        type: 'execute-widget',
        toolName: widget.toolName,
        args: widget.args,
        selection: widget.selection,
      });
      patchConversation(get().activeConversationId, (c) => ({
        chatMessages: [
          ...c.chatMessages,
          { id: nextId(), role: 'assistant', content: 'Applied.', timestamp: Date.now() } as ChatMessage,
        ],
      }));
    },

    discardWidget: (messageId) => {
      patchConversation(get().activeConversationId, (c) => ({
        chatMessages: c.chatMessages.map((m) => (m.id === messageId ? { ...m, widget: undefined } : m)),
      }));
    },

    configureApiKey: () => {
      vscode.postMessage({ type: 'ai-configure-key' });
    },

    startInstall: () => {
      set({ setupInProgress: true, setupError: null, claudeLoginState: 'idle', claudeLoginTurnId: null });
      vscode.postMessage({ type: 'agent-setup:install' });
    },

    startLogin: (recoveryTurnId) => {
      set({
        setupInProgress: true,
        setupError: null,
        claudeLoginState: 'pending',
        claudeLoginTurnId: recoveryTurnId ?? null,
      });
      vscode.postMessage({ type: 'agent-setup:login' });
    },

    dismissAuthRecovery: (turnId) => {
      set((state) => ({
        claudeLoginState: 'idle',
        claudeLoginTurnId: state.claudeLoginTurnId === turnId ? null : state.claudeLoginTurnId,
        dismissedAuthRecoveryTurnIds: state.dismissedAuthRecoveryTurnIds.includes(turnId)
          ? state.dismissedAuthRecoveryTurnIds
          : [...state.dismissedAuthRecoveryTurnIds, turnId].slice(-100),
      }));
    },

    openApiKeySettings: () => {
      vscode.postMessage({ type: 'agent-setup:apikey' });
    },

    openGitDownload: () => {
      vscode.postMessage({ type: 'agent-setup:open-git-download' });
    },

    openNodeDownload: () => {
      vscode.postMessage({ type: 'agent-setup:open-node-download' });
    },

    recheckSetup: () => {
      set({ setupError: null });
      vscode.postMessage({ type: 'agent-setup:check' });
    },

    approvePlan: (turnId) => {
      const conversation = activeConversation();
      const targetTurn = conversation?.agentConversation.find((t) => t.id === turnId);
      if (!conversation || !targetTurn?.pendingPlanApproval) {
        return;
      }

      patchConversation(conversation.id, (c) => ({
        agentConversation: c.agentConversation.map((t) =>
          t.id === turnId
            ? { ...t, planHandled: true, planDecision: 'approved' as const, pendingPlanApproval: undefined }
            : t
        ),
        // Sprint 103 D2: plan approval auto-resets the Plan chip (rejection
        // and cancel deliberately leave it on).
        pendingRuntime: {
          ...c.pendingRuntime,
          mode: c.pendingRuntime.mode === 'plan' ? 'auto' : c.pendingRuntime.mode,
          planFirst: false,
        },
      }));
      vscode.postMessage({
        type: 'agent-approve',
        conversationId: conversation.id,
        agentId: 'claude-code',
        requestId: targetTurn.pendingPlanApproval.toolUseId,
        approved: true,
        alwaysAllow: false,
      });
      // Sprint 104 R3: a resolved checkpoint may unblock the queue (no-op
      // while the turn keeps running — the readiness gate decides).
      get().maybeDrainQueue(conversation.id);
    },

    rejectPlan: (turnId, feedback?) => {
      const conversation = activeConversation();
      const targetTurn = conversation?.agentConversation.find((t) => t.id === turnId);
      if (!conversation || !targetTurn?.pendingPlanApproval) {
        return;
      }

      patchConversation(conversation.id, (c) => ({
        agentConversation: c.agentConversation.map((t) =>
          t.id === turnId
            ? { ...t, planHandled: true, planDecision: 'rejected' as const, pendingPlanApproval: undefined }
            : t
        ),
      }));
      // Sprint 103 R2 "Keep planning": the feedback rides the deny message and
      // the session stays in plan mode — a revised plan card follows.
      vscode.postMessage({
        type: 'agent-approve',
        conversationId: conversation.id,
        agentId: 'claude-code',
        requestId: targetTurn.pendingPlanApproval.toolUseId,
        approved: false,
        alwaysAllow: false,
        feedback: feedback?.trim() || undefined,
      });
      get().maybeDrainQueue(conversation.id);
    },

    answerAgentQuestion: (turnId, question, answers) => {
      const conversation = activeConversation();
      if (!conversation) return;
      patchConversation(conversation.id, (c) => ({
        agentConversation: c.agentConversation.map((turn) =>
          turn.id === turnId ? { ...turn, pendingQuestion: undefined, assistantText: undefined } : turn
        ),
      }));
      vscode.postMessage({
        type: 'agent-answer-question',
        conversationId: conversation.id,
        toolUseId: question.toolUseId,
        answers,
      });
    },

    dismissWelcome: () => {
      set({ hasSeenWelcome: true });
      vscode.postMessage({ type: 'agent-setup:dismiss-welcome' });
    },

    sendCodexMessage: (prompt, attachments?, requestedMode?, skipBrowserContext?, skipActiveFile?, slideAtSend?) => {
      const conversation = activeConversation();
      if (!conversation) return;

      // Sprint 99 (E3): per-conversation guard.
      const lastTurn = conversation.codexConversation[conversation.codexConversation.length - 1];
      if (lastTurn?.isRunning) return;

      // Prepend selection context so the agent actually receives the docked
      // selection. The Codex turn shows only the user-typed prompt in the chat
      // bubble; the selection wrapper is invisible to the user but visible to
      // the model — same pattern Claude already uses for hiddenContext.
      const selectionBlock = get().buildSelectionContextBlock();
      const fullPrompt = selectionBlock
        ? `${selectionBlock}\n\n---\n\n${prompt}`
        : prompt;

      // Sprint 103 R1 (D4): plan-first comes ONLY from explicit UI state —
      // prompt-text sniffing removed.
      const codexPolicy = policyOf(conversation.pendingRuntime);
      const codexPlanFirst = requestedMode === 'plan' || codexPolicy.planFirst;
      const codexAutonomy: 'auto' | 'ask' = requestedMode === 'ask' ? 'ask' : codexPolicy.autonomy;

      const turn: CodexConversationTurn = {
        id: nextId(),
        conversationId: conversation.id,
        userPrompt: prompt,
        thinkingEffort: get().composerThinkingEffortEnabled
          ? conversation.thinkingEffortByRuntime.codex ?? 'auto'
          : 'auto',
        requestedPlanMode: codexPlanFirst,
        activeFilePath: skipActiveFile ? undefined : get().activeFilePath || undefined,
        activeFileLabel: skipActiveFile ? undefined : get().activeFileLabel ?? undefined,
        attachments,
        streamingText: '',
        activities: [],
        pendingQuestion: undefined,
        executionContinuation: false,
        requiresPlanReview: false,
        planText: '',
        planExplanation: undefined,
        planSteps: [],
        planHandled: false,
        planDecision: undefined,
        isRunning: true,
        timestamp: Date.now(),
      };

      patchConversation(conversation.id, (c) => ({
        codexConversation: [...c.codexConversation, turn],
        transcriptBoundaries: withRuntimeSwitchBoundary(c, 'codex', turn.id, turn.timestamp),
      }));
      vscode.postMessage({
        type: 'agent-execute',
        conversationId: conversation.id,
        conversationTurnId: turn.id,
        agentId: 'codex',
        ...takeRoleHandoff(conversation.id, turn.id, fullPrompt),
        displayPrompt: prompt,
        model: conversation.codexSelectedModel,
        // Sprint 103 R1: autonomy + planFirst on the wire — the host maps them
        // to the Codex approval policy, sandbox, and plan collaboration mode.
        approvalMode: codexAutonomy,
        planFirst: codexPlanFirst,
        thinkingEffort: turn.thinkingEffort ?? 'auto',
        skipBrowserContext,
        skipActiveFile,
        slideAtSend: skipActiveFile ? null : slideAtSend,
        attachments: attachments?.map((attachment) => ({
          id: attachment.id,
          kind: attachment.kind,
          name: attachment.name,
          data: attachment.data,
          mediaType: attachment.mediaType,
        })),
      });
    },

    selectCodexModel: (modelId) => {
      patchConversation(get().activeConversationId, () => ({ codexSelectedModel: modelId }));
    },

    selectOpenCodeModel: (compositeValue) => {
      patchConversation(get().activeConversationId, () => ({ opencodeSelectedModel: compositeValue }));
    },

    geminiModels: [],
    geminiAvailability: null,
    signedInBefore: [],

    sendOpenCodeMessage: (prompt, attachments?, options?) => {
      const conversation = activeConversation();
      if (!conversation) return;
      // Strip the "opencode:" prefix — host expects bare "provider/model"
      const compositeValue = conversation.opencodeSelectedModel;
      const model = compositeValue.startsWith('opencode:') ? compositeValue.slice('opencode:'.length) : compositeValue;
      sendAcpTurn('opencode', model, prompt, attachments, options);
    },

    sendGeminiMessage: (prompt, attachments?, options?) => {
      const conversation = activeConversation();
      if (!conversation) return;
      const model = conversation.geminiSelectedModel || get().geminiModels[0]?.value || '';
      sendAcpTurn('gemini', model, prompt, attachments, options);
    },

    handleCodexApproval: (requestId, approved, alwaysAllow?) => {
      const conversation = activeConversation();
      if (!conversation) return;
      // #1227: the answer goes to the runtime whose turn asked. Gemini and OpenCode both run on ACP ("acp-" ids), and
      // the host finds the session by this agentId: a Gemini answer sent as "opencode" never arrived, and Gemini waited.
      const asking = conversation.codexConversation.find((t) => t.approval?.requestId === requestId);
      // Clear the approval from the turn that raised it
      patchConversation(conversation.id, (c) => ({
        codexConversation: c.codexConversation.map((t) =>
          t.approval?.requestId === requestId ? { ...t, approval: undefined } : t
        ),
      }));
      if (typeof requestId === 'string' && requestId.startsWith('acp-')) {
        // A turn no longer in the list (after a reload) falls back to the chat's own runtime, never to a fixed name.
        const runtime = asking?.runtime ?? conversation.pendingRuntime.runtimeId;
        const agentId = runtime === 'gemini' ? 'gemini' : 'opencode';
        vscode.postMessage({ type: 'agent-approve', conversationId: conversation.id, agentId, requestId, approved, alwaysAllow });
      } else {
        vscode.postMessage({ type: 'agent-approve', conversationId: conversation.id, agentId: 'codex', requestId, approved, alwaysAllow: false });
      }
    },

    handleAgentToolApproval: (requestId, approved) => {
      const conversation = activeConversation();
      if (!conversation) return;
      // Clear the Ask-mode approval card from the Claude turn, then respond.
      patchConversation(conversation.id, (c) => ({
        agentConversation: c.agentConversation.map((t) =>
          t.approval?.requestId === requestId ? { ...t, approval: undefined } : t
        ),
      }));
      vscode.postMessage({ type: 'agent-approve', conversationId: conversation.id, agentId: 'claude-code', requestId, approved, alwaysAllow: false });
    },

    answerCodexQuestion: (turnId, question, answers) => {
      const conversation = activeConversation();
      if (!conversation) return;
      const answerMap = Object.fromEntries(
        question.questions.map((item) => {
          const value = answers[item.question] ?? '';
          const normalizedAnswers = value
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean);
          return [item.id, { answers: normalizedAnswers }];
        })
      );
      patchConversation(conversation.id, (c) => ({
        codexConversation: c.codexConversation.map((turn) =>
          turn.id === turnId ? { ...turn, pendingQuestion: undefined } : turn
        ),
      }));
      vscode.postMessage({ type: 'codex-answer-question', conversationId: conversation.id, requestId: question.requestId, answers: answerMap });
    },

    approveCodexPlan: (turnId) => {
      const conversation = activeConversation();
      if (!conversation) return;
      const approvedTurnEffort = conversation.codexConversation.find((turn) => turn.id === turnId)?.thinkingEffort ?? 'auto';
      const { conversation: nextTurns, prompt } = applyCodexPlanApproval(conversation.codexConversation, turnId, nextId);
      if (!prompt) {
        return;
      }
      const execution = nextTurns[nextTurns.length - 1];
      patchConversation(conversation.id, (c) => ({
        codexConversation: nextTurns,
        // Sprint 103 D2: plan approval auto-resets the Plan chip.
        pendingRuntime: {
          ...c.pendingRuntime,
          mode: c.pendingRuntime.mode === 'plan' ? 'auto' : c.pendingRuntime.mode,
          planFirst: false,
        },
      }));
      // The continuation turn executes (planFirst off) under the thread's
      // autonomy policy — this also flips the Codex sandbox back to writable.
      vscode.postMessage({
        type: 'agent-execute',
        conversationId: conversation.id,
        conversationTurnId: execution.id,
        agentId: 'codex',
        prompt,
        displayPrompt: execution.userPrompt,
        conversationContinuation: true,
        approvedPlanTurnId: turnId,
        model: conversation.codexSelectedModel,
        approvalMode: policyOf(conversation.pendingRuntime).autonomy,
        planFirst: false,
        thinkingEffort: approvedTurnEffort,
      });
      get().maybeDrainQueue(conversation.id);
    },

    discardCodexPlan: (turnId, feedback?) => {
      patchConversation(get().activeConversationId, (c) => ({
        codexConversation: c.codexConversation.map((turn) =>
          turn.id === turnId
            ? { ...turn, planHandled: true, planDecision: 'rejected' as const }
            : turn
        ),
      }));
      // Sprint 103 R5 "Keep planning": feedback becomes a new plan-mode turn so
      // Codex revises the plan instead of the review dead-ending in a discard.
      const trimmed = feedback?.trim();
      if (trimmed) {
        get().sendCodexMessage(
          `The user reviewed your plan and wants it revised before anything runs:\n${trimmed}\n\nPresent an updated plan for review.`,
          undefined,
          'plan',
        );
      }
      get().maybeDrainQueue(get().activeConversationId ?? '');
    },

    startCodexLogin: () => {
      const status = get().codexStatus;
      set({
        codexStatus: {
          ...status,
          state: 'auth-in-progress',
          error: null,
        },
      });
      vscode.postMessage({ type: 'codex:login' });
    },

    logoutCodex: () => {
      vscode.postMessage({ type: 'codex:logout' });
    },

    refreshCodexStatus: () => {
      vscode.postMessage({ type: 'codex:refreshStatus' });
    },

    repairCodex: () => {
      vscode.postMessage({ type: 'codex:repair' });
    },

    dismissCodexNotice: (key) => {
      set({ dismissedCodexNoticeKey: key });
    },

    dismissContinuationNotice: (conversationId) => {
      patchConversation(conversationId, () => ({ continuationNotice: null }));
    },

    dismissCurrentPlan: (key) => {
      patchConversation(get().activeConversationId, () => ({ dismissedCurrentPlanKey: key }));
    },

    reloadWindow: () => {
      vscode.postMessage({ type: 'codex:reloadWindow' });
    },

    openAgentSettings: () => {
      vscode.postMessage({ type: 'codex:openSettings' });
    },

    recheckConnectivity: () => {
      set({ isCheckingConnectivity: true });
      vscode.postMessage({ type: 'connectivity:recheck' });
    },

    // ── Onboarding actions ──

    installDependency: (dep) => {
      const messageMap: Record<OnboardingDependency, string> = {
        'git': 'onboarding:install-git',
        'node': 'onboarding:install-node',
        'claude-cli': 'onboarding:install-claude',
        'codex-cli': 'onboarding:install-codex',
      };
      const state = get();
      set({
        onboardingInstallStates: {
          ...state.onboardingInstallStates,
          [dep]: 'installing' as OnboardingInstallState,
        },
      });
      vscode.postMessage({ type: messageMap[dep] });
    },

    recheckDependencies: () => {
      vscode.postMessage({ type: 'onboarding:recheck' });
    },

    cancelSignIn: (ai) => {
      // The card stops waiting at once, as Home's does when its Cancel is pressed; the host's status follows
      // and, like Home's, it settles quietly: no "didn't finish" is left behind for this sign-in
      if (ai === 'claude') {
        const { setupStatus: setup, claudeLoginState } = get();
        const signing = setup?.state === 'auth-in-progress';
        if (signing || claudeLoginState === 'pending') {
          set({
            ...(signing ? { setupStatus: { ...setup, state: 'needs-auth' as const } } : {}),
            claudeLoginState: 'idle',
            setupInProgress: false,
            setupError: null,
          });
        }
      } else {
        const codex = get().codexStatus;
        if (codex.state === 'auth-in-progress') set({ codexStatus: { ...codex, state: 'needs-auth', error: null } });
      }
      vscode.postMessage({ type: 'onboarding:cancel-sign-in', ai } satisfies SheetSignInRequest);
    },

    reopenSignIn: (ai) => {
      vscode.postMessage({ type: 'onboarding:reopen-sign-in', ai } satisfies SheetSignInRequest);
    },

    dismissOnboarding: () => {
      set({ onboardingDismissed: true });
      // Auto-select best available agent
      const status = get().onboardingStatus;
      const conversation = activeConversation();
      if (status) {
        if (status.claudeCliAuthenticated && conversation) {
          const modelId = reconciledModelId(get().models, conversation.selectedModel)
            ?? get().models[0]?.id;
          if (modelId) get().selectRuntimeModel('claude-code', modelId);
        } else if (status.codexCliAuthenticated && conversation) {
          const modelId = get().codexModels.some((model) => model.id === conversation.codexSelectedModel)
            ? conversation.codexSelectedModel
            : defaultCodexModelId(get().codexModels);
          if (modelId) get().selectRuntimeModel('codex', modelId);
        }
      }
    },

    // ── Chat history actions ──

    loadConversationList: () => {
      if (get().conversationRolloutMode === 'legacy') {
        set({ savedConversations: listConversations() });
      } else {
        postConversationRequest({ type: 'conversation/list' });
      }
    },

    saveCurrentConversation: () => {
      const id = get().activeConversationId;
      if (id) persistConversation(id);
    },

    /**
     * Open a conversation from History.
     *
     * Sprint 99 (E4 + R12): this NEVER resets a provider session and never
     * destroys the thread the user is on. An already-open conversation is just
     * switched to; a closed one is promoted back onto the open set.
     */
    loadSavedConversation: (id) => {
      const state = get();

      if (state.conversations[id]) {
        get().switchConversation(id);
        return;
      }

      if (state.conversationRolloutMode !== 'legacy' && state.hostConversations.some((item) => item.conversationId === id)) {
        postConversationRequest({ type: 'conversation/get', conversationId: id });
        return;
      }

      const data = loadConversation(id);
      if (!data) return;

      // Handle legacy saves: Codex conversations were stored in agentConversation
      // before the codexConversation field was added
      // Sprint 128: a card saved while its background task ran has no live
      // session behind it any more — show it as ended, not spinning forever.
      let agentConv = endRunningCards(data.agentConversation || []);
      let codexConv = data.codexConversation || [];
      if (data.agentId === 'codex' && codexConv.length === 0 && agentConv.length > 0) {
        codexConv = agentConv as unknown as typeof codexConv;
        agentConv = [];
      }

      // Coerce legacy 'ritemark-agent' agentId to 'claude-code' — legacy agent is
      // no longer selectable; legacy conversations are read-only via compat shim.
      const isLegacyAgent = data.agentId === 'ritemark-agent';
      const loadedAgentId: AgentId =
        data.agentId === 'claude-code' || data.agentId === 'codex'
          ? data.agentId
          : 'claude-code';

      // Build a LegacyRitemarkConversationRun so AISidebar can display it read-only
      // when agentConversation and codexConversation are both empty.
      const chatMessages = data.chatMessages || [];
      const conversationHistory = data.conversationHistory || [];
      const hasOnlyLegacyMessages =
        chatMessages.length > 0 && agentConv.length === 0 && codexConv.length === 0;
      let legacyConversation: LegacyRitemarkConversationRun | null = null;
      if (isLegacyAgent || hasOnlyLegacyMessages) {
        const firstUserMsg = chatMessages.find((m) => m.role === 'user');
        legacyConversation = {
          id: `${id}-legacy`,
          runtimeId: 'legacy-ritemark',
          userPrompt: firstUserMsg?.content ?? '',
          status: 'complete',
          timestamp: chatMessages[0]?.timestamp ?? data.createdAt,
          completedAt: data.updatedAt,
          providerTurn: { messages: chatMessages, conversationHistory },
        };
      }

      const previous = state.activeConversationId ? state.conversations[state.activeConversationId] : null;
      const restored = createConversationState(id, {
        createdAt: data.createdAt,
        agentConversation: stampConversationId(agentConv, id),
        codexConversation: stampConversationId(codexConv, id),
        chatMessages,
        conversationHistory,
        legacyConversation,
        selectedAgent: loadedAgentId,
        selectedModel: previous?.selectedModel ?? '',
        codexSelectedModel: previous?.codexSelectedModel ?? '',
        opencodeSelectedModel: previous?.opencodeSelectedModel ?? '',
        pendingRuntime: {
          runtimeId: loadedAgentId,
          modelId: previous?.pendingRuntime.modelId ?? '',
          mode: previous?.pendingRuntime.mode ?? 'auto',
        },
        ...computeContextState(agentConv),
      });

      const pruned = discardIfEmptyOnSwitchAway(state.activeConversationId, id) ?? state.conversations;
      set({
        conversations: { ...pruned, [id]: restored },
        activeConversationId: id,
        showHistoryPanel: false,
      });
      focusComposerSoon();

      // Update agent selection in extension
      vscode.postMessage({ type: 'ai-select-agent', agentId: loadedAgentId, conversationId: id });
    },

    /**
     * "New chat".
     *
     * Sprint 99 (R10 + E4): this creates an ADDITIONAL thread. It no longer
     * wipes the current one and no longer resets any provider session — the old
     * "new chat destroys the live one" semantic is gone.
     */
    openLandingChat: (runtimeId, text, fromStatus) => {
      const state = get();
      const current = activeConversation();
      // #1088: a status bar click never throws away an unsent draft: it only focuses that chat.
      if (fromStatus && current) {
        const hasDraft = !state.composerEmpty || Boolean(state.composerDrafts[current.id])
          || state.composerFill?.conversationId === current.id;
        if (hasDraft) {
          state.switchConversation(current.id);
          return;
        }
      }

      // R10: a blank chat already open is the new chat (one empty thread at a time); it takes the clicked AI below.
      state.startNewConversation();
      const fresh = activeConversation();
      if (fromStatus && fresh) {
        if (fresh.pendingRuntime.runtimeId !== runtimeId) {
          state.setPendingRuntime({ runtimeId, modelId: '' });
        }
        if (fresh.selectedAgent !== runtimeId) state.selectAgent(runtimeId);
        // The sidebar may still be starting. The new, empty box takes this
        // focus request when it mounts, even if the first focus attempt was early.
        state.fillComposer('', 0);
      }
      set({ pendingLanding: { runtimeId, text, since: Date.now(), statusChatId: fromStatus ? fresh?.id : undefined } });
      get().applyPendingLanding();
    },

    startChatFromHost: (request) => {
      // Sprint 142 (R5b): a second press of Home's ready request opens the chat its first press filled, focused; the
      // request goes back into an empty box. A chat that is gone (closed, or dropped as empty) gets a new one.
      const reopen = request.conversationId ? get().conversations[request.conversationId] : undefined;
      if (reopen) {
        const state = get();
        const box = reopen.id === state.activeConversationId
          ? (state.composerEmpty ? '' : 'words')
          : (state.composerDrafts[reopen.id] ?? '');
        state.switchConversation(reopen.id);
        const refill = request.fill === 'if-empty' ? refillOnReopen(box, request) : null;
        if (refill) set({ composerFill: { conversationId: reopen.id, text: refill.text, cursor: refill.cursor, nonce: Date.now() } });
        return;
      }
      get().startNewConversation();
      set({ pendingLanding: { runtimeId: request.runtimeId, text: '', since: Date.now(), start: request } });
      get().applyPendingLanding();
    },

    fillComposer: (text, cursor, origin) => {
      const conversationId = get().activeConversationId;
      if (!conversationId) return;
      set({ composerFill: { conversationId, text, cursor, nonce: Date.now() } });
      if (origin?.readyRequest || origin?.startingPoint) {
        vscode.postMessage({
          type: 'guidance/origin',
          conversationId,
          ...(origin.readyRequest ? { readyRequest: origin.readyRequest } : {}),
          ...(origin.startingPoint ? { startingPoint: { place: origin.startingPoint, text } } : {}),
          ...(origin.fromHome ? { fromHome: true } : {}),
        });
      }
    },

    continueWithAlternative: (runtimeId, modelId, text) => {
      const conversation = activeConversation();
      if (!conversation) return;
      const running = conversation.codexConversation.some((turn) => turn.isRunning)
        || conversation.agentConversation.some((turn) => turn.isRunning);
      if (running) get().cancelRequest();
      get().selectRuntimeModel(runtimeId, modelId);
      if (text.trim()) get().fillComposer(text, text.length);
    },

    takeComposerFill: () => set({ composerFill: null }),

    // ── Sprint 186 (R6, R7): the team ──
    openRoleChat: (roleId, options) => {
      const state = get();
      const role = state.teamRoles.find((r) => r.id === roleId);
      if (!role) return;
      if (role.cloudOnly) {
        loadRole(roleId, () => get().openRoleChat(roleId, options));
        return;
      }
      pendingRoleLoad = undefined;
      if (!options?.fresh) {
        const latest = latestRoleConversationId(state, roleId);
        if (latest) {
          get().loadSavedConversation(latest);
          set({ roleCardOpen: false });
          if (options?.fill) get().fillComposer(options.fill, options.fill.length);
          return;
        }
      }
      const current = state.activeConversationId ? state.conversations[state.activeConversationId] : null;
      // A blank chat is reused only when it is already this role's, or has no role.
      const reuse = current && isConversationEmpty(current) && (current.roleId === roleId || !current.roleId);
      const id = reuse ? current!.id : (() => {
        if (current && isConversationEmpty(current) && current.roleId !== roleId) {
          // Start beside the other role's empty chat, using the AI already shown.
          const conversation = createConversationState(generateId(), {
            selectedAgent: current.selectedAgent,
            selectedModel: current.selectedModel,
            codexSelectedModel: current.codexSelectedModel,
            opencodeSelectedModel: current.opencodeSelectedModel,
            pendingRuntime: current.pendingRuntime,
          });
          set({ conversations: { ...get().conversations, [conversation.id]: conversation }, activeConversationId: conversation.id });
          return conversation.id;
        }
        get().startNewConversation();
        return get().activeConversationId!;
      })();
      set((s2) => ({
        conversations: { ...s2.conversations, [id]: { ...s2.conversations[id], roleId } },
        activeConversationId: id,
        showHistoryPanel: false,
        roleCardOpen: false,
      }));
      vscode.postMessage({ type: 'roles/bind-chat', conversationId: id, roleId });
      if (role.runsOn) applyRoleRunsOn(role.runsOn);
      // The cursor waits at the "…" the person replaces, or at the end.
      if (options?.fill) get().fillComposer(options.fill, options.fill.includes('…') ? options.fill.indexOf('…') : options.fill.length);
      focusComposerSoon();
    },

    selectRoleRuntime: (runtimeId, effort) => {
      const state = get();
      const conversation = activeConversation();
      if (!conversation) return;
      const modelId = resolveAvailableRuntimeModel(runtimeId, {
        claude: conversation.selectedModel,
        codex: conversation.codexSelectedModel,
        opencode: conversation.opencodeSelectedModel,
        gemini: conversation.geminiSelectedModel,
      }, {
        claude: state.models,
        codex: state.codexModels,
        opencode: state.byokProviderModels,
        acpProviders: state.acpProviders,
        gemini: state.geminiModels,
      });
      // Name the role's AI even if its model list is empty so the set-up notice can guide the user.
      get().selectRuntimeModel(runtimeId, modelId ?? '', { forRole: true, effort });
    },

    makeRole: (input, then) => {
      const requestId = nextId();
      set({ roleSave: { requestId, ...(then ? { then } : {}) } });
      vscode.postMessage({ type: 'roles/make', requestId, ...(input.starter ? { starter: input.starter } : { fields: input.fields }) });
    },

    saveRole: (roleId, fields) => {
      const requestId = nextId();
      const state = get();
      const { activeConversationId } = state;
      const previous = state.teamRoles.find((role) => role.id === roleId)?.runsOn;
      const value = fields.runsOn;
      const changed = value && (value.runtime !== previous?.runtime || value.model !== previous?.model || value.effort !== previous?.effort);
      const applyRunsOn = changed && activeConversationId &&
        roleIdOfConversation(state.conversations, state.hostConversations, activeConversationId) === roleId
        ? { conversationId: activeConversationId, value }
        : undefined;
      set({ roleSave: { requestId, applyRunsOn } });
      vscode.postMessage({ type: 'roles/save', requestId, roleId, fields });
    },

    removeRole: (roleId) => {
      vscode.postMessage({ type: 'roles/remove', roleId });
    },

    openRoleSheet: (sheet) => {
      if (sheet?.mode === 'edit' && get().teamRoles.find(role => role.id === sheet.roleId)?.cloudOnly) {
        loadRole(sheet.roleId, () => get().openRoleSheet(sheet));
        return;
      }
      pendingRoleLoad = undefined;
      set({ roleSheet: sheet, roleSave: null });
      if (sheet) vscode.postMessage({ type: 'roles/list-request' });
    },
    closeRoleSheet: () => set({ roleSheet: null, roleSave: null }),
    setRoleCardOpen: (open) => set({ roleCardOpen: open }),
    dismissTeamNotice: () => set({ teamNotice: null }),
    setComposerModelLabel: (label) => { if (get().composerModelLabel !== label) set({ composerModelLabel: label }); },

    setComposerEmpty: (empty) => {
      if (get().composerEmpty !== empty) set({ composerEmpty: empty });
    },

    applyPendingLanding: () => {
      const pending = get().pendingLanding;
      const conversation = activeConversation();
      if (!pending || !conversation) return;
      if (pending.statusChatId && (pending.statusChatId !== conversation.id
          || conversation.pendingRuntime.runtimeId !== pending.runtimeId || !isConversationEmpty(conversation))) {
        set({ pendingLanding: null });
        return;
      }
      if (conversation.selectedAgent !== pending.runtimeId || conversation.pendingRuntime.runtimeId !== pending.runtimeId
          || (pending.statusChatId && !conversation.pendingRuntime.modelId)) {
        const state = get();
        const modelId = resolveAvailableRuntimeModel(pending.runtimeId, {
          claude: conversation.selectedModel,
          codex: conversation.codexSelectedModel,
          opencode: conversation.opencodeSelectedModel,
          gemini: conversation.geminiSelectedModel,
        }, {
          claude: state.models,
          codex: state.codexModels,
          opencode: state.byokProviderModels,
          acpProviders: state.acpProviders,
          gemini: state.geminiModels,
        });
        if (!modelId) {
          // Not known yet: the next host message may bring it. Sprint 143 (#551, R2): ChatGPT's and Claude's
          // lists are local and always come, so their landing waits for them; only OpenCode's, which needs
          // the providers' keys, gives up after 20 s, and says so to the host's log.
          if (pending.runtimeId === 'opencode' && Date.now() - pending.since > 20_000) {
            set({ pendingLanding: null });
            vscode.postMessage({ type: 'landing/dropped', runtimeId: pending.runtimeId, reason: 'no model after 20 s' });
          }
          return;
        }
        get().selectRuntimeModel(pending.runtimeId, modelId);
      }
      if (pending.start) {
        // Sprint 140 (R5): the ready request goes as the person's own first message, or waits in the box.
        const start = pending.start;
        set({ pendingLanding: null, landingPlaceholder: null });
        if (!start.send) {
          get().fillComposer(start.text, start.cursor ?? start.text.length, start.origin ? { readyRequest: start.origin, fromHome: true } : undefined);
          return;
        }
        if (start.origin) vscode.postMessage({ type: 'guidance/origin', conversationId: conversation.id, readyRequest: start.origin, fromHome: true });
        if (start.runtimeId === 'codex') get().sendCodexMessage(start.text);
        else if (start.runtimeId === 'opencode') get().sendOpenCodeMessage(start.text);
        // Sprint 180 PR 6 (review of #1201): Home's Ask Gemini goes as a Gemini turn, never Claude's
        else if (start.runtimeId === 'gemini') get().sendGeminiMessage(start.text);
        else get().sendAgentMessage(start.text);
        return;
      }
      set({
        pendingLanding: null,
        landingPlaceholder: pending.statusChatId ? null
          : { conversationId: conversation.id, runtimeId: pending.runtimeId, text: pending.text },
      });
    },

    startNewConversation: () => {
      const id = get().activeConversationId;
      if (id) persistConversation(id);
      get().createConversation();
      set({ showHistoryPanel: false });
      focusComposerSoon();
    },

    toggleHistoryPanel: () => {
      const state = get();
      if (!state.showHistoryPanel) {
        // Load list when opening
        get().loadConversationList();
      }
      set({ showHistoryPanel: !state.showHistoryPanel });
    },

    setPinnedConversationIds: (ids) => {
      const unique = [...new Set(ids)].slice(0, MAX_PINNED_CONVERSATIONS);
      set({ pinnedConversationIds: unique });
    },

    bringChatDocumentForward: (conversationId) => {
      vscode.postMessage({ type: 'chat-document:bring-forward', conversationId });
    },

    pinConversation: (id) => {
      const state = get();
      if (state.pinnedConversationIds.includes(id) || state.pinnedConversationIds.length >= MAX_PINNED_CONVERSATIONS) return;
      set({ pinnedConversationIds: [...state.pinnedConversationIds, id] });
    },

    unpinConversation: (id) => {
      set({ pinnedConversationIds: get().pinnedConversationIds.filter((item) => item !== id) });
    },

    renameHostConversation: (id, title) => {
      const summary = get().hostConversations.find((item) => item.conversationId === id);
      const normalized = title.replace(/\s+/g, ' ').trim();
      if (!summary || !normalized || normalized === summary.title) return;
      postConversationRequest({
        type: 'conversation/rename',
        conversationId: id,
        bindingGeneration: summary.bindingGeneration,
        title: normalized,
      });
    },

    moveEarlierConversation: (id) => {
      const summary = get().earlierConversations.find((item) => item.conversationId === id);
      if (!summary) return;
      postConversationRequest({
        type: 'conversation/move-unassigned',
        conversationId: id,
        bindingGeneration: summary.bindingGeneration,
      });
    },

    deleteHostConversation: (id, stopRunning = false, recovery = false) => {
      const summaries = recovery ? get().earlierConversations : get().hostConversations;
      const summary = summaries.find((item) => item.conversationId === id);
      if (!summary) return;
      postConversationRequest({
        type: 'conversation/delete',
        conversationId: id,
        bindingGeneration: summary.bindingGeneration,
        stopRunning,
        ...(recovery ? { recovery: true } : {}),
      });
    },

    /**
     * `/clear` — explicitly throw the current thread away.
     *
     * It resets exactly ONE conversation's runtime session, never "all
     * providers". The replacement gets a fresh id
     * so the next turn does not overwrite the cleared conversation in History
     * (#135).
     */
    clearChat: () => {
      const state = get();
      const previousId = state.activeConversationId;
      const previous = previousId ? state.conversations[previousId] : null;
      if (!previous || !previousId) return;

      resetProviderSession(previousId);

      const fresh = createConversationState(generateId(), {
        selectedAgent: previous.selectedAgent,
        selectedModel: previous.selectedModel,
        codexSelectedModel: previous.codexSelectedModel,
        opencodeSelectedModel: previous.opencodeSelectedModel,
        pendingRuntime: previous.pendingRuntime,
      });
      const conversations = { ...state.conversations };
      delete conversations[previousId];
      conversations[fresh.id] = fresh;

      set({ conversations, activeConversationId: fresh.id });
    },

    // ── Message handler ──

    handleExtensionMessage: (message) => {
      const state = get();

      // Sprint 117: the host's comment-task and conversation-select messages
      // are matched before the union switch. The editor no longer relays
      // `comment:submit` to us at all — the host accepts the task, decides the
      // destination (D5) and tells us what to run.
      if (handleHostControlMessage(message)) return;

      switch (message.type) {
        case 'composer:sign-in-browser-state':
        case 'composer:sign-in-result': {
          const pending = state.composerSignIn;
          if (!pending || pending.ready || pending.requestId !== message.requestId
            || pending.conversationId !== message.conversationId || pending.runtimeId !== message.runtimeId) break;
          if (message.type === 'composer:sign-in-browser-state') {
            if (pending.runtimeId === 'codex') set({ composerSignIn: { ...pending, browserOpened: message.opened } });
          } else if (message.outcome === 'ready') set({ composerSignIn: { ...pending, ready: true, browserOpened: false } });
          else finishComposerSignIn(pending, message.outcome);
          break;
        }
        case 'agent:answerReactionResult':
          answerFeedbackStore.getState().finishReaction(message);
          break;
        case 'agent:answerFeedbackResult':
          answerFeedbackStore.getState().finishSend(message);
          break;
        case 'agent:openFeedbackResult':
          answerFeedbackStore.getState().finishOpen(message);
          break;
        case 'agent:answerReactions':
          answerFeedbackStore.getState().restoreReactions(message);
          break;
        case 'conversation/canonical-id': {
          const current = get();
          const local = current.conversations[message.clientConversationId];
          if (!local) break;
          const conversations = { ...current.conversations };
          delete conversations[message.clientConversationId];
          // Sprint 186 R8: a "Sent to Writer" note that points at the chat's client id follows it to its canonical id.
          for (const [id, other] of Object.entries(conversations)) {
            if (other.sentTo?.some((note) => note.conversationId === message.clientConversationId)) {
              conversations[id] = {
                ...other,
                sentTo: other.sentTo.map((note) => (note.conversationId === message.clientConversationId ? { ...note, conversationId: message.conversationId } : note)),
              };
            }
          }
          conversations[message.conversationId] = {
            ...local,
            id: message.conversationId,
            agentConversation: stampConversationId(local.agentConversation, message.conversationId),
            codexConversation: stampConversationId(local.codexConversation, message.conversationId),
          };
          const thinkingEffortCapabilities = { ...current.thinkingEffortCapabilities };
          if (thinkingEffortCapabilities[message.clientConversationId]) {
            thinkingEffortCapabilities[message.conversationId] = thinkingEffortCapabilities[message.clientConversationId];
            delete thinkingEffortCapabilities[message.clientConversationId];
          }
          const thinkingEffortNotices = { ...current.thinkingEffortNotices };
          if (thinkingEffortNotices[message.clientConversationId]) {
            thinkingEffortNotices[message.conversationId] = thinkingEffortNotices[message.clientConversationId];
            delete thinkingEffortNotices[message.clientConversationId];
          }
          // Sprint 155: prompts already waiting under the client id (a second
          // comment on the same document, sent before the first turn began)
          // move with the chat, or they would wait under an id nobody drains.
          const promptQueues = { ...current.promptQueues };
          const waiting = promptQueues[message.clientConversationId];
          if (waiting) {
            promptQueues[message.conversationId] = [
              ...(promptQueues[message.conversationId] ?? []),
              ...waiting.map((item) => ({ ...item, conversationId: message.conversationId })),
            ];
            delete promptQueues[message.clientConversationId];
          }
          set({
            conversations,
            activeConversationId: current.activeConversationId === message.clientConversationId
              ? message.conversationId
              : current.activeConversationId,
            pinnedConversationIds: current.pinnedConversationIds.map((id) => id === message.clientConversationId ? message.conversationId : id),
            thinkingEffortCapabilities,
            thinkingEffortNotices,
            promptQueues,
          });
          break;
        }

        case 'thinking-effort/capability': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          set({
            thinkingEffortCapabilities: {
              ...get().thinkingEffortCapabilities,
              [targetId]: {
                ...get().thinkingEffortCapabilities[targetId],
                [message.runtimeId]: message.capability,
              },
            },
          });
          break;
        }

        case 'thinking-effort/status': {
          const targetId = routeInbound(message);
          if (targetId && message.message) {
            set({
              thinkingEffortNotices: {
                ...get().thinkingEffortNotices,
                [targetId]: message.message,
              },
            });
          }
          break;
        }

        case 'conversation/continuation-state': {
          const current = get();
          const conversation = current.conversations[message.conversationId];
          if (!conversation) break;
          if (message.state.mode === 'transcript-restored' && message.turnId) {
            // #1321: "Continuing with …" only for a switch of AI the person made, which
            // `withRuntimeSwitchBoundary` already marked on this turn. A runtime that only
            // restarted its own session stays quiet when the history was carried over in
            // full, and says one line when older messages were left out. An unanswered
            // earlier request is not mentioned: the person already sees no answer came.
            const turnId = message.turnId;
            const label = RUNTIME_LABELS[message.runtimeId];
            const switched = conversation.transcriptBoundaries.some((boundary) => boundary.turnId === turnId);
            const details = switched
              ? [
                  `Continuing with ${label}. Previous messages were included as context.`,
                  ...(message.state.truncated === true ? ['Some older messages were left out.'] : []),
                ]
              : message.state.truncated === true
                ? [`${label} started over and doesn't see some older messages in this chat.`]
                : [];
            if (details.length === 0) {
              set({
                conversations: {
                  ...current.conversations,
                  [message.conversationId]: { ...conversation, continuationNotice: null },
                },
              });
              break;
            }
            set({
              conversations: {
                ...current.conversations,
                [message.conversationId]: {
                  ...conversation,
                  continuationNotice: null,
                  transcriptBoundaries: [
                    ...conversation.transcriptBoundaries.filter((boundary) => boundary.turnId !== message.turnId),
                    {
                      id: `transcript-restored-${message.turnId}`,
                      turnId: message.turnId,
                      runtimeId: message.runtimeId,
                      timestamp: Date.now(),
                      message: details.join(' '),
                    },
                  ],
                },
              },
            });
            break;
          }
          const visibleMode = message.state.mode === 'context-unavailable'
            || message.state.mode === 'runtime-unavailable';
          set({
            conversations: {
              ...current.conversations,
              [message.conversationId]: {
                ...conversation,
                continuationNotice: visibleMode
                  ? {
                      mode: message.state.mode as 'context-unavailable' | 'runtime-unavailable',
                      runtimeId: message.runtimeId,
                      ...(message.turnId ? { turnId: message.turnId } : {}),
                      truncated: message.state.truncated === true,
                      unansweredPriorRequest: message.state.unansweredPriorRequest === true,
                    }
                  : null,
              },
            },
          });
          break;
        }

        case 'conversation/result': {
          // Sprint 130: the answer to a card's background load is the card's,
          // never a reason to switch conversations.
          const backgroundLoad = backgroundLoads.get(message.requestId)
          if (backgroundLoad) {
            backgroundLoads.delete(message.requestId)
            const loaded = message.ok ? (message.data as { conversation?: ConversationProjectionV1 | null }).conversation ?? null : null
            backgroundLoad(loaded)
            break
          }
          // Sprint 152 (R5): whatever a conversation's answer is, the one on its way at the start is no longer awaited
          if (message.operation === 'conversation/get' && get().startConversationsPending > 0) {
            set({ startConversationsPending: get().startConversationsPending - 1 });
          }
          if (!message.ok) {
            if (message.operation === 'legacy/import-batch') {
              // A later initialize may retry safely: host migration is
              // fingerprint-deduplicated and authority was not advanced by a
              // completely failed non-empty batch.
              legacyInventorySent = false;
              pendingLegacyMigrationBatches = [];
            }
            set({ conversationStoreNotice: message.error.message });
            break;
          }
          const data = message.data as Record<string, unknown>;
          if (message.operation === 'conversation/initialize') {
            const initialized = message.data as ConversationInitializeResult;
            setLegacyStorageReadOnly(initialized.rolloutMode !== 'legacy');
            if (initialized.rolloutMode === 'legacy') {
              selectLegacyStorageScope();
            }
            set({
              conversationRolloutMode: initialized.rolloutMode,
              hostConversations: initialized.conversations,
              earlierConversations: initialized.earlierConversations,
              savedConversations: initialized.rolloutMode === 'legacy' ? listConversations() : [],
              conversationStoreNotice: null,
            });
            if (initialized.rolloutMode === 'legacy'
              && get().durableAgentConversationsEnabled
              && !legacyInventorySent) {
              // Copy-first cutover: inventory the legacy store while it is
              // still authoritative. The host marks cutover only after this
              // request succeeds, including the valid empty-inventory case.
              startLegacyInventoryMigration(discoverLegacyConversationCandidates());
            } else if (initialized.rolloutMode !== 'legacy' && !legacyInventorySent) {
              const records = discoverLegacyConversationCandidates();
              if (records.length > 0) startLegacyInventoryMigration(records);
              else legacyInventorySent = true;
            }
            if (initialized.selectedConversationId) {
              set({ startConversationsPending: get().startConversationsPending + 1 });
              postConversationRequest({ type: 'conversation/get', conversationId: initialized.selectedConversationId });
            }
            break;
          }
          if (message.operation === 'conversation/list' && Array.isArray(data.conversations)) {
            set({
              hostConversations: data.conversations as ConversationSummaryV1[],
              earlierConversations: Array.isArray(data.earlierConversations) ? data.earlierConversations as ConversationSummaryV1[] : [],
              conversationStoreNotice: null,
            });
            break;
          }
          if (message.operation === 'legacy/import-batch') {
            const nextBatch = pendingLegacyMigrationBatches.shift();
            if (nextBatch) {
              postConversationRequest({ type: 'legacy/import-batch', records: nextBatch });
              break;
            }
            // Re-resolve the monotonic cutover marker. A fresh profile has an
            // empty import but must still enter host-canonical mode.
            postConversationRequest({ type: 'conversation/initialize' });
            break;
          }
          if ((message.operation === 'conversation/rename' || message.operation === 'conversation/move-unassigned') && data.conversation) {
            postConversationRequest({ type: 'conversation/list' });
            set({ conversationStoreNotice: null });
            break;
          }
          if ((message.operation === 'conversation/get' || message.operation === 'conversation/undo-delete') && data.conversation) {
            if (data.recovery === true) {
              postConversationRequest({ type: 'conversation/list' });
              set({ conversationStoreNotice: null });
              break;
            }
            const projection = data.conversation as ConversationProjectionV1;
            const current = get();
            const restored = reconcileRestoredModels(
              projectionToConversation(projection, current.activeConversationId ? current.conversations[current.activeConversationId] : undefined),
              restoreCatalogs(),
            );
            const conversations = { ...current.conversations, [restored.id]: restored };
            const activeConversationId = restored.id;
            set({
              conversations,
              activeConversationId,
              showHistoryPanel: false,
              conversationStoreNotice: null,
            });
            focusComposerSoon();
            postConversationRequest({ type: 'conversation/list' });
            // Review of #1262: a role's chat reopened from History doesn't make the role's AI "the AI last chosen".
            if (!restored.roleId) set({ lastChosenAgent: restored.selectedAgent });
            vscode.postMessage({ type: 'ai-select-agent', agentId: restored.selectedAgent, conversationId: restored.id, ...(restored.roleId ? { remember: false } : {}) });
            break;
          }
          if (message.operation === 'conversation/delete' && typeof data.conversationId === 'string' && typeof data.undoToken === 'string') {
            const current = get();
            const recovery = data.recovery === true;
            const conversations = { ...current.conversations };
            delete conversations[data.conversationId];
            const nextSummary = recovery ? undefined : current.hostConversations.find((item) => item.conversationId !== data.conversationId);
            const nextOpenId = Object.keys(conversations)[0] ?? null;
            set({
              conversations,
              activeConversationId: current.activeConversationId === data.conversationId ? nextOpenId : current.activeConversationId,
              pinnedConversationIds: current.pinnedConversationIds.filter((id) => id !== data.conversationId),
              // Review of #1263: a deleted chat's role step goes with it.
              roleTurnContexts: Object.fromEntries(Object.entries(current.roleTurnContexts).filter(([id]) => id !== data.conversationId)),
              // Review of #1265: a deleted chat's reach goes with it
              reachByConversation: Object.fromEntries(Object.entries(current.reachByConversation).filter(([id]) => id !== data.conversationId)),
            });
            postConversationRequest({ type: 'conversation/list' });
            if (!nextOpenId && nextSummary) postConversationRequest({ type: 'conversation/get', conversationId: nextSummary.conversationId });
            break;
          }
          break;
        }

        case 'conversation/changed':
          postConversationRequest({ type: 'conversation/list' });
          break;

        case 'conversation/store-status':
          set({ conversationStoreNotice: message.state === 'degraded' ? (message.message ?? 'Conversation storage needs attention.') : null });
          break;

        case 'ai-key-status':
          set({ hasApiKey: message.hasKey });
          break;

        case 'connectivity-status':
          set({ isOnline: message.isOnline, isCheckingConnectivity: false });
          break;

        case 'agent:bootstrap-error':
          if (message.generation < get().bootstrapGeneration) break;
          set({
            bootstrapGeneration: message.generation,
            bootstrapError: message.error,
            ready: false,
          });
          break;

        case 'agent:status-checking': {
          if (message.generation !== get().bootstrapGeneration) break;
          if (message.revision < get().sidebarStatusRevisions[message.runtimeId]) break;
          // A re-check in flight is NOT the same fact as "unknown". Keep
          // whatever phase/error is already known (possibly still 'checking'
          // on a genuine first load) and only raise the in-flight flag — see
          // the `runtimeHydration` doc comment above for why.
          const current = get().runtimeHydration[message.runtimeId];
          set({
            runtimeHydration: {
              ...get().runtimeHydration,
              [message.runtimeId]: { ...current, refreshing: true },
            },
            sidebarStatusRevisions: {
              ...get().sidebarStatusRevisions,
              [message.runtimeId]: message.revision,
            },
          });
          break;
        }

        case 'agent:runtime-status-error':
          if (message.generation !== get().bootstrapGeneration) break;
          if (message.revision < get().sidebarStatusRevisions[message.runtimeId]) break;
          set({
            runtimeHydration: {
              ...get().runtimeHydration,
              [message.runtimeId]: { phase: 'error', error: message.error, refreshing: false },
            },
            sidebarStatusRevisions: {
              ...get().sidebarStatusRevisions,
              [message.runtimeId]: message.revision,
            },
          });
          break;

        case 'agent:discovery': {
          if (message.generation !== get().bootstrapGeneration) break;
          if (message.revision < get().sidebarStatusRevisions.discovery) break;
          set({
            discoveredAgents: message.agents,
            discoveredCommands: message.commands,
            sidebarStatusRevisions: { ...get().sidebarStatusRevisions, discovery: message.revision },
          });
          break;
        }

        case 'agent:sign-in-history': {
          const known = get().signedInBefore;
          const added = message.runtimeIds.filter((id) => !known.includes(id));
          if (added.length) set({ signedInBefore: [...known, ...added] });
          break;
        }

        case 'agent:bootstrap':
        case 'agent:config': {
          const bootstrap = message.type === 'agent:bootstrap' ? message : null;
          const legacyConfig = message.type === 'agent:config' ? message : null;
          if (bootstrap && bootstrap.generation < get().bootstrapGeneration) break;
          const newCodexModels = message.codexModels || [];
          const newClaudeModels = message.models || [];
          const incomingAgent = (message.selectedAgent as AgentId) || 'claude-code';
          const incomingRuntimeId: AgentId = isAgentId(incomingAgent) ? incomingAgent : 'claude-code';
          const incomingCodexStatus = legacyConfig?.codexStatus ?? get().codexStatus;
          const opencodeEnabled = message.opencodeEnabled ?? get().opencodeEnabled;
          const acpProviders = legacyConfig?.acpProviders ?? get().acpProviders;
          const byokProviderModels = message.byokProviderModels ?? get().byokProviderModels;

          // Model-catalog reconciliation applies to EVERY open thread: if a thread's
          // selection is no longer in the catalog it falls back to the first entry.
          // Runtime binding (selectedAgent / pendingRuntime.runtimeId) is applied only
          // to the ACTIVE thread — the host's "selected agent" is a single value and
          // must not re-bind background threads to a different runtime.
          //
          // The host's Claude model is likewise one app-wide value: the last pick in
          // any thread or window. It only fills the active thread when that thread
          // has no catalog model of its own. It is never a newer choice for the
          // thread: the host answers `ai-select-agent` with this bootstrap before
          // `ai-select-model` is saved, so a Codex → Claude pick used to come back
          // as the previous model (2026-10-02).
          const activeId = get().activeConversationId;
          const applyHostDefault = !get().ready;
          const conversations: Record<string, ConversationState> = {};
          for (const conversation of Object.values(get().conversations)) {
            const codexSelectedModel = newCodexModels.some((m: { id: string }) => m.id === conversation.codexSelectedModel)
              ? conversation.codexSelectedModel
              : (defaultCodexModelId(newCodexModels) || conversation.codexSelectedModel);
            const hostClaudeModel = conversation.id === activeId && message.selectedModel
              ? reconciledModelId(newClaudeModels, message.selectedModel)
              : undefined;
            const selectedModel = reconciledModelId(newClaudeModels, conversation.selectedModel)
              ?? hostClaudeModel
              ?? (newClaudeModels[0]?.id || conversation.selectedModel);
            const isActiveBlankConversation = applyHostDefault
              && conversation.id === activeId
              && conversation.usesNoAiDefault === undefined
              && isConversationEmpty(conversation);
            // Sprint 139 (#417): a chat keeps its OpenCode model while a configured provider offers it,
            // else the first configured one, as a restored chat does.
            const opencodeSelectedModel = reconciledOpenCodeModel(conversation.opencodeSelectedModel, {
              opencodeEnabled,
              acpProviders,
              byok: byokProviderModels,
            });
            const incomingPendingModel = incomingRuntimeId === 'codex'
              ? codexSelectedModel
              : incomingRuntimeId === 'opencode'
                ? opencodeSelectedModel.replace(/^opencode:/, '')
                : incomingRuntimeId === 'gemini'
                  // Sprint 180 PR 6 (review of #1201): Gemini's own model, never Claude's
                  ? (conversation.geminiSelectedModel || get().geminiModels[0]?.value || '')
                  : selectedModel;
            conversations[conversation.id] = {
              ...conversation,
              selectedModel,
              codexSelectedModel,
              opencodeSelectedModel,
              // A thread bound to Claude runs the model its button shows: a queued
              // prompt and the AI disclosure read `pendingRuntime.modelId`.
              ...(conversation.pendingRuntime.runtimeId === 'claude-code'
                && conversation.pendingRuntime.modelId !== selectedModel
                ? { pendingRuntime: { ...conversation.pendingRuntime, modelId: selectedModel } }
                : {}),
              ...(isActiveBlankConversation
                ? {
                    selectedAgent: incomingAgent,
                    pendingRuntime: { ...conversation.pendingRuntime, runtimeId: incomingRuntimeId, modelId: incomingPendingModel },
                  }
                : {}),
            };
          }

          // The host can report a completed browser login either through the
          // setup callback or through its status polling refresh. Treat both
          // paths as the same transition for the inline recovery card.
          const incomingSetupStatus = legacyConfig?.setupStatus ?? get().setupStatus;
          const loginCompleted = (get().claudeLoginState === 'pending' || get().claudeLoginState === 'error')
            && incomingSetupStatus?.state === 'ready';
          const inlineLoginCompleted = loginCompleted && get().claudeLoginTurnId !== null;

          set({
            ready: true,
            ...(bootstrap ? {
              bootstrapGeneration: bootstrap.generation,
              bootstrapError: null,
            } : {}),
            agenticEnabled: message.agenticEnabled,
            durableAgentConversationsEnabled: message.durableAgentConversations !== false,
            composerThinkingEffortEnabled: message.composerThinkingEffortEnabled !== false,
            codexEnabled: message.codexEnabled ?? false,
            agents: message.agents,
            models: newClaudeModels,
            codexModels: newCodexModels,
            defaultClaudeModel: bootstrap?.defaultClaudeModel ?? get().defaultClaudeModel,
            globalClaudeModel: message.selectedModel ?? get().globalClaudeModel,
            codexStatus: incomingCodexStatus,
            dismissedCodexNoticeKey: getCodexCompatibilityNoticeKey(incomingCodexStatus)
              ? get().dismissedCodexNoticeKey
              : null,
            setupStatus: incomingSetupStatus,
            environmentStatus: legacyConfig?.environmentStatus ?? get().environmentStatus,
            ...(loginCompleted ? {
              setupInProgress: false,
              setupError: null,
              claudeLoginState: inlineLoginCompleted ? 'success' as const : 'idle' as const,
              ...(!inlineLoginCompleted ? { claudeLoginTurnId: null } : {}),
            } : {}),
            hasSeenWelcome: message.hasSeenWelcome ?? get().hasSeenWelcome,
            lastChosenAgent: incomingRuntimeId,
            discoveredAgents: legacyConfig?.discoveredAgents ?? get().discoveredAgents,
            discoveredCommands: legacyConfig?.discoveredCommands ?? get().discoveredCommands,
            claudeSdkVersion: message.claudeSdkVersion ?? get().claudeSdkVersion,
            // Sprint 76: OpenCode / ACP fields
            opencodeEnabled,
            acpProviders,
            byokProviderModels,
            // Sprint 103 R6: capability map from the host registry.
            runtimeCapabilities: message.runtimeCapabilities ?? get().runtimeCapabilities,
            workspacePath: message.workspacePath || undefined,
            conversations,
          });

          // Conversation persistence is an independent hydration domain. The
          // atomic catalog/model commit above must remain complete even when
          // legacy webview storage is full, corrupt, or unavailable.
          try {
            if (message.workspacePath) {
              setWorkspaceContext(message.workspacePath);
            }
            if (get().conversationRolloutMode === 'unknown') {
              postConversationRequest({ type: 'conversation/initialize' });
            } else {
              get().loadConversationList();
            }
          } catch (error) {
            console.error('[Agent Chat conversations] Initialization failed after bootstrap:', error);
            set({ conversationStoreNotice: 'Conversation history could not be loaded. Agent Chat is still available.' });
          }
          break;
        }

        case 'acp-providers': {
          if (message.generation !== undefined && message.generation !== get().bootstrapGeneration) break;
          if (message.revision !== undefined && message.revision < get().sidebarStatusRevisions.opencode) break;
          const conversations: Record<string, ConversationState> = {};
          for (const conversation of Object.values(get().conversations)) {
            // OpenCode's providers often arrive after the bootstrap: the same rule, now they are known.
            conversations[conversation.id] = {
              ...conversation,
              opencodeSelectedModel: reconciledOpenCodeModel(conversation.opencodeSelectedModel, {
                opencodeEnabled: message.enabled,
                acpProviders: message.providers,
                byok: get().byokProviderModels,
              }),
            };
          }
          set({
            opencodeEnabled: message.enabled,
            acpProviders: message.providers,
            conversations,
            runtimeHydration: {
              ...get().runtimeHydration,
              opencode: { phase: message.error ? 'error' : 'ready', error: message.error ?? null, refreshing: false },
            },
            ...(message.revision !== undefined ? {
              sidebarStatusRevisions: { ...get().sidebarStatusRevisions, opencode: message.revision },
            } : {}),
          });
          break;
        }

        case 'pin-agent': {
          const newAgentId = message.agentId ?? null;
          const currentAgent = get().pinnedAgent;
          const currentDismissal = get().pinnedAgentDismissal;
          // Carry over a dismissal: prefer the agent being replaced; otherwise keep
          // any pending dismissal that hasn't been delivered yet (unless it's the same agent now)
          let dismissal: string | null = null;
          if (currentAgent && currentAgent !== newAgentId) {
            dismissal = currentAgent;
          } else if (currentDismissal && currentDismissal !== newAgentId) {
            dismissal = currentDismissal;
          }
          set({
            pinnedAgent: newAgentId,
            pinnedAgentContent: message.content ?? null,
            pinnedAgentDismissal: dismissal,
          });
          break;
        }

        case 'codex:status': {
          if (message.generation !== undefined && message.generation !== get().bootstrapGeneration) break;
          if (message.revision !== undefined && message.revision < get().sidebarStatusRevisions.codex) break;
          const updates: Partial<AISidebarState> = {
            codexStatus: message.status,
            runtimeHydration: {
              ...get().runtimeHydration,
              codex: {
                phase: message.status.state === 'checking' ? 'checking' : 'ready',
                error: null,
                refreshing: false,
              },
            },
            ...(message.revision !== undefined ? {
              sidebarStatusRevisions: { ...get().sidebarStatusRevisions, codex: message.revision },
            } : {}),
          };

          if (!getCodexCompatibilityNoticeKey(message.status)) {
            updates.dismissedCodexNoticeKey = null;
          }

          set(updates);

          // The Codex binary/auth is app-global, so a not-ready status blocks the
          // running ChatGPT turn in every thread that has one.
          if (message.status.state !== 'ready') {
            for (const id of Object.keys(get().conversations)) {
              // Sprint 180 PR 6: only ChatGPT's own turns; OpenCode's and Gemini's keep running
              patchCodexTurn(id, (lastTurn) => (lastTurn.runtime ?? 'codex') !== 'codex' ? null : ({
                ...lastTurn,
                approval: undefined,
                isRunning: false,
                result: {
                  status: 'blocked',
                  error: message.status.error || 'ChatGPT is not ready.',
                },
              }));
            }
          }
          break;
        }

        // (Sprint 89 #109) 'agent:models-update' removed — the extension now re-sends
        // full 'agent:config' (with a reconciled selectedModel) on catalog refresh.

        case 'selection-update':
          set({
            selection: message.selection,
            ...(message.activeFilePath !== undefined
              ? { activeFilePath: message.activeFilePath ?? null, activeFileLabel: message.activeFileLabel ?? null, activeSlide: message.activeSlide ?? null }
              : {}),
          });
          break;

        case 'chat:source/opened':
          set({ openedSourceLink: { id: message.id, path: message.path } });
          break;
        case 'active-file-changed':
          set({ activeFilePath: message.path, activeFileLabel: message.label ?? null, activeSlide: message.slide ?? null });
          break;

        case 'chat-documents':
          set({ chatDocuments: message.documents ?? {}, frontDocumentPath: message.front ?? null });
          break;

        case 'active-browser-changed':
          set({ currentBrowserContext: message.context ?? null });
          break;

        case 'browser:share-question':
          set({ browserShareQuestion: { pageId: message.pageId, title: message.title } });
          break;

        case 'browser:share-question-clear':
          set({ browserShareQuestion: null });
          break;

        // Sprint 194 R2: a booking asked whether booked steps may run while the person is away; any answer clears it.
        case 'role/consent-question':
          if (typeof message.conversationId === 'string' && typeof message.line === 'string') {
            set({ stepConsentQuestion: { conversationId: message.conversationId, line: message.line, ask: message.ask, allow: message.allow, here: message.here } });
          }
          break;

        case 'role/consent-decided':
          set({ stepConsentQuestion: null });
          break;

        case 'ai-streaming':
          patchConversation(state.activeConversationId, () => ({ streamingContent: message.content }));
          break;

        case 'ai-result': {
          const assistantMsg: ChatMessage = {
            id: nextId(),
            role: 'assistant',
            content: message.message || '',
            timestamp: Date.now(),
          };
          const targetId = state.activeConversationId;
          patchConversation(targetId, (c) => ({
            isStreaming: false,
            streamingContent: '',
            chatMessages: [...c.chatMessages, assistantMsg],
            conversationHistory: [
              ...c.conversationHistory,
              { role: 'assistant' as const, content: message.message || '' },
            ],
          }));

          // Auto-save conversation after chat turn completes
          if (targetId) setTimeout(() => persistConversation(targetId), 100);
          break;
        }

        case 'ai-widget': {
          const preview =
            typeof message.args.newText === 'string'
              ? message.args.newText
              : typeof message.args.content === 'string'
                ? message.args.content
                : JSON.stringify(message.args);

          const widgetMsg: ChatMessage = {
            id: nextId(),
            role: 'assistant',
            content: "Here's what I'll do:",
            widget: {
              toolName: message.toolName,
              args: message.args,
              selection: message.selection,
              preview: typeof preview === 'string' ? preview : JSON.stringify(preview),
            },
            timestamp: Date.now(),
          };
          patchConversation(state.activeConversationId, (c) => ({
            isStreaming: false,
            streamingContent: '',
            chatMessages: [...c.chatMessages, widgetMsg],
          }));
          break;
        }

        case 'ai-error': {
          const errorMsg: ChatMessage = {
            id: nextId(),
            role: 'error',
            content: message.error,
            timestamp: Date.now(),
          };
          patchConversation(state.activeConversationId, (c) => ({
            isStreaming: false,
            streamingContent: '',
            chatMessages: [...c.chatMessages, errorMsg],
          }));
          break;
        }

        case 'ai-stopped':
          patchConversation(state.activeConversationId, () => ({ isStreaming: false, streamingContent: '' }));
          break;

        case 'landing:new-chat':
          get().openLandingChat(message.runtimeId, message.placeholder ?? '', message.fromStatus === true);
          break;

        case 'chat/start': {
          // Sprint 140 (R5): the host's one path for a visible chat with a request (Home's ready request).
          const runtimeId = isAgentId(message.runtimeId) ? message.runtimeId : null;
          if (!runtimeId || typeof message.text !== 'string') break;
          get().startChatFromHost({
            runtimeId,
            text: message.text,
            send: message.send === true,
            ...(typeof message.cursor === 'number' && Number.isInteger(message.cursor) && message.cursor >= 0 && message.cursor <= message.text.length ? { cursor: message.cursor } : {}),
            ...(message.origin === 'what_is_here' || message.origin === 'what_for' ? { origin: message.origin } : {}),
            ...(typeof message.conversationId === 'string' && message.conversationId ? { conversationId: message.conversationId } : {}),
            ...(message.fill === 'if-empty' ? { fill: 'if-empty' as const } : {}),
          });
          break;
        }

        // Sprint 162 PR 5: a theme change an AI made goes under that chat's newest reply (Claude's, or ChatGPT's and
        // OpenCode's, which share a transcript); what Undo did replaces its actions wherever it shows.
        case 'theme-change/add': {
          const chip = themeChipOf(message.change);
          const targetId = typeof message.conversationId === 'string' ? message.conversationId : null;
          const conversation = targetId ? get().conversations[targetId] : undefined;
          if (!chip || !conversation) break;
          const agentLast = conversation.agentConversation[conversation.agentConversation.length - 1];
          const codexLast = conversation.codexConversation[conversation.codexConversation.length - 1];
          const add = <T extends { themeChanges?: ThemeChangeChipView[] }>(turn: T): T => (turn.themeChanges?.some((entry) => entry.id === chip.id) ? turn : { ...turn, themeChanges: [...(turn.themeChanges ?? []), chip] });
          const codexNewer = codexLast && (!agentLast || codexLast.isRunning || (!agentLast.isRunning && codexLast.timestamp >= agentLast.timestamp));
          if (codexNewer) patchCodexTurn(targetId, add, { requireRunning: false });
          else if (agentLast) patchLastAgentTurn(targetId, add, { requireRunning: false });
          break;
        }

        case 'theme-change/undone': {
          if (typeof message.id !== 'string' || typeof message.words !== 'string') break;
          const { id, words } = message;
          const mark = <T extends { themeChanges?: ThemeChangeChipView[] }>(turn: T): T => (turn.themeChanges?.some((entry) => entry.id === id)
            ? { ...turn, themeChanges: turn.themeChanges.map((entry) => (entry.id === id ? { ...entry, undone: words } : entry)) }
            : turn);
          const next = Object.fromEntries(Object.entries(get().conversations).map(([key, conversation]) => [key, {
            ...conversation,
            agentConversation: conversation.agentConversation.map(mark),
            codexConversation: conversation.codexConversation.map(mark),
          }]));
          set({ conversations: next });
          break;
        }

        case 'starting-place': {
          const places = {} as Record<AgentId, StartingPlace>;
          for (const id of RUNTIME_ORDER) {
            const place = STARTING_PLACES.find((value) => value === message.places?.[id]);
            if (place) places[id] = place;
          }
          if (RUNTIME_ORDER.every((id) => places[id] !== undefined)) {
            set({ startingPlace: { places, hasAbout: message.hasAbout === true, readyRequest: startingReadyRequestFrom(message.readyRequest) } });
          }
          break;
        }

        case 'clear-chat':
          // "New chat" (ritemark.newChat command). Route through
          // startNewConversation so it behaves exactly like the `/new` command:
          // saves the current thread and opens an ADDITIONAL one (Sprint 99 R10 —
          // it no longer destroys the current thread).
          get().startNewConversation();
          break;

        case 'toggle-history-panel':
          get().toggleHistoryPanel();
          break;

        case 'chat:files-picked':
          window.dispatchEvent(new CustomEvent('ritemark:chat-files-picked', { detail: message.files }));
          break;

        case 'files-dropped':
          // Dispatch to ChatInput via DOM event (ChatInput manages its own pathChips state)
          window.dispatchEvent(new CustomEvent('ritemark:files-dropped', { detail: message.paths }));
          break;

        case 'agent-progress': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          const progress = message.progress as AgentProgress;
          if (isHiddenToolActivity(progress)) break;

          patchLastAgentTurn(targetId, (lastTurn) => {
            if (progress.type === 'text' || progress.type === 'plan_text') {
              if (progress.type === 'text' && !progress.message) {
                return { ...lastTurn, assistantText: undefined };
              }
              return {
                ...lastTurn,
                assistantText: lastTurn.assistantText ? `${lastTurn.assistantText}\n\n${progress.message}` : progress.message,
                ...(progress.type === 'plan_text' && {
                  planText: `${lastTurn.planText || ''}${lastTurn.planText ? '\n\n' : ''}${progress.message}`,
                }),
              };
            }

            // Handle subagent events specially
            if (progress.type === 'subagent_start' && progress.subagentId) {
              // Create a new subagent entry
              const newSubagent: SubagentProgress = {
                id: progress.subagentId,
                parentTurnId: lastTurn.id,
                task: progress.subagentTask || progress.message,
                status: 'running',
                activities: [],
                timestamp: progress.timestamp,
              };
              return {
                ...lastTurn,
                assistantText: undefined,
                activities: updateStep(lastTurn.activities, progress),
                subagents: [...(lastTurn.subagents || []), newSubagent],
              };
            }
            if (progress.type === 'subagent_progress' && progress.parentToolUseId) {
              // Add activity to the matching subagent
              return {
                ...lastTurn,
                activities: updateStep(lastTurn.activities, progress),
                subagents: lastTurn.subagents?.map((sa) =>
                  sa.id === progress.parentToolUseId
                    ? { ...sa, activities: updateStep(sa.activities, progress) }
                    : sa
                ),
              };
            }
            if (progress.type === 'subagent_done' && progress.subagentId) {
              // Mark subagent as done
              return {
                ...lastTurn,
                activities: updateStep(lastTurn.activities, progress),
                subagents: lastTurn.subagents?.map((sa) =>
                  sa.id === progress.subagentId
                    ? { ...sa, status: 'done' as const, result: progress.message }
                    : sa
                ),
              };
            }
            // AskUserQuestion consumes the preceding text as context for its card.
            const resetsQuestionContext = (progress.type === 'tool_use' && progress.tool !== 'AskUserQuestion')
              || progress.type === 'plan_ready' || progress.type === 'plan_autonomous';
            return {
              ...lastTurn,
              assistantText: resetsQuestionContext ? undefined : lastTurn.assistantText,
              activities: updateStep(lastTurn.activities, progress),
            };
          });
          break;
        }

        // Sprint 128: a background subagent's card changed — in whichever turn
        // holds it, also after that turn ended.
        case 'agent-task-progress': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          const progress = message.progress as AgentProgress;
          patchConversation(targetId, (c) => {
            const agentConversation = applyTaskProgress(c.agentConversation, progress);
            return agentConversation === c.agentConversation ? null : { agentConversation };
          });
          break;
        }

        // Sprint 128: the work still running in the background (replace
        // semantics). With endedCount, the session ended and took it with it.
        case 'agent-background-tasks': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          const tasks = Array.isArray(message.tasks) ? message.tasks as BackgroundTaskSummary[] : [];
          const endedCount = typeof message.endedCount === 'number' ? message.endedCount : 0;
          const before = get().conversations[targetId]?.backgroundTasks.length ?? 0;
          patchConversation(targetId, (c) => {
            if (!endedCount) return { backgroundTasks: tasks };
            const agentConversation = endRunningCards(c.agentConversation);
            const last = agentConversation[agentConversation.length - 1];
            const line: AgentProgress = { type: 'session_reset', message: tasksEndedLine(endedCount), timestamp: Date.now() };
            return {
              backgroundTasks: tasks,
              agentConversation: last
                ? [...agentConversation.slice(0, -1), { ...last, activities: [...last.activities, line] }]
                : agentConversation,
            };
          });
          // The final card states are worth keeping once the work is over.
          if (before > 0 && tasks.length === 0) setTimeout(() => persistConversation(targetId), 100);
          break;
        }

        // Sprint 128: Claude opened a turn itself after background work.
        case 'agent-turn-started': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          const turn: AgentConversationTurn = {
            id: typeof message.turnId === 'string' ? message.turnId : `runtime-${Date.now()}`,
            conversationId: targetId,
            origin: 'background-task',
            userPrompt: '',
            activities: [],
            isRunning: true,
            isPlan: false,
            planHandled: false,
            timestamp: Date.now(),
          };
          patchConversation(targetId, (c) => ({ agentConversation: [...c.agentConversation, turn] }));
          break;
        }

        case 'agent-question': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          // Sprint 128: a background subagent may ask after its turn ended.
          patchLastAgentTurn(targetId, (lastTurn) => ({ ...lastTurn, pendingQuestion: message.question }), { requireRunning: false });
          break;
        }

        case 'agent-plan-approval': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          patchLastAgentTurn(targetId, (lastTurn) => {
            const pendingPlanApproval: AgentPlanApprovalRequest = message.request;
            return {
              ...lastTurn,
              isPlan: true,
              planHandled: false,
              planDecision: undefined,
              pendingPlanApproval,
              assistantText: undefined,
              // ExitPlanMode's input.plan is the canonical plan text; streamed
              // plan_text events (lastTurn.planText) are only a fallback.
              planText: pendingPlanApproval.plan?.trim()
                ? pendingPlanApproval.plan
                : lastTurn.planText,
            };
          });
          break;
        }

        case 'agent-result': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          let landed = false;
          patchLastAgentTurn(
            targetId,
            (lastTurn) => {
              landed = true;
              // Check if this turn had a plan_ready activity → mark as plan
              const hasPlanActivity = lastTurn.activities.some(a => a.type === 'plan_ready');
              return {
                ...lastTurn,
                isRunning: false,
                isPlan: hasPlanActivity,
                pendingQuestion: undefined,
                pendingPlanApproval: undefined,
                approval: undefined,
                assistantText: undefined,
                result: {
                  ...(message.liveDeckSteps?.length ? { liveDeckSteps: message.liveDeckSteps } : {}),
                  text: message.text || '',
                  filesModified: message.filesModified || [],
                  metrics: message.metrics || { durationMs: 0, costUsd: null, model: null },
                  error: message.error,
                  failureKind: message.failureKind,
                  ...(message.error && message.errorKind ? { errorKind: message.errorKind } : {}),
                  ...(message.error && message.errorKind && message.errorDetail ? { errorDetail: message.errorDetail } : {}),
                  ...(message.stopped ? { stopped: true } : {}),
                },
              };
            },
            { requireRunning: false },
          );
          if (landed) {
            patchConversation(targetId, (c) => computeContextState(c.agentConversation));
            // Auto-save the conversation that finished — not "the current" one.
            setTimeout(() => persistConversation(targetId), 100);
            // Sprint 117 (audit F22): NO comment-task finalisation here. This
            // used to mark every running comment task of the conversation
            // terminal, finishing tasks that had nothing to do with this turn.
            // The host derives each task from its own (conversation, turn) id.
            // Sprint 104 R3: the turn ended — drain this conversation's queue
            // (readiness-gated: pending cards / failed turns block inside).
            get().maybeDrainQueue(targetId);
          }
          break;
        }

        case 'agent-setup:progress':
          if (message.progress.stage === 'login') {
            set({ setupInProgress: true, setupError: null, claudeLoginState: 'pending' });
          }
          break;

        case 'agent-setup:complete': {
          if (message.generation !== undefined && message.generation !== get().bootstrapGeneration) break;
          if (message.revision !== undefined && message.revision < get().sidebarStatusRevisions['claude-code']) break;
          const loginState = get().claudeLoginState;
          const loginSucceeded = (loginState === 'pending' || loginState === 'error')
            && message.status.state === 'ready';
          const inlineLoginSucceeded = loginSucceeded && get().claudeLoginTurnId !== null;
          const loginFailed = loginState === 'pending' && !loginSucceeded;
          set({
            setupStatus: message.status,
            environmentStatus: message.environmentStatus ?? get().environmentStatus,
            setupInProgress: false,
            setupError: loginSucceeded
              ? null
              : loginState === 'error'
                ? get().setupError
                : loginFailed
                  ? message.status.error ?? 'Claude sign-in did not finish. Please try again.'
                  : null,
            claudeLoginState: loginSucceeded
              ? inlineLoginSucceeded ? 'success' : 'idle'
              : loginFailed
                ? 'error'
                : loginState,
            ...(loginSucceeded && !inlineLoginSucceeded ? { claudeLoginTurnId: null } : {}),
            runtimeHydration: {
              ...get().runtimeHydration,
              'claude-code': { phase: 'ready', error: null, refreshing: false },
            },
            ...(message.revision !== undefined ? {
              sidebarStatusRevisions: { ...get().sidebarStatusRevisions, 'claude-code': message.revision },
            } : {}),
          });
          break;
        }

        case 'agent-setup:error':
          if (message.generation !== undefined && message.generation !== get().bootstrapGeneration) break;
          if (message.revision !== undefined && message.revision < get().sidebarStatusRevisions['claude-code']) break;
          set({
            setupInProgress: false,
            setupError: message.error,
            claudeLoginState: get().claudeLoginState === 'pending' ? 'error' : get().claudeLoginState,
            ...(message.generation !== undefined ? {
              runtimeHydration: {
                ...get().runtimeHydration,
                'claude-code': { phase: 'error', error: message.error, refreshing: false },
              },
            } : {}),
            ...(message.revision !== undefined ? {
              sidebarStatusRevisions: { ...get().sidebarStatusRevisions, 'claude-code': message.revision },
            } : {}),
          });
          break;

        // ── Codex messages ──

        case 'codex-progress': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          patchCodexTurn(targetId, (lastTurn) => ({
            ...lastTurn,
            activities: updateStep(lastTurn.activities, message.progress as AgentProgress),
            // Sprint 143 (#544): the AI went on; its wait is over.
            retry: undefined,
          }));
          break;
        }

        case 'codex-streaming': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          // Sprint 139 (#552): another message (a working note, then the answer) starts a new paragraph.
          patchCodexTurn(targetId, (lastTurn) => ({
            ...lastTurn,
            retry: undefined,
            streamingText: appendStreamedText(lastTurn.streamingText, message.delta, lastTurn.streamingMessageId, message.messageId),
            ...(message.messageId ? { streamingMessageId: message.messageId } : {}),
          }));
          break;
        }

        case 'codex-question': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          patchCodexTurn(targetId, (lastTurn) => ({
            ...lastTurn,
            retry: undefined,
            pendingQuestion: {
              requestId: message.requestId,
              questions: message.questions,
            },
            requiresPlanReview: false,
            planHandled: false,
            planDecision: undefined,
          }));
          break;
        }

        case 'codex-plan-text-delta': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          patchCodexTurn(targetId, (lastTurn) => ({
            ...lastTurn,
            planText: `${lastTurn.planText || ''}${message.delta}`,
            planHandled: false,
            planDecision: undefined,
          }));
          break;
        }

        case 'codex-plan-update': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          patchCodexTurn(targetId, (lastTurn) => applyCodexPlanUpdate(lastTurn, {
            explanation: message.explanation,
            plan: message.plan,
          }));
          break;
        }

        // Sprint 180 PR 6: the Gemini models agy offers, by its names (the model menu's Gemini group)
        // Sprint 180 PR 6: Gemini's readiness (the window's one sign-in state)
        case 'gemini:availability':
          if (message.availability && typeof message.availability.state === 'string') set({ geminiAvailability: message.availability });
          break;

        // ── Sprint 186 (R6): the team ──
        case 'roles/list':
          set({
            teamRoles: Array.isArray(message.roles) ? message.roles : [],
            teamUnreadable: Array.isArray(message.unreadable) ? message.unreadable : [],
            roleSkills: Array.isArray(message.skills) ? message.skills : [],
          });
          break;

        case 'roles/messages':
          if (typeof message.roleId === 'string' && Array.isArray(message.messages)) {
            set({ roleMessages: { type: 'roles/messages', roleId: message.roleId, messages: message.messages } });
          }
          break;

        case 'roles/loaded': {
          const pending = pendingRoleLoad;
          if (!pending || pending.requestId !== message.requestId) break;
          pendingRoleLoad = undefined;
          const role = message.role;
          if (role?.id !== pending.roleId || role.cloudOnly) {
            set({ teamNotice: "Couldn't open the role." });
            break;
          }
          set({ teamRoles: get().teamRoles.map(entry => entry.id === role.id ? role : entry) });
          pending.onLoaded();
          break;
        }

        case 'roles/saved': {
          const pending = get().roleSave;
          if (!pending || pending.requestId !== message.requestId) break;
          set({ roleSave: null, roleSheet: null });
          if (pending.applyRunsOn && pending.applyRunsOn.conversationId === get().activeConversationId) {
            applyRoleRunsOn(pending.applyRunsOn.value);
          }
          if (pending.then?.open) {
            const roleId = message.roleId;
            // The list arrives with or just before this answer; open once the role is known.
            const open = () => get().openRoleChat(roleId, { fresh: true, ...(pending.then?.fill ? { fill: pending.then.fill } : {}) });
            if (get().teamRoles.some((r) => r.id === roleId)) open();
            else {
              const off = useAISidebarStore.subscribe((st) => {
                if (st.teamRoles.some((r) => r.id === roleId)) { off(); open(); }
              });
              setTimeout(off, 5000);
            }
          }
          break;
        }

        case 'roles/save-failed': {
          const pending = get().roleSave;
          if (!pending || pending.requestId !== message.requestId) break;
          set({ roleSave: { ...pending, error: message.message } });
          break;
        }

        case 'roles/remove-failed':
          set({ teamNotice: typeof message.message === 'string' ? message.message : "Couldn't move the role to the trash." });
          break;

        case 'agent:reach':
          // Sprint 186 R9: this chat's reach replaces its last list
          if (typeof message.conversationId === 'string' && isAgentId(message.runtimeId) && Array.isArray(message.items)) {
            const items = (message.items as unknown[]).flatMap((raw) => {
              const item = raw as { kind?: unknown; name?: unknown; description?: unknown; hint?: unknown; origin?: unknown };
              if (typeof item?.kind !== 'string' || typeof item.name !== 'string' || !item.name) return [];
              const origin: 'ritemark' | 'project' | 'ai-own' = item.origin === 'ritemark' || item.origin === 'project' ? item.origin : 'ai-own';
              return [{
                kind: item.kind as string, name: item.name as string, origin,
                ...(typeof item.description === 'string' ? { description: item.description } : {}),
                ...(typeof item.hint === 'string' ? { hint: item.hint } : {}),
              }];
            }).slice(0, 500);
            set((st) => ({
              reachByConversation: {
                ...st.reachByConversation,
                [message.conversationId]: { ...st.reachByConversation[message.conversationId], [message.runtimeId]: items },
              },
            }));
          }
          break;
        case 'role/turn-context':
          if (typeof message.conversationId === 'string' && typeof message.roleId === 'string') {
            set((st) => ({
              roleTurnContexts: {
                ...st.roleTurnContexts,
                [message.conversationId]: {
                  roleId: message.roleId,
                  ...(typeof message.conversationTurnId === 'string' ? { turnId: message.conversationTurnId } : {}),
                  ...(Array.isArray(message.startsWithSkills)
                    ? { startsWithSkills: message.startsWithSkills.filter((x: unknown): x is string => typeof x === 'string').slice(0, 20) }
                    : {}),
                  ...(typeof message.notesCount === 'number' ? { notesCount: message.notesCount } : {}),
                  ...(message.notesTruncated ? { notesTruncated: true } : {}),
                  ...(typeof message.unreadable === 'string' ? { unreadable: message.unreadable } : {}),
                },
              },
            }));
          }
          break;

        case 'gemini:models':
          if (Array.isArray(message.models)) {
            set({ geminiModels: (message.models as Array<{ value?: unknown; name?: unknown }>)
              .filter((m): m is { value: string; name: string } => typeof m.value === 'string' && typeof m.name === 'string')
              .map((m) => ({ value: m.value, name: m.name })) });
          }
          break;

        case 'codex-result': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          let landed = false;
          patchCodexTurn(
            targetId,
            (lastTurn) => {
              landed = true;
              return finalizeCodexTurnResult(lastTurn, {
                status: message.status,
                error: message.error,
                errorKind: message.errorKind,
                errorDetail: message.errorDetail,
                rawError: message.rawError,
                liveDeckSteps: message.liveDeckSteps,
              });
            },
            { requireRunning: false, turnId: message.turnId },
          );
          if (landed) {
            setTimeout(() => persistConversation(targetId), 100);
            // Sprint 117 (audit F22): see the Claude handler — per-task terminal
            // state is the host's conclusion for this exact turn, not ours.
            // Sprint 104 R3: drain on turn completion (readiness-gated —
            // a requiresPlanReview turn keeps the queue waiting).
            get().maybeDrainQueue(targetId);
          }
          break;
        }

        case 'codex-rpc-progress': {
          // A slow RPC (typically thread/start at cold start) is still in
          // flight. Surface the message on the running turn so the user
          // sees progress instead of a frozen UI.
          const targetId = routeInbound(message);
          if (!targetId) break;
          patchCodexTurn(targetId, (lastTurn) => ({ ...lastTurn, rpcProgressMessage: message.message }));
          break;
        }

        case 'codex-retry': {
          // Sprint 143 (#544, R3a): the AI waits to try again; the status line counts it down.
          const targetId = routeInbound(message);
          if (!targetId) break;
          const retry = decodeRuntimeRetry(message as unknown as Record<string, unknown>);
          if (!retry) break;
          patchCodexTurn(targetId, (lastTurn) => ({ ...lastTurn, retry }));
          break;
        }

        case 'agent-approval-request': {
          const targetId = routeInbound(message);
          if (!targetId) break;

          // Reconstruct a fileChanges map so the card shows what's being changed.
          // ACP/Claude send a single `filePath`; Codex sends a JSON `diff` map.
          const buildFileChanges = (): Record<string, unknown> | undefined => {
            if (message.filePath) return { [message.filePath]: { type: 'edit' } };
            if (message.diff) { try { return JSON.parse(message.diff); } catch { return undefined; } }
            return undefined;
          };

          if (message.agentId === 'claude-code') {
            // Claude approvals render on the agent (Claude) conversation turn.
            patchLastAgentTurn(targetId, (lastTurn) => {
              if (message.kind === 'plan') {
                return {
                  ...lastTurn,
                  isPlan: true,
                  planHandled: false,
                  planDecision: undefined,
                  pendingPlanApproval: { toolUseId: message.requestId, plan: message.planText },
                  planText: message.planText?.trim() ? message.planText : lastTurn.planText,
                };
              }
              // Ask-mode file-write / shell-command approval.
              return {
                ...lastTurn,
                approval: {
                  approvalType: message.kind === 'file-write' ? 'fileChange' : 'command',
                  requestId: message.requestId,
                  command: message.command,
                  workingDir: message.workingDir,
                  fileChanges: buildFileChanges(),
                },
              };
            }, { requireRunning: false }); // Sprint 128: a background subagent may ask after its turn ended.
          } else {
            // File-write / shell-command / permission approval for Codex + ACP
            patchCodexTurn(targetId, (lastTurn) => ({
              ...lastTurn,
              retry: undefined,
              approval: {
                approvalType: message.kind === 'file-write' ? 'fileChange' : 'command',
                requestId: message.requestId,
                command: message.command,
                workingDir: message.workingDir,
                fileChanges: buildFileChanges(),
              },
            }));
          }
          break;
        }

        case 'codex-approval': {
          const targetId = routeInbound(message);
          if (!targetId) break;
          patchCodexTurn(targetId, (lastTurn) => ({
            ...lastTurn,
            retry: undefined,
            approval: {
              approvalType: message.approvalType,
              requestId: message.requestId,
              command: message.command,
              workingDir: message.workingDir,
              fileChanges: message.fileChanges,
            },
          }));
          break;
        }

        case 'settings:chatFontSize':
          set({ chatFontSize: message.fontSize });
          // Apply CSS variable to document root
          document.documentElement.style.setProperty('--chat-font-size', `${message.fontSize}px`);
          break;

        // ── Onboarding messages ──

        case 'onboarding:status': {
          // Reset stale "installing" states when a recheck shows the dep is still missing.
          // This prevents the UI from being stuck on "Installing..." after a terminal
          // cancel/failure (Git, Node, Codex installs don't have progress events).
          const prev = state.onboardingInstallStates;
          const s = message.status;
          const installStates = { ...prev };
          if (!s.gitInstalled && prev.git === 'installing') installStates.git = 'missing';
          if (!s.nodeInstalled && prev.node === 'installing') installStates.node = 'missing';
          if (!s.claudeCliInstalled && prev['claude-cli'] === 'installing') installStates['claude-cli'] = 'missing';
          if (!s.codexCliInstalled && prev['codex-cli'] === 'installing') installStates['codex-cli'] = 'missing';
          // Also mark installed deps as such
          if (s.gitInstalled) installStates.git = 'installed';
          if (s.nodeInstalled) installStates.node = 'installed';
          if (s.claudeCliInstalled) installStates['claude-cli'] = 'installed';
          if (s.codexCliInstalled) installStates['codex-cli'] = 'installed';
          set({ onboardingStatus: s, onboardingInstallStates: installStates });
          break;
        }

        case 'onboarding:sign-in-attention': {
          // Pictures with ChatGPT (#800): a ChatGPT item opened the sheet on this card; it takes one soft ring
          const ai = signInAttentionOf(message);
          if (ai) set({ signInAttention: { ai, since: Date.now() } });
          break;
        }

        case 'onboarding:sign-in': {
          // Sprint 160 (#696): a sign-in card's page and line, wherever its sign-in started
          if (message.ai !== 'claude' && message.ai !== 'chatgpt') break;
          set({ sheetSignIns: { ...get().sheetSignIns, [message.ai]: { page: message.page === true, line: message.line ?? null } } });
          break;
        }

        case 'onboarding:install-progress':
          set({
            onboardingInstallStates: {
              ...state.onboardingInstallStates,
              [message.dependency]: message.state,
            },
          });
          break;
      }

      // Onboarding can arrive before Gemini or OpenCode answers. Decide the first chat's default once.
      const current = get();
      if (current !== state && current.onboardingStatus && !current.firstSignInRuntimeDecided) {
        const availabilities = composerAvailabilities(current);
        if (!hasUnknownReadiness(availabilities)) {
          set({ firstSignInRuntimeDecided: true });
          const chat = activeConversation();
          if (chat?.id === initialConversation.id && chat.usesNoAiDefault === undefined && isConversationEmpty(chat)
            && !current.composerSignIn && !chat.roleId && !current.pendingLanding && !current.landingPlaceholder) {
            const runtime = firstSignInRuntime(availabilities);
            if (runtime) patchConversation(chat.id, () => ({ ...plainChatSelection(current, runtime), usesNoAiDefault: true }));
          }
        }
      }
      if (current !== state) followReadyChatDefault();
      // Sprint 133 (R6): a landing that waits for its runtime's model tries again after each message.
      if (get().pendingLanding) get().applyPendingLanding();
    },
  };
});

useAISidebarStore.subscribe((state, previous) => {
  if (!state.composerSignIn && !state.composerSignInFailure) return;
  const runtime = state.activeConversationId ? state.conversations[state.activeConversationId]?.pendingRuntime.runtimeId : undefined;
  const previousRuntime = previous.activeConversationId
    ? previous.conversations[previous.activeConversationId]?.pendingRuntime.runtimeId
    : undefined;
  if (state.activeConversationId === previous.activeConversationId && runtime === previousRuntime) return;
  state.cancelComposerSignIn();
  if (state.composerSignInFailure) useAISidebarStore.setState({ composerSignInFailure: null });
});

// ── Reading the active thread ────────────────────────────────────────────────

/**
 * Placeholder returned when there is no active thread.
 *
 * A module-level constant, not a fresh object: `selectActiveConversation` runs
 * inside `useSyncExternalStore`, which compares the snapshot it gets back by
 * identity and loops forever ("The result of getSnapshot should be cached") if
 * the selector mints a new object each call. Everything else the selector can
 * return is an object the store already owns, so it is stable by construction.
 *
 * In practice this is unreachable — New and `/clear` always leave an active
 * conversation —
 * it exists so callers get a `ConversationState` rather than a nullable.
 */
const NO_ACTIVE_CONVERSATION: ConversationState = createConversationState('__no-active-conversation__');

type ActiveConversationSlice = Pick<AISidebarState, 'conversations' | 'activeConversationId'>;

/** The conversation the sidebar is currently showing. Stable reference. */
export function selectActiveConversation(state: ActiveConversationSlice): ConversationState {
  const id = state.activeConversationId;
  return (id ? state.conversations[id] : undefined) ?? NO_ACTIVE_CONVERSATION;
}

/** The current AI's starting place for the document in front. */
export function selectStartingPlace(state: AISidebarState): StartingPlace | undefined {
  return state.startingPlace?.places[selectActiveConversation(state).selectedAgent];
}

/**
 * Subscribe to the active thread's state.
 *
 * This is THE way a view reads conversation-scoped state — transcripts, runtime
 * and model selection, per-thread UI flags. Anything genuinely app-global
 * (connectivity, catalogs, setup status, appearance) stays on the store itself
 * and is read with `useAISidebarStore` as before.
 */
export function useActiveConversation(): ConversationState {
  return useAISidebarStore(selectActiveConversation);
}

/**
 * Replace the whole open-thread set. Used by tests and (from Phase 5) by the
 * per-workspace open-thread restore (R13).
 */
export function hydrateConversations(conversations: ConversationState[], activeId: string): void {
  const map: Record<string, ConversationState> = {};
  for (const conversation of conversations) map[conversation.id] = conversation;
  const active = map[activeId];
  if (!active) throw new Error(`hydrateConversations: active id "${activeId}" is not in the provided set`);
  useAISidebarStore.setState({ conversations: map, activeConversationId: activeId });
}

/* ──────────────────────────────────────────────────────────────────────────
 * Sprint 117 (R4/R5 — D5, D6): the sidebar reports what it is showing.
 *
 * The host needs exactly two facts to accept a comment task without asking the
 * user anything: that this store is hydrated, and which conversation is open
 * right now. Reporting them from one subscription means every path that
 * changes the active thread — switch, New, History, restore, the delete
 * fallback — is covered without a call site of its own, and none of them can
 * quietly forget. The host binds the id it was last told at acceptance time;
 * a later switch never retargets an accepted task.
 * ────────────────────────────────────────────────────────────────────────── */

let sidebarReadyPosted = false;
let lastReportedConversationId: string | null = null;
let lastReportedAiKey: string | null = null;

/**
 * Sprint 144 (P3): the report also carries the open chat's AI and whether its last turn on that AI failed on sign-in,
 * for the status bar's AI item, and is sent again when either changes (switching between chats on different AIs,
 * changing a chat's AI, a turn that ends).
 */
function reportActiveConversation(state: Pick<AISidebarState, 'activeConversationId' | 'conversations'>, force = false): void {
  const conversationId = state.activeConversationId;
  if (!conversationId) return;
  const conversation = state.conversations[conversationId];
  const ai = conversation ? openChatAiReport(conversation) : null;
  const aiKey = ai ? `${ai.agentId}:${ai.signInEnded}:${ai.keyRefused}` : null;
  if (!force && conversationId === lastReportedConversationId && aiKey === lastReportedAiKey) return;
  lastReportedConversationId = conversationId;
  lastReportedAiKey = aiKey;
  vscode.postMessage({ type: 'conversation/active', conversationId, ...(ai ? { agentId: ai.agentId, signInEnded: ai.signInEnded, keyRefused: ai.keyRefused } : {}) });
}

useAISidebarStore.subscribe((state, previous) => {
  if (state.ready && !previous.ready && !sidebarReadyPosted) {
    sidebarReadyPosted = true;
    vscode.postMessage({ type: 'sidebar/ready' });
    // The host holds comment-task enqueues behind this handshake (D6), so the
    // destination has to be known in the same breath as readiness — restated
    // even if this store already reported it while the host was still loading.
    reportActiveConversation(state, true);
    return;
  }
  // Before hydration there is nothing worth binding: the host holds comment-task
  // enqueues until the handshake, and the handshake reports the open
  // conversation itself. Reporting earlier would only be noise.
  if (!state.ready) return;
  if (state.activeConversationId !== previous.activeConversationId || state.conversations !== previous.conversations) {
    reportActiveConversation(state);
  }
});

/** Test-only: replay the ready handshake inside one process. */
export function resetSidebarHandshakeForTest(): void {
  sidebarReadyPosted = false;
  lastReportedConversationId = null;
  lastReportedAiKey = null;
}
