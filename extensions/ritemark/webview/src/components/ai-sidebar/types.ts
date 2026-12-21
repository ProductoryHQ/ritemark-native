import type { RuntimeAvailability } from '../../../../src/runtime/availability';
import type { AnswerFeedbackResult, AnswerReactionResult, AnswerReactionsMessage, OpenAnswerFeedbackResult } from '../../../../src/feedback/answerFeedbackProtocol';
/**
 * AI Sidebar Types
 *
 * Mirrors the message protocol used between UnifiedViewProvider and the webview.
 */

import type { AgentId } from '../../../../src/agent/types';
import type { RoleMessagesMessageV1, RoleTurnContextMessageV1, RolesListMessageV1, TeamRoleV1 } from '../../../../src/roles/teamTypes';
import type { ReachSnapshotV1 } from '../../../../src/runtime/reach';
import type { StartingPlacesByAgent, StartingReadyRequest } from '../../../../src/guidance/startingPlace';
import type { ToolStep } from '../../../../src/runtime/toolStep';
import type { AgentSidebarProtocolMessage, ComposerSignInBrowserState, ComposerSignInResult, SheetSignInAttentionMessage, SheetSignInMessage } from '../../../../src/views/agentSidebarProtocol';
import type { LiveDeckStep } from '../../../../src/conversations/types';
import type { ChatDocumentView } from '../../../../src/views/chatDocuments';
import type { RuntimeErrorDetail, RuntimeErrorKind } from '../../../../src/runtime/turnFailureCopy';
import type { CurrentSlide, SlideAtSend } from '../../../../src/decks/currentSlide';

import type { ChatFilesPickedMessage } from '../../../../src/views/chatAttachmentProtocol';

export type { PickChatFilesMessage } from '../../../../src/views/chatAttachmentProtocol';
export type { RuntimeErrorDetail, RuntimeErrorKind } from '../../../../src/runtime/turnFailureCopy';

// ── Agent types (mirrored from extension src/agent/types.ts) ──

export type { AgentId } from '../../../../src/agent/types';
export type RuntimeFailureKind = 'authentication' | 'api-key-authentication';
export type ThinkingEffort = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
export type ExplicitThinkingEffort = Exclude<ThinkingEffort, 'auto'>;

export interface ModelThinkingEffort {
  levels: ExplicitThinkingEffort[];
  defaultLevel?: ExplicitThinkingEffort;
}

export interface ThinkingEffortCapability {
  selectable: ExplicitThinkingEffort[];
  defaultLevel?: ExplicitThinkingEffort;
  source: 'model-catalog' | 'runtime-live';
  supportsAppliedValue: boolean;
}

export interface RuntimeCapabilityFlags {
  planFirst: boolean;
  liveModeSwitch: boolean;
  structuredPlanSteps: boolean;
  thinkingEffortSource: 'model-catalog' | 'runtime-live';
  browserContext: boolean;
  /** Sprint 128: background work that outlives a turn, stoppable per task (Claude Code). */
  backgroundWork: boolean;
  /** Sprint 180 PR 3a: may run in a Flow or a scheduled agent. Read by the host only; mirrored so the map matches. */
  unattendedRun: boolean;
  /** Sprint 180 PR 3: offered to a person (Gemini not until PR 6). Mirrored so the map matches. */
  placed: boolean;
}

export interface AgentInfo {
  id: AgentId;
  label: string;
  description: string;
  experimental: boolean;
  requiresApiKey: 'anthropic' | 'openai' | 'byok' | null;
}

export interface ModelOption {
  id: string;
  label: string;
  description: string;
  resolvedModel?: string;
  aliases?: string[];
  isDefault?: boolean;
  thinkingEffort?: ModelThinkingEffort;
  /** Bundled or resolver-hidden row kept for saved selections and omitted from model menus. */
  hidden?: boolean;
}

export type AgentProgressType = 'init' | 'notice' | 'thinking' | 'tool_use' | 'text' | 'plan_text' | 'plan_ready' | 'plan_autonomous' | 'session_reset' | 'done' | 'error' | 'context_overflow' | 'subagent_start' | 'subagent_progress' | 'subagent_done' | 'subagent_update' | 'compacting' | 'compacted';

