/**
 * #1217, the prompt box's record bar (the Experience lead's drawing, ritemark-dev product/design/experience/experiences/
 * composer, "The record bar", 6 December 2026). While the microphone listens, the box's bottom row reads
 * ✕ Cancel · 0:12 · waveform · ■ Stop · ↑ Send; after Stop or Send it reads "Transcribing…" until the last words are in.
 * What each button leaves in the box is decided here, so it can be tested without a webview.
 */
import type { DictationState } from '../../hooks/useVoiceDictation';

/** Which bar the row shows: the recording bar, the "Transcribing…" bar, or the normal row (null). */
export type RecordBarView = 'recording' | 'transcribing' | null;

export function recordBarView(state: DictationState): RecordBarView {
  if (state === 'listening' || state === 'processing') return 'recording';
  if (state === 'finishing') return 'transcribing';
  return null;
}

/** The time since recording started, as "0:12" or "12:05". */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** How many levels the waveform keeps: enough bars for the widest side bar; a narrow one shows the newest. */
export const WAVE_BARS = 160;

/** The waveform's levels with the newest at the end. */
export function pushLevel(levels: readonly number[], level: number, max = WAVE_BARS): number[] {
  const next = levels.length >= max ? levels.slice(levels.length - max + 1) : levels.slice();
  next.push(Math.max(0, Math.min(1, level)));
  return next;
}

/** Below this a bar counts as silence: it sinks and fades. */
export const QUIET_LEVEL = 0.08;

/** A bar's height in px for a 0 to 1 level, from 3 px (silence) to 20 px (the drawing's bars). */
export function barHeight(level: number): number {
  return Math.max(3, Math.round(4 + Math.max(0, Math.min(1, level)) * 16));
}

/** How a recording in the prompt box ends: ■ Stop, ↑ Send, ✕ Cancel; null while it runs or when it stopped itself. */
export type RecordBarFinish = 'stop' | 'send' | 'cancel' | null;

/** One recording in the prompt box: the text before it, the words it put in, and whether the person typed meanwhile. */
export interface DictationSession {
  before: string;
  inserted: string[];
  typed: boolean;
  finish: RecordBarFinish;
}

export function startSession(before: string): DictationSession {
  return { before, inserted: [], typed: false, finish: null };
}

/**
 * ✕ Cancel: the box without what this recording added. Text that was there before stays. When the person typed while
 * recording, only the dictated words come out (each the last time it occurs) and the space they joined with.
 */
export function cancelledValue(session: DictationSession, current: string): string {
  if (!session.typed) return session.before;
  let value = current;
  for (let i = session.inserted.length - 1; i >= 0; i--) {
    const spoken = session.inserted[i].trim();
    if (!spoken) continue;
    const at = value.lastIndexOf(spoken);
    if (at < 0) continue;
    let start = at;
    let end = at + spoken.length;
    if (start > 0 && value[start - 1] === ' ') start -= 1;
    else if (value[end] === ' ') end += 1;
    value = value.slice(0, start) + value.slice(end);
  }
  return value;
}

/**
 * What the box does when the microphone settles. After ↑ Send, once the words are in, it sends, once; after ■ Stop (or
 * letting go of Ctrl+Option, or the microphone stopping itself) the cursor goes to the end. A problem, or ✕ Cancel,
 * does neither.
 */
export function finishAction(previous: DictationState, next: DictationState, finish: RecordBarFinish): 'send' | 'cursor-end' | 'none' {
  const wasRunning = previous === 'listening' || previous === 'processing' || previous === 'finishing';
  if (!wasRunning || next !== 'idle' || finish === 'cancel') return 'none';
  return finish === 'send' ? 'send' : 'cursor-end';
}

/**
 * #1238: whether the box takes the keyboard when the record bar shows or turns to "Transcribing…". Started with a
 * click, the focus was on the microphone, which hides with the bar (or on ■ Stop, which goes with "Transcribing…"), so
 * it falls to the page and Esc and Enter do nothing. The box takes it then: when nothing has focus, or the focused
 * element is in the prompt box but no longer drawn. Focus the person put anywhere else stays there.
 */
export function boxTakesFocus(
  active: { getClientRects(): { length: number } } | null,
  body: unknown,
  composer: { contains(node: unknown): boolean } | null,
): boolean {
  if (!active || active === body) return true;
  return !!composer?.contains(active) && active.getClientRects().length === 0;
}
