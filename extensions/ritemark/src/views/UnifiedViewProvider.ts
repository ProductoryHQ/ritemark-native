import { DictationRouting } from '../voiceDictation/dictationRouting';
import { recordReach, type ReachSnapshotV1 } from '../runtime/reach';
import { openMicrophoneSettings } from '../utils/openExternal';
import type { DeckPublisher } from '../decks/deckPublish';
import { trackLiveDeckTurn } from './liveDeckTurn';
import type { LiveDeckStep } from '../conversations/types';
import { decodeSourcePassage } from '../../webview/src/utils/sourcePassage';
import { openSourcePassage, previewSourcePassage, type ReadSource } from './openSourcePassage';
/**
 * Unified AI View Provider
 * Hosts the AI chat sidebar (Primary Sidebar) for the Claude Code and Codex runtimes.
 */

import * as vscode from 'vscode';
import { startingPlaceFrom, type StartingPlace, type StartingPlacesByAgent, type StartingReadyRequest } from '../guidance/startingPlace';
import * as fs from 'fs';
import { basename } from 'node:path';
import { pickerFolder } from '../utils/dialogDefaults';
import { openWebUrlInBrowser } from '../utils/openExternal';
import { CHAT_ATTACHMENT_EXTENSIONS, splitPickedFiles, type ChatFilesPickedMessage, type PickedChatFile } from './chatAttachmentProtocol';
import * as os from 'os';
import { randomBytes, randomUUID } from 'crypto';
import { decodeReportMailMessage, reportResult } from '../reporting/protocol';
import { openReportMail } from '../reporting/reportTransport';
import { getCurrentAppVersion } from '../update/versionService';
import {
  getAPIKeyManager,
  apiKeyChanged,
  isOnline,
  connectivityChanged,
  forceConnectivityCheck,
  type EditorSelection
} from '../ai/index';

// Read once at module load — Node's require cache makes this effectively a
// one-time read. Mirrors the pattern in RitemarkSettingsProvider so the AI
// sidebar's model picker can surface the SDK version without an extra IPC.
const CLAUDE_AGENT_SDK_VERSION: string | null = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const pkg = require('@anthropic-ai/claude-agent-sdk/package.json') as { version?: string };
    return pkg.version ?? null;
  } catch {
    return null;
  }
})();

import {
  AGENTS,
  DEFAULT_TOOLS,
  getSetupStatus,
  getAgentEnvironmentStatus,
  clearSetupCache,
  installClaude,
  openAnthropicKeySettings,
  beginClaudeLogin,
  installGit,
  installNode,
  installCodexCli,
  getOnboardingStatus,
  checkWingetAvailable,
  clearClaudePendingReload,
  emitClaudeStatusInvalidated,
  onClaudeStatusInvalidated,
  type AgentId,
  type SetupStatus,
  type OnboardingStatus,
  traceClaude,
} from '../agent';
import { BrowserContextStore, type ShareWaitResult } from '../browser/BrowserContextStore';
import type { ThemeAi } from '../decks/themeAi';
import { browserTurnPageFor, chooseTurnPage, contextAfterShareWait } from '../browser/BrowserActionTools';
import {
  decodeBrowserShareAnswer,
  decodeComposerSignInRequest,
  decodeSheetSignInRequest,
  sheetLineForCodexPollEnd,
  type BrowserShareQuestionClearMessage,
  type BrowserShareQuestionMessage,
  type ComposerSignInBrowserState,
  type ComposerSignInResult,
  type SheetSignInAi,
  type SheetSignInAttentionMessage,
  type SheetSignInLine,
  type SheetSignInMessage,
} from './agentSidebarProtocol';
// Sprint 160 (#696): the shared Claude login, which the sheet's sign-in card follows, cancels and opens again
import { cancelClaudeLogin, claudeLoginPage, followClaudeLogin } from '../agent/claudeLogin';
import { isEnabled } from '../features';
import { discoverAgents, discoverCommands } from '../agent/discovery';
import { BUNDLED_CODEX_REPAIR_MESSAGE, CodexManager, onCodexStatusInvalidated, emitCodexStatusInvalidated, traceCodex } from '../codex';
import type { LoginPollEnd } from '../codex/codexStatusEvents';
// Sprint 76 R3a/R4/R5/R6: ACP + OpenCode BYOK runtime
import { byokProviderFlags, buildByokEnv, BYOK_SECRET_KEYS, type ByokKeys, type ByokProviderFlags } from '../acp';
import { claudeApiKey, readByokKeys } from '../ai/providerKeys';
import { TRANSCRIPT_WORKBENCH_VIEW_TYPE, transcriptDocumentFor } from '../speech/activeTranscript';
// Sprint 79: runtime adapter wrappers + registry (registry created here; dispatch wired in W2)
import { RuntimeSignIn } from '../runtime/RuntimeSignIn';
import { startComposerSignIn, type ComposerSignInSession } from './composerSignInSession';
import { RuntimeRegistry } from '../runtime/RuntimeRegistry';
import { createRuntime } from '../runtime/runtimeFactory';
import { RitemarkToolsInjector } from '../runtime/RitemarkToolsInjector';
import { BOARD_TOOL_GROUP, DECK_TOOL_GROUP, toolGroupsFor, toolSetKey } from '../runtime/ritemarkTools';
import { CodexRuntime, type CodexSidebarStatus } from '../codex/CodexRuntime';
import { countTurnAccepted, countTurnEnded, sendFeedback, trackAnswerReaction } from '../analytics/posthog';
import * as modelCatalog from '../ai/modelCatalog';
import { CAPABILITY_CONTEXT_VERSION, renderCapabilityContext, capabilityDescriptorFor } from '../ai/capabilityContext';
import { UnifiedApprovalGate } from '../runtime/UnifiedApprovalGate';
import { RUNTIME_CAPABILITIES, capabilitiesFor } from '../runtime/capabilities';
import {
  messageForRuntimeAvailability,
  recoveryForRuntimeAvailability,
  RUNTIME_LABELS,
  type RuntimeAvailability,
} from '../runtime/availability';
import { availabilityOf, type Readiness } from '../runtime/readiness';
import { ReadinessHub, type ReadinessChange } from '../runtime/readinessHub';
import { SignInHistory } from '../runtime/signInHistory';
import type {
  CommentTaskAvailability,
  CommentTaskController,
  CommentTaskControllerDependencies,
  CommentTaskDestination,
  CommentTaskRoutingFacts,
  CommentTaskRuntimeSettings,
} from '../commentTasks/CommentTaskController';
import { FEEDBACK_OPEN_COMMAND, showBriefToast, type FeedbackTurnRef } from '../feedback/feedbackSheet';
import { AnswerFeedbackHost, decodeSidebarFeedbackOpen, findCompletedAnswer } from '../feedback/answerFeedback';
import type { OpenAnswerFeedbackResult } from '../feedback/answerFeedbackProtocol';
import {
  bringDocumentForward,
  chatDocumentsFor,
  ChatDocumentsPublisher,
  LanguageLookup,
  RealPathCache,
  resolveFileIcon,
  type ChatDocumentView,
  type FileIconTheme,
  type LanguageContribution,
  type TabGroupFact,
} from './chatDocuments';
import type { CommentTaskEnqueueMessage, CommentTaskEnqueueOutcome } from '../commentTasks/protocol';
import type { CardTaskSidebar } from '../taskBoard/CardHandoffLedger';
import { decodeCommentTaskSidebarMessage } from '../commentTasks/protocol';
import type { AgentRuntime, RuntimeSession, RuntimeSessionConfig } from '../runtime/AgentRuntime';
import type { OneShotSettings } from '../runtime/oneShotTurn';
import { presentRuntimeError, type RuntimeErrorHints } from '../runtime/runtimeErrorPresentation';
import { failureSentence, isGoogleLink, trustedBillingUrl, turnOutcome } from '../runtime/turnFailureCopy';
import { askGeminiAgain, geminiAuth, geminiPathChanged, readinessOfGemini } from '../gemini/GeminiRuntime';
import { geminiMenuModels, onGeminiModels } from '../gemini/geminiModels';
import { appendStreamedText, type ActiveFileContext } from '../agent/types';
import { RUNTIME_ORDER, isAgentId } from '../runtime/registry';
import { slideAtSendOf, withSlideAtSend, type CurrentSlide } from '../decks/currentSlide';
import { modelSubstitutionForTurn } from '../runtime/modelSubstitution';
import {
  isThinkingEffort,
  thinkingEffortLabel,
  validateThinkingEffort,
  type ExplicitThinkingEffort,
  type ThinkingEffort,
  type ThinkingEffortCapability,
} from '../runtime/thinkingEffort';
import {
  RUNTIME_CONTINUATION_ADAPTER_CONTRACT_VERSION,
  createRuntimeCompatibilityFingerprint,
  type RuntimeContinuationRequest,
} from '../runtime/continuation';
import { ConversationController } from '../conversations/ConversationController';
import { ConversationStore, ConversationStoreError, conversationStoreDir } from '../conversations/ConversationStore';
import { TurnOwners, turnOwnersDir } from '../conversations/turnOwners';
import { ConversationCutoverState } from '../conversations/ConversationCutoverState';
import { LegacyConversationMigrator } from '../conversations/LegacyConversationMigrator';
import { isConversationRequestMessage } from '../conversations/protocol';
import { turnActiveDurationMs, type ConversationRecordV1 } from '../conversations/types';
import { cardTitleOf } from '../taskBoard/cardFile';
import { RITEMARK_EDITOR_VIEW_TYPE } from '../taskBoard/cardPages';
import { resolveProjectScope } from '../conversations/projectScope';
import { ConversationTitleGenerator } from '../conversations/ConversationTitleGenerator';
import { showConversationDeleteNotification } from '../conversations/conversationDeleteNotification';
import {
  decideRuntimeAttachmentCapacity,
  PARALLEL_RUNTIME_ATTACHMENT_LIMIT,
  SINGLE_RUNTIME_ATTACHMENT_LIMIT,
} from '../conversations/runtimeAttachmentPolicy';
import { buildNormalizedContextPack } from '../conversations/contextPack';
import { roleSignedDrafts } from '../phone/signDraft';
import { roleSessionIsStale, roleTurnFor, withRoleContext } from '../roles/roleTurn';
import { takeRoleMessages } from '../roles/roleThreads';
import { takeWaitingSteps } from '../roles/roleSteps';
import { clearQuietForFront, onQuietDraftsChanged, setRoleMessagePoster } from '../roles/writesFirst';
import { decideStepConsent, setStepConsentAsker, stepConsentWords } from '../roles/stepConsent';
import { PhoneSetupHost } from '../phone/phoneSetupHost';
import { PhoneBots } from '../phone/phoneBots';
import { RoleNameError, readRole, roleDir, saveRole } from '../roles/roleFiles';
import { isRoleId } from '../roles/roleId';
import { roleTaskSelection } from '../roles/roleTaskSelection';
import type { RoleMessagesMessageV1, RoleRunsOn } from '../roles/teamTypes';
import { cardIdsOf, roleChatMessages, withCardTitles } from '../roles/roleChatMessages';
import { ROLES_LIST_WATCH_GLOBS, commentRoles, invalidateCommentRoles, roleChoice, roleFieldsFrom, rolesListMessage } from '../roles/rolesProtocol';
import { RitemarkEditorProvider, chosenAI } from '../ritemarkEditor';
import { STARTERS, type StarterId } from '../roles/starters';
import {
  buildAgentSidebarBootstrap,
  buildLegacyAgentSidebarConfig,
  AgentSidebarBootstrapError,
} from './agentSidebarBootstrap';
import { versionedWebviewAssetUri } from './webviewAssetUri';
import { sameFile, samePath } from '../utils/pathIdentity';
import {
  chatLinkMessage,
  clickActionFor,
  isChatLinkActionAllowed,
  resolveChatLocalTarget,
  unsupportedSchemeMessage,
  type ChatLinkAction,
  type ChatLocalTarget,
} from './chatLinkTargets';
import { aiColumnShownSince, aiStartingMarkBody, aiStartingMarkHead, shellLookSince } from './aiStartingMark';
import { clearLastReadyAi, type GuidanceStore, type MementoLike } from '../guidance/guidanceStore';

const _toolsInjector = new RitemarkToolsInjector();

/**
 * Sprint 152 (R5): the longest VS Code waits for the AI view's resolve, so the shell's mark never outlives a page that
 * did not ask for its bootstrap (an old bundle, a failed load). The page asks 0.3–0.4 s after it loads (A4).
 */
const AI_VIEW_RESOLVE_LIMIT_MS = 3000;

/**
 * Conversation id used when a webview message predates the Sprint 99 protocol.
 * // Sprint 99 Phase 1: remove once every webview path sends conversationId.
 */
const DEFAULT_CONVERSATION_ID = 'default';

/** Sprint 128: the header line of a turn Claude opened itself (Design G). */
const RUNTIME_TURN_HEADER = 'A background task finished — Claude is continuing';

/** How a turn ended, as every task listener hears it. */
export interface AgentTaskTerminalOutcome {
  status: 'completed' | 'failed' | 'cancelled' | 'interrupted';
  text?: string;
  error?: string;
  interruptReason?: 'restart' | 'sidebar-unreachable' | 'conversation-deleted' | 'runtime-exited';
  /** Files the turn changed, when the runtime reports them (Claude does). */
  filesModified?: string[];
}

/**
 * Sprint 130 (G1): a kind of task that runs turns in the AI sidebar. Comment
 * tasks (`CommentTaskController`) and task-board cards each implement it and
 * ignore turns they do not own.
 */
export interface AgentTaskListener {
  applyEnqueueOutcome?(taskId: string, outcome: CommentTaskEnqueueOutcome): Promise<void> | void;
  applyDequeued?(taskId: string): Promise<void> | void;
  applyDispatchFailed?(taskId: string, message: string): Promise<void> | void;
  applyTurnStarted(conversationId: string, conversationTurnId: string): Promise<void> | void;
  /** Sprint 155: a new chat's client id became its permanent id (`conversation/canonical-id`). */
  applyConversationCanonicalId?(clientConversationId: string, conversationId: string): Promise<void> | void;
  applyTurnAttention(
    conversationId: string,
    conversationTurnId: string,
    attentionKind: 'approval' | 'question' | 'plan-review',
  ): Promise<void> | void;
  applyTurnTerminal(conversationId: string, conversationTurnId: string, outcome: AgentTaskTerminalOutcome): Promise<void> | void;
}

/**
 * Sprint 140 (R5): "open a visible chat with this request in this AI", the host's one path for it (Sprint 139's
 * refusal card reuses it). `send` sends the text at once as the person's own first message; otherwise it waits in
 * the message box with the cursor at its end. A blank chat is reused, as the + does.
 */
export interface ChatStartRequest {
  runtimeId: AgentId;
  text: string;
  send: boolean;
  /** For a fill (`send: false`): where the cursor waits; the end of `text` when absent. */
  cursor?: number;
  /** Which ready request from Home it is, so its chat is known and counted (R6, R15). */
  origin?: 'what_is_here' | 'what_for';
  /**
   * Sprint 142 (R5b): the sheet's own id of a chat this request opened before. The sheet opens that chat and focuses
   * its box, and with `fill: 'if-empty'` puts the text back only if the box is empty; a chat that is gone gets a new one.
   */
  conversationId?: string;
  fill?: 'if-empty';
}

/** Sprint 140: what the sheet said about a chat it filled or started: the ready request's, or a starting point's. */
export interface ChatOrigin {
  conversationId: string;
  readyRequest?: 'what_is_here' | 'what_for';
  fromHome?: true;
  startingPoint?: { place: StartingPlace; text: string };
}

/** Sprint 140 (R6, R15): a turn the host accepted from the sheet, with the conversation's canonical id. */
export interface AcceptedTurn {
  clientConversationId: string;
  conversationId: string;
  runtimeId: AgentId;
  text: string;
  /** A task's or a comment's turn, not a chat the person started. */
  fromTask: boolean;
}

