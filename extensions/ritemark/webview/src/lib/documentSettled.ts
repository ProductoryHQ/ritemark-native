/**
 * Sprint 185: wait until the host has this view's last edit.
 *
 * A comment sent the moment it is saved ("Send to Claude now") must not reach the host before the edit that holds
 * it: the host looks the comment up in its own copy of the document and would answer "The document is still saving"
 * or "That comment is no longer in the document". Edits go to the host as they happen (App's `sendDocumentEdit`,
 * one in flight, one queued), so the host has the note once nothing is in flight or queued and the last result was
 * accepted. App feeds the waiters; `sendCommentTask` awaits them before its request.
 */

export type SettleOutcome = 'settled' | 'failed' | 'timeout'

/** The default wait. An edit usually lands in milliseconds; past this the send shows Send's failure card and Retry. */
export const SETTLE_TIMEOUT_MS = 8_000

type Waiter = (outcome: SettleOutcome) => void

/** App's side: one per document view. */
export class DocumentSettleWaiters {
  private waiters: Waiter[] = []

  /** `busy`: an edit is in flight or queued right now. */
  wait(busy: boolean, timeoutMs = SETTLE_TIMEOUT_MS, timers: Pick<typeof globalThis, 'setTimeout' | 'clearTimeout'> = globalThis): Promise<SettleOutcome> {
    if (!busy) return Promise.resolve('settled')
    return new Promise((resolve) => {
      let done = false
      const finish: Waiter = (outcome) => {
        if (done) return
        done = true
        timers.clearTimeout(timer)
        this.waiters = this.waiters.filter((waiter) => waiter !== finish)
        resolve(outcome)
      }
      const timer = timers.setTimeout(() => finish('timeout'), timeoutMs)
      this.waiters.push(finish)
    })
  }

  /** An edit's result arrived. `busy`: another edit went out after it (or is still queued). */
  result(accepted: boolean, busy: boolean): void {
    if (!accepted) return this.release('failed')
    if (!busy) this.release('settled')
  }

  /** The view's document was replaced (a fresh load or a conflict): the host has what it has; nobody waits on it. */
  reset(): void {
    this.release('settled')
  }

  private release(outcome: SettleOutcome): void {
    const waiting = this.waiters
    this.waiters = []
    for (const finish of waiting) finish(outcome)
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