export interface AgentProgress {
  step?: ToolStep;
  type: AgentProgressType;
  message: string;
  tool?: string;
  file?: string;
  timestamp: number;
  /** For subagent events, the unique ID of the subagent */
  subagentId?: string;
  /** For subagent events, the task description */
  subagentTask?: string;
  /** For subagent events, the parent tool_use_id for correlation */
  parentToolUseId?: string;
  /** Sprint 128: the SDK task behind a subagent card. */
  taskId?: string;
  /** Sprint 128: a subagent card's state, from the SDK task messages. */
  subagentStatus?: 'running' | 'completed' | 'failed' | 'stopped' | 'ended';
  /** Sprint 128: the task runs in the background. */
  backgrounded?: boolean;
}

/** Sprint 128: one entry of the work still running in the background. */
export interface BackgroundTaskSummary {
  taskId: string;
  taskType?: string;
  description?: string;
}

export interface AgentQuestionOption {
  label: string;
  description: string;
}

export interface AgentQuestionItem {
  header: string;
  question: string;
  options: AgentQuestionOption[];
  multiSelect: boolean;
}

export interface AgentQuestion {
  toolUseId: string;
  questions: AgentQuestionItem[];
}

export interface AgentPlanApprovalRequest {
  toolUseId: string;
  /**
   * Full plan markdown from ExitPlanMode's `input.plan` — the canonical
   * source of the plan text shown in the approval card.
   */
  plan?: string;
}

/**
 * Subagent progress tracking for nested agent execution
 */
export interface SubagentProgress {
  id: string;
  parentTurnId: string;
  task: string;
  status: 'running' | 'done' | 'error' | 'stopping' | 'stopped' | 'ended';
  activities: AgentProgress[];
  result?: string;
  timestamp: number;
  /** Sprint 128: the SDK task id (needed to stop it). */
  taskId?: string;
  /** Sprint 128: runs in the background — the turn may have ended before it. */
  backgrounded?: boolean;
  /** Sprint 128: one line of progress, or why a stop failed. */
  detail?: string;
}

export interface AgentMetrics {
  durationMs: number;
  costUsd: number | null;
  model: string | null;
  /** Sprint 103 R7: ms of durationMs spent waiting on the user. */
  waitedMs?: number;
}

/** Sprint 103 R7: headline duration = agent working time, not human wait time. */
export function activeDurationMs(metrics: AgentMetrics): number {
  return Math.max(0, metrics.durationMs - (metrics.waitedMs ?? 0));
}

// ── Chat types ──

export interface EditorSelection {
  text: string;
  isEmpty: boolean;
  from: number;
  to: number;
  /** Surrounding text — used as an unambiguous fingerprint by buildSelectionContextBlock. */
  contextBefore?: string;
  contextAfter?: string;
}

export interface WidgetData {
  toolName: string;
  args: Record<string, unknown>;
  selection: EditorSelection;
  preview: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  widget?: WidgetData;
  timestamp: number;
}

export interface ConversationEntry {
  role: 'user' | 'assistant';
  content: string;
}

// ── File attachment ──

export type AttachmentKind = 'image' | 'pdf' | 'text';

export interface FileAttachment {
  id: string;
  kind: AttachmentKind;
  name: string;           // original filename for display
  data: string;           // base64 for images/PDFs, raw text for text files
  mediaType: string;      // MIME type
  thumbnail?: string;     // data URL for preview (images only)
}

/** @deprecated Use FileAttachment instead */
export type ImageAttachment = FileAttachment;

// ── Setup types (mirrored from extension src/agent/types.ts) ──

export type ClaudeAuthMethod = 'claude-oauth' | 'api-key' | null;
export type ClaudeSetupState = 'not-installed' | 'broken-install' | 'needs-auth' | 'auth-in-progress' | 'ready';
export type ClaudeRepairAction = 'install' | 'repair' | 'reload' | null;
export type AgentEnvironmentRecommendedAction = 'install-git' | 'install-node' | 'reload' | null;

