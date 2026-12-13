import type { AgentId, AgentInfo } from '../agent/types';
import type { ModelEntry } from '../ai/modelCatalog';
import { findModelEntry } from '../ai/modelCatalog/resolver';
import type { RuntimeCapabilities } from '../runtime/capabilities';
import type { AgentSidebarBootstrapMessage } from './agentSidebarProtocol';
import type { DiscoveredAgent, DiscoveredCommand } from '../agent/discovery';

export interface AgentSidebarBootstrapInput {
  generation: number;
  agenticEnabled: boolean;
  parallelChatsEnabled: boolean;
  durableAgentConversations: boolean;
  composerThinkingEffortEnabled: boolean;
  codexEnabled: boolean;
  opencodeEnabled: boolean;
  selectedAgent: string;
  /** The saved `ritemark.ai.selectedModel`; absent when the user chose none. */
  persistedClaudeModel?: string;
  defaultClaudeModel: string;
  agents: AgentInfo[];
  claudeModels: ModelEntry[];
  codexModels: ModelEntry[];
  byokProviderModels?: Record<string, Array<{ id: string; label: string; description: string }>>;
  hasSeenWelcome: boolean;
  workspacePath?: string;
  claudeSdkVersion: string | null;
  runtimeCapabilities: Record<AgentId, RuntimeCapabilities>;
  /** Sprint 192 (#1233): what each ACP agent said about pictures at `initialize`, in this window; absent = not known yet. */
  takesImages?: Partial<Record<AgentId, boolean>>;
}

export class AgentSidebarBootstrapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentSidebarBootstrapError';
  }
}

export interface LegacyAgentSidebarConfigMessage extends Omit<AgentSidebarBootstrapMessage, 'type'> {
  type: 'agent:config';
  discoveredAgents: DiscoveredAgent[];
  discoveredCommands: DiscoveredCommand[];
}

/**
 * Compatibility projection for a pre-bootstrap webview. Discovery can arrive
 * in a later config update so filesystem scanning never delays model catalogs.
 */
export function buildLegacyAgentSidebarConfig(
  bootstrap: AgentSidebarBootstrapMessage,
  discovery: { agents: DiscoveredAgent[]; commands: DiscoveredCommand[] } = { agents: [], commands: [] },
): LegacyAgentSidebarConfigMessage {
  return {
    ...bootstrap,
    type: 'agent:config',
    discoveredAgents: discovery.agents,
    discoveredCommands: discovery.commands,
  };
}

/**
 * Build the atomic Agent Chat bootstrap from already-available local state.
 * This function is intentionally pure: runtime, credential, network, process,
 * and filesystem work belong to post-bootstrap hydration.
 */
export function buildAgentSidebarBootstrap(input: AgentSidebarBootstrapInput): AgentSidebarBootstrapMessage {
  if (input.claudeModels.length === 0) {
    throw new AgentSidebarBootstrapError('Claude model catalog is empty.');
  }
  if (input.codexEnabled && input.codexModels.length === 0) {
    throw new AgentSidebarBootstrapError("ChatGPT's model list is empty.");
  }
  if (input.agents.length === 0) {
    throw new AgentSidebarBootstrapError('No Agent Chat runtimes are available.');
  }

  const selectedAgent = input.agents.some((agent) => agent.id === input.selectedAgent)
    ? input.selectedAgent as AgentId
    : input.agents[0].id;
  const selectedModel = findModelEntry(input.claudeModels, input.persistedClaudeModel)?.id
    ?? findModelEntry(input.claudeModels, input.defaultClaudeModel)?.id
    ?? input.claudeModels[0].id;

  return {
    type: 'agent:bootstrap',
    generation: input.generation,
    agenticEnabled: input.agenticEnabled,
    parallelChatsEnabled: input.parallelChatsEnabled,
    durableAgentConversations: input.durableAgentConversations,
    composerThinkingEffortEnabled: input.composerThinkingEffortEnabled,
    codexEnabled: input.codexEnabled,
    opencodeEnabled: input.opencodeEnabled,
    selectedAgent,
    selectedModel,
    // Sprint 139 (R4): the catalog's default, which a refused-model card offers.
    defaultClaudeModel: findModelEntry(input.claudeModels, input.defaultClaudeModel)?.id ?? input.claudeModels[0].id,
    agents: input.agents,
    models: input.claudeModels,
    codexModels: input.codexModels,
    byokProviderModels: input.byokProviderModels,
    hasSeenWelcome: input.hasSeenWelcome,
    workspacePath: input.workspacePath,
    claudeSdkVersion: input.claudeSdkVersion,
    runtimeCapabilities: input.runtimeCapabilities,
    ...(input.takesImages && Object.keys(input.takesImages).length > 0 ? { takesImages: { ...input.takesImages } } : {}),
  };
}
