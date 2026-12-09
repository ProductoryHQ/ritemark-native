/**
 * Sprint 185: "Send to Claude now" (Jarmo, 6 December 2026; the Experience lead's "Send at once").
 * The remembered choice, the wait for the host's copy, one send per press, and the composer's line.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chooseSendAtOnce, readSendAtOnceChoice, setSendAtOnceFromHost, SEND_AT_ONCE_SET, SEND_AT_ONCE_VALUE } from './sendAtOnce'
import { DocumentSettleWaiters, whenDocumentSettled, provideDocumentSettled } from '../../lib/documentSettled'
import { sendOnce, waitForHostCopy } from '../MarginCommentRail'
import * as host from '../../../../src/commentTasks/sendAtOnce'

async function main(): Promise<void> {
  // ── The remembered choice ────────────────────────────────────────────────────
  assert.equal(readSendAtOnceChoice(), true, 'ticked by default')
  const sent: Array<[string, Record<string, unknown>]> = []
  chooseSendAtOnce(false, (type, data) => sent.push([type, data]))
  assert.equal(readSendAtOnceChoice(), false, 'an untick holds at once')
  assert.deepEqual(sent, [[SEND_AT_ONCE_SET, { value: false }]], 'and goes to the host to be remembered')
  setSendAtOnceFromHost(undefined)
  assert.equal(readSendAtOnceChoice(), true, 'an old host that sends nothing: ticked')
  setSendAtOnceFromHost(false)
  assert.equal(readSendAtOnceChoice(), false, 'the host says unticked: the next comment opens unticked')
  setSendAtOnceFromHost(true)
  assert.equal(SEND_AT_ONCE_SET, host.SEND_AT_ONCE_SET, 'the webview and the host name the set message alike')
  assert.equal(SEND_AT_ONCE_VALUE, host.SEND_AT_ONCE_VALUE, 'and the value message')

  // ── The host keeps it ────────────────────────────────────────────────────────
  {
    const store = new Map<string, unknown>()
    const state = { get: <T>(key: string) => store.get(key) as T | undefined, update: async (key: string, value: unknown) => { store.set(key, value) } }
    assert.equal(host.readSendAtOnce(state), true, 'nothing stored: ticked')
    const told: unknown[] = []
    const other = { postMessage: async (message: unknown) => { told.push(message); return true } }
    assert.equal(await host.applySendAtOnceSet(state, { type: host.SEND_AT_ONCE_SET, value: false }, [other]), true)
    assert.equal(host.readSendAtOnce(state), false, 'an untick is stored')
    assert.deepEqual(told, [{ type: host.SEND_AT_ONCE_VALUE, value: false }], 'and the other editors are told')
    assert.equal(await host.applySendAtOnceSet(state, { type: host.SEND_AT_ONCE_SET, value: 'no' }, [other]), false, 'a malformed set is dropped')
    assert.equal(host.readSendAtOnce(state), false)
  }

  // ── The wait for the host's copy ─────────────────────────────────────────────
  {
    const waiters = new DocumentSettleWaiters()
    assert.equal(await waiters.wait(undefined), 'settled', 'nothing in flight: the host has it')

    const pending = (promise: Promise<string>) => {
      const seen: { outcome: string | null } = { outcome: null }
      void promise.then((outcome) => { seen.outcome = outcome })
      return seen
    }

    // An edit queued behind the one in flight (sequence 1): the note is in the queued one, sent next as 2
    const first = waiters.wait(2)
    const firstSeen = pending(first)
    waiters.result(1, true)
    await Promise.resolve()
    assert.equal(firstSeen.outcome, null, 'the edit before the note accepted: still waiting')
    waiters.result(2, true)
    assert.equal(await first, 'settled', 'the edit holding the note accepted: the host has the note')

    // Reviewer's nit: the person keeps typing after Comment. Every result then has another edit behind it; the wait
    // still settles once the sequence current when it began is accepted, never a false "still saving".
    const typing = waiters.wait(5)
    const typingSeen = pending(typing)
    waiters.result(4, true)
    await Promise.resolve()
    assert.equal(typingSeen.outcome, null, 'an earlier edit accepted: still waiting')
    waiters.result(5, true) // accepted while 6 is already in flight and 7 queued
    await Promise.resolve()
    assert.equal(typingSeen.outcome, 'settled', 'the starting sequence accepted while typing goes on: settled at once')
    const later = waiters.wait(7)
    waiters.result(6, true)
    waiters.result(8, true) // a coalesced later edit also holds the note
    assert.equal(await later, 'settled', 'a later accepted sequence holds the note too')

    const refused = waiters.wait(3)
    waiters.result(3, false)
    assert.equal(await refused, 'failed', 'a refused edit: the send fails, never goes silently')
    const dropped = waiters.wait(10)
    waiters.result(9, false)
    assert.equal(await dropped, 'failed', 'a refused edit before it drops the queue: the note never lands, the send fails')

    // Running out: a fake clock fires the timeout
    let fire: (() => void) | null = null
    const timers = { setTimeout: ((fn: () => void) => { fire = fn; return 1 }) as unknown as typeof setTimeout, clearTimeout: (() => {}) as typeof clearTimeout }
    const slow = waiters.wait(11, 10, timers)
    ;(fire as unknown as () => void)()
    assert.equal(await slow, 'timeout', 'an edit that never lands runs out')

    const replaced = waiters.wait(12)
    waiters.reset()
    assert.equal(await replaced, 'settled', 'a view that goes away lets its waiters go')

    provideDocumentSettled(null)
    assert.equal(await whenDocumentSettled(), 'settled', 'no document view: nothing to wait for')
  }

  // ── Running out shows Send's own failure card, with Retry ──────────────────
  assert.equal(await waitForHostCopy(async () => 'settled'), null)
  for (const outcome of ['timeout', 'failed'] as const) {
    const state = await waitForHostCopy(async () => outcome)
    assert.ok(state && state.status === 'rejected', `${outcome}: a failure card, not a silent drop`)
    if (state?.status === 'rejected') {
      assert.equal(state.error.code, 'document-not-synced')
      assert.equal(state.error.recovery, 'retry', 'with Retry')
      assert.equal(state.error.retryable, true)
    }
  }

  // ── One press sends once ────────────────────────────────────────────────────
  {
    const inFlight = new Set<string>()
    assert.equal(sendOnce(inFlight, 'c:1'), true, 'the first press sends')
    assert.equal(sendOnce(inFlight, 'c:1'), false, 'a second press while it is on its way does not')
    assert.equal(sendOnce(inFlight, 'c:2'), true, 'another comment sends on its own')
    inFlight.delete('c:1')
    assert.equal(sendOnce(inFlight, 'c:1'), true, 'once answered, a later send (Retry) goes again')
  }

  // ── The composer's line (source contract) ────────────────────────────────────
  {
    const rail = readFileSync(fileURLToPath(new URL('../MarginCommentRail.tsx', import.meta.url)), 'utf-8')
    const slides = readFileSync(fileURLToPath(new URL('../decks/SlideComments.tsx', import.meta.url)), 'utf-8')
    assert.match(rail, /const offersSend = sendable && !!alias/, 'the line shows only while the comment names an AI, and never on a note whose task has run')
    assert.match(rail, /Send to \{who\} now/, 'it names who the @ names')
    // Sprint 186 R8: a role by its name, an AI by its label
    assert.match(rail, /const who = assignee\?\.roleId \? roles\.find\(\(r\) => r\.id === assignee\.roleId\)\?\.name \?\? assignee\.roleId : alias \? ALIAS_LABEL\[alias\] : ''/)
    assert.match(rail, /onSave\(text, offersSend && sendAtOnce\)/, 'Comment sends only when the line shows and is ticked')
    assert.match(rail, /sendable=\{!projection\}/, 'the rail hides it on a note whose task has run')
    assert.match(rail, /if \(sendNow && text\.trim\(\)\) \{\s+setOpenKey\(m\.key\)\s+setPinnedKey\(m\.key\)\s+void sendAtOnce\(m\)/, 'the rail sends after the save, its card kept open for Sending')
    assert.match(rail, /const unsaved = await waitForHostCopy\(settle\)/, 'every send waits for the host to have the comment')
    {
      const send = rail.slice(rail.indexOf('export async function sendCommentTask'), rail.indexOf('export async function waitForHostCopy'))
      const waited = send.indexOf('await waitForHostCopy(settle)')
      const read = send.indexOf('collectDocumentComments(')
      assert.ok(waited > 0 && read > waited, 'the note is read after the wait, so an edit or undo during it is what the AI gets')
    }
    assert.match(slides, /sendable=\{!boxProjection\}/, 'slide comments hide it the same way')
    assert.match(slides, /sendAtOnce\(boxMarker\.key\)/, 'and send after the save the same way')
    assert.doesNotMatch(rail.slice(rail.indexOf('export function ComposeBubble'), rail.indexOf('export type SendState')), />\s*Comment and send/, 'the button stays "Comment"')
  }

  console.log('✓ sendAtOnce: remembered choice, wait for the host, one send per press, the composer line')
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
