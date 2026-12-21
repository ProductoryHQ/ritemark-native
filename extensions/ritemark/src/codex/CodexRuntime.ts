/**
 * CodexRuntime — AgentRuntime adapter for the Codex (app-server) runtime.
 *
 * Wraps CodexAppServer + CodexAuth and maps Codex events / approvals to the
 * unified AgentRuntime interface. Does NOT rewrite CodexAppServer internals.
 *
 * Sprint 99: one `CodexSession` per conversation, ONE shared `codex-app-server`
 * process for all of them. The app-server protocol is natively multi-thread
 * (`thread/start` mints an id; `turn/start` / `turn/interrupt` take `threadId`)
 * and `rpc()` has no mutex or in-flight guard, so the concurrency was always
 * there — this adapter used to collapse it onto a single set of scalars.
 *
 * Event listeners stay registered ONCE on the shared app-server (registering per
 * thread would multiply listeners on one emitter and trip max-listener warnings);
 * only the destination lookup inside each callback became thread-aware.
 */

import { codexPatchTargets } from '../daemon/stepWrite';
import type { DocumentReadReason } from '../documents/documentRead';
import { commandStep } from '../runtime/commandStep';
import { declinedStep, isDocumentReadTool, toolStepResult, type ToolStep } from '../runtime/toolStep';
import * as crypto from 'crypto';
import { CODEX_ERROR_EVENT, CODEX_RETRY_WAIT_EVENT, CodexAppServer } from './codexAppServer';
import { CodexRetryPairing, parseCodexRetryNotice, type CodexRetryNotice, type CodexRetryWaitHeard } from './codexRetry';
import { CodexAuth } from './codexAuth';
import { CodexManager } from './codexManager';
import type { CodexCompatibilityStatus } from './codexManager';
import { changedFilesOfCodexItem, madePictureOfCodexItem, pictureFailureOfCodexItem, type MadePicture, type ToolRequestUserInputAnswer } from './codexProtocol';
import { workspaceFilesOnly } from '../runtime/turnFiles';
import { routeApprovalRequest, threadIdOf } from './codexApproval';
import { traceCodex } from './codexTrace';
import { CODEX_LOGIN_POLL_ATTEMPTS, CODEX_LOGIN_POLL_MS, codexStatusInvalidations, emitCodexStatusInvalidated, onCodexStatusInvalidated, type LoginPollEnd } from './codexStatusEvents';
import { readinessOfCodex, readinessOfFailedRead, type Readiness } from '../runtime/readiness';
import { ReadinessRecheck, ReadinessTracker } from '../runtime/readinessTracker';
import { CODEX_MODEL_IDS } from '../ai/modelConfig';
import { isEnabled } from '../features';
import type { AgentId } from '../agent/types';
import type {
  AgentRuntime,
  RuntimeSession,
  RuntimeSessionConfig,
  RuntimeTurnConfig,
  RuntimeStatus,
  UnifiedApprovalRequest,
} from '../runtime/AgentRuntime';
import {
  continuationCheckpoint,
  frameRuntimePrompt,
  resolveRuntimeContinuation,
  transcriptRestoredState,
} from '../runtime/continuation';
import { isExplicitThinkingEffort } from '../runtime/thinkingEffort';
import type { ExplicitThinkingEffort } from '../runtime/thinkingEffort';
import { toolSetKey } from '../runtime/ritemarkTools';
import { codexTurnErrorCode } from '../runtime/runtimeErrorPresentation';
import { activeFileLines } from '../decks/currentSlide';

interface CommandItemFields {
  command?: string;
  cwd?: string;
  commandActions?: Parameters<typeof commandStep>[1];
  parsed_cmd?: Parameters<typeof commandStep>[1];
}

// ── Codex-specific constants ────────────────────────────────────────────────

/**
 * Defensive fallback base instructions. In normal operation Codex receives the
 * shared capability context (a superset of this) via `config.extraSystemPrompt`
 * — see `buildCodexBaseInstructions`. This const only applies if that context is
 * somehow absent, so it keeps the minimum markdown-editor framing.
 */
const CODEX_BASE_INSTRUCTIONS = [
  'You are running inside Ritemark — a markdown editor, not a code IDE.',
  'When the user asks you to modify, edit, simplify, rewrite, translate, or change text in the active file, use your file editing tools (apply_patch) to make the change directly in the file.',
  'Do NOT paraphrase the modification in chat when the user clearly wants a file edit — actually apply it.',
  'Reply text after a file edit should briefly confirm what changed, not restate the new text.',
  'Prefer structured protocol features over free-form text when the protocol supports them.',
].join(' ');

/**
 * Choose Codex's `baseInstructions`. Sprint 101 (#154): the shared capability
 * context (`src/ai/capabilityContext.ts`, rendered for the Codex descriptor) is
 * passed in via `extraSystemPrompt` and IS the base — it subsumes
 * `CODEX_BASE_INSTRUCTIONS` (same markdown-editor framing, plus comments/links/
 * user-only/browser/fallback awareness).
 *
 * This replaces the previous `config.extraSystemPrompt ?? CODEX_BASE_INSTRUCTIONS`
 * where `extraSystemPrompt` carried ONLY the browser hint and thus silently wiped
 * Codex's Ritemark-aware base. It no longer can: the only thing placed in
 * `extraSystemPrompt` now is the full capability context. `CODEX_BASE_INSTRUCTIONS`
 * survives purely as a defensive fallback when the context is absent.
 */
export function buildCodexBaseInstructions(extraSystemPrompt: string | undefined): string {
  return extraSystemPrompt && extraSystemPrompt.trim()
    ? extraSystemPrompt
    : CODEX_BASE_INSTRUCTIONS;
}

const CODEX_PLAN_DEVELOPER_INSTRUCTIONS = [
  // Sprint 103 R5: plan turns run in a READ-ONLY sandbox — the model must know
  // it is planning, not executing, or it wastes the turn on blocked edits and
  // ends with an apology instead of a plan.
  'You are in a PLANNING phase: the workspace is read-only for this turn, so do not attempt to edit files or run write commands.',
  'Read what you need, then present a short, reviewable plan of the intended changes (files, sections, new content). The user approves the plan before any execution happens.',
  'When you need the user to choose between options or provide required clarifications before continuing, you must use the request_user_input tool instead of asking in plain assistant text.',
  'Do not present a question as normal chat text if request_user_input can express it.',
  'When you produce a plan, prefer structured plan updates over embedding the whole plan only in prose.',
  'If you already asked for user input via request_user_input, wait for the answer instead of ending the turn with the question rendered as plain text.',
].join(' ');

const CODEX_PLAN_TURN_REMINDER = [
  'Ritemark runtime reminder:',
  '- This is a PLANNING turn: the workspace is read-only. Do not attempt edits; present a reviewable plan instead.',
  '- If you need the user to answer a question or choose from options, you must call request_user_input.',
  '- Do not ask the question in normal assistant text when request_user_input can represent it.',
  '- If the user explicitly asked for multiple-choice questions, use request_user_input for them.',
  '- After calling request_user_input, wait for the answer instead of finishing the turn with the question in prose.',
].join('\n');


// Sprint 103 R1: prompt-text sniffing removed (decision D4) — plan-first is an
// explicit UI choice carried on `turn.mode`; words like "plan mode" in a prompt
// must never silently retarget permissions.

/**
 * Render a Codex turn error into a user-readable string.
 */
