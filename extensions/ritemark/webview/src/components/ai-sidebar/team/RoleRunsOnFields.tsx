import { useId, useMemo, type ReactNode, type Ref } from 'react';
import { isAgentId, RUNTIME_ORDER } from '../../../../../src/runtime/registry';
import type { RoleRunsOn } from '../../../../../src/roles/teamTypes';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select';
import { Tooltip } from '../../ui/tooltip';
import { composerEffortCapability, composerModelItems, type ComposerModelCatalogs } from '../composerModels';
import { EFFORT_LABELS, effortStops } from '../composerWords';
import { RUNTIME_LABELS } from '../runtimeAvailability';
import { useAISidebarStore } from '../store';
import type { AgentId } from '../types';
import { changeRoleRuntime, roleCatalogModel, roleDefaultModel } from './roleRunsOn';

// Radix reserves the empty string for clearing a Select, so defaults use their own item.
const DEFAULT = '__default__';
const OWN_EFFORT = 'This model chooses its own thinking effort.';

function RoleSelect({ label, tip, value, onChange, children, disabled, displayValue, triggerRef }: {
  label: string;
  tip: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
  disabled?: boolean;
  displayValue?: string;
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  const id = useId();
  const trigger = (
    <SelectTrigger
      id={id}
      ref={triggerRef}
      className="mt-1"
    >
      <SelectValue>{displayValue}</SelectValue>
    </SelectTrigger>
  );
  return (
    <div className="min-w-0 max-w-full text-left">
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

export function useRoleModelCatalogs(): ComposerModelCatalogs {
  const claude = useAISidebarStore((s) => s.models);
  const codex = useAISidebarStore((s) => s.codexModels);
  const opencode = useAISidebarStore((s) => s.byokProviderModels);
  const opencodeEnabled = useAISidebarStore((s) => s.opencodeEnabled);
  const gemini = useAISidebarStore((s) => s.geminiModels);
  const acpProviders = useAISidebarStore((s) => s.acpProviders);
  return useMemo(() => ({
    claude, codex, opencode: opencodeEnabled ? opencode : undefined, acpProviders, gemini,
  }), [claude, codex, opencode, opencodeEnabled, acpProviders, gemini]);
}

export function RoleRuntimeSelect({ value, onChange, catalogs, chatAI, compact = false, disabled }: {
  value: RoleRunsOn | undefined;
  onChange: (value: RoleRunsOn | undefined) => void;
  catalogs: ComposerModelCatalogs;
  chatAI?: AgentId;
  compact?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const changeRuntime = (next: string) => {
    const runtime = isAgentId(next) ? next : undefined;
    const ids = runtime && runtime !== value?.runtime ? composerModelItems(runtime, catalogs).map((model) => model.value) : [];
    const alias = runtime ? roleCatalogModel(runtime, value?.model, catalogs) : undefined;
    if (value?.model && alias && ids.includes(alias.id)) ids.push(value.model);
    onChange(changeRoleRuntime(value, runtime, ids));
  };
  return (
    <div className={compact ? 'mt-1 flex items-center gap-1.5 text-[12px] text-[var(--r-ink-muted)]' : 'min-w-0'}>
      <label htmlFor={id} className={compact ? 'shrink-0' : 'block text-[12px] font-medium text-[var(--r-ink-body)]'}>Runs on</label>
      <Select value={value?.runtime ?? DEFAULT} onValueChange={changeRuntime} disabled={disabled}>
        <Tooltip label="The AI this role works on" side="top" asChild>
          <SelectTrigger id={id} className={compact ? 'h-7 w-auto min-w-0 gap-1.5 text-[12px]' : 'mt-1'}><SelectValue /></SelectTrigger>
        </Tooltip>
        <SelectContent className="z-[90]">
          <SelectItem value={DEFAULT}>{chatAI ? `The chat's AI (${RUNTIME_LABELS[chatAI]})` : "The chat's AI"}</SelectItem>
          {RUNTIME_ORDER.map((runtime) => <SelectItem key={runtime} value={runtime}>{RUNTIME_LABELS[runtime]}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

export function RoleRunsOnFields({ value, onChange, modelRef }: {
  value: RoleRunsOn | undefined;
  onChange: (value: RoleRunsOn | undefined) => void;
  modelRef?: Ref<HTMLButtonElement>;
}) {
  const catalogs = useRoleModelCatalogs();
  const defaultClaudeModel = useAISidebarStore((s) => s.defaultClaudeModel);
  const effortEnabled = useAISidebarStore((s) => s.composerThinkingEffortEnabled);
  const runtime = value?.runtime;
  const models = useMemo(() => runtime ? composerModelItems(runtime, catalogs) : [], [runtime, catalogs]);
  const effectiveModelId = runtime ? value?.model ?? roleDefaultModel(runtime, catalogs, defaultClaudeModel) : null;
  const catalogModel = runtime ? roleCatalogModel(runtime, effectiveModelId, catalogs) : undefined;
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

  const aiDefault = runtime ? `${RUNTIME_LABELS[runtime]}'s default` : undefined;

  const modelField = value && (
    <RoleSelect
      label="Model" tip={selectedModel?.primary ?? retainedModel ?? 'The model this role uses'}
      value={selectedModel?.value ?? retainedModel ?? DEFAULT} displayValue={selectedModel?.primary ?? retainedModel ?? aiDefault}
      triggerRef={modelRef}
      onChange={(next) => {
        const model = next === DEFAULT ? undefined : next;
        if (model === value.model) return;
        const effectiveId = model ?? roleDefaultModel(value.runtime, catalogs, defaultClaudeModel);
        const levels = roleCatalogModel(value.runtime, effectiveId, catalogs)?.thinkingEffort?.levels;
        const keepEffort = effectiveId === effectiveModelId || value.effort === 'auto' || (value.effort && levels?.includes(value.effort));
        onChange({ runtime: value.runtime, ...(model ? { model } : {}), ...(keepEffort ? { effort: value.effort } : {}) });
      }}
    >
      <SelectItem value={DEFAULT}>{aiDefault}</SelectItem>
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
    <div className="grid gap-3">
      <RoleRuntimeSelect value={value} onChange={onChange} catalogs={catalogs} />
      {modelField}
      {value && effortEnabled && (
        <RoleSelect
          label="Thinking effort" tip={stops.length ? 'How much the model thinks' : OWN_EFFORT}
          value={effort ?? DEFAULT} disabled={!stops.length}
          onChange={(next) => {
            const effort = stops.find((stop) => stop === next);
            const { runtime, model } = value;
            onChange({ runtime, ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
          }}
        >
          <SelectItem value={DEFAULT}>{aiDefault}</SelectItem>
          {stops.map((stop) => <SelectItem key={stop} value={stop}>{EFFORT_LABELS[stop]}</SelectItem>)}
        </RoleSelect>
      )}
    </div>
  );
}
