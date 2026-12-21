/**
 * AgentRunner - Reusable Claude Agent SDK executor
 *
 * Provides two modes:
 * - `runAgent()` — Stateless one-shot execution (used by Flows)
 * - `AgentSession` — Persistent multi-turn session (used by AI sidebar)
 *
 * AgentSession uses the SDK's streaming input pattern: a single long-lived
 * AsyncGenerator feeds messages to the Claude Code process. The process
 * stays warm between turns, so follow-up messages start in ~2-3s instead
 * of ~8-12s (no process re-spawn).
 */

import { claudeReach, type ClaudeCommandLike, type ClaudeInitLike, type ReachItem } from '../runtime/reach';
import { listProjectClaudeNames } from './discovery';
import { projectSkillsPlugins, type ProjectSkillsPlugin } from './projectSkills';
import { declinedStep, documentReadReasonOf, isDocumentReadTool, toolStepResult, type ToolStep } from '../runtime/toolStep';
import type {
  AgentExecutionOptions,
  AgentPlanApprovalRequest,
  AgentToolApprovalRequest,
  AgentQuestion,
  AgentSettingSource,
  AgentSessionConfig,
  AgentTurnOptions,
  AgentProgress,
  AgentResult,
  AgentMetrics,
  AgentLiveHooks,
  BackgroundTaskSummary,
  ClaudeModelDeclaration,
  FileAttachment,
  ModelOption,
  QueryHandle,
  SDKMessage,
  SubagentProgress,
} from './types';
import type { ExplicitThinkingEffort } from '../runtime/thinkingEffort';
import { standaloneClaudeAuthenticationError } from '../runtime/runtimeErrorPresentation';
import * as path from 'path';
import { existsSync } from 'fs';
import { traceClaude } from './agentTrace';
import { claudeChangedFile, workspaceFilesOnly } from '../runtime/turnFiles';
import { activeFileLines } from '../decks/currentSlide';
import {
  createBackgroundTaskState,
  isBackgroundedCard,
  isTaskMessage,
  reduceTaskMessage,
  type BackgroundTaskState,
} from './backgroundTasks';

/** Sprint 128: a turn Claude opened itself after background work finished. */
interface RuntimeTurnState {
  filesModified: string[];
  structuredAssistantError: string | undefined;
  /** Sprint 139 (E1): the SDK's error category, for the classifier. */
  structuredAssistantErrorCode: string | undefined;
  sawRegularAssistant: boolean;
  planModeActive: boolean;
}

// Dynamic import for ES Module SDK (VS Code extensions use CommonJS)
// Using Function constructor to bypass TypeScript's import() → require() transformation
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let queryFn: ((options: { prompt: any; options: Record<string, unknown> }) => any) | null = null;

async function getQuery() {
  if (!queryFn) {
    const dynamicImport = new Function('specifier', 'return import(specifier)') as (
      specifier: string
    ) => Promise<typeof import('@anthropic-ai/claude-agent-sdk')>;
    const sdk = await dynamicImport('@anthropic-ai/claude-agent-sdk');
    queryFn = sdk.query as unknown as typeof queryFn;
  }
  return queryFn!;
}

// ── Message building ─────────────────────────────────────────────────

/**
 * Build an SDKUserMessage object with optional file attachments.
 *
 * - Images → `image` content block (base64)
 * - PDFs   → `document` content block (base64)
 * - Text   → prepended to prompt as fenced code block
 */
function buildUserMessage(text: string, attachments?: FileAttachment[]): Record<string, unknown> {
  if (attachments && attachments.length > 0) {
    const content: Array<Record<string, unknown>> = [];
    let textPrefix = '';

    for (const att of attachments) {
      if (att.kind === 'image') {
        content.push({
          type: 'image',
          source: { type: 'base64', media_type: att.mediaType, data: att.data },
        });
      } else if (att.kind === 'pdf') {
        content.push({
          type: 'document',
          source: { type: 'base64', media_type: 'application/pdf', data: att.data },
        });
      } else if (att.kind === 'text') {
        // Text files are included inline in the prompt
        textPrefix += `[File: ${att.name}]\n\`\`\`\n${att.data}\n\`\`\`\n\n`;
      }
    }

    const fullText = textPrefix ? textPrefix + text : text;
    content.push({ type: 'text', text: fullText });

    return {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      session_id: '',
      // Sprint 128: results are matched to turns by origin; a follow-up turn
      // Claude opens itself after background work closes with another origin.
      origin: { kind: 'human' },
    };
  }
  return {
    type: 'user',
    message: { role: 'user', content: text },
    parent_tool_use_id: null,
    session_id: '',
    origin: { kind: 'human' },
  };
}

/**
 * Wrap a single message as an AsyncIterable (for one-shot query with images).
 */
async function* asSingleMessage(msg: Record<string, unknown>) {
  yield msg;
}

// ── Context overflow detection ────────────────────────────────────────

const CONTEXT_OVERFLOW_PATTERNS = [
  'prompt is too long',
  'prompt too long',
  'context window',
  'context_length_exceeded',
  'too many tokens',
  'maximum context length',
  'exceeds the model',
  'token limit',
];

function isContextOverflowError(str: string): boolean {
  const lower = str.toLowerCase();
  return CONTEXT_OVERFLOW_PATTERNS.some(p => lower.includes(p));
}

/**
 * Claude CLI can emit an API failure as an assistant message and then close
 * the turn with result.subtype="success". Capture the SDK's structured error
 * marker before the generic assistant renderer can mistake its text for model
 * output. This covers every structured API error, not only authentication.
 */
export function claudeSdkAssistantError(message: SDKMessage): string | undefined {
  if (message.type !== 'assistant') return undefined;
  const errorCode = typeof message.error === 'string' ? message.error.trim() : '';
  if (message.isApiErrorMessage !== true && !errorCode) return undefined;
  const text = message.message?.content
    ?.filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text!.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
  return text || errorCode || 'Claude could not complete the request.';
}

/** Sprint 139 (E1): the SDK's structured error category (`rate_limit`, `billing_error`, …), if any. */
export function claudeSdkAssistantErrorCode(message: SDKMessage): string | undefined {
  if (message.type !== 'assistant') return undefined;
  const errorCode = typeof message.error === 'string' ? message.error.trim() : '';
  return errorCode || undefined;
}

export function normalizeClaudeSdkSuccessResult(input: {
  result?: string;
  resultIsError?: boolean;
  structuredAssistantError?: string;
  sawRegularAssistant: boolean;
}): { text: string; error?: string } {
  const structuredError = input.structuredAssistantError?.trim();
  if (input.resultIsError === true) {
    return {
      text: '',
      error: input.result?.trim() || structuredError || 'Claude could not complete the request.',
    };
  }
  // The terminal bit is authoritative when the SDK provides it. A structured
  // API-error assistant frame may describe a transient retry that was followed
  // by a successful final answer.
  if (input.resultIsError === false) return { text: input.result || '' };
  if (structuredError) return { text: '', error: structuredError };

  // Defensive compatibility for SDK versions that drop the assistant event's
  // structured flags. A normal assistant event suppresses this fallback, and
  // the diagnostic matcher only accepts a short, standalone provider message.
  const authError = input.sawRegularAssistant
    ? undefined
    : standaloneClaudeAuthenticationError(input.result);
  return authError
    ? { text: '', error: authError }
    : { text: input.result || '' };
}

// ── Constants ────────────────────────────────────────────────────────

/**
 * Sprint 194 (review of #1340): whether an `mcp__<server>__<tool>` may run when only `servers` are allowed.
 * Non-MCP tools, and every tool when there is no limit, are allowed here (the other gates still apply).
 */
export function mcpToolAllowed(toolName: string, servers: readonly string[] | undefined): boolean {
  if (!servers || !toolName.startsWith('mcp__')) return true;
  return servers.some((server) => toolName.startsWith(`mcp__${server}__`));
}

export const DEFAULT_TOOLS = ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'AskUserQuestion', 'ExitPlanMode'];
export const DEFAULT_SETTING_SOURCES: AgentSettingSource[] = ['user', 'project', 'local'];

/** Tools that mutate the workspace — gated behind approval in 'ask' mode. */
const MUTATING_TOOLS = new Set(['Bash', 'Write', 'Edit', 'NotebookEdit']);
/**
 * Sprint 103 R2 (audit F7): tools that must NEVER be passed to the SDK as bare
 * `allowedTools` names — a bare allow entry auto-approves the tool and the SDK
 * then skips `canUseTool` entirely. Mutating tools must reach the Ask gate;
 * ExitPlanMode must reach the plan-approval card.
 */
const NEVER_AUTO_ALLOWED = new Set([...MUTATING_TOOLS, 'ExitPlanMode']);
const DEFAULT_TIMEOUT_MINUTES = 15;

/**
 * Compare values from the same identity layer. Claude request aliases such as
 * `default` are not expected to equal the canonical model reported at init.
 */
/**
 * Sprint 127 R1: SDK options that let the CLI run a model it may not know —
 * the model's `settings.modelPicker` row and its environment — merged with the
 * Ritemark API key when Claude runs in API-key mode.
 */
export function claudeRuntimeOptions(
  anthropicApiKey: string | undefined,
  declaration: ClaudeModelDeclaration | undefined,
): { settings?: ClaudeModelDeclaration['settings']; env?: Record<string, string | undefined> } {
  const options: { settings?: ClaudeModelDeclaration['settings']; env?: Record<string, string | undefined> } = {};
  if (declaration?.settings) options.settings = declaration.settings;
  if (anthropicApiKey || declaration?.env) {
    options.env = {
      ...process.env,
      ...(declaration?.env ?? {}),
      ...(anthropicApiKey ? { ANTHROPIC_API_KEY: anthropicApiKey } : {}),
    };
  }
  return options;
}

export function modelMatchesExpectedIdentity(
  requestedModel: string | undefined,
  expectedResolvedModel: string | undefined,
  actualModel: string,
): boolean {
  if (!requestedModel || !actualModel) return true;
  if (expectedResolvedModel) return actualModel === expectedResolvedModel;
  return actualModel === requestedModel || actualModel.replace(/\[1m\]$/, '') === requestedModel;
}

