/**
 * ClaudeCodeRuntime — AgentRuntime adapter for the Claude Code SDK.
 *
 * Wraps AgentSession (AgentRunner.ts) and maps its progress/approval callbacks
 * to the unified AgentRuntime interface. Does NOT rewrite AgentSession internals.
 *
 * Sprint 99: one `ClaudeCodeSession` per conversation. The Phase-2 audit
 * established that `AgentSession` is already a clean per-conversation unit — every
 * turn field is an instance field and there is no module-level singleton — so
 * concurrency here is a matter of holding several instances rather than one, and
 * of never handing one conversation's session to another.
 */

import { AgentSession } from './AgentRunner';
import { getSetupStatus, isCurrentSetupStatus, onSetupStatusDropped, onSetupStatusRead } from './setup';
import { readinessOfClaude, readinessOfFailedRead, type Readiness } from '../runtime/readiness';
import { ReadinessRecheck, ReadinessTracker } from '../runtime/readinessTracker';
import type {
  AgentId,
  AgentQuestion,
  AgentPlanApprovalRequest,
  FileAttachment,
} from './types';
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
import { classifyClaudeAuthenticationError } from '../runtime/runtimeErrorPresentation';

/** One conversation's Claude Code session. */
export class ClaudeCodeSession implements RuntimeSession {
  readonly agentId: AgentId = 'claude-code';

  private _session: AgentSession;
  private _config: RuntimeSessionConfig;
  private readonly _binaryPath: string | undefined;
  /** Model of the live session — used to decide reuse vs recreate. */
  private _activeModel: string | undefined;
  private _activeResolvedModel: string | undefined;
  /** Sprint 127 R1: a changed declaration for the running model needs a new CLI process. */
  private _activeDeclarationKey: string;

  /**
   * Pending question requests, so respondToApproval() can look them up.
   * Key = toolUseId from AgentQuestion.
   *
   * Note (W2): the unified respondToApproval interface only carries `approved: boolean`,
   * which cannot represent multi-choice question answers. The W2 webview message bridge
   * will extend this with a full answer payload or route question answers out-of-band.
   * For now, approved=true → first available option; approved=false → empty answers.
   */
  private readonly _pendingQuestions = new Map<string, AgentQuestion>();

  constructor(
    readonly conversationId: string,
    config: RuntimeSessionConfig,
    binaryPath: string | undefined,
  ) {
    this._config = config;
    this._binaryPath = binaryPath;
    this._activeModel = config.model;
    this._activeResolvedModel = config.expectedResolvedModel;
    this._activeDeclarationKey = declarationKey(config);
    this._session = ClaudeCodeSession._build(config, binaryPath);
    this._session.setLiveHooks(config.live ?? null);
  }

  /** Sprint 128 (R7): stop one background task of this conversation. */
  async stopBackgroundTask(taskId: string): Promise<void> {
    await this._session.stopBackgroundTask(taskId);
  }

  /** Sprint 128: the work still running in the background. */
  backgroundTaskCount(): number {
    return this._session.backgroundTasks.length;
  }

