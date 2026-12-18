import type { DocumentReadReason } from '../documents/documentRead';
import type { AgentId, AgentLiveHooks, AgentProgress, AgentQuestion, AgentQuestionItem, AgentSettingSource, ActiveFileContext, ClaudeModelDeclaration } from '../agent/types';
import type {
  RuntimeContinuationDescriptorV1,
  RuntimeContinuationRequest,
  RuntimeContinuationState,
} from './continuation';
import type {
  ExplicitThinkingEffort,
  ThinkingEffort,
  ThinkingEffortApplied,
  ThinkingEffortCapability,
} from './thinkingEffort';
import type { RuntimeFailureKind } from './runtimeErrorPresentation';
import type { Readiness } from './readiness';
import type { DynamicToolDefinition, MadePicture } from '../codex/codexProtocol';
import type { BrowserTurnPage } from '../browser/BrowserActionTools';

export type { AgentId };
export type {
  ContinuationFailureCategory,
  ContinuationMode,
  NormalizedRuntimeContext,
  RuntimeContinuationDescriptorV1,
  RuntimeContinuationRequest,
  RuntimeContinuationState,
} from './continuation';
export type {
  ExplicitThinkingEffort,
  ThinkingEffort,
  ThinkingEffortApplied,
  ThinkingEffortCapability,
} from './thinkingEffort';

export interface RuntimeTurnResult {
  text?: string;
  filesModified?: string[];
  /** `waitedMs`: of `durationMs`, the time spent waiting on the person (Sprint 103 R7). */
  metrics?: { durationMs: number; costUsd: number | null; model: string | null; waitedMs?: number };
  error?: string;
  /** Stable, auth-method-aware recovery category; provider text stays diagnostic-only. */
  failureKind?: RuntimeFailureKind;
  /** Sprint 139 (E1): the runtime's structured error code, for the one classifier. */
  errorCode?: string;
}

/**
 * A runtime adapter. One instance per runtime KIND (see RuntimeRegistry), which
 * mints one session per conversation.
 *
 * Sprint 99: `start()`/`prompt()`/`cancel()` used to live here and were called
 * against the shared adapter on every turn, so a second chat overwrote the first
 * chat's callbacks. Turn-scoped operations now belong to `RuntimeSession`.
 */
export interface AgentRuntime {
  readonly id: AgentId;

  /**
   * Open a session for one conversation. Sessions are independent: a call on
   * session A must never mutate session B's state.
   */
  createSession(conversationId: string, config: RuntimeSessionConfig): Promise<RuntimeSession>;

  /** Release exactly one conversation's provider session. */
  disposeSession(conversationId: string): void;

  /**
   * Adapter-level, deliberately NOT per-conversation: this reports on the
   * installed binary and auth, which are properties of the runtime rather than
   * of any one conversation.
   */
  getStatus(): Promise<RuntimeStatus>;

  /**
   * Sprint 181: whether this runtime is signed in and ready, and how it is connected, in the one shape every place
   * reads (`runtime/readiness.ts`). Never rejects: a read that fails is `error`. `refresh` checks again instead of
   * using a cached answer, where the runtime keeps one.
   */
  readiness(options?: { refresh?: boolean }): Promise<Readiness>;

  /**
   * Sprint 181 (#747): heard when this runtime's answer changes, whoever's read found it (a surface, a sign-in's poll,
   * a refreshed check), and never for an answer that stayed the same. Returns the unsubscribe.
   */
  onDidChangeReadiness(listener: (answer: Readiness) => void): () => void;

  /** The last current answer this runtime noted, without checking; null before the first. */
  lastReadiness(): Readiness | null;

  /** Tear down every session and any shared process. */
  dispose(): void;
}

/**
 * One conversation's live session with a runtime.
 *
 * Maps onto each runtime's own concept: a Codex thread, a Claude `AgentSession`,
 * an ACP session. The callbacks in `RuntimeSessionConfig` are captured when the
 * session is created, so they can close over the conversation and cannot fire
 * against a different one.
 */
export interface RuntimeSession {
  readonly conversationId: string;
  readonly agentId: AgentId;

  prompt(turn: RuntimeTurnConfig): Promise<void>;

  cancel(): Promise<void>;

  respondToApproval(requestId: string, approved: boolean, alwaysAllow: boolean, feedback?: string): void;

  /** Tear down only this conversation's session; siblings keep running. */
  dispose(): void;

  /**
   * Sprint 128 (runtimes with `backgroundWork` only; Codex and ACP never define
   * these): stop one background task, and the work still running.
   */
  stopBackgroundTask?(taskId: string): Promise<void>;
  backgroundTaskCount?(): number;
}

