/**
 * The model's control in the composer (Sprint 182, the Experience lead's "⚡ and ✦ in words", 4 December 2026, for
 * Jarmo's "these two icons next to dropdown are not self evident what they do").
 *
 * One popover: the models, grouped by AI, then a Thinking section with the effort scale the model really has, Auto
 * first. Effort moved in here from its own ✦ control, so it stays beside the model and one glance away (Jarmo,
 * 15 October), and reads as ChatGPT and Claude show thinking: with the model. When it isn't Auto the label says so,
 * "Sonnet 5.5 · High", and the name shortens before the level, so a raised effort shows at every width.
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Tooltip } from '../ui/tooltip';
import { Icon } from '../ui/Icon';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';
import type { ThinkingEffort, ThinkingEffortCapability } from './types';
import { EFFORT_LABELS, effortStops, effortSuffix } from './composerWords';

export interface ModelMenuItem {
  value: string;
  primary: string;
  tagline?: string;
  /** The AI's own default, marked with an asterisk */
  isDefault?: boolean;
  defaultNote?: string;
}

export interface ModelMenuGroup {
  label: string;
  items: ModelMenuItem[];
  /** Shown instead of items when there are none (OpenCode without keys) */
  empty?: ReactNode;
}

export interface ModelMenuEffort {
  capability: ThinkingEffortCapability | null;
  value: ThinkingEffort;
  onChange: (value: ThinkingEffort) => void;
  /** A turn is running: the change applies to the next message */
  running: boolean;
}

interface ModelMenuProps {
  value: string;
  onSelect: (value: string) => void;
  groups: ModelMenuGroup[];
  /** The label at 532 px and wider ("Claude · Sonnet 5.5") and below ("Sonnet 5.5") */
  wideLabel: string;
  narrowLabel: string;
  /** Null when the effort feature is off */
  effort: ModelMenuEffort | null;
  /** The conversation column: the menu stays inside the AI's sheet, never over the chat rail */
  boundary?: HTMLElement | null;
  triggerClassName: string;
  allowFullLabelTruncation?: boolean;
  onEditRoleDefaults?: () => void;
}

