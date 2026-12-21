/**
 * AcpRuntime — AgentRuntime adapter for the ACP/OpenCode runtime.
 *
 * Wraps AcpManager and maps its requestPermission + approveWrite callbacks to
 * the unified AgentRuntime interface. Does NOT rewrite AcpManager internals.
 *
 * BYOK provider keys arrive via `RuntimeSessionConfig.byokEnv` (built from
 * SecretStorage in UnifiedViewProvider) and are forwarded to the OpenCode
 * subprocess when it is first spawned.
 *
 * Sprint 99 (decision D1): one `AcpSession` per conversation, all sharing ONE
 * OpenCode subprocess and ONE AcpManager. The safety-critical part of that
 * change is the write-approval set (C1) — see `_recentlyPermissionedWrites`.
 */

import { acpReach } from '../runtime/reach';
import { listProjectSkillNames } from '../agent/discovery';
import * as crypto from 'crypto';
import { AcpManager } from './acpManager';
import type { AcpPromptImage } from './acpClient';
import { traceAcp } from './acpTrace';
import { findBundledAgentRuntime, readBundledRuntimeVersion } from '../utils/bundledAgentRuntime';
import { RitemarkIpcServer } from '../runtime/RitemarkIpcServer';
import type { RitemarkIpcRequest, RitemarkIpcResult } from '../runtime/RitemarkIpcServer';
import { RitemarkToolsInjector } from '../runtime/RitemarkToolsInjector';
import { BOARD_TOOL_GROUP, toolGroupById, toolGroupsFor } from '../runtime/ritemarkTools';
import { isCommandCall, NEVER_BOARD_KINDS } from '../gemini/geminiPermission';
import { isEnabled } from '../features';
import type { AgentId } from '../agent/types';
import type { BrowserTurnPage } from '../browser/BrowserActionTools';
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  WriteTextFileRequest,
} from '@agentclientprotocol/sdk';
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
  type NormalizedRuntimeContext,
} from '../runtime/continuation';
import type { ExplicitThinkingEffort } from '../runtime/thinkingEffort';
import { thinkingEffortLabel } from '../runtime/thinkingEffort';
import { ACP_QUIET_STREAM_ERROR, acpTurnErrorCode } from '../runtime/runtimeErrorPresentation';
import { getByokProviderModels, onUpdate as onModelCatalogUpdate } from '../ai/modelCatalog';
import { OPENCODE_PROFILE, type AcpAgentProfile } from './acpProfile';
import { onByokKeysChanged, readByokFlags } from './acpReadiness';
import { readinessOfFailedRead, readinessOfOpenCode, type Readiness } from '../runtime/readiness';
import { ReadinessRecheck, ReadinessTracker } from '../runtime/readinessTracker';
import { workspaceFilesOnly } from '../runtime/turnFiles';
import { activeFileLines } from '../decks/currentSlide';

type ApprovalDecision = { approved: boolean; alwaysAllow: boolean };
type PendingApproval = (result: ApprovalDecision | undefined) => void;

const _toolsInjector = new RitemarkToolsInjector();

/** #658: OpenCode's browser requests name no conversation, so two conversations mid-turn cannot share the browser. */
export const ANOTHER_OPENCODE_CONVERSATION_ERROR =
  'Another OpenCode conversation is using the browser right now. Nothing was done. Try again when that conversation has finished.';

/**
 * #658: an OpenCode turn timed out and is still stopping. A browser call that arrives now may be that turn's, and the
 * requests name no conversation, so it is refused rather than sent to another conversation's page.
 */
export const ENDED_OPENCODE_TURN_ERROR =
  'An OpenCode turn that timed out is still stopping. Nothing was done in the browser. Try again in a moment.';

/** The two browser refusals in an agent's own name (Sprint 180: Google's agent shares them). */
function anotherConversationError(name: string): string {
  return ANOTHER_OPENCODE_CONVERSATION_ERROR.replace('OpenCode', name);
}
function endedTurnError(name: string): string {
  return ENDED_OPENCODE_TURN_ERROR.replace('OpenCode', name);
}

/**
 * #658: how long a timed-out turn's browser calls are refused at most, when its prompt never settles after the cancel
 * (a provider that hangs for good): another conversation's browser actions are refused only that long because of it.
 */
export const ENDED_OPENCODE_TURN_HOLD_MS = 60_000;

/**
 * A permission request for one of the board tools (Phase 0, P3). With
 * Ritemark's OpenCode permissions they never ask; this covers a user whose own
 * OpenCode config asks for everything, and OpenCode's `doom_loop` check on
 * three identical calls in a row. Edits and shell commands keep asking.
 */
export function isBoardToolPermission(params: RequestPermissionRequest): boolean {
  const call = params.toolCall;
  // A title can carry text the model wrote (a command, its description), so a title that merely
  // starts with the board's prefix proves nothing. Like Gemini's `isAgyBoardTool`: only an exact
  // board tool name, never a command or a change (kind or raw input), is the board's own call.
  // OpenCode (1.19.6) gives its MCP tools kind 'other'; any other kind (execute, edit, read, search…)
  // is never a board call, even when its title (a command, a path, a pattern) matches a board name.
  if (!call || (call.kind && (call.kind !== 'other' || NEVER_BOARD_KINDS.has(call.kind))) || isCommandCall(call)) return false;
  const raw = call.rawInput as Record<string, unknown> | undefined;
  if (raw && typeof raw === 'object' && ('command' in raw || 'cmd' in raw || 'CommandLine' in raw)) return false;
  const title = typeof call.title === 'string' ? call.title : '';
  if (BOARD_TOOL_PERMISSION_NAMES.has(title)) return true;
  if (title === 'doom_loop') {
    const tool = (raw as { tool?: unknown } | undefined)?.tool;
    return typeof tool === 'string' && BOARD_TOOL_PERMISSION_NAMES.has(tool);
  }
  return false;
}

/** The board's tools as OpenCode names them: `ritemark_board_<tool>`, exactly. */
const BOARD_TOOL_PERMISSION_NAMES: ReadonlySet<string> = new Set(
  BOARD_TOOL_GROUP.tools.map((tool) => `${BOARD_TOOL_GROUP.server}_${tool.name}`),
);