export class UnifiedViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'ritemark.unifiedView';

  private _view?: vscode.WebviewView;
  /**
   * Monotonic identity for the concrete webview instance. Async work may finish
   * after a view was disposed and replaced; generation + exact-webview checks
   * prevent those results from hydrating the replacement view.
   */
  private _viewGeneration = 0;

  /** When Ritemark activated: this provider is made in `activate()` (Sprint 152, R5: the column's first frame). */
  private readonly _activatedAt = Date.now();

  /**
   * Sprint 152 (R5, #624): ends the view's resolve once its page has drawn its own turning mark, so patch 018 keeps
   * its mark until then (it takes it away when the resolve ends) and no bare ground shows between the two.
   */
  private _endViewResolve: { generation: number; end: () => void } | undefined;

  /**
   * Set when the report window is requested before the webview can hear it —
   * the status bar item works from launch, while the sidebar may not exist
   * yet. Sprint 117 lost a message to exactly this race (audit F25), so the
   * request waits for `sidebar/ready` instead of being fired blindly.
   */
  private _pendingOpenReport = false;
  /**
   * The welcome's landing (Sprint 133, R6): a new chat with the AI the person
   * signed in with, held until the sidebar's page can hear it, as the report
   * window is.
   */
  private _pendingLandingChat: { runtimeId: AgentId } & ({ placeholder: string } | { fromStatus: true }) | null = null;
  /** Pictures with ChatGPT: a sign-in card to ring once the sidebar's page is ready. */
  private _pendingSignInAttention: SheetSignInAi | null = null;
  /** Sprint 140 (R5): a chat Home's ready request asked for before the sidebar's page was ready. */
  private _pendingChatStart: ChatStartRequest | null = null;
  /** Sprint 140 (R8): the empty sheet's starting place, sent again whenever the page (re)loads. */
  private _startingPlace: { places: StartingPlacesByAgent; hasAbout: boolean; readyRequest: StartingReadyRequest | null } | null = null;
  /** Sprint 140 (R6, R15): who hears about each accepted turn, and about the sheet's guidance origins. */
  private readonly _turnListeners: Array<(turn: AcceptedTurn) => void> = [];
  private readonly _originListeners: Array<(origin: ChatOrigin) => void> = [];
  /** Sprint 134 (R4): a chat Home asked to open before the sidebar's page was ready. */
  private _pendingSelectConversation: string | null = null;
  /** Sprint 148 (R8): the turn search asked to show in that chat, if any. */
  private _pendingSelectTurnId: string | null = null;
  /**
   * Set once the CURRENT webview instance has signalled `sidebar/ready`.
   * `_view` existing only means a view object was created — its page may
   * still be loading, so `openReportWindow` must not post to it directly
   * until this is true (#317), the same race `_pendingOpenReport` already
   * guards against when there is no view object at all.
   */
  private _sidebarReady = false;
  private _hydratedViewGeneration = 0;
  private _legacySidebarViewGeneration = 0;
  /** Sprint 180 PR 6: stops forwarding agy's model list to the sheet. */
  private _geminiModelsOff: (() => void) | undefined;
  /** Sprint 180 PR 6: stops sending Gemini's readiness to the sheet. */
  private _geminiAuthOff: (() => void) | undefined;
  private readonly _sidebarStatusRevisions: Record<AgentId | 'discovery', number> = {
    'claude-code': 0,
    codex: 0,
    opencode: 0,
    gemini: 0,
    discovery: 0,
  };
  /**
   * Live runtime sessions, keyed by conversation then runtime.
   *
   * A conversation talks to one runtime at a time, but switching runtime inside
   * one conversation must not disturb any other conversation's sessions — hence
   * the nesting rather than a flat map.
   */
  private readonly _runtimeSessions = new Map<string, Map<AgentId, RuntimeSession>>();
  /** Sprint 186 (R3): the role text each warm runtime session started with, by `conversationId::agentId` ('' = none). */
  private readonly _roleContextHashes = new Map<string, string>();
  /** Sprint 186 (R6): chats the rail opened for a role, by the webview's conversation id, until their first turn creates them. */
  private readonly _pendingRoleChats = new Map<string, string>();
  private _rolesTimer: ReturnType<typeof setTimeout> | undefined;
  /** Latest accepted execution per conversation; stale provider callbacks are ignored. */
  private _liveDeckPublisher?: DeckPublisher;
  private readonly _liveDeckTurns = new Map<string, ReturnType<typeof trackLiveDeckTurn>>();
  private readonly _activeRuntimeTurnTokens = new Map<string, symbol>();
  /** Sprint 127 R6: conversations whose transcript already names a model substitution. */
  private readonly _modelSubstitutionNamed = new Set<string>();
  private readonly _conversationCheckpointQueues = new Map<string, Promise<void>>();
  private readonly _runtimeSessionLastUsed = new Map<string, number>();
  /** ACP thought_level is discovered only after the existing lazy session opens. */
  private readonly _liveThinkingEffortCapabilities = new Map<string, Partial<Record<AgentId, ThinkingEffortCapability>>>();
  private _selectedConversationId: string | null = null;
  /**
   * The conversation the sidebar says is OPEN right now (D5). This, not the
   * sidebar's old silent "first ready, else newest, else new" guess (audit F20),
   * is where a comment task goes. Null until the sidebar reports one.
   */
  private _activeConversationId: string | null = null;
  /**
   * Sprint 144 (P3): the open chat's AI, and whether its last turn on that AI failed on sign-in, as the sheet reports
   * them with `conversation/active`. The status bar's AI item reads it; null when the sheet reported none.
   */
  private _openChatReport: { agentId: AgentId; signInEnded: boolean; keyRefused?: boolean } | null = null;
  private readonly _openChatListeners: Array<() => void> = [];
  /** Resolvers waiting for the sidebar's first `conversation/active` report. */
  private _activeConversationWaiters: Array<(conversationId: string | null) => void> = [];
  /** Pending `comment-task/enqueue` handshakes, keyed by taskId. */
  private readonly _commentTaskEnqueueWaiters = new Map<string, (outcome: CommentTaskEnqueueOutcome, conversationId?: string) => void>();
  /**
   * Sprint 130 (G1): every kind of task that runs turns in this sidebar —
   * comment tasks and task-board cards — hears every turn event. Each one
   * ignores turns it does not own (it finds its task by the host-minted turn
   * id), so there is still exactly one owner per turn.
   */
  private readonly _taskListeners: AgentTaskListener[] = [];
  /**
   * The destination record read during acceptance, kept only long enough for
   * the synchronous `runtimeSettings()` call that follows it.
   */
  private readonly _commentTaskDestinationCache = new Map<string, ConversationRecordV1>();
  /**
   * Turns the user asked to stop, as `${conversationId}::${turnId}`. A runtime
   * that answers a cancel with a clean result is still a cancellation, and
   * recording it as `completed` is how the conversation record used to lie
   * about it (audit F24).
   */
  private readonly _cancelIntents = new Set<string>();
  /** Turns waiting for the browser's share question, by conversation: calling one stops its wait (Sprint 136). */
  private readonly _shareWaits = new Map<string, () => void>();
  /** The turn currently running in each conversation, so a cancel that carries
   *  no turn id can still be attributed to the exact turn. */
  private readonly _activeConversationTurnIds = new Map<string, string>();
  /**
   * The last turn that ended in each conversation. Its record is written by a
   * queued checkpoint, so for a moment it can still say the turn is working;
   * the capacity check must not count it (a card waiting for room in the AI
   * sidebar would otherwise wait for the next, unrelated turn event).
   */
  private readonly _endedConversationTurnIds = new Map<string, string>();
  private _documentContent: string = '';
  private _currentSelection: EditorSelection = { text: '', isEmpty: true, from: 0, to: 0 };

  private _disposeCodexStatusListener: (() => void) | null = null;
  private _claudeLoginPoll: ReturnType<typeof setInterval> | null = null;
  private _disposeClaudeStatusListener: (() => void) | null = null;
  private _browserContextPoll: ReturnType<typeof setInterval> | null = null;
  /** Sprint 78 (#73): cached annotation-mode screenshot keyed by URL to avoid
   *  re-capturing every 1500ms poll when the page hasn't changed. The TTL keeps
   *  the thumbnail fresh when the user scrolls or interacts without navigating. */
  private static readonly ANNOTATION_SCREENSHOT_TTL_MS = 5000;
  private _annotationScreenshotCache: { url: string; dataUrl: string; capturedAt: number } | null = null;

  /** Sprint 78 (stretch): BYOK secret-change subscription (see constructor). */
  private _secretsChangeListener?: vscode.Disposable;
  /** Watches the project's and the user's .claude agents, commands and skills, so @ and / list new ones at once. */
  private readonly _agentFileWatchers: vscode.Disposable[] = [];
  private _agentDiscoveryTimer: ReturnType<typeof setTimeout> | undefined;

  private _runtimeRegistry: RuntimeRegistry;
  /** Sprint 181: the one readiness answer for every AI, over the interactive runtimes. */
  private readonly _readinessHub: ReadinessHub;
  private readonly _signInHistory: SignInHistory;
  readonly signIn: RuntimeSignIn;
  private _codexRestart: Promise<void> | undefined;
  private _approvalGate: UnifiedApprovalGate;
  private readonly _conversationController: ConversationController;
  private readonly _answerFeedback: AnswerFeedbackHost;
  private _answerReactionSnapshotGeneration = 0;
  /** Startup: turns a crash left running are recorded as interrupted (W13). */
  private readonly _turnsLeftByRestart: Promise<void>;
  /** The conversations this window runs turns in, for other windows' sweeps. */
  private readonly _turnOwners: TurnOwners;
  /** Sprint 194 R8.3: hears quiet drafts change, to send the roles again. */
  private _quietDraftsListener: { dispose(): void } | undefined;
  /** Sprint 194 R8.3: the role whose chat the rail has in front, if any. */
  private _frontRoleId: string | undefined;
  /** Sprint 193 (PR 2): the role whose chat asked for its messages with other roles; they are sent again when an inbox changes. */
  private _messagesRoleId: string | undefined;
  /** Sprint 193 (PR 2): the board's title for a card, for "Writer wrote about <card>"; null when it can't name it. */
  private _cardTitle: ((cardId: string) => Promise<string | null>) | undefined;
  private readonly _conversationTitleGenerator: ConversationTitleGenerator;
  private _continuationHostSecretPromise: Promise<string> | null = null;
  /** Sprint 160 (#696): each sign-in card's line on the sheet ("didn't finish", "didn't open"), until the next sign-in. */
  private readonly _sheetSignInLines: Record<SheetSignInAi, SheetSignInLine | null> = { claude: null, chatgpt: null };
  /** Sprint 160 (#696): the sheet follows each AI's running sign-in once, wherever it started, for its page and end. */
  private readonly _sheetSignInFollowed: Record<SheetSignInAi, boolean> = { claude: false, chatgpt: false };
  /** Sprint 160 (#696): the sheet's own Cancel is stopping Claude's login, so the sheet's sign-in settles quietly. */
  private _sheetCancelsClaudeLogin = false;

  constructor(
    private readonly _extensionUri: vscode.Uri,
    private readonly _workspacePath: string | undefined,
    private readonly _secrets: vscode.SecretStorage | undefined,
    globalStorageUri: vscode.Uri,
    private readonly guidanceStore: GuidanceStore,
    /** Sprint 156: the profile's global state, where a sign-out from the sheet forgets the AI last seen ready. */
    private readonly _globalState?: MementoLike,
    private readonly _dictationContext?: vscode.ExtensionContext,
    private readonly _waitForComposerSettings?: (ai: AgentId, signal: AbortSignal, isReady: () => boolean) => Promise<boolean>,
  ) {
    this._disposeCodexStatusListener = onCodexStatusInvalidated((event) => {
      if (event.reason === 'login-started') this._followSheetSignIn('chatgpt');
      void this._handleExternalCodexStatusInvalidation(event.reason);
    });
    this._disposeClaudeStatusListener = onClaudeStatusInvalidated((event) => {
      // The shared login says it started before it is set up: follow it once the start has run
      if (event.reason === 'login-started') queueMicrotask(() => this._followSheetSignIn('claude'));
      void this._handleExternalClaudeStatusInvalidation(event.reason);
    });
    this._secretsChangeListener = this._secrets?.onDidChange((e) => {
      if (BYOK_SECRET_KEYS.includes(e.key)) {
        void this._sendAcpProviders();
      }
    });
    this._watchAgentFiles();

    this._runtimeRegistry = new RuntimeRegistry(new Map<AgentId, AgentRuntime>(
      RUNTIME_ORDER.map((id): [AgentId, AgentRuntime] => [id, createRuntime(id)]),
    ));
    this._readinessHub = new ReadinessHub((id) => this._runtimeRegistry.get(id));
    this._signInHistory = new SignInHistory(this._globalState);
    this._readinessHub.onDidChange((change) => {
      if (this._signInHistory.note(change)
        || (change.readiness.state === 'needs-auth' && this._signInHistory.has(change.ai))) {
        void this._view?.webview.postMessage({ type: 'agent:sign-in-history', runtimeIds: [change.ai] });
      }
    });
    this.signIn = new RuntimeSignIn({
      onDidChangeReadiness: (listener) => this.onDidChangeReadiness(listener),
      claudeSetup: () => getSetupStatus({ refresh: true }),
      beginClaude: beginClaudeLogin,
      cancelClaude: cancelClaudeLogin,
      startCodex: (onStatus, onEnd) => this.startCodexSignIn(onStatus, onEnd),
      stopCodex: () => this.stopCodexSignIn(),
      readCodex: (afterLogin) => this._readCodexSignInReadiness(afterLogin),
      openPage: async (page) => vscode.env.openExternal(vscode.Uri.parse(page)),
      openSettings: async (ai) => {
        if (ai === 'gemini') await vscode.commands.executeCommand('ritemark.aiSettings', 'gemini-sign-in');
        else await vscode.commands.executeCommand('ritemark.aiSettings');
      },
    });
    this._approvalGate = new UnifiedApprovalGate((req) => {
      this._view?.webview.postMessage({ type: 'agent-approval-request', ...req });
    });
    this._conversationTitleGenerator = new ConversationTitleGenerator(
      (runtimeId) => createRuntime(runtimeId),
    );
    const conversationStore = new ConversationStore(conversationStoreDir(globalStorageUri.fsPath));
    const conversationCutover = new ConversationCutoverState(conversationStore);
    this._turnOwners = new TurnOwners(turnOwnersDir(globalStorageUri.fsPath));
    this._conversationController = new ConversationController({
      store: conversationStore,
      onTurnActive: (conversationId) => this._turnOwners.claim(conversationId),
      // Sprint 134 (R3): a reply that finishes in front on a shown sheet is read at once.
      isInFront: (conversationId) => this._isConversationInFront(conversationId),
      currentScope: () => resolveProjectScope({
        workspaceFileUri: vscode.workspace.workspaceFile?.toString() ?? null,
        folderUris: (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.toString()),
        platform: process.platform,
      }),
      stopConversation: (conversationId) => this._stopConversationSessions(conversationId),
      emit: (event) => {
        void this._view?.webview.postMessage(event);
        // Sprint 155 (PR 2): a chat's changed files may have moved on; its document icon follows. A turn may make a
        // gone file again without a workspace event, so the gone ones are asked again.
        this._chatRealPaths.forgetMissing();
        this._scheduleChatDocuments();
        const target = this._currentSidebarContext();
        if (target && event.type === 'conversation/changed' && this._activeConversationId === event.conversationId) {
          void this._sendAnswerReactions(event.conversationId, target);
        }
      },
      rolloutMode: () => conversationCutover.resolve(isEnabled('durableAgentConversations')),
      markHostAuthority: () => conversationCutover.establishHostAuthority(),
      migrator: new LegacyConversationMigrator(conversationStore),
    });
    // Sprint 194 R7: a role writes first into its own chat, through this controller.
    setRoleMessagePoster(async (input) => (await this._conversationController.postRoleMessage(input)) !== null);
    // Sprint 194 R2: a booking in a folder that hasn't answered asks in that chat.
    setStepConsentAsker((question) => {
      if (!this._view) return false;
      const words = stepConsentWords(question);
      void this._view.webview.postMessage({ type: 'role/consent-question', conversationId: question.conversationId, ...words });
      return true;
    });
    // Sprint 194 R8.3: a role whose switch is off shows its waiting drafts on its face; the rail hears each change.
    // Quiet drafts that arrive while that role's chat is in front keep their mark until the chat is next opened or
    // shown (review of #1342): the person was looking at the chat, not at what just landed on the card.
    this._quietDraftsListener = onQuietDraftsChanged(() => this._sendRoles());
    this._answerFeedback = new AnswerFeedbackHost({
      guidance: guidanceStore,
      activeConversation: () => this._activeConversationId,
      readConversation: (conversationId) => this._readConversationForFeedback(conversationId),
      sendFeedback,
      trackAnswerReaction,
    });
    // Sprint 130 (W13): turns a crash or forced quit left running. Conversation
    // requests and new turns wait for it, so none reads such a turn as live.
    // A turn another window still runs is live (windows without a folder share
    // one scope).
    this._turnsLeftByRestart = this._conversationController
      .interruptTurnsLeftByRestart((conversationId) => (
        this._runtimeSessions.has(conversationId) || this._turnOwners.isClaimedElsewhere(conversationId)
      ))
      .then(
        () => undefined,
        (error) => { console.error('[Agent Chat] Could not record turns left by a restart:', error); },
      );
  }

  public resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): Thenable<void> {
    const resolvedAt = Date.now();
    this._view = webviewView;
    this._sidebarReady = false;
    const viewGeneration = ++this._viewGeneration;
    this._legacySidebarViewGeneration = 0;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri]
    };

    // Sprint 152 (R5; W5): the view's own turning mark takes over the shell's, timed from when the shell's slot began to
    // wait, which the shell hands over; where it can't, from the host's estimate of the column's first frame
    const estimate = aiColumnShownSince({
      extensionHostStartedAt: performance.timeOrigin,
      activatedAt: this._activatedAt,
      resolvedAt,
    });
    const writePage = (since: number | undefined) => {
      if (viewGeneration !== this._viewGeneration) return; // a newer resolve of the view draws its own page
      try {
        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview, since ?? estimate);
      } catch {
        // the view went while the shell answered
      }
    };
    void shellLookSince((command, viewId) => vscode.commands.executeCommand(command, viewId), UnifiedViewProvider.viewType).then(writePage, () => writePage(undefined));

    // The resolve ends when the page asks for its bootstrap (its first frame, the mark, is drawn by then), or after
    // AI_VIEW_RESOLVE_LIMIT_MS, or when the view goes: VS Code awaits it before it takes the shell's mark away.
    this._endViewResolve?.end();
    const resolved = new Promise<void>((resolve) => {
      const timer = setTimeout(() => end(), AI_VIEW_RESOLVE_LIMIT_MS);
      const end = () => {
        clearTimeout(timer);
        if (this._endViewResolve?.generation === viewGeneration) this._endViewResolve = undefined;
        resolve();
      };
      this._endViewResolve = { generation: viewGeneration, end };
    });

    // Sprint 182: the prompt box's dictation, on the editor's engine; made on the first dictation message
    let dictationRouting: DictationRouting | undefined;
    let composerSignIn: ComposerSignInSession | undefined;
    const phoneRoot = this._roleProjectRoot();
    const phone = phoneRoot && this._secrets && this._dictationContext
      ? new PhoneSetupHost({
        workspaceId: phoneRoot,
        folderName: basename(phoneRoot),
        extensionPath: this._extensionUri.fsPath,
        bots: new PhoneBots(this._secrets),
        workspaceState: this._dictationContext.workspaceState,
        roleName: roleId => {
          if (!isRoleId(roleId)) return undefined;
          const entry = readRole(phoneRoot, roleId);
          return entry?.ok ? entry.role.name : undefined;
        },
        post: message => {
          if (this._isCurrentSidebarView(webviewView.webview, viewGeneration)) {
            void webviewView.webview.postMessage(message);
          }
        },
      }) : undefined;
    // Handle messages from the webview
    webviewView.webview.onDidReceiveMessage(async (message) => {
      if (typeof message.type === 'string' && message.type.startsWith('roles/phone-')) {
        if (phone && this._isCurrentSidebarView(webviewView.webview, viewGeneration)) await phone.handle(message);
        return;
      }
      if (message.type === 'composer:sign-in' || message.type === 'composer:cancel-sign-in'
        || message.type === 'composer:reopen-sign-in') {
        const request = decodeComposerSignInRequest(message);
        const isCurrent = () => this._isCurrentSidebarView(webviewView.webview, viewGeneration);
        if (!request || !isCurrent()) return;
        const { runtimeId, requestId, conversationId } = request;
        if (request.type !== 'composer:sign-in') {
          if (composerSignIn?.request.requestId === requestId
            && composerSignIn.request.conversationId === conversationId
            && composerSignIn.request.runtimeId === runtimeId) {
            if (request.type === 'composer:cancel-sign-in') await composerSignIn.attempt.cancel();
            else if (runtimeId === 'codex' && composerSignIn.attempt.phase === 'waiting') {
              await composerSignIn.attempt.reopenPage();
            }
          }
          return;
        }
        const usesSettings = runtimeId === 'gemini' || runtimeId === 'opencode';
        const pending = startComposerSignIn(this.signIn, request, usesSettings
          ? async (signal) => {
            await this.readiness(runtimeId);
            return this._waitForComposerSettings?.(runtimeId, signal, () =>
              this._readinessHub.last(runtimeId)?.usable === true) ?? false;
          }
          : undefined, composerSignIn);
        if (pending) composerSignIn = pending;
        const postBrowserState = (opened: boolean) => {
          void webviewView.webview.postMessage({
            type: 'composer:sign-in-browser-state', requestId, conversationId, runtimeId, opened,
          } satisfies ComposerSignInBrowserState);
        };
        if (pending && runtimeId === 'codex') {
          void pending.attempt.launched.then(() => {
            if (isCurrent() && composerSignIn === pending && pending.attempt.phase === 'waiting'
              && this.signIn.getAttempt(runtimeId) === pending.attempt) {
              postBrowserState(true);
            }
          });
        }
        const outcome = pending ? await pending.attempt.outcome : 'could-not-start';
        if (pending && composerSignIn === pending) composerSignIn = undefined;
        if (outcome === 'ready' && isCurrent() && runtimeId !== 'gemini') {
          if (runtimeId === 'codex') postBrowserState(false);
          await this._sendRuntimeStatus(runtimeId);
        }
        if (isCurrent()) {
          void webviewView.webview.postMessage({
            type: 'composer:sign-in-result', requestId, conversationId, runtimeId, outcome,
          } satisfies ComposerSignInResult);
        }
        return;
      }
      if (message.type === 'voice:availability') {
        void webviewView.webview.postMessage({ type: 'voice:availability', available: isEnabled('voice-dictation') });
        return;
      }
      if (message.type === 'system:openMicSettings') { openMicrophoneSettings(); return; }
      if (typeof message?.type === 'string' && message.type.startsWith('dictation:')) {
        dictationRouting ??= new DictationRouting(this._dictationContext ?? { extensionPath: this._extensionUri.fsPath });
        if (dictationRouting.route(webviewView.webview, message)) return;
      }
      if (isConversationRequestMessage(message)) {
        await this._turnsLeftByRestart;
        const response = await this._conversationController.handle(message);
        try {
          await webviewView.webview.postMessage(response);
        } finally {
          if (message.type === 'conversation/delete'
            && response.ok
            && 'undoToken' in response.data
            && 'title' in response.data) {
            const deletion = response.data;
            if (this._activeConversationId === deletion.conversationId) this._noteActiveConversation(null);
            void showConversationDeleteNotification({
              undoToken: deletion.undoToken,
              title: deletion.title,
              recovery: deletion.recovery === true,
            }, {
              showInformationMessage: (text, action) => vscode.window.showInformationMessage(text, action),
              showWarningMessage: (text) => vscode.window.showWarningMessage(text),
              restore: (undoToken, recovery) => this._conversationController.handle({
                type: 'conversation/undo-delete',
                requestId: `native-undo-${randomBytes(12).toString('hex')}`,
                undoToken,
                ...(recovery ? { recovery: true } : {}),
              }),
              dismiss: (undoToken) => this._conversationController.dismissDeleteUndo(undoToken),
              deliver: async (restoreResponse) => {
                await this._view?.webview.postMessage(restoreResponse);
              },
            }).catch((error: unknown) => {
              void vscode.window.showWarningMessage(
                `Could not offer Undo for the deleted conversation: ${error instanceof Error ? error.message : String(error)}`,
              );
            });
          }
        }
        return;
      }
      switch (message.type) {
        case 'ready': // Compatibility request from an older webview bundle.
        case 'agent:bootstrap/request': {
          if (this._endViewResolve?.generation === viewGeneration) this._endViewResolve.end();
          if (message.type === 'ready') this._legacySidebarViewGeneration = viewGeneration;
          const delivered = await this._sendAgentBootstrap(
            webviewView.webview,
            viewGeneration,
            message.type === 'ready' ? 'agent:config' : 'agent:bootstrap',
          );
          if (!delivered || !this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          void webviewView.webview.postMessage({
            type: 'agent:sign-in-history',
            runtimeIds: RUNTIME_ORDER.filter((id) => this._signInHistory.has(id)),
          });
          // Sprint 186 (R6): the team, for the rail's Team section
          void webviewView.webview.postMessage(rolesListMessage(this._roleProjectRoot()));
          // Sprint 180 PR 6: the model menu's Gemini group, now and whenever agy names its models
          void webviewView.webview.postMessage({ type: 'gemini:models', models: geminiMenuModels() });
          this._geminiModelsOff?.();
          this._geminiModelsOff = onGeminiModels(() => {
            void this._view?.webview.postMessage({ type: 'gemini:models', models: geminiMenuModels() });
          });
          // Sprint 180 PR 6: Gemini's readiness from the window's one sign-in state, now and on every change; one
          // check (shared, so a check Settings or the chat already runs is reused) makes it known
          const sendGemini = () => {
            void this._view?.webview.postMessage({ type: 'gemini:availability', availability: readinessOfGemini(geminiAuth().state()) });
          };
          this._geminiAuthOff?.();
          this._geminiAuthOff = geminiAuth().onDidChange(sendGemini);
          sendGemini();
          void geminiAuth().check().catch(() => { /* its state says why */ });
          this._sendChatFontSize();
          this._sendActiveFile();
          // Sprint 155 (PR 2): a sheet resolved again (moved, Reload Webviews, its process restarted) lost its copy
          this._chatDocumentsPublisher.reset();
          this._scheduleChatDocuments();
          BrowserContextStore.instance.sheetReloaded(); // a waiting share question is shown again
          void this._sendActiveBrowserContext();
          this._sendConnectivityStatus();
          // Sprint 160 (#696): a sheet resolved again keeps a sign-in card's "Open the page again" and its line
          this._postSheetSignIn('claude');
          this._postSheetSignIn('chatgpt');

          // Duplicate ready/bootstrap requests are idempotent. Runtime and
          // credential probes start only after the atomic local bootstrap has
          // been accepted for this concrete webview generation.
          if (this._hydratedViewGeneration !== viewGeneration) {
            this._hydratedViewGeneration = viewGeneration;
            setTimeout(() => {
              if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) return;
              const claudeStatus = this._sendClaudeSidebarStatus();
              const codexStatus = this._sendCodexSidebarStatus();
              void this._sendAcpProviders();
              void this._sendAgentDiscovery();
              void this._sendApiKeyStatus();
              // Reuse the two runtime results for onboarding. Starting a second
              // Claude/Codex probe here doubles CLI work and reintroduces races.
              void Promise.all([claudeStatus, codexStatus]).then(([setupStatus, resolvedCodexStatus]) => {
                if (!setupStatus || !resolvedCodexStatus) return;
                void this._sendOnboardingStatus({ setupStatus, codexStatus: resolvedCodexStatus });
              });
            }, 0);
          }
          break;
        }

        case 'openExternal': {
          // The shared webview bridge already uses this message for editor
          // links. The AI sidebar has its own host, so it must handle the same
          // message explicitly rather than silently dropping policy/provider
          // link clicks. Keep this surface restricted to web URLs.
          await this._openWebLink(typeof message.url === 'string' ? message.url : '');
          break;
        }

        case 'chat:pick-files':
          await this._pickChatFiles(webviewView.webview, viewGeneration);
          break;

        case 'open-source': // legacy name from inline-code path clicks (was silently dropped)
        case 'chat:open-file': {
          // Chat links/paths: a project file opens in Ritemark's own editors,
          // a project folder is revealed in the tree, anything outside the
          // project is located in Finder, and a click that can do nothing says
          // why (Sprint 122, #282). Chat content is model-authored, so the
          // path is resolved and confined here, never trusted.
          const rawPath = typeof message.filePath === 'string' ? message.filePath.trim() : '';
          const passage = decodeSourcePassage(message.passage);
          if (rawPath && passage && this._readSource) {
            const path = await openSourcePassage(rawPath, passage, this._readSource, message.openLinkLocation === true);
            if (path && typeof message.sourceLinkId === 'string') {
              void webviewView.webview.postMessage({ type: 'chat:source/opened', id: message.sourceLinkId, path });
            }
          } else if (rawPath) await this._followChatLink(rawPath);
          break;
        }

        case 'chat:source/preview': {
          const rawPath = typeof message.filePath === 'string' ? message.filePath.trim() : '';
          const passage = decodeSourcePassage(message.passage);
          if (!rawPath || !passage || !this._readSource || typeof message.requestId !== 'string') break;
          const preview = await previewSourcePassage(rawPath, passage, this._readSource);
          void webviewView.webview.postMessage({ type: 'chat:source/previewed', requestId: message.requestId, preview });
          break;
        }

        case 'chat:link/resolve': {
          // The link context menu asks what a path is before it shows its items.
          const rawPath = typeof message.path === 'string' ? message.path.trim() : '';
          const target = this._resolveChatLink(rawPath);
          void this._view?.webview.postMessage({ type: 'chat:link/resolved', requestId: message.requestId, kind: target.kind });
          break;
        }

        case 'chat:link-action': {
          // A context-menu action. Re-resolved and re-checked here: what the
          // menu showed a moment ago is not a permission.
          const action = message.action;
          if (action === 'open-web') {
            await this._openWebLink(typeof message.url === 'string' ? message.url : '');
            break;
          }
          if (action === 'copy') {
            const text = typeof message.text === 'string' ? message.text : '';
            if (text) await vscode.env.clipboard.writeText(text);
            break;
          }
          if (action !== 'open' && action !== 'reveal-in-project' && action !== 'locate') break;
          const rawPath = typeof message.path === 'string' ? message.path.trim() : '';
          if (rawPath) await this._runChatLinkAction(action, rawPath);
          break;
        }

        case 'chat:link-unsupported': {
          // mailto:, vscode:, command:, … — never followed from chat, but never
          // silent either: say so, and offer the link to copy.
          const scheme = typeof message.scheme === 'string' ? message.scheme : '';
          const href = typeof message.href === 'string' ? message.href : '';
          const choice = await vscode.window.showInformationMessage(unsupportedSchemeMessage(scheme), 'Copy link');
          if (choice === 'Copy link' && href) await vscode.env.clipboard.writeText(href);
          break;
        }

        case 'ai-configure-key':
          vscode.commands.executeCommand('ritemark.configureApiKey');
          break;

        case 'ai-cancel':
          this._disposeAllRuntimeSessions();
          break;

        case 'execute-widget':
          this._executeToolInEditor(
            message.toolName,
            message.args as Record<string, unknown>,
            message.selection as EditorSelection
          );
          break;

        case 'ai-select-agent':
          if (typeof message.conversationId === 'string') {
            this._selectedConversationId = message.conversationId;
            this._runtimeSessionLastUsed.set(message.conversationId, Date.now());
          }
          // Persist agent selection to settings. A role's own AI moves its chat only and is not the person's pick
          // for plain chats (`remember: false`; the Experience lead, PR 1261 follow-up).
          if (message.remember !== false) {
            await vscode.workspace.getConfiguration('ritemark.ai').update(
              'selectedAgent',
              message.agentId,
              vscode.ConfigurationTarget.Global
            );
          }
          // The selected label is local bootstrap state. Runtime readiness is
          // hydrated independently and cannot delay model selection. In
          // particular, do not start a new provider probe here: the picker can
          // only offer an already-ready fallback, and replacing that
          // last-known-good snapshot with "checking" can disable the composer
          // for an unrelated (or stalled) account/read request.
          await this._sendCurrentAgentBootstrap();
          break;

        case 'landing/dropped':
          // Sprint 143 (#551, R2): the sheet gave up on the welcome's landing; the log says so, never a count.
          console.warn(`[welcome] Landing dropped in the AI's sheet (${String(message.runtimeId)}): ${String(message.reason)}.`);
          break;

        case 'conversation:selected':
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          if (typeof message.conversationId === 'string') {
            this._selectedConversationId = message.conversationId;
            this._runtimeSessionLastUsed.set(message.conversationId, Date.now());
            this._noteActiveConversation(message.conversationId);
            this._markInFrontRead();
          }
          break;

        // Sprint 117 (D5/D6): the sidebar's own report of what is open and
        // whether its store is hydrated. The comment-task destination is bound
        // from this, so a bounded wait on it replaces the old blind 400 ms
        // setTimeout dispatch that simply lost the message (audit F25).
        case 'sidebar/ready':
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          if (typeof message.conversationId === 'string') {
            this._noteActiveConversation(message.conversationId);
            this._markInFrontRead();
          }
          // A replaced webview's late ready signal says nothing about the current
          // one: it must neither mark it ready nor use up a held report request.
          this._sidebarReady = true;
          if (this._pendingOpenReport) {
            this._pendingOpenReport = false;
            void webviewView.webview.postMessage(this._reportOpenMessage());
          }
          this._flushLandingChat();
          if (this._pendingSignInAttention) {
            const ai = this._pendingSignInAttention;
            this._pendingSignInAttention = null;
            void webviewView.webview.postMessage({ type: 'onboarding:sign-in-attention', ai } satisfies SheetSignInAttentionMessage);
          }
          if (this._pendingSelectConversation) {
            const conversationId = this._pendingSelectConversation;
            const turnId = this._pendingSelectTurnId;
            this._pendingSelectConversation = null;
            this._pendingSelectTurnId = null;
            void webviewView.webview.postMessage({ type: 'conversation/select', conversationId, ...(turnId ? { turnId } : {}) });
          }
          if (this._startingPlace) void webviewView.webview.postMessage({ type: 'starting-place', ...this._startingPlace });
          if (this._pendingChatStart) {
            const start = this._pendingChatStart;
            this._pendingChatStart = null;
            void webviewView.webview.postMessage({ type: 'chat/start', ...start });
          }
          break;

        case 'guidance/origin': {
          // Sprint 140 (R6, R15): the sheet filled or started this chat from a ready request or a starting point.
          const conversationId = typeof message.conversationId === 'string' && message.conversationId.length <= 128 ? message.conversationId : null;
          if (!conversationId) break;
          const readyRequest = message.readyRequest === 'what_is_here' || message.readyRequest === 'what_for' ? message.readyRequest : undefined;
          const point = message.startingPoint as { place?: unknown; text?: unknown } | undefined;
          const place = startingPlaceFrom(point?.place);
          const startingPoint = point && place && typeof point.text === 'string' && point.text.length <= 400
            ? { place, text: point.text }
            : undefined;
          if (!readyRequest && !startingPoint) break;
          for (const listener of this._originListeners) listener({
            conversationId,
            ...(readyRequest ? { readyRequest } : {}),
            ...(readyRequest && message.fromHome === true ? { fromHome: true } : {}),
            ...(startingPoint ? { startingPoint } : {}),
          });
          break;
        }

        // ── Sprint 186 (R2, R6, R7): the team ──
        case 'role/consent-answer': {
          // Sprint 194 R2: Allow, or Only when I'm here, kept as the folder's consent; every chat's card goes.
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          if (message.answer !== 'allow' && message.answer !== 'only-when-here') break;
          void decideStepConsent(message.answer).then((kept) => {
            if (kept) void this._view?.webview.postMessage({ type: 'role/consent-decided' });
          });
          break;
        }
        case 'roles/in-front': {
          // Sprint 194 R8.3: the role whose chat the rail shows; its quiet mark clears while it's in front.
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          this._frontRoleId = typeof message.roleId === 'string' && isRoleId(message.roleId) ? message.roleId : undefined;
          void clearQuietForFront(this._frontRoleId, this._view?.visible === true);
          break;
        }
        case 'roles/messages-request': {
          // Sprint 193 (PR 2): a role's chat is in front; it shows that role's messages with other roles.
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          this._messagesRoleId = typeof message.roleId === 'string' && isRoleId(message.roleId) ? message.roleId : undefined;
          void this.refreshRoleMessages();
          break;
        }
        case 'roles/openCard': {
          // Sprint 193 (PR 2): the card a message between roles is about, opened as Sprint 194's step lines open it.
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          if (typeof message.cardId === 'string' && /^[a-z0-9]{6}$/.test(message.cardId)) {
            void Promise.resolve(vscode.commands.executeCommand('ritemark.roles.openStepCard', message.cardId))
              .catch((error) => console.warn('[roles] open card failed', error));
          }
          break;
        }
        case 'roles/openThread': {
          // Sprint 193 (PR 2): "Sent to Checker" opens the thread's row on Project home, unfolded (PR 4's command,
          // called with the thread id as Home lists it: the messages' `thread`).
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          const thread = typeof message.thread === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(message.thread) ? message.thread : null;
          if (!thread) break;
          void Promise.resolve(vscode.commands.executeCommand('ritemark.roles.openThread', thread))
            .catch((error) => console.warn('[roles] open thread failed', error));
          break;
        }
        case 'roles/list-request': {
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          void webviewView.webview.postMessage(rolesListMessage(this._roleProjectRoot()));
          break;
        }
        case 'roles/load': {
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          const root = this._roleProjectRoot();
          const requestId = typeof message.requestId === 'string' ? message.requestId.slice(0, 64) : '';
          const entry = root && typeof message.roleId === 'string' ? readRole(root, message.roleId) : null;
          const role = entry?.ok ? rolesListMessage(root ?? undefined, [entry]).roles[0] : null;
          void webviewView.webview.postMessage({ type: 'roles/loaded', requestId, role });
          break;
        }
        case 'roles/make':
        case 'roles/save': {
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          const requestId = typeof message.requestId === 'string' ? message.requestId.slice(0, 64) : '';
          const root = this._roleProjectRoot();
          try {
            if (!root) throw new RoleNameError('Open a folder first.');
            let roleId: string;
            if (message.type === 'roles/make') {
              const starter = typeof message.starter === 'string' && message.starter in STARTERS ? STARTERS[message.starter as StarterId] : undefined;
              const fields = starter ? { ...starter } : roleFieldsFrom(message.fields, isAgentId);
              if (!fields) throw new RoleNameError('Give the role a name.');
              roleId = saveRole(root, { getsWorkFrom: 'you', signedBy: 'you', ...fields, serves: undefined, extra: {} });
            } else {
              const fields = roleFieldsFrom(message.fields, isAgentId);
              const current = typeof message.roleId === 'string' ? readRole(root, message.roleId) : undefined;
              if (!fields) throw new RoleNameError('Give the role a name.');
              if (!current?.ok) throw new RoleNameError("can't read this role file");
              roleId = saveRole(root, { ...current.role, ...fields, serves: current.role.serves, runsOn: fields.runsOn });
            }
            this._sendRoles();
            void webviewView.webview.postMessage({ type: 'roles/saved', requestId, roleId });
          } catch (error) {
            void webviewView.webview.postMessage({
              type: 'roles/save-failed',
              requestId,
              message: error instanceof RoleNameError ? error.message : "Couldn't save the role.",
            });
          }
          break;
        }
        case 'roles/remove': {
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          const root = this._roleProjectRoot();
          const dir = root && typeof message.roleId === 'string' ? roleDir(root, message.roleId) : null;
          if (!dir) break;
          try {
            // The webview asked first (R6): the folder goes to the system trash, never a hard delete.
            await vscode.workspace.fs.delete(vscode.Uri.file(dir), { recursive: true, useTrash: true });
          } catch (error) {
            void webviewView.webview.postMessage({ type: 'roles/remove-failed', roleId: message.roleId, message: "Couldn't move the role to the trash." });
            console.warn('[Roles] remove failed:', error);
          }
          this._sendRoles();
          break;
        }
        case 'roles/bind-chat': {
          // A chat the rail opened for a role: its first turn creates it as that role's chat.
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          if (typeof message.conversationId === 'string' && message.conversationId.length <= 128
            && typeof message.roleId === 'string' && isRoleId(message.roleId)) {
            this._pendingRoleChats.set(message.conversationId, message.roleId);
            if (this._pendingRoleChats.size > 50) this._pendingRoleChats.delete(this._pendingRoleChats.keys().next().value!);
          }
          break;
        }
        case 'conversation/active': {
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          this._noteActiveConversation(
            typeof message.conversationId === 'string' ? message.conversationId : null,
          );
          // Sprint 144 (P3): the open chat's AI for the status bar. An older sheet sends no agentId: nothing changes.
          if (isAgentId(message.agentId)) {
            this._setOpenChatReport({ agentId: message.agentId, signInEnded: message.signInEnded === true, keyRefused: message.keyRefused === true });
          }
          if (typeof message.conversationId === 'string') {
            await this._sendAnswerReactions(message.conversationId, { webview: webviewView.webview, generation: viewGeneration });
          }
          break;
        }

        case 'agent:answerReaction':
        case 'agent:sendAnswerFeedback': {
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          const result = await (message.type === 'agent:answerReaction'
            ? this._answerFeedback.react(message)
            : this._answerFeedback.send(message));
          if (result && this._isCurrentSidebarView(webviewView.webview, viewGeneration)) {
            void webviewView.webview.postMessage(result);
          }
          break;
        }

        case 'agent:openFeedback': {
          if (!this._isCurrentSidebarView(webviewView.webview, viewGeneration)) break;
          const options = decodeSidebarFeedbackOpen(message.options);
          const requestId = message.requestId;
          const eligible = options && (options.from !== 'thumb' || await this._answerFeedback.activeAnswer(options.turn));
          const target = { webview: webviewView.webview, generation: viewGeneration };
          if (!this._isCurrentSidebarView(target.webview, target.generation)) break;
          let outcome: OpenAnswerFeedbackResult['outcome'] = 'failed';
          if (eligible) {
            try {
              outcome = await vscode.commands.executeCommand<OpenAnswerFeedbackResult['outcome']>(
                FEEDBACK_OPEN_COMMAND, options,
              ) ?? 'failed';
            } catch {
              // The reply leaves the inline words available for another attempt.
            }
          }
          if (Number.isSafeInteger(requestId)) {
            await this._postCurrentSidebarMessage(target, {
              type: 'agent:openFeedbackResult', requestId, outcome,
            } satisfies OpenAnswerFeedbackResult, 'feedback');
          }
          break;
        }

        case 'report/request-open':
          // Sprint 140 (R10, R12): AI information's "Report an AI issue" opens the feedback sheet ready for an AI
          // issue, as the status bar's door and Help do; the sheet falls back to the report window on a shell
          // without it.
          void vscode.commands.executeCommand('ritemark.feedback.open', { from: 'ai_info', kind: 'ai-issue' });
          break;

        case 'report/open-mail': {
          // Sprint 126 (RQ3). The host hands the report to a mail client and
          // learns nothing more; the outcome it reports back is about the
          // handoff, never about delivery.
          const request = decodeReportMailMessage(message);
          if (!request) {
            void this._view?.webview.postMessage(reportResult('invalid-request', ''));
            break;
          }
          const outcome = await openReportMail(request, {
            openExternal: (url) => vscode.env.openExternal(vscode.Uri.parse(url, true)),
          });
          void this._view?.webview.postMessage(reportResult(outcome, request.body));
          break;
        }

        // Sprint 162 PR 5: a theme change's See what changed, Undo and Open the theme under the AI's reply
        case 'theme-change/see':
        case 'theme-change/undo':
        case 'theme-change/open': {
          const id = typeof message.id === 'string' && message.id.length <= 64 ? message.id : null;
          const themes = this._themeChanges;
          if (!id || !themes) break;
          if (message.type === 'theme-change/undo') await themes.undo(id);
          else if (message.type === 'theme-change/open') await themes.openTheme(id);
          else {
            const problem = await themes.show(id);
            if (problem) void vscode.window.showInformationMessage(problem);
          }
          break;
        }

        case 'comment-task/enqueue-result':
        case 'comment-task/dequeued':
        case 'comment-task/dispatch-failed': {
          let sidebarMessage;
          try {
            sidebarMessage = decodeCommentTaskSidebarMessage(message);
          } catch {
            break; // A malformed answer is not a reason to disturb the host.
          }
          if (sidebarMessage.type === 'comment-task/enqueue-result') {
            const waiter = this._commentTaskEnqueueWaiters.get(sidebarMessage.taskId);
            if (waiter) {
              this._commentTaskEnqueueWaiters.delete(sidebarMessage.taskId);
              waiter(sidebarMessage.outcome, sidebarMessage.conversationId);
            } else {
              // No one is waiting: the acceptance already timed out, so the
              // ledger — not the caller — has to hear the verdict.
              const { taskId, outcome } = sidebarMessage;
              this._forEachTaskListener((listener) => listener.applyEnqueueOutcome?.(taskId, outcome));
            }
          } else if (sidebarMessage.type === 'comment-task/dispatch-failed') {
            const { taskId, message: reason } = sidebarMessage;
            this._forEachTaskListener((listener) => listener.applyDispatchFailed?.(taskId, reason));
          } else {
            const { taskId } = sidebarMessage;
            this._forEachTaskListener((listener) => listener.applyDequeued?.(taskId));
          }
          break;
        }

        case 'ai-select-model':
          await vscode.workspace.getConfiguration('ritemark.ai').update(
            'selectedModel',
            modelCatalog.getModel('anthropic', message.modelId)?.id
              ?? modelCatalog.getDefault('anthropic', 'claude-code'),
            vscode.ConfigurationTarget.Global,
          );
          this._runtimeRegistry.get('claude-code')?.dispose();
          // A simultaneous AI switch can bootstrap before this model preference finishes saving.
          await this._sendCurrentAgentBootstrap();
          break;

        case 'pin-agent-request':
          this.pinAgent(message.agentId, message.filePath);
          break;

        // Sprint 134 (R20): the share question's answer, then the chip and any next question at once
        case 'browser:share-answer': {
          const answer = decodeBrowserShareAnswer(message);
          if (!answer) break;
          await BrowserContextStore.instance.answerShareQuestion(answer.pageId, answer.answer, answer.withoutAsking);
          void this._sendActiveBrowserContext();
          break;
        }

        case 'agent-execute': {
          const { agentId, model, attachments } = message;
          // Sprint 99: every conversation-scoped message carries its conversation.
          // A missing id means a webview path that has not been migrated yet.
          const clientConversationId: string = message.conversationId ?? DEFAULT_CONVERSATION_ID;
          // Sprint 186 R8: one turn run as a role (a card given to a role, @Writer in the composer). The chat's own
          // role, if any, stays; a new chat started by such a turn becomes that role's chat.
          const messageRoleId: string | undefined = typeof message.roleId === 'string' && isRoleId(message.roleId) ? message.roleId : undefined;
          // Sprint 127 R6 (S28): a saved Claude model the catalog no longer offers is
          // replaced, and the transcript says so before the turn runs. The sidebar
          // usually sends the replacement itself, so compare against the saved model.
          const savedClaudeModel = agentId === 'claude-code' ? this._reconciledClaudeModelChoice() : undefined;
          const requestedModelInput = typeof model === 'string' && model
            ? model
            : savedClaudeModel?.id;
          const requestedClaudeModel = agentId === 'claude-code'
            ? modelCatalog.getModel('anthropic', requestedModelInput)
            : undefined;
          const requestedModel = requestedClaudeModel?.id ?? requestedModelInput;
          // Sprint 139 (#417, R6): the model this turn runs, saved with the chat when the turn is accepted.
          const turnModelId = agentId === 'claude-code'
            ? requestedModel
            : (typeof model === 'string' && model ? model : undefined);
          const effortCapability = this._thinkingEffortCapability(
            clientConversationId,
            agentId as AgentId,
            requestedModel,
          );
          const requestedThinkingEffort: ThinkingEffort = isThinkingEffort(message.thinkingEffort)
            ? message.thinkingEffort
            : 'auto';
          // ACP can validate a role task's choice after it starts the session and applies the task's model.
          const checkEffortInSession = messageRoleId && typeof message.taskId === 'string'
            && capabilitiesFor(agentId as AgentId).thinkingEffortSource === 'runtime-live';
          const thinkingEffort = isEnabled('composer-thinking-effort')
            ? checkEffortInSession ? requestedThinkingEffort : validateThinkingEffort(requestedThinkingEffort, effortCapability)
            : 'auto';
          if (thinkingEffort !== requestedThinkingEffort) {
            void this._view?.webview.postMessage({
              type: 'thinking-effort/status',
              conversationId: clientConversationId,
              runtimeId: agentId,
              requested: requestedThinkingEffort,
              applied: thinkingEffort,
              message: `${thinkingEffortLabel(requestedThinkingEffort)} isn’t available for this model. Using Auto.`,
            });
          }
          const startsPlanExecution = message.conversationContinuation === true
            && typeof message.approvedPlanTurnId === 'string'
            && typeof message.conversationTurnId === 'string'
            && message.approvedPlanTurnId !== message.conversationTurnId;
          const reuseTurn = message.conversationContinuation === true && !startsPlanExecution;
          let acceptedConversation: import('../conversations/types').ConversationRecordV1 | null = null;
          let hostConversationEnabled = false;
          // Sprint 139 (R6): the chat's own saved model for this AI, read before this turn saves its own.
          let chatSavedModel: string | undefined;
          try {
            await this._turnsLeftByRestart;
            hostConversationEnabled = await this._conversationController.currentRolloutMode() !== 'legacy';
            if (hostConversationEnabled) {
              chatSavedModel = await this._conversationController.savedComposerModel(clientConversationId, agentId as AgentId);
              if (reuseTurn) {
                const current = await this._conversationController.runtimeConversation(clientConversationId);
                const continuedTurnId = typeof message.conversationTurnId === 'string'
                  ? message.conversationTurnId
                  : current.lifecycle.state === 'working' || current.lifecycle.state === 'needs-user'
                    ? current.lifecycle.activeTurnId
                    : undefined;
                acceptedConversation = continuedTurnId
                  ? await this._conversationController.activateRuntimeContinuation({
                      conversationId: current.conversationId,
                      bindingGeneration: current.bindingGeneration,
                      runtimeId: agentId as AgentId,
                      turnId: continuedTurnId,
                    })
                  : current;
              } else {
                // Plan execution has its own display turn and feedback target. Keep the
                // existing chat and provider session, and persist a separate answer.
                if (startsPlanExecution) {
                  await this._conversationCheckpointQueues.get(clientConversationId)?.catch(() => undefined);
                  const current = await this._conversationController.runtimeConversation(clientConversationId);
                  if (!current.events.some((event) => event.kind === 'user-message'
                    && event.turnId === message.approvedPlanTurnId && event.runtimeId === agentId)) {
                    throw new Error('Approved plan has no matching conversation turn');
                  }
                }
                acceptedConversation = await this._conversationController.acceptRuntimeTurn({
                    conversationId: clientConversationId,
                    turnId: typeof message.conversationTurnId === 'string' && message.conversationTurnId.length <= 128
                      ? message.conversationTurnId
                      : undefined,
                    agentId: agentId as AgentId,
                    text: typeof message.displayPrompt === 'string'
                      ? message.displayPrompt
                      : typeof message.prompt === 'string' ? message.prompt : '',
                    mode: message.approvalMode === 'ask' ? 'ask' : message.planFirst === true ? 'plan' : 'auto',
                    thinkingEffort,
                    ...(turnModelId ? { modelId: turnModelId } : {}),
                    // Sprint 186 (R3): a chat opened for a role is created as that role's chat.
                    ...(this._pendingRoleChats.has(clientConversationId)
                      ? { roleId: this._pendingRoleChats.get(clientConversationId) }
                      : messageRoleId ? { roleId: messageRoleId } : {}),
                    // Sprint 186 R8: @Writer sent this message here from another chat (checked in the controller).
                    ...(message.from && typeof message.from === 'object' ? { from: message.from } : {}),
                    attachments: Array.isArray(attachments)
                      ? attachments.map((attachment: { name?: string; kind?: string; mediaType?: string; data?: string }) => ({
                          name: attachment.name ?? 'Attachment',
                          kind: attachment.kind ?? 'file',
                          mediaType: attachment.mediaType ?? null,
                          sizeBytes: typeof attachment.data === 'string' ? Buffer.byteLength(attachment.data) : null,
                        }))
                      : [],
                  });
              }
            }
          } catch (error) {
            this._view?.webview.postMessage({
              type: 'conversation/store-status',
              state: 'degraded',
              message: `Could not save your message. Nothing was sent to the agent. ${error instanceof Error ? error.message : String(error)}`,
            });
            if (startsPlanExecution && agentId === 'codex') {
              void this._view?.webview.postMessage({
                type: 'codex-result',
                conversationId: clientConversationId,
                turnId: message.conversationTurnId,
                agentId,
                status: 'error',
                error: 'Ritemark couldn’t continue this plan. Send your request again to start over.',
              });
            }
            break;
          }
          const conversationId = acceptedConversation?.conversationId ?? clientConversationId;
          // Sprint 186: the role binding has done its work once the turn is accepted (PR 1251 review).
          if (acceptedConversation) this._pendingRoleChats.delete(clientConversationId);
          // Sprint 186 R8: the chat @Writer was typed in notes "Sent to Writer ↗", now the role's chat has its id.
          if (acceptedConversation?.roleId && message.from && typeof message.from === 'object'
              && typeof (message.from as { conversationId?: unknown }).conversationId === 'string') {
            void this._conversationController.addSentTo((message.from as { conversationId: string }).conversationId, {
              roleId: acceptedConversation.roleId,
              conversationId: acceptedConversation.conversationId,
            }).catch((error) => console.warn('[Roles] sent-to note failed:', error));
          }
          // Sprint 140 (R6, R15): the first day's guidance hears about every accepted turn.
          for (const listener of this._turnListeners) {
            try {
              listener({
                clientConversationId,
                conversationId,
                runtimeId: agentId as AgentId,
                text: typeof message.displayPrompt === 'string' ? message.displayPrompt : typeof message.prompt === 'string' ? message.prompt : '',
                fromTask: typeof message.taskId === 'string',
              });
            } catch (error) {
              console.warn('[Guidance] A turn listener failed:', error);
            }
          }
          const bindingGeneration = acceptedConversation?.bindingGeneration ?? 0;
          // Sprint 186 (R3): a chat run as a role reads its role file and notes again every turn.
          // The chat's own role wins: a chat runs as one role (a card given to another role gets a new chat).
          const turnRoleId = acceptedConversation?.roleId ?? messageRoleId;
          const roleTurn = turnRoleId
            ? roleTurnFor(this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '', turnRoleId,
                this._dictationContext ? roleSignedDrafts(this._dictationContext.workspaceState, turnRoleId) : '')
            : null;
          const conversationTurnId = typeof message.conversationTurnId === 'string' && message.conversationTurnId.length <= 128
            ? message.conversationTurnId
            : acceptedConversation && (acceptedConversation.lifecycle.state === 'working' || acceptedConversation.lifecycle.state === 'needs-user')
              ? acceptedConversation.lifecycle.activeTurnId
              : undefined;
          const runtimeTurnToken = Symbol(`${agentId}:${conversationTurnId ?? 'legacy'}`);
          this._activeRuntimeTurnTokens.set(conversationId, runtimeTurnToken);
          // Sprint 139 (R7, R8): the turn, counted with no text. Its first message is counted only now that it is
          // saved (it was counted before the save in 2.0); a continuation is the same turn.
          const countedTurnKey = `${conversationId}:${(startsPlanExecution ? message.approvedPlanTurnId : conversationTurnId) ?? randomUUID()}`;
          void countTurnAccepted(countedTurnKey, String(agentId), message.conversationContinuation === true);
          // Sprint 117: a cancel arrives without a turn id, so remember which
          // turn is live in this conversation before anything can be cancelled.
          if (conversationTurnId) this._activeConversationTurnIds.set(conversationId, conversationTurnId);
          // A comment task's runtime context is the document it was assigned in,
          // frozen at acceptance. The sidebar sends that back on the execute
          // message; using it instead of the active tab is the whole of F11/F12.
          const commentTaskId = typeof message.taskId === 'string' ? message.taskId : undefined;
          const commentTaskSourcePath = typeof message.sourceDisplayPath === 'string' && message.sourceDisplayPath
            ? message.sourceDisplayPath
            : undefined;
          const isCurrentRuntimeTurn = () => this._activeRuntimeTurnTokens.get(conversationId) === runtimeTurnToken;
          this._disposeOtherRuntimeSessions(conversationId, agentId as AgentId);
          if (acceptedConversation && conversationId !== clientConversationId) {
            this._view?.webview.postMessage({
              type: 'conversation/canonical-id',
              clientConversationId,
              conversationId,
              bindingGeneration,
            });
            // Sprint 155: tasks still naming the client id follow the chat.
            this._forEachTaskListener((listener) => listener.applyConversationCanonicalId?.(clientConversationId, conversationId));
          }
          let terminalCheckpointWritten = false;
          let streamedResponseText = '';
          let streamedMessageId: string | undefined;
          let appliedThinkingEffort: ExplicitThinkingEffort | null = null;
          const skipActiveFile = message.skipActiveFile === true;
          const skipBrowserContext = message.skipBrowserContext === true;
          const mentionedAgentPaths: string[] | undefined = message.mentionedAgentPaths;
          // Sprint 103 R1: two independent axes — autonomy ('auto'|'ask') and
          // plan-first. Legacy webview payloads that still say 'plan' normalize
          // to auto + planFirst.
          const approvalMode: 'auto' | 'ask' = message.approvalMode === 'ask' ? 'ask' : 'auto';
          const runtime = this._runtimeRegistry.get(agentId as import('../agent/types').AgentId);
          const isClaudeCode = agentId === 'claude-code';
          const isCodex = agentId === 'codex';
          // R6: plan-first is honored only for runtimes whose capability map
          // declares it (OpenCode never receives planFirst).
          const planFirst = (message.planFirst === true || message.approvalMode === 'plan')
            && capabilitiesFor(agentId as import('../agent/types').AgentId).planFirst;
          const codexTurnMode: 'plan' | 'execute' = planFirst ? 'plan' : 'execute';
          const browserEnabled = isEnabled('browser-agent-control');
          // Ritemark's own tools this turn (Sprint 130, W5): the browser with its
          // flag, the task board whenever this window has one. OpenCode gets the
          // same groups through its adapter, fixed for its process.
          // Sprint 194 (D1): a turn run as a role also gets the roles tools (book_step).
          const toolGroups = toolGroupsFor({ browser: browserEnabled, role: !!roleTurn?.ok });
          const codexDynamicTools = isCodex ? _toolsInjector.codexDynamicTools(toolGroups) : undefined;

          // ── Per-turn context injection (parity with the pre-Sprint-79 handlers;
          //    Sprint 79 unifies the plumbing, NOT the behavior — see architecture.md) ──
          let prompt: string = message.prompt;
          let turnAttachments = attachments;
          // Sprint 194 (R6): a role's due steps that waited for the person run in this turn, said first.
          if (roleTurn?.ok) {
            try {
              const due = takeWaitingSteps(this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '', roleTurn.roleId, {
                canRunAlone: capabilitiesFor(agentId as AgentId).unattendedRun,
              });
              if (due.length) {
                prompt = `[Steps you booked that waited for the person. Begin your answer with these lines, then do them, drafting into each card and never sending.]\n${due.join('\n')}\n\n${prompt}`;
              }
            } catch (error) {
              console.warn('[Ritemark] booked steps could not be read:', error);
            }
            // Sprint 193 (PR 2): messages from other roles are read first, framed as information, never the person's word.
            try {
              const messages = takeRoleMessages(this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '', roleTurn.roleId);
              if (messages.count) prompt = `${messages.text}\n\n${prompt}`;
            } catch (error) {
              console.warn('[Ritemark] messages from other roles could not be read:', error);
            }
          }

          // @mentioned agent definitions prepended as hidden context (Claude Code).
          if (isClaudeCode && Array.isArray(mentionedAgentPaths) && mentionedAgentPaths.length > 0) {
            const fs = require('fs') as typeof import('fs');
            const sections = mentionedAgentPaths
              .map((p) => { try { return fs.readFileSync(p, 'utf-8'); } catch { return null; } })
              .filter((s): s is string => Boolean(s));
            if (sections.length > 0) {
              prompt = `[Agent instructions — respond as this agent for this conversation]\n\n${sections.join('\n\n---\n\n')}\n\n---\n\n${prompt}`;
            }
          }

          // Browser context (page summary + screenshot). Consent-gated inside
          // buildTurnContext() — returns null unless the user shared a tab.
          // Runtimes opt in through the capability map (Claude Code + Codex;
          // ACP never received it). Reading a shared page is not part of the
          // macOS-only AI Browser Control flag, which gates only the browser
          // tools below: Sprint 79 had put it behind that flag, and Windows
          // stopped receiving shared pages.
          let stoppedBeforeStart = false;
          // #658: the page this turn's browser context came from; the turn's browser actions go to it.
          let contextPageId: string | undefined;
          // A context dropped on purpose (a comment task, or a page other than the one asked about after the share
          // wait) leaves the turn with no page: it never falls back to the page in front.
          let turnHasNoPage = skipBrowserContext;
          if (!skipBrowserContext && capabilitiesFor(agentId as import('../agent/types').AgentId).browserContext) {
            // Sprint 136 (Windows round 5): a message sent while the share question waits on this sheet waits for
            // the answer, so a Share reaches this turn; Stop ends it before it starts. Comment tasks never wait.
            const shareWait = commentTaskId ? null : await this._waitForShareAnswer([clientConversationId, conversationId]);
            stoppedBeforeStart = shareWait?.outcome === 'stopped';
            // A long wait: the conversation may have been deleted or taken over meanwhile.
            if (!isCurrentRuntimeTurn()) break;
            // After a wait, only the page asked about: a page brought to the front meanwhile was not the question, and
            // a page the person declined is dropped on purpose (#658), never the turn's page as the page in front.
            // The whole decision is `contextAfterShareWait`'s; browserTurnPage.test.ts tests it and this call.
            const afterWait = contextAfterShareWait(shareWait?.pageId, stoppedBeforeStart ? null : await BrowserContextStore.instance.buildTurnContext({ includeScreenshot: true }));
            const browserContext = afterWait.context;
            if (browserContext) {
              contextPageId = browserContext.snapshot.pageId;
              prompt = `${browserContext.promptBlock}\n\n---\n\n${prompt}`;
              if (browserContext.claudeAttachments.length > 0) {
                turnAttachments = [...(turnAttachments ?? []), ...browserContext.claudeAttachments];
              }
            }
            if (afterWait.dropped) {
              turnHasNoPage = true;
            }
          }

          // Active file context — works for TextEditor and custom (Ritemark) editors.
          // A comment turn never consults the active tab: switching tabs while
          // the task waited in the queue used to tell the agent it was editing
          // the wrong file (audit F12).
          const liveActiveFile = skipActiveFile
            ? undefined
            : commentTaskId && commentTaskSourcePath
              ? { path: commentTaskSourcePath }
              : this._getActiveFileContext();
          // 17 November: a deck's slide is the one the chip showed when the person sent the message (`slideAtSend`),
          // not the one in front when the turn starts (a queued message, the share wait); none when the chip showed
          // none, or the file in front is no longer that deck. A message without the field keeps the live slide.
          const activeFile = liveActiveFile && message.slideAtSend !== undefined
            ? withSlideAtSend(liveActiveFile, slideAtSendOf(message.slideAtSend))
            : liveActiveFile;

          // #658: the page this turn's browser tools act in, for every runtime: the page its context came from, or
          // else the browser page in front now (none with a document in front). Found by id from here on, so a tab or
          // desk brought to the front during the turn never moves the AI's actions.
          const browserPage = browserTurnPageFor(conversationId);
          browserPage.roleId = roleTurn?.ok ? roleTurn.roleId : undefined;
          browserPage.setFileWriteApproval(approvalMode === 'ask' || planFirst, async ({ filePath, diff }) => {
            this._runConversationCheckpoint(conversationId, () => this._conversationController.attentionRuntimeTurn({
              conversationId,
              bindingGeneration,
              runtimeId: agentId as AgentId,
              attentionKind: 'approval',
              prompt: filePath,
            }), hostConversationEnabled);
            const answer = await this._approvalGate.request({ requestId: `ritemark-tool-${randomUUID()}`, agentId: agentId as AgentId, kind: 'file-write', filePath, diff, conversationId });
            return answer.approved;
          });
          if (browserEnabled) {
            browserPage.startTurn(await chooseTurnPage({
              contextPageId,
              contextDropped: turnHasNoPage,
              activePageId: () => BrowserContextStore.instance.activePageId(),
            }));
          }

          // Ritemark's tools for Claude Code: one in-process MCP server per group.
          let mcpServers: Record<string, unknown> | undefined;
          if (isClaudeCode) {
            mcpServers = await _toolsInjector.claudeMcpServers(toolGroups, browserPage);
          }

          const byokKeys = await this._readByokKeys();

          // ── Per-runtime settings (dropped during the migration — restored) ──
          const aiConfig = vscode.workspace.getConfiguration('ritemark.ai');
          const agentTimeout = aiConfig.get<number>('agentTimeout', 15);
          let excludedFolders: string[] | undefined;
          let anthropicApiKey: string | undefined;
          if (isClaudeCode) {
            excludedFolders = aiConfig.get<string[]>('excludedFolders');
            const claudeStatus = await getSetupStatus();
            // API-key auth reuses the same secret the BYOK Settings card writes; a plan sign-in gets no key.
            anthropicApiKey = claudeApiKey(claudeStatus.authMethod, byokKeys.anthropic);
          }
          // Codex approval is sandbox-gated: 'workspace-write' pre-approves in-workspace
          // edits regardless of policy. So Ask must use a read-only sandbox + 'untrusted'
          // to force an approval before each write/command. Auto/Plan run freely
          // (Plan gates via plan-mode approval).
          const codexConfig = vscode.workspace.getConfiguration('ritemark.codex');
          let codexApprovalPolicy: string | undefined;
          let codexSandboxMode: string | undefined;
          if (isCodex) {
            if (approvalMode === 'ask') {
              codexApprovalPolicy = 'untrusted';
              codexSandboxMode = 'read-only';
            } else {
              codexApprovalPolicy = 'never';
              codexSandboxMode = codexConfig.get<string>('sandboxMode', 'workspace-write');
            }
          }

          // Model drift fix (2026-08-05): a Claude session must NEVER start
          // without an explicit model — an absent model hands the choice to
          // the bundled CLI, which reads the USER'S personal ~/.claude.json /
          // settings and can silently run a different model than the UI shows.
          const pinnedModel = isClaudeCode
            ? requestedModel
            : model;
          // Sprint 127 R1: a model the bundled CLI may not know is declared to it.
          const claudeModelDeclaration = isClaudeCode
            ? modelCatalog.getClaudeSessionDeclaration(pinnedModel)
            : undefined;
          // Sprint 139 (E1): what the classifier knows besides the text.
          const errorHints = (code?: string, httpStatus?: number): RuntimeErrorHints => ({
            ...(code ? { code } : {}),
            ...(httpStatus !== undefined ? { httpStatus } : {}),
            ...(typeof pinnedModel === 'string' && pinnedModel ? { turnModel: pinnedModel } : {}),
            // Claude on its saved key; ChatGPT on the key set up in Codex (Sprint 181, #746: its last readiness answer)
            usesApiKey: agentId === 'codex'
              ? this._runtimeRegistry.get('codex').lastReadiness()?.how === 'api-key'
              : Boolean(anthropicApiKey),
            names: modelNamesFor(agentId as AgentId),
          });
          const titleGeneration = ({ userPrompt, assistantResponse }: { userPrompt: string; assistantResponse: string }) =>
            this._conversationTitleGenerator.generate({
              runtimeId: agentId as AgentId,
              workspacePath: this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '',
              ...(typeof pinnedModel === 'string' && pinnedModel ? { model: pinnedModel } : {}),
              ...(anthropicApiKey ? { anthropicApiKey } : {}),
              ...(claudeModelDeclaration ? { claudeModelDeclaration } : {}),
              byokEnv: buildByokEnv(byokKeys),
              userPrompt,
              assistantResponse,
            });

          let continuation: RuntimeContinuationRequest | undefined;
          let runtimeUnavailable = false;
          if (hostConversationEnabled && acceptedConversation && runtime) {
            const runtimeStatus = await runtime.getStatus();
            runtimeUnavailable = !runtimeStatus.ready;
            let runtimeVersion = runtimeStatus.version ?? 'unknown';
            let authBinding = `${agentId}:provider-managed`;
            if (agentId === 'claude-code') {
              authBinding = anthropicApiKey || 'claude-oauth';
            } else if (agentId === 'codex' && runtime instanceof CodexRuntime) {
              const codexStatus = await runtime.getCodexSidebarStatus();
              runtimeVersion = codexStatus.version ?? runtimeVersion;
              authBinding = JSON.stringify([codexStatus.authMethod, codexStatus.email]);
            } else if (agentId === 'opencode') {
              // HMAC input only: raw BYOK values are never persisted or logged.
              authBinding = JSON.stringify([
                byokKeys.google ?? null,
                byokKeys.openai ?? null,
                byokKeys.anthropic ?? null,
                byokKeys.openrouter ?? null,
              ]);
            }
            const modelId = typeof pinnedModel === 'string' && pinnedModel ? pinnedModel : null;
            const compatibility = {
              runtimeId: agentId as AgentId,
              scopeId: acceptedConversation.scopeId,
              runtimeVersion,
              adapterContractVersion: RUNTIME_CONTINUATION_ADAPTER_CONTRACT_VERSION,
              modelId,
              compatibilityFingerprint: createRuntimeCompatibilityFingerprint(
                await this._continuationHostSecret(),
                {
                  runtimeId: agentId as AgentId,
                  scopeId: acceptedConversation.scopeId,
                  runtimeVersion,
                  modelId,
                  approvalMode,
                  planFirst,
                  sandboxMode: codexSandboxMode ?? null,
                  approvalPolicy: codexApprovalPolicy ?? null,
                  authBinding,
                  capabilityContextVersion: CAPABILITY_CONTEXT_VERSION,
                  ...(roleTurn?.ok ? { roleContext: roleTurn.contextHash } : {}),
                  // A Codex thread resumes only with the tools it started with (P2).
                  ...(isCodex && codexDynamicTools ? { toolSet: toolSetKey(codexDynamicTools) } : {}),
                },
              ),
            };
            const currentUserEvent = reuseTurn
              ? undefined
              : [...acceptedConversation.events].reverse().find(
                  (event) => event.kind === 'user-message' && event.turnId === conversationTurnId,
                );
            const descriptor = acceptedConversation.continuations?.[agentId as AgentId];
            const fallbackContext = buildNormalizedContextPack(acceptedConversation, {
              beforeEventId: currentUserEvent?.eventId,
            }) ?? undefined;
            const nativeDelta = descriptor
              ? buildNormalizedContextPack(acceptedConversation, {
                  afterEventId: descriptor.coveredThroughEventId,
                  beforeEventId: currentUserEvent?.eventId,
                }) ?? undefined
              : undefined;
            continuation = {
              compatibility,
              ...(descriptor ? { descriptor } : {}),
              ...(nativeDelta ? { nativeDelta } : {}),
              ...(fallbackContext ? { fallbackContext } : {}),
            };
          }

          let liveDeckSteps: LiveDeckStep[] | undefined;
          const sessionConfig: RuntimeSessionConfig = {
            workspacePath: this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '',
            model: pinnedModel,
            expectedResolvedModel: isClaudeCode ? requestedClaudeModel?.resolvedModel : undefined,
            ...(claudeModelDeclaration ? { claudeModelDeclaration } : {}),
            byokEnv: buildByokEnv(byokKeys),
            excludedFolders,
            anthropicApiKey,
            browserPage,
            approvalMode,
            planFirst,
            codexApprovalPolicy,
            codexSandboxMode,
            continuation,
            onContinuationCheckpoint: hostConversationEnabled
              ? (descriptor) => {
                  if (!isCurrentRuntimeTurn()) return;
                  this._runConversationCheckpoint(conversationId,
                    () => this._conversationController.checkpointRuntimeContinuation({
                    conversationId,
                    bindingGeneration,
                    runtimeId: agentId as AgentId,
                    descriptor,
                  }),
                  );
                }
              : undefined,
            // Sprint 186 R9: what this chat's AI can reach, for its / list (each call replaces the chat's list)
            onReach: (items) => {
              const snapshot: ReachSnapshotV1 = { type: 'agent:reach', conversationId, runtimeId: agentId as AgentId, items };
              recordReach(agentId as AgentId, items);
              void this._view?.webview.postMessage(snapshot);
            },
            onContinuationState: (state) => {
              if (!isCurrentRuntimeTurn()) return;
              if (hostConversationEnabled && conversationTurnId && state.mode === 'transcript-restored') {
                this._runConversationCheckpoint(conversationId, () => this._conversationController.recordTranscriptRestored({
                  conversationId,
                  bindingGeneration,
                  runtimeId: agentId as AgentId,
                  turnId: conversationTurnId,
                  truncated: state.truncated === true,
                  unansweredPriorRequest: state.unansweredPriorRequest === true,
                }));
              }
              void this._view?.webview.postMessage({
                type: 'conversation/continuation-state',
                conversationId,
                turnId: conversationTurnId,
                runtimeId: agentId,
                state,
              });
            },
            onDispatchAccepted: hostConversationEnabled && conversationTurnId
              ? () => {
                  if (!isCurrentRuntimeTurn()) return;
                  this._runConversationCheckpoint(conversationId,
                    () => this._conversationController.markRuntimeDispatch({
                    conversationId,
                    bindingGeneration,
                    runtimeId: agentId as AgentId,
                    turnId: conversationTurnId,
                    state: 'accepted',
                  }),
                  );
                }
              : undefined,
            onThinkingEffortCapability: (capability) => {
              if (!isCurrentRuntimeTurn()) return;
              const existing = this._liveThinkingEffortCapabilities.get(conversationId) ?? {};
              this._liveThinkingEffortCapabilities.set(conversationId, { ...existing, [agentId as AgentId]: capability });
              void this._view?.webview.postMessage({
                type: 'thinking-effort/capability',
                conversationId,
                runtimeId: agentId,
                capability,
              });
            },
            onThinkingEffortApplied: (result) => {
              if (!isCurrentRuntimeTurn()) return;
              appliedThinkingEffort = result.applied ?? null;
              void this._view?.webview.postMessage({
                type: 'thinking-effort/status',
                conversationId,
                runtimeId: agentId,
                requested: result.requested,
                applied: result.applied ?? null,
                message: result.adjusted
                  ? result.applied
                    ? `Effort adjusted to ${thinkingEffortLabel(result.applied)} for this model.`
                    : 'Requested effort is unavailable. Using Auto for this turn.'
                  : undefined,
              });
            },
            // Unified capability context (Sprint 101 #154): ONE source
            // (src/ai/capabilityContext.ts), delivered through each runtime's own
            // mechanism — Claude appends it, Codex uses it as base instructions,
            // ACP injects it once per session. The old append/replace asymmetry
            // (browser hint reached Claude only) is gone; every runtime now gets
            // materially the same capability awareness. The browser guidance
            // follows the same `browser-agent-control` flag that hands each
            // runtime its browser tools (Claude: in-process MCP server, Codex:
            // dynamic tools, OpenCode: the MCP adapter AcpRuntime attaches).
            extraSystemPrompt: withRoleContext(renderCapabilityContext(
              // Sprint 159 (PR 2): the board's and the decks' guidance from this turn's own tool groups, asked once, so the
              // instructions and the tools can't disagree (the flag or the folder changing between two asks)
              capabilityDescriptorFor(agentId as AgentId, { browser: browserEnabled, board: toolGroups.includes(BOARD_TOOL_GROUP), deck: toolGroups.includes(DECK_TOOL_GROUP) }),
            ), roleTurn),
            mcpServers,
            allowedTools: isClaudeCode && toolGroups.length
              ? [...DEFAULT_TOOLS, ..._toolsInjector.claudeAllowedTools(toolGroups)]
              : undefined,
            live: isClaudeCode
              ? this._claudeLiveHooks(conversationId, agentId as AgentId, bindingGeneration, hostConversationEnabled, Boolean(anthropicApiKey))
              : undefined,
            onProgress: (progress) => {
              if (!isCurrentRuntimeTurn()) return;
              if (isClaudeCode) {
                this._view?.webview.postMessage({ type: 'agent-progress', conversationId, agentId, progress });
              } else {
                if (progress.type === 'text') {
                  // Sprint 139 (#552): another message starts a new paragraph, in the record as in the sheet.
                  streamedResponseText = appendStreamedText(streamedResponseText, progress.message, streamedMessageId, progress.messageId);
                  streamedMessageId = progress.messageId ?? streamedMessageId;
                  this._view?.webview.postMessage({
                    type: 'codex-streaming',
                    conversationId,
                    delta: progress.message,
                    ...(progress.messageId ? { messageId: progress.messageId } : {}),
                  });
                } else {
                  this._view?.webview.postMessage({ type: 'codex-progress', conversationId, progress });
                }
              }
            },
            onApprovalRequest: (req) => {
              if (!isCurrentRuntimeTurn()) return;
              this._runConversationCheckpoint(conversationId, () => this._conversationController.attentionRuntimeTurn({
                conversationId,
                bindingGeneration,
                runtimeId: agentId as AgentId,
                attentionKind: 'approval',
                prompt: req.kind === 'shell-command' ? (req.command ?? 'Command approval') : (req.filePath ?? 'Approval required'),
              }), hostConversationEnabled);
              this._applyCommentTaskAttention(conversationId, conversationTurnId, 'approval');
              return this._approvalGate.request({ ...req, conversationId });
            },
            onComplete: (result) => {
              if (!isCurrentRuntimeTurn()) return;
              // Sprint 139 (E1): one classifier for every runtime. A stop is not a failure to classify.
              const errorPresentation = isCancelledError(result.error)
                ? (result.error ? { message: result.error } : undefined)
                : presentRuntimeError(agentId as AgentId, result.error, result.failureKind, errorHints(result.errorCode));
              const error = errorPresentation?.message;
              const failureKind = result.failureKind ?? errorPresentation?.failureKind;
              const errorKind = errorPresentation && 'errorKind' in errorPresentation ? errorPresentation.errorKind : undefined;
              const errorDetail = errorPresentation && 'errorDetail' in errorPresentation ? errorPresentation.errorDetail : undefined;
              // Cancel normalisation (F24). Claude answers `session.cancel()`
              // with an ordinary error-free result, so "no error" alone is not
              // evidence of completion — the user's own intent decides. Read once,
              // before the result is posted, so the sheet says Stopped too (Sprint 139).
              const stoppedByPerson = !terminalCheckpointWritten && this._consumeCancelIntent(conversationId, conversationTurnId);
              this._view?.webview.postMessage({
                type: 'agent-result', conversationId,
                agentId,
                liveDeckSteps,
                text: result.text ?? '',
                filesModified: result.filesModified ?? [],
                metrics: result.metrics ?? { durationMs: 0, costUsd: null, model: null },
                error,
                failureKind,
                ...(errorKind ? { errorKind } : {}),
                ...(errorDetail ? { errorDetail } : {}),
                ...(stoppedByPerson ? { stopped: true } : {}),
              });
              this._refreshExplorerForAgentWrites(result.filesModified);
              if (!terminalCheckpointWritten) {
                terminalCheckpointWritten = true;
                const cancelled = stoppedByPerson;
                const status: 'completed' | 'failed' | 'cancelled' = cancelled
                  ? 'cancelled'
                  : error ? 'failed' : 'completed';
                void countTurnEnded(countedTurnKey, String(agentId), 'chat', turnOutcome(status, errorKind));
                this._runConversationCheckpoint(conversationId, () => this._conversationController.completeRuntimeTurn({
                  conversationId,
                  bindingGeneration,
                  runtimeId: agentId as AgentId,
                  turnId: conversationTurnId,
                  text: result.text ?? '',
                  status,
                  error,
                  failureKind,
                  ...(status === 'failed' && errorKind ? { errorKind } : {}),
                  ...(status === 'failed' && errorDetail ? { errorDetail } : {}),
                  appliedThinkingEffort,
                  activeDurationMs: turnActiveDurationMs(result.metrics),
                  filesModified: result.filesModified ?? [],
                  liveDeckSteps,
                  generateTitle: titleGeneration,
                }), hostConversationEnabled);
                this._applyCommentTaskTerminal(conversationId, conversationTurnId, {
                  status,
                  text: result.text ?? '',
                  error,
                  filesModified: result.filesModified ?? [],
                });
              }
              if (failureKind === 'authentication' || failureKind === 'api-key-authentication') {
                // Claude authentication is app-global. OAuth siblings may hold
                // the same stale token family, while API-key siblings retain
                // the same rejected credential. Neither may survive recovery.
                this._disposeRuntimeSessionsForAgent('claude-code');
                clearSetupCache();
                emitClaudeStatusInvalidated('authentication-failed');
              } else if (error) {
                this._disposeRuntimeSession(conversationId, agentId as AgentId);
              }
            },
            onQuestion: (question) => {
              if (!isCurrentRuntimeTurn()) return;
              this._runConversationCheckpoint(conversationId, () => this._conversationController.attentionRuntimeTurn({
                conversationId,
                bindingGeneration,
                runtimeId: agentId as AgentId,
                attentionKind: 'question',
                prompt: question.questions.map((item) => item.question).join('\n'),
              }), hostConversationEnabled);
              this._applyCommentTaskAttention(conversationId, conversationTurnId, 'question');
              this._view?.webview.postMessage({ type: 'agent-question', conversationId, agentId, question });
            },
            onCodexComplete: (result) => {
              if (!isCurrentRuntimeTurn()) return;
              // Sprint 139 (#376, E1): ChatGPT's and OpenCode's errors go through the same classifier as
              // Claude's, so the transcript, the record, comments and cards say one unwrapped sentence.
              const errorPresentation = result.error && !/cancell?ed|interrupted/i.test(result.status)
                ? presentRuntimeError(agentId as AgentId, result.error, undefined, errorHints(result.errorCode, result.errorHttpStatus))
                : undefined;
              const error = errorPresentation?.message ?? result.error;
              const errorKind = errorPresentation?.errorKind;
              const errorDetail = errorPresentation?.errorDetail;
              // The provider's own words stay in the turn's activity details, for diagnosis. They travel
              // with the result, so they never show as the running turn's live line. Words the sentence
              // already says, as they were, are not kept twice.
              const rawText = result.error?.trim();
              const rawError = errorPresentation && rawText && !error?.includes(rawText) ? result.error : undefined;
              this._view?.webview.postMessage({
                type: 'codex-result', conversationId,
                agentId,
                liveDeckSteps,
                status: result.status,
                error,
                ...(errorKind ? { errorKind } : {}),
                ...(errorDetail ? { errorDetail } : {}),
                ...(rawError ? { rawError } : {}),
              });
              this._refreshExplorerForAgentWrites(result.filesModified);
              if (!terminalCheckpointWritten) {
                terminalCheckpointWritten = true;
                const runtimeCompleted = !result.error && !/error|failed|cancelled/i.test(result.status);
                // Cancel normalisation (F24): Codex/OpenCode used to fold a
                // literal `cancelled` status into `failed`, so a stopped turn
                // read as a failure the user never caused.
                const cancelled = /cancell?ed/i.test(result.status)
                  || this._consumeCancelIntent(conversationId, conversationTurnId);
                const status: 'completed' | 'failed' | 'cancelled' = cancelled
                  ? 'cancelled'
                  : runtimeCompleted ? 'completed' : 'failed';
                void countTurnEnded(countedTurnKey, String(agentId), 'chat', turnOutcome(status, errorKind));
                this._runConversationCheckpoint(conversationId, () => this._conversationController.completeRuntimeTurn({
                  conversationId,
                  bindingGeneration,
                  runtimeId: agentId as AgentId,
                  turnId: conversationTurnId,
                  // Sprint 180 PR 5 (review of #1200): a failure the agent wrote as the turn's text isn't kept as its
                  // answer, so a restored chat shows the card alone, as the live one does
                  text: status === 'failed' && rawText && streamedResponseText.trim() === rawText ? '' : streamedResponseText,
                  status,
                  error,
                  ...(status === 'failed' && errorKind ? { errorKind } : {}),
                  ...(status === 'failed' && errorDetail ? { errorDetail } : {}),
                  appliedThinkingEffort,
                  // Sprint 155: Codex's completed file changes, OpenCode's completed edits.
                  filesModified: result.filesModified ?? [],
                  liveDeckSteps,
                  generateTitle: titleGeneration,
                }), hostConversationEnabled);
                this._applyCommentTaskTerminal(conversationId, conversationTurnId, {
                  status,
                  // G4 (Sprint 130): a task's result is the agent's last
                  // message (its conclusion), not the opening narration; the
                  // transcript above keeps the whole stream.
                  text: result.lastAgentMessage ?? streamedResponseText,
                  error,
                  filesModified: result.filesModified ?? [],
                });
                if (!runtimeCompleted) this._disposeRuntimeSession(conversationId, agentId as AgentId);
              }
            },
            onExit: () => {
              if (completing || !isCurrentRuntimeTurn()) return;
              // Codex app-server died mid-turn — finalize the turn so the webview
              // isn't stuck on "running" forever. Sprint 139 (R3): the chat, the
              // record and a restored chat say the same one sentence.
              const exitDetail = { exited: true } as const;
              const exitSentence = failureSentence({ runtimeId: agentId as AgentId, kind: 'provider', detail: exitDetail, providerSentence: '' });
              this._view?.webview.postMessage({
                type: 'codex-result', conversationId,
                agentId,
                status: 'error',
                error: exitSentence,
                errorKind: 'provider',
                errorDetail: exitDetail,
              });
              if (!terminalCheckpointWritten) {
                terminalCheckpointWritten = true;
                void countTurnEnded(countedTurnKey, String(agentId), 'chat', turnOutcome('failed', 'provider'));
                this._runConversationCheckpoint(conversationId, () => this._conversationController.completeRuntimeTurn({
                  conversationId,
                  bindingGeneration,
                  runtimeId: agentId as AgentId,
                  turnId: conversationTurnId,
                  text: '',
                  // The conversation keeps calling a runtime exit a failure; the
                  // task calls it interrupted, because that is the state that
                  // offers Retry rather than an error the user cannot act on.
                  status: 'failed',
                  error: exitSentence,
                  errorKind: 'provider',
                  errorDetail: exitDetail,
                }), hostConversationEnabled);
                this._applyCommentTaskTerminal(conversationId, conversationTurnId, {
                  status: 'interrupted',
                  interruptReason: 'runtime-exited',
                  error: 'Runtime exited unexpectedly.',
                });
              }
              this._disposeRuntimeSession(conversationId, agentId as AgentId);
            },
            onCodexPlanDelta: (delta) => {
              if (!isCurrentRuntimeTurn()) return;
              this._view?.webview.postMessage({ type: 'codex-plan-text-delta', conversationId, delta });
            },
            onCodexPlanUpdate: (explanation, plan) => {
              if (!isCurrentRuntimeTurn()) return;
              this._runConversationCheckpoint(conversationId, () => this._conversationController.attentionRuntimeTurn({
                conversationId,
                bindingGeneration,
                runtimeId: agentId as AgentId,
                attentionKind: 'plan-review',
                prompt: explanation ?? plan.map((step) => step.step).join('\n'),
              }), hostConversationEnabled);
              this._applyCommentTaskAttention(conversationId, conversationTurnId, 'plan-review');
              this._view?.webview.postMessage({ type: 'codex-plan-update', conversationId, explanation, plan });
            },
            onCodexQuestion: (requestId, questions) => {
              if (!isCurrentRuntimeTurn()) return;
              this._runConversationCheckpoint(conversationId, () => this._conversationController.attentionRuntimeTurn({
                conversationId,
                bindingGeneration,
                runtimeId: agentId as AgentId,
                attentionKind: 'question',
                prompt: questions.map((item) => item.question).join('\n'),
              }), hostConversationEnabled);
              this._applyCommentTaskAttention(conversationId, conversationTurnId, 'question');
              this._view?.webview.postMessage({ type: 'codex-question', conversationId, requestId, questions });
            },
            onRpcProgress: (_method, msg) => {
              if (!isCurrentRuntimeTurn()) return;
              this._view?.webview.postMessage({ type: 'codex-rpc-progress', conversationId, method: _method, message: msg });
            },
            // Sprint 143 (#544, R3a): the AI waits to try again; the sheet's status line counts it down.
            onRuntimeRetry: (retry) => {
              if (!isCurrentRuntimeTurn()) return;
              this._view?.webview.postMessage({ type: 'codex-retry', conversationId, ...retry });
            },
            // Codex dynamic tools: Ritemark's tool groups, run in the extension
            // host, results sent back to Codex.
            codexDynamicTools,
            onDynamicToolCall: codexDynamicTools
              ? async (toolName, args, _requestId) => {
                if (!isCurrentRuntimeTurn()) {
                  return { text: 'This agent handoff is no longer active.', success: false };
                }
                return _toolsInjector.codexToolCall(toolGroups, toolName, args, browserPage);
              }
              : undefined,
          };
          let liveDeckTurn: ReturnType<typeof trackLiveDeckTurn> | undefined;
          let completing = false;
          const afterLiveDeck = <Result extends { filesModified?: string[] }>(complete: (result: Result) => void) =>
            (result: Result) => {
              if (completing || !isCurrentRuntimeTurn()) return;
              completing = true;
              this._finishAfterLiveDeck(conversationId, liveDeckTurn, result.filesModified,
                isCurrentRuntimeTurn, steps => {
                  liveDeckSteps = steps;
                  complete(result);
                });
            };
          sessionConfig.onComplete = afterLiveDeck(sessionConfig.onComplete!);
          sessionConfig.onCodexComplete = afterLiveDeck(sessionConfig.onCodexComplete!);

          if (runtimeUnavailable) {
            sessionConfig.onContinuationState?.({
              mode: 'runtime-unavailable',
              failureCategory: 'runtime-unavailable',
            });
          }
          // A Stop while the turn was being prepared (the share wait, or any step above): nothing reached the agent yet.
          if (!stoppedBeforeStart && conversationTurnId
            && [clientConversationId, conversationId].some((id) => this._cancelIntents.has(this._cancelIntentKey(id, conversationTurnId)))) {
            stoppedBeforeStart = true;
          }
          if (stoppedBeforeStart) {
            // Stopped before it started: nothing reached the agent. It ends as a runtime's own stop does
            // (AgentRunner's 'Execution cancelled', Codex's 'interrupted'), so the sheet says Stopped. The stop is
            // recorded under the conversation's own id, where the completion looks for it.
            this._cancelIntents.delete(this._cancelIntentKey(clientConversationId, conversationTurnId));
            this._noteCancelIntent(conversationId, conversationTurnId);
            if (isClaudeCode) {
              sessionConfig.onComplete?.({ text: '', filesModified: [], metrics: { durationMs: 0, costUsd: null, model: null }, error: 'Execution cancelled' });
            } else {
              sessionConfig.onCodexComplete?.({ status: 'interrupted' });
            }
            break;
          }
          try {
            // Sprint 186 (R3): a warm session that started with another role text (or none) is released, so the
            // new text reaches the AI; the next session gets the chat so far as context.
            // Told only now, once the turn can no longer be stopped before it starts (PR 1250 review).
            if (roleTurn) {
              void this._view?.webview.postMessage({
                type: 'role/turn-context',
                conversationId,
                // Review of #1263: the step is drawn at the top of this turn
                ...(conversationTurnId ? { conversationTurnId } : {}),
                roleId: roleTurn.roleId,
                ...(roleTurn.ok
                  ? { notesCount: roleTurn.notesCount, notesTruncated: roleTurn.notesTruncated, startsWithSkills: roleTurn.startsWithSkills }
                  : { unreadable: roleTurn.reason }),
              });
            }
            const roleKey = `${conversationId}::${agentId}`;
            if (roleSessionIsStale(this._roleContextHashes.get(roleKey), roleTurn)) {
              this._disposeRuntimeSession(conversationId, agentId as AgentId);
            }
            this._roleContextHashes.set(roleKey, roleTurn?.ok ? roleTurn.contextHash : '');
            const session = await this._openRuntimeSession(conversationId, agentId as AgentId, runtime, sessionConfig);
            if (isCurrentRuntimeTurn() && hostConversationEnabled && conversationTurnId) {
              await this._queueConversationCheckpoint(conversationId, () => (
                this._conversationController.markRuntimeDispatch({
                  conversationId,
                  bindingGeneration,
                  runtimeId: agentId as AgentId,
                  turnId: conversationTurnId,
                  state: 'ambiguous',
                })
              ));
            }
            if (isCurrentRuntimeTurn()) {
              // The task is no longer waiting in the queue — it is running.
              if (commentTaskId && conversationTurnId) {
                this._forEachTaskListener((listener) => listener.applyTurnStarted(conversationId, conversationTurnId));
              }
              // Keyed by the accepted id: the first turn of a new conversation
              // replaces the sidebar's client id with a canonical one.
              // Sprint 139 (R6): the chat's own saved model, for all three AIs; a chat with none
              // saved (a new chat, or one from 2.0) compares with Claude's app-wide pick, as before.
              const modelSubstitution = this._modelSubstitutionNamed.has(conversationId)
                ? undefined
                : turnModelSubstitution(agentId as AgentId, chatSavedModel, savedClaudeModel, turnModelId);
              if (modelSubstitution) {
                this._modelSubstitutionNamed.add(conversationId);
                sessionConfig.onProgress({
                  type: 'notice',
                  message: modelSubstitutionNotice(agentId as AgentId, modelSubstitution.from, modelSubstitution.to),
                  timestamp: Date.now(),
                });
              }
              liveDeckTurn = this._startLiveDeckTurn(conversationId);
              await session.prompt({
                prompt,
                attachments: turnAttachments,
                activeFile,
                mode: codexTurnMode,
                model,
                timeoutMinutes: agentTimeout,
                thinkingEffort,
                thinkingEffortDefault: effortCapability.defaultLevel,
              });
            }
          } catch (err) {
            // Unhandled runtime error — surface it to the webview so the turn finishes
            const errMsg = err instanceof Error ? err.message : String(err);
            if (isClaudeCode) {
              sessionConfig.onComplete?.({ text: '', filesModified: [], metrics: { durationMs: 0, costUsd: null, model: null }, error: errMsg });
            } else {
              sessionConfig.onCodexComplete?.({ status: 'error', error: errMsg });
            }
          }
          break;
        }

        case 'agent-stop-task': {
          // Sprint 128 (R7): stop one background task. The SDK answers with a
          // `stopped` task notification, which updates the card.
          const taskId = typeof message.taskId === 'string' ? message.taskId : '';
          const cardId = typeof message.cardId === 'string' ? message.cardId : taskId;
          const session = this._findRuntimeSession(message.conversationId, 'claude-code');
          try {
            if (!taskId || !session?.stopBackgroundTask) throw new Error('no session');
            await session.stopBackgroundTask(taskId);
          } catch {
            this._view?.webview.postMessage({
              type: 'agent-task-progress',
              conversationId: message.conversationId,
              agentId: 'claude-code',
              progress: { type: 'subagent_update', message: "Couldn't stop this task", subagentId: cardId, taskId, subagentStatus: 'running', timestamp: Date.now() },
            });
          }
          break;
        }

        case 'agent-cancel': {
          // Cancels ONLY the named conversation; sibling conversations keep running.
          // Sprint 117 (F24): remember the intent first. Claude answers a cancel
          // with an ordinary, error-free result, so without this the turn was
          // recorded as `completed` and a cancelled comment task claimed success.
          this._noteCancelIntent(
            message.conversationId,
            typeof message.conversationTurnId === 'string' ? message.conversationTurnId : undefined,
          );
          // A turn still waiting for the share question's answer ends before it starts (Sprint 136).
          this._shareWaits.get(message.conversationId)?.();
          const session = this._findRuntimeSession(message.conversationId, message.agentId as AgentId);
          await session?.cancel();
          break;
        }

        case 'agent-answer-question': {
          traceClaude('webview->extension', 'agent-answer-question', { toolUseId: message.toolUseId });
          const session = this._findRuntimeSession(message.conversationId, 'claude-code');
          (session as import('../agent/ClaudeCodeRuntime').ClaudeCodeSession | undefined)
            ?.answerQuestion(message.toolUseId, message.answers || {});
          this._applyTaskResumed(message.conversationId);
          break;
        }

        case 'agent-approve': {
          const { requestId, approved, alwaysAllow, agentId: approveAgentId } = message;
          this._approvalGate.respond(requestId, approved === true, alwaysAllow === true);
          this._applyTaskResumed(message.conversationId);
          // Sprint 162 PR 5: a Ritemark tool's own approval is the host's alone; the runtime never asked for it
          if (approveAgentId && !(typeof requestId === 'string' && requestId.startsWith('ritemark-tool-'))) {
            const session = this._findRuntimeSession(message.conversationId, approveAgentId as AgentId);
            // Sprint 103 R2: optional feedback rides plan rejections ("Keep planning").
            session?.respondToApproval(
              requestId,
              approved === true,
              alwaysAllow === true,
              typeof message.feedback === 'string' ? message.feedback : undefined,
            );
          }
          break;
        }

        case 'agent-setup:install':
          this._handleClaudeInstall();
          break;

        case 'agent-setup:login':
          this._handleClaudeLogin();
          break;

        case 'agent-setup:apikey':
          openAnthropicKeySettings();
          break;

        case 'agent-setup:open-git-download':
          await vscode.env.openExternal(vscode.Uri.parse('https://git-scm.com/download/win'));
          break;

        case 'agent-setup:open-node-download':
          await vscode.env.openExternal(vscode.Uri.parse('https://nodejs.org/en/download'));
          break;

        // Sprint 139 (R5): a limit card's billing page. Only a page on a trusted link domain opens, so it
        // opens with no question first (audit A3); the webview names the provider, never a URL.
        case 'turn-failure/open-billing': {
          const url = typeof message.provider === 'string' ? trustedBillingUrl(message.provider) : undefined;
          if (url) await vscode.env.openExternal(vscode.Uri.parse(url));
          break;
        }

        // Sprint 180 PR 5 (R7): a Gemini card's page of Google's own (plans, appeal, verification), google.com only.
        // It isn't a trusted link domain, so VS Code asks before opening it (the Experience lead: that is fine).
        case 'turn-failure/open-link':
          if (isGoogleLink(message.url)) await vscode.env.openExternal(vscode.Uri.parse(message.url));
          break;

        // Sprint 180 PR 5: Gemini's signed-out card: Settings at Gemini, starting its sign-in (the notice first)
        case 'turn-failure/gemini-sign-in':
          await vscode.commands.executeCommand('ritemark.aiSettings', 'gemini-sign-in');
          break;

        // Sprint 180 PR 6: "Almost there!"'s Gemini card, waiting: stop waiting for the sign-in (the window's one GeminiAuth)
        case 'gemini:cancelSignIn':
          geminiAuth().cancelSignIn();
          break;

        case 'agent-setup:check':
          clearSetupCache();
          // The invalidation listener is the single refresh owner. Calling the
          // probe here as well would create two revisions and duplicate CLI /
          // keychain work for one user action.
          emitClaudeStatusInvalidated('status-refresh');
          break;

        case 'agent:status/recheck':
          if (isAgentId(message.runtimeId)) {
            void this._sendRuntimeStatus(message.runtimeId);
          }
          break;

        // ── Onboarding wizard messages ──

        case 'onboarding:install-git':
          installGit(await checkWingetAvailable());
          break;

        case 'onboarding:install-node':
          installNode(await checkWingetAvailable());
          break;

        case 'onboarding:install-claude':
          this._handleOnboardingClaudeInstall();
          break;

        case 'onboarding:install-codex':
          installCodexCli();
          break;

        case 'onboarding:recheck': {
          clearSetupCache();
          // The invalidation handler performs one Claude probe and reuses that
          // result when rebuilding onboarding status.
          emitClaudeStatusInvalidated('status-refresh');
          // #1286: Re-check asks Gemini again too; its card says "Re-check" after "Get Google's agent"
          askGeminiAgain();
          break;
        }

        // Sprint 160 (#696): a sign-in card's Cancel on the sheet
        case 'onboarding:cancel-sign-in': {
          const request = decodeSheetSignInRequest(message);
          if (request) await this._cancelSheetSignIn(request.ai);
          break;
        }

        // Sprint 160 (#696): a sign-in card's "Open the page again" on the sheet
        case 'onboarding:reopen-sign-in': {
          const request = decodeSheetSignInRequest(message);
          if (request) await this._reopenSheetSignIn(request.ai);
          break;
        }

        case 'agent-setup:dismiss-welcome':
          vscode.workspace.getConfiguration('ritemark.ai').update('hasSeenClaudeWelcome', true, vscode.ConfigurationTarget.Global);
          break;

        case 'connectivity:recheck':
          await forceConnectivityCheck();
          this._sendConnectivityStatus();
          break;

        // Codex messages
        case 'codex:login':
          await this._handleCodexLogin();
          break;

        case 'codex:logout':
          await this._handleCodexLogout();
          break;

        case 'codex:refreshStatus':
          // The invalidation listener owns the refresh and latest-wins revision.
          emitCodexStatusInvalidated('status-refresh');
          break;

        case 'codex:repair':
          emitCodexStatusInvalidated('repair-started');
          await this._openCodexRepairTerminal();
          break;

        case 'codex:reloadWindow':
          await vscode.commands.executeCommand('workbench.action.reloadWindow');
          break;

        case 'codex:openSettings':
          await vscode.commands.executeCommand('ritemark.aiSettings');
          break;

        case 'codex-answer-question': {
          traceCodex('webview->extension', 'codex-answer-question', { requestId: message.requestId });
          const session = this._findRuntimeSession(message.conversationId, 'codex');
          (session as import('../codex/CodexRuntime').CodexSession | undefined)
            ?.answerQuestion(message.requestId, message.answers || {});
          this._applyTaskResumed(message.conversationId);
          break;
        }

        case 'conversation:reset':
          traceCodex('webview->extension', 'conversation:reset', { conversationId: message.conversationId });
          // Scoped to the named conversation. The webview sends this only when a
          // conversation is genuinely thrown away (clear / close / delete), never
          // on a switch — see webview store `resetProviderSession`.
          this._disposeRuntimeSessions(message.conversationId ?? DEFAULT_CONVERSATION_ID);
          break;

        // Sprint 155 (PR 2): the person clicked (or pressed) the head's document icon. The host looks the chat's
        // document up again itself, so only a file that exists now, and that this chat changed, comes forward.
        case 'chat-document:bring-forward':
          if (typeof message.conversationId === 'string') await this._bringChatDocumentForward(message.conversationId);
          break;

        // Sprint 76 R3a: return provider-configured booleans (never key values)
        // for the webview model-picker filter + setup prompt.
        case 'acp-get-providers':
          await this._sendAcpProviders();
          break;
      }
    });

    // Listen for API key changes
    apiKeyChanged.event(({ hasKey }) => {
      this._view?.webview.postMessage({ type: 'ai-key-status', hasKey });
    });

    // Listen for connectivity changes
    connectivityChanged.event(({ isOnline: online }) => {
      this._view?.webview.postMessage({ type: 'connectivity-status', isOnline: online });
    });

    // Listen for chat font size changes
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('ritemark.chat.fontSize')) {
        this._sendChatFontSize();
      }
      // #1286: a new path to agy in Settings is looked at now, not at the next window
      if (geminiPathChanged(e)) askGeminiAgain();
    });

    // Track active tab changes to update context chip in webview
    vscode.window.tabGroups.onDidChangeTabs(() => {
      this._sendActiveFile();
      void this._sendActiveBrowserContext();
    });
    // #485: the chip follows the document in front of the active desk, and a
    // file closed, renamed or deleted (also from outside Ritemark) leaves it.
    // #477: a card's title edit renames its chip. One debounced send, so a
    // checkout that deletes a thousand files sends one message, not a thousand.
    const deleteWatcher = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
    const activeFileListeners = [
      deleteWatcher,
      // Sprint 155 (PR 2): a file event clears the chats' cached real paths (`_chatRealPaths`) first
      deleteWatcher.onDidDelete(() => { this._chatRealPaths.clear(); this._scheduleActiveFile(); }),
      // Codex (#682): a file made again on disk (git, a terminal, an agent's command) never fires
      // `onDidCreateFiles`; only the misses are forgotten, and the send is debounced
      deleteWatcher.onDidCreate(() => { this._chatRealPaths.forgetMissing(); this._scheduleChatDocuments(); }),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this._scheduleActiveFile()),
      vscode.workspace.onDidDeleteFiles(() => { this._chatRealPaths.clear(); this._scheduleActiveFile(); }),
      vscode.workspace.onDidRenameFiles(() => { this._chatRealPaths.clear(); this._scheduleActiveFile(); }),
      // Sprint 155 (PR 2): a file made again can be a chat's document again; the icon's image follows the theme, and
      // its language follows the installed extensions
      vscode.workspace.onDidCreateFiles(() => { this._chatRealPaths.clear(); this._scheduleChatDocuments(); }),
      vscode.window.onDidChangeActiveColorTheme(() => this._scheduleChatDocuments()),
      vscode.extensions.onDidChange(() => { this._languageLookup = undefined; this._scheduleChatDocuments(); }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        const activeInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        const activeUri = activeInput && typeof activeInput === 'object' && 'uri' in activeInput
          ? (activeInput as { uri: vscode.Uri }).uri.toString()
          : undefined;
        if (event.contentChanges.length > 0 && event.document.uri.toString() === activeUri) this._scheduleActiveFile();
      }),
    ];

    // Browser annotation mode is toggled by a workbench BrowserView action, not
    // by the extension webview. Poll lightweight metadata while the AI sidebar
    // is visible so the composer chip reflects browser/menu changes without
    // requiring a tab switch. Polling stops when the sidebar hides or disposes.
    webviewView.onDidChangeVisibility(() => {
      if (this._isCurrentSidebarView(webviewView.webview, viewGeneration)) this._flushLandingChat();
      this._refreshBrowserContextPolling();
      this._markInFrontRead();
      // Sprint 127 R5 (S27): a long-idle sidebar checks the model feed on show.
      if (webviewView.visible) modelCatalog.pollFeedIfStale();
    });
    webviewView.onDidDispose(() => {
      phone?.dispose();
      void composerSignIn?.dispose();
      composerSignIn = undefined;
      dictationRouting?.dispose(webviewView.webview);
      if (this._endViewResolve?.generation === viewGeneration) this._endViewResolve.end();
      for (const listener of activeFileListeners) listener.dispose();
      if (this._activeFileTimer) {
        clearTimeout(this._activeFileTimer);
        this._activeFileTimer = undefined;
      }
      if (this._browserContextPoll) {
        clearInterval(this._browserContextPoll);
        this._browserContextPoll = null;
      }
      // The question this sheet showed is gone with it: a turn waiting on it goes on without the page (Sprint 136).
      if (this._isCurrentSidebarView(webviewView.webview, viewGeneration)) BrowserContextStore.instance.sheetReloaded();
      if (this._isCurrentSidebarView(webviewView.webview, viewGeneration)) {
        this._view = undefined;
        this._sidebarReady = false;
        this._hydratedViewGeneration = 0;
        this._legacySidebarViewGeneration = 0;
        // A disposed sidebar has no open conversation. Remembering the last one
        // would bind a comment task to a destination nobody is looking at.
        this._activeConversationId = null;
        this._setOpenChatReport(null);
      }
    });
    this._refreshBrowserContextPolling();
    return resolved;
  }

  /**
   * Send current selection and document content from active editor.
   *
   * The editor webview supplies contextBefore/contextAfter (~80 chars
   * each side) on the selection itself; we pass them straight through.
   * The AI sidebar uses them to build an unambiguous fingerprint of the
   * selection's location for apply_patch, which is more robust than
   * line numbers (TipTap's from/to are ProseMirror positions that don't
   * map cleanly to source offsets — Jarmo, 2026-05-07: line numbers
   * pointed Codex to the wrong "runtime" occurrence in frontmatter).
   */
  public sendSelection(selection: EditorSelection, documentContent: string) {
    this._currentSelection = selection;
    this._documentContent = documentContent;
    const activeFile = this._getActiveFileContext();
    this._view?.webview.postMessage({
      type: 'selection-update',
      selection,
      activeFilePath: activeFile?.path,
      activeFileLabel: activeFile?.label ?? null,
      activeSlide: activeFile?.slide ?? null,
    });
  }

  public show() {
    if (this._view) {
      this._view.show(true);
    }
  }

  /**
   * Reveal the sidebar and open the report window (Sprint 126, RQ1).
   *
   * Both entry points land here — the status bar item and the AI Information
   * dialog — so there is one window with one implementation. If the webview is
   * not listening yet, the request is held and flushed on `sidebar/ready`.
   */
  public async openReportWindow(): Promise<void> {
    await vscode.commands.executeCommand('ritemark.unifiedView.focus');
    this._view?.show(true);
    if (this._view && this._sidebarReady) {
      void this._view.webview.postMessage(this._reportOpenMessage());
      return;
    }
    this._pendingOpenReport = true;
  }

  /**
   * The welcome's landing (Sprint 133, R6): open the AI's sheet on a new chat
   * with this runtime, its message box reading "Ask Claude about this project".
   * A status bar click uses the same route with the standard composer placeholder.
   * Held until the sidebar's page is ready, like the report window.
   */
  public async openLandingChat(runtimeId: AgentId, placeholder?: string): Promise<void> {
    this._pendingLandingChat = placeholder === undefined
      ? { runtimeId, fromStatus: true }
      : { runtimeId, placeholder };
    await vscode.commands.executeCommand('ritemark.unifiedView.focus');
    this._flushLandingChat();
  }

  private _flushLandingChat(): void {
    if (!this._view?.visible || !this._sidebarReady || !this._pendingLandingChat) return;
    const landing = this._pendingLandingChat;
    this._pendingLandingChat = null;
    void this._view.webview.postMessage({ type: 'landing:new-chat', ...landing });
  }

  /**
   * Sprint 140 (R5): open a visible chat with this request in this AI, in front on the AI's sheet: sent at once as
   * the person's own first message, or waiting in the message box with the cursor at its end. The sheet reuses a
   * blank chat. Held until the sidebar's page is ready, like the landing. Sprint 139's refusal card reuses it.
   */
  public async startChat(request: ChatStartRequest): Promise<void> {
    await vscode.commands.executeCommand('ritemark.unifiedView.focus');
    this._view?.show(false);
    if (this._view && this._sidebarReady) {
      void this._view.webview.postMessage({ type: 'chat/start', ...request });
      return;
    }
    this._pendingChatStart = request;
  }

  /** Sprint 140 (R6, R15): hear each turn the host accepts from the sheet. */
  public onTurnAccepted(listener: (turn: AcceptedTurn) => void): vscode.Disposable {
    this._turnListeners.push(listener);
    return { dispose: () => this._turnListeners.splice(this._turnListeners.indexOf(listener), 1) };
  }

  /** Sprint 140 (R6, R15): hear what the sheet says a chat was started or filled from. */
  public onChatOrigin(listener: (origin: ChatOrigin) => void): vscode.Disposable {
    this._originListeners.push(listener);
    return { dispose: () => this._originListeners.splice(this._originListeners.indexOf(listener), 1) };
  }

  /**
   * Sprint 140 (R8): the empty sheet's starting place and whether About this project exists. Sprint 183 PR 8: and the
   * ready request while it is due, offered first.
   */
  public setStartingPlace(places: StartingPlacesByAgent, hasAbout: boolean, readyRequest: StartingReadyRequest | null = null): void {
    const previous = this._startingPlace;
    if (previous?.hasAbout === hasAbout &&
        previous.places['claude-code'] === places['claude-code'] &&
        previous.places.codex === places.codex &&
        previous.places.opencode === places.opencode &&
        previous.places.gemini === places.gemini &&
        previous.readyRequest?.kind === readyRequest?.kind &&
        previous.readyRequest?.text === readyRequest?.text) return;
    this._startingPlace = { places, hasAbout, readyRequest };
    if (this._view && this._sidebarReady) void this._view.webview.postMessage({ type: 'starting-place', ...this._startingPlace });
  }

  /**
   * Sprint 140 (R12): the AI's last answer in the chat open on the sheet, from its durable record, the same for all
   * three AIs; null when the chat has none.
   */
  public async lastAnswerOfOpenChat(): Promise<{ title: string; text: string } | null> {
    const conversationId = this._activeConversationId;
    return conversationId ? this.answerOfConversation(conversationId) : null;
  }

  public async answerOfTurn({ conversationId, turnId }: FeedbackTurnRef): Promise<{ title: string; text: string } | null> {
    try {
      const record = await this._readConversationForFeedback(conversationId);
      const answer = findCompletedAnswer(record, turnId);
      return answer ? { title: record.title, text: answer.content } : null;
    } catch {
      return null;
    }
  }

  private async _sendAnswerReactions(conversationId: string, target: { webview: vscode.Webview; generation: number }): Promise<void> {
    const generation = ++this._answerReactionSnapshotGeneration;
    const snapshot = await this._answerFeedback.snapshot(conversationId);
    if (snapshot && generation === this._answerReactionSnapshotGeneration) {
      await this._postCurrentSidebarMessage(target, snapshot, 'feedback');
    }
  }

  private async _readConversationForFeedback(conversationId: string): Promise<ConversationRecordV1> {
    await this._turnsLeftByRestart;
    // The Done row can reach the webview while the turn's checkpoint is still writing.
    await this._conversationCheckpointQueues.get(conversationId)?.catch(() => undefined);
    return this._conversationController.runtimeConversation(conversationId);
  }

  private async answerOfConversation(conversationId: string): Promise<{ title: string; text: string } | null> {
    try {
      const record = await this._conversationController.runtimeConversation(conversationId);
      for (let index = record.events.length - 1; index >= 0; index -= 1) {
        const event = record.events[index];
        if (event.kind === 'assistant-message' && event.terminalStatus === 'completed' && event.content.trim()) {
          return { title: record.title, text: event.content };
        }
      }
    } catch {
      // No record for it (a blank chat, the legacy store): no last answer.
    }
    return null;
  }

  /** Sprint 140 (R15): a turn is running in this window, so a new file is the AI's work. */
  public hasWorkingTurn(): boolean {
    return this._activeConversationTurnIds.size > 0;
  }

  /**
   * Home's Waiting for you (Sprint 134, R4): open a chat on the AI's sheet,
   * which reads it. Held until the sidebar's page is ready, like the landing.
   * Search (Sprint 148, R8) passes the matching message's turn, which the sheet
   * scrolls into view, and keeps the keyboard in its results.
   */
  public async openConversation(
    conversationId: string,
    reveal: { turnId?: string | null; preserveFocus?: boolean } = {},
  ): Promise<void> {
    await vscode.commands.executeCommand('ritemark.unifiedView.focus', ...(reveal.preserveFocus ? [{ preserveFocus: true }] : []));
    const turnId = reveal.turnId ?? null;
    if (this._view && this._sidebarReady) {
      void this._view.webview.postMessage({ type: 'conversation/select', conversationId, ...(turnId ? { turnId } : {}) });
      return;
    }
    this._pendingSelectConversation = conversationId;
    this._pendingSelectTurnId = turnId;
  }

  /**
   * Switching projects (Sprint 134, R9): the chats with a turn running in this
   * window, a turn that waits on the person included, with their AI.
   */
  public workingChats(): { conversationId: string; runtimeId: AgentId | null }[] {
    return [...this._activeConversationTurnIds.keys()].map((conversationId) => ({
      conversationId,
      runtimeId: [...(this._runtimeSessions.get(conversationId)?.keys() ?? [])][0] ?? null,
    }));
  }

  /**
   * Switch and stop (Sprint 134, R9): stop every working chat as Stop does, so
   * each turn is recorded as stopped by the person, then wait for the turns to
   * end, up to `timeoutMs`. A turn still running then is left to the reload.
   */
  public async stopWorkingChats(timeoutMs = 3000): Promise<void> {
    const working = [...this._activeConversationTurnIds.keys()];
    for (const conversationId of working) {
      this._noteCancelIntent(conversationId);
      // A turn still waiting for the share question's answer ends before it starts (Sprint 136).
      this._shareWaits.get(conversationId)?.();
      for (const session of this._runtimeSessions.get(conversationId)?.values() ?? []) {
        await session.cancel().catch((error: unknown) => console.warn('[Projects] Could not stop a chat before switching:', error));
      }
    }
    const deadline = Date.now() + timeoutMs;
    while (working.some((id) => this._activeConversationTurnIds.has(id)) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /**
   * ChatGPT's sign-in, started from the welcome (Sprint 133, R3): the same
   * Codex runtime and polling as the sidebar's own Sign in, so the landing's
   * chat runs on the account that was just signed in. `onStatus` hears every
   * poll; it returns the page to open, or null when Codex cannot start.
   */
  public async startCodexSignIn(onStatus: (state: CodexSidebarStatus['state']) => void, onEnd?: (end: LoginPollEnd) => void): Promise<string | null> {
    await this._codexRestart;
    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    const status = await rt.getCodexSidebarStatus();
    if (status.state === 'broken-install' || status.state === 'disabled') return null;
    rt.setLoginInProgress(true);
    this._postCodexSidebarStatus({ ...status, state: 'auth-in-progress', error: null });
    // The sheet's own poll callback, which its `login-started` listener restarts
    rt.startLoginPolling((next) => this._postCodexSidebarStatus(next));
    try {
      const authUrl = await rt.beginLogin(status.state === 'ready' && status.authMethod === 'chatgpt');
      // The caller hears every poll until the sign-in stops, through that restart too, and how it ended (Sprint 156,
      // #694); registered once the login has started, so a login that couldn't start ends only by its throw
      rt.listenToLoginPoll((next) => onStatus(next.state), onEnd);
      emitCodexStatusInvalidated('login-started');
      return authUrl;
    } catch (error) {
      rt.stopLoginPolling();
      rt.setLoginInProgress(false);
      this._postCodexSidebarStatus(await rt.getCodexSidebarStatus());
      throw error;
    }
  }

  /**
   * Stop a ChatGPT sign-in the welcome started: the polling, and Codex's local listener (the bundled Codex has no
   * call that cancels a login, so its app-server is stopped when no conversation uses it).
   */
  public async stopCodexSignIn(): Promise<void> {
    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    rt.stopLoginPolling();
    rt.setLoginInProgress(false);
    rt.stopLoginServer();
    this._postCodexSidebarStatus(await rt.getCodexSidebarStatus());
  }

  /** Whether ChatGPT's sign-in works as a turn will use it (the welcome's check, Sprint 133). */
  public async verifyCodexSignIn(): Promise<boolean> {
    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    return rt.verifySignIn();
  }

  private async _readCodexSignInReadiness(afterLogin: boolean): Promise<boolean> {
    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    const last = this._readinessHub.last('codex');
    if (afterLogin && last?.usable && last.how === 'plan') rt.completePendingBrowserLogin();

    // A read can announce ready from the old server just as login-finished arrives. Repeat it on the new server.
    let restart = this._codexRestart;
    while (true) {
      await restart;
      const readiness = await this._readinessHub.read('codex');
      if (readiness.how === 'plan' && readiness.usable) rt.completePendingBrowserLogin();
      if (this._codexRestart === restart) return readiness.usable && (!afterLogin || readiness.how === 'plan');
      restart = this._codexRestart;
    }
  }

  // ── Sprint 160 (#696): the sheet's sign-in cards ("Almost there!") ──
  //
  // A card's state is its AI's availability, as everywhere. Beyond it the card needs two things only the host knows:
  // whether the running sign-in's page is known (its "Open the page again"), and its line (why the last sign-in ended,
  // or that the page didn't open). The sheet follows each sign-in from its start, wherever it started, for both.

  /** The running sign-in's page, from its owner: the shared Claude login, or ChatGPT's pending login. */
  private _sheetSignInPage(ai: SheetSignInAi): string | null {
    return ai === 'claude' ? claudeLoginPage() : (this._runtimeRegistry.get('codex') as CodexRuntime).signInPage();
  }

  private _postSheetSignIn(ai: SheetSignInAi): void {
    const message: SheetSignInMessage = {
      type: 'onboarding:sign-in',
      ai,
      page: this._sheetSignInPage(ai) !== null,
      line: this._sheetSignInLines[ai],
    };
    void this._view?.webview.postMessage(message);
  }

  /** A card's line, set where the sheet learns it (a sign-in that couldn't start, ended, or whose page didn't open). */
  private _setSheetSignInLine(ai: SheetSignInAi, line: SheetSignInLine | null): void {
    this._sheetSignInLines[ai] = line;
    this._postSheetSignIn(ai);
  }

  /**
   * A sign-in started (here, on Home, in the welcome or in Settings): the card follows it once, to hear its page and
   * how it ended. A new sign-in clears the last one's line. A Claude login that ended before it could be followed (it
   * couldn't start) is left to its starter, which said so.
   */
  private _followSheetSignIn(ai: SheetSignInAi): void {
    if (!this._sheetSignInFollowed[ai]) {
      const ended = (line: SheetSignInLine | null) => {
        this._sheetSignInFollowed[ai] = false;
        this._setSheetSignInLine(ai, line);
      };
      if (ai === 'claude') {
        this._sheetSignInFollowed.claude = followClaudeLogin({
          onUrl: () => this._postSheetSignIn('claude'),
          onComplete: () => ended(null),
          onError: () => ended('failed'),
          onTimeout: () => ended('timed-out'),
          onCancel: () => ended(null),
        });
      } else if (isEnabled('codex-integration')) {
        // ChatGPT's poll ends with its login: ready, a failed login, the give-up after 2 minutes, or a stop
        const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
        const pageOpened = rt.signInPage() !== null;
        this._sheetSignInFollowed.chatgpt = true;
        rt.listenToLoginPoll(() => {}, (end) => ended(sheetLineForCodexPollEnd(end, pageOpened)));
      }
      if (!this._sheetSignInFollowed[ai]) return;
    }
    this._setSheetSignInLine(ai, null);
  }

  /**
   * The card's Cancel runs Home's: the shared owner's `cancelClaudeLogin`, or `stopCodexSignIn`. Like Home's, it
   * settles quietly: the sheet's own sign-in (`_handleClaudeLogin`) doesn't report it as "cancelled".
   */
  private async _cancelSheetSignIn(ai: SheetSignInAi): Promise<void> {
    if (ai === 'claude') {
      let cancelled: boolean;
      this._sheetCancelsClaudeLogin = true;
      try {
        cancelled = await this.signIn.cancel('claude-code') || cancelClaudeLogin();
      } finally {
        this._sheetCancelsClaudeLogin = false;
      }
      if (!cancelled) {
        // No login ran: the card was waiting on an old answer; read Claude again
        clearSetupCache();
        emitClaudeStatusInvalidated('status-refresh');
      }
    } else {
      if (!await this.signIn.cancel('codex')) {
        await this.stopCodexSignIn().catch((error: unknown) => console.warn('[ritemark] Could not stop the ChatGPT sign-in:', error));
      }
    }
    this._setSheetSignInLine(ai, null);
  }

  /**
   * "Open the page again" opens the running sign-in's page, as Home's and the welcome's do. Never silent: with no page,
   * or a page that didn't open, the card says so under its row while it waits (`homeReopenNotOpened`).
   */
  private async _reopenSheetSignIn(ai: SheetSignInAi): Promise<void> {
    const page = this._sheetSignInPage(ai);
    const opened = page
      ? await Promise.resolve(vscode.env.openExternal(vscode.Uri.parse(page))).catch(() => false)
      : false;
    // The sign-in ended (or another began) while its page was opening: its end has said what to show
    if (page && this._sheetSignInPage(ai) !== page) return;
    this._setSheetSignInLine(ai, opened ? null : 'not-opened');
  }

  /**
   * The only context a report carries (Sprint 126, RQ5). Built here because
   * the webview has no other source for the app version or the platform — and
   * deliberately nothing else, so there is nothing for the builder to strip.
   */
  private _reportOpenMessage(): { type: string; appVersion: string; platform: string; occurredAt: string } {
    return {
      type: 'report/open',
      appVersion: getCurrentAppVersion(),
      platform: process.platform,
      occurredAt: new Date().toISOString(),
    };
  }

  // ── Comment tasks (Sprint 117) ─────────────────────────────────────────────
  //
  // The provider owns none of the task logic. It supplies the four facts only
  // the sidebar side of the host knows — which conversation is open, whether a
  // runtime can accept a turn, the frozen per-turn settings, and the queue
  // handshake — and forwards runtime lifecycle facts back. Everything else
  // lives in `CommentTaskController`.

  public attachCommentTaskController(controller: CommentTaskController): void {
    this.attachTaskListener(controller);
  }

  /** Sprint 130 (G1): another task kind (the task board) hears turn events too. */
  public attachTaskListener(listener: AgentTaskListener): void {
    if (!this._taskListeners.includes(listener)) this._taskListeners.push(listener);
  }

  private _forEachTaskListener(apply: (listener: AgentTaskListener) => Promise<void> | void): void {
    for (const listener of this._taskListeners) {
      try {
        void Promise.resolve(apply(listener)).catch((error) => console.warn('[tasks] listener failed', error));
      } catch (error) {
        console.warn('[tasks] listener failed', error);
      }
    }
  }

  /** The dependencies `extension.ts` composes the controller from. */
  public commentTaskHostDependencies(): Pick<
    CommentTaskControllerDependencies,
    | 'areDurableConversationsEnabled'
    | 'resolveOpenConversation'
    | 'routingFacts'
    | 'openConversationId'
    | 'conversationDestination'
    | 'canAttach'
    | 'notifySent'
    | 'setConversationTitle'
    | 'checkAvailability'
    | 'runtimeSettings'
    | 'enqueue'
    | 'revealConversation'
    | 'cancelTurn'
    | 'conversationTitle'
    | 'roleFor'
    | 'roleConversation'
    | 'chosenRuntime'
  > {
    return {
      areDurableConversationsEnabled: async () => (
        (await this._conversationController.currentRolloutMode()) !== 'legacy'
      ),
      resolveOpenConversation: (runtimeId) => this._resolveOpenConversation(runtimeId),
      // Sprint 155: a comment's task goes to its document's chat (the three rules).
      routingFacts: (document) => this._commentTaskRoutingFacts(document.uri),
      openConversationId: () => this._activeConversationId,
      conversationDestination: (conversationId) => this._conversationDestination(conversationId),
      canAttach: (conversationId) => this._canAttachRuntime(conversationId),
      notifySent: (text) => { void showBriefToast(text); },
      setConversationTitle: (conversationId, title) => this._setConversationTitle(conversationId, title),
      checkAvailability: (runtimeId) => this._checkRuntimeAvailability(runtimeId as AgentId),
      // Sprint 186 R8: `@writer` in a comment runs on Writer's AI (or the AI last chosen) in Writer's own chat.
      roleFor: (roleId) => {
        const root = this._roleProjectRoot();
        const entry = root ? readRole(root, roleId) : null;
        if (!entry?.ok) return null;
        return roleChoice(entry) ?? null;
      },
      chosenRuntime: () => chosenAI(),
      roleConversation: async (roleId) => {
        const latest = await this._conversationController.latestFreeRoleChat(roleId);
        if (!latest) return null;
        const destination = await this._conversationDestination(latest.conversationId);
        return {
          conversationId: latest.conversationId,
          bindingGeneration: latest.bindingGeneration,
          title: latest.title,
          created: false,
          runtimeId: destination?.runtimeId ?? null,
          isOpen: latest.conversationId === this._activeConversationId,
        };
      },
      runtimeSettings: (conversationId, runtimeId, runsOn) => (
        this._commentTaskRuntimeSettings(conversationId, runtimeId, runsOn)
      ),
      // Sprint 155: the card's path — the sheet is shown without focus, and its
      // open chat never changes; the task may go to a chat that isn't open.
      enqueue: (enqueueMessage) => this._enqueueCardTask(enqueueMessage),
      revealConversation: (conversationId) => this._revealConversation(conversationId),
      cancelTurn: (conversationId, conversationTurnId) => this._cancelCommentTaskTurn(conversationId, conversationTurnId),
      // A conversation created for a comment task starts untitled and is named
      // by the store once the agent answers. Reading it back keeps the comment
      // from saying "New conversation" forever.
      conversationTitle: async (conversationId) => {
        try {
          const record = await this._conversationController.runtimeConversation(conversationId);
          return record.title || null;
        } catch {
          return null;
        }
      },
    };
  }

  /**
   * Sprint 130 (W6): what a one-shot call such as idea review runs with for an
   * agent — the project folder, the model this sidebar would start it on and
   * the same keys. Claude: the selected model; Codex: its default; OpenCode
   * (which has no default): the first model a saved key opens, in the
   * sidebar's provider order.
   */
  public async oneShotSettings(runtimeId: AgentId): Promise<OneShotSettings> {
    const workspacePath = this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
    const byokKeys = await this._readByokKeys();
    const byokEnv = buildByokEnv(byokKeys);
    if (runtimeId === 'claude-code') {
      const model = this._reconciledClaudeModel();
      const claudeModelDeclaration = modelCatalog.getClaudeSessionDeclaration(model);
      const anthropicApiKey = claudeApiKey((await getSetupStatus()).authMethod, byokKeys.anthropic);
      return {
        workspacePath,
        model,
        byokEnv,
        ...(anthropicApiKey ? { anthropicApiKey } : {}),
        ...(claudeModelDeclaration ? { claudeModelDeclaration } : {}),
      };
    }
    if (runtimeId === 'codex') return { workspacePath, model: modelCatalog.getDefault('codex', 'codex'), byokEnv };
    const flags = byokProviderFlags(byokKeys);
    const models = modelCatalog.getByokProviderModels();
    const provider = (['google', 'openai', 'anthropic', 'openrouter'] as const).find((id) => flags[id] && models[id]?.length);
    return { workspacePath, byokEnv, ...(provider ? { model: `${provider}/${models[provider][0].id}` } : {}) };
  }

  /**
   * Sprint 130: what the task board's handoff ledger needs from the sidebar
   * side of the host. A card runs in its own conversation (a new one on its
   * first handoff), never the open one, and a handoff never takes focus.
   */
  public cardTaskHostDependencies(): CardTaskSidebar {
    return {
      areDurableConversationsEnabled: async () => (
        (await this._conversationController.currentRolloutMode()) !== 'legacy'
      ),
      runtimeSettings: (runtimeId, runsOn) => this._commentTaskRuntimeSettings('', runtimeId, runsOn),
      enqueue: (message) => this._enqueueCardTask(message),
      dropQueued: async (taskId) => {
        await this._view?.webview.postMessage({ type: 'comment-task/drop', taskId });
      },
      canAttach: (conversationId) => this._canAttachRuntime(conversationId),
      revealConversation: (conversationId) => this._revealConversation(conversationId),
      cancelTurn: (conversationId, conversationTurnId) => this._cancelCommentTaskTurn(conversationId, conversationTurnId),
      conversationExists: async (conversationId) => {
        try {
          await this._conversationController.runtimeConversation(conversationId);
          return true;
        } catch {
          return false;
        }
      },
      conversationTitle: async (conversationId) => {
        try {
          return (await this._conversationController.runtimeConversation(conversationId)).title || null;
        } catch {
          return null;
        }
      },
      setConversationTitle: (conversationId, title) => this._setConversationTitle(conversationId, title),
    };
  }

  /** A chat's title, as a rename sets it (a card's chat, a comment's new chat). */
  private async _setConversationTitle(conversationId: string, title: string): Promise<void> {
    const record = await this._conversationController.runtimeConversation(conversationId);
    if (record.title === title) return;
    await this._conversationController.handle({
      type: 'conversation/rename',
      requestId: `card-title-${Date.now().toString(36)}`,
      conversationId,
      bindingGeneration: record.bindingGeneration,
      title,
    });
  }

  /**
   * Sprint 155: what the comment task's three rules read — this project's chats
   * and the files each one changed (from the index), compared as real paths, and
   * only files that still exist.
   */
  private async _commentTaskRoutingFacts(documentUri: string): Promise<CommentTaskRoutingFacts> {
    const real = new Map<string, string>();
    const realPath = (file: string): string => {
      const known = real.get(file);
      if (known !== undefined) return known;
      let resolved = file;
      try { resolved = fs.realpathSync.native(file); } catch { /* gone: compare as written */ }
      real.set(file, resolved);
      return resolved;
    };
    const pathOfUri = (uri: string): string | null => {
      try {
        const parsed = vscode.Uri.parse(uri);
        return parsed.scheme === 'file' ? parsed.fsPath : null;
      } catch {
        return null;
      }
    };
    const chats = await this._conversationController.changedFilesByChat();
    return {
      documentPath: pathOfUri(documentUri) ?? documentUri,
      chats: chats.map((chat) => ({ conversationId: chat.conversationId, ...(chat.changedFiles ? { changedFiles: chat.changedFiles } : {}) })),
      pathOfUri,
      exists: (file) => fs.existsSync(file),
      // Real paths first; then, also for a file that is gone, Windows' drive
      // case and slash direction do not matter (`sameFile`).
      samePath: (a, b) => sameFile(a, b, realPath),
    };
  }

  /** Sprint 155: a chat the rules picked, as a comment task's destination; null when it is gone. */
  private async _conversationDestination(conversationId: string): Promise<CommentTaskDestination | null> {
    try {
      const record = await this._conversationController.runtimeConversation(conversationId);
      return this._destinationFromRecord(record);
    } catch {
      return null;
    }
  }

  private _destinationFromRecord(record: ConversationRecordV1): CommentTaskDestination {
    // One entry only: the cache exists to bridge this call and the
    // synchronous `runtimeSettings()` that follows it, nothing more.
    this._commentTaskDestinationCache.clear();
    this._commentTaskDestinationCache.set(record.conversationId, record);
    return {
      conversationId: record.conversationId,
      bindingGeneration: record.bindingGeneration,
      title: record.title,
      created: false,
      // The agent that answered last. A comment assigned to another one still
      // lands here; the Send surface just says so first.
      runtimeId: [...record.events].reverse().find((event) => event.kind === 'assistant-message')?.runtimeId
        ?? [...record.events].reverse().find((event) => event.kind === 'user-message')?.runtimeId
        ?? null,
    };
  }

  /**
   * Room for one more working conversation (Phase 0, P1): the same capacity
   * decision as a turn, without evicting or failing. An idle conversation that
   * would be released counts as room.
   */
  private async _canAttachRuntime(conversationId: string | null): Promise<boolean> {
    const capacity = isEnabled('parallelChats') ? PARALLEL_RUNTIME_ATTACHMENT_LIMIT : SINGLE_RUNTIME_ATTACHMENT_LIMIT;
    const attachments = await Promise.all(Array.from(this._runtimeSessions.keys()).map(async (id) => {
      try {
        const record = await this._conversationController.runtimeConversation(id);
        const lifecycle = record.lifecycle;
        const ended = 'activeTurnId' in lifecycle && this._endedConversationTurnIds.get(id) === lifecycle.activeTurnId;
        return { conversationId: id, lifecycle: ended ? ({ state: 'idle' } as const) : lifecycle, lastUsedAt: this._runtimeSessionLastUsed.get(id) ?? 0 };
      } catch {
        return { conversationId: id, lifecycle: { state: 'idle' } as const, lastUsedAt: this._runtimeSessionLastUsed.get(id) ?? 0 };
      }
    }));
    const decision = decideRuntimeAttachmentCapacity({
      attachments,
      incomingConversationId: conversationId ?? '__new-card-conversation__',
      currentConversationId: this._selectedConversationId,
      capacity,
    });
    return decision.kind !== 'blocked';
  }

  /**
   * Hand an accepted task (a card's, and since Sprint 155 a comment's) to the
   * sidebar's queue and wait for its verdict. The answer — including `full` —
   * IS the acceptance result (audit F17). The sidebar is shown without focus,
   * its open chat never changes, and the answer names the conversation the task
   * was queued in (a new one, or one loaded from history).
   */
  private _enqueueCardTask(enqueueMessage: CommentTaskEnqueueMessage): Promise<{ outcome: CommentTaskEnqueueOutcome; conversationId?: string; unreachable?: true }> {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (outcome: CommentTaskEnqueueOutcome, conversationId?: string, unreachable = false): void => {
        if (settled) return;
        settled = true;
        this._commentTaskEnqueueWaiters.delete(enqueueMessage.taskId);
        clearTimeout(timer);
        resolve({ outcome, ...(conversationId ? { conversationId } : {}), ...(unreachable ? { unreachable: true as const } : {}) });
      };
      // Sprint 155: no verdict from the sheet (timeout, not ready, not
      // delivered) is "unreachable", never "Conversation no longer available".
      const unreachable = (): void => settle('no-conversation', undefined, true);
      const timer = setTimeout(unreachable, 15_000);
      this._commentTaskEnqueueWaiters.set(enqueueMessage.taskId, settle);
      void this._awaitActiveConversation(5000, true).then((ready) => {
        const view = this._view;
        if (!ready || !view) {
          unreachable();
          return;
        }
        this.show();
        void view.webview.postMessage(enqueueMessage).then((delivered) => {
          if (delivered === false) unreachable();
        }, unreachable);
      }, unreachable);
    });
  }

  /** Sprint 134 (R3): the chat is in front on the AI's sheet, and the sheet is shown. */
  private _isConversationInFront(conversationId: string): boolean {
    return this._activeConversationId === conversationId && this._view?.visible === true;
  }

  /** Sprint 134 (R3): the chat in front on a shown sheet has its replies read. */
  private _markInFrontRead(): void {
    const conversationId = this._activeConversationId;
    if (!conversationId || this._view?.visible !== true) return;
    // Sprint 194 R8.3: the role in front has seen what it left; its face's quiet mark goes.
    void clearQuietForFront(this._frontRoleId, true);
    void this._conversationController.markRead(conversationId).catch((error) => {
      console.warn('[Conversations] Could not mark a chat read:', error);
    });
  }

  /** Sprint 144 (P3): the open chat's AI as the sheet last reported it, for the status bar's AI item. */
  public openChatReport(): { agentId: AgentId; signInEnded: boolean; keyRefused?: boolean } | null {
    return this._openChatReport;
  }

  /** Sprint 144 (P3): hear when the open chat, its AI, or its sign-in state changes. */
  public onDidChangeOpenChat(listener: () => void): vscode.Disposable {
    this._openChatListeners.push(listener);
    return { dispose: () => { const at = this._openChatListeners.indexOf(listener); if (at >= 0) this._openChatListeners.splice(at, 1); } };
  }

  private _setOpenChatReport(report: { agentId: AgentId; signInEnded: boolean; keyRefused?: boolean } | null): void {
    const before = this._openChatReport;
    if (before?.agentId === report?.agentId && before?.signInEnded === report?.signInEnded && before?.keyRefused === report?.keyRefused) return;
    this._openChatReport = report;
    for (const listener of [...this._openChatListeners]) listener();
  }

  private _noteActiveConversation(conversationId: string | null): void {
    this._activeConversationId = conversationId;
    if (this._activeConversationWaiters.length === 0) return;
    const waiters = this._activeConversationWaiters;
    this._activeConversationWaiters = [];
    for (const waiter of waiters) waiter(conversationId);
  }

  /**
   * The conversation open in the AI sidebar (D5). If the sidebar has not
   * reported one — it was never opened this window — reveal it and wait a
   * bounded 5 s. Returning null makes the request fail as `sidebar-unreachable`,
   * which the user can retry; the path this replaces posted into the void on a
   * 400 ms timer and reported success regardless (audit F25).
   */
  /**
   * Reveal the sidebar and wait — bounded — for it to say which conversation is
   * open. Resolves immediately when it already has.
   */
  private async _awaitActiveConversation(timeoutMs = 5000, preserveFocus = false): Promise<string | null> {
    if (this._activeConversationId) return this._activeConversationId;
    const reported = new Promise<string | null>((resolve) => {
      this._activeConversationWaiters.push(resolve);
    });
    // Sprint 130 (P7): a task-board handoff shows the sidebar without taking
    // focus from the document the user is in.
    if (!this._view) {
      await vscode.commands.executeCommand('ritemark.unifiedView.focus', preserveFocus ? { preserveFocus: true } : undefined);
    } else this.show();
    return Promise.race([
      reported,
      new Promise<string | null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  }

  private async _resolveOpenConversation(_runtimeId: string): Promise<CommentTaskDestination | null> {
    const conversationId = await this._awaitActiveConversation();
    if (!conversationId) return null;

    // A conversation the sidebar has opened but never sent a turn to has no
    // durable record yet. That is a legitimate destination — the task simply
    // starts it — so it is reported as created rather than refused.
    try {
      const record = await this._conversationController.runtimeConversation(conversationId);
      return this._destinationFromRecord(record);
    } catch {
      return { conversationId, bindingGeneration: 0, title: '', created: true, runtimeId: null };
    }
  }

  /**
   * The same normalized availability policy the Composer uses (D12). Gating here
   * means a signed-out runtime is refused where the user clicked, with the
   * runtime's own recovery action, instead of failing minutes later at the
   * runtime boundary (audit F19).
   */
  private async _checkRuntimeAvailability(runtimeId: AgentId): Promise<CommentTaskAvailability> {
    const result = await this._readinessHub.read(runtimeId);
    if (result.state === 'error') {
      // A read that failed is an unknown state, never a usable one.
      return { usable: false, message: result.detail ?? `Ritemark could not check whether ${RUNTIME_LABELS[runtimeId]} is ready.`, recovery: 'retry' };
    }
    if (result.usable) return { usable: true };
    return {
      usable: false,
      message: messageForRuntimeAvailability(runtimeId, result),
      recovery: recoveryForRuntimeAvailability(result.state),
    };
  }

  /**
   * One agent's availability from the same authorities as the comment-task
   * gate (Sprint 130: the task board's Give to agent). A probe that throws
   * reads as `error`, never as usable.
   */
  public async runtimeAvailability(runtimeId: AgentId): Promise<RuntimeAvailability> {
    return availabilityOf(await this._readinessHub.read(runtimeId));
  }

  /** Sprint 181: the one readiness answer for every AI, and its one change event. */
  public get readinessHub(): ReadinessHub {
    return this._readinessHub;
  }

  /** Sprint 181 (PR 2): one AI's readiness answer, how it is connected included. Never rejects. */
  public readiness(runtimeId: AgentId): Promise<Readiness> {
    return this._readinessHub.read(runtimeId);
  }

  /** Sprint 181 (PR 2): heard when any AI's answer changes, never for one that stayed the same. */
  public onDidChangeReadiness(listener: (change: ReadinessChange) => void): vscode.Disposable {
    const off = this._readinessHub.onDidChange(listener);
    return { dispose: off };
  }

  /**
   * Pictures with ChatGPT: a ChatGPT item found ChatGPT not ready. The sheet opens on a new ChatGPT chat, which shows
   * ChatGPT's own card (sign in, set up), and that card takes one soft ring so it is found at once (the Experience
   * lead on #800). Held until the sidebar's page is ready, like the landing.
   */
  public async openChatgptSignIn(placeholder: string): Promise<void> {
    await this.openLandingChat('codex', placeholder);
    if (this._view && this._sidebarReady) {
      void this._view.webview.postMessage({ type: 'onboarding:sign-in-attention', ai: 'chatgpt' } satisfies SheetSignInAttentionMessage);
      return;
    }
    this._pendingSignInAttention = 'chatgpt';
  }

  /**
   * Pictures with ChatGPT: how Codex is signed in. Its image tool comes only with a ChatGPT account, never with an
   * OpenAI API key. Null when it can't be read.
   */
  public async codexAuthMethod(): Promise<'apiKey' | 'chatgpt' | null> {
    try {
      return (await (this._runtimeRegistry.get('codex') as CodexRuntime).getCodexSidebarStatus()).authMethod ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The per-turn settings frozen into the task record. Model and thinking
   * effort come from the same authorities the Composer reads; autonomy is the
   * product default, because the sidebar's per-conversation autonomy toggle is
   * webview state the host cannot see.
   */
  private _commentTaskRuntimeSettings(conversationId: string, runtimeId: AgentId, runsOn?: RoleRunsOn): CommentTaskRuntimeSettings {
    const record = this._commentTaskDestinationCache.get(conversationId);
    this._commentTaskDestinationCache.delete(conversationId);
    const provider = catalogProviderOf(runtimeId);
    const defaultModel = () => runtimeId === 'claude-code'
      ? modelCatalog.getDefault('anthropic', 'claude-code')
      : runtimeId === 'codex' ? modelCatalog.getDefault('codex', 'codex') : null;
    const selection = roleTaskSelection(runtimeId, runsOn, {
      findModel: (id) => provider
        ? modelCatalog.getModel(provider, id)?.id
        : geminiMenuModels().find((model) => model.value === id)?.value,
      defaultModel,
      preferredModel: () => runtimeId === 'claude-code' ? this._reconciledClaudeModel() : defaultModel(),
      effort: record?.composerPreferences?.thinkingEffortByRuntime?.[runtimeId],
    });
    return {
      modelId: selection.modelId,
      approvalMode: 'auto',
      thinkingEffort: isEnabled('composer-thinking-effort') ? selection.thinkingEffort : 'auto',
    };
  }

  /** Open the EXACT conversation a task was bound to, whatever is visible. */
  private async _revealConversation(conversationId: string): Promise<void> {
    if (!this._view) await vscode.commands.executeCommand('ritemark.unifiedView.focus');
    else this.show();
    // Sprint 117 W6 owns the sidebar handler for this message.
    void this._view?.webview.postMessage({ type: 'conversation/select', conversationId });
  }

  private async _cancelCommentTaskTurn(conversationId: string, conversationTurnId: string): Promise<void> {
    this._noteCancelIntent(conversationId, conversationTurnId);
    const sessions = this._runtimeSessions.get(conversationId);
    if (!sessions) return;
    for (const session of sessions.values()) await session.cancel();
  }

  private _cancelIntentKey(conversationId: string, conversationTurnId: string | undefined): string {
    return `${conversationId}::${conversationTurnId ?? 'legacy'}`;
  }

  private _noteCancelIntent(conversationId: string, conversationTurnId?: string): void {
    const turnId = conversationTurnId ?? this._activeConversationTurnIds.get(conversationId);
    this._cancelIntents.add(this._cancelIntentKey(conversationId, turnId));
  }

  /** True once, for the turn the user actually stopped. */
  private _consumeCancelIntent(conversationId: string, conversationTurnId: string | undefined): boolean {
    const key = this._cancelIntentKey(conversationId, conversationTurnId);
    if (!this._cancelIntents.delete(key)) return false;
    return true;
  }

  /**
   * Forward one runtime fact to the task that owns this exact turn. The
   * controller drops events for turns no task owns, which is the whole cure for
   * a terminal event finalising every running task in a conversation (F22).
   */
  private _applyCommentTaskAttention(
    conversationId: string,
    conversationTurnId: string | undefined,
    attentionKind: 'approval' | 'question' | 'plan-review',
  ): void {
    if (!conversationTurnId) return;
    this._forEachTaskListener((listener) => listener.applyTurnAttention(conversationId, conversationTurnId, attentionKind));
  }

  /**
   * Sprint 130 (G3): the user answered an approval, a question or a plan
   * review, so the agent works again. The task that owns the turn reads
   * Working instead of still saying it needs the user.
   */
  private _applyTaskResumed(conversationId: unknown): void {
    if (typeof conversationId !== 'string') return;
    const conversationTurnId = this._activeConversationTurnIds.get(conversationId);
    if (!conversationTurnId) return;
    this._forEachTaskListener((listener) => listener.applyTurnStarted(conversationId, conversationTurnId));
  }

  private _applyCommentTaskTerminal(
    conversationId: string,
    conversationTurnId: string | undefined,
    outcome: AgentTaskTerminalOutcome,
  ): void {
    this._activeConversationTurnIds.delete(conversationId);
    if (!conversationTurnId) return;
    this._endedConversationTurnIds.set(conversationId, conversationTurnId);
    this._forEachTaskListener((listener) => listener.applyTurnTerminal(conversationId, conversationTurnId, outcome));
  }

  /**
   * Clear chat history and start a fresh conversation.
   *
   * The webview owns which conversation is being cleared, so it answers the
   * `clear-chat` message with a scoped `conversation:reset`. This used to dispose
   * EVERY runtime for EVERY conversation, which since Sprint 99 left other
   * conversations showing a transcript whose agent had silently forgotten it.
   */
  public clearChat() {
    this._view?.webview.postMessage({ type: 'clear-chat' });
  }

  /**
   * Pin a discovered agent in the chat composer — used by Launch Chat in the Agent Library.
   * Reads the agent's .md file so the webview can include it as context on the first message.
   */
  public pinAgent(agentId: string, filePath: string) {
    let content: string | undefined;
    try {
      content = require('fs').readFileSync(filePath, 'utf-8');
    } catch {
      // File unreadable — fall back to id-only reminder
    }
    this._view?.webview.postMessage({ type: 'pin-agent', agentId, content });
  }

  /**
   * Toggle the chat history panel in the webview
   */
  public toggleHistoryPanel() {
    this._view?.webview.postMessage({ type: 'toggle-history-panel' });
  }

  private async _pickChatFiles(webview: vscode.Webview, viewGeneration: number) {
    try {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: true,
        canSelectFiles: true,
        canSelectFolders: false,
        defaultUri: vscode.Uri.file(pickerFolder([this._workspacePath, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath])),
        openLabel: 'Attach',
        filters: { 'Supported files': CHAT_ATTACHMENT_EXTENSIONS },
      });
      if (!picked?.length || !this._isCurrentSidebarView(webview, viewGeneration)) return;

      const { officePaths, inlineFiles } = splitPickedFiles(picked.map((uri) => uri.fsPath));
      if (officePaths.length) this.sendFilePaths(officePaths);

      const files: PickedChatFile[] = [];
      for (const { path, mimeType } of inlineFiles) {
        try {
          const data = await fs.promises.readFile(path);
          files.push({ name: basename(path), mimeType, base64: data.toString('base64') });
        } catch (error) {
          console.error('Failed to read file:', error);
        }
      }

      if (files.length && this._isCurrentSidebarView(webview, viewGeneration)) {
        await webview.postMessage({ type: 'chat:files-picked', files } satisfies ChatFilesPickedMessage);
      }
    } catch (error) {
      console.error('Failed to pick chat attachments:', error);
    }
  }

  public sendFilePaths(paths: string[]) {
    this._view?.webview.postMessage({ type: 'files-dropped', paths });
  }

  public dispose() {
    this._disposeAllRuntimeSessions();
    setRoleMessagePoster(null);
    setStepConsentAsker(null);
    this._quietDraftsListener?.dispose();
    this._conversationController.dispose();
    this._turnOwners.dispose();
    this._runtimeRegistry.get('opencode')?.dispose();
    (this._runtimeRegistry.get('codex') as CodexRuntime).stopLoginPolling();
    this._stopClaudeLoginPolling();
    this._disposeCodexStatusListener?.();
    this._disposeClaudeStatusListener?.();
    this._secretsChangeListener?.dispose();
    for (const watcher of this._agentFileWatchers.splice(0)) watcher.dispose();
    if (this._agentDiscoveryTimer) clearTimeout(this._agentDiscoveryTimer);
    this.signIn.dispose();
    this._readinessHub.dispose();
    this._runtimeRegistry.dispose(); // Sprint 79
    if (this._browserContextPoll) {
      clearInterval(this._browserContextPoll);
      this._browserContextPoll = null;
    }
  }

  public async prepareForShutdown(): Promise<void> {
    await this._conversationController.interruptRuntimeAttachments(this._runtimeSessions.keys(), 'restart');
  }

  private async _sendApiKeyStatus() {
    const target = this._currentSidebarContext();
    if (!target) return;
    let hasKey = false;
    try {
      const apiKeyManager = getAPIKeyManager();
      hasKey = await apiKeyManager.hasAPIKey();
    } catch {
      // Key availability is one operational domain; false is its contained
      // failure result and cannot affect bootstrap/catalog readiness.
    }
    await this._postCurrentSidebarMessage(target, { type: 'ai-key-status', hasKey }, 'OpenAI key status');
  }

  private _sendConnectivityStatus() {
    this._view?.webview.postMessage({ type: 'connectivity-status', isOnline: isOnline() });
  }

  /**
   * Send onboarding status to webview.
   */
  private async _sendOnboardingStatus(known?: {
    setupStatus?: SetupStatus;
    codexStatus?: CodexSidebarStatus;
  }): Promise<void> {
    const target = this._currentSidebarContext();
    if (!target) return;
    try {
      const status = await this._getOnboardingStatus(known);
      if (this._isCurrentSidebarView(target.webview, target.generation)) {
        await target.webview.postMessage({ type: 'onboarding:status', status });
      }
    } catch (error) {
      // Onboarding is an independent enhancement; it never owns bootstrap.
      console.error('[Agent Chat onboarding] Status check failed:', error);
    }
  }

  /**
   * Get unified onboarding status, including Codex CLI state.
   */
  private async _getOnboardingStatus(known?: {
    setupStatus?: SetupStatus;
    codexStatus?: CodexSidebarStatus;
  }): Promise<OnboardingStatus> {
    const codexEnabled = isEnabled('codex-integration');
    const codexStatus = known?.codexStatus ?? (codexEnabled
      ? await (this._runtimeRegistry.get('codex') as CodexRuntime).getCodexSidebarStatus()
      : null);
    const codexAuthenticated = codexStatus?.state === 'ready';
    const codexCliInstalled = Boolean(codexStatus
      && codexStatus.state !== 'disabled'
      && codexStatus.state !== 'broken-install');
    const keyManager = getAPIKeyManager();
    const hasOpenAiKey = keyManager ? await keyManager.hasAPIKey() : false;

    return getOnboardingStatus({
      setupStatus: known?.setupStatus,
      hasOpenAiKey,
      codexCliInstalled,
      codexCliAuthenticated: codexAuthenticated,
    });
  }

  /**
   * Handle Claude install from onboarding wizard, with progress feedback.
   */
  private async _handleOnboardingClaudeInstall(): Promise<void> {
    this._view?.webview.postMessage({ type: 'onboarding:install-progress', dependency: 'claude-cli', state: 'installing' });

    const result = await installClaude((progress) => {
      this._view?.webview.postMessage({ type: 'agent-setup:progress', progress });
    });

    if (result.success) {
      this._view?.webview.postMessage({ type: 'onboarding:install-progress', dependency: 'claude-cli', state: 'installed' });
    } else {
      this._view?.webview.postMessage({ type: 'onboarding:install-progress', dependency: 'claude-cli', state: 'failed', error: result.error });
    }

    // Refresh full onboarding status
    clearSetupCache();
    const status = await this._getOnboardingStatus();
    this._view?.webview.postMessage({ type: 'onboarding:status', status });
  }

  /** Re-send the atomic local catalog/selection after model-catalog updates. */
  public notifyModelCatalogUpdated(): void {
    void this._sendCurrentAgentBootstrap();
  }

  private _currentSidebarContext(): { webview: vscode.Webview; generation: number } | null {
    if (!this._view) return null;
    return { webview: this._view.webview, generation: this._viewGeneration };
  }

  private _isCurrentSidebarView(webview: vscode.Webview, generation: number): boolean {
    return this._view?.webview === webview && this._viewGeneration === generation;
  }

  private async _postCurrentSidebarMessage(
    target: { webview: vscode.Webview; generation: number },
    message: unknown,
    domain: string,
  ): Promise<boolean> {
    if (!this._isCurrentSidebarView(target.webview, target.generation)) return false;
    try {
      return await target.webview.postMessage(message);
    } catch (error) {
      // Disposing/replacing a webview while an async producer is finishing is a
      // normal lifecycle race. It must not become an unhandled rejection.
      console.error(`[Agent Chat ${domain}] Could not post to webview:`, error);
      return false;
    }
  }

  private _nextSidebarStatusRevision(domain: AgentId | 'discovery'): number {
    this._sidebarStatusRevisions[domain] += 1;
    return this._sidebarStatusRevisions[domain];
  }

  private _isLatestSidebarStatusRevision(domain: AgentId | 'discovery', revision: number): boolean {
    return this._sidebarStatusRevisions[domain] === revision;
  }

  /**
   * Send the selector's atomic bootstrap. Every dependency here is a synchronous
   * local authority; runtime, credential, process, network, and discovery work
   * is forbidden in this path so a model label can never wait on it.
   */
  private async _sendAgentBootstrap(
    webview: vscode.Webview,
    generation: number,
    responseType: 'agent:bootstrap' | 'agent:config' = 'agent:bootstrap',
    legacyDiscovery?: { agents: ReturnType<typeof discoverAgents>; commands: ReturnType<typeof discoverCommands> },
  ): Promise<boolean> {
    if (!this._isCurrentSidebarView(webview, generation)) return false;

    try {
      const config = vscode.workspace.getConfiguration('ritemark.ai');
      const codexEnabled = isEnabled('codex-integration');
      const opencodeEnabled = isEnabled('opencode-integration');
      const visibleAgents = Object.values(AGENTS).filter((agent) => {
        if (agent.deprecated) return false;
        if (agent.id === 'codex') return codexEnabled;
        if (agent.id === 'opencode') return opencodeEnabled;
        return true;
      });
      const message = buildAgentSidebarBootstrap({
        generation,
        agenticEnabled: isEnabled('agentic-assistant'),
        parallelChatsEnabled: isEnabled('parallelChats'),
        durableAgentConversations: isEnabled('durableAgentConversations'),
        composerThinkingEffortEnabled: isEnabled('composer-thinking-effort'),
        codexEnabled,
        opencodeEnabled,
        selectedAgent: config.get<string>('selectedAgent', 'claude-code'),
        persistedClaudeModel: this._savedClaudeModel(),
        defaultClaudeModel: modelCatalog.getDefault('anthropic', 'claude-code'),
        agents: visibleAgents,
        claudeModels: modelCatalog.getModels('anthropic'),
        // The declared Codex default rides on the entry so a fresh conversation
        // starts on it instead of whichever row the list happens to open with.
        codexModels: (() => {
          const defaultId = modelCatalog.getDefault('codex', 'codex');
          return modelCatalog.getModels('codex').map((m) => (m.id === defaultId ? { ...m, isDefault: true } : m));
        })(),
        byokProviderModels: opencodeEnabled ? modelCatalog.getByokProviderModels() : undefined,
        hasSeenWelcome: config.get<boolean>('hasSeenClaudeWelcome', false),
        workspacePath: this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
        claudeSdkVersion: CLAUDE_AGENT_SDK_VERSION,
        runtimeCapabilities: RUNTIME_CAPABILITIES,
      });
      // A cache-versioned current bundle requests `agent:bootstrap`. If an old
      // bundle still reaches the host and sends its legacy `ready` handshake,
      // answer in the shape it understands — from the same pure atomic data,
      // never by reviving the removed monolithic runtime probe.
      const response = responseType === 'agent:config'
        ? buildLegacyAgentSidebarConfig(message, legacyDiscovery)
        : message;
      return this._postCurrentSidebarMessage({ webview, generation }, response, 'bootstrap');
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('[Agent Chat bootstrap] Could not build local bootstrap:', error);
      await this._postCurrentSidebarMessage({ webview, generation }, {
        type: 'agent:bootstrap-error',
        generation,
        error: error instanceof AgentSidebarBootstrapError
          ? detail
          : 'Agent Chat could not load its local configuration. Try again.',
      }, 'bootstrap');
      return false;
    }
  }

  private async _sendCurrentAgentBootstrap(): Promise<boolean> {
    const target = this._currentSidebarContext();
    return target ? this._sendAgentBootstrap(target.webview, target.generation) : false;
  }

  private async _sendRuntimeStatus(runtimeId: AgentId): Promise<void> {
    switch (runtimeId) {
      case 'claude-code': await this._sendClaudeSidebarStatus(); break;
      case 'codex': await this._sendCodexSidebarStatus(); break;
      case 'opencode': await this._sendAcpProviders(); break;
      // #1286 review: the chat's "Try again" on Gemini's notice asks agy again; its answer reaches the sidebar itself
      case 'gemini': askGeminiAgain(); break;
    }
  }

  /**
   * @ agents and / commands were listed once, when the sidebar started, so files added while the window was open
   * appeared only after a reload. Any change under .claude/agents, commands or skills, in the project or the
   * user's home, sends the list again (debounced; discovery reads the files synchronously).
   */
  private _watchAgentFiles(): void {
    const patterns: vscode.RelativePattern[] = [];
    // The project's folder is watched by VS Code anyway, so a pattern based there costs nothing extra.
    const workspaceRoot = this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (workspaceRoot) patterns.push(new vscode.RelativePattern(vscode.Uri.file(workspaceRoot), '.claude/{agents,commands,skills}/**'));
    // In the home folder each folder is its own base. A pattern based at the home folder made
    // VS Code watch the whole home folder recursively: thousands of events a few minutes from
    // Library and other apps' folders (Sprint 136's dress rehearsal).
    const homeClaude = vscode.Uri.joinPath(vscode.Uri.file(os.homedir()), '.claude');
    for (const folder of ['agents', 'commands', 'skills']) {
      patterns.push(new vscode.RelativePattern(vscode.Uri.joinPath(homeClaude, folder), '**'));
    }
    for (const pattern of patterns) {
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      const changed = () => {
        if (this._agentDiscoveryTimer) clearTimeout(this._agentDiscoveryTimer);
        this._agentDiscoveryTimer = setTimeout(() => {
          this._agentDiscoveryTimer = undefined;
          void this._sendAgentDiscovery();
        }, 300);
      };
      this._agentFileWatchers.push(watcher, watcher.onDidCreate(changed), watcher.onDidChange(changed), watcher.onDidDelete(changed));
    }
    // Sprint 186 (R6): a role made, edited by hand or removed shows on the rail.
    // #1354: the roles list also carries the folder's skills (`listFolderSkills`: `.claude/skills` and
    // `.agents/skills`), so a skill added or removed there reaches an open role sheet without reopening it.
    if (workspaceRoot) {
      const rolesChanged = () => {
        if (this._rolesTimer) clearTimeout(this._rolesTimer);
        this._rolesTimer = setTimeout(() => {
          this._rolesTimer = undefined;
          this._sendRoles();
        }, 300);
      };
      for (const glob of ROLES_LIST_WATCH_GLOBS) {
        const rolesWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(workspaceRoot), glob));
        this._agentFileWatchers.push(rolesWatcher, rolesWatcher.onDidCreate(rolesChanged), rolesWatcher.onDidChange(rolesChanged), rolesWatcher.onDidDelete(rolesChanged));
      }
    }
  }

  /** Sprint 186: the folder roles live in. */
  private _roleProjectRoot(): string | undefined {
    return this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }

  /** Sprint 186 R8 (review of #1261): the one folder roles live in, for the document editors too. */
  public roleProjectRoot(): string | undefined {
    return this._roleProjectRoot();
  }

  /** The team again for open documents' comment @ (a role changed). */
  public sendCommentRoles(): void {
    invalidateCommentRoles();
    RitemarkEditorProvider.postToAllDocumentEditors({ type: 'comment/roles', roles: commentRoles(this._roleProjectRoot()) });
  }

  /** Sprint 186 (R6): tell the rail who is on the team. */
  private _sendRoles(): void {
    // Sprint 186 R8: open documents' comment @ lists the team too.
    this.sendCommentRoles();
    const target = this._currentSidebarContext();
    if (!target) return;
    void target.webview.postMessage(rolesListMessage(this._roleProjectRoot()));
  }

  private async _sendAgentDiscovery(): Promise<void> {
    const target = this._currentSidebarContext();
    if (!target) return;
    const revision = this._nextSidebarStatusRevision('discovery');
    try {
      // Yield so bootstrap delivery is never in the same blocking stack.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const workspacePath = this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      const agents = workspacePath ? discoverAgents(workspacePath) : [];
      const commands = workspacePath ? discoverCommands(workspacePath) : [];
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('discovery', revision)) return;
      await this._postCurrentSidebarMessage(target, {
        type: 'agent:discovery',
        generation: target.generation,
        revision,
        agents,
        commands,
      }, 'discovery');
      if (this._legacySidebarViewGeneration === target.generation) {
        await this._sendAgentBootstrap(target.webview, target.generation, 'agent:config', { agents, commands });
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('[Agent Chat discovery] Could not discover agents or commands:', error);
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('discovery', revision)) return;
      await this._postCurrentSidebarMessage(target, {
        type: 'agent:discovery',
        generation: target.generation,
        revision,
        agents: [],
        commands: [],
        error: detail,
      }, 'discovery');
      if (this._legacySidebarViewGeneration === target.generation) {
        await this._sendAgentBootstrap(target.webview, target.generation, 'agent:config', { agents: [], commands: [] });
      }
    }
  }

  private async _sendClaudeSidebarStatus(): Promise<SetupStatus | null> {
    const target = this._currentSidebarContext();
    if (!target) return null;
    const revision = this._nextSidebarStatusRevision('claude-code');
    const checkingDelivered = await this._postCurrentSidebarMessage(target, {
      type: 'agent:status-checking',
      runtimeId: 'claude-code',
      generation: target.generation,
      revision,
    }, 'Claude status');
    if (!checkingDelivered) return null;

    try {
      // Always leave the bootstrap call stack before a CLI/keychain probe.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const status = await getSetupStatus();
      const environmentStatus = await getAgentEnvironmentStatus({ setupStatus: status });
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('claude-code', revision)) return null;
      const delivered = await this._postCurrentSidebarMessage(target, {
        type: 'agent-setup:complete',
        status,
        environmentStatus,
        generation: target.generation,
        revision,
      }, 'Claude status');
      return delivered ? status : null;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('[Agent Chat Claude status] Runtime check failed:', error);
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('claude-code', revision)) return null;
      await this._postCurrentSidebarMessage(target, {
        type: 'agent-setup:error',
        error: `Claude could not be checked. ${detail}`,
        generation: target.generation,
        revision,
      }, 'Claude status');
      return null;
    }
  }

  private async _handleExternalCodexStatusInvalidation(
    reason: 'login-started' | 'login-finished' | 'logout' | 'repair-started' | 'repair-finished' | 'status-refresh'
  ): Promise<void> {
    if (!isEnabled('codex-integration')) {
      return;
    }
    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    if (reason === 'login-started') {
      rt.setLoginInProgress(true);
      rt.startLoginPolling((s) => this._postCodexSidebarStatus(s));
    } else if (reason === 'logout' || reason === 'login-finished') {
      rt.stopLoginPolling(reason === 'login-finished' ? 'ready' : 'stopped');
      // A caller waiting to send must read from the new connection, after session release has finished.
      this._codexRestart = this._releaseRuntimeSessionsForAgent('codex').then(() => rt.resetConnection());
      await this._codexRestart;
    }
    const codexStatus = await this._sendCodexSidebarStatus();
    if (codexStatus) void this._sendOnboardingStatus({ codexStatus });
  }

  private async _handleExternalClaudeStatusInvalidation(
    reason: 'install-started' | 'install-finished' | 'login-started' | 'login-finished' | 'authentication-failed' | 'logout' | 'status-refresh' | 'settings-updated'
  ): Promise<void> {
    if (reason === 'login-started') {
      this._startClaudeLoginPolling();
    } else if (reason === 'login-finished') {
      this._stopClaudeLoginPolling();
    } else if (reason === 'authentication-failed' || reason === 'logout' || reason === 'install-finished' || reason === 'settings-updated' || reason === 'status-refresh') {
      this._stopClaudeLoginPolling();
    }

    if (reason === 'login-started' || reason === 'login-finished' || reason === 'authentication-failed' || reason === 'logout') {
      await this._releaseRuntimeSessionsForAgent('claude-code');
    }

    // Auth/runtime context may have changed (account, binary, settings) and model
    // availability can be account-specific — re-resolve after a completed
    // transition. Do not spawn a discovery probe while auth is missing or the
    // browser login is still in flight; that creates another stale Claude process.
    // The existing in-memory catalog is a valid bootstrap authority. Do not
    // make auth/status feedback wait on a remote catalog refresh; onUpdate will
    // re-send a newer bootstrap when the independent refresh completes.
    await this._sendCurrentAgentBootstrap();
    const setupStatus = await this._sendClaudeSidebarStatus();
    if (setupStatus) void this._sendOnboardingStatus({ setupStatus });
    if (reason !== 'login-started' && reason !== 'authentication-failed') {
      void modelCatalog.refresh().catch((error) => {
        console.error('[Agent Chat catalog] Refresh after Claude status change failed:', error);
      });
    }
  }

  private _stopClaudeLoginPolling(): void {
    if (this._claudeLoginPoll) {
      clearInterval(this._claudeLoginPoll);
      this._claudeLoginPoll = null;
    }
  }

  private _startClaudeLoginPolling(): void {
    this._stopClaudeLoginPolling();

    let attempts = 0;
    this._claudeLoginPoll = setInterval(() => {
      attempts += 1;

      void (async () => {
        const status = await getSetupStatus({ refresh: true });

        if (status.state === 'ready' && status.authMethod === 'claude-oauth') {
          this._stopClaudeLoginPolling();
          emitClaudeStatusInvalidated('login-finished');
          return;
        }

        await this._sendClaudeSidebarStatus();

        if (attempts >= 60) {
          this._stopClaudeLoginPolling();
          await this._sendClaudeSidebarStatus();
        }
      })();
    }, 2000);
  }

  private _postCodexSidebarStatus(status: CodexSidebarStatus): void {
    const target = this._currentSidebarContext();
    if (!target) return;
    const revision = this._nextSidebarStatusRevision('codex');
    void target.webview.postMessage({
      type: 'codex:status',
      status,
      generation: target.generation,
      revision,
    });
  }

  private async _sendCodexSidebarStatus(): Promise<CodexSidebarStatus | null> {
    const target = this._currentSidebarContext();
    if (!target) return null;
    const revision = this._nextSidebarStatusRevision('codex');
    const checkingDelivered = await this._postCurrentSidebarMessage(target, {
      type: 'agent:status-checking',
      runtimeId: 'codex',
      generation: target.generation,
      revision,
    }, 'Codex status');
    if (!checkingDelivered) return null;

    if (!isEnabled('codex-integration')) {
      const status: CodexSidebarStatus = {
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
      if (this._isCurrentSidebarView(target.webview, target.generation)
        && this._isLatestSidebarStatusRevision('codex', revision)) {
        const delivered = await this._postCurrentSidebarMessage(target, {
          type: 'codex:status',
          status,
          generation: target.generation,
          revision,
        }, 'Codex status');
        return delivered ? status : null;
      }
      return null;
    }

    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const status = await rt.getCodexSidebarStatus();
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('codex', revision)) return null;
      const delivered = await this._postCurrentSidebarMessage(target, {
        type: 'codex:status',
        status,
        generation: target.generation,
        revision,
      }, 'Codex status');
      return delivered ? status : null;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('[Agent Chat Codex status] Runtime check failed:', error);
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('codex', revision)) return null;
      await this._postCurrentSidebarMessage(target, {
        type: 'agent:runtime-status-error',
        runtimeId: 'codex',
        error: `Ritemark could not check ChatGPT. ${detail}`,
        generation: target.generation,
        revision,
      }, 'Codex status');
      return null;
    }
  }

  private async _handleCodexLogin(): Promise<void> {
    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    let error: unknown;
    const attempt = this.signIn.start('codex', {
      switchAccount: true,
      fallbackToSettings: false,
      onError: (reason) => { error = reason; },
    });
    if (!attempt || await attempt.outcome !== 'could-not-start') return;
    if (error === undefined) {
      this._postCodexSidebarStatus(await rt.getCodexSidebarStatus());
    } else {
      const message = error instanceof Error ? error.message : String(error);
      this._postCodexSidebarStatus({ enabled: true, state: 'needs-auth', version: null, authMethod: null, email: null, plan: null, error: message, diagnostics: [], repairCommand: null, binaryPath: null, compatibility: null });
      this._setSheetSignInLine('chatgpt', 'could-not-start');
    }
  }

  private async _handleCodexLogout(): Promise<void> {
    const rt = this._runtimeRegistry.get('codex') as CodexRuntime;
    try {
      const status = await rt.getCodexSidebarStatus();
      if (status.state === 'broken-install') { this._postCodexSidebarStatus(status); return; }
      await rt.logout();
      // Sprint 156: a sign-out pressed in Ritemark forgets ChatGPT as the AI last seen ready (only if it was ChatGPT)
      if (this._globalState) await clearLastReadyAi(this._globalState, 'codex').catch(() => false);
      emitCodexStatusInvalidated('logout');
    } catch (error) {
      vscode.window.showErrorMessage(`ChatGPT sign-out failed: ${error instanceof Error ? error.message : String(error)}`);
      this._postCodexSidebarStatus(await rt.getCodexSidebarStatus());
    }
  }

  private async _openCodexRepairTerminal(): Promise<void> {
    const codexManager = new CodexManager();
    const status = await codexManager.getBinaryStatus();
    if (!status.repairCommand) {
      vscode.window.showInformationMessage(BUNDLED_CODEX_REPAIR_MESSAGE);
      return;
    }

    const terminal = vscode.window.createTerminal({
      name: 'Repair ChatGPT',
      shellPath: process.platform === 'win32' ? 'powershell.exe' : undefined,
    });

    terminal.show();
    terminal.sendText(status.repairCommand);

    vscode.window.showInformationMessage(
      "Opened ChatGPT's repair in a terminal. When it finishes, reload the window."
    );
  }

  /**
   * Read the BYOK provider keys from SecretStorage. These are the SAME values
   * the Settings cards write ('openai-api-key', 'google-ai-key',
   * 'anthropic-api-key', 'openrouter-api-key') — OpenCode reuses them (R3a).
   * In the test channel only, a key not saved comes from the test environment
   * (Sprint 155, `ai/providerKeys.ts`). Returned only to the host-side env
   * builder; never sent to the webview.
   */
  private async _readByokKeys(): Promise<ByokKeys> {
    if (!this._secrets) return {};
    return readByokKeys(this._secrets);
  }

  /**
   * Sprint 76 R3a: send the provider-configured booleans to the webview (model
   * picker filter + setup prompt). Only booleans — never key values.
   */
  private async _sendAcpProviders(): Promise<void> {
    const target = this._currentSidebarContext();
    if (!target) return;
    const revision = this._nextSidebarStatusRevision('opencode');
    const checkingDelivered = await this._postCurrentSidebarMessage(target, {
      type: 'agent:status-checking',
      runtimeId: 'opencode',
      generation: target.generation,
      revision,
    }, 'OpenCode status');
    if (!checkingDelivered) return;

    const enabled = isEnabled('opencode-integration');
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const providers: ByokProviderFlags = enabled
        ? byokProviderFlags(await this._readByokKeys())
        : { google: false, openai: false, anthropic: false, openrouter: false };
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('opencode', revision)) return;
      await this._postCurrentSidebarMessage(target, {
        type: 'acp-providers',
        enabled,
        providers,
        generation: target.generation,
        revision,
      }, 'OpenCode status');
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error('[Agent Chat OpenCode status] Could not read provider keys:', error);
      if (!this._isCurrentSidebarView(target.webview, target.generation)
        || !this._isLatestSidebarStatusRevision('opencode', revision)) return;
      await this._postCurrentSidebarMessage(target, {
        type: 'acp-providers',
        enabled,
        providers: { google: false, openai: false, anthropic: false, openrouter: false },
        generation: target.generation,
        revision,
        error: `OpenCode credentials could not be checked. ${detail}`,
      }, 'OpenCode status');
    }
  }

  /**
   * Handle Claude Code CLI installation request from webview.
   */
  private async _handleClaudeInstall() {
    emitClaudeStatusInvalidated('install-started');
    const result = await installClaude((progress) => {
      this._view?.webview.postMessage({ type: 'agent-setup:progress', progress });
    });

    clearSetupCache();
    const status = await getSetupStatus({ refresh: true });
    const environmentStatus = await getAgentEnvironmentStatus({ setupStatus: status });

    if (result.success) {
      if (result.outcome === 'installed') {
        clearClaudePendingReload();
      }

      this._view?.webview.postMessage({ type: 'agent-setup:complete', status, environmentStatus });
      emitClaudeStatusInvalidated('install-finished');
      return;
    }

    this._view?.webview.postMessage({
      type: 'agent-setup:error',
      error: result.error || 'Claude install failed.',
    });
    this._view?.webview.postMessage({ type: 'agent-setup:complete', status, environmentStatus });
    emitClaudeStatusInvalidated('install-finished');
  }

  /**
   * Handle Claude login request from webview.
   */
  private async _handleClaudeLogin() {
    let setupUnavailable = false;
    let loginError: unknown;
    const attempt = this.signIn.start('claude-code', {
      switchAccount: true,
      fallbackToSettings: false,
      claudeSetup: async () => {
        const status = await getSetupStatus({ refresh: true });
        const environmentStatus = await getAgentEnvironmentStatus({ setupStatus: status });
        if (status.state === 'not-installed' || status.state === 'broken-install' || !status.authCheckPath || !status.runnable) {
          setupUnavailable = true;
          this._view?.webview.postMessage({
            type: 'agent-setup:error',
            error: status.error ?? 'Claude is not ready yet. Install or repair it first.',
          });
          this._view?.webview.postMessage({ type: 'agent-setup:complete', status, environmentStatus });
          await this._sendClaudeSidebarStatus();
        }
        return status;
      },
      onClaudeUrl: (url) => {
        vscode.window.showInformationMessage(
          'Sign-in opened in your browser. Authorize to finish.',
          'Copy backup link'
        ).then((action) => {
          if (action === 'Copy backup link') void vscode.env.clipboard.writeText(url);
        });
      },
      onClaudeStarted: (result) => {
        this._view?.webview.postMessage({
          type: 'agent-setup:progress',
          progress: {
            stage: 'login',
            message: result === 'already-running'
              ? 'Claude sign-in is already open. Finish it in your browser.'
              : 'Finish Claude.ai sign-in in your browser. Ritemark will update automatically.',
          },
        });
      },
      onError: (error) => { loginError = error; },
    });
    if (!attempt) return;
    switch (await attempt.outcome) {
      case 'ready': {
        const status = await getSetupStatus({ refresh: true });
        const environmentStatus = await getAgentEnvironmentStatus({ setupStatus: status });
        this._view?.webview.postMessage({ type: 'agent-setup:complete', status, environmentStatus });
        break;
      }
      case 'failed':
        this._view?.webview.postMessage({ type: 'agent-setup:error', error: `Claude sign-in failed: ${loginError}` });
        break;
      case 'timed-out':
        this._view?.webview.postMessage({ type: 'agent-setup:error', error: 'Claude sign-in timed out after 5 minutes. Please try again.' });
        break;
      case 'stopped':
        // The card's own Cancel has already cleared the store's waiting state.
        if (!this._sheetCancelsClaudeLogin) {
          this._view?.webview.postMessage({ type: 'agent-setup:error', error: 'Claude sign-in was cancelled.' });
        }
        break;
      case 'could-not-start':
        if (setupUnavailable) break;
        if (loginError !== undefined) {
          this._view?.webview.postMessage({ type: 'agent-setup:error', error: `Claude sign-in failed: ${loginError}` });
        }
        this._setSheetSignInLine('claude', 'could-not-start');
        break;
    }
  }

  private _sendChatFontSize() {
    const fontSize = vscode.workspace.getConfiguration('ritemark.chat').get<number>('fontSize', 13);
    this._view?.webview.postMessage({ type: 'settings:chatFontSize', fontSize });
  }

  /**
   * Web URLs only (http/https). A chat web link, clicked or opened from the link menu, goes straight to the
   * browser with no "open the external website?" question (#1091); VS Code's opener only when that fails.
   */
  private async _openWebLink(rawUrl: string): Promise<void> {
    const trimmed = rawUrl.trim();
    if (!trimmed) return;
    try {
      const target = vscode.Uri.parse(trimmed, true);
      if (target.scheme === 'http' || target.scheme === 'https') {
        const opened = await openWebUrlInBrowser(trimmed);
        if (!opened) {
          void vscode.window.showWarningMessage(`Could not open ${target.authority} in your browser.`);
        }
      }
    } catch {
      // Ignore malformed or unsupported external targets.
    }
  }

  /**
   * What a chat-referenced local path is, resolved on the host with realpath
   * against the workspace root (chat content is model-authored — no
   * traversal, no symlink escape). See `chatLinkTargets.ts`.
   */
  private _resolveChatLink(rawPath: string): ChatLocalTarget {
    const workspaceRoot = this._workspacePath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return resolveChatLocalTarget(rawPath, workspaceRoot, {
      realpath: (p) => fs.realpathSync(p),
      isDirectory: (p) => fs.statSync(p).isDirectory(),
    });
  }

  private _readSource?: ReadSource;

  public setSourceReader(read: ReadSource): void {
    this._readSource = read;
  }

  /** Sprint 193 (PR 2): how the board names a card, for the messages between roles. */
  public setCardTitleReader(read: (cardId: string) => Promise<string | null>): void {
    this._cardTitle = read;
  }

  /**
   * Sprint 193 (PR 2): send the role in front its messages from and to other roles, with names, faces and card
   * titles. Called when its chat asks and whenever an inbox file changes.
   */
  public async refreshRoleMessages(): Promise<void> {
    const roleId = this._messagesRoleId;
    const root = this._roleProjectRoot();
    const target = this._currentSidebarContext();
    if (!roleId || !root || !target) return;
    let messages = roleChatMessages(root, roleId);
    const read = this._cardTitle;
    if (read) {
      const titles = new Map<string, string>();
      await Promise.all(cardIdsOf(messages).map(async (id) => {
        const title = await read(id).catch(() => null);
        if (title) titles.set(id, title);
      }));
      messages = withCardTitles(messages, titles);
    }
    // The role in front may have changed while the board answered.
    if (this._messagesRoleId !== roleId) return;
    const payload: RoleMessagesMessageV1 = { type: 'roles/messages', roleId, messages };
    void target.webview.postMessage(payload);
  }

  /** An ordinary click on a chat file link or path. */
  private async _followChatLink(rawPath: string): Promise<void> {
    const target = this._resolveChatLink(rawPath);
    const action = clickActionFor(target.kind);
    if (!action) {
      const text = chatLinkMessage(target.kind, rawPath);
      if (text) void vscode.window.showWarningMessage(text);
      return;
    }
    await this._runChatLinkAction(action, rawPath, target);
  }

  /**
   * Open, reveal or locate a chat link target — only when the kind resolved
   * NOW allows it. `vscode.open` routes through editor associations, so .md
   * lands in Ritemark's editor, spreadsheets in theirs, etc.
   */
  private async _runChatLinkAction(
    action: Exclude<ChatLinkAction, 'copy'>,
    rawPath: string,
    resolved?: ChatLocalTarget,
  ): Promise<void> {
    const target = resolved ?? this._resolveChatLink(rawPath);
    if (!target.fsPath || !isChatLinkActionAllowed(action, target.kind)) {
      const text = chatLinkMessage(target.kind, rawPath);
      if (text) void vscode.window.showWarningMessage(text);
      return;
    }
    const uri = vscode.Uri.file(target.fsPath);
    if (action === 'open') await vscode.commands.executeCommand('vscode.open', uri);
    else if (action === 'reveal-in-project') await vscode.commands.executeCommand('revealInExplorer', uri);
    else await vscode.commands.executeCommand('revealFileInOS', uri);
  }

  /** The UI-selected Claude model, reconciled against the resolved catalog. */
  private _thinkingEffortCapability(
    conversationId: string,
    runtimeId: AgentId,
    modelId: string | undefined,
  ): ThinkingEffortCapability {
    const live = this._liveThinkingEffortCapabilities.get(conversationId)?.[runtimeId];
    if (live) return live;
    if (runtimeId === 'opencode') {
      return { selectable: [], source: 'runtime-live', supportsAppliedValue: false };
    }
    const provider = runtimeId === 'codex' ? 'codex' : 'anthropic';
    const model = modelCatalog.getModel(provider, modelId);
    return {
      selectable: [...(model?.thinkingEffort?.levels ?? [])],
      ...(model?.thinkingEffort?.defaultLevel ? { defaultLevel: model.thinkingEffort.defaultLevel } : {}),
      source: 'model-catalog',
      supportsAppliedValue: false,
    };
  }

  private _reconciledClaudeModel(): string {
    return this._reconciledClaudeModelChoice().id;
  }

  private _reconciledClaudeModelChoice(): modelCatalog.RequestedModelResolution {
    return modelCatalog.resolveRequestedModel('anthropic', this._savedClaudeModel(), 'claude-code');
  }

  /**
   * The Claude model the user chose, or undefined when they chose none. The
   * contributed default is empty: a contributed default always wins over a
   * `get()` fallback, so a model id there would bypass the catalog default and
   * be reported as a replaced saved model on a fresh profile.
   */
  private _savedClaudeModel(): string | undefined {
    return vscode.workspace.getConfiguration('ritemark.ai').get<string>('selectedModel') || undefined;
  }

  private _activeFileTimer: ReturnType<typeof setTimeout> | undefined;

  private _scheduleActiveFile() {
    if (this._activeFileTimer) clearTimeout(this._activeFileTimer);
    this._activeFileTimer = setTimeout(() => {
      this._activeFileTimer = undefined;
      this._sendActiveFile();
    }, 100);
  }

  private _sendActiveFile() {
    const activeFile = this._getActiveFileContext();
    this._view?.webview.postMessage({
      type: 'active-file-changed',
      path: activeFile?.path ?? null,
      label: activeFile?.label ?? null,
      slide: activeFile?.slide ?? null,
    });
    // Sprint 155 (PR 2): All chats' order follows the document in front. The active file is sent on every tab change
    // and on a file closed, renamed or deleted, which may also take a chat's document away.
    this._scheduleChatDocuments();
  }

  // ── Sprint 155 (PR 2): each chat shows its document (experience 45; `chatDocuments.ts`) ──

  private _chatDocumentsTimer: ReturnType<typeof setTimeout> | undefined;
  private _fileIconTheme: FileIconTheme | null | undefined;
  private _languageLookup: LanguageLookup | undefined;
  /** The documents the last update worked out, for the front document's key. */
  private _chatDocumentsPublisherLast: Record<string, ChatDocumentView> = {};
  /** Real paths, cached between the workspace's file events: a tab change never reads every chat's files again. */
  private readonly _chatRealPaths = new RealPathCache((file) => UnifiedViewProvider._realPathOrNull(file));
  private readonly _chatDocumentsPublisher = new ChatDocumentsPublisher<vscode.WebviewView>({
    view: () => this._view,
    documents: (view) => this._chatDocuments(view.webview),
    front: () => this._frontDocumentPath(),
    post: (view, message) => view.webview.postMessage(message),
  });

  /** One send for a burst of changes. Nothing here moves a tab or the chat: it only redraws the icons and the order. */
  private _scheduleChatDocuments() {
    if (this._chatDocumentsTimer) clearTimeout(this._chatDocumentsTimer);
    this._chatDocumentsTimer = setTimeout(() => {
      this._chatDocumentsTimer = undefined;
      void this._sendChatDocuments().catch(() => { /* the icons wait for the next change */ });
    }, 100);
  }

  /** Ritemark's own file icon theme, read once from the extension (bundle-safe: from the extension's URI). */
  private _iconTheme(): FileIconTheme | null {
    if (this._fileIconTheme !== undefined) return this._fileIconTheme;
    try {
      const file = vscode.Uri.joinPath(this._extensionUri, 'fileicons', 'ritemark-icon-theme.json').fsPath;
      this._fileIconTheme = JSON.parse(fs.readFileSync(file, 'utf8')) as FileIconTheme;
    } catch {
      this._fileIconTheme = null;
    }
    return this._fileIconTheme;
  }

  /** A file's icon as a webview URI, from Ritemark's theme; the theme's default file icon when nothing matches. */
  private _fileIconUri(file: string, webview: vscode.Webview): string {
    const theme = this._iconTheme();
    const kind = vscode.window.activeColorTheme.kind;
    const light = kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
    // An open document's language first (the person may have set it), else the language its name gets
    const languageId = vscode.workspace.textDocuments.find((document) => document.uri.scheme === 'file' && samePath(document.uri.fsPath, file))?.languageId
      ?? this._languages().languageOf(file);
    const iconPath = theme ? resolveFileIcon(theme, file, { kind: light ? 'light' : 'dark', ...(languageId ? { languageId } : {}) }) : undefined;
    const relative = (iconPath ?? './icons/file.svg').replace(/^\.\//, '');
    return webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, 'fileicons', ...relative.split('/'))).toString();
  }

  /** Which language each file name gets, from the installed extensions' `contributes.languages`; built once. */
  private _languages(): LanguageLookup {
    if (!this._languageLookup) {
      const languages: LanguageContribution[] = [];
      for (const extension of vscode.extensions.all) {
        const contributed = (extension.packageJSON as { contributes?: { languages?: unknown } } | undefined)?.contributes?.languages;
        if (Array.isArray(contributed)) languages.push(...(contributed as LanguageContribution[]));
      }
      this._languageLookup = new LanguageLookup(languages);
    }
    return this._languageLookup;
  }

  /**
   * The file a tab shows, if it is a file on disk, and whether the tab is a diff (File changes, Review): a diff
   * shows the file but is not its tab.
   */
  private static _tabFile(tab: vscode.Tab | undefined): { uri: vscode.Uri; isDiff: boolean } | undefined {
    const input = tab?.input;
    const isDiff = input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff;
    const uri = isDiff
      ? (input as vscode.TabInputTextDiff | vscode.TabInputNotebookDiff).modified
      : input && typeof input === 'object' && 'uri' in input ? (input as { uri: unknown }).uri : undefined;
    return uri instanceof vscode.Uri && uri.scheme === 'file' ? { uri, isDiff } : undefined;
  }

  /**
   * The document in front, as its real path. When it is a chat's document, that document's own key, compared the
   * platform's way (`samePath`), so All chats' order never misses it over a drive letter's case.
   */
  private _frontDocumentPath(): string | null {
    const front = UnifiedViewProvider._tabFile(vscode.window.tabGroups.activeTabGroup.activeTab);
    const real = front ? this._chatRealPaths.get(front.uri.fsPath) : null;
    if (!real) return null;
    const documents = this._chatDocumentsPublisherLast;
    for (const document of Object.values(documents)) if (samePath(document.path, real)) return document.path;
    return real;
  }

  /** A real path, or null when the file is gone. */
  private static _realPathOrNull(file: string): string | null {
    try {
      return fs.realpathSync.native(file);
    } catch {
      return null;
    }
  }

  /** Every chat's document in this project, read from the index (no record is opened). */
  private async _chatDocuments(webview: vscode.Webview): Promise<Record<string, ChatDocumentView>> {
    const chats = await this._conversationController.changedFilesByChat();
    const documents = chatDocumentsFor(chats, (file) => this._chatRealPaths.get(file), (file) => this._fileIconUri(file, webview));
    this._chatDocumentsPublisherLast = documents;
    return documents;
  }

  /**
   * Sends overlap (a conversation change and a tab change a moment apart): only the newest one posts, and it reads
   * the tab in front after its await, so an older send can never put a stale order back (`ChatDocumentsPublisher`).
   */
  private async _sendChatDocuments(): Promise<void> {
    await this._chatDocumentsPublisher.send();
  }

  /**
   * The person's click on the head's icon: the chat's document comes forward — its open tab in its own group, or a
   * new tab at the row's end. Runs only from that click; never from a tab change, a chat change or the AI.
   */
  private async _bringChatDocumentForward(conversationId: string): Promise<void> {
    const view = this._view;
    if (!view) return;
    const document = (await this._chatDocuments(view.webview))[conversationId];
    // The cache may not have seen the file go yet: the click asks the disk once
    if (document && !fs.existsSync(document.openPath)) this._chatRealPaths.clear();
    if (!document || !fs.existsSync(document.openPath)) {
      // The file went between the drawing and the click: the icon goes too
      this._scheduleChatDocuments();
      return;
    }
    const groups = (): vscode.TabGroup[] => [...vscode.window.tabGroups.all];
    const facts = (): TabGroupFact[] => groups().map((group) => ({
      viewColumn: group.viewColumn,
      isActive: group.isActive,
      tabs: group.tabs.map((tab) => {
        const file = UnifiedViewProvider._tabFile(tab);
        return { path: file ? this._chatRealPaths.get(file.uri.fsPath) : null, isActive: tab.isActive, isDiff: file?.isDiff ?? false };
      }),
    }));
    await bringDocumentForward(document.path, {
      groups: facts,
      reveal: async (groupIndex, tabIndex) => {
        const group = groups()[groupIndex];
        const tab = group?.tabs[tabIndex];
        const file = UnifiedViewProvider._tabFile(tab);
        if (!group || !tab || !file || file.isDiff) return;
        const uri = file.uri;
        const options = { viewColumn: group.viewColumn };
        // The tab's own editor, so the open finds this tab and never opens the file a second time in another one
        const input = tab.input;
        if (input instanceof vscode.TabInputCustom) await vscode.commands.executeCommand('vscode.openWith', uri, input.viewType, options);
        else if (input instanceof vscode.TabInputNotebook) await vscode.commands.executeCommand('vscode.openWith', uri, input.notebookType, options);
        else if (input instanceof vscode.TabInputText) await vscode.commands.executeCommand('vscode.openWith', uri, 'default', options);
        else await vscode.commands.executeCommand('vscode.open', uri, options);
      },
      // `vscode.open` routes through the editor associations: a .md opens in Ritemark's editor
      open: async (file) => { await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file), { preview: false }); },
      moveActiveToEnd: async () => { await vscode.commands.executeCommand('moveActiveEditor', { to: 'last', by: 'tab' }); },
      // Both sides are real paths; compared the platform's way
      samePath: (a, b) => samePath(a, b),
      // A custom editor's tab (Ritemark's .md) may show after `vscode.open` resolved: the move waits for it
      onDidChangeTabs: (listener) => vscode.window.tabGroups.onDidChangeTabs(listener),
    }, document.openPath);
  }

  /**
   * Sprint 136 (Windows round 5): a message sent while the browser's share question waits on this sheet waits for
   * the person's answer (`BrowserContextStore.waitForAnswer`). Stop ends the wait from the moment it starts. A sheet
   * out of sight asks nothing, so nothing waits.
   */
  private async _waitForShareAnswer(conversationIds: string[]): Promise<ShareWaitResult> {
    if (!this._view?.visible) return { outcome: 'answered' };
    const wait = BrowserContextStore.instance.waitForAnswer(() => this._sendActiveBrowserContext());
    for (const id of conversationIds) this._shareWaits.set(id, wait.stop);
    try {
      return await wait.done;
    } finally {
      for (const id of conversationIds) {
        if (this._shareWaits.get(id) === wait.stop) this._shareWaits.delete(id);
      }
    }
  }

  private async _sendActiveBrowserContext() {
    const snapshot = await BrowserContextStore.instance.refreshMetadata();
    // Sprint 134 (R20): the share question waits on this sheet, about the page in front; no dialog (#455).
    const question = await BrowserContextStore.instance.ensureSharedForActiveTab();
    if (question.kind === 'show') {
      this._view?.webview.postMessage({ type: 'browser:share-question', pageId: question.question.pageId, title: question.question.title } satisfies BrowserShareQuestionMessage);
    } else if (question.kind === 'clear') {
      this._view?.webview.postMessage({ type: 'browser:share-question-clear' } satisfies BrowserShareQuestionClearMessage);
    }
    const post = BrowserContextStore.instance.getLastSnapshot() ?? snapshot;

    // Sprint 78 (#73): when annotation mode is active, capture a fresh
    // viewport screenshot so the Composer can show a thumbnail chip instead
    // of the plain URL chip. The screenshot is encoded as a data URL and
    // sent only when annotation mode is on — normal-mode polls skip the
    // (expensive) Playwright capture entirely.
    //
    // Cache: re-use the last captured screenshot as long as the URL hasn't
    // changed AND the capture is recent (ANNOTATION_SCREENSHOT_TTL_MS). The TTL
    // re-captures same-URL viewport changes (scroll, modals) within a few
    // seconds while still avoiding a Playwright screenshot on every 1500ms
    // poll cycle.
    let screenshotPreview: { dataUrl: string } | null = null;
    if (post?.annotationMode && post.sharedWithAgent && post.url) {
      const cache = this._annotationScreenshotCache?.url === post.url ? this._annotationScreenshotCache : null;
      const cacheIsFresh = cache !== null
        && Date.now() - cache.capturedAt < UnifiedViewProvider.ANNOTATION_SCREENSHOT_TTL_MS;
      if (cache && cacheIsFresh) {
        // URL unchanged and capture is recent — reuse cached screenshot.
        screenshotPreview = { dataUrl: cache.dataUrl };
      } else {
        // URL changed, cache expired, or no cache — capture fresh screenshot.
        try {
          const result = await vscode.commands.executeCommand<unknown>('workbench.action.browser.captureActiveViewport');
          if (result && typeof result === 'object' && 'screenshot' in result) {
            const sr = (result as { screenshot?: { mimeType: string; base64: string } }).screenshot;
            if (sr?.mimeType && sr?.base64) {
              const dataUrl = `data:${sr.mimeType};base64,${sr.base64}`;
              this._annotationScreenshotCache = { url: post.url, dataUrl, capturedAt: Date.now() };
              screenshotPreview = { dataUrl };
            }
          }
        } catch {
          // Screenshot capture failed — handled by the stale-cache fallback below.
        }
        if (!screenshotPreview && cache) {
          // Capture failed or returned nothing — keep showing the stale
          // thumbnail for the same URL instead of flickering back to the URL chip.
          screenshotPreview = { dataUrl: cache.dataUrl };
        }
      }
    } else {
      // Annotation mode off — clear cache so next activation gets a fresh shot.
      this._annotationScreenshotCache = null;
    }

    this._view?.webview.postMessage({
      type: 'active-browser-changed',
      context: post?.url ? {
        url: post.url,
        title: post.title,
        sharedWithAgent: post.sharedWithAgent === true,
        annotationMode: post.annotationMode === true,
        screenshotPreview,
        error: post.error,
      } : null,
    });
  }

  private _refreshBrowserContextPolling() {
    const shouldPoll = this._view?.visible === true;
    if (shouldPoll && !this._browserContextPoll) {
      void this._sendActiveBrowserContext();
      this._browserContextPoll = setInterval(() => {
        void this._sendActiveBrowserContext();
      }, 1500);
    } else if (!shouldPoll && this._browserContextPoll) {
      clearInterval(this._browserContextPoll);
      this._browserContextPoll = null;
    }
  }

  private _executeToolInEditor(
    toolName: string,
    args: Record<string, unknown>,
    selection: EditorSelection
  ) {
    vscode.commands.executeCommand('ritemark.executeAITool', { toolName, args, selection });
  }

  /**
   * Get the active file context from the editor.
   * Uses tabGroups API which works for both TextEditor and custom editors (Ritemark).
   *
   * #485: only the tab in front of the active desk counts. With Home, Tasks, a
   * terminal or a page in front there is no file, and a file that no longer
   * exists is no context: the agent would be pointed at nothing. (This used to
   * fall back to the last text editor, which kept a closed file in the chip.)
   * `label` names a task card by its title (#477).
   */
  /**
   * The slide the person is on in an open deck view of a file (17 November), set once Decks is composed
   * (`connectCurrentSlide`); none before that.
   */
  private _currentSlideOf: ((fsPath: string) => CurrentSlide | null) | null = null;

  /** Sprint 162 PR 5: the AI's theme changes (`decks/themeAi.ts`), once decks are composed. */
  private _themeChanges: Pick<ThemeAi, 'undo' | 'show' | 'openTheme'> | null = null;

  public connectLiveDeckPublisher(publisher: DeckPublisher): void {
    this._liveDeckPublisher = publisher;
  }

  private _startLiveDeckTurn(conversationId: string) {
    this._liveDeckTurns.get(conversationId)?.dispose();
    if (!this._liveDeckPublisher) return;
    const turn = trackLiveDeckTurn(this._liveDeckPublisher);
    this._liveDeckTurns.set(conversationId, turn);
    return turn;
  }

  private _finishAfterLiveDeck(
    conversationId: string,
    turn: ReturnType<typeof trackLiveDeckTurn> | undefined,
    files: string[] | undefined,
    isCurrent: () => boolean,
    complete: (steps?: LiveDeckStep[]) => void,
  ): void {
    if (!isCurrent()) return;
    const waiting = turn?.finish(files ?? []);
    const close = (steps?: LiveDeckStep[]) => {
      if (this._liveDeckTurns.get(conversationId) === turn) this._liveDeckTurns.delete(conversationId);
      if (isCurrent()) complete(steps?.length ? steps : undefined);
    };
    if (!waiting) {
      close();
      return;
    }
    void waiting.then(close, () => close());
  }

  /**
   * Sprint 162 PR 5 (step-3-themes.md, frame 13): a theme change the AI made is shown under its reply in the chat it came
   * from (See what changed, Undo, Open the theme), and what Undo did is said there.
   */
  public connectThemeChanges(source: ThemeAi): vscode.Disposable {
    this._themeChanges = source;
    const subscriptions = [
      source.onDidAdd(({ conversationId, chip }) => { void this._view?.webview.postMessage({ type: 'theme-change/add', conversationId, change: chip }); }),
      source.onDidUndo(({ id, words }) => { void this._view?.webview.postMessage({ type: 'theme-change/undone', id, words }); }),
    ];
    return { dispose: () => { for (const subscription of subscriptions) subscription.dispose(); this._themeChanges = null; } };
  }

  /**
   * Decks (17 November): the active file's context names the slide the person is on when the file is an open deck,
   * and the chip follows that slide as it changes.
   */
  public connectCurrentSlide(source: { currentSlideOf: (fsPath: string) => CurrentSlide | null; onDidChangeCurrentSlide: vscode.Event<void> }): vscode.Disposable {
    this._currentSlideOf = (fsPath) => source.currentSlideOf(fsPath);
    const listener = source.onDidChangeCurrentSlide(() => this._scheduleActiveFile());
    return { dispose: () => { listener.dispose(); this._currentSlideOf = null; } };
  }

  private _getActiveFileContext(): ActiveFileContext | undefined {
    const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const input = activeTab?.input;
    if (input instanceof vscode.TabInputTextDiff) {
      return this._fileContextFor(input.modified);
    }
    if (input && typeof input === 'object' && 'uri' in input) {
      const uri = (input as { uri: vscode.Uri }).uri;
      const viewType = (input as { viewType?: string }).viewType;

      // Sprint 108: the Transcript Workbench's document is an AUDIO file. Hand
      // the agent the saved transcript instead — a path to an .m4a is not
      // context, it is a file it will fail to read. Until the user saves,
      // there is nothing readable to offer, and saying nothing is honest.
      if (viewType === TRANSCRIPT_WORKBENCH_VIEW_TYPE) {
        const document = transcriptDocumentFor(uri.fsPath);
        return document
          ? { path: vscode.workspace.asRelativePath(document) }
          : undefined;
      }

      // A deck's slide only while the deck view is the tab in front: never its raw text or a diff (17 November)
      return this._fileContextFor(uri, viewType === RITEMARK_EDITOR_VIEW_TYPE);
    }

    return undefined;
  }

  private _fileContextFor(uri: vscode.Uri, withSlide = false): ActiveFileContext | undefined {
    if (uri.scheme === 'file' && !fs.existsSync(uri.fsPath)) return undefined;
    const openDocument = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri.toString());
    // Only a file with front matter can be a card; skip the parse for every other document.
    const text = openDocument && uri.fsPath.toLowerCase().endsWith('.md') ? openDocument.getText() : '';
    const label = text.startsWith('---') ? cardTitleOf(text) : null;
    const slide = withSlide && uri.scheme === 'file' ? this._currentSlideOf?.(uri.fsPath) ?? null : null;
    return {
      path: vscode.workspace.asRelativePath(uri),
      selection: this._currentSelection.isEmpty ? undefined : this._currentSelection.text,
      ...(label ? { label } : {}),
      ...(slide ? { slide } : {}),
    };
  }

  private _getHtmlForWebview(webview: vscode.Webview, columnShownSince: number): string {
    const nonce = this._getNonce();

    // Match the editor provider's cache policy. Without a content version this
    // sidebar can keep executing a previous release's webview bundle while the
    // extension host has already updated its message contract.
    const scriptPath = vscode.Uri.joinPath(this._extensionUri, 'media', 'webview.js');
    const scriptBaseUri = webview.asWebviewUri(scriptPath).toString();
    const scriptUri = versionedWebviewAssetUri(scriptBaseUri, scriptPath.fsPath);
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} https: data:; font-src ${webview.cspSource} data:;">
  <title>Ritemark AI</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background) !important;
    }
  </style>
  ${aiStartingMarkHead(nonce, columnShownSince)}