function formatCodexTurnError(error: unknown): string | undefined {
  if (error == null) return undefined;
  if (typeof error === 'string') return error.trim() || undefined;
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === 'object') {
    const maybeMessage = (error as { message?: unknown }).message;
    if (typeof maybeMessage === 'string' && maybeMessage.trim()) return maybeMessage;
    try { return JSON.stringify(error); } catch { return undefined; }
  }
  return String(error);
}

export type CodexSidebarStatus = {
  enabled: boolean;
  state: 'disabled' | 'checking' | 'broken-install' | 'needs-auth' | 'auth-in-progress' | 'ready';
  version: string | null;
  authMethod: 'apiKey' | 'chatgpt' | null;
  email: string | null;
  plan: string | null;
  error: string | null;
  diagnostics: string[];
  repairCommand: string | null;
  binaryPath: string | null;
  compatibility: CodexCompatibilityStatus | null;
};

/**
 * One conversation's Codex thread.
 *
 * Everything that used to be a scalar on the adapter lives here. That is the
 * whole point of the class: with N conversations sharing one adapter, a scalar
 * `_threadId` / `_threadApprovalKey` / `_toolSetForThread` meant
 * chat B toggling browser control (or switching Auto↔Ask) nulled chat A's
 * thread id and silently destroyed A's entire context.
 */

/** #1322: a `fileChange` item's step (the first file it changes), so a no at the approval card reads as declined. */
function fileChangeStep(item: { type?: string; id?: string; changes?: unknown }): ToolStep | undefined {
  if (item.type !== 'fileChange' || !item.id) return;
  const first = Array.isArray(item.changes)
    ? (item.changes[0] as { path?: unknown; kind?: { type?: unknown; move_path?: unknown } } | undefined)
    : undefined;
  const type = first?.kind?.type;
  const change = type === 'add' ? 'create' : type === 'delete' ? 'delete'
    : type === 'update' && typeof first?.kind?.move_path === 'string' && first.kind.move_path ? 'move' : undefined;
  const to = change === 'move' ? first?.kind?.move_path as string : undefined;
  return { id: item.id, kind: 'edit', path: typeof first?.path === 'string' && first.path ? first.path : undefined, ...(change ? { change } : {}), ...(to ? { to } : {}) };
}
export class CodexSession implements RuntimeSession {
  readonly agentId: AgentId = 'codex';

  private _config: RuntimeSessionConfig;
  private _threadId: string | null = null;
  private _turnId: string | null = null;
  private _lastStartedTurnId: string | null = null;
  private _lastCompletedTurnId: string | null = null;
  private readonly _turnStateWaiters = new Set<(turnId: string, state: 'started' | 'completed') => void>();

  /**
   * The dynamic tools THIS conversation's thread has (`toolSetKey`; '' for
   * none), so a thread reset is triggered when its tools change between turns
   * (browser control turned on, a task board opened). Per-conversation since
   * Sprint 99 (B1); the whole tool set since Sprint 130 (W5).
   */
  private _toolSetForThread = '';

  /**
   * Approval policy + sandbox THIS conversation's thread was started with
   * ("<policy>:<sandbox>"). A change (e.g. Auto↔Ask) forces a reset of this
   * thread only, since both are fixed at threadStart. Per-conversation since
   * Sprint 99 (B1).
   */
  private _threadApprovalKey = '';

  /** Provider default captured before this session applies a manual override. */
  private _defaultThinkingEffort: ExplicitThinkingEffort | null = null;
  /** Auto only needs an explicit reset after a manual value changed the thread. */
  private _manualThinkingEffortApplied = false;

  /** Approval/question request ids raised by this conversation and still open. */
  private readonly _openRequestIds = new Set<string>();
  /** The Codex item each approval card is for, and the items the person said no to (#1230). */
  readonly _approvalItems = new Map<string, string>();
  /** Sprint 194: each `fileChange` item's changes from `item/started`, by item id; the approval names only the item. */
  readonly _fileChangeItems = new Map<string, unknown>();
  readonly _declinedItems = new Set<string>();

  constructor(
    readonly conversationId: string,
    config: RuntimeSessionConfig,
    private readonly _runtime: CodexRuntime,
  ) {
    this._config = config;
  }

  get config(): RuntimeSessionConfig { return this._config; }
  get threadId(): string | null { return this._threadId; }
  get turnId(): string | null { return this._turnId; }

  /** Re-apply per-turn config to THIS conversation. Never touches siblings. */
  applyConfig(config: RuntimeSessionConfig): void {
    this._config = config;
  }

  /** The key of the dynamic tools wired into this conversation's thread ('' for none). */
  getToolSetForThread(): string { return this._toolSetForThread; }

  /** Drop this conversation's thread (e.g. after logout). Siblings keep theirs. */
  resetThread(): void {
    this._clearThread();
    this._threadApprovalKey = '';
    this._runtime._clearRequestsFor(this.conversationId, this._openRequestIds, false);
    this._approvalItems.clear();
    this._fileChangeItems.clear();
  }