// The 90-second quiet window is separate from the inactivity setting, which sets the turn ceiling.
const ACP_QUIET_STREAM_MS = 90_000;
const ACP_TURN_CEILING_MS = 15 * 60_000;
// Give the notification time to flush before completion can dispose the subprocess.
const ACP_CANCEL_WRITE_MS = 1_000;

/**
 * Compose what is sent to the ACP agent for one turn. Pure — no I/O — so the
 * injection order and once-per-session capability-context behaviour are
 * unit-testable without a live process (Sprint 101 S6.2).
 *
 * Order (top → bottom): capability context (first turn only) · attachments ·
 * `[Currently editing: …]` · the user's prompt.
 *
 * Pictures (Sprint 192, #1233): when the agent takes pictures (`takesImages`), each image attachment goes as an ACP
 * image block and the text carries only its name. When it doesn't, the text carries only the picture's name, never its
 * data, and `nameOnlyImageCount` counts them for the turn's line (the Experience lead, 13 December 2026).
 *
 * PDFs (#1283): a PDF's data is base64, so the text carries only its name and `nameOnlyPdfCount` counts them for the
 * turn's line. Only a `text` attachment goes with its content.
 */
export function buildAcpPromptText(
  turn: RuntimeTurnConfig,
  opts: { capabilityContext?: string; takesImages?: boolean } = {},
): { text: string; images: AcpPromptImage[]; nameOnlyImageCount: number; nameOnlyPdfCount: number } {
  let promptText = turn.prompt;
  // Active file context — same `[Currently editing: …]` preamble Claude Code and
  // Codex inject, so "edit this file" prompts know the target.
  if (turn.activeFile) {
    promptText = `${activeFileLines(turn.activeFile).join('\n')}\n\n${promptText}`;
  }
  const images: AcpPromptImage[] = [];
  let nameOnlyImageCount = 0;
  let nameOnlyPdfCount = 0;
  if (turn.attachments && turn.attachments.length > 0) {
    const blocks = turn.attachments.map((a) => {
      if (a.kind === 'text') return `**Attachment: ${a.name}**\n\`\`\`\n${a.data}\n\`\`\``;
      if (a.kind === 'pdf') {
        // #1283: a PDF's data is base64, never readable text. Send its name only, as for pictures.
        nameOnlyPdfCount += 1;
        return `**Attachment: ${a.name}**`;
      }
      if (opts.takesImages) images.push({ data: a.data, mimeType: a.mediaType });
      else nameOnlyImageCount += 1;
      return `**Attachment: ${a.name}**`;
    });
    promptText = `${blocks.join('\n\n')}\n\n${promptText}`;
  }
  // Capability context (Sprint 101 #154): ACP has no system prompt, so the shared
  // context rides in as a standing preamble on the first turn of the session.
  if (opts.capabilityContext && opts.capabilityContext.trim()) {
    promptText = `${opts.capabilityContext}\n\n${promptText}`;
  }
  return { text: promptText, images, nameOnlyImageCount, nameOnlyPdfCount };
}

/** Whether pictures go as image blocks: the agent says it takes them and its profile sends them (#1233). */
export function picturesAccepted(profile: AcpAgentProfile, agentTakesImages: boolean | undefined): boolean | undefined {
  return agentTakesImages === undefined ? undefined : agentTakesImages && profile.sendsPictures === true;
}

/**
 * The turn's line when the model got only the pictures' names. `model`: the agent said its model can't see pictures
 * (the Experience lead's words, 13 December 2026). `ritemark`: Ritemark doesn't send this agent pictures yet (OpenCode).
 */
export function nameOnlyImagesLine(agentName: string, count: number, why: 'model' | 'ritemark' = 'model'): string {
  const got = count === 1 ? "it got the picture's name instead." : "it got the pictures' names instead.";
  return why === 'ritemark'
    ? `${agentName} doesn't get pictures in Ritemark, so ${got}`
    : `${agentName} can't see pictures with this model, so ${got}`;
}

/** The turn's line when the agent got only the PDFs' names (#1283), in the words of the pictures' `ritemark` line. */
export function nameOnlyPdfsLine(agentName: string, count: number): string {
  const got = count === 1 ? "it got the PDF's name instead." : "it got the PDFs' names instead.";
  return `${agentName} doesn't get PDFs in Ritemark, so ${got}`;
}

/**
 * One conversation's OpenCode session (an ACP `ses_…` on the shared connection).
 */
export class AcpSession implements RuntimeSession {
  /** The runtime's agent (OpenCode, or Google's agent; Sprint 180). */
  get agentId(): AgentId { return this._runtime.profile.id; }
  private get agentProfileId(): AgentId { return this._runtime.profile.id; }
  private get agentName(): string { return this._runtime.profile.name; }

  private _config: RuntimeSessionConfig;

  /** Pending approval promises keyed by requestId. Resolved by respondToApproval(). */
  readonly pendingApprovals = new Map<string, PendingApproval>();

  /**
   * Files whose `edit` was approved via session/request_permission, so the
   * follow-up fs/write_text_file for the same path is auto-allowed instead of
   * double-prompting.
   *
   * SAFETY (Sprint 99 C1): this set is PER SESSION. It used to be a
   * process-wide `Set<filePath>` on the runtime, which under multi-session is a
   * cross-chat approval bypass — chat A approving a write to `foo.md` would
   * silently auto-allow chat B's write to the same path. Any regression here
   * breaks the OpenCode permission-gate invariant and is a release blocker.
   */
  readonly recentlyPermissionedWrites = new Set<string>();

  /**
   * Whether this session has already injected the shared capability context
   * (`config.extraSystemPrompt`). ACP has no system-prompt mechanism, so the
   * context is prepended to the FIRST turn only — OpenCode retains earlier turn
   * text in the session, so once is enough and per-turn injection would bloat
   * every prompt. See Sprint 101 technical-plan §4.
   */
  private _capabilityContextInjected = false;
  private _dispatchAccepted = false;
  private _manualThinkingEffortApplied = false;
  private _stopPreparation?: () => void;
  private _restartSession = false;

