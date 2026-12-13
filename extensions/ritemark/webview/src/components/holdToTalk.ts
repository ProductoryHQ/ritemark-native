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

/**
 * The prompt box's microphone tooltip while it waits (the Experience lead, Sprint 182 PR 1 and PR 2's point 4): the
 * shortcut in the keys' own names, Option on a Mac and Alt on Windows.
 */
export function speakPromptTooltip(platform: 'darwin' | 'win32' | 'linux'): string {
  return `Speak your prompt (${holdToTalkHint(platform)})`;
}

/** The comment box's microphone tooltip (#1232): the composer's shortcut, written the same way. */
export function dictateCommentTooltip(platform: 'darwin' | 'win32' | 'linux'): string {
  return `Dictate comment (${holdToTalkHint(platform)})`;
}

function holdToTalkHint(platform: 'darwin' | 'win32' | 'linux'): string {
  return `hold Ctrl+${platform === 'darwin' ? 'Option' : 'Alt'}`;
}

export function startsHoldToTalk(event: HoldKeyEvent): boolean {
  if (event.key !== 'Control' && event.key !== 'Alt') return false;
  if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return false;
  return event.getModifierState?.('AltGraph') !== true;
}
