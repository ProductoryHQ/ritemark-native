import { forwardRef, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FailureFeedbackContext } from '../../../../src/feedback/feedbackQuoteSafety';
import { FailureFeedbackLink } from './FailureFeedbackLink';
import { Button } from '../ui/button';
import { Icon, type PhosphorIconName } from '../ui/Icon';
import { TurningMark } from '../ui/turning-mark';
import { Tooltip } from '../ui/tooltip';

export interface RuntimeNoticeAction {
  label: string;
  /** Drawn before the label; a ghost action has none (Sprint 152). */
  icon?: PhosphorIconName;
  onAction: () => void;
  disabled?: boolean;
  spinning?: boolean;
  /** Sprint 139 (#376): every button says what it does, or why it can't be pressed. */
  tooltip: string;
  /**
   * Sprint 152 (the Experience lead's check of #632): `ghost` for an action that is a choice, not the next step,
   * such as Try again while a check still runs beside the message box, whose primary action is Send.
   */
  variant?: 'default' | 'ghost';
}

interface RuntimeNoticeProps {
  title: string;
  message: string;
  /**
   * `checking` (Sprint 152, the Experience lead's check of #632): a check that is taking long, which is work in
   * progress, not an alarm: the kit's turning mark in ink on the quiet chip, read out politely (`role="status"`).
   */
  tone?: 'warning' | 'progress' | 'checking' | 'success' | 'error' | 'info';
  primaryAction?: RuntimeNoticeAction;
  secondaryAction?: RuntimeNoticeAction;
  statusLabel?: string;
  feedback?: boolean;
  feedbackContext?: FailureFeedbackContext;
  actionDetail?: { line: string; action?: RuntimeNoticeAction };
  detail?: string;
}