export function ModelMenu({ value, onSelect, groups, wideLabel, narrowLabel, effort, boundary, triggerClassName, allowFullLabelTruncation = false, onEditRoleDefaults }: ModelMenuProps) {
  const [open, setOpen] = useState(false);
  const openingRoleSheet = useRef(false);
  const editRoleLabel = "Change the role's default…";
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const suffixRef = useRef<HTMLSpanElement>(null);
  const stops = effort ? effortStops(effort.capability) : [];
  const suffix = effort ? effortSuffix(effort.value, effort.capability) : '';

  // The button's least width: the name at "Son…" (1.75rem), the level, the chevron, the gap and the button's own
  // padding and border. The footer row starts the button at this width and lets it grow to the whole name, so the row
  // wraps only when the name can shorten no further, and the level is never cut (ChatInput's footer row).
  useLayoutEffect(() => {
    const button = triggerRef.current;
    if (!button) return;
    const measure = () => {
      const style = getComputedStyle(button);
      const px = (value: string) => parseFloat(value) || 0;
      const caret = button.querySelector('svg')?.getBoundingClientRect().width ?? 0;
      const labelMin = allowFullLabelTruncation ? 16 : 28 + (suffixRef.current?.getBoundingClientRect().width ?? 0);
      const least = labelMin + caret + px(style.columnGap)
        + px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth);
      button.style.setProperty('--model-min', `${Math.ceil(least)}px`);
    };
    measure();
    // The padding changes at 532 px
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(button);
    return () => observer?.disconnect();
  }, [allowFullLabelTruncation, suffix]);

  const options = (): HTMLButtonElement[] => Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = options();
    if (all.length === 0) return;
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? Math.min(all.length - 1, at + 1)
      : event.key === 'ArrowUp' ? Math.max(0, at - 1)
        : event.key === 'Home' ? 0
          : event.key === 'End' ? all.length - 1
            : null;
    if (next === null) return;
    event.preventDefault();
    all[next]?.focus();
  };

  const onStopsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!effort) return;
    const at = stops.indexOf(effort.value);
    const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? Math.min(stops.length - 1, at + 1)
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? Math.max(0, at - 1)
        : null;
    if (next === null) return;
    event.preventDefault();
    effort.onChange(stops[next]);
    (event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next])?.focus();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* The whole words on hover, when the footer cuts the name ("Son…"); closed while the menu is open */}
      <Tooltip label={`${wideLabel}${suffix}`} side="top" asChild suppressed={open}>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            unstyled
            className={cn(triggerClassName, allowFullLabelTruncation && 'max-[531px]:px-0.5')}
            aria-label={`Model: ${wideLabel}${suffix ? `, thinking ${EFFORT_LABELS[effort!.value]}` : ''}`}
            data-model-value={value}
          >
            {/* leading-none: the label's line box is its own 11 px, so the name sits on the row's centre line with +,
                the chevron and the icons (Jarmo, 4 December 2026: "Text Sonnet 5.5 is not properly middle aligned") */}
            <span className="flex min-w-0 flex-1 items-center overflow-hidden whitespace-nowrap text-left leading-none">
              <span className={`overflow-hidden text-ellipsis ${allowFullLabelTruncation ? 'min-w-0' : 'min-w-[1.75rem]'}`}>
                <span className="max-[531px]:hidden">{wideLabel}</span>
                <span className="hidden max-[531px]:inline">{narrowLabel}</span>
                {allowFullLabelTruncation && suffix && <span className="text-[var(--r-ink-faint)]">{suffix}</span>}
              </span>
              {/* whitespace-pre: the space before "·" is the item's first character, which a flex item would drop */}
              {!allowFullLabelTruncation && suffix && <span ref={suffixRef} className="shrink-0 whitespace-pre text-[var(--r-ink-faint)]">{suffix}</span>}
            </span>
            <Icon name="caret-down" size={12} className="size-2.5 shrink-0 opacity-70" />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={10}
        collisionBoundary={boundary ?? undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const all = options();
          (all.find((option) => option.getAttribute('aria-selected') === 'true') ?? all[0]
            ?? (event.currentTarget as HTMLElement | null)?.querySelector<HTMLButtonElement>('button'))?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!openingRoleSheet.current) return;
          openingRoleSheet.current = false;
          event.preventDefault();
        }}
        className="z-[70] flex max-h-[min(72vh,30rem)] w-[min(18rem,var(--radix-popover-content-available-width))] flex-col rounded-md bg-surface p-1 text-ink-strong shadow-[shadow:0_0_0_1px_var(--r-popover-ring),var(--r-popover-shadow)] focus:outline-none"
      >
        <div
          ref={listRef}
          role="listbox"
          aria-label="Model"
          onKeyDown={onListKeyDown}
          className="min-h-0 flex-1 overflow-y-auto pr-0.5 [scrollbar-width:thin] [scrollbar-color:var(--vscode-scrollbarSlider-background,rgba(120,120,120,0.45))_transparent]"
        >
          {groups.map((group, index) => (
            <div key={group.label} role="group" aria-label={group.label}>
              {index > 0 ? <div className="mx-0.5 my-1 h-px bg-[var(--r-hairline)]" /> : null}
              <div className="px-2 pb-1 pt-1.5 text-[10px] font-semibold text-ink-muted">{group.label}</div>
              {group.items.length > 0 ? group.items.map((item) => {
                const selected = item.value === value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    data-model-value={item.value}
                    onClick={() => {
                      onSelect(item.value);
                      setOpen(false);
                    }}
                    className="relative flex w-full items-start rounded-sm py-1.5 pl-2 pr-7 text-left outline-none hover:bg-accent-soft focus:bg-accent-soft focus:text-accent-deep"
                  >
                    <span className="block w-full">
                      <span className="block text-[13px] font-medium leading-tight text-[var(--r-ink-strong)]">
                        {item.primary}
                        {item.isDefault ? (
                          <>
                            <span aria-hidden="true" className="text-[var(--r-ink-muted)]"> *</span>
                            <span className="sr-only"> ({item.defaultNote})</span>
                          </>
                        ) : null}
                      </span>
                      {item.tagline ? (
                        <span className="mt-0.5 block text-[11px] leading-snug text-[var(--r-ink-muted)]">{item.tagline}</span>
                      ) : null}
                    </span>
                    {selected ? (
                      <span className="absolute right-2 top-2 flex h-3.5 w-3.5 items-center justify-center text-[var(--r-accent)]">
                        <Icon name="check" size={14} />
                      </span>
                    ) : null}
                  </button>
                );
              }) : group.empty}
            </div>
          ))}
        </div>

        {effort && stops.length > 0 ? (
          <div className="shrink-0">
            <div className="mx-0.5 my-1 h-px bg-[var(--r-hairline)]" />
            <div id="composer-thinking-label" className="px-2 pb-1 pt-1.5 text-[10px] font-semibold text-ink-muted">Thinking</div>
            <div className="px-2 pb-2">
              <div
                role="radiogroup"
                aria-labelledby="composer-thinking-label"
                onKeyDown={onStopsKeyDown}
                className="flex flex-wrap gap-0.5 rounded-[7px] bg-[var(--r-surface-muted)] p-0.5"
              >
                {stops.map((stop) => {
                  const on = stop === effort.value;
                  return (
                    <button
                      key={stop}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={on ? 0 : -1}
                      onClick={() => effort.onChange(stop)}
                      className={`h-6 min-w-fit flex-1 rounded-[5px] px-0.5 text-center text-[11px] font-medium leading-6 outline-none focus-visible:ring-1 focus-visible:ring-[var(--vscode-focusBorder)] ${on
                        ? 'bg-[var(--r-surface)] text-[var(--r-ink-strong)] shadow-[0_1px_2px_rgba(30,27,75,0.12)]'
                        : 'text-[var(--r-ink-body)] hover:text-[var(--r-ink-strong)]'}`}
                    >
                      {EFFORT_LABELS[stop]}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-[var(--r-ink-muted)]">
                <span>Faster</span>
                <span>More thorough</span>
              </div>
              <p className="sr-only" aria-live="polite">
                {effort.running ? 'Changes apply to the next message, not the turn already running.' : ''}
              </p>
            </div>
          </div>
        ) : null}
        {onEditRoleDefaults && (
          <div className="shrink-0 border-t border-[var(--r-hairline)] pt-1">
            <Tooltip label={editRoleLabel} side="top">
              <Button
                type="button"
                variant="ghost"
                size="compact"
                className="w-full justify-start px-2 text-[12px] text-[var(--r-ink-body)]"
                onClick={() => {
                  openingRoleSheet.current = true;
                  setOpen(false);
                  onEditRoleDefaults();
                }}
              >
                <span className="truncate">{editRoleLabel}</span>
              </Button>
            </Tooltip>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