// Sprint 103 R2/R4 (audit F4): no ExitPlanMode/plan-mode nudges outside plan
// mode — the always-on reminder made Claude plan autonomously in Auto mode.
// Plan-mode behavior now comes from the SDK's native plan mode +
// PLAN_MODE_INSTRUCTIONS below.
const CLAUDE_LIFECYCLE_APPEND = [
  'LIFECYCLE RULES:',
  '- If you need clarification from the user and AskUserQuestion can represent it, use AskUserQuestion instead of asking in normal assistant text.',
  '- If the user explicitly asked for multiple-choice questions, use AskUserQuestion for them.',
  '- After AskUserQuestion, wait for the user response instead of continuing as if the tool had not paused execution.',
].join('\n');
const CLAUDE_TURN_REMINDER = [
  'Follow the Ritemark lifecycle contract for this turn.',
  'Use AskUserQuestion for multiple-choice clarification when needed.',
].join(' ');
/**
 * Sprint 103 R2: Ritemark's plan-mode voice, delivered via the SDK's
 * `planModeInstructions`. The CLI wraps this with its own read-only
 * enforcement preamble and the ExitPlanMode protocol footer, so this text only
 * carries the Ritemark-specific workflow flavor.
 */
const PLAN_MODE_INSTRUCTIONS = [
  'You are planning a change in a Ritemark markdown workspace (a visual markdown editor, not a code IDE).',
  'Read what you need, then produce a short, reviewable plan of the document changes.',
  'Keep the plan concrete: which files, which sections, what new or changed content.',
].join('\n');

const DEFAULT_EXCLUDED_FOLDERS = [
  '.git',
  'node_modules',
  '.env',
  '.env.*',
  '.vscode',
  '.DS_Store',
  '*.pem',
  '*.key',
  'credentials*',
  'secrets*',
];

/**
 * Build a system prompt suffix for workspace safety boundaries.
 */
function buildSafetyPrefix(workspacePath: string, excludedFolders: string[]): string {
  if (excludedFolders.length === 0) return '';
  const exclusions = excludedFolders.map(f => `  - ${f}`).join('\n');
  return `IMPORTANT: You are working inside this workspace: ${workspacePath}
Do NOT read, write, edit, or delete files matching these patterns:
${exclusions}
If a user asks you to operate on these paths, explain that they are excluded for safety.\n\n`;
}

export function buildClaudeSystemAppend(workspacePath: string, excludedFolders: string[]): string {
  return buildSafetyPrefix(workspacePath, excludedFolders) + CLAUDE_LIFECYCLE_APPEND;
}

export function buildClaudeTurnPrompt(prompt: string): string {
  return `${CLAUDE_TURN_REMINDER}\n\n${prompt}`;
}

function normalizeAgentQuestion(input: Record<string, unknown>, toolUseId: string): AgentQuestion | null {
  const rawQuestions = input.questions;
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return null;
  }

  const questions = rawQuestions.flatMap((rawQuestion) => {
    if (!rawQuestion || typeof rawQuestion !== 'object') {
      return [];
    }

    const question = typeof rawQuestion.question === 'string' ? rawQuestion.question.trim() : '';
    const header = typeof rawQuestion.header === 'string' ? rawQuestion.header.trim() : '';
    const rawOptions = Array.isArray(rawQuestion.options) ? rawQuestion.options : [];
    const options = rawOptions.flatMap((rawOption: unknown) => {
      if (!rawOption || typeof rawOption !== 'object') {
        return [];
      }
      const option = rawOption as { label?: unknown; description?: unknown };
      const label = typeof option.label === 'string' ? option.label.trim() : '';
      if (!label) {
        return [];
      }
      return [{
        label,
        description: typeof option.description === 'string' ? option.description.trim() : '',
      }];
    });

    if (!question || !header || options.length < 2) {
      return [];
    }

    return [{
      header,
      question,
      options,
      multiSelect: rawQuestion.multiSelect === true,
    }];
  });

  if (questions.length === 0) {
    return null;
  }

  return { toolUseId, questions };
}

/** Sprint 186 R5: `.agents/skills` as a local plugin, only when present. */
function withProjectSkills(
  workspacePath: string | undefined,
  settingSources: readonly AgentSettingSource[],
): { plugins?: ProjectSkillsPlugin[] } {
  const plugins = projectSkillsPlugins(workspacePath, settingSources);
  return plugins.length > 0 ? { plugins } : {};
}

function resolveSettingSources(settingSources?: AgentSettingSource[]): AgentSettingSource[] {
  return settingSources ?? DEFAULT_SETTING_SOURCES;
}

// ── One-shot execution (for Flows) ──────────────────────────────────

/**
 * Execute an agent task as a one-shot operation.
 * For multi-turn conversations, use AgentSession instead.
 */
export async function runAgent(options: AgentExecutionOptions): Promise<AgentResult> {
  const {
    prompt,
    workspacePath,
    model,
    attachments,
    allowedTools = DEFAULT_TOOLS,
    settingSources,
    excludedFolders = DEFAULT_EXCLUDED_FOLDERS,
    timeoutMinutes = DEFAULT_TIMEOUT_MINUTES,
    abortSignal,
    onProgress,
    pathToClaudeCodeExecutable,
    modelDeclaration,
    anthropicApiKey,
  } = options;

  const emitProgress: ExtendedProgressEmitter = (
    type,
    message,
    tool?,
    file?,
    subagentInfo?,
    step?
  ) => {
    onProgress?.({
      type,
      message,
      tool,
      file,
      timestamp: Date.now(),
      subagentId: subagentInfo?.subagentId,
      subagentTask: subagentInfo?.subagentTask,
      parentToolUseId: subagentInfo?.parentToolUseId,
      ...(step ? { step } : {}),
    });
  };

  if (!prompt || prompt.trim() === '') {
    throw new Error('Agent prompt is empty');
  }

  const fullPrompt = buildClaudeTurnPrompt(buildSafetyPrefix(workspacePath, excludedFolders) + prompt);

  const abortController = new AbortController();
  const timeoutMs = timeoutMinutes * 60 * 1000;

  // Inactivity timeout — resets on each agent activity
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const resetTimeout = () => {
    if (timeoutId) clearTimeout(timeoutId);
    timeoutId = setTimeout(() => abortController.abort(), timeoutMs);
  };
  resetTimeout();

  if (abortSignal) {
    if (abortSignal.aborted) {
      if (timeoutId) clearTimeout(timeoutId);
      return {
        text: '',
        filesModified: [],
        metrics: { durationMs: 0, costUsd: null, model: null },
        error: 'Execution cancelled',
      };
    }
    abortSignal.addEventListener('abort', () => abortController.abort(), { once: true });
  }

  const metrics: AgentMetrics = { durationMs: 0, costUsd: null, model: null };
  const filesModified: string[] = [];

  try {
    const query = await getQuery();
    const promptPayload = attachments && attachments.length > 0
      ? asSingleMessage(buildUserMessage(fullPrompt, attachments))
      : fullPrompt;
    const stream = query({
      prompt: promptPayload,
      options: {
        cwd: workspacePath,
        ...(pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable } : {}),
        // Model drift fix (Codex review, PR #183): one-shot sessions (flows,
        // daemon) never run modeless — otherwise the CLI resolves the model
        // from the user's personal config. Lazy require: modelCatalog pulls in
        // vscode, which the tsx unit tests cannot load at module scope.
        model: model ?? (require('../ai/modelCatalog') as typeof import('../ai/modelCatalog')).getDefault('anthropic', 'claude-code'),
        ...claudeRuntimeOptions(anthropicApiKey, modelDeclaration),
        settingSources: resolveSettingSources(settingSources),
        ...withProjectSkills(workspacePath, resolveSettingSources(settingSources)),
        // Sprint 103 R2: headless flow runs auto-approve via canUseTool below —
        // same behavior as the old bypassPermissions without the dangerous flag.
        permissionMode: 'acceptEdits',
        allowedTools,
        canUseTool: async (toolName: string) => {
          if (toolName === 'AskUserQuestion') {
            return {
              behavior: 'deny',
              message: 'AskUserQuestion is not available during flow execution.',
            };
          }
          return { behavior: 'allow' };
        },
        abortController,
      },
    });

    let resultText = '';
    let structuredAssistantError: string | undefined;
    let structuredAssistantErrorCode: string | undefined;
    let sawRegularAssistant = false;

    for await (const rawMessage of stream) {
      const message = rawMessage as SDKMessage;

      if (abortController.signal.aborted) {
        if (timeoutId) clearTimeout(timeoutId);
        return { text: '', filesModified: [], metrics, error: 'Execution cancelled' };
      }

      // Reset inactivity timeout on any activity
      if (message.type !== 'result') {
        resetTimeout();
      }

      if (message.type === 'system' && message.subtype === 'init') {
        metrics.model = message.model || null;
        emitProgress('init', `Starting Claude (${message.model || 'claude'})`);
      } else if (message.type === 'system' && message.subtype === 'status' && (message as any).status === 'compacting') {
        emitProgress('compacting', 'Vestlus on pikaks läinud — teen varasemast kokkuvõtte...');
      } else if (message.type === 'system' && message.subtype === 'compact_boundary') {
        emitProgress('compacted', 'Varasem vestlus on kokku võetud. Kui midagi olulist puudu, maini seda uuesti.');
      } else if (message.type === 'assistant') {
        const sdkError = claudeSdkAssistantError(message);
        if (sdkError) {
          structuredAssistantError = sdkError;
          structuredAssistantErrorCode = claudeSdkAssistantErrorCode(message);
        } else {
          sawRegularAssistant = true;
          processAssistantMessage(message, filesModified, emitProgress, message.parent_tool_use_id);
        }
      } else if (message.type === 'user') {
        processToolResultMessage(message, filesModified, emitProgress);
      } else if (message.type === 'tool_progress' || (message.type === 'system' && message.subtype === 'task_notification')) {
        processSystemMessage(message, emitProgress);
      } else if (message.type === 'result') {
        metrics.durationMs = message.duration_ms || 0;
        metrics.costUsd = message.total_cost_usd ?? null;

        if (message.subtype === 'success') {
          const normalized = normalizeClaudeSdkSuccessResult({
            result: message.result,
            resultIsError: message.is_error,
            structuredAssistantError,
            sawRegularAssistant,
          });
          if (normalized.error) {
            emitProgress('error', normalized.error);
            if (timeoutId) clearTimeout(timeoutId);
            return {
              text: '',
              filesModified: [],
              metrics,
              error: normalized.error,
              ...(structuredAssistantError && structuredAssistantErrorCode ? { errorCode: structuredAssistantErrorCode } : {}),
            };
          }
          resultText = normalized.text;
          const durationStr = (metrics.durationMs / 1000).toFixed(1);
          emitProgress('done', `Completed in ${durationStr}s`);
        } else {
          const errors = message.errors || [];
          const errorStr = errors.join('; ') || 'Execution failed';
          const progressType = isContextOverflowError(errorStr) ? 'context_overflow' : 'error';
          emitProgress(progressType as AgentProgress['type'], errorStr);
          if (timeoutId) clearTimeout(timeoutId);
          return { text: '', filesModified: [], metrics, error: errorStr };
        }
      }
    }

    if (timeoutId) clearTimeout(timeoutId);
    return {
      text: resultText,
      filesModified: Array.from(new Set(filesModified)),
      metrics,
    };
  } catch (error) {
    if (timeoutId) clearTimeout(timeoutId);
    const errorMessage = error instanceof Error ? error.message : String(error);

    if (abortController.signal.aborted) {
      return { text: '', filesModified: [], metrics, error: 'Execution cancelled or timed out' };
    }

    const progressType = isContextOverflowError(errorMessage) ? 'context_overflow' : 'error';
    emitProgress(progressType as AgentProgress['type'], errorMessage);
    return { text: '', filesModified: [], metrics, error: errorMessage };
  }
}

