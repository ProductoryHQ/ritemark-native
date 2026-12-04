/**
 * The notice a person sees before signing in to Gemini (Sprint 180 R9, PR 4). Jarmo's words: approved with the 2.5
 * roadmap deck on 4 December 2026 (its "notice" slide; `decisions/log.md`, 2026-12-04: "The sign-in notice text and
 * the 'Gemini' name were approved with the deck").
 *
 * One sentence of the deck's text is held back. The deck keeps "Ritemark turns it off for you." only if live check E7
 * shows that Ritemark's switch (`agy acp --disable-telemetry`) is Google's own sharing switch, and E7 is still open
 * (`research/live-checks.md`). It returns, with a new version number, once E7 shows it; until then the notice claims
 * nothing about what Ritemark turns off.
 *
 * A change to these words raises `GEMINI_NOTICE_VERSION`, and the notice is shown again before the next sign-in.
 * vscode-free and dependency-free: the webview may bundle it.
 */

/** Where the version a person accepted is kept (the extension's globalState). */
export const GEMINI_NOTICE_STATE_KEY = 'ritemark.gemini.acceptedNotice';

/** Raise when the words change; the person then sees the notice again before signing in. */
export const GEMINI_NOTICE_VERSION = 1;

export interface GeminiNotice {
  version: number;
  title: string;
  paragraphs: readonly string[];
  /** The button that closes the notice without signing in. */
  decline: string;
  /** The button that accepts the notice and starts Google's sign-in. */
  accept: string;
}

export const GEMINI_NOTICE: GeminiNotice = {
  version: GEMINI_NOTICE_VERSION,
  title: 'Sign in to Gemini',
  paragraphs: [
    'Gemini runs through Google’s own Antigravity agent on this computer. You sign in with your Google account, and Google’s terms apply. Google can limit or end this access.',
    'On a personal Google plan, Google may use your chats to improve its products, and people at Google may read them, unless sharing is off.',
    'If your plan allows use past its limit, that use can cost money.',
  ],
  decline: 'Not now',
  accept: 'Sign in with Google',
};

/** Whether the version a person accepted (as stored) is the notice shown today. */
export function noticeAccepted(stored: unknown): boolean {
  return stored === GEMINI_NOTICE_VERSION;
}