  constructor(
    readonly conversationId: string,
    /** The ACP session id on the shared connection. */
    private _acpSessionId: string,
    config: RuntimeSessionConfig,
    private readonly _runtime: AcpRuntime,
    private _continuationContext?: NormalizedRuntimeContext,
    private readonly _quietStreamMs = ACP_QUIET_STREAM_MS,
    private readonly _turnCeilingMs = ACP_TURN_CEILING_MS,
  ) {
    this._config = config;
  }

  get config(): RuntimeSessionConfig { return this._config; }

  applyConfig(config: RuntimeSessionConfig): void {
    this._config = config;
    const continuation = resolveRuntimeContinuation(this.agentProfileId, config.continuation);
    this._continuationContext = continuation.kind === 'native'
      ? config.continuation?.nativeDelta
      : config.continuation?.fallbackContext;
  }

  get acpSessionId(): string { return this._acpSessionId; }

  async prompt(turn: RuntimeTurnConfig): Promise<void> {
    const manager = this._runtime.getManager();
    if (!manager) {
      throw new Error('AcpRuntime: createSession() must succeed before prompt()');
    }
    const config = this._config;
    this._dispatchAccepted = false;

    config.onProgress({ type: 'init', message: `Starting ${this.agentName}…`, timestamp: Date.now() });

    const ceilingMinutes = turn.timeoutMinutes ?? this._turnCeilingMs / 60_000;
    const ceilingMs = turn.timeoutMinutes === undefined ? this._turnCeilingMs : ceilingMinutes * 60_000;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let approvals = 0;
    let toolsRunning = false;
    let finished = false;
    const abort = new AbortController();
    let fail!: (error: Error) => void;
    const failed = new Promise<never>((_, reject) => { fail = reject; });
    const stop = (error: Error) => {
      if (finished || abort.signal.aborted) return;
      fail(error);
      abort.abort(error);
      clearTimeout(quietTimer);
      clearTimeout(ceilingTimer);
    };
    // OpenCode retries a provider's quota or rate limit in silence; when it logged one this turn, the turn ends
    // with the provider's own words (the usage-limit card), not "did not respond".
    const providerLimit = (): Error | undefined => {
      const said = manager.providerLimitError?.(this.acpSessionId);
      return said ? new Error(said) : undefined;
    };
    const onActivity = () => {
      clearTimeout(quietTimer);
      if (finished || abort.signal.aborted || approvals > 0 || toolsRunning) return;
      quietTimer = setTimeout(() => {
        stop(providerLimit() ?? Object.assign(new Error(`${this.agentName} did not respond`), { code: ACP_QUIET_STREAM_ERROR }));
      }, this._quietStreamMs);
    };

    const ceilingTimer = setTimeout(() => {
      stop(providerLimit() ?? new Error(`${this.agentName} did not respond within ${ceilingMinutes} minutes. The selected model or provider may be unavailable or rate-limited — try again, or pick a different model.`));
    }, ceilingMs);
    onActivity();
    let stoppedByUser = false;
    let browserTurn = false;
    let cancelWriteTimer: ReturnType<typeof setTimeout> | undefined;
    this._stopPreparation = () => {
      stoppedByUser = true;
      stop(new Error(`${this.agentName} preparation stopped`));
    };
    const prepare = async <T>(step: Promise<T>): Promise<T> => {
      const result = await Promise.race([step, failed]);
      abort.signal.throwIfAborted();
      return result;
    };

    try {
      const previousSessionId = this.acpSessionId;
      const readySessionId = await prepare(this._restartSession
        ? manager.start(abort.signal)
        : manager.preparePrompt(previousSessionId, abort.signal));
      this._restartSession = false;
      if (readySessionId !== previousSessionId) {
        this._runtime._replaceSessionId(this, previousSessionId, readySessionId, manager);
        this._acpSessionId = readySessionId;
        this._capabilityContextInjected = false;
        this._manualThinkingEffortApplied = false;
        this._continuationContext = config.continuation?.fallbackContext;
        const compatibility = config.continuation?.compatibility;
        if (compatibility) {
          config.onContinuationCheckpoint?.(continuationCheckpoint(
            readySessionId, compatibility, this._continuationContext?.coveredThroughEventId ?? null,
          ));
        }
      }

      // Inject the shared capability context once per session (ACP has no system
      // prompt). config.extraSystemPrompt is set by UnifiedViewProvider to the
      // ACP-flavoured render of src/ai/capabilityContext.ts.
      const capabilityContext = this._capabilityContextInjected ? undefined : config.extraSystemPrompt;
      const imageCapability = picturesAccepted(this._runtime.profile, manager.takesImages?.());
      const takesImages = imageCapability === true;
      const { text: rawPromptText, images, nameOnlyImageCount, nameOnlyPdfCount } = buildAcpPromptText(turn, { capabilityContext, takesImages });
      const continuationContext = this._continuationContext;
      this._continuationContext = undefined;
      const promptText = frameRuntimePrompt(rawPromptText, continuationContext);
      if (capabilityContext && capabilityContext.trim()) {
        this._capabilityContextInjected = true;
      }
      if (nameOnlyImageCount > 0) {
        const why = this._runtime.profile.sendsPictures === true ? 'model' : 'ritemark';
        config.onProgress({ type: 'text', message: nameOnlyImagesLine(this.agentName, nameOnlyImageCount, why), timestamp: Date.now() });
      }
      if (nameOnlyPdfCount > 0) {
        config.onProgress({ type: 'text', message: nameOnlyPdfsLine(this.agentName, nameOnlyPdfCount), timestamp: Date.now() });
      }

      // Apply model for this turn (strip 'opencode:' composite prefix if present).
      // Must be inside try/catch — setModel throws if the model ID is invalid.
      if (config.model) {
        const prefix = this._runtime.profile.modelPrefix;
        const providerModel = config.model.startsWith(prefix)
          ? config.model.slice(prefix.length)
          : config.model;
        const accepts = this._runtime.profile.acceptsModel;
        if (accepts && !accepts(providerModel)) {
          throw new Error(`${providerModel} isn’t a model Ritemark offers for ${this.agentName}. Pick one in the model selector below the message box.`);
        }
        await prepare(manager.setModel(this.acpSessionId, providerModel));
        config.onThinkingEffortCapability?.(manager.getThinkingEffortCapability(this.acpSessionId));
      }

      const requestedThinkingEffort = turn.thinkingEffort ?? 'auto';
      let appliedThinkingEffort: ExplicitThinkingEffort | undefined;
      let effortFallback = false;
      if (requestedThinkingEffort !== 'auto' || this._manualThinkingEffortApplied) {
        try {
          appliedThinkingEffort = await prepare(manager.setThinkingEffort(
            this.acpSessionId,
            requestedThinkingEffort,
          ));
        } catch (error) {
          if (abort.signal.aborted || requestedThinkingEffort === 'auto') throw error;
          effortFallback = true;
          appliedThinkingEffort = await prepare(manager.setThinkingEffort(this.acpSessionId, 'auto').catch(() => undefined));
          this._manualThinkingEffortApplied = false;
          config.onThinkingEffortApplied?.({
            requested: requestedThinkingEffort,
            ...(appliedThinkingEffort ? { applied: appliedThinkingEffort } : {}),
            adjusted: true,
          });
          config.onProgress({
            type: 'text',
            message: `${thinkingEffortLabel(requestedThinkingEffort)} isn’t available for this ${this.agentName} session. Using Auto.`,
            timestamp: Date.now(),
          });
        }
      }
      if (!effortFallback && (requestedThinkingEffort === 'auto' || appliedThinkingEffort)) {
        this._manualThinkingEffortApplied = requestedThinkingEffort !== 'auto';
        config.onThinkingEffortApplied?.({
          requested: requestedThinkingEffort,
          ...(appliedThinkingEffort ? { applied: appliedThinkingEffort } : {}),
          adjusted: false,
        });
      }

      abort.signal.throwIfAborted();
      this._stopPreparation = undefined;
      // #658: hold this conversation's browser page only while its prompt is active.
      this._runtime.beginBrowserTurn(this, config.browserPage);
      browserTurn = true;
      const prompted = manager.prompt(this.acpSessionId, promptText, {
        onActivity,
        onApproval: (waiting) => {
          approvals += waiting ? 1 : -1;
          onActivity();
        },
        onToolRunning: (running) => {
          toolsRunning = running;
          onActivity();
        },
      }, abort.signal, images);
      try {
        const result = await Promise.race([prompted, failed]);
        this.markDispatchAccepted();
        // ACP calls a successful terminal state `end_turn`, while the shared
        // Ritemark/Codex result contract calls it `completed`. Forwarding the
        // wire value made the webview show a red Failed marker after OpenCode
        // had already edited the document and streamed its final answer.
        const status = result?.stopReason === 'end_turn' || !result?.stopReason
          ? 'completed'
          : result.stopReason === 'cancelled'
            ? 'interrupted'
            : result.stopReason;
        const lastAgentMessage = manager.lastAgentMessage(this.acpSessionId);
        // Sprint 155: the files its completed edits changed, workspace files only.
        const filesModified = workspaceFilesOnly(manager.turnFilesModified?.(this.acpSessionId) ?? [], config.workspacePath);
        // Sprint 180 PR 5 (R7): a turn the agent ended as a refusal or with a failure text is a failure, with the
        // agent's own words as its error (the classifier gives the sentence; the words go to the turn's details)
        const failedWith = this._runtime.profile.failedTurn?.(result?.stopReason, lastAgentMessage);
        if (failedWith && status !== 'interrupted') {
          config.onCodexComplete?.({
            status: 'error', error: failedWith,
            ...(result?.stopReason === 'refusal' ? { errorCode: 'refusal' } : {}),
            ...(filesModified.length ? { filesModified } : {}),
          });
          return;
        }
        config.onCodexComplete?.({
          status,
          ...(lastAgentMessage ? { lastAgentMessage } : {}),
          ...(filesModified.length ? { filesModified } : {}),
        });
      } catch (err) {
        // The prompt may still be pending after a timeout.
        if (abort.signal.aborted) {
          // #658: its browser calls still in flight are refused until its prompt settles, not sent to another page.
          this._runtime.holdEndedBrowserTurn(this, prompted);
          this.rejectPendingApprovals();
          this.recentlyPermissionedWrites.clear();
          await Promise.race([
            manager.cancelTurn(this.acpSessionId).catch(() => { /* already failing */ }),
            new Promise<void>((resolve) => { cancelWriteTimer = setTimeout(resolve, ACP_CANCEL_WRITE_MS); }),
          ]);
        }
        throw err;
      }
    } catch (err) {
      if (stoppedByUser) {
        config.onCodexComplete?.({ status: 'interrupted' });
        return;
      }
      if (abort.signal.aborted && !browserTurn) {
        // A pending configuration reply or update belongs to the old session.
        manager.closeSession(this.acpSessionId);
        this._restartSession = true;
      }
      const raw = err instanceof Error ? err.message : String(err);
      const errorCode = acpTurnErrorCode(err);
      config.onCodexComplete?.({
        status: 'error', error: describeAcpTurnError(raw, this.agentName),
        ...(errorCode ? { errorCode } : {}),
      });
    } finally {
      finished = true;
      this._stopPreparation = undefined;
      clearTimeout(quietTimer);
      clearTimeout(cancelWriteTimer);
      clearTimeout(ceilingTimer);
      if (browserTurn) this._runtime.endBrowserTurn(this);
    }
  }