</head>
<body>
  <div id="root" data-editor-type="ai-sidebar"></div>
  ${aiStartingMarkBody()}
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  private _getNonce(): string {
    let text = '';
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
      text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
  }

  /**
   * Bug #33: after an agent finishes writing files, nudge the file provider
   * (a stat of each parent folder) and refresh Documents, so it doesn't show
   * stale state when the file watcher missed the agent's writes.
   *
   * The refresh passes `{ reveal: false }` (patch 002): VS Code's refresh
   * command otherwise OPENS Documents, which switched the left column away
   * from where the person left it at the end of every turn (Sprint 130 for
   * cards, #487 for every chat).
   */
  private _refreshExplorerForAgentWrites(filesModified: string[] | undefined): void {
    const parentDirs = new Set<string>();
    if (filesModified) {
      for (const file of filesModified) {
        const parent = file.replace(/[/\\][^/\\]+$/, '');
        if (parent && parent !== file) parentDirs.add(parent);
      }
    }
    void Promise.all(
      Array.from(parentDirs).map((dir) =>
        vscode.workspace.fs.stat(vscode.Uri.file(dir)).then(undefined, () => undefined)
      )
    ).then(() => vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer', { reveal: false }))
      .then(undefined, () => undefined);
  }

  // ── Runtime sessions (Sprint 99) ─────────────────────────────────────

  /**
   * A confirmed handoff makes every other runtime attachment for this
   * conversation stale. Interrupt upstream work, release its provider context,
   * and leave sibling conversations untouched.
   */
  private _disposeOtherRuntimeSessions(conversationId: string, targetAgentId: AgentId): void {
    const byAgent = this._runtimeSessions.get(conversationId);
    if (!byAgent) return;
    for (const [agentId, session] of [...byAgent.entries()]) {
      if (agentId === targetAgentId) continue;
      void session.cancel().catch(() => { /* stale runtime may already be unavailable */ });
      this._disposeRuntimeSession(conversationId, agentId);
    }
    if (byAgent.size === 0) this._runtimeSessions.delete(conversationId);
  }

  private _disposeRuntimeSession(conversationId: string, agentId: AgentId): void {
    this._runtimeRegistry.get(agentId)?.disposeSession(conversationId);
    this._roleContextHashes.delete(`${conversationId}::${agentId}`);
    const byAgent = this._runtimeSessions.get(conversationId);
    byAgent?.delete(agentId);
    if (byAgent?.size === 0) this._runtimeSessions.delete(conversationId);
    const liveCapabilities = this._liveThinkingEffortCapabilities.get(conversationId);
    if (liveCapabilities) {
      delete liveCapabilities[agentId];
      if (Object.keys(liveCapabilities).length === 0) {
        this._liveThinkingEffortCapabilities.delete(conversationId);
      }
    }
  }

  /** Release one app-global runtime kind across every attached conversation. */
  private _disposeRuntimeSessionsForAgent(agentId: AgentId): void {
    for (const conversationId of Array.from(this._runtimeSessions.keys())) {
      this._disposeRuntimeSession(conversationId, agentId);
      if (!this._runtimeSessions.has(conversationId)) {
        this._runtimeSessionLastUsed.delete(conversationId);
      }
    }
  }

  /** Checkpoint only this provider's active turns, then release only its sessions. */
  private async _releaseRuntimeSessionsForAgent(agentId: AgentId): Promise<void> {
    const conversationIds = Array.from(this._runtimeSessions.entries())
      .filter(([, sessions]) => sessions.has(agentId))
      .map(([conversationId]) => conversationId);
    try {
      await this._conversationController.interruptRuntimeAttachments(
        conversationIds,
        'runtime-released',
        agentId,
      );
    } catch (error) {
      // Availability is app-global and must still advance even if one durable
      // conversation checkpoint is temporarily unavailable. The controller's
      // write remains authoritative and recoverable on its next reconciliation.
      console.error(`[Agent Chat] Could not checkpoint ${agentId} sessions before release:`, error);
    } finally {
      // An invalid credential/runtime must never keep a stale live session,
      // even when durable interruption checkpointing itself reports an error.
      this._disposeRuntimeSessionsForAgent(agentId);
    }
  }

  /**
   * Open, or re-configure, this conversation's session with a runtime.
   *
   * Reuse is strictly per conversation: a warm session keeps that chat's context
   * across turns, and no conversation is ever handed another's session.
   */
  private async _openRuntimeSession(
    conversationId: string,
    agentId: AgentId,
    runtime: AgentRuntime,
    config: RuntimeSessionConfig,
  ): Promise<RuntimeSession> {
    await this._ensureRuntimeAttachmentCapacity(conversationId);
    let byAgent = this._runtimeSessions.get(conversationId);
    if (!byAgent) {
      byAgent = new Map<AgentId, RuntimeSession>();
      this._runtimeSessions.set(conversationId, byAgent);
    }

    const session = await runtime.createSession(conversationId, config);
    byAgent.set(agentId, session);
    this._runtimeSessionLastUsed.set(conversationId, Date.now());
    return session;
  }

  private _findRuntimeSession(
    conversationId: string | undefined,
    agentId: AgentId,
  ): RuntimeSession | undefined {
    const resolvedConversationId = conversationId ?? DEFAULT_CONVERSATION_ID;
    const session = this._runtimeSessions.get(resolvedConversationId)?.get(agentId);
    if (session) this._runtimeSessionLastUsed.set(resolvedConversationId, Date.now());
    return session;
  }

  /**
   * Sprint 128: reports from Claude that outlive a turn. Background task cards
   * and the live set, and the turn Claude opens itself when background work
   * finishes. These hooks close over the conversation only — never over a
   * human turn's token — so they stay valid between human turns.
   */
  private _claudeLiveHooks(
    conversationId: string,
    agentId: AgentId,
    bindingGeneration: number,
    hostConversationEnabled: boolean,
    usesApiKey = false,
  ): import('../agent/types').AgentLiveHooks {
    const post = (message: Record<string, unknown>) => this._view?.webview.postMessage({ conversationId, agentId, ...message });
    let runtimeTurnId: string | null = null;
    let liveDeckTurn: ReturnType<typeof trackLiveDeckTurn> | undefined;
    return {
      onTaskProgress: (progress) => post({ type: 'agent-task-progress', progress }),
      onBackgroundTasks: (tasks) => post({ type: 'agent-background-tasks', tasks }),
      onTasksEndedWithSession: (count) => post({ type: 'agent-background-tasks', tasks: [], endedCount: count }),
      onRuntimeTurnStart: () => {
        const turnId = randomUUID();
        runtimeTurnId = turnId;
        liveDeckTurn = this._startLiveDeckTurn(conversationId);
        this._activeConversationTurnIds.set(conversationId, turnId);
        post({ type: 'agent-turn-started', turnId, origin: 'background-task' });
        this._runConversationCheckpoint(conversationId, () => this._conversationController.beginRuntimeInitiatedTurn({
          conversationId,
          bindingGeneration,
          runtimeId: agentId,
          turnId,
          text: RUNTIME_TURN_HEADER,
        }), hostConversationEnabled);
      },
      onRuntimeTurnProgress: (progress) => post({ type: 'agent-progress', progress }),
      // Outside a human turn (a background subagent, or Claude's own turn) an
      // 'ask'-mode approval or a question reaches the same gate and cards.
      onToolApproval: (request) => {
        this._runConversationCheckpoint(conversationId, () => this._conversationController.attentionRuntimeTurn({
          conversationId,
          bindingGeneration,
          runtimeId: agentId,
          attentionKind: 'approval',
          prompt: request.kind === 'shell-command' ? (request.command ?? 'Command approval') : (request.filePath ?? 'Approval required'),
        }), hostConversationEnabled);
        void this._approvalGate.request({
          requestId: request.toolUseId,
          agentId,
          kind: request.kind,
          filePath: request.filePath,
          command: request.command,
          conversationId,
        });
      },
      onQuestion: (question) => post({ type: 'agent-question', question }),
      onRuntimeTurnComplete: (result) => {
        const turnId = runtimeTurnId ?? undefined;
        runtimeTurnId = null;
        const tracking = liveDeckTurn;
        liveDeckTurn = undefined;
        const isCurrent = () => !turnId || this._activeConversationTurnIds.get(conversationId) === turnId;
        this._finishAfterLiveDeck(conversationId, tracking, result.filesModified, isCurrent, liveDeckSteps => {
          if (turnId && this._activeConversationTurnIds.get(conversationId) === turnId) {
            this._activeConversationTurnIds.delete(conversationId);
          }
          const errorPresentation = isCancelledError(result.error)
            ? (result.error ? { message: result.error } : undefined)
            : presentRuntimeError(agentId, result.error, undefined, { code: result.errorCode, usesApiKey, names: modelNamesFor(agentId) });
          const error = errorPresentation?.message;
          const failureKind = errorPresentation?.failureKind;
          const errorKind = errorPresentation && 'errorKind' in errorPresentation ? errorPresentation.errorKind : undefined;
          const errorDetail = errorPresentation && 'errorDetail' in errorPresentation ? errorPresentation.errorDetail : undefined;
          // Read the person's Stop before the result is posted, so a stopped follow-up says Stopped
          // in the sheet too, not Done (Sprint 139, as the person's own turns).
          const cancelled = this._consumeCancelIntent(conversationId, turnId);
          post({
            type: 'agent-result',
            liveDeckSteps,
            text: result.text ?? '',
            filesModified: result.filesModified ?? [],
            metrics: result.metrics ?? { durationMs: 0, costUsd: null, model: null },
            error,
            failureKind,
            ...(errorKind ? { errorKind } : {}),
            ...(errorDetail ? { errorDetail } : {}),
            ...(cancelled ? { stopped: true } : {}),
          });
          this._refreshExplorerForAgentWrites(result.filesModified);
          const status: 'completed' | 'failed' | 'cancelled' = cancelled ? 'cancelled' : error ? 'failed' : 'completed';
          // No title generation: the conversation already has its title.
          this._runConversationCheckpoint(conversationId, () => this._conversationController.completeRuntimeTurn({
            conversationId,
            bindingGeneration,
            runtimeId: agentId,
            turnId,
            text: result.text ?? '',
            status,
            error,
            failureKind,
            ...(status === 'failed' && errorKind ? { errorKind } : {}),
            ...(status === 'failed' && errorDetail ? { errorDetail } : {}),
            liveDeckSteps,
            activeDurationMs: turnActiveDurationMs(result.metrics),
            filesModified: result.filesModified ?? [],
          }), hostConversationEnabled);
          if (failureKind === 'authentication' || failureKind === 'api-key-authentication') {
            this._disposeRuntimeSessionsForAgent('claude-code');
            clearSetupCache();
            emitClaudeStatusInvalidated('authentication-failed');
          }
        });
      },
    };
  }

  /** Tear down one conversation's sessions, leaving every other conversation alone. */
  private _disposeRuntimeSessions(conversationId: string): void {
    const byAgent = this._runtimeSessions.get(conversationId);
    if (!byAgent) return;
    for (const agentId of byAgent.keys()) {
      this._runtimeRegistry.get(agentId)?.disposeSession(conversationId);
    }
    this._runtimeSessions.delete(conversationId);
    this._runtimeSessionLastUsed.delete(conversationId);
    this._activeRuntimeTurnTokens.delete(conversationId);
    this._liveDeckTurns.get(conversationId)?.dispose();
    this._liveDeckTurns.delete(conversationId);
    this._liveThinkingEffortCapabilities.delete(conversationId);
    for (const key of [...this._roleContextHashes.keys()]) if (key.startsWith(`${conversationId}::`)) this._roleContextHashes.delete(key);
  }

  private async _ensureRuntimeAttachmentCapacity(incomingConversationId: string): Promise<void> {
    const capacity = isEnabled('parallelChats')
      ? PARALLEL_RUNTIME_ATTACHMENT_LIMIT
      : SINGLE_RUNTIME_ATTACHMENT_LIMIT;
    while (true) {
      const attachments = await Promise.all(Array.from(this._runtimeSessions.keys()).map(async (conversationId) => {
        try {
          const record = await this._conversationController.runtimeConversation(conversationId);
          return {
            conversationId,
            lifecycle: record.lifecycle,
            lastUsedAt: this._runtimeSessionLastUsed.get(conversationId) ?? 0,
          };
        } catch {
          // A live session without a current-project durable record is unsafe to
          // reuse. Treat it as idle so the bounded pool releases it first.
          return {
            conversationId,
            lifecycle: { state: 'idle' } as const,
            lastUsedAt: this._runtimeSessionLastUsed.get(conversationId) ?? 0,
          };
        }
      }));
      const decision = decideRuntimeAttachmentCapacity({
        attachments,
        incomingConversationId,
        currentConversationId: this._selectedConversationId,
        capacity,
      });
      if (decision.kind === 'available') return;
      if (decision.kind === 'blocked') throw new Error(decision.message);
      this._disposeRuntimeSessions(decision.conversationId);
    }
  }

  private _disposeAllRuntimeSessions(): void {
    for (const conversationId of Array.from(this._runtimeSessions.keys())) {
      this._disposeRuntimeSessions(conversationId);
    }
    this._liveThinkingEffortCapabilities.clear();
  }

  private async _stopConversationSessions(conversationId: string): Promise<void> {
    const byAgent = this._runtimeSessions.get(conversationId);
    if (!byAgent) return;
    await Promise.all(Array.from(byAgent.values()).map((session) => session.cancel()));
    this._disposeRuntimeSessions(conversationId);
  }

  private _runConversationCheckpoint(
    conversationId: string,
    operation: () => Promise<unknown>,
    enabled = true,
  ): void {
    void this._queueConversationCheckpoint(conversationId, operation, enabled)
      .catch((error: unknown) => this._handleConversationCheckpointError(error));
  }

  private _queueConversationCheckpoint(
    conversationId: string,
    operation: () => Promise<unknown>,
    enabled = true,
  ): Promise<void> {
    if (!enabled) return Promise.resolve();
    const previous = this._conversationCheckpointQueues.get(conversationId) ?? Promise.resolve();
    const next = previous.catch(() => { /* prior caller reports its own failure */ })
      .then(async () => { await operation(); });
    this._conversationCheckpointQueues.set(conversationId, next);
    void next.catch(() => { /* caller owns reporting */ }).then(() => {
      if (this._conversationCheckpointQueues.get(conversationId) === next) {
        this._conversationCheckpointQueues.delete(conversationId);
      }
    });
    return next;
  }

  private _handleConversationCheckpointError(error: unknown): void {
    if (error instanceof ConversationStoreError
      && ['deleted', 'not-found', 'stale-binding'].includes(error.code)) {
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error('[Conversations] Runtime checkpoint failed:', error);
    void this._view?.webview.postMessage({
      type: 'conversation/store-status',
      state: 'degraded',
      message: `Conversation checkpoint failed: ${message}`,
    });
  }

  private _continuationHostSecret(): Promise<string> {
    if (this._continuationHostSecretPromise) return this._continuationHostSecretPromise;
    this._continuationHostSecretPromise = (async () => {
      const key = 'ritemark.conversation-continuation.installation-secret.v1';
      const existing = await this._secrets?.get(key);
      if (existing) return existing;
      const created = randomBytes(32).toString('hex');
      await this._secrets?.store(key, created);
      return created;
    })();
    return this._continuationHostSecretPromise;
  }

}

/** Sprint 139 (E1): Claude's own stop reads as a stop, never as a failure to classify. */
function isCancelledError(error: string | undefined): boolean {
  return Boolean(error && /^execution cancell?ed$/i.test(error.trim()));
}

/** Sprint 139 (R4): the catalog's labels for a runtime's models, for the turn's sentence. */
function modelNamesFor(runtimeId: AgentId): { label(modelId: string): string | undefined } {
  const provider = catalogProviderOf(runtimeId);
  return {
    label: (modelId) => (provider ? modelCatalog.getModel(provider, modelId)?.label : undefined)
      ?? (provider === 'opencode' ? modelCatalog.getModels('opencode').find((entry) => entry.id.endsWith(`/${modelId}`))?.label : undefined),
  };
}

/**
 * The model catalog's provider key per runtime; a table, so a new runtime must name its own. Gemini has none: Google's
 * agent decides which models a plan gets, so its list comes live from its session (Sprint 180 PR 3), and the catalog's
 * `gemini` provider is Flows' Gemini API, not this.
 */
const CATALOG_PROVIDER: Record<AgentId, 'anthropic' | 'codex' | 'opencode' | null> = { 'claude-code': 'anthropic', codex: 'codex', opencode: 'opencode', gemini: null };

function catalogProviderOf(runtimeId: AgentId): 'anthropic' | 'codex' | 'opencode' | null {
  return CATALOG_PROVIDER[runtimeId];
}

/** Sprint 139 (#417, R6): the turn's substitution, from the chat's own saved model (`runtime/modelSubstitution.ts`). */
function turnModelSubstitution(
  runtimeId: AgentId,
  chatSavedModel: string | undefined,
  appWideClaudeModel: modelCatalog.RequestedModelResolution | undefined,
  turnModel: string | undefined,
): { from: string; to: string } | undefined {
  const provider = catalogProviderOf(runtimeId);
  return modelSubstitutionForTurn({
    runtimeId,
    chatSavedModel,
    turnModel,
    catalog: { idOf: (id) => (provider ? modelCatalog.getModel(provider, id)?.id : undefined) },
    appWideSubstitution: () => modelCatalog.substitutionForTurn('anthropic', appWideClaudeModel, turnModel),
  });
}

/** Sprint 127 R6: one transcript line naming the requested and the used model. */
function modelSubstitutionNotice(runtimeId: AgentId, requested: string, usedId: string): string {
  const provider = catalogProviderOf(runtimeId);
  const used = (provider ? modelCatalog.getModel(provider, usedId)?.label : undefined) ?? usedId;
  return `${requested} isn't available right now — using ${used}.`;
}