export interface AgentEnvironmentStatus {
  platform: string;
  gitInstalled: boolean;
  nodeInstalled: boolean;
  /** Only a system-installed runtime on Windows needs Git / Node.js; the bundled ones do not. */
  gitRequired: boolean;
  nodeRequired: boolean;
  powershellAvailable: boolean;
  restartRequired: boolean;
  diagnostics: string[];
  recommendedAction: AgentEnvironmentRecommendedAction;
}

// ── Onboarding types ──

export type OnboardingInstallState = 'unknown' | 'missing' | 'installing' | 'installed' | 'failed';
export type OnboardingDependency = 'git' | 'node' | 'claude-cli' | 'codex-cli';

export interface OnboardingStatus {
  platform: 'win32' | 'darwin';
  wingetAvailable: boolean;
  gitInstalled: boolean;
  nodeInstalled: boolean;
  gitRequired: boolean;
  nodeRequired: boolean;
  claudeCliInstalled: boolean;
  claudeCliAuthenticated: boolean;
  codexCliInstalled: boolean;
  codexCliAuthenticated: boolean;
  hasOpenAiKey: boolean;
  hasAnthropicKey: boolean;
  anyAgentReady: boolean;
}

export interface SetupStatus {
  cliInstalled: boolean;
  runnable: boolean;
  cliVersion?: string;
  binaryPath?: string;
  authenticated: boolean;
  authMethod: ClaudeAuthMethod;
  state: ClaudeSetupState;
  diagnostics: string[];
  repairAction: ClaudeRepairAction;
  error: string | null;
}

export interface InstallProgress {
  stage: 'downloading' | 'installing' | 'verifying' | 'login' | 'done' | 'error';
  message: string;
  error?: string;
}

// ── Agent conversation types ──

/**
 * Sprint 162 PR 5: a theme change an AI made in this turn (`decks/themeAi.ts`), shown under its reply with See what
 * changed, Undo and Open the theme. `undone` holds what Undo said, once it ran.
 */
export interface ThemeChangeChipView {
  id: string;
  kind: 'theme' | 'draft';
  themeName: string;
  undone?: string;
}

export interface AgentConversationTurn {
  id: string;
  /** Sprint 186 R8: @Writer sent this message here from another chat ("From: <title>"). */
  from?: { conversationId: string; title: string };
  /** Sprint 162 PR 5: the theme changes this turn made. */
  themeChanges?: ThemeChangeChipView[];
  /**
   * Sprint 128: 'background-task' when Claude opened this turn itself after
   * background work finished. It has no user prompt; the transcript shows a
   * muted header line instead of a user bubble.
   */
  /** Sprint 194 R7: 'role-first' when a role wrote first, unasked; `userPrompt` is then the header line. */
  origin?: 'human' | 'background-task' | 'role-first';
  fromPhone?: true;
  /**
   * Sprint 99 (R5): the conversation this turn belongs to. Optional so
   * pre-Sprint-99 saved conversations still load; the store stamps it on
   * every turn it creates and on every turn it rehydrates from storage.
   */
  conversationId?: string;
  userPrompt: string;
  thinkingEffort?: ThinkingEffort;
  /** Active file path that was included as context (when not skipped) */
  activeFilePath?: string;
  /** A task card's title, shown for that context instead of its file (#477) */
  activeFileLabel?: string;
  attachments?: FileAttachment[];
  activities: AgentProgress[];
  assistantText?: string;
  /** Subagents spawned during this turn */
  subagents?: SubagentProgress[];
  result?: {
    liveDeckSteps?: LiveDeckStep[];
    text: string;
    filesModified: string[];
    /** Absent on a restored turn whose working time was never saved (#488). */
    metrics?: AgentMetrics;
    error?: string;
    failureKind?: RuntimeFailureKind;
    /** Sprint 139 (#376): the failure's kind and its card's data, from the host's one classifier. */
    errorKind?: RuntimeErrorKind;
    errorDetail?: RuntimeErrorDetail;
    /** Sprint 139: a turn the person stopped (live from the host, or the record's cancelled end). */
    stopped?: boolean;
  };
  isRunning: boolean;
  /** Turn ended with a plan that needs user approval */
  isPlan: boolean;
  /** User has approved/rejected this plan */
  planHandled: boolean;
  planDecision?: 'approved' | 'rejected';
  planText?: string;
  pendingQuestion?: AgentQuestion;
  pendingPlanApproval?: AgentPlanApprovalRequest;
  /** Pending file-write / shell-command approval (Ask mode, unified gate). */
  approval?: CodexApprovalRequest;
  timestamp: number;
}