  async cancel(): Promise<void> {
    this._stopPreparation?.();
    this.rejectPendingApprovals();
    try {
      await this._runtime.getManager()?.cancel(this.acpSessionId);
    } catch {
      // Best-effort: the session may already have settled or the connection dropped.
    }
    this._runtime._forgetSession(this);
  }

  /** First provider-originated progress/tool/final signal for this turn. */
  markDispatchAccepted(): void {
    if (this._dispatchAccepted) return;
    this._dispatchAccepted = true;
    this._config.onDispatchAccepted?.();
  }

  respondToApproval(requestId: string, approved: boolean, alwaysAllow: boolean, _feedback?: string): void {
    const resolve = this.pendingApprovals.get(requestId);
    if (!resolve) return;
    this.pendingApprovals.delete(requestId);
    resolve({ approved, alwaysAllow });
  }

  dispose(): void {
    this._stopPreparation?.();
    this.rejectPendingApprovals();
    this.recentlyPermissionedWrites.clear();

    // Cancel BEFORE forgetting the session. closeSession() only drops local
    // state, so without this the upstream turn keeps running against a
    // conversation nobody is watching. The approval gate does hold — an
    // unroutable permission is cancelled and an unroutable write denied
    // (see _handlePermission / _handleWriteApproval) — but leaving a turn
    // executing after the user discarded its conversation is wrong on its own,
    // and burns tokens with no way to observe or stop it.
    const manager = this._runtime.getManager();
    void manager?.cancel(this.acpSessionId).catch(() => { /* disposing anyway */ });
    manager?.closeSession(this.acpSessionId);
    this._runtime._forgetSession(this);
  }