// ── Persistent multi-turn session (for AI sidebar) ──────────────────

/**
 * Persistent agent session using the SDK's streaming input pattern.
 *
 * A single AsyncGenerator feeds user messages to the Claude Code process.
 * The process stays warm between turns — follow-up messages start in ~2-3s
 * instead of ~8-12s (no process re-spawn per turn).
 *
 * Architecture:
 * - `_createMessageStream()`: long-lived generator that yields messages on demand
 * - `_consumeLoop()`: background loop reading SDK output for the session lifetime
 * - `sendMessage()`: pushes a message into the generator, waits for the result
 * - Turn tracking via `_turnId` / `_consumerTurnId` prevents stale results
 *   from resolving the wrong turn after interrupt+resend.
 */
export class AgentSession {
  // Query stream and session state
  private _queryStream: QueryHandle | null = null;
  private _closed = false;
  private _model: string | null = null;

  // Input channel: unbounded queue connecting sendMessage → generator
  private _inputQueue: Array<Record<string, unknown>> = [];
  private _inputWaiter: ((msg: Record<string, unknown>) => void) | null = null;

  // Turn tracking
  private _turnId = 0;           // Incremented by sendMessage
  private _consumerTurnId = 0;   // Set by generator when it yields to SDK
  private _turnResolve: ((result: AgentResult) => void) | null = null;
  private _turnFilesModified: string[] = [];
  private _turnStructuredAssistantError: string | undefined;
  private _turnStructuredAssistantErrorCode: string | undefined;
  private _turnSawRegularAssistant = false;
  private _emitProgress: ExtendedProgressEmitter | null = null;
  private _emitQuestion: ((question: AgentQuestion) => void) | null = null;
  private _emitPlanApproval: ((request: AgentPlanApprovalRequest) => void) | null = null;
  private _emitToolApproval: ((request: AgentToolApprovalRequest) => void) | null = null;
  private _onFileWritten: AgentTurnOptions['onFileWritten'];
  private _emitDispatchAccepted: (() => void) | null = null;
  private _turnTimeout: ReturnType<typeof setTimeout> | null = null;
  private _turnTimeoutMs = 0;  // Stored so we can reset on activity
  // Sprint 128: background work and the turns Claude opens itself.
  private _live: AgentLiveHooks | null = null;
  private _tasks: BackgroundTaskState = createBackgroundTaskState();
  /** Agent/Task tool_use ids of this session's subagent cards. */
  private _agentToolUses = new Set<string>();
  /** Results seen; a turn Claude opens itself can only follow one. */
  private _resultsSeen = 0;
  /** The follow-up turn Claude opened after background work, while it runs. */
  private _runtimeTurn: RuntimeTurnState | null = null;
  /** Human prompts held until that turn's result (Phase 0 D3, Jarmo's default). */
  private _runtimeTurnWaiters: Array<() => void> = [];
  /**
   * A human prompt was sent and its result has not arrived yet. Stays set when
   * the turn is resolved early (Stop, timeout): the interrupted turn's last
   * messages must never be mistaken for a turn Claude opened itself.
   */
  private _humanResultPending = false;
  private _planModeActive = false;
  // Pending user decisions, keyed by toolUseId.
  //
  // These MUST be maps, not single slots. The SDK calls canUseTool once per
  // tool_use block, and the model can emit several in one assistant message
  // (e.g. two Writes in Ask mode). With a single slot the second request
  // overwrote the first, whose promise then had no resolver left — that tool
  // call hung until the inactivity timeout fired.
  //
  // toolUseId is Anthropic's server-minted `toolu_...`, unique across sessions
  // and processes, so it is safe as a key even once one process hosts several
  // concurrent conversations.
  private _pendingQuestions = new Map<string, {
    resolve: (answers: Record<string, string>) => void;
    reject: (error: Error) => void;
  }>();
  private _pendingPlanApprovals = new Map<string, {
    resolve: (decision: { approved: boolean; feedback?: string }) => void;
    reject: (error: Error) => void;
  }>();
  private _pendingToolApprovals = new Map<string, {
    resolve: (approved: boolean) => void;
    reject: (error: Error) => void;
  }>();

  // Config
  private readonly _workspacePath: string;
  private readonly _excludedFolders: string[];
  private readonly _tools: string[] | undefined;
  private _allowedTools: string[];
  private readonly _settingSources: AgentSettingSource[];
  /** Sprint 194: the only MCP servers whose tools may run (a woken step); undefined: no limit. */
  private readonly _onlyMcpServers: readonly string[] | undefined;
  private readonly _modelId: string | undefined;
  private readonly _expectedResolvedModel: string | undefined;
  private readonly _modelDeclaration: ClaudeModelDeclaration | undefined;
  private readonly _anthropicApiKey: string | undefined;
  private readonly _pathToClaudeCodeExecutable: string | undefined;
  private readonly _resumeSessionId: string | undefined;
  private readonly _onSessionCheckpoint: ((sessionId: string) => void) | undefined;
  private readonly _onReach: ((items: ReachItem[]) => void) | undefined;
  private _mcpServers: Record<string, unknown> | undefined;
  private _extraSystemPromptAppend: string | undefined;
  /** Autonomy policy (Sprint 103 R1; mutable per turn via setApprovalMode). */
  private _approvalMode: 'auto' | 'ask' = 'auto';
  /** Plan-first collaboration state (Sprint 103 R1/R2). Cleared on plan approval. */
  private _planFirst = false;
  /** SDK permission mode the live session currently runs in. */
  private _activeSdkMode: string | null = null;
  /** Sprint 103 R7: ms of the current turn spent waiting on the user. */
  private _turnWaitedMs = 0;

  /** Called when SDK reports its available models (after session init) */
  onModelsDiscovered: ((models: ModelOption[]) => void) | null = null;

  constructor(config: AgentSessionConfig) {
    this._workspacePath = config.workspacePath;
    this._excludedFolders = config.excludedFolders || DEFAULT_EXCLUDED_FOLDERS;
    this._tools = config.tools;
    this._allowedTools = config.allowedTools || DEFAULT_TOOLS;
    this._settingSources = resolveSettingSources(config.settingSources);
    this._onlyMcpServers = config.onlyMcpServers;
    this._modelId = config.model;
    this._expectedResolvedModel = config.expectedResolvedModel;
    this._modelDeclaration = config.modelDeclaration;
    this._anthropicApiKey = config.anthropicApiKey;
    this._pathToClaudeCodeExecutable = config.pathToClaudeCodeExecutable;
    this._resumeSessionId = config.resumeSessionId;
    this._onSessionCheckpoint = config.onSessionCheckpoint;
    this._onReach = config.onReach;
    this._mcpServers = config.mcpServers;
    this._extraSystemPromptAppend = config.extraSystemPromptAppend;
    // Legacy 'plan' normalizes to auto + planFirst (Sprint 103 R1).
    const mode = config.approvalMode ?? 'auto';
    this._approvalMode = mode === 'ask' ? 'ask' : 'auto';
    this._planFirst = config.planFirst === true || mode === 'plan';
  }

  /**
   * Update the autonomy policy and plan-first state (Sprint 103 R1/R3).
   * Safe to call between turns on a LIVE session: when the effective SDK
   * permission mode changes, it is switched in place via the SDK's
   * `setPermissionMode` — no session rebuild, no context loss (audit F8).
   */
  setApprovalMode(mode: 'auto' | 'ask' | 'plan', planFirst?: boolean): void {
    this._approvalMode = mode === 'ask' ? 'ask' : 'auto';
    this._planFirst = planFirst === true || mode === 'plan';
    this._syncSdkPermissionMode();
  }

  /**
   * Map the current policy to an SDK permission mode (Sprint 103 R2/R3, audit §5):
   * - planFirst → 'plan'        (native enforced plan mode)
   * - 'ask'     → 'default'     (mutating tools hit canUseTool)
   * - 'auto'    → 'acceptEdits' (edits auto-approved; the rest auto-allowed in
   *                              canUseTool — NEVER bypassPermissions, whose mere
   *                              availability disables plan-mode enforcement)
   */
  private _sdkModeFor(planFirst = this._planFirst): 'plan' | 'default' | 'acceptEdits' {
    if (planFirst) return 'plan';
    return this._approvalMode === 'ask' ? 'default' : 'acceptEdits';
  }

  /** Push the effective SDK mode to a live session when it changed. */
  private _syncSdkPermissionMode(): void {
    if (!this._queryStream || this._closed) return;
    const next = this._sdkModeFor();
    if (next === this._activeSdkMode) return;
    this._activeSdkMode = next;
    traceClaude('lifecycle', 'setPermissionMode', { mode: next });
    (this._queryStream as unknown as { setPermissionMode?: (m: string) => Promise<void> })
      .setPermissionMode?.(next)
      ?.catch((err: unknown) => traceClaude('lifecycle', 'setPermissionMode failed', {
        error: err instanceof Error ? err.message : String(err),
      }));
  }

  /**
   * Replace the MCP servers exposed to the agent. Takes effect on the NEXT
   * session start — does not affect an already-running session. The
   * `mcpServers` option is passed to the SDK query at session init.
   */
  setMcpServers(servers: Record<string, unknown> | undefined): void {
    this._mcpServers = servers;
  }

  /**
   * Replace the allowed tools list. Like `setMcpServers`, takes effect on
   * the next session start. Used by Sprint 69 to opt browser-action tool
   * names into the allow-list when browser control is active.
   */
  setAllowedTools(tools: string[]): void {
    this._allowedTools = tools;
  }

  get isActive(): boolean {
    return this._queryStream !== null && !this._closed;
  }

