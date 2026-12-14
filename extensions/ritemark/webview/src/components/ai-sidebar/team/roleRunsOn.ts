import type { RoleRunsOn } from '../../../../../src/roles/teamTypes';
import { composerModelItems, type ComposerModelCatalogs } from '../composerModels';
import { EFFORT_LABELS } from '../composerWords';
import { defaultCodexModelId, modelDisplayName } from '../modelPresentation';
import { openCodeLabel, resolveAvailableRuntimeModel, RUNTIME_LABELS, type RuntimeModelCatalogs } from '../runtimeAvailability';
import type { AgentId } from '../types';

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
  return [RUNTIME_LABELS[runtime], label, effort && effort !== 'auto' ? EFFORT_LABELS[effort] : undefined]
    .filter(Boolean).join(' · ');
}
