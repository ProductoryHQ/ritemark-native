/**
 * Sprint 182: when a key press starts hold-to-talk in the prompt box. Only the bare modifier keys themselves, Control
 * with Option/Alt held and nothing else, never AltGr: on Windows AltGr reaches the browser as Ctrl+Alt, and Estonian
 * or German layouts type @, €, { and [ with it (#1183's review). A character typed with Ctrl+Alt is never taken.
 */
export interface HoldKeyEvent {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  getModifierState?: (key: string) => boolean;
}

export function startsHoldToTalk(event: HoldKeyEvent): boolean {
  if (event.key !== 'Control' && event.key !== 'Alt') return false;
  if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return false;
  return event.getModifierState?.('AltGraph') !== true;
}