  private static _build(config: RuntimeSessionConfig, binaryPath: string | undefined): AgentSession {
    const continuation = resolveRuntimeContinuation('claude-code', config.continuation);
    if (continuation.kind === 'native') config.onContinuationState?.({ mode: 'pending' });
    if (continuation.kind === 'fallback') {
      config.onContinuationState?.(config.continuation?.fallbackContext
        ? transcriptRestoredState(config.continuation.fallbackContext)
        : { mode: 'context-unavailable', failureCategory: continuation.failureCategory });
    }
    const compatibility = config.continuation?.compatibility;
    return new AgentSession({
      workspacePath: config.workspacePath,
      model: config.model,
      expectedResolvedModel: config.expectedResolvedModel,
      ...(config.claudeModelDeclaration ? { modelDeclaration: config.claudeModelDeclaration } : {}),
      pathToClaudeCodeExecutable: binaryPath,
      excludedFolders: config.excludedFolders,
      extraSystemPromptAppend: config.extraSystemPrompt,
      mcpServers: config.mcpServers,
      tools: config.availableTools,
      settingSources: config.settingSources,
      ...(config.onlyMcpServers ? { onlyMcpServers: config.onlyMcpServers } : {}),
      allowedTools: config.allowedTools,
      approvalMode: config.approvalMode ?? 'auto',
      planFirst: config.planFirst === true,
      ...(config.anthropicApiKey ? { anthropicApiKey: config.anthropicApiKey } : {}),
      ...(continuation.kind === 'native' ? { resumeSessionId: continuation.descriptor.nativeReference } : {}),
      ...(config.onReach ? { onReach: config.onReach } : {}),
      onSessionCheckpoint: (sessionId) => {
        if (compatibility) {
          config.onContinuationCheckpoint?.(continuationCheckpoint(
            sessionId,
            compatibility,
            continuation.kind === 'native'
              ? continuation.descriptor.coveredThroughEventId
              : config.continuation?.fallbackContext?.coveredThroughEventId ?? null,
          ));
        }
        config.onContinuationState?.(continuation.kind === 'native'
          ? { mode: 'native-restored' }
          : config.continuation?.fallbackContext
            ? transcriptRestoredState(config.continuation.fallbackContext)
            : { mode: 'not-attempted' });
      },
    });
  }

  /**
   * Re-apply per-turn config to THIS conversation's session.
   *
   * Sprint 103 R3 (audit F8): the warm session is kept across EVERY policy
   * change — autonomy and plan-first switch live via the SDK's
   * `setPermissionMode`, so conversation context survives. The session is
   * recreated only when the model changes or the process died, and that reset
   * is announced to the transcript instead of happening silently.
   */
  applyConfig(config: RuntimeSessionConfig, binaryPath: string | undefined): void {
    this._config = config;

    if (this._session.isActive
      && this._activeModel === config.model
      && this._activeResolvedModel === config.expectedResolvedModel
      && this._activeDeclarationKey === declarationKey(config)) {
      this._session.setApprovalMode(config.approvalMode ?? 'auto', config.planFirst === true);
      this._session.setLiveHooks(config.live ?? null);
      return;
    }

    const hadLiveSession = this._session.isActive;
    this._session.close();
    this._pendingQuestions.clear();
    this._activeModel = config.model;
    this._activeResolvedModel = config.expectedResolvedModel;
    this._activeDeclarationKey = declarationKey(config);
    this._session = ClaudeCodeSession._build(config, binaryPath);
    this._session.setLiveHooks(config.live ?? null);
    if (hadLiveSession) {
      config.onProgress({
        type: 'session_reset',
        message: "New session — earlier conversation isn't carried over.",
        timestamp: Date.now(),
      });
    }
  }

