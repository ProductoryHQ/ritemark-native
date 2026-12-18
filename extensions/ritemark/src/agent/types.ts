/**
 * Agent System Types
 *
 * Shared types for the agentic AI assistant.
 * Used by AgentRunner, UnifiedViewProvider, and webview.
 */

import type { ToolStep } from '../runtime/toolStep';
import type { ExplicitThinkingEffort, ThinkingEffort } from '../runtime/thinkingEffort';
import type { ClaudeSessionDeclaration } from '../ai/modelCatalog/runtimeDeclarations';
import type { CurrentSlide } from '../decks/currentSlide';

/**
 * Sprint 127 R1: how a Claude session declares a model the bundled CLI may not
 * know — its `settings.modelPicker` row and extra CLI environment. Built by the
 * model catalog; absent for every model the CLI knows natively.
 */
export type ClaudeModelDeclaration = ClaudeSessionDeclaration;

/**
 * Available agent identifiers
 */
export type AgentId = 'claude-code' | 'codex' | 'opencode' | 'gemini';
export type AgentSettingSource = 'user' | 'project' | 'local';

/**
 * Agent metadata for the selector dropdown
 *
 * requiresApiKey: 'byok' = bring-your-own-key — the agent uses whichever
 * provider keys the user has configured in Settings (Sprint 76 R3a).
 */
export interface AgentInfo {
  id: AgentId;
  label: string;
  description: string;
  experimental: boolean;
  requiresApiKey: 'anthropic' | 'openai' | 'byok' | null;
  deprecated?: boolean;
}

/**
 * Registry of available agents
 */
export const AGENTS: Record<AgentId, AgentInfo> = {
  'claude-code': {
    id: 'claude-code',
    label: 'Claude',
    description: 'Autonomous agent that can read, write, and organize your files',
    experimental: false,
    requiresApiKey: 'anthropic',
  },
  'codex': {
    id: 'codex',
    label: 'ChatGPT',
    description: 'OpenAI coding agent with ChatGPT authentication',
    experimental: true,
    requiresApiKey: null, // Uses ChatGPT OAuth, not API key
  },
  // Sprint 76 R2: OpenCode — open-source ACP agent, BYOK (Gemini, GPT, Claude, OpenRouter)
  'opencode': {
    id: 'opencode',
    label: 'OpenCode',
    description: 'Open-source agent that uses your own API keys (Gemini, GPT, Claude)',
    experimental: false,
    requiresApiKey: 'byok',
  },
  // Sprint 180: Google's own agent (agy) over ACP, on the person's Google plan; Google's sign-in, no key
  'gemini': {
    id: 'gemini',
    label: 'Gemini',
    description: "Google's agent, on the Google plan you already pay for",
    experimental: false,
    requiresApiKey: null,
  },
};

/**
 * Available models for Claude agent
 */
export interface ModelOption {
  id: string;
  label: string;
  description: string;
  resolvedModel?: string;
  supportsEffort?: boolean;
  supportedEffortLevels?: ExplicitThinkingEffort[];
  supportsAdaptiveThinking?: boolean;
}


/**
 * Progress event types from agent execution
 */
export type AgentProgressType = 'init' | 'notice' | 'thinking' | 'tool_use' | 'text' | 'plan_text' | 'plan_ready' | 'plan_autonomous' | 'session_reset' | 'done' | 'error' | 'context_overflow' | 'subagent_start' | 'subagent_progress' | 'subagent_done' | 'subagent_update' | 'compacting' | 'compacted';

/**
 * Progress event emitted during agent execution
 */
export interface AgentProgress {
  step?: ToolStep;
  type: AgentProgressType;
  message: string;
  /** For streamed text: the message this delta belongs to (ChatGPT's item id). Sprint 139 (#552). */
  messageId?: string;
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
  /** Sprint 128: the task runs in the background (the turn may end before it). */
  backgrounded?: boolean;
}

/**
 * Sprint 139 (#552): streamed text, one message after another. A delta that
 * starts another message (another id) starts a new paragraph, so ChatGPT's
 * working note and the answer after it don't run together ("…time.## What's
 * here") and the answer's first heading stays a heading.
 */
export function appendStreamedText(
  text: string,
  delta: string,
  previousMessageId: string | undefined,
  messageId: string | undefined,
): string {
  if (!text || !messageId || !previousMessageId || messageId === previousMessageId) return text + delta;
  const separator = text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
  return text + separator + delta;
}

