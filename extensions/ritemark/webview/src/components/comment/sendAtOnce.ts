/**
 * Sprint 185: "Send to Claude now" in the comment composer (Jarmo, 6 December 2026; the Experience lead's "Send at
 * once"). Ticked by default; one choice for every AI, remembered on this computer. The host keeps it
 * (`src/commentTasks/sendAtOnce.ts`): it arrives in `load` and in `comment-preference/send-at-once-value`, and a
 * tick or untick goes back as `comment-preference/send-at-once`.
 */
import { useSyncExternalStore } from 'react'
import { sendToExtension } from '../../bridge'

export const SEND_AT_ONCE_SET = 'comment-preference/send-at-once'
export const SEND_AT_ONCE_VALUE = 'comment-preference/send-at-once-value'

let ticked = true
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

/** What the host says the choice is. Anything but `false` is ticked. */
export function setSendAtOnceFromHost(value: unknown): void {
  const next = value !== false
  if (next === ticked) return
  ticked = next
  notify()
}

/** The person ticked or unticked the box: kept here at once, and remembered by the host. */
export function chooseSendAtOnce(value: boolean, send: (type: string, data: Record<string, unknown>) => void = sendToExtension): void {
  if (value !== ticked) {
    ticked = value
    notify()
  }
  send(SEND_AT_ONCE_SET, { value })
}

export function readSendAtOnceChoice(): boolean {
  return ticked
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useSendAtOnce(): boolean {
  return useSyncExternalStore(subscribe, readSendAtOnceChoice, readSendAtOnceChoice)
}
