import { onMessage, type Message } from '../bridge'

/** The host runs one dictation per webview. The toolbar and comment box share it. */
export interface DictationOwner {
  document: boolean
  discarding: boolean
}

let owner: DictationOwner | null = null
const listeners = new Set<() => void>()

function setOwner(next: DictationOwner | null): void {
  if (owner === next) return
  owner = next
  listeners.forEach(listener => listener())
}

export function claimDictation(candidate: DictationOwner): boolean {
  if (owner && owner !== candidate) return false
  setOwner(candidate)
  return true
}

export function ownsDictation(candidate: DictationOwner): boolean {
  return owner === candidate
}

/** True while another control holds this webview's one dictation (#1232: the comment box's mic waits, and says why). */
export function heldElsewhere(candidate: DictationOwner): boolean {
  return owner !== null && owner !== candidate
}

/** For useSyncExternalStore: called whenever the owner changes. */
export function subscribeDictationOwner(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function dictationTargetsDocument(): boolean {
  return owner?.document === true && !owner.discarding
}

export function releaseDictation(candidate: DictationOwner): void {
  if (ownsDictation(candidate)) setOwner(null)
}

/** A host that never answers must not hold the dictation for good: the owner goes after this long anyway. */
export const RELEASE_TIMEOUT_MS = 10_000

/**
 * The owner unmounted while the host still works: it holds the dictation until the host settles (or the timeout).
 * discard: drop the words still coming (the comment box's cancel); without it, the document still takes them.
 */
export function releaseDictationAfter(
  candidate: DictationOwner,
  settled: (message: Message) => boolean,
  { discard = true, timeoutMs = RELEASE_TIMEOUT_MS }: { discard?: boolean; timeoutMs?: number } = {},
): void {
  if (discard) candidate.discarding = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const done = () => {
    clearTimeout(timer)
    unsubscribe()
    releaseDictation(candidate)
  }
  const unsubscribe = onMessage(message => { if (settled(message)) done() })
  timer = setTimeout(done, timeoutMs)
}
