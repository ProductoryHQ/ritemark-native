import { sendToExtension, type Message } from '../../../bridge'

import type { DeckHostMessage } from '../../../../../src/decks/deckProtocol'

export type ThemeStatus = Pick<Extract<DeckHostMessage, { type: 'deck/theme' }>, 'missing' | 'newer'>

/** A prompt belongs to this deck reference (and, for a newer look, this particular saved version). */
export function themePrompt(reference: unknown, { missing, newer }: ThemeStatus, seen: Set<string>, chooseTheme: () => void) {
  if (!missing && (!newer || newer.dismissed)) return null
  const key = JSON.stringify([reference, missing?.name, newer?.id, newer?.stamp])
  if (seen.has(key)) return null
  seen.add(key)
  if (missing) return {
    themeQuestion: true,
    text: `${missing.name} isn't on this computer. Shown in Evening.`,
    action: { label: 'Choose a theme', tip: "Open the deck's Theme menu", run: chooseTheme },
    secondAction: { label: 'Dismiss', icon: 'x' as const, tip: 'Dismiss this notice', ariaLabel: 'Dismiss this notice', run: () => {} },
  }
  if (!newer) return null
  const { id, name, stamp } = newer
  return {
    themeQuestion: true,
    text: `${name} has a newer look in your themes.`,
    action: { label: 'Use it', tip: `Use the newer ${name} in this project`, run: () => sendToExtension('deck/your-theme-use-newer', { id }) },
    secondAction: { label: 'Keep this look', tip: `Keep this project's version of ${name}`, run: () => sendToExtension('deck/your-theme-keep', { id, stamp }) },
  }
}

export function yourThemeChangeNotice(message: Message) {
  if (message.ok !== true || typeof message.name !== 'string') return null
  const { name, undo: token, decks } = message
  const action = typeof token === 'string'
    ? { label: 'Undo', tip: `Undo this change to ${name}`, run: () => sendToExtension('deck/your-theme-undo', { token }) }
    : undefined
  if (message.type === 'deck/your-theme-remove') {
    return { text: `${name} is out of your themes. Projects that use it keep their copy.`, action }
  }
  if (message.type === 'deck/your-theme-use-newer' && typeof decks === 'number' && action) {
    return { text: `${decks} ${decks === 1 ? 'deck uses' : 'decks use'} the newer ${name}.`, action }
  }
  return null
}