// ── Discovered agents/commands from .claude/ directory ──

export interface DiscoveredAgent {
  id: string;
  name: string;
  description: string;
  filePath: string;
}

export interface DiscoveredCommand {
  id: string;
  name: string;
  description: string;
  source: 'commands' | 'skills';
  filePath: string;
  /** Sprint 186 R9 (sent by the host since discovery.ts knew it): `project` folder or the person's own (`user`). */
  scope?: 'project' | 'user';
  /** Where it was found: `.claude` (claude), `.agents` (codex), or both (shared). */
  provenance?: 'claude' | 'codex' | 'shared';
}

// ── Codex types ──

export interface CodexApprovalRequest {
  approvalType: 'command' | 'fileChange';
  requestId: string | number;
  command?: string;
  workingDir?: string;
  fileChanges?: Record<string, unknown>;
}

export interface CodexQuestion {
  requestId: string | number;
  questions: Array<AgentQuestionItem & { id: string }>;
}

export interface CodexPlanStep {
  step: string;
  status: 'pending' | 'inProgress' | 'completed';
}

export type CodexSidebarState =
  | 'disabled'
  | 'checking'
  | 'broken-install'
  | 'needs-auth'
  | 'auth-in-progress'
  | 'ready';

export interface CodexCapabilityFlags {
  approvals: boolean;
  requestUserInput: boolean;
  planUpdates: boolean;
}

export interface CodexCompatibilityStatus {
  state: 'compatible' | 'limited';
  summary: string;
  capabilities: CodexCapabilityFlags;
  limitations: string[];
}

export interface CodexSidebarStatus {
  enabled: boolean;
  state: CodexSidebarState;
  version: string | null;
  authMethod: 'apiKey' | 'chatgpt' | null;
  email: string | null;
  plan: string | null;
  error: string | null;
  diagnostics: string[];
  repairCommand: string | null;
  binaryPath: string | null;
  compatibility: CodexCompatibilityStatus | null;
}

export interface CodexConversationTurn {
  id: string;
  /** Sprint 194 R7: 'role-first' when a role wrote first, unasked; `userPrompt` is then the header line. */
  origin?: 'role-first';
  fromPhone?: true;
  /** Sprint 186 R8: @Writer sent this message here from another chat ("From: <title>"). */
  from?: { conversationId: string; title: string };
  /** Sprint 162 PR 5: the theme changes this turn made. */
  themeChanges?: ThemeChangeChipView[];
  /**
   * Sprint 99 (R5): the conversation this turn belongs to. Optional so
   * pre-Sprint-99 saved conversations still load.
   */
  conversationId?: string;
  /**
   * Which runtime produced this turn. OpenCode reuses the Codex turn shape +
   * rendering path, so this marks provenance for the header label. Absent =
   * Codex (backward compatible with saved conversations).
   */
  runtime?: 'codex' | 'opencode' | 'gemini';
  userPrompt: string;
  thinkingEffort?: ThinkingEffort;
  requestedPlanMode?: boolean;
  /** Active file path that was included as context */
  activeFilePath?: string;
  /** A task card's title, shown for that context instead of its file (#477) */
  activeFileLabel?: string;
  attachments?: FileAttachment[];
  streamingText: string;
  /** The message the last streamed delta belonged to, so the next message starts a new paragraph (#552). */
  streamingMessageId?: string;
  activities: AgentProgress[];
  approval?: CodexApprovalRequest;
  pendingQuestion?: CodexQuestion;
  executionContinuation?: boolean;
  requiresPlanReview?: boolean;
  planText?: string;
  planExplanation?: string;
  planSteps?: CodexPlanStep[];
  planHandled?: boolean;
  planDecision?: 'approved' | 'rejected';
  result?: {
    liveDeckSteps?: LiveDeckStep[];
    status: string;
    activityDurationMs?: number;
    error?: string;
    /** Sprint 139 (#376): the failure's kind and its card's data, from the host's one classifier. */
    errorKind?: RuntimeErrorKind;
    errorDetail?: RuntimeErrorDetail;
  };
  isRunning: boolean;
  /**
   * Transient status string from a slow RPC call (e.g. thread/start at
   * cold start). Cleared once streamingText / activities arrive.
   */
  rpcProgressMessage?: string;
  /**
   * Sprint 143 (#544, R3a): the AI is waiting to try again. `busy` when the provider turned the request away
   * (429); `retryAt` (epoch ms) when the wait's length is known. Cleared when the AI goes on.
   */
  retry?: RuntimeRetryState;
  timestamp: number;
}

