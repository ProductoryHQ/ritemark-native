/**
 * Gemini's row, every state, in the Experience lead's words (Sprint 180 PR 4b).
 *
 * Run: npx tsx webview/src/components/settings/geminiRow.test.ts
 */
import assert from 'node:assert/strict'
import { GEMINI_NOTICE } from '../../../../src/gemini/notice'
import type { GeminiInstall, GeminiSettingsStatus, GeminiSignInState } from '../../../../src/gemini/geminiSettingsTypes'
import { geminiInstalled, geminiSheetCard } from '../ai-sidebar/geminiSheetCard'
import { GEMINI_PLAN_LINE, GEMINI_SIGN_OUT_ELSEWHERE, geminiRow, geminiSignInDue, geminiSourceWords, planName } from './geminiRow'

const installed: GeminiInstall = { state: 'installed', source: 'downloaded', path: '/data/agy/1.5.24/agy', version: '1.5.24' }
const status = (sign: GeminiSignInState, install: GeminiInstall = installed, canSignOut: boolean | null = true): GeminiSettingsStatus =>
  ({ install, sign, canSignOut, notice: GEMINI_NOTICE, noticeAccepted: false })

// The plan's name stays on one line (no-break spaces): "…such as / Google AI Pro.", never "…Google AI / Pro."
assert.equal(GEMINI_PLAN_LINE, 'Any paid plan works, such as Google\u00a0AI\u00a0Pro.')
assert.equal(planName('Google AI Ultra'), 'Google\u00a0AI\u00a0Ultra')

// Still asking
assert.equal(geminiRow(null).checking, true)
assert.equal(geminiRow(status({ state: 'checking' })).checking, true)

// Not installed: Get Google's agent; while getting, disabled; a failed check says so with Try again
const missing = geminiRow(status({ state: 'checking' }, { state: 'missing', message: "Google's agent isn't on this computer yet." }))
assert.equal(missing.line, `Needs Google's agent. ${GEMINI_PLAN_LINE}`)
assert.equal(missing.action?.kind, 'get-agent')
assert.equal(missing.action?.label, "Get Google's agent")
const getting = geminiRow(status({ state: 'checking' }, { state: 'getting' }))
assert.deepEqual(getting.action, { kind: 'getting', label: "Getting Google's agent…" })
const failedCheck = geminiRow(status({ state: 'checking' }, { state: 'check-failed', message: "Google's agent didn't pass Ritemark's check, so it wasn't installed." }))
assert.equal(failedCheck.line, "Google's agent didn't pass Ritemark's check, so it wasn't installed.")
assert.equal(failedCheck.action?.label, 'Try again')
// The Experience lead (18 December 2026): beside Try again, the download line stops at "Check your connection."
const failedDownload = geminiRow(status({ state: 'checking' }, { state: 'check-failed', message: "Google's agent couldn't be downloaded. Check your connection and try again.", withTryAgain: "Google's agent couldn't be downloaded. Check your connection." }))
assert.equal(failedDownload.line, "Google's agent couldn't be downloaded. Check your connection.")
assert.deepEqual(failedDownload.action, { kind: 'retry-get', label: 'Try again', tip: "Downloads Google's agent again, and checks it" })
// A path set in Settings that leads nowhere says so, with Check again (never another copy quietly)
const badPath = geminiRow(status({ state: 'checking' }, { state: 'missing', message: "Google's agent isn't at the path set in Settings.", settingPath: '/opt/agy' }))
assert.equal(badPath.line, "Google's agent isn't at the path set in Settings.")
assert.equal(badPath.action?.kind, 'check-again')
const refusedMessage = "Ritemark can't check the Gemini that Homebrew installed, so it will not start it."
const refused = geminiRow(status({ state: 'refused', message: refusedMessage }, { state: 'refused', message: refusedMessage, source: 'path', path: '/opt/homebrew/bin/agy', getAgent: true }))
assert.equal(refused.line, refusedMessage)
assert.equal(refused.action?.kind, 'get-agent')

// Signed out, and cancelled (no message: cancelling isn't an error)
for (const sign of [{ state: 'signed-out' }, { state: 'cancelled' }] as GeminiSignInState[]) {
  const row = geminiRow(status(sign))
  assert.equal(row.line, `Not signed in. ${GEMINI_PLAN_LINE}`)
  assert.equal(row.note, undefined)
  assert.equal(row.action?.kind, 'sign-in')
}
// Waiting for the browser
const waiting = geminiRow(status({ state: 'signing-in' }))
assert.equal(waiting.line, 'Finish signing in in your browser.')
assert.equal(waiting.action?.label, 'Cancel')
// Signed in: Ready, the plan as the line, Sign out only where agy can
const ready = geminiRow(status({ state: 'signed-in', plan: 'Google AI Pro' }))
assert.deepEqual([ready.ready, ready.line, ready.signOut, ready.action], [true, 'Google\u00a0AI\u00a0Pro', true, null])
assert.equal(geminiRow(status({ state: 'signed-in' })).line, 'Signed in with Google', 'no plan given')
assert.equal(geminiRow(status({ state: 'signed-in', plan: 'Google AI Pro' }, installed, false)).signOut, false, 'no Sign out that does nothing')
assert.equal(geminiRow(status({ state: 'signed-in', plan: 'Google AI Pro' }, installed, null)).signOut, false)
// Update: only Ritemark's own copy carries one
assert.equal(geminiRow(status({ state: 'signed-in', plan: 'Google AI Pro' }, { ...installed, update: '1.6.0' } as GeminiInstall)).update, '1.6.0')
// Failed: the fixed line, the host's one plain sentence under it, Try again
const failed = geminiRow(status({ state: 'failed', message: "Google's agent didn't answer. Check the connection and try again." }))
assert.equal(failed.line, "Sign-in didn't finish.")
assert.equal(failed.note, "Google's agent didn't answer. Check the connection and try again.")
assert.equal(failed.action?.label, 'Try again')
assert.equal(geminiRow(status({ state: 'failed', message: "Sign-in didn't finish." })).note, undefined, 'not said twice')

