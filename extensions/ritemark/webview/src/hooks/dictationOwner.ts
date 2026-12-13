import { onMessage, type Message } from '../bridge'

/** The host runs one dictation per webview. The toolbar and comment box share it. */
export interface DictationOwner {
  document: boolean
  discarding: boolean
}

let owner: DictationOwner | null = null

export function claimDictation(candidate: DictationOwner): boolean {
  if (owner && owner !== candidate) return false
  owner = candidate
  return true
}

export function ownsDictation(candidate: DictationOwner): boolean {
  return owner === candidate
}

export function dictationTargetsDocument(): boolean {
  return owner?.document === true && !owner.discarding
}

export function releaseDictation(candidate: DictationOwner): void {
  if (ownsDictation(candidate)) owner = null
}

export function releaseDictationAfter(candidate: DictationOwner, settled: (message: Message) => boolean): void {
  candidate.discarding = true
  const unsubscribe = onMessage(message => {
    if (!settled(message)) return
    unsubscribe()
    releaseDictation(candidate)
  })
}