/** Shared provider/setup notice used by both proactive and failed-turn recovery. */
export function RuntimeNotice({
  title,
  message,
  tone = 'warning',
  primaryAction,
  secondaryAction,
  statusLabel,
  feedback = false,
  feedbackContext,
  actionDetail,
  detail,
}: RuntimeNoticeProps) {
  const visual = {
    info: { icon: 'info' as const, background: 'var(--r-accent-soft)', color: 'var(--r-accent)' },
    warning: { icon: 'warning' as const, background: 'var(--r-warning-soft)', color: 'var(--r-warning)' },
    // Sprint 146: working is ink, not indigo (kit: .spin), on the quiet chip, as the done check is
    progress: { icon: 'circle-notch' as const, background: 'var(--r-done-chip)', color: 'var(--r-ink-strong)' },
    // The icon is not drawn for `checking`: the chip holds the turning mark instead (below)
    checking: { icon: 'circle-notch' as const, background: 'var(--r-done-chip)', color: 'var(--r-ink-strong)' },
    // Sprint 145 (#578): done, in ink on a quiet chip, as "You're all set!" is; green is only the small ready dot.
    // A plain check, not check-circle, so the mark doesn't sit in two outlines (the Experience lead, 31 October).
    // The chip is --r-done-chip: the soft surface in Light (the muted one vanishes on the white card), muted in Dark.
    success: { icon: 'check' as const, background: 'var(--r-done-chip)', color: 'var(--r-ink-strong)' },
    error: { icon: 'warning-circle' as const, background: 'var(--r-error-soft)', color: 'var(--r-error)' },
  }[tone];
  const hasActions = Boolean(primaryAction || secondaryAction);
  const { rowRef, stacked } = useStackedWhenCramped(
    [feedback, secondaryAction?.label, secondaryAction?.icon, primaryAction?.label, primaryAction?.icon].join('|'),
  );

  return (
    <div
      role={tone === 'warning' || tone === 'error' ? 'alert' : 'status'}
      aria-label={title}
      className="overflow-hidden rounded-lg border border-[var(--r-hairline)] bg-[var(--r-surface)] shadow-[0_1px_2px_rgba(30,27,75,0.04)]"
    >
      <div className="flex items-start gap-2.5 px-3 py-2.5">
        <span
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
          style={{ background: visual.background, color: visual.color }}
        >
          {tone === 'checking' ? (
            // The kit's turning mark, as the AI column's starting look draws it (src/views/aiStartingMark.ts): 16, 1.5 of
            // the strong hairline with its top in ink, once a second; still under Reduce motion
            <TurningMark />
          ) : (
            <Icon
              name={visual.icon}
              size={14}
              tone="inherit"
              className={tone === 'progress' ? 'animate-spin' : undefined}
            />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold leading-5 text-[var(--r-ink-strong)]">{title}</div>
          <div className="mt-0.5 text-pretty text-[11px] leading-[1.45] text-[var(--r-ink-muted)]">{message}</div>
          {detail && <div className="mt-0.5 text-[11px] leading-[1.45] text-[var(--r-ink-muted)]">{detail}</div>}
        </div>
      </div>
      {(statusLabel || hasActions || feedback) && (
        <div className="border-t border-[var(--r-hairline)] bg-[var(--r-surface-muted)] px-3 py-2">
          {statusLabel && (
            <div className="flex min-h-8 w-full items-center gap-1.5 pl-[34px] text-xs font-medium text-[var(--r-ink-strong)]" /* working: ink (Sprint 146) */>
              <Icon name="circle-notch" size={12} tone="inherit" className="animate-spin" />
              {statusLabel}
            </div>
          )}
          {(hasActions || feedback) && (
            <RuntimeNoticeActions
              ref={rowRef}
              stacked={stacked}
              title={title}
              message={message}
              feedback={feedback}
              feedbackContext={feedbackContext}
              primaryAction={primaryAction}
              secondaryAction={secondaryAction}
              className={statusLabel ? 'mt-1' : ''}
            />
          )}
          {actionDetail && (
            <div className="mt-1 flex items-center justify-between gap-1">
              <p role="status" className="text-[11px] leading-snug text-[var(--r-ink-muted)]">{actionDetail.line}</p>
              {actionDetail.action && <NoticeButton action={actionDetail.action} kind="secondary" wide={false} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Whether the footer's actions stack: they do when they don't fit on one line (the Experience lead, 18 December 2026).
 * Measured on one line, before paint: a row wider than its footer stacks and remembers the width it needed, and
 * unstacks once the footer is that wide again. New actions are measured afresh.
 */
const useLayoutEffectInPage = typeof document === 'undefined' ? useEffect : useLayoutEffect;

function useStackedWhenCramped(actionsKey: string) {
  const rowRef = useRef<HTMLDivElement>(null);
  const needed = useRef<number | null>(null);
  const [stacked, setStacked] = useState(false);

  useLayoutEffectInPage(() => {
    needed.current = null;
    setStacked(false);
  }, [actionsKey]);

  useLayoutEffectInPage(() => {
    const row = rowRef.current;
    if (!row) return;
    const fit = () => {
      if (!stacked) {
        if (row.scrollWidth > row.clientWidth + 1) {
          needed.current = row.scrollWidth;
          setStacked(true);
        }
      } else if (needed.current !== null && needed.current <= row.clientWidth) {
        setStacked(false);
      }
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [stacked, actionsKey]);

  return { rowRef, stacked };
}

interface RuntimeNoticeActionsProps {
  /** One line: Tell us about this at the left, then the secondary and primary actions at the right. Stacked: the
   * actions the footer's full width, primary first, and Tell us about this last, at the left. */
  stacked: boolean;
  title: string;
  message: string;
  feedback: boolean;
  feedbackContext?: FailureFeedbackContext;
  primaryAction?: RuntimeNoticeAction;
  secondaryAction?: RuntimeNoticeAction;
  className?: string;
}

function NoticeButton({ action, kind, wide }: { action: RuntimeNoticeAction; kind: 'primary' | 'secondary'; wide: boolean }) {
  const variant = kind === 'primary'
    ? action.variant ?? 'default'
    : action.variant === 'ghost' ? 'ghost' : 'secondary';
  return (
    <Tooltip label={action.tooltip} className={wide ? 'w-full' : 'shrink-0'}>
      <Button
        type="button"
        size="sm"
        variant={variant}
        className={wide ? 'w-full' : undefined}
        onClick={action.onAction}
        disabled={action.disabled}
      >
        {action.icon && <Icon name={action.icon} size={12} tone="inherit" className={action.spinning ? 'animate-spin' : undefined} />}
        {action.label}
      </Button>
    </Tooltip>
  );
}

/** The notice footer's actions, on one line or stacked; the shared rule for every notice (exported for its tests). */
export const RuntimeNoticeActions = forwardRef<HTMLDivElement, RuntimeNoticeActionsProps>(function RuntimeNoticeActions(
  { stacked, title, message, feedback, feedbackContext, primaryAction, secondaryAction, className = '' },
  ref,
) {
  const feedbackLink = feedback ? <FailureFeedbackLink title={title} line={message} failure={feedbackContext} /> : null;
  if (stacked) {
    return (
      <div ref={ref} data-notice-actions="stacked" className={`flex w-full flex-col items-stretch gap-1 ${className}`}>
        {primaryAction && <NoticeButton action={primaryAction} kind="primary" wide />}
        {secondaryAction && <NoticeButton action={secondaryAction} kind="secondary" wide />}
        {feedbackLink && <div className="self-start">{feedbackLink}</div>}
      </div>
    );
  }
  return (
    <div ref={ref} data-notice-actions="line" className={`flex w-full flex-nowrap items-center gap-1 ${className}`}>
      {feedbackLink && <div className="mr-2 shrink-0">{feedbackLink}</div>}
      {(primaryAction || secondaryAction) && (
        <div className="ml-auto flex shrink-0 flex-nowrap justify-end gap-1">
          {secondaryAction && <NoticeButton action={secondaryAction} kind="secondary" wide={false} />}
          {primaryAction && <NoticeButton action={primaryAction} kind="primary" wide={false} />}
        </div>
      )}
    </div>
  );
});
