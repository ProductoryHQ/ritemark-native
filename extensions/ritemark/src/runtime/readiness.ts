/**
 * One answer to "signed in?" and "ready?" for every runtime (Sprint 181, PR 1).
 *
 * Each runtime's own report (Claude's `SetupStatus`, ChatGPT's `CodexSidebarStatus`, OpenCode's key flags and model
 * lists) becomes one `Readiness`: the availability state the whole app already uses (Sprint 117, D12), plus how the
 * AI is connected. Each adapter answers through `AgentRuntime.readiness()`; `availability.ts`'s
 * `deriveRuntimeAvailabilities` calls the same three functions, so the host and the AI's sheet share one rule.
 *
 * Dependency-free apart from type-only imports, like `availability.ts`: the webview may bundle it.
 */

import type {
  AcpProviderAvailabilityFlags,
  ClaudeSetupStatusLike,
  CodexStatusLike,
  RuntimeAvailability,
  RuntimeAvailabilityState,
} from './availability';

/**
 * How the AI is connected: `plan` is a sign-in with the person's Claude.ai or ChatGPT account, `api-key` a provider
 * key saved in Ritemark (Claude's Anthropic key, ChatGPT's OpenAI key, OpenCode's keys). Null when nothing is known.
 */
export type ReadinessHow = 'plan' | 'api-key' | null;

export interface Readiness extends RuntimeAvailability {
  how: ReadinessHow;
}

/** Claude's report, with how it signed in when the check knows it (`SetupStatus.authMethod`). */
export interface ClaudeReadinessInput extends ClaudeSetupStatusLike {
  authMethod?: 'claude-oauth' | 'api-key' | null;
}

/** ChatGPT's report, with how it signed in when Codex says (`CodexSidebarStatus.authMethod`). */
export interface CodexReadinessInput extends CodexStatusLike {
  authMethod?: 'apiKey' | 'chatgpt' | null;
}

export interface OpenCodeReadinessInput {
  enabled: boolean;
  /** Which provider keys are saved (booleans only, never a key). */
  providers: AcpProviderAvailabilityFlags;
  /** The models each provider's key gives, from the model catalog. */
  providerModels?: Record<string, readonly { id: string }[]>;
}

const ACP_PROVIDER_KEYS = ['google', 'openai', 'anthropic', 'openrouter'] as const;

function readiness(state: RuntimeAvailabilityState, detail: string | null, how: ReadinessHow): Readiness {
  return { state, usable: state === 'ready', detail, how };
}

function claudeHow(method: ClaudeReadinessInput['authMethod']): ReadinessHow {
  if (method === 'claude-oauth') return 'plan';
  if (method === 'api-key') return 'api-key';
  return null;
}

function codexHow(method: CodexReadinessInput['authMethod']): ReadinessHow {
  if (method === 'chatgpt') return 'plan';
  if (method === 'apiKey') return 'api-key';
  return null;
}

/** Claude's answer; no report yet reads as checking. */
export function readinessOfClaude(status: ClaudeReadinessInput | null): Readiness {
  if (!status) return readiness('checking', null, null);
  const how = claudeHow(status.authMethod);
  switch (status.state) {
    case 'ready': return readiness('ready', null, how);
    case 'needs-auth': return readiness('needs-auth', status.error, how);
    case 'auth-in-progress': return readiness('auth-in-progress', null, how);
    case 'not-installed': return readiness('not-installed', status.error, how);
    case 'broken-install': return readiness('broken', status.error, how);
  }
}

/** ChatGPT's answer. */
export function readinessOfCodex(status: CodexReadinessInput): Readiness {
  const how = codexHow(status.authMethod);
  switch (status.state) {
    case 'ready': return readiness('ready', null, how);
    case 'needs-auth': return readiness('needs-auth', status.error, how);
    case 'auth-in-progress': return readiness('auth-in-progress', null, how);
    case 'broken-install': return readiness('broken', status.error, how);
    case 'disabled': return readiness('disabled', null, how);
    case 'checking': return readiness('checking', null, how);
  }
}

/** OpenCode's answer: ready once a saved key gives at least one model. */
export function readinessOfOpenCode(input: OpenCodeReadinessInput): Readiness {
  if (!input.enabled) return readiness('disabled', null, null);
  const configured = ACP_PROVIDER_KEYS.some((provider) => input.providers[provider] === true);
  if (!configured) return readiness('needs-configuration', null, null);
  const hasConfiguredModel = ACP_PROVIDER_KEYS.some((provider) => (
    input.providers[provider] === true
    && (input.providerModels?.[provider]?.length ?? 0) > 0
  ));
  return readiness(hasConfiguredModel ? 'ready' : 'needs-configuration', null, 'api-key');
}

/** A read that failed: never usable, its message kept (as `UnifiedViewProvider.runtimeAvailability` did). */
export function readinessOfFailedRead(error: unknown): Readiness {
  return readiness('error', error instanceof Error ? error.message : String(error), null);
}

/**
 * Whether two answers say the same thing to a person: state, how, the detail shown and Gemini’s Get action. Diagnostics and versions
 * don't count (#747).
 */
export function sameReadiness(a: Readiness, b: Readiness): boolean {
  return a.state === b.state && a.usable === b.usable && a.how === b.how && a.detail === b.detail && a.getAgent === b.getAgent;
}

/** The availability part alone, for the places that pass a `RuntimeAvailability` on unchanged. */
export function availabilityOf(answer: Readiness): RuntimeAvailability {
  return { state: answer.state, usable: answer.usable, detail: answer.detail, ...(answer.getAgent ? { getAgent: true as const } : {}) };
}