/** Sprint 128: one entry of the work still running in the background. */
export interface BackgroundTaskSummary {
  taskId: string;
  taskType?: string;
  description?: string;
}

/**
 * Sprint 128: reports that outlive a turn. Background tasks keep running after
 * a turn's `result`, and when they finish Claude continues on its own in a new
 * turn the user did not start. The per-turn callbacks cannot carry either, so
 * the host gives the session these conversation-scoped hooks.
 */
export interface AgentLiveHooks {
  /** A subagent card changed (or its activity), in whichever turn it lives. */
  onTaskProgress(progress: AgentProgress): void;
  /** The work still running, replace semantics. */
  onBackgroundTasks(tasks: BackgroundTaskSummary[]): void;
  /** Claude opened a turn of its own after background work finished. */
  onRuntimeTurnStart(): void;
  onRuntimeTurnProgress(progress: AgentProgress): void;
  onRuntimeTurnComplete(result: AgentResult): void;
  /** The session ended with this many tasks still running; they ended with it. */
  onTasksEndedWithSession(count: number): void;
  /**
   * An 'ask'-mode approval or a question raised outside a human turn (by a
   * background subagent, or in a turn Claude opened itself). Without these
   * the gate had no UI and failed open; they reach the same approval gate.
   */
  onToolApproval?(request: AgentToolApprovalRequest): void;
  onQuestion?(question: AgentQuestion): void;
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
   * source of the plan text. Streamed `plan_text` progress events are only
   * a fallback (they require EnterPlanMode + plain-text plan blocks, which
   * Claude usually skips).
   */
  plan?: string;
}

/**
 * A mutating-tool approval request emitted in 'ask' mode (unified approval
 * policy). The toolUseId is the request key answered via answerToolApproval().
 */
export interface AgentToolApprovalRequest {
  toolUseId: string;
  /** 'file-write' for Write/Edit, 'shell-command' for Bash. */
  kind: 'file-write' | 'shell-command';
  /** Target file path (Write/Edit). */
  filePath?: string;
  /** Shell command text (Bash). */
  command?: string;
}

/**
 * Subagent progress tracking for nested agent execution
 */
export interface SubagentProgress {
  id: string;
  parentTurnId: string;
  task: string;
  status: 'running' | 'done' | 'error';
  activities: AgentProgress[];
  result?: string;
  timestamp: number;
}

/**
 * Metrics collected during agent execution
 */
export interface AgentMetrics {
  durationMs: number;
  costUsd: number | null;
  model: string | null;
  /**
   * Sprint 103 R7: milliseconds of `durationMs` spent waiting on the user
   * (pending plan review, question, or tool approval). UI headline duration
   * is `durationMs - waitedMs`.
   */
  waitedMs?: number;
}

/**
 * Result of an agent execution
 */
export interface AgentResult {
  text: string;
  filesModified: string[];
  metrics: AgentMetrics;
  error?: string;
  /** Sprint 139 (E1): the SDK's structured error category, when the failure carried one. */
  errorCode?: string;
}

/**
 * Setup status for Claude bootstrap/auth state
 */
export type ClaudeAuthMethod = 'claude-oauth' | 'api-key' | null;
export type ClaudeSetupState = 'not-installed' | 'broken-install' | 'needs-auth' | 'auth-in-progress' | 'ready';
export type ClaudeRepairAction = 'install' | 'repair' | 'reload' | null;
export type AgentEnvironmentRecommendedAction = 'install-git' | 'install-node' | 'reload' | null;

export interface AgentEnvironmentStatus {
  platform: NodeJS.Platform;
  gitInstalled: boolean;
  nodeInstalled: boolean;
  /**
   * Whether setup asks for Git for Windows / Node.js. The bundled runtimes need
   * neither, so only a system-installed runtime on Windows does (see setup.ts).
   */
  gitRequired: boolean;
  nodeRequired: boolean;
  powershellAvailable: boolean;
  restartRequired: boolean;
  diagnostics: string[];
  recommendedAction: AgentEnvironmentRecommendedAction;
}

/**
 * Unified onboarding status — sent to the webview on first load.
 * Covers all dependencies needed for any AI agent to work.
 */
export type OnboardingInstallState = 'unknown' | 'missing' | 'installing' | 'installed' | 'failed';
export type OnboardingDependency = 'git' | 'node' | 'claude-cli' | 'codex-cli';

