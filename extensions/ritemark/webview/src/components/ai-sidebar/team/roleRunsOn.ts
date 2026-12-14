import type { RoleRunsOn } from '../../../../../src/roles/teamTypes';
import { defaultCodexModelId } from '../modelPresentation';
import { resolveAvailableRuntimeModel, type RuntimeModelCatalogs } from '../runtimeAvailability';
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
