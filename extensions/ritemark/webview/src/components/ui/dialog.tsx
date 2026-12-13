/**
 * Dialog Components (shadcn/ui style)
 *
 * Re-exports using Radix UI primitives with Ritemark token styling.
 * Visual standard matches Dictation Settings dialog:
 * - Header row: icon + title + X close button, border-bottom
 * - Content area: scrollable, padding 16px
 * - Footer: border-top, one row with Cancel on the left
 * - Modal: rounded-xl, shadow
 */

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Icon } from './Icon';
import { Tooltip, popupWithTooltipEscape } from './tooltip';
import { Button } from './button';
import { cn } from '../../lib/utils';

const Dialog = popupWithTooltipEscape(DialogPrimitive.Root);

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      // z-80 puts a modal above the app chrome that would otherwise paint over
      // it — ThreadRail and DocumentHeader at z-60, the Comments menu at z-70 —
      // while staying below the popovers at z-90/z-100, which have to remain
      // visible when they open from inside a dialog.
      'fixed inset-0 z-[80] bg-[rgba(30,27,75,0.45)] backdrop-blur-[6px]',
      'data-[state=open]:animate-in data-[state=closed]:animate-out',
      'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
      className
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    /** Classes for the dimmed layer behind the dialog, for a page whose design dims differently. */
    overlayClassName?: string
  }
>(({ className, overlayClassName, children, onOpenAutoFocus, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay className={overlayClassName} />
    <DialogPrimitive.Content
      ref={ref}
      // Focus the dialog itself on open, not its first button (the header X):
      // a focused button opens its tooltip, so "Close" would pop up every time
      // a dialog appears. The dialog's title is announced instead. A dialog
      // that wants a field focused passes its own onOpenAutoFocus.
      onOpenAutoFocus={onOpenAutoFocus ?? ((event) => {
        event.preventDefault();
        (event.currentTarget as HTMLElement | null)?.focus();
      })}
      className={cn(
        'focus:outline-none',
        // Wide host (the editor area): a centred card with breathing room.
        'fixed left-[50%] top-[50%] z-[80] w-[calc(100%-32px)] max-w-[480px] translate-x-[-50%] translate-y-[-50%]',
        'flex flex-col max-h-[80vh]',
        'rounded-lg shadow-ritemark-lg',
        'bg-surface text-ink-strong',
        'border border-hairline',
        // Narrow host (the AI sidebar, typically 280-500px): full bleed. A
        // centred card there spends its scarce width on margins and then
        // clips its own prose. Below 640px the dialog takes the whole
        // viewport, drops its corners and border, and lets DialogBody scroll.
        'max-[640px]:inset-0 max-[640px]:left-0 max-[640px]:top-0',
        'max-[640px]:translate-x-0 max-[640px]:translate-y-0',
        'max-[640px]:h-full max-[640px]:w-full max-[640px]:max-h-none max-[640px]:max-w-none',
        'max-[640px]:rounded-none max-[640px]:border-0',
        'data-[state=open]:animate-in data-[state=closed]:animate-out',
        'data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
        'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
        'data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%]',
        'data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]',
        className
      )}
      {...props}
    >
      {children}
    </DialogPrimitive.Content>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

/** Header row with icon + title + close button. Renders border-bottom separator. */
const DialogHeader = ({
  className,
  icon,
  children,
  onClose,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  icon?: React.ReactNode
  onClose?: () => void
}) => (
  <div
    className={cn(
      'flex items-center justify-between px-5 py-4',
      'border-b border-hairline',
      className
    )}
    {...props}
  >
    <div className="flex items-center gap-2 text-ink-strong">
      {icon}
      {children}
    </div>
    {onClose && (
      <Tooltip label="Close">
        <DialogPrimitive.Close asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close dialog"
            className="text-ink-muted rm-focus-ring"
          >
            <Icon name="x" size={16} />
          </Button>
        </DialogPrimitive.Close>
      </Tooltip>
    )}
  </div>
);
DialogHeader.displayName = 'DialogHeader';

/** Scrollable content area with padding. */
const DialogBody = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('flex-1 overflow-y-auto p-5', className)}
    {...props}
  />
);
DialogBody.displayName = 'DialogBody';

/** Keep actions on one row, with room for a left-aligned Cancel. */
const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      'flex flex-row flex-nowrap items-center justify-end gap-2.5 px-5 py-3.5 max-[320px]:gap-1 max-[320px]:px-3',
      'border-t border-hairline',
      className
    )}
    {...props}
  />
);
DialogFooter.displayName = 'DialogFooter';

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      'text-base font-semibold leading-none',
      'text-ink-strong',
      className
    )}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-sm text-ink-muted', className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

/**
 * A footer's own text Cancel drawn as `<Button variant="ghost" size="sm">` (beside an sm primary): its label lines up
 * with the dialog's text above it, as DialogButton's cancel does. The margin takes back the button's 12 px padding; at
 * 320 px or less the footer's padding is 12, so 4 px brings the label to the body's 20.
 */
const DIALOG_TEXT_CANCEL = '-ml-3 max-[320px]:-ml-1';

const dialogButtonVariants = {
  primary: 'default',
  secondary: 'secondary',
  danger: 'destructive',
  ghost: 'ghost',
  cancel: 'ghost',
} as const;

/**
 * Place Cancel first in the footer so the visual and keyboard orders match. Cancel (and a button marked `start`) sits at
 * the row's left edge; Cancel's label lines up with the dialog's text above it, its hover fill reaching past it.
 * The tooltip is opt-in: give `tip` when it says more than the label. Without one, a tooltip shows the label only
 * while the label is cut short.
 */
const DialogButton = ({
  className,
  variant = 'primary',
  children,
  tip,
  start = false,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> & {
  variant?: keyof typeof dialogButtonVariants
  /** What the button does, when its label alone doesn't say it. */
  tip?: React.ReactNode
  /** Sit at the row's left edge (Cancel always does). */
  start?: boolean
}) => {
  const label = React.useRef<HTMLSpanElement>(null);
  const [cutOpen, setCutOpen] = React.useState(false);
  const isCut = () => {
    const span = label.current;
    return Boolean(span && span.scrollWidth > span.clientWidth);
  };
  return (
    <Tooltip
      label={tip ?? children}
      side="top"
      open={tip ? undefined : cutOpen}
      onOpenChange={tip ? undefined : (next) => setCutOpen(next && isCut())}
      className={cn(
        'min-w-0 max-w-full',
        variant === 'primary' || variant === 'danger' ? 'shrink-0 max-[200px]:shrink' : 'shrink',
        (start || variant === 'cancel') && 'mr-auto',
        // The label on the content edge: the footer's padding plus the button's own, less the button's own
        variant === 'cancel' && '-ml-4 max-[320px]:ml-0'
      )}
    >
      <Button
        variant={dialogButtonVariants[variant]}
        className={cn(
          'h-auto min-w-0 shrink px-4 py-2 text-[13px] max-[320px]:px-2',
          variant === 'cancel' && 'text-ink-body',
          className
        )}
        {...props}
      >
        <span ref={label} className="truncate">{children}</span>
      </Button>
    </Tooltip>
  );
};
DialogButton.displayName = 'DialogButton';

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogButton,
  DIALOG_TEXT_CANCEL,
};
