import type { AgentId, ModelOption } from './types';
import { modelDisplayName } from './modelPresentation';

export const AI_DISCLOSURE_STORAGE_KEY = 'ritemark.ai-disclosure.acknowledged.v1';

export const AI_INFORMATION_URL = 'https://ritemark.app/en/support/guides/ai-information';
export const RITEMARK_PRIVACY_URL = 'https://ritemark.app/en/privacy/';
export const RITEMARK_TERMS_URL = 'https://ritemark.app/en/terms/';

export type DisclosureRuntimeId = AgentId;

export interface AIIdentity {
  runtimeId: DisclosureRuntimeId;
  runtimeLabel: string;
  providerId: string;
  providerLabel: string;
  modelId: string;
  modelLabel: string;
  providerInformationUrl: string;
}

export interface ResolveAIIdentityInput {
  runtimeId: string;
  pendingModelId?: string;
  claudeModelId?: string;
  codexModelId?: string;
  openCodeModelValue?: string;
  claudeModels?: ModelOption[];
  codexModels?: ModelOption[];
  byokProviderModels?: Record<string, ModelOption[]>;
  /** Sprint 180 PR 6: Gemini's models by agy's names (the model menu's Gemini group). */
  geminiModels?: ReadonlyArray<{ value: string; name: string }>;
}

export interface DisclosureContextInput {
  hasPrompt: boolean;
  hasActiveFile: boolean;
  hasSelection: boolean;
  attachmentCount: number;
  hasBrowserContext: boolean;
  hasConversationContext: boolean;
}

export interface BrowserContextInclusionInput {
  /** The active integrated-browser tab as the host last reported it. */
  context: { url?: string; sharedWithAgent?: boolean } | null;
  /** The selected runtime's `browserContext` capability. */
  runtimeTakesBrowserContext: boolean;
  /** The person removed the browser chip (×) for this turn. */
  removedForTurn: boolean;
}

export interface DisclosureContextRow {
  id: 'prompt' | 'active-file' | 'selection' | 'attachments' | 'browser' | 'tool-results';
  label: string;
  activeNow: boolean;
  detail: string;
}

export interface DisclosureStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const PROVIDERS: Record<string, { label: string; informationUrl: string }> = {
  anthropic: {
    label: 'Anthropic',
    informationUrl: 'https://www.anthropic.com/legal/privacy',
  },
  openai: {
    label: 'OpenAI',
    informationUrl: 'https://openai.com/policies/privacy-policy/',
  },
  google: {
    label: 'Google',
    informationUrl: 'https://policies.google.com/privacy',
  },
  openrouter: {
    label: 'OpenRouter',
    informationUrl: 'https://openrouter.ai/privacy',
  },
};

function modelLabel(models: ModelOption[] | undefined, id: string, preferDescriptionVersion = false): string {
  return modelDisplayName(
    models?.find((model) => model.id === id),
    preferDescriptionVersion,
  ) || id || 'Not selected';
}

function modelIdForRuntime(
  pendingModelId: string | undefined,
  selectedModelId: string | undefined,
  models: ModelOption[] | undefined,
): string {
  if (pendingModelId && models?.some((model) => model.id === pendingModelId)) {
    return pendingModelId;
  }
  return selectedModelId || models?.[0]?.id || '';
}

function providerDetails(providerId: string): { label: string; informationUrl: string } {
  return PROVIDERS[providerId] || {
    label: providerId || 'Not selected',
    informationUrl: 'https://opencode.ai/docs/providers/',
  };
}

/**
 * Resolve the disclosure identity from the same runtime/model values used by
 * the composer. No second model catalogue or runtime-specific UI state.
 */