  async prompt(turn: RuntimeTurnConfig): Promise<void> {
    const config = this._config;

    // UnifiedAttachment is structurally identical to FileAttachment — safe cast
    const attachments = turn.attachments as FileAttachment[] | undefined;

    // Sprint 103 R2: no prompt-level plan reminder — plan behavior comes from
    // the SDK's native plan mode (permissionMode 'plan' + planModeInstructions).
    const continuation = resolveRuntimeContinuation('claude-code', config.continuation);
    let promptText = frameRuntimePrompt(
      turn.prompt,
      continuation.kind === 'native'
        ? config.continuation?.nativeDelta
        : config.continuation?.fallbackContext,
    );

    try {
      let providerAccepted = false;
      const send = () => this._session.sendMessage({
        prompt: promptText,
        attachments,
        activeFile: turn.activeFile,
        timeoutMinutes: turn.timeoutMinutes,
        onProgress: config.onProgress,
        onFileWritten: config.onFileWritten,
        onPlanApproval: (request: AgentPlanApprovalRequest) => {
          const req: UnifiedApprovalRequest = {
            requestId: request.toolUseId,
            agentId: 'claude-code',
            kind: 'plan',
            planText: request.plan,
          };
          config.onApprovalRequest(req);
        },
        onToolApproval: (request) => {
          // 'ask' mode — surface a unified file-write/shell-command approval card.
          const req: UnifiedApprovalRequest = {
            requestId: request.toolUseId,
            agentId: 'claude-code',
            kind: request.kind,
            filePath: request.filePath,
            command: request.command,
          };
          config.onApprovalRequest(req);
        },
        onQuestion: (question: AgentQuestion) => {
          this._pendingQuestions.set(question.toolUseId, question);
          // Surface via onQuestion callback (UI question card) rather than the
          // approval gate — questions need multi-choice answers, not approve/reject.
          config.onQuestion?.(question);
        },
        onDispatchAccepted: () => {
          providerAccepted = true;
          config.onDispatchAccepted?.();
        },
        thinkingEffort: turn.thinkingEffort ?? 'auto',
        onThinkingEffortApplied: (applied, adjusted = false) => {
          config.onThinkingEffortApplied?.({
            requested: turn.thinkingEffort ?? 'auto',
            ...(applied ? { applied } : {}),
            adjusted,
          });
        },
      });
      let result = await send();
      // An invalid/expired resume can fail before the SDK emits any provider
      // event. In that proven-unsent case retry this same accepted user prompt
      // once in a fresh session with the full transcript pack. Once any
      // provider evidence exists, never retry silently.
      if (result.error
        && continuation.kind === 'native'
        && config.continuation?.fallbackContext
        && !providerAccepted) {
        this._session.close();
        const fallbackConfig: RuntimeSessionConfig = {
          ...config,
          continuation: {
            ...config.continuation,
            descriptor: undefined,
            nativeDelta: undefined,
          },
        };
        this._config = fallbackConfig;
        this._session = ClaudeCodeSession._build(fallbackConfig, this._binaryPath);
        promptText = frameRuntimePrompt(turn.prompt, config.continuation.fallbackContext);
        result = await send();
      }
      config.onComplete?.({
        text: result.text,
        filesModified: result.filesModified,
        metrics: result.metrics,
        error: result.error,
        failureKind: classifyClaudeAuthenticationError(result.error, Boolean(config.anthropicApiKey)),
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
      });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      config.onComplete?.({
        error,
        failureKind: classifyClaudeAuthenticationError(error, Boolean(config.anthropicApiKey)),
      });
    }
  }

  /** Answer a multi-choice question from the agent. Called when the webview posts agent-answer-question. */
  answerQuestion(toolUseId: string, answers: Record<string, string>): void {
    this._session.answerQuestion(toolUseId, answers);
  }

  /** True when this session raised the given approval/question id. */
  owns(requestId: string): boolean {
    return this._pendingQuestions.has(requestId);
  }

  async cancel(): Promise<void> {
    this._session.interrupt();
  }

  respondToApproval(requestId: string, approved: boolean, _alwaysAllow: boolean, feedback?: string): void {
    // Both tool ('ask') and plan approvals key on toolUseId. Try the tool gate
    // first; if it didn't match, route to plan approval.
    if (this._session.answerToolApproval(requestId, approved)) return;
    this._session.answerPlanApproval(requestId, approved, feedback);
  }

  dispose(): void {
    this._session.close();
    this._pendingQuestions.clear();
  }
}

/** How many times `readiness()` asks again when its check was overtaken. */
const CURRENT_READ_TRIES = 3;

export class ClaudeCodeRuntime implements AgentRuntime {
  readonly id: AgentId = 'claude-code';

  private readonly _sessions = new Map<string, ClaudeCodeSession>();

  // Sprint 181: Claude's readiness answer. The check's hooks are joined with the first listener, so an instance
  // nobody listens to (a scheduled run's own) holds none.
  private readonly _readiness = new ReadinessTracker();
  private readonly _recheck = new ReadinessRecheck(this._readiness, () => this.readiness());
  private _unhook: (() => void) | null = null;