  async prompt(turn: RuntimeTurnConfig): Promise<void> {
    const appServer = this._runtime.getAppServer();
    if (!appServer) {
      throw new Error('CodexRuntime: createSession() must succeed before prompt()');
    }
    const config = this._config;
    const continuation = resolveRuntimeContinuation('codex', config.continuation);
    let useNativeContext = false;
    const resolvedModel = turn.model ?? config.model ?? null;
    // Sprint 103 R1 (D4): only the explicit turn mode selects plan-first.
    const shouldUsePlanMode = turn.mode === 'plan';

    const approvalPolicy = (config.codexApprovalPolicy ?? 'untrusted') as 'untrusted' | 'on-request' | 'on-failure' | 'never';
    // Sprint 103 R5: plan turns run in a READ-ONLY sandbox so "No files changed
    // yet" is enforced, not narrated. Sandbox is fixed at threadStart, so the
    // approvalKey below (which includes it) makes the existing reset machinery
    // recreate the thread when crossing the plan boundary; the approved-plan
    // continuation prompt re-carries the task context (audit Repro C).
    const sandbox = (shouldUsePlanMode
      ? 'read-only'
      : (config.codexSandboxMode ?? 'workspace-write')) as 'read-only' | 'workspace-write' | 'danger-full-access';
    const approvalKey = `${approvalPolicy}:${sandbox}`;

    // Reset THIS conversation's thread when its dynamic tools OR its approval
    // policy/sandbox would change — all are fixed at threadStart, so a live
    // thread must be recreated for a new unified approval mode (Auto↔Ask) or a
    // new tool set to take effect. Sibling conversations are untouched.
    const dynamicTools = config.onDynamicToolCall && config.codexDynamicTools?.length ? config.codexDynamicTools : undefined;
    const toolSet = toolSetKey(dynamicTools);
    if (this._threadId && toolSet !== this._toolSetForThread) {
      traceCodex('execution', 'resetting thread: dynamic tools changed', {
        conversationId: this.conversationId,
        tools: dynamicTools?.length ?? 0,
      });
      this._clearThread();
    }
    if (this._threadId && approvalKey !== this._threadApprovalKey) {
      traceCodex('execution', 'resetting thread: approval config changed', {
        conversationId: this.conversationId,
        was: this._threadApprovalKey,
        now: approvalKey,
      });
      this._clearThread();
    }
    if (this._threadId) {
      useNativeContext = true;
      config.onContinuationState?.({ mode: 'native-restored' });
    }

    // Resume an exact-compatible provider thread on first turn. A rejected
    // native id falls through to a new thread; transcript fallback framing is
    // injected by the host coordinator, never by provider history replay.
    if (!this._threadId) {
      const planDevInstructions = config.codexPlanDeveloperInstructions ?? CODEX_PLAN_DEVELOPER_INSTRUCTIONS;
      let result: { thread: { id: string }; reasoningEffort?: string | null } | null = null;
      if (continuation.kind === 'native') {
        config.onContinuationState?.({ mode: 'pending' });
        try {
          result = await appServer.threadResume({
            threadId: continuation.descriptor.nativeReference,
            cwd: config.workspacePath || null,
            approvalPolicy,
            sandbox,
          });
          useNativeContext = true;
          config.onContinuationState?.({ mode: 'native-restored' });
        } catch (error) {
          traceCodex('execution', 'native thread resume rejected; starting fresh', {
            conversationId: this.conversationId,
            error: error instanceof Error ? error.message : String(error),
          });
          config.onContinuationState?.(config.continuation?.fallbackContext
            ? transcriptRestoredState(config.continuation.fallbackContext)
            : { mode: 'context-unavailable', failureCategory: 'provider-rejected' });
        }
      } else if (continuation.kind === 'fallback') {
        config.onContinuationState?.(config.continuation?.fallbackContext
          ? transcriptRestoredState(config.continuation.fallbackContext)
          : { mode: 'context-unavailable', failureCategory: continuation.failureCategory });
      }
      if (!result) {
        if (continuation.kind === 'fresh' && config.continuation?.fallbackContext) {
          config.onContinuationState?.(transcriptRestoredState(config.continuation.fallbackContext));
        }
        result = await appServer.threadStart({
          cwd: config.workspacePath || null,
          model: resolvedModel,
          approvalPolicy,
          sandbox,
          baseInstructions: buildCodexBaseInstructions(config.extraSystemPrompt),
          developerInstructions: shouldUsePlanMode ? planDevInstructions : null,
          ...(dynamicTools ? { dynamicTools } : {}),
        }, this.conversationId);
      }
      this._threadId = result.thread.id;
      const providerDefault = result.reasoningEffort;
      this._defaultThinkingEffort = isExplicitThinkingEffort(providerDefault)
        ? providerDefault
        : turn.thinkingEffortDefault ?? null;
      this._runtime._bindThread(result.thread.id, this);
      // A resumed thread has the tools it started with; the continuation
      // fingerprint includes the tool set, so it resumes only when they match.
      this._toolSetForThread = toolSet;
      this._threadApprovalKey = approvalKey;
      const compatibility = config.continuation?.compatibility;
      if (compatibility) {
        config.onContinuationCheckpoint?.(continuationCheckpoint(
          result.thread.id,
          compatibility,
          continuation.kind === 'native'
            ? continuation.descriptor.coveredThroughEventId
            : config.continuation?.fallbackContext?.coveredThroughEventId ?? null,
        ));
      }
      traceCodex('execution', 'thread started', {
        conversationId: this.conversationId,
        approvalPolicy,
        sandbox,
        dynamicTools: dynamicTools?.length ?? 0,
      });
    }

    config.onProgress({ type: 'init', message: 'Starting ChatGPT…', timestamp: Date.now() });

    // Convert image attachments to data URLs (Codex image input format)
    const imageDataUrls = turn.attachments
      ?.filter(a => a.kind === 'image')
      .map(a => `data:${a.mediaType};base64,${a.data}`) ?? [];

    // Inject active file context into prompt (mirrors Claude Code pattern)
    let enrichedPrompt = turn.prompt;
    if (turn.activeFile) {
      enrichedPrompt = `${activeFileLines(turn.activeFile).join('\n')}\n\n${enrichedPrompt}`;
    }
    // Inject plan reminder for plan mode turns
    if (shouldUsePlanMode) {
      enrichedPrompt = `${CODEX_PLAN_TURN_REMINDER}\n\n${enrichedPrompt}`;
    }
    enrichedPrompt = frameRuntimePrompt(
      enrichedPrompt,
      useNativeContext ? config.continuation?.nativeDelta : config.continuation?.fallbackContext,
    );

    const requestedThinkingEffort = turn.thinkingEffort ?? 'auto';
    const effectiveThinkingEffort = requestedThinkingEffort === 'auto'
      ? (this._manualThinkingEffortApplied ? this._defaultThinkingEffort ?? undefined : undefined)
      : requestedThinkingEffort;

    const collaborationMode = shouldUsePlanMode
      ? {
          mode: 'plan' as const,
          settings: {
            model: resolvedModel ?? CODEX_MODEL_IDS.SOL_6_2,
            reasoning_effort: effectiveThinkingEffort ?? null,
            developer_instructions: config.codexPlanDeveloperInstructions ?? CODEX_PLAN_DEVELOPER_INSTRUCTIONS,
          },
        }
      : null;

    traceCodex('execution', 'prepared turn start', {
      conversationId: this.conversationId,
      threadId: this._threadId,
      model: resolvedModel,
      mode: turn.mode ?? (shouldUsePlanMode ? 'plan' : 'execute'),
      collaborationMode,
      hasImages: imageDataUrls.length > 0,
    });

    const turnResult = await appServer.turnStart(
      this._threadId,
      enrichedPrompt,
      resolvedModel ?? undefined,
      imageDataUrls.length > 0 ? imageDataUrls : undefined,
      collaborationMode,
      effectiveThinkingEffort,
    );
    this._manualThinkingEffortApplied = requestedThinkingEffort !== 'auto';
    config.onThinkingEffortApplied?.({
      requested: requestedThinkingEffort,
      adjusted: false,
    });
    this._turnId = turnResult.turn.id;
    config.onDispatchAccepted?.();
    traceCodex('execution', 'turn start acknowledged', {
      conversationId: this.conversationId,
      threadId: this._threadId,
      turnId: turnResult.turn.id,
      status: turnResult.turn.status,
    });
  }