export function resolveAIIdentity(input: ResolveAIIdentityInput): AIIdentity {
  if (input.runtimeId === 'codex') {
    const modelId = modelIdForRuntime(input.pendingModelId, input.codexModelId, input.codexModels);
    return {
      runtimeId: 'codex',
      runtimeLabel: 'ChatGPT',
      providerId: 'openai',
      providerLabel: PROVIDERS.openai.label,
      modelId,
      modelLabel: modelLabel(input.codexModels, modelId),
      providerInformationUrl: PROVIDERS.openai.informationUrl,
    };
  }

  if (input.runtimeId === 'opencode') {
    const composite = input.openCodeModelValue || (input.pendingModelId ? `opencode:${input.pendingModelId}` : '');
    const providerModel = composite.startsWith('opencode:')
      ? composite.slice('opencode:'.length)
      : composite;
    const slash = providerModel.indexOf('/');
    const providerId = slash >= 0 ? providerModel.slice(0, slash) : '';
    const modelId = slash >= 0 ? providerModel.slice(slash + 1) : providerModel;
    const provider = providerDetails(providerId);
    return {
      runtimeId: 'opencode',
      runtimeLabel: 'OpenCode',
      providerId,
      providerLabel: provider.label,
      modelId,
      modelLabel: modelLabel(input.byokProviderModels?.[providerId], modelId),
      providerInformationUrl: provider.informationUrl,
    };
  }

  if (input.runtimeId === 'gemini') {
    // Sprint 180 PR 6: Gemini, through Google's own agent; the AI Act notice names the AI actually in use
    const modelId = input.pendingModelId?.replace(/^gemini:/, '') || input.geminiModels?.[0]?.value || '';
    return {
      runtimeId: 'gemini',
      runtimeLabel: 'Gemini',
      providerId: 'google',
      providerLabel: PROVIDERS.google.label,
      modelId,
      modelLabel: input.geminiModels?.find((model) => model.value === modelId)?.name ?? modelId,
      providerInformationUrl: PROVIDERS.google.informationUrl,
    };
  }

  const modelId = modelIdForRuntime(input.pendingModelId, input.claudeModelId, input.claudeModels);
  return {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
    providerId: 'anthropic',
    providerLabel: PROVIDERS.anthropic.label,
    modelId,
    modelLabel: modelLabel(input.claudeModels, modelId, true),
    providerInformationUrl: PROVIDERS.anthropic.informationUrl,
  };
}

/**
 * Whether the next turn carries the active browser tab — the one answer behind
 * the Composer's browser chip and the "Shared browser context" row. It follows
 * the host's send gate: a runtime that takes browser context, a tab the person
 * allowed in "Share with Agent?", and not removed for this turn. A declined or
 * still-pending tab shows nothing, because a chip means "this goes with your
 * message" — the host sends nothing about a page that is not shared.
 */
export function includesBrowserContext(input: BrowserContextInclusionInput): boolean {
  return input.runtimeTakesBrowserContext
    && !input.removedForTurn
    && Boolean(input.context?.url)
    && input.context?.sharedWithAgent === true;
}

/**
 * Whether a send tells the host to leave the page out. It does when the chip is
 * not shown, except while the share question waits on the sheet (Sprint 136,
 * Windows round 5): then the host holds the turn for the person's answer and
 * adds the page only after Share, only the page asked about. A page the person
 * took off the message stays off.
 */
export function skipsBrowserContext(input: { chipShown: boolean; removedForTurn: boolean; shareQuestionWaiting: boolean }): boolean {
  return input.removedForTurn || (!input.chipShown && !input.shareQuestionWaiting);
}

/**
 * The detail view always explains every category that can be transmitted. The
 * active marker is intentionally descriptive, not a promise that the provider
 * will receive only these values: an approved agent can read more workspace
 * files or use tools while completing the task.
 */
export function buildDisclosureContextRows(input: DisclosureContextInput): DisclosureContextRow[] {
  return [
    {
      id: 'prompt',
      label: 'Your prompt',
      activeNow: input.hasPrompt,
      detail: 'The instruction you send, plus hidden Ritemark instructions needed to carry it out.',
    },
    {
      id: 'active-file',
      label: 'Active file',
      activeNow: input.hasActiveFile,
      detail: 'The active file path and, when the runtime reads it, relevant file content.',
    },
    {
      id: 'selection',
      label: 'Selected text',
      activeNow: input.hasSelection,
      detail: 'The selected text, its file path, and a short surrounding context window.',
    },
    {
      id: 'attachments',
      label: 'Attachments',
      activeNow: input.attachmentCount > 0,
      detail: 'Files or images you explicitly attach to the turn when the selected runtime supports them.',
    },
    {
      id: 'browser',
      label: 'Shared browser context',
      activeNow: input.hasBrowserContext,
      detail: 'A shared page summary, URL, and optional screenshot when browser context is visible and enabled.',
    },
    {
      id: 'tool-results',
      label: 'Conversation and tool context',
      activeNow: input.hasConversationContext,
      detail: 'Recent messages, cross-runtime handoff context, and results returned by tools used for the task.',
    },
  ];
}

function defaultStorage(): DisclosureStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function shouldShowFirstUseDisclosure(storage: DisclosureStorage | null = defaultStorage()): boolean {
  if (!storage) return true;
  try {
    return storage.getItem(AI_DISCLOSURE_STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

export function acknowledgeFirstUseDisclosure(storage: DisclosureStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(AI_DISCLOSURE_STORAGE_KEY, '1');
  } catch {
    // A blocked storage backend must not make the disclosure unusable.
  }
}
