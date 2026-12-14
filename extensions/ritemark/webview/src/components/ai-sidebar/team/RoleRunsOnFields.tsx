import { useId, useMemo, type ReactNode } from 'react';
import { isAgentId, RUNTIME_ORDER } from '../../../../../src/runtime/registry';
import type { RoleRunsOn } from '../../../../../src/roles/teamTypes';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { Tooltip } from '../../ui/tooltip';
import { cn } from '../../../lib/utils';
import { composerEffortCapability, composerModelItems, type ComposerModelCatalogs } from '../composerModels';
import { EFFORT_LABELS, effortStops } from '../composerWords';
import { RUNTIME_LABELS } from '../runtimeAvailability';
import { useAISidebarStore } from '../store';
import type { AgentId } from '../types';
import { changeRoleRuntime, roleDefaultModel } from './roleRunsOn';

// Radix reserves the empty string for clearing a Select, so defaults use their own item.
const DEFAULT = '__default__';
const AI_DEFAULT = "The AI's default";
const OWN_EFFORT = 'This model chooses its own thinking effort.';

function RoleSelect({ label, tip, value, onChange, children, compact, disabled, className, displayValue }: {
  label: string;
  tip: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
  displayValue?: string;
}) {
  const id = useId();
  const trigger = (
    <SelectTrigger
      id={id}
      className={cn('mt-1', compact && 'h-7 w-auto max-w-full gap-0.5 px-1 text-[11px] [&>svg]:ml-0 [&>svg]:size-2.5')}
    >
      <SelectValue>{displayValue}</SelectValue>
    </SelectTrigger>
  );
  return (
    <div className={cn('min-w-0 max-w-full text-left', compact && 'flex-none', className)}>
      <label htmlFor={id} className="block whitespace-nowrap text-[12px] font-medium text-[var(--r-ink-body)]">{label}</label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <Tooltip label={tip} side="top" asChild>
          {disabled ? (
            <span tabIndex={0} aria-label={`${label}: ${tip}`} className="flex w-full max-w-full">
              {trigger}
            </span>
          ) : trigger}
        </Tooltip>
        <SelectContent className="z-[90]">
          {children}
        </SelectContent>
      </Select>
    </div>
  );
}