export interface OnboardingStatus {
  platform: 'win32' | 'darwin';
  // Package manager (Windows only)
  wingetAvailable: boolean;
  // System-level dependencies (required only for a system-installed runtime on Windows)
  gitInstalled: boolean;
  nodeInstalled: boolean;
  gitRequired: boolean;
  nodeRequired: boolean;
  // CLI agents
  claudeCliInstalled: boolean;
  claudeCliAuthenticated: boolean;
  codexCliInstalled: boolean;
  codexCliAuthenticated: boolean;
  // API keys (for Ritemark Agent)
  hasOpenAiKey: boolean;
  hasAnthropicKey: boolean;
  // Computed
  anyAgentReady: boolean;
}

export type ClaudeRuntimeSource = 'bundled' | 'system';

export interface SetupStatus {
  cliInstalled: boolean;
  runnable: boolean;
  cliVersion?: string;
  binaryPath?: string;
  /** Detected runnable CLI for auth commands; binaryPath may be the SDK's extracted JS entry point. */
  authCheckPath?: string;
  authenticated: boolean;
  authMethod: ClaudeAuthMethod;
  state: ClaudeSetupState;
  diagnostics: string[];
  repairAction: ClaudeRepairAction;
  error: string | null;
  runtimeSource?: ClaudeRuntimeSource;
}

/**
 * Result of Claude installation / repair attempt
 */
export interface ClaudeInstallResult {
  success: boolean;
  outcome: 'installed' | 'installed_needs_reload' | 'verification_failed' | 'install_failed';
  error?: string;
  diagnostics?: string[];
}

/**
 * Progress events during Claude installation/login
 */
export interface InstallProgress {
  stage: 'downloading' | 'installing' | 'verifying' | 'login' | 'done' | 'error';
  message: string;
  error?: string;
}

/**
 * File attachment passed from the webview.
 * Supports images (base64), PDFs (base64), and text files (raw text content).
 */
export type AttachmentKind = 'image' | 'pdf' | 'text';

export interface FileAttachment {
  id: string;
  kind: AttachmentKind;
  name: string;           // original filename for display
  data: string;           // base64 for images/PDFs, raw text for text files
  mediaType: string;      // MIME type (image/png, application/pdf, text/plain, etc.)
}

/** @deprecated Use FileAttachment instead */
export type ImageAttachment = FileAttachment;

/**
 * Configuration for agent execution
 */
export interface AgentExecutionOptions {
  prompt: string;
  workspacePath: string;
  /** Model drift fix (2026-08-05): one-shot runs pin a model explicitly. */
  model?: string;
  /** Sprint 127 R1: declaration for a model the bundled CLI may not know. */
  modelDeclaration?: ClaudeModelDeclaration;
  attachments?: FileAttachment[];
  allowedTools?: string[];
  settingSources?: AgentSettingSource[];
  excludedFolders?: string[];
  timeoutMinutes?: number;
  abortSignal?: AbortSignal;
  onProgress?: (progress: AgentProgress) => void;
  pathToClaudeCodeExecutable?: string;
  /** Sprint 160 (#541): the Anthropic key, only when Claude runs on the key saved in Ritemark (`claudeApiKey`). */
  anthropicApiKey?: string;
}

/**
 * Configuration for a persistent agent session (multi-turn)
 */
