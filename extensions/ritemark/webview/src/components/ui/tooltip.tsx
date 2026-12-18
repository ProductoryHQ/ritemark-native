/**
 * A short explanation on hover and keyboard focus (Radix Tooltip, in the
 * workbench hover's look: `TOOLTIP_SURFACE`). Wrap the trigger:
 *
 *   <Tooltip label="Record from the microphone"><Button …/></Tooltip>
 *
 * By default the trigger is a wrapping span: a disabled button receives no pointer
 * events, so the span is what lets a tooltip explain why an action is
 * unavailable, and it works the same around any child. Pass layout classes for
 * the span through `className`.
 *
 * Use it instead of a native `title`, which shows late or not at all in a
 * webview and never on keyboard focus.
 */

import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { createContext, useCallback, useContext, useEffect, useState, type ComponentType, type FocusEvent, type ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { inputMode, type InputMode } from './input-mode';

/**
 * Sprint 142 R9 (#505; audit A4): whether a focus may open a tooltip. Keyboard focus may. A focus that follows a mouse
 * or touch press may not: a button that replaces itself hands the focus to the one that took its place (a task card's
 * Give to becoming Stop), and Radix kept that tooltip open, wherever the pointer went, until the focus moved on. Hover
 * still opens it, and leaving still closes it.
 *
 * Sprint 146 (R3): the page's input mode decides first (`input-mode.ts`). In pointer mode no focus opens a tooltip,
 * whatever Chromium's `:focus-visible` guess, so the focus a menu gives back to its trigger after a mouse pick opens
 * none (2.1 RC3's tooltip). In keyboard mode, `:focus-visible` as before.
 */
export function focusOpensTooltip(target: { matches(selector: string): boolean } | null, mode: InputMode = inputMode()): boolean {
  if (!target || mode === 'pointer') return false;
  try {
    return target.matches(':focus-visible');
  } catch {
    return true; // a browser without :focus-visible keeps today's behaviour
  }
}

/**
 * Sprint 146 (#576; the Experience lead, 31 October, §3): one tooltip look, the workbench hover's. A tooltip is a small
 * floating sheet, so it takes the menus' family in the theme's own colours: the surface with the strong ink, a 1 px
 * hairline and the menus' shadow, with no arrow, its radius (5) and padding (2 and 8) the hover's (measured on a
 * tab's hover, `.monaco-hover.workbench-hover.compact`, which has no arrow either). Light: white with ink words; Dark:
 * the desk's indigo with light words, as the status bar's hover. Its width rule (Sprint 142 merge 2): never wider than the page less its collision
 * padding, so a tooltip in a desk of 152 wraps its words instead of running past the edge. Every Radix tooltip in the
 * webview takes these classes (`ConversationTooltip` too). A tooltip draws above everything, the modals too: `Dialog`'s
 * backdrop is at 9999 and its sheet at 10000, `PropertiesModal`'s at 999 (Codex on #637).
 */
export const TOOLTIP_SURFACE =
  'z-[10001] rounded-[5px] border border-hairline bg-surface px-2 py-0.5 font-ui text-[12px] leading-[1.35] text-ink-strong shadow-md'

function onTriggerFocus(event: FocusEvent<HTMLElement>): void {
  // Radix composes its own handler after this one and skips a prevented event
  if (!focusOpensTooltip(event.target as Element | null)) event.preventDefault();
}

/**
 * Sprint 148 (#636, the Experience lead): `hoverOnly` tooltips never open on focus, keyboard focus included. For
 * controls in a list the arrow keys move through: a tooltip at every step covers the next row.
 */
function onTriggerFocusHoverOnly(event: FocusEvent<HTMLElement>): void {
  event.preventDefault();
}

const POPUP_DISMISS = createContext<(() => void) | null>(null);

type PopupProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
  modal?: boolean;
};