  /**
   * Send a message to the agent. First call starts the session,
   * subsequent calls feed into the existing warm process (~2-3s).
   */
  async sendMessage(options: AgentTurnOptions): Promise<AgentResult> {
    const {
      prompt,
      attachments,
      activeFile,
      timeoutMinutes = DEFAULT_TIMEOUT_MINUTES,
      onProgress,
      onQuestion,
      onPlanApproval,
      onToolApproval,
      onDispatchAccepted,
      onFileWritten,
      thinkingEffort = 'auto',
      onThinkingEffortApplied,
    } = options;

    if (!prompt || prompt.trim() === '') {
      throw new Error('Agent prompt is empty');
    }

    // Sprint 128 (D3): Claude is answering a turn it opened itself. The CLI
    // would queue this prompt behind it; holding it here keeps one open turn
    // at a time, so every message lands in the turn it belongs to.
    if (this._runtimeTurn) {
      traceClaude('lifecycle', 'human prompt waits for runtime turn');
      await new Promise<void>((resolve) => this._runtimeTurnWaiters.push(resolve));
      if (this._closed) throw new Error('Session closed');
    }

    // Build prompt with active file context (skip if already referenced in path chips)
    let fullPrompt = buildClaudeTurnPrompt(prompt);
    if (activeFile) {
      const alreadyReferenced = fullPrompt.includes(`[File: ${activeFile.path}]`) ||
        fullPrompt.match(new RegExp(`\\[File:.*/${activeFile.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]`));
      if (!alreadyReferenced) {
        // The shared lines (`activeFileLines`): `[Currently editing: …]`, the selection here, then a deck's slide
        const [editingLine, ...slideLines] = activeFileLines(activeFile);
        let fileContext = editingLine;
        if (activeFile.selection) {
          const selSnippet = activeFile.selection.length > 500
            ? activeFile.selection.substring(0, 500) + '...'
            : activeFile.selection;
          fileContext += `\n[Selected text: ${selSnippet}]`;
        }
        for (const line of slideLines) fileContext += `\n${line}`;
        fullPrompt = fileContext + '\n\n' + fullPrompt;
      } else if (activeFile.selection) {
        // File already referenced but selection still useful
        const selSnippet = activeFile.selection.length > 500
          ? activeFile.selection.substring(0, 500) + '...'
          : activeFile.selection;
        fullPrompt = `[Selected text: ${selSnippet}]\n\n` + fullPrompt;
      }
    }

    const userMsg = buildUserMessage(fullPrompt, attachments);
    const turnId = ++this._turnId;
    traceClaude('execution', 'sendMessage', {
      turnId,
      model: this._modelId ?? this._model,
      promptPreview: prompt.slice(0, 200),
      attachmentCount: attachments?.length ?? 0,
      activeFile: activeFile?.path ?? null,
    });

    // Set per-turn state BEFORE starting/enqueueing
    this._turnFilesModified = [];
    this._turnStructuredAssistantError = undefined;
    this._turnStructuredAssistantErrorCode = undefined;
    this._turnSawRegularAssistant = false;
    this._turnWaitedMs = 0;
    // In a plan-first turn the whole phase is plan context (native plan mode);
    // otherwise plan state only activates on a model-initiated EnterPlanMode.
    this._planModeActive = this._planFirst;
    this._clearPendingQuestion();
    this._clearPendingPlanApproval();
    this._clearPendingToolApproval();
    this._emitProgress = (type, message, tool?, file?, subagentInfo?, step?) => {
      onProgress?.({
        type,
        message,
        tool,
        file,
        timestamp: Date.now(),
        subagentId: subagentInfo?.subagentId,
        subagentTask: subagentInfo?.subagentTask,
        parentToolUseId: subagentInfo?.parentToolUseId,
        ...(step ? { step } : {}),
      });
    };
    this._emitQuestion = onQuestion || null;
    this._emitPlanApproval = onPlanApproval || null;
    this._emitToolApproval = onToolApproval || null;
    this._emitDispatchAccepted = onDispatchAccepted || null;
    this._onFileWritten = onFileWritten;

    const resultPromise = new Promise<AgentResult>((resolve) => {
      this._turnResolve = resolve;
    });

    // Per-turn inactivity timeout — resets on each agent activity
    this._turnTimeoutMs = timeoutMinutes * 60 * 1000;
    this._resetTurnTimeout();

    this._humanResultPending = true;
    if (!this._queryStream) {
      // First turn — start session with warm process
      await this._startSession(userMsg, thinkingEffort);
      // The SDK accepted the flag, but only hook payloads expose a truthful
      // post-downgrade level. Do not echo the requested value as provider fact.
      onThinkingEffortApplied?.();
    } else {
      // Follow-up turn — feed into existing warm process
      const applyFlagSettings = this._queryStream.applyFlagSettings;
      let adjustedToAuto = false;
      if (!applyFlagSettings) {
        throw new Error('Claude runtime does not support changing thinking effort on a warm session');
      } else {
        try {
          await applyFlagSettings.call(this._queryStream, {
            effortLevel: thinkingEffort === 'auto' ? null : thinkingEffort,
          });
        } catch (error) {
          if (thinkingEffort === 'auto') throw error;
          // Account/model capability may change while a Claude session is warm.
          // Reset to provider default before enqueueing instead of dropping the
          // already accepted user turn.
          await applyFlagSettings.call(this._queryStream, { effortLevel: null });
          adjustedToAuto = true;
        }
      }
      onThinkingEffortApplied?.(undefined, adjustedToAuto);
      this._emitProgress('init', `Continuing (${this._model || 'claude'})`);
      this._enqueueInput(userMsg);
    }

    return resultPromise;
  }

  /**
   * Cancel the current turn. Sends interrupt to the agent; the consumer
   * loop will receive the interrupted result. We also force-resolve the
   * turn promise immediately so the UI isn't blocked.
   */
  interrupt(): void {
    const turnId = this._turnId;
    traceClaude('lifecycle', 'interrupt', { turnId, runtimeTurn: Boolean(this._runtimeTurn) });
    if (this._runtimeTurn && !this._turnResolve) {
      // Stop pressed while Claude answers a turn it opened itself. With
      // perTaskStopAffordance the interrupt ends that turn only; background
      // tasks keep running and are stopped one by one.
      this._queryStream?.interrupt().catch(() => {});
      this._completeRuntimeTurn(null, 'Execution cancelled');
      return;
    }
    this._queryStream?.interrupt().catch(() => {});
    this._clearPendingQuestion('Execution cancelled');
    this._clearPendingPlanApproval('Execution cancelled');
    this._clearPendingToolApproval('Execution cancelled');
    this._forceResolveTurn(turnId, {
      text: '',
      filesModified: [],
      metrics: { durationMs: 0, costUsd: null, model: this._model },
      error: 'Execution cancelled',
    });
  }

  /**
   * Close the session entirely. Kills the process and resets all state.
   */
  close(): void {
    traceClaude('lifecycle', 'close', {
      active: this.isActive,
      currentTurnId: this._turnId,
    });
    this._closed = true;
    const endedTasks = this._tasks.live.length;
    try { this._queryStream?.close(); } catch {}
    if (endedTasks > 0) {
      this._tasks.live = [];
      this._live?.onBackgroundTasks([]);
      this._live?.onTasksEndedWithSession(endedTasks);
    }
    if (this._runtimeTurn) this._completeRuntimeTurn(null, 'Session closed');
    this._releaseRuntimeTurnWaiters();
    this._queryStream = null;
    this._model = null;
    this._clearPendingQuestion('Session closed');
    this._clearPendingPlanApproval('Session closed');
    this._clearPendingToolApproval('Session closed');
    this._forceResolveTurn(this._turnId, {
      text: '',
      filesModified: [],
      metrics: { durationMs: 0, costUsd: null, model: null },
      error: 'Session closed',
    });
    // Unblock any pending dequeue
    this._inputWaiter?.({} as Record<string, unknown>);
    this._inputWaiter = null;
    this._inputQueue = [];
  }

  // ── Background work (Sprint 128) ─────────────────────────────────────

  /** Conversation-scoped reports that outlive a turn. Replaced on every turn. */
  setLiveHooks(hooks: AgentLiveHooks | null): void {
    this._live = hooks;
  }

  /** Work still running in the background, as the SDK last reported it. */
  get backgroundTasks(): BackgroundTaskSummary[] {
    return this._tasks.live.map((task) => ({ ...task }));
  }

  /** Stop one background task. A `stopped` task notification follows. */
  async stopBackgroundTask(taskId: string): Promise<void> {
    traceClaude('lifecycle', 'stopTask', { taskId });
    const stopTask = this._queryStream?.stopTask;
    if (!stopTask) throw new Error('This Claude session cannot stop a single task.');
    await stopTask.call(this._queryStream, taskId);
  }

  private _progressEmitter(deliver: (progress: AgentProgress) => void): ExtendedProgressEmitter {
    return (type, message, tool, file, subagentInfo, step) => deliver({
      type,
      message,
      tool,
      file,
      timestamp: Date.now(),
      subagentId: subagentInfo?.subagentId,
      subagentTask: subagentInfo?.subagentTask,
      parentToolUseId: subagentInfo?.parentToolUseId,
      ...(step ? { step } : {}),
    });
  }

  /**
   * Where a message's progress goes. During a human turn: that turn, as
   * before. Outside one, a subagent's activity goes to its card (in whichever
   * turn it lives) and the rest to the turn Claude opened itself, if any.
   */
  private _emitterFor(parentToolUseId: string | null | undefined): ExtendedProgressEmitter {
    if (this._turnResolve) return this._emitProgress || (() => {});
    const live = this._live;
    if (!live) return () => {};
    if (parentToolUseId) return this._progressEmitter((p) => live.onTaskProgress(p));
    if (this._runtimeTurn) return this._progressEmitter((p) => live.onRuntimeTurnProgress(p));
    return () => {};
  }

  private _turnEmitter(): ExtendedProgressEmitter {
    return this._emitterFor(null);
  }

  private _deliverTaskProgress(progress: AgentProgress): void {
    if (this._live) {
      this._live.onTaskProgress(progress);
    } else if (progress.type === 'subagent_done') {
      this._emitProgress?.('subagent_done', progress.message, 'Task', undefined, { subagentId: progress.subagentId });
    }
  }

  private _handleTaskMessage(message: SDKMessage): void {
    traceClaude('sdk', 'task message', {
      subtype: message.subtype,
      taskId: message.task_id ?? null,
      toolUseId: message.tool_use_id ?? null,
      status: message.status ?? null,
    });
    for (const event of reduceTaskMessage(this._tasks, message)) {
      if (event.kind === 'live-set') {
        this._live?.onBackgroundTasks(event.tasks.map((task) => ({ ...task })));
        continue;
      }
      const done = event.status !== 'running';
      this._deliverTaskProgress({
        type: done ? 'subagent_done' : 'subagent_update',
        message: event.detail ?? (event.status === 'stopped' ? 'Stopped' : event.status === 'failed' ? 'Failed' : done ? 'Task completed' : ''),
        tool: 'Task',
        timestamp: Date.now(),
        subagentId: event.cardId,
        taskId: event.taskId,
        subagentStatus: event.status,
        backgrounded: event.backgrounded,
      });
    }
  }