export function RoleRunsOnFields({ value, onChange, chatAI, compact = false, saving = false }: {
  value: RoleRunsOn | undefined;
  onChange: (value: RoleRunsOn | undefined) => void;
  chatAI?: AgentId;
  compact?: boolean;
  saving?: boolean;
}) {
  const claude = useAISidebarStore((s) => s.models);
  const codex = useAISidebarStore((s) => s.codexModels);
  const opencode = useAISidebarStore((s) => s.byokProviderModels);
  const opencodeEnabled = useAISidebarStore((s) => s.opencodeEnabled);
  const gemini = useAISidebarStore((s) => s.geminiModels);
  const acpProviders = useAISidebarStore((s) => s.acpProviders);
  const defaultClaudeModel = useAISidebarStore((s) => s.defaultClaudeModel);
  const effortEnabled = useAISidebarStore((s) => s.composerThinkingEffortEnabled);
  const catalogs = useMemo<ComposerModelCatalogs>(() => ({
    claude, codex, opencode: opencodeEnabled ? opencode : undefined, acpProviders, gemini,
  }), [claude, codex, opencode, opencodeEnabled, acpProviders, gemini]);
  const runtime = value?.runtime;
  const models = useMemo(() => runtime ? composerModelItems(runtime, catalogs) : [], [runtime, catalogs]);
  const effectiveModelId = runtime ? value?.model ?? roleDefaultModel(runtime, catalogs, defaultClaudeModel) : null;
  const catalogModels = runtime === 'claude-code' ? claude : runtime === 'codex' ? codex : undefined;
  const catalogModel = catalogModels?.find((model) => model.id === effectiveModelId || (effectiveModelId && model.aliases?.includes(effectiveModelId)));
  const selectedModelId = catalogModel?.id ?? value?.model;
  const selectedModel = value?.model ? models.find((model) => model.value === selectedModelId) : undefined;
  const retainedModel = value?.model && !selectedModel ? value.model : undefined;
  const usesLiveEffort = useAISidebarStore((s) => !!runtime && s.runtimeCapabilities[runtime]?.thinkingEffortSource === 'runtime-live');
  const liveEffort = useAISidebarStore((s) => {
    if (!usesLiveEffort || !runtime || !s.activeConversationId) return undefined;
    const pending = s.conversations[s.activeConversationId]?.pendingRuntime;
    if (pending?.runtimeId !== runtime || pending.modelId !== effectiveModelId?.replace(/^(opencode|gemini):/, '')) return undefined;
    return s.thinkingEffortCapabilities[s.activeConversationId]?.[runtime];
  });
  const capability = composerEffortCapability(catalogModel?.thinkingEffort, usesLiveEffort, liveEffort);
  const stops = effortStops(capability).filter((stop) => stop !== 'auto');
  const effort = stops.find((stop) => stop === value?.effort);

  const changeRuntime = (next: string) => {
    const nextRuntime = isAgentId(next) ? next : undefined;
    const ids = nextRuntime && nextRuntime !== runtime ? composerModelItems(nextRuntime, catalogs).map((model) => model.value) : [];
    onChange(changeRoleRuntime(value, nextRuntime, ids));
  };
  const chatLabel = chatAI ? `The chat's AI (${RUNTIME_LABELS[chatAI]})` : "The chat's AI";

  const modelField = value && (
    <RoleSelect
      label="Model" tip={selectedModel?.primary ?? retainedModel ?? 'The model this role uses'}
      value={selectedModel?.value ?? retainedModel ?? DEFAULT} displayValue={selectedModel?.primary ?? retainedModel ?? AI_DEFAULT}
      compact={compact} disabled={saving}
      className={compact ? 'grid basis-full justify-items-center' : undefined}
      onChange={(next) => {
        const model = next === DEFAULT ? undefined : next;
        if (model === value.model) return;
        const effectiveId = model ?? roleDefaultModel(value.runtime, catalogs, defaultClaudeModel);
        const levels = catalogModels?.find((entry) => entry.id === effectiveId)?.thinkingEffort?.levels;
        const keepEffort = effectiveId === effectiveModelId || value.effort === 'auto' || (value.effort && levels?.includes(value.effort));
        onChange({ runtime: value.runtime, ...(model ? { model } : {}), ...(keepEffort ? { effort: value.effort } : {}) });
      }}
    >
      <SelectItem value={DEFAULT}>{AI_DEFAULT}</SelectItem>
      {models.map((model) => (
        <SelectItem className="[overflow-wrap:anywhere]" key={model.value} value={model.value} textValue={model.primary}>
          <span className="block">{model.primary}</span>
          {model.tagline && <span className="block text-[11px] text-[var(--r-ink-muted)]">{model.tagline}</span>}
        </SelectItem>
      ))}
      {retainedModel && <SelectItem className="[overflow-wrap:anywhere]" value={retainedModel} disabled>{retainedModel}</SelectItem>}
    </RoleSelect>
  );

  return (
    <div className={compact ? 'mt-1 flex w-full flex-wrap justify-center gap-x-1.5 gap-y-1' : 'grid gap-3'}>
      <RoleSelect
        label="Runs on" tip="The AI this role works on" value={runtime ?? DEFAULT} onChange={changeRuntime} compact={compact} disabled={saving}
      >
        <SelectItem value={DEFAULT}>{chatLabel}</SelectItem>
        {RUNTIME_ORDER.map((id) => <SelectItem key={id} value={id}>{RUNTIME_LABELS[id]}</SelectItem>)}
      </RoleSelect>
      {!compact && modelField}
      {value && effortEnabled && (
        <RoleSelect
          label="Thinking effort" tip={stops.length ? 'How much the model thinks' : OWN_EFFORT}
          value={effort ?? DEFAULT} compact={compact} disabled={saving || !stops.length}
          onChange={(next) => {
            const effort = stops.find((stop) => stop === next);
            const { runtime, model } = value;
            onChange({ runtime, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
          }}
        >
          <SelectItem value={DEFAULT}>{AI_DEFAULT}</SelectItem>
          {stops.map((stop) => <SelectItem key={stop} value={stop}>{EFFORT_LABELS[stop]}</SelectItem>)}
        </RoleSelect>
      )}
      {compact && modelField}
    </div>
  );
}
