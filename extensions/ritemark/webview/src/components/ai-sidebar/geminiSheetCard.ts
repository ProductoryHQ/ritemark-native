/**
 * Sprint 180 PR 6: Gemini in the AI sheet's "Almost there!" (the Experience lead, 4 December 2026), from the sheet's
 * readiness of Gemini. Its sign-in and its download live in Settings' Gemini row (Jarmo's notice first), so both
 * buttons open Settings there and start what the row would (the design's fallback); the waiting state cancels here.
 */

/** The readiness states the sheet holds (`RuntimeAvailabilityState`), as far as Gemini's card reads them. */
export type GeminiSheetState = 'checking' | 'not-installed' | 'needs-auth' | 'auth-in-progress' | 'ready' | 'error' | 'broken' | string

export interface GeminiSheetCard {
  heading: string
  line: string
  action: { kind: 'open-settings' | 'cancel'; label: string; tip: string; icon?: 'gear' | 'download' }
}

const PLAN_LINE = 'Any paid plan works, such as Google AI Pro.'

/** Whether Google's agent is on this computer, for the AI ASSISTANTS list ("Installed" or "Not installed"). */
export function geminiInstalled(state: GeminiSheetState | undefined): boolean {
  // Only states that agy's own answer gave: an unknown or not-yet-asked state never reads as installed
  return state === 'needs-auth' || state === 'auth-in-progress' || state === 'ready' || state === 'error' || state === 'broken'
}

/** The button that opens Settings at Gemini's row: Get Google's agent has the download icon, the settings the gear. */
export function geminiAgentSettingsWords(getAgent?: true): { label: string; tip: string; icon: 'gear' | 'download' } {
  return getAgent
    ? { label: "Get Google's agent", tip: "Opens Settings at Gemini, to get Google's agent", icon: 'download' }
    : { label: 'Open Gemini settings', tip: 'Opens Settings at Gemini', icon: 'gear' }
}

/** Gemini's card, or null when there is none to show (ready, or still checking). */
export function geminiSheetCard(state: GeminiSheetState | undefined, detail?: string | null, getAgent?: true): GeminiSheetCard | null {
  switch (state) {
    case 'not-installed':
      return {
        heading: 'Set up Gemini',
        line: getAgent ? `Needs Google's agent. ${PLAN_LINE}` : detail ?? `Needs Google's agent. ${PLAN_LINE}`,
        action: { kind: 'open-settings', ...geminiAgentSettingsWords(getAgent) },
      }
    case 'needs-auth':
    case 'error':
      return {
        heading: 'Sign in to Gemini',
        line: PLAN_LINE,
        action: { kind: 'open-settings', label: 'Sign in with Google', tip: 'Opens Settings at Gemini, to sign in with your Google account' },
      }
    case 'broken':
      return {
        heading: 'Set up Gemini',
        line: detail ?? "Ritemark couldn't use the copy of Google's agent on this computer.",
        action: { kind: 'open-settings', ...geminiAgentSettingsWords(getAgent) },
      }
    case 'auth-in-progress':
      return {
        heading: 'Sign in to Gemini',
        line: 'Finish signing in in your browser.',
        action: { kind: 'cancel', label: 'Cancel', tip: 'Stops waiting for the sign-in' },
      }
    default:
      return null
  }
}
