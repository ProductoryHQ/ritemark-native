import type { RoleRunsOn } from '../../../../../src/roles/teamTypes';
import { composerEffortCapability, composerModelItems, type ComposerModelCatalogs } from '../composerModels';
import { EFFORT_LABELS, effortStops } from '../composerWords';
import { defaultCodexModelId, modelDisplayName } from '../modelPresentation';
import { openCodeLabel, resolveAvailableRuntimeModel, type RuntimeModelCatalogs } from '../runtimeAvailability';
import type { AgentId, ModelOption, ThinkingEffort, ThinkingEffortCapability } from '../types';

export function changeRoleRuntime(
  current: RoleRunsOn | undefined,
  runtime: AgentId | undefined,
  modelIds: readonly string[],
): RoleRunsOn | undefined {
  if (!runtime) return undefined;
  if (current?.runtime === runtime) return current;
  const model = current?.model;
  return { runtime, ...(model && modelIds.includes(model) ? { model } : {}) };
}

export function roleDefaultModel(
  runtime: AgentId,
  catalogs: RuntimeModelCatalogs,
  defaultClaudeModel: string,
): string | null {
  return resolveAvailableRuntimeModel(runtime, {
    claude: defaultClaudeModel,
    codex: defaultCodexModelId(catalogs.codex) ?? '',
    opencode: '',
  }, catalogs);
}

/** Match the same catalogue aliases that the role sheet accepts. */
export function roleCatalogModel(runtime: AgentId, model: string | null | undefined, catalogs: ComposerModelCatalogs) {
  const entries = runtime === 'claude-code' ? catalogs.claude : runtime === 'codex' ? catalogs.codex : [];
  return model ? entries.find((entry) => entry.id === model || entry.aliases?.includes(model)) : undefined;
}

export function roleRunsOnSummary(runsOn: RoleRunsOn | undefined, catalogs: ComposerModelCatalogs): string | undefined {
  if (!runsOn) return undefined;
  const { runtime, model, effort } = runsOn;
  const catalogModel = roleCatalogModel(runtime, model, catalogs);
  const modelId = catalogModel?.id ?? model?.replace(/^(opencode|gemini):/, '');
  const label = model && (
    composerModelItems(runtime, catalogs).find((item) => item.value === modelId)?.primary ||
    modelDisplayName(catalogModel, runtime === 'claude-code') ||
    (runtime === 'opencode' ? openCodeLabel(catalogs.opencode, model) : undefined) ||
    model
  );
  const effortLabel = effort && effort !== 'auto' ? EFFORT_LABELS[effort] : undefined;
  return [label, effortLabel].filter(Boolean).join(' · ') || undefined;
}

export function roleEffortField(
  saved: ThinkingEffort | undefined,
  catalogEffort: ModelOption['thinkingEffort'],
  usesLiveEffort: boolean,
  isActiveModel: boolean,
  liveEffort?: ThinkingEffortCapability,
) {
  const capability = (usesLiveEffort && isActiveModel ? liveEffort : undefined) ?? composerEffortCapability(catalogEffort, false);
  const stops = effortStops(capability).filter((stop) => stop !== 'auto');
  const retained = saved && !stops.some((stop) => stop === saved) ? saved : undefined;
  const tip = stops.length ? 'How much the model thinks'
    : !isActiveModel || (usesLiveEffort && !liveEffort)
      ? 'Thinking effort is chosen in a chat on this AI'
      : 'This model chooses its own thinking effort.';
  return { stops, retained, tip };
}
