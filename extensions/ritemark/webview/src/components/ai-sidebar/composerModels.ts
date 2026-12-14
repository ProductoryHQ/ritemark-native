import { parseModelDescription } from './modelPresentation';
import type { ModelMenuItem } from './ModelMenu';
import type { AgentId, ModelOption, ThinkingEffortCapability } from './types';
import { OPENCODE_PROVIDERS, type RuntimeModelCatalogs } from './runtimeAvailability';

export interface ComposerModelCatalogs extends RuntimeModelCatalogs {
  gemini: ReadonlyArray<{ value: string; name: string }>;
}

/** OpenCode only offers the models of configured providers, in this order. */
export function composerOpenCodeModels({ opencode, acpProviders }: Pick<RuntimeModelCatalogs, 'opencode' | 'acpProviders'>) {
  return OPENCODE_PROVIDERS.flatMap((provider) =>
    acpProviders[provider] ? (opencode?.[provider] ?? []).map((model) => ({ ...model, id: `${provider}/${model.id}` })) : [],
  );
}

/** The composer's selectable rows, with bare ids for saving or comparing. */
export function composerModelItems(runtime: AgentId, catalogs: ComposerModelCatalogs): ModelMenuItem[] {
  switch (runtime) {
    case 'claude-code':
      return catalogs.claude.filter((model) => !model.hidden).map((model) => describedItem(model, model.isDefault));
    case 'codex':
      return catalogs.codex.map((model) => describedItem(model));
    case 'opencode':
      return composerOpenCodeModels(catalogs).filter((model) => !model.hidden).map((model) => ({
        value: model.id, primary: model.label, ...(model.description ? { tagline: model.description } : {}),
      }));
    case 'gemini':
      return catalogs.gemini.map((model) => ({ value: model.value, primary: model.name }));
  }
}

function describedItem(model: ModelOption, isDefault = false): ModelMenuItem {
  const { versionLine, tagline } = parseModelDescription(model.description);
  const primary = versionLine || model.label;
  return { value: model.id, primary, ...(tagline ? { tagline } : {}), ...(isDefault ? { isDefault, defaultNote: `${primary} — Claude default` } : {}) };
}

export function composerEffortCapability(
  catalogEffort: ModelOption['thinkingEffort'],
  usesLiveEffort: boolean,
  liveEffort?: ThinkingEffortCapability,
): ThinkingEffortCapability | null {
  if (usesLiveEffort) return liveEffort ?? null;
  return {
    selectable: catalogEffort?.levels ?? [],
    ...(catalogEffort?.defaultLevel ? { defaultLevel: catalogEffort.defaultLevel } : {}),
    source: 'model-catalog',
    supportsAppliedValue: false,
  };
}