  /**
   * A foreground subagent hands its answer back as the Agent tool_result; a
   * background one's tool_result is only the launch (task_started with
   * is_backgrounded arrives first — Phase 0 D4), so that card stays running.
   */
  private _handleUserMessage(message: SDKMessage): void {
    const content = (message.message as { content?: unknown } | undefined)?.content;
    if (!Array.isArray(content)) return;
    for (const block of content as Array<{ type?: string; tool_use_id?: string; is_error?: boolean }>) {
      if (block.type !== 'tool_result' || !block.tool_use_id || !this._agentToolUses.has(block.tool_use_id)) continue;
      if (isBackgroundedCard(this._tasks, block.tool_use_id)) continue;
      this._deliverTaskProgress({
        type: 'subagent_done',
        message: block.is_error ? 'Failed' : 'Task completed',
        tool: 'Task',
        timestamp: Date.now(),
        subagentId: block.tool_use_id,
        subagentStatus: block.is_error ? 'failed' : 'completed',
        backgrounded: false,
      });
    }
  }

  private _openRuntimeTurn(): void {
    traceClaude('lifecycle', 'runtime turn opened');
    this._runtimeTurn = {
      filesModified: [],
      structuredAssistantError: undefined,
      structuredAssistantErrorCode: undefined,
      sawRegularAssistant: false,
      planModeActive: false,
    };
    this._live?.onRuntimeTurnStart();
  }

  private _completeRuntimeTurn(message: SDKMessage | null, error?: string): void {
    const turn = this._runtimeTurn;
    if (!turn) return;
    this._runtimeTurn = null;
    if (this._turnTimeout && !this._turnResolve) {
      clearTimeout(this._turnTimeout);
      this._turnTimeout = null;
    }
    const metrics: AgentMetrics = {
      durationMs: message?.duration_ms || 0,
      costUsd: message?.total_cost_usd ?? null,
      model: this._model,
    };
    let result: AgentResult;
    if (message && message.subtype === 'success') {
      const normalized = normalizeClaudeSdkSuccessResult({
        result: message.result,
        resultIsError: message.is_error,
        structuredAssistantError: turn.structuredAssistantError,
        sawRegularAssistant: turn.sawRegularAssistant,
      });
      result = normalized.error
        ? {
            text: '',
            filesModified: [],
            metrics,
            error: normalized.error,
            ...(turn.structuredAssistantError && turn.structuredAssistantErrorCode ? { errorCode: turn.structuredAssistantErrorCode } : {}),
          }
        : { text: normalized.text, filesModified: this._workspaceFilesModified(turn.filesModified), metrics };
    } else {
      const errorText = error ?? ((message?.errors || []).join('; ') || 'Execution failed');
      result = { text: '', filesModified: this._workspaceFilesModified(turn.filesModified), metrics, error: errorText };
    }
    traceClaude('lifecycle', 'runtime turn completed', { error: result.error ?? null });
    const live = this._live;
    if (live) {
      if (result.error) {
        live.onRuntimeTurnProgress({ type: 'error', message: result.error, timestamp: Date.now() });
      } else {
        live.onRuntimeTurnProgress({ type: 'done', message: `Completed in ${(metrics.durationMs / 1000).toFixed(1)}s`, timestamp: Date.now() });
      }
      live.onRuntimeTurnComplete(result);
    }
    this._releaseRuntimeTurnWaiters();
  }

  private _releaseRuntimeTurnWaiters(): void {
    const waiters = this._runtimeTurnWaiters;
    this._runtimeTurnWaiters = [];
    for (const release of waiters) release();
  }

  // ── Model discovery ────────────────────────────────────────────────