// Antigravity is named once, where the person must go
assert.match(GEMINI_SIGN_OUT_ELSEWHERE, /^To sign out, open Google's Antigravity app and sign out there\. Ritemark uses the same sign-in\.$/)
for (const words of [missing, getting, failedCheck, waiting, ready, failed].map((row) => row.line + (row.note ?? ''))) {
  assert.ok(!/Antigravity/.test(words), words)
}

// Technical details: where it runs from
assert.deepEqual(geminiSourceWords(status({ state: 'signed-in' })), ["Ritemark's own copy of Google's agent", 'Runs from /data/agy/1.5.24/agy'])
assert.deepEqual(geminiSourceWords(status({ state: 'signed-in' }, { ...installed, source: 'setting', path: '/opt/agy' } as GeminiInstall))[0], 'The path in Settings (ritemark.gemini.agentPath)')
assert.deepEqual(geminiSourceWords(null), [])

// Sprint 180 PR 5: a sign-in a way in asked for (Gemini's signed-out card) waits for the status, then starts only
// from a signed-out row
assert.equal(geminiSignInDue(null), 'wait')
assert.equal(geminiSignInDue(status({ state: 'checking' })), 'wait')
for (const state of ['signed-out', 'cancelled'] as const) assert.equal(geminiSignInDue(status({ state })), 'start', state)
assert.equal(geminiSignInDue(status({ state: 'failed', message: 'x' })), 'start')
assert.equal(geminiSignInDue(status({ state: 'signed-in' })), 'skip')
assert.equal(geminiSignInDue(status({ state: 'signing-in' })), 'skip')
assert.equal(geminiSignInDue(status({ state: 'not-installed', message: 'x' })), 'skip')

// Sprint 180 PR 6 (the Experience lead): a failed Update keeps the row Ready with a second line, and Update reads Try again
{
  const failed = (updateFailed: 'download' | 'check') => geminiRow(status({ state: 'signed-in', plan: 'Google AI Pro' }, { ...installed, source: 'downloaded', update: '1.5.30', updateFailed } as GeminiInstall))
  assert.equal(failed('download').ready, true)
  assert.equal(failed('download').note, "The update didn't download. Gemini keeps working on the current version.")
  assert.equal(failed('check').note, "The update didn't pass Ritemark's check, so it wasn't installed. Gemini keeps working on the current version.")
  assert.equal(failed('check').updateFailed, true)
  assert.equal(geminiRow(status({ state: 'signed-in' }, { ...installed, source: 'downloaded', update: '1.5.30' } as GeminiInstall)).updateFailed, undefined)
}

// Sprint 180 PR 6: Gemini in the AI sheet's "Almost there!" (the Experience lead)
{
  assert.equal(geminiInstalled('needs-auth'), true)
  assert.equal(geminiInstalled('not-installed'), false)
  assert.equal(geminiInstalled('broken'), true)
  assert.equal(geminiSheetCard('broken', refusedMessage)?.line, refusedMessage)
  assert.equal(geminiSheetCard('broken', refusedMessage, true)?.action.label, "Get Google's agent")
  assert.deepEqual(geminiSheetCard('broken', refusedMessage)?.action, { kind: 'open-settings', label: 'Open Gemini settings', tip: 'Opens Settings at Gemini', icon: 'gear' })
  assert.equal(geminiInstalled(undefined), false, 'not asked yet is never installed')
  assert.deepEqual(geminiSheetCard('not-installed', null, true), { heading: 'Set up Gemini', line: "Needs Google's agent. Any paid plan works, such as Google AI Pro.", action: { kind: 'open-settings', label: "Get Google's agent", tip: "Opens Settings at Gemini, to get Google's agent", icon: 'download' } })
  assert.equal(geminiSheetCard('not-installed', 'Path not found')?.action.label, 'Open Gemini settings')
  assert.equal(geminiSheetCard('needs-auth')?.heading, 'Sign in to Gemini')
  assert.equal(geminiSheetCard('needs-auth')?.action.label, 'Sign in with Google')
  assert.deepEqual(geminiSheetCard('auth-in-progress')?.action, { kind: 'cancel', label: 'Cancel', tip: 'Stops waiting for the sign-in' })
  assert.equal(geminiSheetCard('auth-in-progress')?.line, 'Finish signing in in your browser.')
  assert.equal(geminiSheetCard('ready'), null, 'ready: the card goes')
  assert.equal(geminiSheetCard('checking'), null)
}

console.log('geminiRow: all assertions passed')
