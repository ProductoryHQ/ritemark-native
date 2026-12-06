import { useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { Icon } from '../ui/Icon';
import { Tooltip } from '../ui/tooltip';
import { barHeight, formatElapsed, pushLevel, QUIET_LEVEL, WAVE_BARS, type RecordBarView } from './recordBar';

const EMPTY_WAVE: number[] = Array.from({ length: WAVE_BARS }, () => 0);

/**
 * #1217: the prompt box's record bar, in place of its bottom row while the microphone listens (the Experience lead's
 * drawing, "The record bar", 6 December 2026). ✕ Cancel on the left, the time, a live waveform across the middle,
 * ■ Stop and ↑ Send. After Stop or Send it reads "Transcribing…" with ✕ still there and Send greyed.
 * Narrow: "Stop" shows at 392 px and wider, the square alone below; the time hides under 260 px; the waveform shrinks
 * first and never below 24 px; one row down to 220 px.
 */
export function PromptRecordBar({
  view,
  subscribeLevel,
  onCancel,
  onStop,
  onSend,
  sendBlocked,
  sending,
  buttonClassName,
}: {
  view: Exclude<RecordBarView, null>;
  subscribeLevel: (listener: (level: number) => void) => () => void;
  onCancel: () => void;
  onStop: () => void;
  onSend: () => void;
  /** Why Send can't go now (offline, the AI isn't ready), or null. */
  sendBlocked: string | null;
  /** Send was pressed: the message goes when the words are in. */
  sending: boolean;
  /** The row's icon-button size, so the bar keeps the row's height. */
  buttonClassName: string;
}) {
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  const [levels, setLevels] = useState<number[]>(EMPTY_WAVE);
  const recording = view === 'recording';

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (!recording) return;
    return subscribeLevel(level => setLevels(current => pushLevel(current, level)));
  }, [recording, subscribeLevel]);

  return (
    <div
      className="flex min-w-0 flex-1 basis-full items-center gap-1.5"
      data-record-bar={view}
      // Esc is Cancel here too, when the keyboard is on one of the bar's buttons (in the box, ChatInput's keys say so)
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onCancel();
      }}
    >
      <Tooltip label="Cancel · Esc" side="top" className="shrink-0">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={`${buttonClassName} shrink-0 text-[var(--r-ink-body)]`}
          aria-label="Cancel"
          onClick={onCancel}
        >
          <Icon name="x" size={14} className="size-3.5" />
        </Button>
      </Tooltip>

      {recording ? (
        <>
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--r-ink-muted)] max-[259px]:hidden" aria-label="Recording time">
            {formatElapsed(now - startedAt)}
          </span>
          {/* The newest level on the right; a narrow bar shows the newest. In silence the bars sink and fade. */}
          <div className="flex h-6 min-w-[24px] flex-1 items-center justify-end gap-0.5 overflow-hidden" aria-hidden="true">
            {levels.map((level, index) => (
              <span
                key={index}
                className="w-0.5 shrink-0 rounded-[1px] bg-[var(--r-accent)] transition-[height,opacity] duration-100"
                style={{ height: barHeight(level), opacity: level < QUIET_LEVEL ? 0.35 : 1 }}
              />
            ))}
          </div>
          <Tooltip label="Stop and edit" side="top" className="shrink-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 gap-[5px] rounded-md bg-[var(--r-surface-soft)] px-2 text-[12px] font-medium text-[var(--r-ink-strong)] hover:bg-[var(--r-surface-muted)] has-[>svg]:px-2 max-[531px]:h-6 max-[391px]:w-6 max-[391px]:px-0 max-[391px]:has-[>svg]:px-0"
              aria-label="Stop"
              onClick={onStop}
            >
              <Icon name="square" size={12} weight="fill" className="size-[11px]" />
              <span className="max-[391px]:hidden">Stop</span>
            </Button>
          </Tooltip>
        </>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] font-medium text-[var(--r-ink-muted)]" role="status">
          <Icon name="circle-notch" size={12} className="size-3 shrink-0 animate-spin motion-reduce:animate-none" />
          <span className="truncate">Transcribing…</span>
        </span>
      )}

      <Tooltip
        label={sendBlocked ?? (recording ? 'Send now · Enter' : sending ? 'Sends when your words are in' : 'Waiting for your last words')}
        side="top"
        className="shrink-0"
      >
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={`${buttonClassName} shrink-0 bg-[var(--r-accent)] text-[var(--r-on-accent)] hover:bg-[var(--r-accent-deep)] hover:text-[var(--r-on-accent)] disabled:bg-[var(--r-surface-soft)] disabled:text-[var(--r-ink-muted)] disabled:opacity-100`}
          aria-label="Send now"
          disabled={!recording || sendBlocked !== null}
          onClick={onSend}
        >
          <Icon name="arrow-up" size={14} className="size-3.5" />
        </Button>
      </Tooltip>
    </div>
  );
}