/** Keep the popup's normal dismissal available while a child tooltip is the top Radix layer. */
export function popupWithTooltipEscape(Root: ComponentType<PopupProps>) {
  return function Popup({ open, defaultOpen, onOpenChange, ...props }: PopupProps) {
    const inheritedDismiss = useContext(POPUP_DISMISS);
    const [localOpen, setLocalOpen] = useState(defaultOpen ?? false);
    const shown = open ?? localOpen;
    const change = (next: boolean) => {
      if (open === undefined) setLocalOpen(next);
      onOpenChange?.(next);
    };
    return (
      <POPUP_DISMISS.Provider value={shown ? () => change(false) : inheritedDismiss}>
        <Root {...props} open={shown} onOpenChange={change} />
      </POPUP_DISMISS.Provider>
    );
  };
}

/** Close an open tooltip when the pointer or focus leaves the webview. */
export function useCloseWhenPointerLeavesPage(shown: boolean, change: (open: boolean) => void): void {
  useEffect(() => {
    if (!shown) return;

    // A pointer that jumps out of the webview may never leave the Radix trigger.
    // Listen only while shown, and retain hover between elements inside the page.
    const close = () => change(false);
    const onLeave = (event: MouseEvent) => {
      if (event.relatedTarget === null) close();
    };
    const onVisibilityChange = () => {
      if (document.hidden) close();
    };
    document.addEventListener('mouseout', onLeave);
    document.addEventListener('pointerout', onLeave);
    window.addEventListener('blur', close);
    document.addEventListener('visibilitychange', onVisibilityChange);
    onVisibilityChange();
    return () => {
      document.removeEventListener('mouseout', onLeave);
      document.removeEventListener('pointerout', onLeave);
      window.removeEventListener('blur', close);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [shown, change]);
}

export function Tooltip({
  label,
  side = 'bottom',
  className,
  asChild = false,
  hoverOnly = false,
  suppressed = false,
  open,
  onOpenChange,
  children,
}: {
  label: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
  /** Use a single ref-forwarding child as the trigger when it needs to share a parent with another control. */
  asChild?: boolean;
  /** Open on hover only, never on focus (a list the arrow keys move through). */
  hoverOnly?: boolean;
  /** Kept closed while true (a table's grip being pressed or dragged: the tooltip would cover where it lands). */
  suppressed?: boolean;
  /**
   * Open or closed by its owner instead of by hover and focus, when given (Sprint 169 PR 3: the icon menu's highlight,
   * moved by the arrow keys while the caret stays in its search field). `suppressed` still wins.
   */
  open?: boolean;
  /** Told when the tooltip opens and closes (a slide's unknown icon: its trigger goes once the tooltip has closed, #850). */
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const dismissPopup = useContext(POPUP_DISMISS);
  const [localOpen, setLocalOpen] = useState(false);
  const shown = !suppressed && (open ?? localOpen);
  const change = useCallback((next: boolean) => {
    if (suppressed && next) return;
    if (open === undefined) setLocalOpen(next);
    onOpenChange?.(next);
  }, [open, onOpenChange, suppressed]);

  useEffect(() => {
    if (suppressed) setLocalOpen(false);
  }, [suppressed]);
  useCloseWhenPointerLeavesPage(shown, change);

  return (
    <TooltipPrimitive.Provider delayDuration={300} skipDelayDuration={100}>
      <TooltipPrimitive.Root open={shown} onOpenChange={change}>
        <TooltipPrimitive.Trigger asChild onFocus={hoverOnly ? onTriggerFocusHoverOnly : onTriggerFocus}>
          {asChild ? children : <span className={cn('inline-flex', className)}>{children}</span>}
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            onEscapeKeyDown={() => dismissPopup?.()}
            side={side}
            sideOffset={6}
            collisionPadding={8}
            className={cn(TOOLTIP_SURFACE, 'max-w-[min(240px,calc(100vw_-_16px))]')}
          >
            {label}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
