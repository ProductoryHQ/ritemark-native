/**
 * What Settings and the page say to each other about Gemini (Sprint 180 PR 4b). Dependency-free, so the webview may
 * import it; the host's modules (`geminiAuth.ts`, `geminiSetup.ts`) use the same types.
 */

import type { GeminiNotice } from './notice';

export type GeminiSignInState =
  | { state: 'checking' }
  | { state: 'not-installed'; message: string; getAgent?: true }
  | { state: 'refused'; message: string; getAgent?: true }
  | { state: 'signed-out' }
  | { state: 'signing-in' }
  | { state: 'signed-in'; plan?: string }
  | { state: 'cancelled' }
  | { state: 'failed'; message: string };

/** Where Google's agent was found: the Settings path, PATH, Google's install folder, or Ritemark's own copy. */
export type GeminiAgentSource = 'setting' | 'path' | 'known-location' | 'downloaded';

export type GeminiInstall =
  | { state: 'missing'; message: string; settingPath?: string }
  | { state: 'getting'; received?: number; total?: number | null }
  /**
   * A failed Get. `message` is the whole sentence, for a place with no button; `withTryAgain`, when set, is the shorter
   * one a place shows beside its Try again (the Experience lead, 18 December 2026).
   */
  | { state: 'check-failed'; message: string; withTryAgain?: string }
  | { state: 'refused'; message: string; source: GeminiAgentSource; path: string; getAgent?: true }
  | { state: 'installed'; source: GeminiAgentSource; path: string; version: string; update?: string; updateFailed?: 'download' | 'check' };

export interface GeminiSettingsStatus {
  install: GeminiInstall;
  sign: GeminiSignInState;
  /** Whether this agy offers sign-out; null before Ritemark has asked it. */
  canSignOut: boolean | null;
  notice: GeminiNotice;
  noticeAccepted: boolean;
}

/** The page's requests. `gemini:signIn` carries the notice version the person accepted in the dialog. */
export type GeminiAction = 'gemini:refreshStatus' | 'gemini:getAgent' | 'gemini:signIn' | 'gemini:cancelSignIn' | 'gemini:signOut';