  async cancel(): Promise<void> {
    const appServer = this._runtime.getAppServer();
    if (appServer && this._threadId && this._turnId) {
      const threadId = this._threadId;
      const turnId = this._turnId;
      try {
        await appServer.turnInterrupt(threadId, turnId);
      } catch (error) {
        if (/no active turn to interrupt/i.test(error instanceof Error ? error.message : String(error))) {
          const state = await this._waitForTurnState(turnId, 10_000);
          if (state === 'started' && this._threadId === threadId && this._turnId === turnId) {
            await appServer.turnInterrupt(threadId, turnId).catch((retryError) => {
              traceCodex('execution', 'turn interrupt retry failed', {
                conversationId: this.conversationId, threadId, turnId,
                error: retryError instanceof Error ? retryError.message : String(retryError),
              });
            });
          }
        } else {
          traceCodex('execution', 'turn interrupt failed', {
            conversationId: this.conversationId, threadId, turnId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    // Decline anything this conversation had outstanding. Interrupting the turn
    // does not answer an approval the app-server is already blocked on, so
    // pressing Stop while an approval card was up used to leave that request
    // dangling for the rest of the process's life. dispose() and resetThread()
    // already did this; cancel() did not.
    this._runtime._clearRequestsFor(this.conversationId, this._openRequestIds, true);
    this._approvalItems.clear();
    this._fileChangeItems.clear();
  }

  respondToApproval(requestId: string, approved: boolean, _alwaysAllow: boolean): void {
    const appServer = this._runtime.getAppServer();
    if (!appServer) return;
    this._openRequestIds.delete(requestId);
    const itemId = this._approvalItems.get(requestId);
    this._approvalItems.delete(requestId);
    // #1230: the person said no, so the command's step reads as declined, not as a failure.
    if (!approved && itemId) this._declinedItems.add(itemId);
    // Translate the string requestId back to the original server request id
    const origId = this._runtime._takeServerRequestId(requestId) ?? requestId;
    appServer.sendApprovalResponse(origId, approved ? 'accept' : 'decline');
  }

  /** Answer a Codex request_user_input question raised by this conversation. */
  answerQuestion(requestId: string | number, answers: Record<string, unknown>): void {
    this._openRequestIds.delete(`codex-${String(requestId)}`);
    this._runtime.getAppServer()?.sendToolRequestUserInputResponse(
      requestId,
      answers as Record<string, ToolRequestUserInputAnswer>,
    );
  }

  dispose(): void {
    // Outstanding approvals this conversation raised must be declined, not left
    // dangling on the shared app-server.
    this._runtime._clearRequestsFor(this.conversationId, this._openRequestIds, true);
    this._approvalItems.clear();
    this._fileChangeItems.clear();
    this._clearThread();
    this._threadApprovalKey = '';
  }

  // ── Internal (adapter-facing) ──────────────────────────────────────────────

  /** @internal — event listeners on the shared app-server call these. */
  /** Sprint 130 (G4): the turn's latest assistant message, by item id. */
  _lastAgentMessage: { itemId: string | null; text: string } = { itemId: null, text: '' };
  /** Sprint 155: the files this turn's completed `fileChange` items changed. */
  _turnFilesModified = new Set<string>();
  /** Pictures with ChatGPT: the pictures this turn's image tool made, and why it made none when it said. */
  _turnPicturesMade: MadePicture[] = [];
  _turnPictureFailure: string | null = null;

  _onTurnStarted(turnId: string): void {
    this._lastAgentMessage = { itemId: null, text: '' };
    this._turnFilesModified = new Set();
    this._turnPicturesMade = [];
    this._turnPictureFailure = null;
    this._lastStartedTurnId = turnId;
    for (const waiter of this._turnStateWaiters) waiter(turnId, 'started');
  }
  /** @internal */
  _onTurnCompleted(turnId: string): void {
    this._lastCompletedTurnId = turnId;
    if (this._turnId === turnId) this._turnId = null;
    for (const waiter of this._turnStateWaiters) waiter(turnId, 'completed');
  }
  /** @internal */
  _trackRequest(requestId: string): void { this._openRequestIds.add(requestId); }
  /** @internal — the app-server died; drop this conversation's thread state. */
  _onServerExit(): void {
    this._approvalItems.clear();
    this._fileChangeItems.clear();
    this._declinedItems.clear();
    this._clearThread();
    this._threadApprovalKey = '';
    this._openRequestIds.clear();
  }

  private _clearThread(): void {
    if (this._threadId) this._runtime._unbindThread(this._threadId);
    this._threadId = null;
    this._turnId = null;
    this._lastStartedTurnId = null;
    this._lastCompletedTurnId = null;
    this._defaultThinkingEffort = null;
    this._manualThinkingEffortApplied = false;
  }

  private _waitForTurnState(turnId: string, timeoutMs: number): Promise<'started' | 'completed' | 'timeout'> {
    if (this._lastCompletedTurnId === turnId) return Promise.resolve('completed');
    if (this._lastStartedTurnId === turnId) return Promise.resolve('started');
    return new Promise((resolve) => {
      const waiter = (observedId: string, state: 'started' | 'completed') => {
        if (observedId !== turnId) return;
        clearTimeout(timer);
        this._turnStateWaiters.delete(waiter);
        resolve(state);
      };
      const timer = setTimeout(() => {
        this._turnStateWaiters.delete(waiter);
        resolve('timeout');
      }, timeoutMs);
      this._turnStateWaiters.add(waiter);
    });
  }
}

/** Whether a failed Codex request failed on the sign-in (expired, refused or signed out), not on the network. */
export function isCodexSignInFailure(message: string): boolean {
  return /\b401\b|unauthori[sz]ed|(access|refresh|id)[ _]token|token[ _](is )?(expired|invalid|revoked)|\bexpired\b|sign(ed)?[ -]?out|log(ged)?[ -]?out|(sign|log)[ -]?in again|not (signed|logged) in|re-?authenticat/i.test(message);
}

export class CodexRuntime implements AgentRuntime {
  readonly id: AgentId = 'codex';

  private _appServer: CodexAppServer | null = null;
  private _auth: CodexAuth | null = null;
  private _loginInProgress = false;
  /**
   * Sprint 160 (#696): the ChatGPT login running now, on the app-server that started it. A second `beginLogin` (the
   * welcome, Home, the AI's sheet, its "Open the page again") gets its page instead of starting another login. It ends
   * with the login: Codex's answer, a stop, the 2-minute give-up, a sign-out, or that app-server going.
   */
  private _reportedPendingLogin = false;
  private _pendingLogin: {
    appServer: CodexAppServer;
    page: Promise<string>;
    url: string | null;
    alreadyOnPlan: boolean;
  } | null = null;
  private _loginPoll: ReturnType<typeof setInterval> | null = null;
  // Sprint 181: ChatGPT's readiness answer, and its re-read after a change signal.
  private readonly _readiness = new ReadinessTracker();
  private readonly _recheck = new ReadinessRecheck(this._readiness, () => this.readiness());
  // Right after a ChatGPT login finishes its app server restarts, so a read that misses it is made once more (Sprint
  // 156's #694, moved here from Home's card in Sprint 181 so every place gets it)
  private readonly _recheckAfterLogin = new ReadinessRecheck(this._readiness, () => this.readiness(), 1500);
  private _unhookReadiness: (() => void) | null = null;
  private _readinessReads = 0;
  private _readinessNoted = 0;
  /** Sprint 156 (#694): who hears the sign-in's polls until it stops, whoever (re)starts the poll (`listenToLoginPoll`). */
  private readonly _loginPollListeners = new Set<{ onStatus(status: CodexSidebarStatus): void; onEnd?(end: LoginPollEnd): void }>();

  /** One session per conversation, all sharing the single app-server process. */
  private readonly _sessions = new Map<string, CodexSession>();
  /** Reverse index for routing wire events, which carry `threadId`, not ours. */
  private readonly _sessionsByThread = new Map<string, CodexSession>();

  /**
   * Maps the string requestId we expose externally (e.g. "codex-42") back to
   * the original server request id for response routing via sendApprovalResponse().
   *
   * Needs no re-keying for multi-thread: `codex-${request.id}` uses the
   * app-server's connection-wide JSON-RPC id, which is unique across threads.
   */
  private readonly _requestIdMap = new Map<string, string | number>();
  /** Parallel index: which conversation raised each outstanding request. */
  private readonly _requestConversation = new Map<string, string>();

  /** Expose the underlying app server for auth operations in UnifiedViewProvider. */
  getAppServer(): CodexAppServer | null { return this._appServer; }
  /** Expose the auth object for login/logout/status in UnifiedViewProvider. */
  getAuth(): CodexAuth | null { return this._auth; }

  /**
   * Reset EVERY conversation's thread (e.g. after logout or de-auth).
   * Sprint 99: this used to be the only reset path and it nulled one scalar;
   * with N threads live it must fan out.
   */
  resetSession(): void {
    for (const session of this._sessions.values()) session.resetThread();
  }

  /** Reset one conversation's thread. */
  resetConversation(conversationId: string): void {
    this._sessions.get(conversationId)?.resetThread();
  }

  async createSession(conversationId: string, config: RuntimeSessionConfig): Promise<RuntimeSession> {
    this._ensureAppServer();
    await this._appServer!.ensureInitialized();

    const existing = this._sessions.get(conversationId);
    if (existing) {
      const continuation = resolveRuntimeContinuation('codex', config.continuation);
      if (continuation.kind === 'native' || !config.continuation?.fallbackContext) {
        existing.applyConfig(config);
        return existing;
      }
      this.disposeSession(conversationId);
    }
    const session = new CodexSession(conversationId, config, this);
    this._sessions.set(conversationId, session);
    return session;
  }

  /** Live session for a conversation, if one is open. */
  getSession(conversationId: string): CodexSession | undefined {
    return this._sessions.get(conversationId);
  }

  disposeSession(conversationId: string): void {
    const session = this._sessions.get(conversationId);
    if (!session) return;
    session.dispose();
    this._sessions.delete(conversationId);
  }

  /** Whether browser dynamic tools are wired into a conversation's thread. */
  getToolSetForThread(conversationId: string): string {
    return this._sessions.get(conversationId)?.getToolSetForThread() ?? '';
  }

  setLoginInProgress(v: boolean): void {
    if (v) this._loginInProgress = true;
    else this._endLogin();
  }

  isLoginInProgress(): boolean { return this._loginInProgress; }

  /** Sprint 160 (#696): the sign-in has ended, or Ritemark stopped waiting for it; the next `beginLogin` starts anew. */
  private _endLogin(): void {
    this._loginInProgress = false;
    this._pendingLogin = null;
  }

  /**
   * Stop the sign-in's poll; its listeners go with it, each told how it ended (Sprint 156: a failed login, or a stop
   * that isn't a restart, no longer leaves the welcome or Home waiting).
   */
  stopLoginPolling(end: LoginPollEnd = 'stopped'): void {
    const listeners = [...this._loginPollListeners];
    this._clearLoginPoll();
    this._loginPollListeners.clear();
    for (const listener of listeners) listener.onEnd?.(end);
  }

  private _clearLoginPoll(): void {
    if (this._loginPoll) {
      clearInterval(this._loginPoll);
      this._loginPoll = null;
    }
  }

  /**
   * Sprint 156 (#694): hear every poll of this sign-in, its last one included (ready, or the give-up after 2 minutes),
   * until the poll stops. A later `startLoginPolling` (the AI sheet's own, on `login-started`) restarts the poll with
   * its callback and keeps these listeners, where it used to drop the first caller's (the welcome's and Home's
   * ChatGPT sign-in, whose timeout never came).
   */
  listenToLoginPoll(onStatus: (status: CodexSidebarStatus) => void, onEnd?: (end: LoginPollEnd) => void): void {
    this._loginPollListeners.add({ onStatus, onEnd });
  }

  startLoginPolling(onStatus: (status: CodexSidebarStatus) => void): void {
    this._clearLoginPoll();
    let attempts = 0;
    const notify = (status: CodexSidebarStatus, listeners = [...this._loginPollListeners]) => {
      onStatus(status);
      for (const listener of listeners) listener.onStatus(status);
    };
    const poll = this._loginPoll = setInterval(() => {
      attempts += 1;
      void (async () => {
        const status = await this.getCodexSidebarStatus();
        if (this._loginPoll !== poll) return;
        const listeners = [...this._loginPollListeners];
        // An existing signed-in account can still be active while the browser waits for the new one.
        const ready = status.state === 'ready' && (!this._pendingLogin ||
          (status.authMethod === 'chatgpt' && !this._pendingLogin.alreadyOnPlan));
        notify(status, status.state === 'ready' && !ready ? [] : listeners);
        if (ready) {
          if (this.completePendingBrowserLogin()) return;
          this._endLogin();
          this.stopLoginPolling('ready');
          return;
        }
        if (attempts >= CODEX_LOGIN_POLL_ATTEMPTS) {
          this._endLogin();
          this._clearLoginPoll();
          this._loginPollListeners.clear();
          const finalStatus = await this.getCodexSidebarStatus();
          notify(finalStatus, finalStatus.state === 'ready' ? [] : listeners);
          for (const listener of listeners) listener.onEnd?.('gave-up');
        }
      })();
    }, CODEX_LOGIN_POLL_MS);
  }

  /**
   * Stop a ChatGPT sign-in's local listener (127.0.0.1:1455). The bundled Codex's app-server has no call that
   * cancels a login, and the listener lives in its process, so an app-server no conversation has a thread on is
   * stopped; the next use starts a fresh one. With a conversation on it, the listener is left to Codex.
   */
  stopLoginServer(): boolean {
    if (!this._appServer || this._sessionsByThread.size > 0) return false;
    this.stopLoginPolling();
    this._endLogin();
    const appServer = this._appServer;
    this._appServer = null;
    this._auth = null;
    appServer.dispose();
    return true;
  }

  /**
   * Whether ChatGPT's sign-in works the way a turn will use it (Sprint 133, the Windows round). `account/read`
   * only reports auth.json, and an older Codex reports an ended sign-in as signed in until a request fails. Reading
   * the plan's usage is one request with the sign-in; when it fails as a sign-in failure, or Codex then has no
   * account, the sign-in has ended. No token refresh is forced: refresh tokens rotate, and a forced refresh could
   * sign out the person's other Codex apps.
   */
  async verifySignIn(): Promise<boolean> {
    this._ensureAppServer();
    const auth = this._auth!;
    try {
      await this._appServer!.getAccountRateLimits();
      return true;
    } catch (error) {
      if (isCodexSignInFailure(error instanceof Error ? error.message : String(error))) return false;
      const status = await auth.getStatus();
      return status.authenticated;
    }
  }

  /**
   * Start ChatGPT's login and give its sign-in page. Sprint 160 (#696): while that login runs, every later caller
   * joins it and gets the same page, so two surfaces (or two presses) never start two logins.
   */
  async beginLogin(alreadyOnPlan = false): Promise<string> {
    this._ensureAppServer();
    const appServer = this._appServer!;
    const running = this._pendingLogin;
    if (running && running.appServer === appServer) return running.page;
    const login = {
      appServer,
      page: this._auth!.startLogin().then((started) => started.authUrl),
      url: null as string | null,
      alreadyOnPlan,
    };
    this._reportedPendingLogin = false;
    this._pendingLogin = login;
    login.page.then(
      (url) => { login.url = url; },
      () => { if (this._pendingLogin === login) this._pendingLogin = null; },
    );
    return login.page;
  }

  /** Sprint 160 (#696): the running login's sign-in page, once Codex has given it ("Open the page again"); else null. */
  signInPage(): string | null {
    const login = this._pendingLogin;
    return login && login.appServer === this._appServer ? login.url : null;
  }

  /** A readiness read can see the new account before its login-completed notification arrives. */
  completePendingBrowserLogin(): boolean {
    if (!this._pendingLogin || this._pendingLogin.alreadyOnPlan) return false;
    this._reportedPendingLogin = true;
    this._endLogin();
    this.stopLoginPolling('ready');
    emitCodexStatusInvalidated('login-finished');
    return true;
  }

  async logout(): Promise<void> {
    this._ensureAppServer();
    await this._auth!.logout();
    this._endLogin();
    this.stopLoginPolling();
    this.resetSession();
  }

  /** ChatGPT's status. Every answer is noted for its readiness (Sprint 181), whoever asked. */
  async getCodexSidebarStatus(): Promise<CodexSidebarStatus> {
    // Reads are numbered: an answer that arrives after a later read's is returned to its caller but not noted, so an
    // out-of-order answer is never announced as current (Sprint 181 review). Nor is one that started before ChatGPT's
    // status was invalidated (a sign-out while it ran); the re-read after that invalidation notes the current answer.
    const read = ++this._readinessReads;
    const invalidationsAtStart = codexStatusInvalidations();
    const status = await this._readCodexSidebarStatus();
    if (read > this._readinessNoted && invalidationsAtStart === codexStatusInvalidations()) {
      this._readinessNoted = read;
      this._readiness.note(readinessOfCodex(status));
    }
    return status;
  }

  /** ChatGPT's answer. A read that fails is returned, never noted. */
  async readiness(): Promise<Readiness> {
    try {
      return readinessOfCodex(await this.getCodexSidebarStatus());
    } catch (error) {
      return readinessOfFailedRead(error);
    }
  }

  lastReadiness(): Readiness | null {
    return this._readiness.last;
  }

  onDidChangeReadiness(listener: (answer: Readiness) => void): () => void {
    // A sign-in, a sign-out or a repair changed something: read again (joined with the first listener).
    this._unhookReadiness ??= onCodexStatusInvalidated((event) => {
      this._recheck.schedule();
      if (event.reason === 'login-finished') this._recheckAfterLogin.schedule();
    });
    return this._readiness.onDidChange(listener);
  }

  private async _readCodexSidebarStatus(): Promise<CodexSidebarStatus> {
    if (!isEnabled('codex-integration')) {
      return { enabled: false, state: 'disabled', version: null, authMethod: null, email: null, plan: null, error: null, diagnostics: [], repairCommand: null, binaryPath: null, compatibility: null };
    }
    const codexManager = new CodexManager();
    const binaryStatus = await codexManager.getBinaryStatus();
    if (!binaryStatus.available || !binaryStatus.runnable) {
      return { enabled: true, state: 'broken-install', version: binaryStatus.version ?? null, authMethod: null, email: null, plan: null, error: binaryStatus.error ?? 'ChatGPT is not available.', diagnostics: binaryStatus.diagnostics, repairCommand: binaryStatus.repairCommand ?? null, binaryPath: binaryStatus.binaryPath ?? null, compatibility: binaryStatus.compatibility ?? null };
    }
    try {
      this._ensureAppServer();
      const authStatus = await this._auth!.getStatus();
      return {
        enabled: true,
        state: authStatus.authenticated ? 'ready' : this._loginInProgress ? 'auth-in-progress' : 'needs-auth',
        version: binaryStatus.version ?? null,
        authMethod: authStatus.authMethod ?? null,
        email: authStatus.email ?? null,
        plan: authStatus.plan ?? null,
        error: null,
        diagnostics: binaryStatus.diagnostics,
        repairCommand: binaryStatus.repairCommand ?? null,
        binaryPath: binaryStatus.binaryPath ?? null,
        compatibility: binaryStatus.compatibility ?? null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { enabled: true, state: 'broken-install', version: binaryStatus.version ?? null, authMethod: null, email: null, plan: null, error: message, diagnostics: binaryStatus.diagnostics, repairCommand: binaryStatus.repairCommand ?? null, binaryPath: binaryStatus.binaryPath ?? null, compatibility: binaryStatus.compatibility ?? null };
    }
  }

  async getStatus(): Promise<RuntimeStatus> {
    try {
      const manager = new CodexManager();
      const binaryStatus = await manager.getBinaryStatus();
      const authenticated = this._auth?.isAuthenticated() ?? false;
      const authState: RuntimeStatus['authState'] =
        !binaryStatus.available ? 'not-installed' :
        !binaryStatus.runnable ? 'error' :
        authenticated ? 'authenticated' :
        'needs-auth';
      return {
        ready: binaryStatus.runnable && authenticated,
        authState,
        version: binaryStatus.version ?? undefined,
        diagnostics: binaryStatus.diagnostics,
      };
    } catch (err) {
      return {
        ready: false,
        authState: 'error',
        diagnostics: [err instanceof Error ? err.message : String(err)],
      };
    }
  }

  dispose(): void {
    this._unhookReadiness?.();
    this._unhookReadiness = null;
    this._recheck.dispose();
    this._recheckAfterLogin.dispose();
    this._readiness.dispose();
    this.resetConnection();
  }

  /** Restart the app-server after credentials change while keeping the window's readiness listeners. */
  resetConnection(): void {
    this._readinessNoted = this._readinessReads;
    this._endLogin();
    this.stopLoginPolling();
    for (const session of this._sessions.values()) session.dispose();
    this._sessions.clear();
    this._sessionsByThread.clear();
    this._requestIdMap.clear();
    this._requestConversation.clear();
    this._appServer?.dispose();
    this._appServer = null;
    this._auth = null;
    this._reportedPendingLogin = false;
  }

  // ── Internal wiring used by CodexSession ───────────────────────────────────

  /** @internal */
  _bindThread(threadId: string, session: CodexSession): void {
    this._sessionsByThread.set(threadId, session);
  }

  /** @internal */
  _unbindThread(threadId: string): void {
    this._sessionsByThread.delete(threadId);
  }

  /** @internal Consume the server request id for an exposed requestId. */
  _takeServerRequestId(requestId: string): string | number | undefined {
    const id = this._requestIdMap.get(requestId);
    this._requestIdMap.delete(requestId);
    this._requestConversation.delete(requestId);
    return id;
  }

  /**
   * @internal Drop one conversation's outstanding request ids, optionally
   * declining them upstream first so the agent is not left waiting forever.
   */
  _clearRequestsFor(conversationId: string, ids: Set<string>, decline: boolean): void {
    for (const requestId of ids) {
      const origId = this._requestIdMap.get(requestId);
      this._requestIdMap.delete(requestId);
      this._requestConversation.delete(requestId);
      if (decline && origId !== undefined) {
        this._appServer?.sendApprovalResponse(origId, 'decline');
      }
    }
    ids.clear();
    // Defensive: anything else still attributed to this conversation.
    for (const [requestId, owner] of this._requestConversation) {
      if (owner !== conversationId) continue;
      this._requestIdMap.delete(requestId);
      this._requestConversation.delete(requestId);
    }
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  /**
   * Resolve the conversation an event belongs to from its `threadId`.
   *
   * When the id is missing or unknown we fall back to the sole live session if
   * there is exactly one — that is unambiguous. With several live sessions an
   * unattributable event is DROPPED rather than misrouted into whichever chat
   * happens to be first (R5).
   */
  private _sessionForThread(threadId: string | undefined, what: string): CodexSession | undefined {
    if (threadId) {
      const hit = this._sessionsByThread.get(threadId);
      if (hit) return hit;
      traceCodex('event', 'dropped event for unknown thread', { event: what, threadId, liveSessions: this._sessions.size });
      return undefined;
    }
    if (this._sessions.size === 1) {
      return this._sessions.values().next().value;
    }
    traceCodex('event', 'dropped unattributable event', { event: what, threadId, liveSessions: this._sessions.size });
    return undefined;
  }

  private _ensureAppServer(): void {
    if (this._appServer) return;
    this._appServer = new CodexAppServer({ trace: traceCodex });
    const auth = this._auth = new CodexAuth(this._appServer);
    auth.on('statusChanged', (status: { authenticated: boolean }) => {
      if (this._auth !== auth) return;
      // De-auth invalidates every thread, not just one.
      if (!status.authenticated) this.resetSession();
      emitCodexStatusInvalidated('status-refresh');
    });
    auth.on('loginComplete', (event: { success: boolean }) => {
      if (this._auth !== auth || this._reportedPendingLogin) return;
      this._endLogin();
      this.stopLoginPolling(event.success ? 'ready' : 'failed');
      emitCodexStatusInvalidated(event.success ? 'login-finished' : 'status-refresh');
    });
    this._setupEventListeners();
  }

  /**
   * Registered ONCE on the shared app-server. Each callback resolves its
   * destination from `params.threadId`; nothing here may reach for "the"
   * session config.
   */
  private _setupEventListeners(): void {
    if (!this._appServer) return;

    this._appServer.on(
      'turn/started',
      (params: { threadId: string; turn: { id: string } }) => {
        this._sessionForThread(params.threadId, 'turn/started')?._onTurnStarted(params.turn.id);
      },
    );

    this._appServer.on(
      'item/started',
      (params: { item: CommandItemFields & { type: string; id: string; tool?: string }; threadId: string; turnId: string }) => {
        const session = this._sessionForThread(params.threadId, 'item/started');
        const config = session?.config;
        if (!session || !config) return;
        const itemType = params.item?.type;
        // A new assistant message starts: the last one is no longer the last.
        if (itemType === 'agentMessage') session._lastAgentMessage = { itemId: params.item.id ?? null, text: '' };
        if (itemType === 'fileChange' && params.item.id) session._fileChangeItems.set(params.item.id, (params.item as { changes?: unknown }).changes);
        if (itemType && itemType !== 'userMessage' && itemType !== 'reasoning' && !isDocumentReadTool(params.item.tool)) {
          const label = itemType === 'agentMessage' ? 'Thinking...' : `Running: ${itemType}`;
          const step: ToolStep | undefined = itemType === 'commandExecution'
            ? commandStep({ id: params.item.id, kind: 'shell', command: params.item.command },
              params.item.commandActions ?? params.item.parsed_cmd, params.item.cwd, config.workspacePath)
            : fileChangeStep(params.item);
          config.onProgress({ type: 'tool_use', message: label, tool: itemType, timestamp: Date.now(), ...(step ? { step } : {}) });
        }
      },
    );

    // The main streaming path. Before Sprint 99 this did not even destructure
    // threadId, so every chat's text landed in whichever config was last set.
    this._appServer.on('item/agentMessage/delta', (params: { delta: string; threadId?: string; itemId?: string }) => {
      const session = this._sessionForThread(params.threadId, 'item/agentMessage/delta');
      if (session) {
        const last = session._lastAgentMessage;
        if (params.itemId && last.itemId !== params.itemId) session._lastAgentMessage = { itemId: params.itemId, text: params.delta };
        else last.text += params.delta;
      }
      session?.config?.onProgress({
        type: 'text',
        message: params.delta,
        timestamp: Date.now(),
        ...(params.itemId ? { messageId: params.itemId } : {}),
      });
    });

    this._appServer.on('item/plan/delta', (params: { delta: string; threadId?: string }) => {
      const config = this._sessionForThread(params.threadId, 'item/plan/delta')?.config;
      config?.onCodexPlanDelta?.(params.delta);
    });

    this._appServer.on('turn/plan/updated', (params: {
      threadId: string; turnId: string;
      explanation: string | null;
      plan: Array<{ step: string; status: string }>;
    }) => {
      traceCodex('event', 'turn/plan/updated', params);
      const config = this._sessionForThread(params.threadId, 'turn/plan/updated')?.config;
      config?.onCodexPlanUpdate?.(params.explanation, params.plan);
    });

    this._appServer.on('item/completed', (params: { item: CommandItemFields & { type: string; id: string; text?: unknown; tool?: string; status?: string; aggregatedOutput?: string }; threadId?: string }) => {
      const session = this._sessionForThread(params.threadId, 'item/completed');
      const config = session?.config;
      if (!session || !config) return;
      const itemType = params.item?.type;
      // Sprint 155: a patch that applied changed its files; a command never counts.
      for (const file of changedFilesOfCodexItem(params.item)) {
        session._turnFilesModified.add(file);
        config.onFileWritten?.(file);
      }
      // Sprint 194 (review of #1340): the patch's approval is over, so its paths are no longer needed.
      if (itemType === 'fileChange' && params.item.id) session._fileChangeItems.delete(params.item.id);
      // Pictures with ChatGPT: what the image tool made (its saved file), or why it made none.
      const picture = madePictureOfCodexItem(params.item);
      if (picture) session._turnPicturesMade.push(picture);
      const pictureFailure = pictureFailureOfCodexItem(params.item);
      if (pictureFailure) session._turnPictureFailure = pictureFailure;
      // The finished message's own text, when Codex sends it, beats the deltas.
      if (itemType === 'agentMessage' && typeof params.item.text === 'string' && params.item.text.trim()) {
        session._lastAgentMessage = { itemId: params.item.id ?? null, text: params.item.text };
      }
      // #1230: taken for every finished item, a command or a declined patch, so the set keeps no id.
      const declined = session._declinedItems.delete(params.item?.id);
      if (itemType && itemType !== 'userMessage' && itemType !== 'reasoning' && itemType !== 'agentMessage' && !isDocumentReadTool(params.item.tool)) {
        const item = params.item;
        const command = itemType === 'commandExecution'
          ? commandStep({ id: item.id, kind: 'shell', command: item.command },
            item.commandActions ?? item.parsed_cmd, item.cwd, config.workspacePath)
          : undefined;
        const edit = fileChangeStep(item);
        const step = command ? (declined ? declinedStep(command) : toolStepResult(command,
          // Only rg --files and find emit one path per line.
          command.kind === 'folder' && /^(?:rg\s+--files\b|find\s)/.test(item.command ?? '')
            ? item.aggregatedOutput : undefined,
          item.status !== 'completed'))
          // #1322: a patch the person said no to reads as declined, from the card's own answer.
          : edit && (declined ? declinedStep(edit) : toolStepResult(edit, undefined, item.status !== 'completed'));
        config.onProgress({ type: 'done', message: `Done: ${itemType}`, tool: itemType, timestamp: Date.now(), ...(step ? { step } : {}) });
      }
    });

    this._appServer.on(
      'turn/completed',
      (params: { threadId: string; turn: { id: string; status: string; error: unknown } }) => {
        // Clear ONLY the completing thread's turn id. This used to clear a shared
        // scalar, so thread B completing wiped thread A's turn id and made A's
        // later cancel() a silent no-op.
        const session = this._sessionForThread(params.threadId, 'turn/completed');
        if (!session) return;
        session._onTurnCompleted(params.turn.id);
        const config = session.config;
        const errorMsg = formatCodexTurnError(params.turn.error);
        const { code: errorCode, httpStatus: errorHttpStatus } = codexTurnErrorCode(params.turn.error);
        const lastAgentMessage = session._lastAgentMessage.text.trim();
        const filesModified = workspaceFilesOnly(session._turnFilesModified, config.workspacePath);
        session._turnFilesModified = new Set();
        const picturesMade = session._turnPicturesMade;
        const pictureFailure = session._turnPictureFailure;
        session._turnPicturesMade = [];
        session._turnPictureFailure = null;
        config.onCodexComplete?.({
          status: params.turn.status,
          error: errorMsg,
          ...(lastAgentMessage ? { lastAgentMessage } : {}),
          ...(filesModified.length ? { filesModified } : {}),
          ...(picturesMade.length ? { picturesMade } : {}),
          ...(pictureFailure ? { pictureFailure } : {}),
          ...(errorMsg && errorCode ? { errorCode } : {}),
          ...(errorMsg && errorHttpStatus !== undefined ? { errorHttpStatus } : {}),
        });
        config.onProgress({ type: 'done', message: '', timestamp: Date.now() });
      },
    );

    // Synthetic, client-side, and the ONE event with no threadId on the wire —
    // it is fired by rpc()'s progressAfterMs timer. The conversation id is
    // threaded through threadStart() instead (B4).
    this._appServer.on('progress', (event: { method: string; message: string; conversationId?: string }) => {
      if (event.conversationId) {
        this._sessions.get(event.conversationId)?.config.onRpcProgress?.(event.method, event.message);
        return;
      }
      if (this._sessions.size === 1) {
        this._sessions.values().next().value?.config.onRpcProgress?.(event.method, event.message);
      }
    });

    // Sprint 143 (#544, R3a): Codex will try again after a wait (ChatGPT answered 429). The notification names
    // the try and the status; the wait's length comes from Codex's own log line, which may come just before
    // or just after it. Both carry the turn's id, so two chats waiting at once each get their own wait.
    const appServer = this._appServer;
    const retries = new CodexRetryPairing<{ session: CodexSession; notice: CodexRetryNotice }>();
    const tellRetry = (session: CodexSession, notice: CodexRetryNotice, wait: CodexRetryWaitHeard | null) => {
      session.config.onRuntimeRetry?.({
        ...(notice.attempt !== undefined ? { attempt: notice.attempt } : {}),
        ...(notice.of !== undefined ? { of: notice.of } : {}),
        busy: notice.busy,
        ...(wait ? { retryAt: wait.at + wait.delayMs } : {}),
      });
    };
    appServer.on(CODEX_ERROR_EVENT, (params: unknown) => {
      traceCodex('event', 'error', params);
      const notice = parseCodexRetryNotice(params);
      if (!notice) return;
      const session = this._sessionForThread(notice.threadId, 'error');
      if (!session) return;
      // Told at once; told again with the length when the line comes after.
      tellRetry(session, notice, retries.notice(notice.turnId, { session, notice }));
    });
    appServer.on(CODEX_RETRY_WAIT_EVENT, (wait: CodexRetryWaitHeard) => {
      const waiting = retries.wait(wait);
      if (waiting) tellRetry(waiting.session, waiting.notice, wait);
    });

    // Correctly global — but it must reach EVERY conversation, not just one.
    this._appServer.on('exit', () => {
      this._auth = null;
      this._appServer = null;
      this._sessionsByThread.clear();
      this._requestIdMap.clear();
      this._requestConversation.clear();
      for (const session of this._sessions.values()) {
        session._onServerExit();
        session.config.onExit?.();
      }
    });

    // Server-initiated requests (approvals + questions + Ritemark's tools).
    this._appServer.on(
      'server-request',
      (request: { id: string | number; method: string; params: Record<string, unknown> }) => {
        // Ritemark's dynamic tools (browser, task board)
        if (request.method === 'item/tool/call') {
          const params = request.params as Record<string, unknown>;
          const config = this._sessionForThread(threadIdOf(params), 'item/tool/call')?.config;
          const toolName = typeof params.tool === 'string' ? params.tool : '';
          let toolArgs: Record<string, unknown> = {};
          if (params.arguments && typeof params.arguments === 'object') {
            toolArgs = params.arguments as Record<string, unknown>;
          } else if (typeof params.arguments === 'string') {
            try { toolArgs = JSON.parse(params.arguments) as Record<string, unknown>; } catch { toolArgs = {}; }
          }
          if (config?.onDynamicToolCall) {
            const step: ToolStep | undefined = isDocumentReadTool(toolName) ? {
              id: typeof params.itemId === 'string' ? params.itemId : `dynamic:${request.id}`,
              kind: 'read',
              path: typeof toolArgs?.path === 'string' ? toolArgs.path : undefined,
            } : undefined;
            const progress = (step: ToolStep) => config.onProgress({
              type: 'tool_use', message: '', tool: toolName, timestamp: Date.now(), step,
            });
            if (step) progress(step);
            const respond = (reply: { text: string; success: boolean; reason?: DocumentReadReason }) => {
              if (step) progress(toolStepResult(step, reply.text, !reply.success, true, reply.reason));
              this._appServer?.sendToolCallResponse(request.id, reply.text, reply.success);
            };
            void config.onDynamicToolCall(toolName, toolArgs, request.id).then(
              respond,
              () => respond({ text: `Tool error: ${toolName}`, success: false }),
            );
          } else {
            this._appServer?.sendToolCallResponse(request.id, `Unknown dynamic tool: ${toolName}`, false);
          }
          return;
        }

        // Codex question (requestUserInput)
        if (request.method === 'item/tool/requestUserInput') {
          const params = request.params as Record<string, unknown>;
          const session = this._sessionForThread(threadIdOf(params), 'item/tool/requestUserInput');
          if (!session) return;
          const questions = Array.isArray(params.questions)
            ? (params.questions as Array<Record<string, unknown>>)
                .filter(Boolean)
                .map((q) => ({
                  id: typeof q.id === 'string' && q.id.trim() ? q.id.trim() : crypto.randomUUID(),
                  header: typeof q.header === 'string' && q.header.trim() ? q.header.trim() : 'Input',
                  question: typeof q.question === 'string' ? q.question : '',
                  options: Array.isArray(q.options)
                    ? (q.options as Array<Record<string, unknown>>).flatMap((o) => {
                        const label = typeof o.label === 'string' ? o.label.trim() : '';
                        return label ? [{ label, description: typeof o.description === 'string' ? o.description : '' }] : [];
                      })
                    : [],
                  multiSelect: false,
                }))
                .filter((q) => q.question.trim())
            : [];
          session._trackRequest(`codex-${String(request.id)}`);
          session.config.onCodexQuestion?.(request.id, questions);
          return;
        }

        // Approval requests (shell commands, file changes)
        const routed = routeApprovalRequest(request);
        if (routed.type === 'denied') {
          console.warn(`[CodexRuntime] → UNKNOWN method "${routed.method}" — declining ${routed.requestId}`);
          this._appServer?.sendApprovalResponse(routed.requestId, 'decline');
          return;
        }

        const session = this._sessionForThread(routed.threadId, request.method);
        if (!session) {
          // Never approve on behalf of an unknown conversation.
          this._appServer?.sendApprovalResponse(routed.requestId, 'decline');
          return;
        }

        const requestId = `codex-${String(request.id)}`;
        this._requestIdMap.set(requestId, request.id);
        this._requestConversation.set(requestId, session.conversationId);
        session._trackRequest(requestId);
        const itemId = request.params?.itemId;
        if (typeof itemId === 'string') session._approvalItems.set(requestId, itemId);

        let req: UnifiedApprovalRequest;
        if (routed.type === 'command') {
          req = { requestId, agentId: 'codex', kind: 'shell-command', command: routed.command, workingDir: routed.workingDir };
        } else {
          // The current schema names only the item; its changes came with item/started (review of #1340, finding 3).
          const fromApproval = codexPatchTargets(routed.fileChanges);
          const target = fromApproval.paths.length || typeof itemId !== 'string'
            ? fromApproval
            : codexPatchTargets(session._fileChangeItems.get(itemId));
          req = {
            requestId, agentId: 'codex', kind: 'file-write', diff: JSON.stringify(routed.fileChanges, null, 2),
            ...(target.paths.length ? { filePaths: target.paths } : {}),
            ...(target.movesOrDeletes ? { movesOrDeletes: true } : {}),
          };
        }
        session.config.onApprovalRequest(req);
      },
    );
  }
}
