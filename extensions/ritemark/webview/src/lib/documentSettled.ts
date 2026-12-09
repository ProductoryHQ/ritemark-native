/**
 * Sprint 185: wait until the host has this view's last edit.
 *
 * A comment sent the moment it is saved ("Send to Claude now") must not reach the host before the edit that holds
 * it: the host looks the comment up in its own copy of the document and would answer "The document is still saving"
 * or "That comment is no longer in the document". Edits go to the host as they happen (App's `sendDocumentEdit`,
 * one in flight, one queued; each carries the whole document and a rising `clientSequence`). A wait settles once the
 * host accepts the edit that was in flight or queued when the wait began (its sequence, or the next one for a queued
 * edit), or any later one. It does not wait for "nothing in flight": a person who keeps typing after Comment would
 * keep an edit in flight and the send would never go. App feeds the waiters; `sendCommentTask` awaits them.
 */

export type SettleOutcome = 'settled' | 'failed' | 'timeout'

/** The default wait. An edit usually lands in milliseconds; past this the send shows Send's failure card and Retry. */
export const SETTLE_TIMEOUT_MS = 8_000

interface Waiter {
  /** The sequence whose acceptance means the host has the note. */
  target: number
  finish: (outcome: SettleOutcome) => void
}

/** App's side: one per document view. */
export class DocumentSettleWaiters {
  private waiters: Waiter[] = []

  /**
   * `target`: the `clientSequence` of the edit that holds everything typed so far (the one in flight, or the next one
   * when an edit is queued); undefined when nothing is in flight or queued.
   */
  wait(target: number | undefined, timeoutMs = SETTLE_TIMEOUT_MS, timers: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'> = globalThis): Promise<SettleOutcome> {
    if (target === undefined) return Promise.resolve('settled')
    return new Promise((resolve) => {
      let done = false
      const waiter: Waiter = {
        target,
        finish: (outcome) => {
          if (done) return
          done = true
          timers.clearTimeout(timer)
          this.waiters = this.waiters.filter((other) => other !== waiter)
          resolve(outcome)
        },
      }
      const timer = timers.setTimeout(() => waiter.finish('timeout'), timeoutMs)
      this.waiters.push(waiter)
    })
  }

  /**
   * The result of the edit with `clientSequence` arrived. Accepted at or past a waiter's target: the host has its note.
   * Refused or stale at or before it: the queue behind it is dropped, so the target never lands.
   */
  result(clientSequence: number, accepted: boolean): void {
    for (const waiter of [...this.waiters]) {
      if (accepted && clientSequence >= waiter.target) waiter.finish('settled')
      else if (!accepted && clientSequence <= waiter.target) waiter.finish('failed')
    }
  }

  /** The view's document was replaced (a fresh load or a conflict): the host has what it has; nobody waits on it. */
  reset(): void {
    for (const waiter of [...this.waiters]) waiter.finish('settled')
  }
}

let source: (() => Promise<SettleOutcome>) | null = null

/** App says how to wait; null when its view goes away. */
export function provideDocumentSettled(wait: (() => Promise<SettleOutcome>) | null): void {
  source = wait
}

/** Resolves once the host has this view's last edit. Without a document view (a test, an old host) it is settled. */
export function whenDocumentSettled(): Promise<SettleOutcome> {
  return source ? source() : Promise.resolve('settled')
}
