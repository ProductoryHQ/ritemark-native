import { onMessage, type Message } from '../bridge'

/** The host runs one dictation per webview. The toolbar and comment box share it. */
export interface DictationOwner {
  document: boolean
  discarding: boolean
}

let owner: DictationOwner | null = null
/**
 * The document's button went and its host fell silent past the timeout: the busy claim is gone, so other controls can
 * start, but words the host still sends belong to the document until something else claims or the host goes idle.
 */
let lateDocumentWords = false
const listeners = new Set<() => void>()

function setOwner(next: DictationOwner | null): void {
  if (owner === next) return
  owner = next
  listeners.forEach(listener => listener())
}

export function claimDictation(candidate: DictationOwner): boolean {
  if (owner && owner !== candidate) return false
  lateDocumentWords = false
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
  if (owner) return owner.document && !owner.discarding
  return lateDocumentWords
}

export function releaseDictation(candidate: DictationOwner): void {
  if (ownsDictation(candidate)) setOwner(null)
}

/** A host silent this long (no dictation message at all) no longer holds the dictation busy. */
export const RELEASE_TIMEOUT_MS = 10_000

/**
 * The owner unmounted while the host still works: it holds the dictation until the host settles. Every dictation
 * message from the host restarts the timeout, so it measures the host's silence, not how long transcription takes.
 * discard: drop the words still coming (the comment box's cancel); without it, the document still takes them, even
 * after the timeout lets go of the busy claim.
 */
const REAL_TIMERS = {
  setTimeout: (run: () => void, ms: number): unknown => setTimeout(run, ms),
  clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout> | undefined),
}

export function releaseDictationAfter(
  candidate: DictationOwner,
  settled: (message: Message) => boolean,
  { discard = true, timeoutMs = RELEASE_TIMEOUT_MS, timers = REAL_TIMERS }: {
    discard?: boolean
    timeoutMs?: number
    /** Tests pass a fake clock, so the timeout never races a loaded machine (#1417's CI, 21 Dec 2026). */
    timers?: { setTimeout: (run: () => void, ms: number) => unknown; clearTimeout: (handle: unknown) => void }
  } = {},
): void {
  if (discard) candidate.discarding = true
  let timer: unknown
  let stopListening = () => {}
  const done = () => {
    timers.clearTimeout(timer)
    stopListening()
    releaseDictation(candidate)
  }
  const silent = () => {
    const keepsDocumentWords = ownsDictation(candidate) && candidate.document && !candidate.discarding
    releaseDictation(candidate)
    if (!keepsDocumentWords) { stopListening(); return }
    // Release only the busy claim: the document keeps taking this recording's words until the host goes idle
    lateDocumentWords = true
  }
  const arm = () => {
    timers.clearTimeout(timer)
    timer = timers.setTimeout(silent, timeoutMs)
  }
  const unsubscribe = onMessage(message => {
    if (settled(message)) {
      if (lateDocumentWords && owner === null) lateDocumentWords = false
      done()
      return
    }
    if (typeof message.type === 'string' && message.type.startsWith('dictation:')) {
      if (ownsDictation(candidate)) arm()
    }
  })
  stopListening = unsubscribe
  arm()
}
