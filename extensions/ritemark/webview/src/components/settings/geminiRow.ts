/**
 * Gemini's row in Settings ▸ AI accounts, by state (Sprint 180 PR 4b; the Experience lead's design of 4 December 2026,
 * product/design/experience/experiences/settings/README.md, "Gemini's row"). Pure, so every state is tested.
 *
 * The welcome never names Antigravity; here the name appears once, in the Details sheet's sign-out sentence, the only
 * place the person must go to Google's own app.
 */

import type { GeminiSettingsStatus } from '../../../../src/gemini/geminiSettingsTypes'

/** A plan's name kept on one line: it wraps before "Google AI Pro", never inside it (the Experience lead, #1189). */
export function planName(name: string): string {
  return name.replace(/ /g, '\u00a0')
}

/** Matches the welcome's Gemini card. */
export const GEMINI_PLAN_LINE = `Any paid plan works, such as ${planName('Google AI Pro')}.`

/** The sentence the Details sheet shows in place of Sign out, when this agy can't sign out from Ritemark. */
export const GEMINI_SIGN_OUT_ELSEWHERE = "To sign out, open Google's Antigravity app and sign out there. Ritemark uses the same sign-in."

/** The row's one main button (Ready rows carry the Ready mark, Details… and Sign out instead). */
export type GeminiRowAction =
  | { kind: 'get-agent'; label: "Get Google's agent"; tip: string }
  | { kind: 'getting'; label: "Getting Google's agent…" }
  | { kind: 'retry-get'; label: 'Try again'; tip: string }
  | { kind: 'check-again'; label: 'Check again'; tip: string }
  | { kind: 'sign-in'; label: 'Sign in'; tip: string }
  | { kind: 'cancel'; label: 'Cancel'; tip: string }
  | { kind: 'retry-sign-in'; label: 'Try again'; tip: string }
  | null

export interface GeminiRowState {
  /** Still asking: the row reads Checking…, with no action yet. */
  checking: boolean
  line: string
  /** A second line: one plain sentence of why, never a code. */
  note?: string
  ready: boolean
  action: GeminiRowAction
  /** Ready rows: Sign out, when this agy can sign out from Ritemark. */
  signOut: boolean
  /** Ready rows, Ritemark's own copy only: the newer version Google offers. */
  update?: string
  /** Sprint 180 PR 6: the last Update failed, so its button reads Try again (the Experience lead). */
  updateFailed?: true
}

/** Sprint 180 PR 6 (the Experience lead): a failed Update's second line; the working copy stays. */
export const GEMINI_UPDATE_FAILED = {
  download: "The update didn't download. Gemini keeps working on the current version.",
  check: "The update didn't pass Ritemark's check, so it wasn't installed. Gemini keeps working on the current version.",
} as const

const GET: GeminiRowAction = { kind: 'get-agent', label: "Get Google's agent", tip: "Downloads Google's agent from Google, and checks it before it is used" }
const SIGN_IN: GeminiRowAction = { kind: 'sign-in', label: 'Sign in', tip: 'Opens Google’s sign-in in your browser, after a short notice' }

export function geminiRow(status: GeminiSettingsStatus | null): GeminiRowState {
  const base = { checking: false, ready: false, signOut: false }
  if (!status) return { ...base, checking: true, line: '', action: null }
  const { install, sign } = status

  if (install.state === 'getting') return { ...base, line: `Needs Google's agent. ${GEMINI_PLAN_LINE}`, action: { kind: 'getting', label: "Getting Google's agent…" } }
  if (install.state === 'check-failed') {
    return { ...base, line: install.withTryAgain ?? install.message, action: { kind: 'retry-get', label: 'Try again', tip: "Downloads Google's agent again, and checks it" } }
  }
  if (install.state === 'missing') {
    // A path set in Settings that leads nowhere says so; Ritemark doesn't quietly use another copy
    return install.settingPath
      ? { ...base, line: install.message, action: { kind: 'check-again', label: 'Check again', tip: 'Looks for Google’s agent again' } }
      : { ...base, line: `Needs Google's agent. ${GEMINI_PLAN_LINE}`, action: GET }
  }
  if (install.state === 'refused') {
    return { ...base, line: install.message, action: install.getAgent ? GET : { kind: 'check-again', label: 'Check again', tip: 'Checks Google’s agent again' } }
  }

  const update = install.update
  switch (sign.state) {
    case 'checking':
      return { ...base, checking: true, line: '', action: null }
    case 'not-installed':
      return { ...base, line: `Needs Google's agent. ${GEMINI_PLAN_LINE}`, action: GET }
    case 'refused':
      return { ...base, line: sign.message, action: { kind: 'check-again', label: 'Check again', tip: 'Checks Google’s agent again' } }
    case 'signing-in':
      return { ...base, line: 'Finish signing in in your browser.', action: { kind: 'cancel', label: 'Cancel', tip: 'Stops waiting for Google’s sign-in' } }
    case 'signed-in':
      return {
        ...base, ready: true, line: sign.plan ? planName(sign.plan) : 'Signed in with Google', action: null, signOut: status.canSignOut === true,
        ...(update ? { update } : {}),
        ...(update && install.state === 'installed' && install.updateFailed ? { note: GEMINI_UPDATE_FAILED[install.updateFailed], updateFailed: true as const } : {}),
      }
    case 'failed':
      return {
        ...base,
        line: "Sign-in didn't finish.",
        ...(sign.message && sign.message !== "Sign-in didn't finish." ? { note: sign.message } : {}),
        action: { kind: 'retry-sign-in', label: 'Try again', tip: 'Opens Google’s sign-in in your browser again' },
      }
    case 'signed-out':
    case 'cancelled':
      // Cancelling is not an error: back to Not signed in, with no message
      return { ...base, line: `Not signed in. ${GEMINI_PLAN_LINE}`, action: SIGN_IN }
  }
}

/** Where Google's agent runs from, for the Details sheet's Technical details. */
export function geminiSourceWords(status: GeminiSettingsStatus | null): string[] {
  const install = status?.install
  if (!install || (install.state !== 'installed' && install.state !== 'refused')) return []
  const where = install.source === 'downloaded' ? "Ritemark's own copy of Google's agent"
    : install.source === 'setting' ? 'The path in Settings (ritemark.gemini.agentPath)'
    : install.source === 'path' ? "Google's agent on this computer's PATH"
    : "Google's agent where Google's installer put it"
  return [where, `Runs from ${install.path}`]
}

/**
 * Sprint 180 PR 5: whether a sign-in a way in asked for (Gemini's signed-out card) starts now. It waits for Gemini's
 * status, starts only from a signed-out row (the notice first when it is due, as the row's own Sign in), and does
 * nothing when Gemini is signed in, signing in, or has no agent.
 */
export function geminiSignInDue(status: GeminiSettingsStatus | null): 'wait' | 'start' | 'skip' {
  const state = status?.sign.state
  if (!state || state === 'checking') return 'wait'
  return state === 'signed-out' || state === 'cancelled' || state === 'failed' ? 'start' : 'skip'
}
