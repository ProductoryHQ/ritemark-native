/**
 * Sprint 185: "Send to Claude now", remembered (Jarmo, 6 December 2026; the Experience lead's "Send at once").
 *
 * One choice for every AI, on this computer, across windows and projects: the extension's `globalState`, true until
 * the person unticks. The editor's `load` message carries it; a tick or untick comes back as one message, is stored
 * and goes to every other editor in this window. Another window's editors read it again when their tab is shown,
 * so the next comment opens as the person left it.
 */

export const SEND_AT_ONCE_STATE_KEY = 'ritemark.comments.sendAtOnce';

/** From the webview: the person ticked or unticked the box. */
export const SEND_AT_ONCE_SET = 'comment-preference/send-at-once';
/** To the webview: the remembered choice. */
export const SEND_AT_ONCE_VALUE = 'comment-preference/send-at-once-value';

export interface SendAtOnceState {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

/** The remembered choice: ticked unless the person unticked it. Anything but `false` reads as ticked. */
export function readSendAtOnce(state: SendAtOnceState): boolean {
  return state.get<unknown>(SEND_AT_ONCE_STATE_KEY) !== false;
}

/** The value a set message carries, or null when the message isn't one. */
export function decodeSendAtOnceSet(message: unknown): boolean | null {
  if (!message || typeof message !== 'object') return null;
  const { type, value } = message as { type?: unknown; value?: unknown };
  if (type !== SEND_AT_ONCE_SET || typeof value !== 'boolean') return null;
  return value;
}

export function sendAtOnceMessage(value: boolean): { type: typeof SEND_AT_ONCE_VALUE; value: boolean } {
  return { type: SEND_AT_ONCE_VALUE, value };
}

/**
 * Store a tick or untick and tell the other editors. Returns false for a message that isn't a valid set, which the
 * caller then drops.
 */
export async function applySendAtOnceSet(
  state: SendAtOnceState,
  message: unknown,
  others: Iterable<{ postMessage(message: unknown): Thenable<boolean> | Promise<boolean> }>,
): Promise<boolean> {
  const value = decodeSendAtOnceSet(message);
  if (value === null) return false;
  await state.update(SEND_AT_ONCE_STATE_KEY, value);
  for (const webview of others) void webview.postMessage(sendAtOnceMessage(value));
  return true;
}