  /** @internal */
  rejectPendingApprovals(): void {
    for (const resolve of this.pendingApprovals.values()) {
      resolve(undefined);
    }
    this.pendingApprovals.clear();
  }
}

/**
 * Turn an ACP turn failure into something a user can act on.
 *
 * OpenCode 1.18.4 has no default model — `configOptions.model.current` is
 * undefined — so prompting before one is selected throws "No provider
 * available". Sprint 100 verified 1.15.13 had no default either, but it failed
 * differently: a silent `end_turn` with zero tokens, which Ritemark reported via
 * its empty-turn soft error. The bump turned a silent failure into a loud one,
 * which is an improvement — but the raw message says nothing about what to do.
 */
export function describeAcpTurnError(raw: string, agentName = 'OpenCode'): string {
  if (/no provider available/i.test(raw)) {
    return `No model is selected for ${agentName}. Pick one in the model selector below the message box, then try again.`;
  }
  return raw;
}

export class AcpRuntime implements AgentRuntime {
  readonly id: AgentId;

  /** Sprint 180: which ACP agent this runtime drives; OpenCode by default. */
  constructor(readonly profile: AcpAgentProfile = OPENCODE_PROFILE) {
    this.id = profile.id;
  }

  private get agentProfileId(): AgentId { return this.profile.id; }

  /** ONE manager / ONE OpenCode subprocess shared by every conversation (D1). */
  private _manager: AcpManager | null = null;
  private _approvalSeq = 0;
  private _ipcServer: RitemarkIpcServer | null = null;
  /** Goes up on each restartAgent, so work begun before it stops instead of using a manager that is gone. */
  private _agentGeneration = 0;

  private readonly _sessions = new Map<string, AcpSession>();
  /** Reverse index — ACP notifications and fs requests carry `sessionId`. */
  private readonly _sessionsByAcpId = new Map<string, AcpSession>();

  // Sprint 181: OpenCode's readiness answer, read again when a provider key or the model lists change.
  private readonly _readiness = new ReadinessTracker();
  private readonly _recheck = new ReadinessRecheck(this._readiness, () => this.readiness());
  private _unhookReadiness: (() => void) | null = null;
  private _readinessReads = 0;
  private _readinessNoted = 0;