export interface RuntimeSessionConfig {
  workspacePath: string;
  /** Provider request id sent to the runtime. */
  model?: string;
  /** Canonical identity the provider reports after resolving that request id. */
  expectedResolvedModel?: string;
  excludedFolders?: string[];
  extraSystemPrompt?: string;
  mcpServers?: Record<string, unknown>;
  /** Sprint 194: Claude only. The only MCP servers whose tools may run; any other `mcp__` tool is refused. */
  onlyMcpServers?: string[];
  /**
   * #658: the conversation's browser page holder, the page its browser tools
   * act in. Claude and Codex get it with their tools; OpenCode, whose adapter
   * requests name no conversation, takes it from the turn it prompts.
   */
  browserPage?: BrowserTurnPage;
  /** Built-in tools exposed to the model. Omitted keeps the runtime default; [] removes them. */
  availableTools?: string[];
  /** Provider setting scopes to load. Omitted keeps defaults; [] loads none. */
  settingSources?: AgentSettingSource[];
  allowedTools?: string[];
  /** API key for Claude Code (api-key auth method) */
  anthropicApiKey?: string;
  /** Sprint 127 R1: Claude Code only — declares a model the bundled CLI may not know. */
  claudeModelDeclaration?: ClaudeModelDeclaration;
  /** BYOK provider env vars for AcpRuntime */
  byokEnv?: Record<string, string>;
  /** Host-owned native descriptor and/or deterministic transcript fallback. */
  continuation?: RuntimeContinuationRequest;
  /** Runtime reports a new opaque checkpoint; the host persists it. */
  onContinuationCheckpoint?: (descriptor: RuntimeContinuationDescriptorV1) => void;
  /** Runtime reports the truthful continuation result; no provider IDs. */
  onContinuationState?: (state: RuntimeContinuationState) => void;
  /**
   * Sprint 186 R9: what this chat's AI can reach (its skills, commands, agents, connectors), each with its origin;
   * a later call replaces the list. Claude reports it from init, OpenCode and Gemini from ACP.
   */
  onReach?: (items: import('./reach').ReachItem[]) => void;
  /** First audit-approved positive signal that the current turn was accepted. */
  onDispatchAccepted?: () => void;
  /** Session-local capability update (ACP discovers thought_level lazily). */
  onThinkingEffortCapability?: (capability: ThinkingEffortCapability) => void;
  /** Truthful requested/applied value, when the provider exposes it. */
  onThinkingEffortApplied?: (result: ThinkingEffortApplied) => void;
  /**
   * Autonomy policy applied across all runtimes (Sprint 103 R1):
   * - 'auto'  — agents act without asking (no approval prompts)
   * - 'ask'   — file writes + shell commands require approval
   * Legacy value 'plan' is still accepted and normalized to auto + planFirst.
   */
  approvalMode?: 'auto' | 'ask' | 'plan';
  /**
   * Plan-first collaboration (Sprint 103 R1/R2/R5): the runtime plans in an
   * enforced no-write phase and presents a reviewable plan before executing.
   * Only honored by runtimes whose capability map declares `planFirst` —
   * see `runtime/capabilities.ts`.
   */
  planFirst?: boolean;
  onProgress: (p: AgentProgress) => void;
  /** A file write completed successfully, before the next model turn. */
  onFileWritten?: (file: string) => void;
  onApprovalRequest: (req: UnifiedApprovalRequest) => void;
  /**
   * Sprint 128 (Claude Code only): conversation-scoped reports that outlive a
   * turn — background task cards, the live set, and the turn Claude opens
   * itself when background work finishes. Built once per conversation by the
   * host; never tied to one human turn.
   */
  live?: AgentLiveHooks;
  /** Called when a turn completes with its final result (Claude Code) */
  onComplete?: (result: RuntimeTurnResult) => void;
  /** Called when a Codex turn completes with its status and optional error */
  /**
   * `lastAgentMessage` (Sprint 130, G4): the turn's final assistant message on
   * its own, so a task's result is the agent's conclusion rather than the
   * first sentence it streamed. Absent when the runtime cannot tell messages apart.
   */
  onCodexComplete?: (result: {
    status: string;
    error?: string;
    lastAgentMessage?: string;
    /** Sprint 139 (E1): Codex's `codexErrorInfo` variant, or OpenCode's ACP error name. */
    errorCode?: string;
    /** The HTTP status that came with the code, when there was one. */
    errorHttpStatus?: number;
    /**
     * Sprint 155: the workspace files the turn changed, never the ones it read
     * (Codex: completed `fileChange` items; OpenCode: completed `edit` tool calls).
     */
    filesModified?: string[];
    /**
     * Pictures with ChatGPT (experience 49): the pictures the turn's own image tool made (Codex's `image_gen`), each the
     * file the runtime saved it to or its bytes. Never a file the turn wrote some other way.
     */
    picturesMade?: MadePicture[];
    /** Why the image tool made no picture, when it said (`usageLimitExceeded`, …). */
    pictureFailure?: string;
  }) => void;
  /** Codex approval policy (passed to threadStart) */
  codexApprovalPolicy?: string;
  /** Codex sandbox mode (passed to threadStart) */
  codexSandboxMode?: string;
  /** Codex plan-mode developer instructions (injected into collaborationMode settings) */
  codexPlanDeveloperInstructions?: string | null;
  /** Called when Claude emits a multi-choice question for the user */
  onQuestion?: (question: AgentQuestion) => void;
  /** Called when Codex emits a requestUserInput question */
  onCodexQuestion?: (requestId: string | number, questions: Array<AgentQuestionItem & { id: string }>) => void;
  /** Called when Codex emits a plan update (plan mode) */
  onCodexPlanUpdate?: (explanation: string | null, plan: Array<{ step: string; status: string }>) => void;
  /** Called when Codex emits a plan text delta (plan mode) */
  onCodexPlanDelta?: (delta: string) => void;
  /** Called when Codex app-server exits unexpectedly */
  onExit?: () => void;
  /** Called with slow-RPC progress (thread/start etc.) to show UI feedback */
  onRpcProgress?: (method: string, message: string) => void;
  /**
   * Sprint 143 (#544, R3a): the AI is waiting to try again (Codex). `busy` when the provider turned the
   * request away (429); `retryAt` (epoch ms) when the wait's length is known. Called again when it learns more.
   */
  onRuntimeRetry?: (retry: { attempt?: number; of?: number; busy: boolean; retryAt?: number }) => void;
  /**
   * Codex dynamic tools for a new thread: Ritemark's tool groups (browser, task
   * board; Sprint 130 W5). Fixed when the thread starts, so a turn whose tools
   * differ starts a fresh thread.
   */
  codexDynamicTools?: DynamicToolDefinition[];
  /** Called when Codex calls one of `codexDynamicTools`. */
  onDynamicToolCall?: (toolName: string, args: Record<string, unknown>, requestId: string | number) => Promise<{ text: string; success: boolean; reason?: DocumentReadReason }>;
}