export interface RuntimeRetryState {
  busy: boolean;
  retryAt?: number;
  attempt?: number;
  of?: number;
}

// ── Messages from extension → webview ──

/** BYOK provider availability flags — one boolean per provider. */
export interface AcpProviderFlags {
  google: boolean;
  openai: boolean;
  anthropic: boolean;
  openrouter: boolean;
}

/** Curated model list for each BYOK provider. */
export interface ByokModelOption {
  id: string;
  label: string;
  description: string;
  /** Bundled or resolver-hidden row kept for saved selections and omitted from model menus. */
  hidden?: boolean;
}

/**
 * Sprint 99 (R5): every host→webview message that concerns a conversation
 * carries `conversationId` at the TOP LEVEL. It is optional in the type only
 * because the extension host is migrating in parallel — the store warns once
 * per message type when it is missing and falls back to the active
 * conversation. An id the store does not know is DROPPED, never misrouted.
 */
export interface ConversationScopedMessage {
  conversationId?: string;
}

export type ExtensionMessage =
  | ComposerSignInResult
  | ComposerSignInBrowserState
  | AgentSidebarProtocolMessage
  | AnswerFeedbackResult
  | OpenAnswerFeedbackResult
  | AnswerReactionResult
  | AnswerReactionsMessage
  | { type: 'ai-key-status'; hasKey: boolean }
  | { type: 'connectivity-status'; isOnline: boolean }
  // Sprint 117 (#292, R4/D5): the host names the destination conversation for
  // an accepted comment task. This replaced Sprint 94's `comment:submit`, where
  // the editor relayed a prompt and the sidebar picked a thread of its own
  // (audit F20). The sidebar answers with `comment-task/enqueue-result`.
  | { type: 'comment-task/enqueue'; taskId: string; conversationId: string; conversationTurnId: string; runtimeId: AgentId; prompt: string; displayText: string; modelId: string | null; autonomy: 'auto' | 'ask'; thinkingEffort: string; sourceDisplayPath: string; slideAtSend?: SlideAtSend }
  // Sprint 130 (W13): a card stopped while its prompt still waits in a queue.
  // The sidebar drops it, so a later Give does not run the old prompt too.
  | { type: 'comment-task/drop'; taskId: string }
  // Sprint 117: "Open conversation" on a comment reveals the task's own thread.
  // Sprint 148 (R8): search passes the matching message's turn, shown in view.
  | { type: 'conversation/select'; conversationId: string; turnId?: string }
  // Sprint 133 (R6): the welcome's landing opens a new chat with the AI the person signed in with.
  | { type: 'landing:new-chat'; runtimeId: AgentId } & (
    { placeholder: string; fromStatus?: never } | { placeholder?: never; fromStatus: true }
  )
  // Sprint 140 (R5, R8): the host's visible chat with a request, and the empty sheet's starting place
  | { type: 'chat/start'; runtimeId: AgentId; text: string; send: boolean; cursor?: number; origin?: 'what_is_here' | 'what_for'; conversationId?: string; fill?: 'if-empty' }
  | { type: 'starting-place'; places: StartingPlacesByAgent; hasAbout: boolean; readyRequest?: StartingReadyRequest | null }
  // Sprint 162 PR 5: an AI's theme change under its reply, and what Undo did
  | { type: 'theme-change/add'; conversationId: string; change: ThemeChangeChipView }
  | { type: 'theme-change/undone'; id: string; words: string }
  | { type: 'agent:config'; agenticEnabled: boolean; /** Sprint 99 kill-switch (R15); absent on an older host means enabled. */ parallelChatsEnabled?: boolean; durableAgentConversations?: boolean; composerThinkingEffortEnabled?: boolean; codexEnabled?: boolean; selectedAgent: string; selectedModel: string; agents: AgentInfo[]; models: ModelOption[]; codexModels?: ModelOption[]; codexStatus?: CodexSidebarStatus; setupStatus?: SetupStatus; environmentStatus?: AgentEnvironmentStatus; hasSeenWelcome?: boolean; discoveredAgents?: DiscoveredAgent[]; discoveredCommands?: DiscoveredCommand[]; workspacePath?: string; claudeSdkVersion?: string | null; opencodeEnabled?: boolean; acpProviders?: AcpProviderFlags; byokProviderModels?: Record<string, ByokModelOption[]>; /** Sprint 103/112: per-runtime capability map. */ runtimeCapabilities?: Record<string, RuntimeCapabilityFlags> }
  | ({ type: 'thinking-effort/capability'; runtimeId: AgentId; capability: ThinkingEffortCapability } & ConversationScopedMessage)
  | ({ type: 'thinking-effort/status'; runtimeId: AgentId; requested: ThinkingEffort; applied: ThinkingEffort | null; message?: string } & ConversationScopedMessage)
  | { type: 'acp-providers'; enabled: boolean; providers: AcpProviderFlags; generation?: number; revision?: number; error?: string }
  | { type: 'selection-update'; selection: EditorSelection; activeFilePath?: string; activeFileLabel?: string | null; activeSlide?: CurrentSlide | null }
  /** `label`: a task card's title, shown in the chip instead of its file (#477). */
  | { type: 'chat:source/opened'; id: string; path: string }
  | { type: 'active-file-changed'; path: string | null; label?: string | null; slide?: CurrentSlide | null }
  // Sprint 155 (PR 2): each chat's document and its icon, and the document in front (All chats' order)
  | { type: 'chat-documents'; documents: Record<string, ChatDocumentView>; front: string | null }
  | { type: 'active-browser-changed'; context: { url: string; title?: string; sharedWithAgent?: boolean; annotationMode?: boolean; error?: string } | null }
  // Sprint 134 (R20): the browser's share question on this sheet
  | { type: 'browser:share-question'; pageId: string; title: string }
  | { type: 'browser:share-question-clear' }
  /** Sprint 194 R2: a booking's consent question, and its clearing once the folder answered. */
  | { type: 'role/consent-question'; conversationId: string; line: string; ask: string; allow: string; here: string }
  | { type: 'role/consent-decided' }
  | { type: 'ai-streaming'; content: string }
  | { type: 'ai-result'; success: boolean; message?: string }
  | { type: 'ai-widget'; toolName: string; args: Record<string, unknown>; selection: EditorSelection }
  | { type: 'ai-error'; error: string }
  | { type: 'ai-stopped' }
  | { type: 'clear-chat' }
  | ({ type: 'agent-progress'; progress: AgentProgress } & ConversationScopedMessage)
  // Sprint 128: background work and the turn Claude opens itself.
  | ({ type: 'agent-task-progress'; progress: AgentProgress } & ConversationScopedMessage)
  | ({ type: 'agent-background-tasks'; tasks: BackgroundTaskSummary[]; endedCount?: number } & ConversationScopedMessage)
  | ({ type: 'agent-turn-started'; turnId: string; origin: 'background-task' } & ConversationScopedMessage)
  | ({ type: 'agent-question'; question: AgentQuestion } & ConversationScopedMessage)
  | ({ type: 'agent-plan-approval'; request: AgentPlanApprovalRequest } & ConversationScopedMessage)
  | ({ type: 'agent-result'; liveDeckSteps?: LiveDeckStep[]; text?: string; filesModified?: string[]; metrics?: AgentMetrics; error?: string; failureKind?: RuntimeFailureKind; errorKind?: RuntimeErrorKind; errorDetail?: RuntimeErrorDetail; stopped?: boolean } & ConversationScopedMessage)
  | ({ type: 'agent-approval-request'; requestId: string; agentId: string; kind: 'file-write' | 'shell-command' | 'permission' | 'plan'; filePath?: string; diff?: string; command?: string; workingDir?: string; permissionLabel?: string; planText?: string } & ConversationScopedMessage)
  | { type: 'agent-setup:progress'; progress: InstallProgress }
  | { type: 'agent-setup:complete'; status: SetupStatus; environmentStatus?: AgentEnvironmentStatus; generation?: number; revision?: number }
  | { type: 'agent-setup:error'; error: string; generation?: number; revision?: number }
  | { type: 'settings:chatFontSize'; fontSize: number }
  | { type: 'toggle-history-panel' }
  | { type: 'conversation/canonical-id'; clientConversationId: string; conversationId: string; bindingGeneration: number }
  | {
      type: 'conversation/continuation-state';
      conversationId: string;
      turnId?: string;
      runtimeId: AgentId;
      state: {
        mode: 'not-attempted' | 'pending' | 'native-restored' | 'transcript-restored' | 'context-unavailable' | 'runtime-unavailable';
        failureCategory?: 'invalid-descriptor' | 'incompatible-descriptor' | 'authentication' | 'runtime-unavailable' | 'provider-rejected' | 'ambiguous-dispatch' | 'no-usable-context';
        truncated?: boolean;
        unansweredPriorRequest?: boolean;
      };
    }
  | import('../../../../src/conversations/protocol').ConversationResultMessage
  | import('../../../../src/conversations/protocol').ConversationHostEvent
  | { type: 'files-dropped'; paths: string[] }
  | ChatFilesPickedMessage
  // Codex messages
  | { type: 'codex:status'; status: CodexSidebarStatus; generation?: number; revision?: number }
  | ({ type: 'codex-progress'; progress: AgentProgress } & ConversationScopedMessage)
  | ({ type: 'codex-rpc-progress'; method: string; message: string } & ConversationScopedMessage)
  /** Sprint 143 (#544, R3a): the AI waits to try again; decoded field by field (`decodeRuntimeRetry`). */
  | ({ type: 'codex-retry'; busy: boolean; retryAt?: number; attempt?: number; of?: number } & ConversationScopedMessage)
  | ({ type: 'codex-streaming'; delta: string; messageId?: string } & ConversationScopedMessage)
  | ({ type: 'codex-question'; requestId: string | number; questions: Array<AgentQuestionItem & { id: string }> } & ConversationScopedMessage)
  | ({ type: 'codex-plan-text-delta'; delta: string } & ConversationScopedMessage)
  | ({ type: 'codex-plan-update'; explanation?: string | null; plan: CodexPlanStep[] } & ConversationScopedMessage)
  /** Sprint 180 PR 6: Gemini's readiness. */
  | { type: 'gemini:availability'; availability: RuntimeAvailability }
  /** Sprint 180 PR 6: the Gemini models agy offers, by its names. */
  | { type: 'gemini:models'; models: Array<{ value: string; name: string }> }
  /** Sprint 186 (R6): who is on the team. */
  | RolesListMessageV1
  | { type: 'roles/loaded'; requestId: string; role: TeamRoleV1 | null }
  | { type: 'roles/saved'; requestId: string; roleId: string }
  | { type: 'roles/save-failed'; requestId: string; message: string }
  | { type: 'roles/remove-failed'; roleId: string; message: string }
  | RoleTurnContextMessageV1
  /** Sprint 193 (PR 2): the role in front's messages with other roles. */
  | RoleMessagesMessageV1
  | ReachSnapshotV1
  | ({ type: 'codex-result'; turnId?: string; liveDeckSteps?: LiveDeckStep[]; status?: string; error?: string; errorKind?: RuntimeErrorKind; errorDetail?: RuntimeErrorDetail; rawError?: string } & ConversationScopedMessage)
  | ({ type: 'codex-approval'; approvalType: 'command' | 'fileChange'; requestId: string | number; command?: string; workingDir?: string; fileChanges?: Record<string, unknown> } & ConversationScopedMessage)
  // Onboarding messages
  | { type: 'onboarding:status'; status: OnboardingStatus }
  | { type: 'onboarding:install-progress'; dependency: OnboardingDependency; state: OnboardingInstallState; error?: string }
  // Sprint 160 (#696): a sign-in card's page and line
  | SheetSignInMessage
  | SheetSignInAttentionMessage
  // Agent pinning (Launch Chat + @mention)
  | { type: 'pin-agent'; agentId: string | null; content?: string };