  async createSession(conversationId: string, config: RuntimeSessionConfig): Promise<RuntimeSession> {
    const existing = this._sessions.get(conversationId);
    if (existing) {
      const continuation = resolveRuntimeContinuation(this.agentProfileId, config.continuation);
      if (continuation.kind === 'native' || !config.continuation?.fallbackContext) {
        existing.applyConfig(config);
        return existing;
      }
      this.disposeSession(conversationId);
    }

    await this._ensureManager(config);
    // Sprint 180 review: a restart (restartAgent) while this session is being made replaces the agent; the session
    // keeps to the manager it started on and stops, never touching a manager that is gone
    const generation = this._agentGeneration;
    const manager = this._manager;
    if (!manager) throw new Error(this.restartedError());
    const continuation = resolveRuntimeContinuation(this.agentProfileId, config.continuation);
    let acpSessionId: string | null = null;
    let useNativeContext = false;
    if (continuation.kind === 'native') {
      config.onContinuationState?.({ mode: 'pending' });
      try {
        await manager.resume(continuation.descriptor.nativeReference);
        acpSessionId = continuation.descriptor.nativeReference;
        useNativeContext = true;
        config.onContinuationState?.({ mode: 'native-restored' });
      } catch (error) {
        traceAcp('runtime', 'native session resume rejected; starting fresh', {
          conversationId,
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
    if (!acpSessionId) {
      if (continuation.kind === 'fresh' && config.continuation?.fallbackContext) {
        config.onContinuationState?.(transcriptRestoredState(config.continuation.fallbackContext));
      }
      if (generation !== this._agentGeneration) throw new Error(this.restartedError());
      acpSessionId = await manager.start();
    }
    if (generation !== this._agentGeneration) throw new Error(this.restartedError());
    const session = new AcpSession(
      conversationId,
      acpSessionId,
      config,
      this,
      useNativeContext ? config.continuation?.nativeDelta : config.continuation?.fallbackContext,
    );
    this._sessions.set(conversationId, session);
    this._sessionsByAcpId.set(acpSessionId, session);
    // Sprint 186 R9: a command list the session sent while it was being set up
    const early = manager.availableCommands?.(acpSessionId);
    if (early) config.onReach?.(acpReach(early, listProjectSkillNames(config.workspacePath, { allSkills: true })));
    config.onThinkingEffortCapability?.(manager.getThinkingEffortCapability(acpSessionId));
    const compatibility = config.continuation?.compatibility;
    if (compatibility) {
      config.onContinuationCheckpoint?.(continuationCheckpoint(
        acpSessionId,
        compatibility,
        continuation.kind === 'native'
          ? continuation.descriptor.coveredThroughEventId
          : config.continuation?.fallbackContext?.coveredThroughEventId ?? null,
      ));
    }
    traceAcp('runtime', 'session-created', { conversationId, liveSessions: this._sessions.size });
    return session;
  }

  getSession(conversationId: string): AcpSession | undefined {
    return this._sessions.get(conversationId);
  }

  disposeSession(conversationId: string): void {
    this._sessions.get(conversationId)?.dispose();
  }

  /**
   * Sprint 180 PR 4: stop the agent so the next turn starts it afresh, after a sign-in or sign-out changed what a
   * running agent knows. Each live conversation's session is closed (its turn cancelled, its approvals refused); the
   * sheet's next turn creates it again and resumes the agent's own session.
   */
  restartAgent(): void {
    this._agentGeneration++;
    for (const session of [...this._sessions.values()]) session.dispose();
    this._manager?.dispose();
    this._manager = null;
    // No session is left, so the tools' socket goes too; the next agent starts its own
    this._stopIpcServer();
  }

  /** A turn that started while the agent was being restarted (a sign-in change). */
  private restartedError(): string {
    return `${this.profile.name} restarted after a sign-in change. Send your message again.`;
  }

  /** @internal — the shared manager, or null before the first session. */
  getManager(): AcpManager | null { return this._manager; }

  async getStatus(): Promise<RuntimeStatus> {
    const runtime = findBundledAgentRuntime('opencode');
    if (!runtime) {
      return {
        ready: false,
        authState: 'not-installed',
        diagnostics: ['OpenCode runtime not found in Ritemark bundle.'],
      };
    }
    return {
      // BYOK: auth is via API keys, not a separate login step; the runtime is
      // considered ready when the binary is present.
      ready: true,
      authState: 'authenticated',
      version: readBundledRuntimeVersion(runtime.path) ?? undefined,
      diagnostics: [`OpenCode binary: ${runtime.path}`],
    };
  }

  /** Ready once the integration is on and a saved provider key gives at least one model (the BYOK rule, R3a). */
  async readiness(): Promise<Readiness> {
    // Numbered like ChatGPT's: an answer overtaken by a later read is returned but not noted (Sprint 181 review). A
    // read that fails is returned, never noted.
    const read = ++this._readinessReads;
    try {
      const enabled = isEnabled('opencode-integration');
      const answer = readinessOfOpenCode({
        enabled,
        providers: enabled ? await readByokFlags() : {},
        providerModels: enabled ? getByokProviderModels() : undefined,
      });
      if (read > this._readinessNoted) {
        this._readinessNoted = read;
        this._readiness.note(answer);
      }
      return answer;
    } catch (error) {
      return readinessOfFailedRead(error);
    }
  }

  lastReadiness(): Readiness | null {
    return this._readiness.last;
  }

  onDidChangeReadiness(listener: (answer: Readiness) => void): () => void {
    if (!this._unhookReadiness) {
      const offKeys = onByokKeysChanged(() => this._recheck.schedule());
      const offModels = onModelCatalogUpdate(() => this._recheck.schedule());
      this._unhookReadiness = () => { offKeys(); offModels?.dispose(); };
    }
    return this._readiness.onDidChange(listener);
  }

  dispose(): void {
    this._unhookReadiness?.();
    this._unhookReadiness = null;
    this._recheck.dispose();
    this._readiness.dispose();
    for (const session of [...this._sessions.values()]) {
      session.rejectPendingApprovals();
      session.recentlyPermissionedWrites.clear();
    }
    this._sessions.clear();
    this._sessionsByAcpId.clear();
    this._manager?.dispose();
    this._manager = null;
    this._stopIpcServer();
  }

  // ── Internals ────────────────────────────────────────────────────────────────

  /**
   * @internal Drop one session from the indexes. The shared subprocess and the
   * browser IPC server stay up while siblings still need them (C4); they are
   * torn down only when the last session goes.
   */
  _forgetSession(session: AcpSession): void {
    this._releaseEndedTurn(session);
    this._sessions.delete(session.conversationId);
    this._sessionsByAcpId.delete(session.acpSessionId);
    if (this._sessions.size === 0) {
      this._manager?.dispose();
      this._manager = null;
      this._stopIpcServer();
    }
  }

  /** @internal Route updates and approvals to the existing conversation after session replacement. */
  _replaceSessionId(session: AcpSession, previousId: string, nextId: string, manager: AcpManager): void {
    if (this._manager !== manager || this._sessions.get(session.conversationId) !== session) {
      manager.closeSession(nextId);
      throw new Error(`${this.profile.name} conversation was closed while restarting its session.`);
    }
    this._sessionsByAcpId.delete(previousId);
    this._sessionsByAcpId.set(nextId, session);
    // Sprint 186 R9: the new session's own command list, if it sent one while restarting
    const early = manager.availableCommands?.(nextId);
    if (early) session.config.onReach?.(acpReach(early, listProjectSkillNames(manager.workspaceRoot, { allSkills: true })));
  }

  /** Sprint 186 R9: an ACP session's commands go to the chat that session belongs to, and no other. */
  _routeAvailableCommands(
    commands: Array<{ name?: unknown; description?: unknown; input?: { hint?: unknown } | null }>,
    acpSessionId: string,
    workspacePath: string | undefined,
  ): void {
    this._sessionsByAcpId.get(acpSessionId)?.config.onReach?.(acpReach(commands, listProjectSkillNames(workspacePath, { allSkills: true })));
  }

  private _stopIpcServer(): void {
    this._ipcServer?.stop();
    this._ipcServer = null;
  }

  /**
   * #658: the browser page holder the browser tools act in: that of the session mid-turn (the one that began last,
   * when two are), or none when no session is mid-turn.
   */
  private _browserPage: BrowserTurnPage | undefined;

  /** #658: the sessions mid-turn, with the browser page holder of each one's conversation. */
  private readonly _turnPages = new Map<AcpSession, BrowserTurnPage | undefined>();

  /** #658: a session starts a turn; its conversation's browser page is the one OpenCode's browser tools act in. */
  beginBrowserTurn(session: AcpSession, page: BrowserTurnPage | undefined): void {
    this._turnPages.set(session, page);
    this._browserPage = page;
  }

  /**
   * #658: a session's turn ended. The browser tools now act in the page of a session still mid-turn (the one that
   * began last), or in none: never in the page of the turn that ended.
   */
  endBrowserTurn(session: AcpSession): void {
    this._turnPages.delete(session);
    const stillMidTurn = [...this._turnPages.values()];
    this._browserPage = stillMidTurn.length ? stillMidTurn[stillMidTurn.length - 1] : undefined;
  }

  /**
   * #658: OpenCode's browser requests name no conversation. While two sessions are mid-turn with different turn pages,
   * which one asked cannot be told, so a browser action would land in the wrong conversation's page: refuse it.
   */
  chatsContested(): boolean {
    return new Set(this._turnPages.values()).size > 1;
  }

  browserContested(): boolean {
    const pageIds = new Set([...this._turnPages.values()].map((page) => page?.pageId ?? ''));
    return this._turnPages.size > 1 && pageIds.size > 1;
  }

  /** #658: the sessions whose turn timed out and whose prompt has not settled yet; see `holdEndedBrowserTurn`. */
  private readonly _endedTurns = new Map<AcpSession, { timer?: ReturnType<typeof setTimeout> }>();

  /**
   * #658: a session's turn timed out. Sending cancel does not guarantee that its prompt has settled, and a browser
   * call already on its way from that turn names no conversation: it would go to another conversation's page.
   * So every browser call is refused until the timed-out prompt settles, the session is forgotten, or
   * `ENDED_OPENCODE_TURN_HOLD_MS` passes.
   */
  holdEndedBrowserTurn(session: AcpSession, prompted: Promise<unknown>): void {
    const hold: { timer?: ReturnType<typeof setTimeout> } = {};
    this._releaseEndedTurn(session);
    this._endedTurns.set(session, hold);
    const release = () => {
      if (this._endedTurns.get(session) === hold) this._releaseEndedTurn(session);
    };
    hold.timer = setTimeout(release, ENDED_OPENCODE_TURN_HOLD_MS);
    hold.timer.unref?.();
    prompted.then(release, release);
  }

  private _releaseEndedTurn(session: AcpSession): void {
    const hold = this._endedTurns.get(session);
    if (!hold) return;
    if (hold.timer) clearTimeout(hold.timer);
    this._endedTurns.delete(session);
  }

  /** #658: an adapter's request, the browser's refused while another conversation's turn holds a different page. */
  async handleToolRequest(req: RitemarkIpcRequest): Promise<RitemarkIpcResult> {
    if (req.op === 'call' && req.group === 'browser' && this._endedTurns.size) {
      return { text: endedTurnError(this.profile.name), isError: true };
    }
    if (req.op === 'call' && req.group === 'browser' && this.browserContested()) {
      return { text: anotherConversationError(this.profile.name), isError: true };
    }
    // Sprint 162 PR 5: a theme write is recorded under its chat and, in Ask mode, asks there first; with two OpenCode
    // chats mid-turn, which one asked can't be told, so the writing theme tools are refused as the browser's are
    if (req.op === 'call' && (this.chatsContested() || this._endedTurns.size > 0)
      && toolGroupById(req.group)?.tools.some(tool => tool.name === req.tool && tool.requiresConversation)) {
      return { text: `Another ${this.profile.name} conversation is working right now, so Ritemark cannot tell which chat this theme change belongs to. Nothing was written: try again when it has finished.`, isError: true };
    }
    return _toolsInjector.handleIpc(req, this.profile.id, this._browserPage);
  }

  /**
   * Spawn the subprocess + browser IPC server once, on the first conversation.
   * Subsequent conversations open another ACP session on the same connection.
   */
  private async _ensureManager(config: RuntimeSessionConfig): Promise<void> {
    if (this._manager) return;
    const generation = this._agentGeneration;

    const runtime = await this.profile.binary();
    if (!runtime.ok) throw new Error(runtime.message);
    if (generation !== this._agentGeneration) throw new Error(this.restartedError());

    // Ritemark's tools reach OpenCode through the stdio adapter, one adapter
    // process per group (the browser with its feature flag, the task board when
    // this window has one), all answered over one IPC socket. Under D1 all
    // sessions share one subprocess and therefore one socket — consistent with
    // decision D2 (one shared browser). Disposing a single conversation must
    // NOT stop it (C4). The groups are fixed for the process's life.
    let mcpServers: unknown[] = [];
    // Sprint 194 (D1): the process's groups are fixed, so it always has the roles tools; they refuse a chat with no role.
    const groups = toolGroupsFor({ browser: isEnabled('browser-agent-control'), role: true });
    if (groups.length) {
      const ipcSessionId = crypto.randomUUID();
      const ipcServer = new RitemarkIpcServer(ipcSessionId);
      // #658: the requests name no conversation; the page is the last-prompted conversation's (one shared browser, D2).
      await ipcServer.start((req) => this.handleToolRequest(req));
      if (generation !== this._agentGeneration) {
        ipcServer.stop();
        throw new Error(this.restartedError());
      }
      this._ipcServer = ipcServer;
      mcpServers = _toolsInjector.acpMcpServers(groups, ipcServer.socketPath);
      traceAcp('runtime', 'ipc-started', { socketPath: ipcServer.socketPath, groups: groups.map((group) => group.id) });
    }

    this._manager = new AcpManager({
      binaryPath: runtime.path,
      ...(runtime.args ? { args: runtime.args } : {}),
      pathEntries: runtime.pathEntries ?? [],
      workspaceRoot: config.workspacePath,
      // OpenCode runs on the person's provider keys; Google's agent signs in itself and gets none (Sprint 180)
      byokEnv: this.profile.passesKeys ? config.byokEnv ?? {} : runtime.env ?? {},
      agentName: this.profile.name,
      openCodePermission: this.profile.openCodePermission,
      ...(this.profile.preferredThoughtLevel ? { preferredThoughtLevel: this.profile.preferredThoughtLevel } : {}),
      ...(this.profile.requiredMode ? { requiredMode: this.profile.requiredMode } : {}),
      ...(this.profile.clientInfo ? { clientInfo: this.profile.clientInfo } : {}),
      ...(this.profile.advertiseFs ? { advertiseFs: this.profile.advertiseFs } : {}),
      mcpServers,
      requestPermission: (params) => this._handlePermission(params),
      approveWrite: (request) => this._handleWriteApproval(request),
      // Sprint 141 R10: the agent's own model list feeds the model menu (OpenCode's catalog rows; Gemini's live list)
      ...(this.profile.onModelOptions ? { onModelOptions: (options: Array<{ value: string; name?: string }>) => this.profile.onModelOptions!(options) } : {}),
      onProgress: (progress, sessionId) => {
        const session = this._sessionsByAcpId.get(sessionId);
        session?.markDispatchAccepted();
        session?.config.onProgress(progress);
      },
      onFileWritten: (file, sessionId) => this._sessionsByAcpId.get(sessionId)?.config.onFileWritten?.(file),
      onThinkingEffortCapability: (capability, sessionId) => {
        this._sessionsByAcpId.get(sessionId)?.config.onThinkingEffortCapability?.(capability);
      },
      // Sprint 186 R9: the commands go to the chat whose ACP session sent them, never another.
      onAvailableCommands: (commands, sessionId) => this._routeAvailableCommands(commands, sessionId, config.workspacePath),
    });
  }

  private async _handlePermission(
    params: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    const session = this._sessionsByAcpId.get(params.sessionId as string);
    // An unroutable permission request is CANCELLED, never approved.
    if (!session) {
      traceAcp('approval', 'permission for unknown session — cancelled', { sessionId: params.sessionId });
      return { outcome: { outcome: 'cancelled' } };
    }
    session.markDispatchAccepted();
    const config = session.config;

    // Sprint 180 PR 3: the agent's own rule comes first. Google's agent: a path outside the project is refused (E3) in
    // every mode; in Asks first and Plans first a command gets the card; in Auto nothing asks (#1225).
    const rule = this.profile.permissionRule?.(params, config.workspacePath, config.approvalMode) ?? null;
    if (rule?.action === 'refuse') {
      traceAcp('approval', 'refused by the agent rule', { conversationId: session.conversationId, reason: rule.reason });
      return this._selectOutcome(params, false);
    }
    const mustAsk = rule?.action === 'ask';

    // Board tools change only the board, in every mode (Phase 0, P3); the agent's `ask` wins over this fast allow
    // (Sprint 180 review round 1: a command titled like a board tool still gets the card).
    const isBoardTool = this.profile.isBoardTool ? this.profile.isBoardTool(params) : isBoardToolPermission(params);
    if (!mustAsk && isBoardTool) {
      traceAcp('approval', 'board tool allowed', { conversationId: session.conversationId, tool: params.toolCall?.title });
      return this._selectOutcome(params, true);
    }

    // Unified 'auto' approval mode — allow without prompting the user, unless the agent's rule asks for the card.
    if (config.approvalMode === 'auto' && !mustAsk) {
      return this._selectOutcome(params, true);
    }

    const tool = (rule?.action === 'ask' && rule.command) || params.toolCall?.title || 'tool call';
    const file = params.toolCall?.locations?.[0]?.path;
    const isFileEdit = params.toolCall?.kind === 'edit' && !!file;
    const requestId = `acp-${++this._approvalSeq}`;
    traceAcp('approval', 'permission-requested', {
      conversationId: session.conversationId, tool, file, kind: params.toolCall?.kind,
    });

    const req: UnifiedApprovalRequest = isFileEdit && file
      ? { requestId, agentId: this.profile.id, kind: 'file-write', filePath: file, filePaths: (params.toolCall?.locations ?? []).map((l) => l.path).filter((p): p is string => typeof p === 'string' && !!p) }
      : { requestId, agentId: this.profile.id, kind: 'shell-command', command: tool, workingDir: (rule?.action === 'ask' && rule.cwd) || file || '' };

    const decision = await new Promise<ApprovalDecision | undefined>(
      (resolve) => {
        session.pendingApprovals.set(requestId, resolve);
        config.onApprovalRequest(req);
      },
    );

    if (!decision) return { outcome: { outcome: 'cancelled' } };
    const { approved } = decision;

    // C1: recorded on THIS session only. Another chat writing the same path
    // still has to ask.
    if (approved && isFileEdit && file) {
      session.recentlyPermissionedWrites.add(file);
    }
    // #1230: the person said no, so the step reads as declined, not as a missing folder or file.
    if (!approved) this.getManager()?.markDeclined(params.sessionId as string, params.toolCall?.toolCallId);

    return this._selectOutcome(params, approved);
  }

  private async _handleWriteApproval(request: WriteTextFileRequest): Promise<boolean> {
    const session = this._sessionsByAcpId.get(request.sessionId as string);
    // An unroutable write is DENIED, never silently allowed (R4).
    if (!session) {
      traceAcp('approval', 'write for unknown session — denied', { sessionId: request.sessionId, path: request.path });
      return false;
    }
    session.markDispatchAccepted();

    // Auto-allow the write when THIS session already approved the file via
    // request_permission (C1 — never another session's approval).
    if (session.recentlyPermissionedWrites.has(request.path)) {
      session.recentlyPermissionedWrites.delete(request.path);
      return true;
    }

    const config = session.config;

    // Unified 'auto' approval mode — allow writes without prompting.
    if (config.approvalMode === 'auto') return true;

    const requestId = `acp-write-${++this._approvalSeq}`;
    traceAcp('approval', 'write-requested', { conversationId: session.conversationId, path: request.path });

    const req: UnifiedApprovalRequest = {
      requestId,
      agentId: this.profile.id,
      kind: 'file-write',
      filePath: request.path,
    };

    const decision = await new Promise<ApprovalDecision | undefined>(
      (resolve) => {
        session.pendingApprovals.set(requestId, resolve);
        config.onApprovalRequest(req);
      },
    );

    return decision?.approved ?? false;
  }

  /**
   * Map an approval decision to the ACP RequestPermissionResponse by matching
   * the appropriate option kind from the agent's offered options.
   */
  private _selectOutcome(
    params: RequestPermissionRequest,
    approved: boolean,
  ): RequestPermissionResponse {
    const wantKinds = approved
      ? ['allow_once', 'allow_always']
      : ['reject_once', 'reject_always'];
    const option = params.options.find((o) => wantKinds.includes(o.kind));
    if (option) {
      return { outcome: { outcome: 'selected', optionId: option.optionId } };
    }
    return { outcome: { outcome: 'cancelled' } };
  }
}