  /** Sprint 186 R9: Claude's reach from init, then again with `supportedCommands()`' descriptions. */
  private async _reportReach(init: unknown): Promise<void> {
    if (!this._onReach) return;
    try {
      const ritemarkServers = Object.keys(this._mcpServers ?? {});
      const projectNames = listProjectClaudeNames(this._workspacePath, { allSkills: true });
      const initLike = init as ClaudeInitLike;
      this._onReach(claudeReach(initLike, null, ritemarkServers, projectNames));
      const qs = this._queryStream as { supportedCommands?: () => Promise<ClaudeCommandLike[]> } | undefined;
      if (qs && typeof qs.supportedCommands === 'function') {
        const commands = await qs.supportedCommands();
        if (Array.isArray(commands)) this._onReach(claudeReach(initLike, commands, ritemarkServers, projectNames));
      }
    } catch (error) {
      traceClaude('sdk', 'reach:commands-failed', { error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async _fetchSupportedModels() {
    try {
      const qs = this._queryStream as any;
      if (qs && typeof qs.supportedModels === 'function') {
        const models: Array<{
          value: string;
          resolvedModel?: string;
          displayName: string;
          description: string;
          supportsEffort?: boolean;
          supportedEffortLevels?: ExplicitThinkingEffort[];
          supportsAdaptiveThinking?: boolean;
        }> = await qs.supportedModels();
        if (models?.length && this.onModelsDiscovered) {
          this.onModelsDiscovered(models.map(m => ({
            id: m.value,
            label: m.displayName,
            description: m.description,
            resolvedModel: m.resolvedModel,
            supportsEffort: m.supportsEffort,
            supportedEffortLevels: m.supportedEffortLevels,
            supportsAdaptiveThinking: m.supportsAdaptiveThinking,
          })));
        }
      }
    } catch {
      // Non-critical — fallback models remain in the UI
    }
  }

  // ── Timeout management ──────────────────────────────────────────────

  /**
   * Reset the per-turn inactivity timeout. Called on each agent activity
   * (tool calls, messages) so the agent only times out if truly idle.
   */
  private _resetTurnTimeout() {
    if (this._turnTimeout) {
      clearTimeout(this._turnTimeout);
      this._turnTimeout = null;
    }
    // Sprint 128 (R3): the timer runs only while a turn is open. A message that
    // arrives after a result (a background task's report) must not start it,
    // or it would interrupt an idle session and its background work.
    if (!this._turnResolve && !this._runtimeTurn) return;
    if (this._turnTimeoutMs > 0) {
      const turnId = this._turnId;
      if (this._runtimeTurn && !this._turnResolve) {
        this._turnTimeout = setTimeout(() => {
          this._queryStream?.interrupt().catch(() => {});
          this._completeRuntimeTurn(null, 'Turn timed out');
        }, this._turnTimeoutMs);
        return;
      }
      this._turnTimeout = setTimeout(() => {
        this._emitProgress?.('error', 'Turn timed out');
        this._forceResolveTurn(turnId, {
          text: '',
          filesModified: [],
          metrics: { durationMs: 0, costUsd: null, model: this._model },
          error: 'Turn timed out',
        });
        this._queryStream?.interrupt().catch(() => {});
      }, this._turnTimeoutMs);
    }
  }

  // ── Turn resolution ─────────────────────────────────────────────────

  /**
   * Resolve the current turn's promise, guarded by turnId to prevent
   * stale results from resolving the wrong turn after interrupt+resend.
   */
  private _forceResolveTurn(turnId: number, result: AgentResult) {
    if (this._turnResolve && turnId === this._turnId) {
      const resolve = this._turnResolve;
      this._turnResolve = null;
      this._emitProgress = null;
      this._emitQuestion = null;
      this._emitPlanApproval = null;
      this._emitToolApproval = null;
      this._turnFilesModified = [];
      this._turnStructuredAssistantError = undefined;
      this._turnStructuredAssistantErrorCode = undefined;
      this._turnSawRegularAssistant = false;
      this._planModeActive = false;
      if (this._turnTimeout) {
        clearTimeout(this._turnTimeout);
        this._turnTimeout = null;
      }
      resolve(result);
    }
  }

  answerQuestion(toolUseId: string, answers: Record<string, string>): boolean {
    traceClaude('lifecycle', 'answerQuestion', {
      toolUseId,
      answerKeys: Object.keys(answers),
    });
    const pending = this._pendingQuestions.get(toolUseId);
    if (!pending) {
      traceClaude('lifecycle', 'answerQuestion missed pending state', { toolUseId });
      return false;
    }

    this._pendingQuestions.delete(toolUseId);
    pending.resolve(answers);
    return true;
  }

  answerPlanApproval(toolUseId: string, approved: boolean, feedback?: string): boolean {
    traceClaude('lifecycle', 'answerPlanApproval', {
      toolUseId,
      approved,
      hasFeedback: Boolean(feedback?.trim()),
    });
    const pending = this._pendingPlanApprovals.get(toolUseId);
    if (!pending) {
      traceClaude('lifecycle', 'answerPlanApproval missed pending state', { toolUseId });
      return false;
    }

    this._pendingPlanApprovals.delete(toolUseId);
    pending.resolve({ approved, feedback });
    return true;
  }

  /** Answer a mutating-tool approval (Write/Edit/Bash) emitted in 'ask' mode. */
  answerToolApproval(toolUseId: string, approved: boolean): boolean {
    traceClaude('lifecycle', 'answerToolApproval', { toolUseId, approved });
    const pending = this._pendingToolApprovals.get(toolUseId);
    if (!pending) {
      traceClaude('lifecycle', 'answerToolApproval missed pending state', { toolUseId });
      return false;
    }
    this._pendingToolApprovals.delete(toolUseId);
    pending.resolve(approved);
    return true;
  }

  // ── Input channel ───────────────────────────────────────────────────

  private _enqueueInput(msg: Record<string, unknown>) {
    if (this._inputWaiter) {
      const resolve = this._inputWaiter;
      this._inputWaiter = null;
      resolve(msg);
    } else {
      this._inputQueue.push(msg);
    }
  }

  private _dequeueInput(): Promise<Record<string, unknown>> {
    if (this._inputQueue.length > 0) {
      return Promise.resolve(this._inputQueue.shift()!);
    }
    return new Promise((resolve) => {
      this._inputWaiter = resolve;
    });
  }

  /**
   * Long-lived AsyncGenerator that yields user messages on demand.
   * The SDK reads from this generator — between yields the process
   * stays warm, waiting for the next message.
   */
  private async *_createMessageStream(
    firstMsg: Record<string, unknown>
  ): AsyncGenerator<Record<string, unknown>> {
    this._consumerTurnId = 1;
    yield firstMsg;
    while (!this._closed) {
      const msg = await this._dequeueInput();
      if (this._closed) return;
      this._consumerTurnId++;
      yield msg;
    }
  }

  // ── Session lifecycle ───────────────────────────────────────────────

  private async _startSession(
    firstMsg: Record<string, unknown>,
    thinkingEffort: AgentTurnOptions['thinkingEffort'],
  ) {
    const query = await getQuery();
    const safetyAppend = buildClaudeSystemAppend(this._workspacePath, this._excludedFolders);
    const fullAppend = this._extraSystemPromptAppend
      ? `${safetyAppend}\n\n${this._extraSystemPromptAppend}`
      : safetyAppend;

    // Sprint 103 R2 (audit F7): a bare allowedTools name auto-approves the tool
    // and the SDK then NEVER calls canUseTool for it. Mutating tools must reach
    // the Ask gate and ExitPlanMode must reach the plan-approval card, so both
    // are excluded here. In 'acceptEdits' (Auto) file edits are auto-approved by
    // the mode itself; everything else falls through to canUseTool, where Auto
    // auto-allows.
    const sdkAllowedTools = this._allowedTools.filter((t) => !NEVER_AUTO_ALLOWED.has(t));

    const permissionMode = this._sdkModeFor();
    this._activeSdkMode = permissionMode;

    const queryOptions: Record<string, unknown> = {
      cwd: this._workspacePath,
      ...(this._pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable: this._pathToClaudeCodeExecutable } : {}),
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        append: fullAppend,
      },
      settingSources: this._settingSources,
      ...withProjectSkills(this._workspacePath, this._settingSources),
      // Sprint 103 R2: never 'bypassPermissions' and never
      // allowDangerouslySkipPermissions — bypass availability alone disables
      // native plan-mode enforcement (audit §4).
      permissionMode,
      planModeInstructions: PLAN_MODE_INSTRUCTIONS,
      ...(this._tools !== undefined ? { tools: this._tools } : {}),
      allowedTools: sdkAllowedTools,
      canUseTool: this._handleCanUseTool.bind(this),
      ...(this._mcpServers ? { mcpServers: this._mcpServers } : {}),
      ...(this._resumeSessionId ? { resume: this._resumeSessionId } : {}),
      ...(thinkingEffort && thinkingEffort !== 'auto' ? { effort: thinkingEffort } : {}),
      // Sprint 128 (R7, Phase 0 D6): Stop ends the current turn only; each
      // background task is stopped on its own through stopTask. Without this
      // declaration an interrupt kills every background task.
      perTaskStopAffordance: true,
    };

    if (this._modelId) {
      queryOptions.model = this._modelId;
    }

    // Ritemark's Anthropic API key (API-key auth) and, for a model the bundled
    // CLI may not know, its modelPicker row and environment (Sprint 127 R1).
    Object.assign(queryOptions, claudeRuntimeOptions(this._anthropicApiKey, this._modelDeclaration));

    this._queryStream = query({
      prompt: this._createMessageStream(firstMsg),
      options: queryOptions,
    }) as QueryHandle;
    traceClaude('execution', 'session started', {
      model: this._modelId ?? null,
      settingSources: this._settingSources,
      tools: this._tools ?? null,
      allowedTools: this._allowedTools,
      workspacePath: this._workspacePath,
    });

    // Start background consumer (runs for session lifetime)
    this._consumeLoop().catch(() => {});
  }

  /**
   * Background loop consuming SDK messages for the session lifetime.
   * On each `result` message, resolves the current turn's promise.
   * Between turns, the loop blocks on `.next()` (SDK waiting for input).
   */
  private async _consumeLoop() {
    try {
      for await (const rawMessage of this._queryStream!) {
        if (this._closed) break;
        const message = rawMessage as SDKMessage;

        // The SDK has now produced provider-originated evidence for this turn.
        // This is deliberately later than enqueueing the prompt.
        this._emitDispatchAccepted?.();
        this._emitDispatchAccepted = null;

        // Sprint 128 (Phase 0 D1): after a result, a fresh `system:init` or a
        // top-level assistant message with no turn open means Claude opened a
        // turn of its own (a background task finished). A subagent's messages
        // carry a parent_tool_use_id and never open one.
        if (
          !this._turnResolve
          && !this._runtimeTurn
          && !this._humanResultPending
          && this._resultsSeen > 0
          && this._live
          && ((message.type === 'system' && message.subtype === 'init')
            || (message.type === 'assistant' && !message.parent_tool_use_id))
        ) {
          this._openRuntimeTurn();
        }

        // Reset inactivity timeout on any activity from the agent
        if (message.type !== 'result') {
          this._resetTurnTimeout();
        }

        if (message.type === 'system' && message.subtype === 'init') {
          traceClaude('sdk', 'system:init', {
            model: message.model ?? null,
            sessionId: message.session_id ?? null,
          });
          this._model = message.model || null;
          if (message.session_id) this._onSessionCheckpoint?.(message.session_id);
          // Model truth (2026-08-05): the CLI reports the model it ACTUALLY
          // resolved (may carry a "[1m]" 1M-context suffix). If we pinned one
          // and got another, say so in the transcript — silent drift between
          // the UI label and the running model is never acceptable.
          const actualModel = (message.model || '') as string;
          if (!modelMatchesExpectedIdentity(
            this._modelId,
            this._expectedResolvedModel,
            actualModel,
          )) {
            this._turnEmitter()('notice',
              `Model mismatch — running on ${actualModel}, but ${this._modelId} was requested. The runtime could not apply the requested model.`);
          } else if (!this._runtimeTurn) {
            this._emitProgress?.('init', `Starting Claude (${actualModel || 'claude'})`);
          }
          // Fetch supported models from the SDK session
          this._fetchSupportedModels();
          // Sprint 186 R9: what this session can reach: names from init now, descriptions once the SDK answers.
          this._reportReach(message);
        } else if (isTaskMessage(message)) {
          this._handleTaskMessage(message);
        } else if (message.type === 'user') {
          this._handleUserMessage(message);
          processToolResultMessage(message, this._runtimeTurn ? this._runtimeTurn.filesModified : this._turnFilesModified, this._emitterFor(message.parent_tool_use_id), this._runtimeTurn ? undefined : this._onFileWritten);
          const content = message.message?.content;
          if (!message.parent_tool_use_id && Array.isArray(content) && content.some((block) => block.type === 'tool_result')) {
            // Empty question context clears the text buffer at a tool result.
            this._turnEmitter()('text', '');
          }
        } else if (message.type === 'system' && message.subtype === 'status' && (message as any).status === 'compacting') {
          traceClaude('sdk', 'system:status', { status: (message as any).status });
          this._emitProgress?.('compacting', 'Vestlus on pikaks läinud — teen varasemast kokkuvõtte...');
        } else if (message.type === 'system' && message.subtype === 'compact_boundary') {
          traceClaude('sdk', 'system:compact_boundary');
          this._emitProgress?.('compacted', 'Varasem vestlus on kokku võetud. Kui midagi olulist puudu, maini seda uuesti.');
        } else if (message.type === 'assistant') {
          const sdkError = claudeSdkAssistantError(message);
          if (sdkError) {
            traceClaude('sdk', 'assistant api error', {
              errorCode: message.error ?? null,
              synthetic: message.message?.model === '<synthetic>',
            });
            if (this._runtimeTurn && !message.parent_tool_use_id) {
              this._runtimeTurn.structuredAssistantError = sdkError;
              this._runtimeTurn.structuredAssistantErrorCode = claudeSdkAssistantErrorCode(message);
            } else if (this._consumerTurnId === this._turnId) {
              this._turnStructuredAssistantError = sdkError;
              this._turnStructuredAssistantErrorCode = claudeSdkAssistantErrorCode(message);
            }
          } else {
            traceClaude('sdk', 'assistant message', summarizeAssistantMessage(message));
            for (const block of message.message?.content ?? []) {
              if (block.type === 'tool_use' && block.id && (block.name === 'Agent' || block.name === 'Task')) {
                this._agentToolUses.add(block.id);
              }
            }
            const runtimeTurn = this._runtimeTurn;
            if (runtimeTurn && !message.parent_tool_use_id) {
              runtimeTurn.sawRegularAssistant = true;
            } else if (this._consumerTurnId === this._turnId) {
              this._turnSawRegularAssistant = true;
            }
            const planModeActive = runtimeTurn ? runtimeTurn.planModeActive : this._planModeActive;
            processAssistantMessage(
              message,
              runtimeTurn ? runtimeTurn.filesModified : this._turnFilesModified,
              this._emitterFor(message.parent_tool_use_id),
              message.parent_tool_use_id,
              planModeActive,
              this._planFirst,
              true,
            );
            if (runtimeTurn) runtimeTurn.planModeActive = updatePlanModeState(message, planModeActive);
            else this._planModeActive = updatePlanModeState(message, this._planModeActive);
          }
        } else if (message.type === 'tool_progress') {
          traceClaude('sdk', 'tool progress', {
            toolName: message.tool_name ?? null,
            parentToolUseId: message.parent_tool_use_id ?? null,
          });
          processSystemMessage(message, this._emitterFor(message.parent_tool_use_id));
        } else if (message.type === 'result') {
          traceClaude('sdk', 'result', {
            subtype: message.subtype,
            isError: message.is_error ?? null,
            durationMs: message.duration_ms ?? null,
            errors: message.errors ?? [],
          });
          this._resultsSeen += 1;
          // Sprint 128 (R5): a result is matched to its turn by origin. The
          // follow-up turn Claude opened itself closes here; so does an empty
          // notification turn (no messages, nothing to show).
          const originKind = message.origin?.kind;
          if (!originKind || originKind === 'human') this._humanResultPending = false;
          if (this._runtimeTurn && originKind !== 'human') {
            this._completeRuntimeTurn(message);
            continue;
          }
          if (this._runtimeTurn && !this._turnResolve) {
            // Defensive: a human-origin result closes any runtime turn still
            // open with no human turn waiting, so no prompt can wait forever.
            this._completeRuntimeTurn(null, 'Execution cancelled');
          }
          if (originKind && originKind !== 'human') {
            traceClaude('sdk', 'result for a turn Ritemark did not open', { originKind });
            continue;
          }
          // Only resolve if this result matches the current turn
          // (after interrupt + new turn, stale results are ignored)
          if (this._consumerTurnId === this._turnId) {
            const metrics: AgentMetrics = {
              durationMs: message.duration_ms || 0,
              costUsd: message.total_cost_usd ?? null,
              model: this._model,
              waitedMs: this._turnWaitedMs,
            };

            if (message.subtype === 'success') {
              const normalized = normalizeClaudeSdkSuccessResult({
                result: message.result,
                resultIsError: message.is_error,
                structuredAssistantError: this._turnStructuredAssistantError,
                sawRegularAssistant: this._turnSawRegularAssistant,
              });
              if (normalized.error) {
                this._emitProgress?.('error', normalized.error);
                const errorCode = this._turnStructuredAssistantError ? this._turnStructuredAssistantErrorCode : undefined;
                this._forceResolveTurn(this._turnId, {
                  text: '',
                  filesModified: [],
                  metrics,
                  error: normalized.error,
                  ...(errorCode ? { errorCode } : {}),
                });
                continue;
              }
              // Sprint 103 R7: the headline number is agent working time —
              // waiting on the user (plan review, questions, approvals) is
              // reported separately via metrics.waitedMs.
              const activeMs = Math.max(0, metrics.durationMs - this._turnWaitedMs);
              const durationStr = (activeMs / 1000).toFixed(1);
              this._emitProgress?.('done', `Completed in ${durationStr}s`);
              this._forceResolveTurn(this._turnId, {
                text: normalized.text,
                filesModified: this._workspaceFilesModified(),
                metrics,
              });
            } else {
              const errors = message.errors || [];
              const errorStr = errors.join('; ') || 'Execution failed';
              const progressType = isContextOverflowError(errorStr) ? 'context_overflow' : 'error';
              this._emitProgress?.(progressType as AgentProgress['type'], errorStr);
              this._forceResolveTurn(this._turnId, {
                text: '',
                filesModified: [],
                metrics,
                error: errorStr,
              });
            }
          }
          // Stale result from an interrupted turn — already force-resolved, ignore
        }
      }
    } catch (error) {
      if (this._closed) return;
      const errorMessage = error instanceof Error ? error.message : String(error);
      traceClaude('sdk', 'consumeLoop error', { error: errorMessage });
      const progressType = isContextOverflowError(errorMessage) ? 'context_overflow' : 'error';
      // Process died — resolve any pending turn
      this._emitProgress?.(progressType as AgentProgress['type'], errorMessage);
      this._forceResolveTurn(this._turnId, {
        text: '',
        filesModified: [],
        metrics: { durationMs: 0, costUsd: null, model: this._model },
        error: errorMessage,
      });
    } finally {
      this._queryStream = null;
      if (this._turnTimeout) {
        clearTimeout(this._turnTimeout);
        this._turnTimeout = null;
      }
    }
  }

  private async _handleCanUseTool(
    toolName: string,
    input: Record<string, unknown>,
    options: { signal: AbortSignal; toolUseID: string }
  ): Promise<
    { behavior: 'allow'; updatedInput?: Record<string, unknown>; updatedPermissions?: Array<Record<string, unknown>> }
    | { behavior: 'deny'; message: string; interrupt?: boolean }
  > {
    if (!mcpToolAllowed(toolName, this._onlyMcpServers)) {
      traceClaude('tool', 'MCP tool outside the allowed servers denied', { toolName, toolUseId: options.toolUseID });
      return { behavior: 'deny', message: 'This run may use only Ritemark’s own tools.' };
    }
    if (toolName === 'ExitPlanMode') {
      traceClaude('tool', 'ExitPlanMode requested', {
        toolUseId: options.toolUseID,
        input,
      });
      if (!this._emitPlanApproval) {
        return {
          behavior: 'deny',
          message: 'Plan approval UI is unavailable for this session.',
          interrupt: true,
        };
      }

      const waitStart = Date.now();
      try {
        const decision = await new Promise<{ approved: boolean; feedback?: string }>((resolve, reject) => {
          this._pendingPlanApprovals.set(options.toolUseID, { resolve, reject });

          this._emitPlanApproval?.({
            toolUseId: options.toolUseID,
            plan: typeof input.plan === 'string' ? input.plan : '',
          });
          traceClaude('tool', 'ExitPlanMode emitted approval request', {
            toolUseId: options.toolUseID,
            planLength: typeof input.plan === 'string' ? input.plan.length : 0,
          });

          options.signal.addEventListener('abort', () => {
            this._pendingPlanApprovals.delete(options.toolUseID);
            reject(new Error('Plan approval cancelled'));
          }, { once: true });
        });

        if (decision.approved) {
          // Sprint 103 R2: approving the plan clears plan-first and moves the
          // SESSION into the user's autonomy mode in the same response, so
          // execution continues immediately (verified by the Phase 0 spike).
          this._planModeActive = false;
          this._planFirst = false;
          const nextMode = this._sdkModeFor(false);
          this._activeSdkMode = nextMode;
          traceClaude('tool', 'ExitPlanMode approved', { toolUseId: options.toolUseID, nextMode });
          return {
            behavior: 'allow',
            updatedInput: input,
            updatedPermissions: [{ type: 'setMode', mode: nextMode, destination: 'session' }],
          };
        }

        // "Keep planning": the deny message carries the user's feedback and the
        // session stays in plan mode (R2).
        return {
          behavior: 'deny',
          message: decision.feedback?.trim() || 'Plan rejected by user.',
        };
      } catch (error) {
        traceClaude('tool', 'ExitPlanMode failed', {
          toolUseId: options.toolUseID,
          error: error instanceof Error ? error.message : 'Plan approval failed',
        });
        return {
          behavior: 'deny',
          message: error instanceof Error ? error.message : 'Plan approval failed',
          interrupt: true,
        };
      } finally {
        this._turnWaitedMs += Date.now() - waitStart;
      }
    }

    // Sprint 103 R2 defense-in-depth: during a plan phase (requested via the
    // Plan chip OR entered autonomously by the model) no mutating tool may run
    // before plan approval. The CLI already blocks these in native plan mode
    // (spike assert B); this keeps the guarantee even if routing changes.
    if ((this._planFirst || this._planModeActive) && MUTATING_TOOLS.has(toolName)) {
      traceClaude('tool', 'plan-phase mutating tool denied', { toolName, toolUseId: options.toolUseID });
      return {
        behavior: 'deny',
        message: 'Ritemark plan phase: file changes and commands wait for plan approval.',
      };
    }

    // Unified 'ask' approval: gate mutating tools before they run. Read/Glob/Grep
    // and everything else stay auto-allowed. 'auto' mode skips this gate.
    if (this._approvalMode === 'ask' && MUTATING_TOOLS.has(toolName)) {
      // Sprint 128: outside a human turn (a background subagent, or a turn
      // Claude opened itself) the approval goes through the live channel to
      // the same gate — Ask must never be skipped because the turn ended.
      const emitToolApproval = this._emitToolApproval
        ?? (this._live?.onToolApproval ? (request: AgentToolApprovalRequest) => this._live?.onToolApproval?.(request) : null);
      if (!emitToolApproval) {
        return { behavior: 'allow' }; // No approval UI wired — fail open, don't freeze the turn.
      }
      const kind: AgentToolApprovalRequest['kind'] = toolName === 'Bash' ? 'shell-command' : 'file-write';
      const approvalWaitStart = Date.now();
      const filePath = typeof input.file_path === 'string' ? input.file_path : undefined;
      const command = typeof input.command === 'string' ? input.command : undefined;
      try {
        const approved = await new Promise<boolean>((resolve, reject) => {
          this._pendingToolApprovals.set(options.toolUseID, { resolve, reject });
          emitToolApproval({ toolUseId: options.toolUseID, kind, filePath, command });
          options.signal.addEventListener('abort', () => {
            this._pendingToolApprovals.delete(options.toolUseID);
            reject(new Error('Tool approval cancelled'));
          }, { once: true });
        });
        // #1230: the person said no, so the step reads as declined, not as a failure.
        if (!approved) markDeclinedToolUse(options.toolUseID);
        return approved
          ? { behavior: 'allow', updatedInput: input }
          : { behavior: 'deny', message: 'User rejected this action.' };
      } catch (error) {
        return {
          behavior: 'deny',
          message: error instanceof Error ? error.message : 'Tool approval failed',
        };
      } finally {
        this._turnWaitedMs += Date.now() - approvalWaitStart;
      }
    }

    if (toolName !== 'AskUserQuestion') {
      return { behavior: 'allow' };
    }

    const question = normalizeAgentQuestion(input, options.toolUseID);
    traceClaude('tool', 'AskUserQuestion requested', {
      toolUseId: options.toolUseID,
      questionCount: question?.questions.length ?? 0,
    });
    if (!question) {
      return {
        behavior: 'deny',
        message: 'AskUserQuestion payload was invalid.',
      };
    }

    const emitQuestion = this._emitQuestion
      ?? (this._live?.onQuestion ? (q: AgentQuestion) => this._live?.onQuestion?.(q) : null);
    if (!emitQuestion) {
      return {
        behavior: 'deny',
        message: 'Question UI is unavailable for this session.',
        interrupt: true,
      };
    }

    const questionWaitStart = Date.now();
    try {
      const answers = await new Promise<Record<string, string>>((resolve, reject) => {
        this._pendingQuestions.set(options.toolUseID, { resolve, reject });

        emitQuestion(question);
        traceClaude('tool', 'AskUserQuestion emitted question', {
          toolUseId: options.toolUseID,
          questionHeaders: question.questions.map((item) => item.header),
        });

        options.signal.addEventListener('abort', () => {
          this._pendingQuestions.delete(options.toolUseID);
          reject(new Error('AskUserQuestion cancelled'));
        }, { once: true });
      });

      return {
        behavior: 'allow',
        updatedInput: {
          ...input,
          answers,
        },
      };
    } catch (error) {
      traceClaude('tool', 'AskUserQuestion failed', {
        toolUseId: options.toolUseID,
        error: error instanceof Error ? error.message : 'AskUserQuestion failed',
      });
      return {
        behavior: 'deny',
        message: error instanceof Error ? error.message : 'AskUserQuestion failed',
        interrupt: true,
      };
    } finally {
      this._turnWaitedMs += Date.now() - questionWaitStart;
    }
  }

  /**
   * Sprint 103 R7 (audit F11): "Modified N files" counts only workspace files.
   * Runtime-internal writes (e.g. `~/.claude/plans/*`) are real Write tool
   * calls but not part of the user's document set.
   *
   * Both the raw and the realpath-resolved workspace roots are accepted:
   * on macOS `/tmp` (and some user dirs) are symlinks, and the model may
   * report either form.
   */
  private _workspaceFilesModified(files: string[] = this._turnFilesModified): string[] {
    // Sprint 155: the one rule every runtime uses (`runtime/turnFiles.ts`).
    return workspaceFilesOnly(files, this._workspacePath);
  }

  private _clearPendingQuestion(message = 'Question cancelled') {
    const pending = Array.from(this._pendingQuestions.values());
    this._pendingQuestions.clear();
    for (const { reject } of pending) {
      reject(new Error(message));
    }
  }

  private _clearPendingPlanApproval(message = 'Plan approval cancelled') {
    const pending = Array.from(this._pendingPlanApprovals.values());
    this._pendingPlanApprovals.clear();
    for (const { reject } of pending) {
      reject(new Error(message));
    }
  }

  private _clearPendingToolApproval(message = 'Tool approval cancelled') {
    const pending = Array.from(this._pendingToolApprovals.values());
    this._pendingToolApprovals.clear();
    for (const { reject } of pending) {
      reject(new Error(message));
    }
  }
}

// ── Shared helpers ──────────────────────────────────────────────────

/**
 * Extended progress callback that can include subagent info
 */
type ExtendedProgressEmitter = (
  type: AgentProgress['type'],
  message: string,
  tool?: string,
  file?: string,
  subagentInfo?: { subagentId?: string; subagentTask?: string; parentToolUseId?: string },
  step?: ToolStep,
) => void;

// Like the pending edits below, overlapping turns keep their tool results separate.
/** Tool uses the person said no to at the approval card (#1230). Tool-use ids are unique, and each is taken once. */
const declinedToolUses = new Set<string>();

export function markDeclinedToolUse(toolUseId: string): void {
  declinedToolUses.add(toolUseId);
}

const pendingSteps = new WeakMap<string[], Map<string, { step: ToolStep; tool: string; parentToolUseId?: string }>>();

/**
 * Sprint 155: a turn's changes waiting for their tool's result, keyed by the
 * turn's own `filesModified` list (so each turn, and the one-shot runner, keep
 * their own), then by `tool_use_id`.
 */
const pendingChanges = new WeakMap<string[], Map<string, string>>();

function pendingChangesOf(filesModified: string[]): Map<string, string> {
  let pending = pendingChanges.get(filesModified);
  if (!pending) {
    pending = new Map();
    pendingChanges.set(filesModified, pending);
  }
  return pending;
}

/**
 * Sprint 155: a change counts only once its tool ran without error. A declined
 * permission (ask mode) and a failed edit both come back as a `tool_result`
 * with `is_error: true` — the bundled CLI (0.3.310) answers a denied tool_use
 * that way, with `toolDenialKind` "user-rejected" — so neither counts.
 */
export function processToolResultMessage(message: SDKMessage, filesModified: string[], emitProgress?: ExtendedProgressEmitter, onFileWritten?: (file: string) => void): void {
  const content = (message.message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return;
  const blocks = content as Array<{ type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown; _meta?: unknown }>;
  // Taken for every result, a step or not (a declined edit has none), before any early return, so the set keeps no id.
  const declinedIds = new Set(blocks.flatMap((block) =>
    block.type === 'tool_result' && block.tool_use_id && declinedToolUses.delete(block.tool_use_id) ? [block.tool_use_id] : []));
  const pending = pendingChanges.get(filesModified);
  const steps = pendingSteps.get(filesModified);
  if (!pending && !steps) return;
  for (const block of blocks) {
    if (block.type !== 'tool_result' || !block.tool_use_id) continue;
    const declined = declinedIds.has(block.tool_use_id);
    const activity = steps?.get(block.tool_use_id);
    if (activity) {
      steps?.delete(block.tool_use_id);
      const { step, tool, parentToolUseId } = activity;
      const update = declined
        ? declinedStep(step)
        : toolStepResult(step, block.content, block.is_error === true, isDocumentReadTool(tool), documentReadReasonOf(block));
      emitProgress?.(parentToolUseId ? 'subagent_progress' : 'tool_use', '', tool, update.path, { parentToolUseId }, update);
    }
    const file = pending?.get(block.tool_use_id);
    if (file === undefined) continue;
    pending?.delete(block.tool_use_id);
    if (block.is_error !== true) {
      filesModified.push(file);
      onFileWritten?.(file);
    }
  }
}

/**
 * Parse assistant message content blocks for tool usage and thinking
 */
export function processAssistantMessage(
  message: SDKMessage,
  filesModified: string[],
  emitProgress: ExtendedProgressEmitter,
  parentToolUseId?: string | null,
  planModeActive = false,
  planFirstRequested = false,
  emitQuestionContext = false,
) {
  const content = message.message?.content;
  if (!Array.isArray(content)) return;

  for (const block of content) {
    // Sprint 155: a change, never a read (Write, Edit, MultiEdit, NotebookEdit).
    // Held by its tool_use id until the tool has run (`processToolResultMessage`).
    if (block.type === 'tool_use') {
      const changed = claudeChangedFile(block.name ?? '', block.input);
      if (changed && block.id) pendingChangesOf(filesModified).set(block.id, changed);
    }
    if (block.type === 'text' && block.text) {
      if (planModeActive && !parentToolUseId) {
        emitProgress('plan_text', block.text);
      } else {
        const snippet = block.text.substring(0, 150);
        emitProgress('thinking', snippet.length < block.text.length ? snippet + '…' : snippet);
        if (emitQuestionContext && !parentToolUseId) {
          emitProgress('text', block.text);
        }
      }
    } else if (block.type === 'tool_use') {
      const input = block.input as {
        file_path?: string;
        filePath?: string;
        path?: string;
        command?: string;
        pattern?: string;
        description?: string;
        prompt?: string;
        subagent_type?: string;
      } | undefined;
      let toolMessage = `Using ${block.name}`;

      if (block.name === 'ExitPlanMode') {
        emitProgress('plan_ready', 'Plan ready for review');
        continue;
      } else if (block.name === 'EnterPlanMode') {
        // Sprint 103 R4: a model-initiated plan phase is surfaced as a
        // first-class labeled event, never a silent ticker line (audit F4/F5).
        if (planFirstRequested) {
          emitProgress('tool_use', 'Entering plan mode');
        } else {
          emitProgress('plan_autonomous', 'Claude chose to plan first');
        }
        continue;
      } else if (block.name === 'Agent' || block.name === 'Task') {
        // Subagent spawned! Emit special event
        const taskDesc = input?.description || input?.prompt?.substring(0, 100) || 'Running subagent';
        const agentType = input?.subagent_type || 'subagent';
        emitProgress(
          'subagent_start',
          taskDesc,
          block.name,
          undefined,
          {
            subagentId: block.id,
            subagentTask: taskDesc,
            parentToolUseId: block.id,
          }
        );
        continue;
      } else if (block.name === 'Write' && input?.file_path) {
        toolMessage = `Writing: ${input.file_path.split('/').pop()}`;
      } else if ((block.name === 'Edit' || block.name === 'MultiEdit') && input?.file_path) {
        toolMessage = `Editing: ${input.file_path.split('/').pop()}`;
      } else if (block.name === 'Read' && input?.file_path) {
        toolMessage = `Reading: ${input.file_path.split('/').pop()}`;
      } else if (block.name === 'Bash' && input?.command) {
        const cmd = input.command.substring(0, 50);
        toolMessage = `Running: ${cmd}${input.command.length > 50 ? '...' : ''}`;
      } else if (block.name === 'Glob' && input?.pattern) {
        toolMessage = `Searching: ${input.pattern}`;
      } else if (block.name === 'Grep' && input?.pattern) {
        toolMessage = `Searching for: ${input.pattern}`;
      }

      let step: ToolStep | undefined;
      if (block.id && block.name) {
        const target = [input?.path, input?.file_path, input?.filePath]
          .find((value) => typeof value === 'string' && value.trim());
        if (isDocumentReadTool(block.name) || block.name === 'Read') {
          step = { id: block.id, kind: 'read', path: target };
        } else if (block.name === 'Glob' || block.name === 'LS') {
          step = { id: block.id, kind: 'folder', path: target, command: typeof input?.pattern === 'string' ? input.pattern : undefined };
        } else if (block.name === 'Bash') {
          step = { id: block.id, kind: 'shell', command: typeof input?.command === 'string' ? input.command : undefined };
        } else {
          // #1322: a file change gets a step too, so a no at the approval card reaches the sidebar as declined.
          const changed = claudeChangedFile(block.name, block.input);
          // A Write to a file that isn't there yet makes it: a no reads "You said no to creating notes.md".
          if (changed) step = { id: block.id, kind: 'edit', path: changed, ...(block.name === 'Write' && path.isAbsolute(changed) && !existsSync(changed) ? { change: 'create' as const } : {}) };
        }
        if (step) {
          const steps = pendingSteps.get(filesModified) ?? new Map();
          steps.set(block.id, { step, tool: block.name, parentToolUseId: parentToolUseId ?? undefined });
          pendingSteps.set(filesModified, steps);
        }
      }

      // If this is a subagent activity (has parent_tool_use_id), tag it
      if (parentToolUseId) {
        emitProgress('subagent_progress', toolMessage, block.name, step?.path ?? input?.file_path, {
          parentToolUseId,
        }, step);
      } else {
        emitProgress('tool_use', toolMessage, block.name, step?.path ?? input?.file_path, undefined, step);
      }
    }
  }
}

function summarizeAssistantMessage(message: SDKMessage): { blocks: Array<Record<string, unknown>> } {
  const content = Array.isArray(message.message?.content) ? message.message?.content : [];
  return {
    blocks: content.map((block) => ({
      type: block.type,
      name: block.name,
      id: block.id,
      textPreview: typeof block.text === 'string' ? block.text.slice(0, 120) : undefined,
    })),
  };
}

function updatePlanModeState(message: SDKMessage, currentState: boolean): boolean {
  const content = message.message?.content;
  if (!Array.isArray(content)) {
    return currentState;
  }

  let nextState = currentState;
  for (const block of content) {
    if (block.type !== 'tool_use') {
      continue;
    }

    if (block.name === 'EnterPlanMode') {
      nextState = true;
    }
  }

  return nextState;
}

/**
 * Process SDK messages that are not assistant messages but provide progress info.
 * This includes tool_progress and task_notification messages for subagent tracking.
 */
function processSystemMessage(
  message: SDKMessage,
  emitProgress: ExtendedProgressEmitter
) {
  // Handle tool_progress messages (elapsed time for long-running tools)
  if (message.type === 'tool_progress') {
    const toolName = message.tool_name || 'Tool';
    const elapsed = message.elapsed_time_seconds || 0;
    const parentId = message.parent_tool_use_id;

    if (parentId) {
      // This is subagent activity
      emitProgress('subagent_progress', `${toolName} running (${elapsed}s)`, toolName, undefined, {
        parentToolUseId: parentId,
      });
    }
  }
  // Task messages (task_started … task_notification) are reduced in
  // backgroundTasks.ts and reach the cards through AgentSession (Sprint 128).
}