export interface RuntimeTurnConfig {
  prompt: string;
  attachments?: UnifiedAttachment[];
  activeFile?: ActiveFileContext;
  timeoutMinutes?: number;
  /** Codex collaboration mode: 'plan' = plan-first, 'execute' = direct execution */
  mode?: 'plan' | 'execute';
  /** Per-turn model override (Codex uses this; Claude Code ignores it) */
  model?: string;
  /** Immutable accepted-turn snapshot. Auto restores the provider default. */
  thinkingEffort?: ThinkingEffort;
  /** Catalog/live default captured before any manual override. */
  thinkingEffortDefault?: ExplicitThinkingEffort;
}

export interface UnifiedAttachment {
  id: string;
  kind: 'image' | 'pdf' | 'text';
  name: string;
  data: string;
  mediaType: string;
}

export interface UnifiedApprovalRequest {
  requestId: string;
  agentId: AgentId;
  /**
   * Which conversation raised this. Adapters do not set it — the view provider
   * stamps it on the way to the gate, where it already closes over the
   * conversation. Without it the webview cannot tell which chat's card to show.
   */
  conversationId?: string;
  kind: 'file-write' | 'shell-command' | 'permission' | 'plan';
  filePath?: string;
  /**
   * Sprint 194 (R4): every file this change would write, when the runtime knows them (Codex's patch, an OpenCode
   * edit with several locations). A woken step checks each one; the card shows `filePath` as before.
   */
  filePaths?: string[];
  /** Sprint 194: the change moves or deletes a file (Codex's patch); a woken step refuses it. */
  movesOrDeletes?: boolean;
  diff?: string;
  command?: string;
  workingDir?: string;
  permissionLabel?: string;
  planText?: string;
}

export interface RuntimeStatus {
  ready: boolean;
  authState: 'authenticated' | 'needs-auth' | 'not-installed' | 'error';
  version?: string;
  diagnostics: string[];
}