  async createSession(conversationId: string, config: RuntimeSessionConfig): Promise<RuntimeSession> {
    // Verify Claude Code is ready before creating a session
    const status = await getSetupStatus();
    if (status.state !== 'ready') {
      throw new Error(
        status.error ??
          (status.state === 'broken-install'
            ? 'Claude is installed but not ready. Repair it first.'
            : status.state === 'needs-auth' || status.state === 'auth-in-progress'
              ? 'Claude is not signed in yet. Finish Claude.ai sign-in first.'
              : 'Claude is not installed yet. Complete setup first.'),
      );
    }

    // Reuse strictly per conversation. There is deliberately no "reuse if the
    // model matches" shortcut across conversations — that would hand one chat the
    // session, and therefore the context, belonging to another.
    const existing = this._sessions.get(conversationId);
    if (existing) {
      const continuation = resolveRuntimeContinuation('claude-code', config.continuation);
      if (continuation.kind === 'native' || !config.continuation?.fallbackContext) {
        existing.applyConfig(config, status.binaryPath);
        return existing;
      }
      // A descriptor/config mismatch must not keep using an in-memory session
      // that the host has declared incompatible or ambiguous.
      this.disposeSession(conversationId);
    }

    const session = new ClaudeCodeSession(conversationId, config, status.binaryPath);
    this._sessions.set(conversationId, session);
    return session;
  }

  /** Live session for a conversation, if one is open. */
  getSession(conversationId: string): ClaudeCodeSession | undefined {
    return this._sessions.get(conversationId);
  }

  disposeSession(conversationId: string): void {
    const session = this._sessions.get(conversationId);
    if (!session) return;
    session.dispose();
    this._sessions.delete(conversationId);
  }

  async getStatus(): Promise<RuntimeStatus> {
    try {
      const status = await getSetupStatus();
      const authState: RuntimeStatus['authState'] =
        status.state === 'ready' ? 'authenticated' :
        (status.state === 'needs-auth' || status.state === 'auth-in-progress') ? 'needs-auth' :
        (status.state === 'not-installed' || status.state === 'broken-install') ? 'not-installed' :
        'error';
      return {
        ready: status.state === 'ready',
        authState,
        version: status.cliVersion ?? undefined,
        diagnostics: status.diagnostics,
      };
    } catch (err) {
      return {
        ready: false,
        authState: 'error',
        diagnostics: [err instanceof Error ? err.message : String(err)],
      };
    }
  }

  /**
   * Claude's current answer. A check overtaken while it ran (a sign-out, a key change) is asked again, up to three
   * times, so the caller gets what is true now; only a current answer is noted, so an overtaken one is never announced
   * (Sprint 181 review). A read that fails is returned, never noted.
   */
  async readiness(options?: { refresh?: boolean }): Promise<Readiness> {
    try {
      let status = await getSetupStatus(options);
      for (let again = 0; again < CURRENT_READ_TRIES && !isCurrentSetupStatus(status); again += 1) {
        status = await getSetupStatus();
      }
      const answer = readinessOfClaude(status);
      if (isCurrentSetupStatus(status)) this._readiness.note(answer);
      return answer;
    } catch (error) {
      return readinessOfFailedRead(error);
    }
  }

  lastReadiness(): Readiness | null {
    return this._readiness.last;
  }

  onDidChangeReadiness(listener: (answer: Readiness) => void): () => void {
    if (!this._unhook) {
      // Every finished check is noted, wherever it was asked for (#747); a dropped answer is read again.
      const offRead = onSetupStatusRead((status) => { this._readiness.note(readinessOfClaude(status)); });
      const offDropped = onSetupStatusDropped(() => this._recheck.schedule());
      this._unhook = () => { offRead(); offDropped(); };
    }
    return this._readiness.onDidChange(listener);
  }

  dispose(): void {
    for (const session of this._sessions.values()) {
      session.dispose();
    }
    this._sessions.clear();
    this._unhook?.();
    this._unhook = null;
    this._recheck.dispose();
    this._readiness.dispose();
  }
}

function declarationKey(config: RuntimeSessionConfig): string {
  return JSON.stringify(config.claudeModelDeclaration ?? null);
}
