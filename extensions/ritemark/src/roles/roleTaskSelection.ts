import type { AgentId } from '../agent/types';
import type { ThinkingEffort } from '../runtime/thinkingEffort';
import type { RoleRunsOn } from './teamTypes';

interface TaskRuntimeDefaults {
  findModel(id: string): string | undefined;
  defaultModel(): string | null;
  preferredModel(): string | null;
  effort?: ThinkingEffort;
}

/** Resolve a role's saved choices against the catalog for a host-started task. */
export function roleTaskSelection(runtime: AgentId, runsOn: RoleRunsOn | undefined, defaults: TaskRuntimeDefaults) {
  const role = runsOn?.runtime === runtime ? runsOn : undefined;
  const model = role?.model?.replace(/^(opencode|gemini):/, '');
  const modelId = model ? defaults.findModel(model) ?? defaults.defaultModel() : defaults.preferredModel();
  return { modelId: modelId || null, thinkingEffort: role?.effort ?? defaults.effort ?? 'auto' };
}