export interface AgentSessionConfig {
  workspacePath: string;
  excludedFolders?: string[];
  /** Built-in Claude tools exposed to the model. Omitted keeps the SDK default; [] removes them. */
  tools?: string[];
  /**
   * Sprint 194 (review of #1340): the only MCP servers whose tools may run. Any other `mcp__` tool, such as one a
   * claude.ai account or a managed policy brings, is refused. Omitted: no limit.
   */
  onlyMcpServers?: string[];
  allowedTools?: string[];
  settingSources?: AgentSettingSource[];
  model?: string;
  /** Canonical model identity expected from the SDK init event. */
  expectedResolvedModel?: string;
  /** Sprint 127 R1: declaration for a model the bundled CLI may not know. */
  modelDeclaration?: ClaudeModelDeclaration;
  anthropicApiKey?: string;
  pathToClaudeCodeExecutable?: string;
  /**
   * Optional MCP servers (typically in-process SDK MCP servers) to expose to
   * the agent. Used by Sprint 69 to inject browser-action tools. Loose typing
   * keeps the SDK out of this generic shape.
   */
  mcpServers?: Record<string, unknown>;
  /**
   * Optional extra text to append to the system prompt. Used by Sprint 69 to
   * push browser-tool routing instructions when browser control is on.
   */
  extraSystemPromptAppend?: string;
  /**
   * Autonomy policy (Sprint 103 R1): 'auto' (default) or 'ask'.
   * Legacy value 'plan' is accepted and normalized to auto + planFirst.
   */
  approvalMode?: 'auto' | 'ask' | 'plan';
  /**
   * Plan-first collaboration (Sprint 103 R1/R2): when true the session runs in
   * the SDK's native `permissionMode: 'plan'` until a plan is approved.
   */
  planFirst?: boolean;
  /** Exact-compatible Claude SDK session to resume on first query. */
  resumeSessionId?: string;
  /** Authoritative session id reported by the SDK init event. */
  onSessionCheckpoint?: (sessionId: string) => void;
  /** Sprint 186 R9: what this session can reach, from init and then `supportedCommands()` (runtime/reach.ts). */
  onReach?: (items: import('../runtime/reach').ReachItem[]) => void;
}

/**
 * Context about the currently active file in the editor
 */
export interface ActiveFileContext {
  path: string;
  selection?: string;
  /** A task card's title, shown on the chip instead of the file (#477). */
  label?: string;
  /** An open deck's slide the person is on (17 November): every AI's turn names it (`currentSlideNote`). */
  slide?: CurrentSlide;
}

/**
 * Options for a single turn within an agent session
 */
export interface AgentTurnOptions {
  prompt: string;
  attachments?: FileAttachment[];
  activeFile?: ActiveFileContext;
  timeoutMinutes?: number;
  onProgress?: (progress: AgentProgress) => void;
  onQuestion?: (question: AgentQuestion) => void;
  onPlanApproval?: (request: AgentPlanApprovalRequest) => void;
  /** Emitted in 'ask' mode before a Write/Edit/Bash tool executes. */
  onToolApproval?: (request: AgentToolApprovalRequest) => void;
  /** A file write completed successfully. */
  onFileWritten?: (file: string) => void;
  /** First positive SDK signal after this turn enters the provider stream. */
  onDispatchAccepted?: () => void;
  /** Immutable Composer effort captured when this turn was accepted. */
  thinkingEffort?: ThinkingEffort;
  /** Called after the SDK query/config accepted the requested effort. */
  onThinkingEffortApplied?: (applied?: ExplicitThinkingEffort, adjusted?: boolean) => void;
}

/**
 * Minimal interface for the SDK Query object (dynamically imported).
 * Extends AsyncIterable so we can for-await over messages, plus control methods.
 */
export interface QueryHandle extends AsyncIterable<unknown> {
  interrupt(): Promise<void>;
  close(): void;
  /** Change the permission mode of a live session (used by unified approval). */
  setPermissionMode?(mode: string): Promise<void>;
  /** Change the effort of a warm Claude query without rebuilding its context. */
  applyFlagSettings?(settings: { effortLevel: ExplicitThinkingEffort | null }): Promise<void>;
  /** Sprint 128: stop one background task; a `task_notification` with status `stopped` follows. */
  stopTask?(taskId: string): Promise<void>;
}

/**
 * SDK message types (from @anthropic-ai/claude-agent-sdk)
 */
export interface SDKMessage {
  type: string;
  subtype?: string;
  model?: string;
  session_id?: string;
  /** Links this message to a parent tool_use (e.g., for subagent activity) */
  parent_tool_use_id?: string | null;
  /** For tool_progress messages */
  tool_use_id?: string;
  tool_name?: string;
  elapsed_time_seconds?: number;
  /** For task_notification messages */
  task_id?: string;
  status?: string;
  output_file?: string;
  summary?: string;
  /** Structured provider failure metadata can arrive on an assistant event. */
  error?: string;
  isApiErrorMessage?: boolean;
  message?: {
    model?: string;
    content?: Array<{
      type: string;
      name?: string;
      id?: string;
      text?: string;
      input?: Record<string, unknown>;
    }>;
  };
  duration_ms?: number;
  total_cost_usd?: number;
  /** A `success` result can still carry provider failure text. */
  is_error?: boolean;
  result?: string;
  errors?: string[];
  /** Sprint 128: who opened the turn a `result` closes (`human`, `task-notification`, …). */
  origin?: { kind: string };
}
