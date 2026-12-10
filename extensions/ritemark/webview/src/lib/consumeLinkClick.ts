/** Keep a handled link click from reaching VS Code's webview window listener. */
export function consumeLinkClick(event: Pick<Event, 'preventDefault' | 'stopPropagation'>): void {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * #1248: a Cmd+click (Mac) or Ctrl+click (Windows, Linux) on a link. ProseMirror reads that modifier as "select the
 * node clicked" and would select the whole paragraph, showing the format bar, while the click opens the link.
 */
export function isModifierLinkClick(event: {
  metaKey: boolean
  ctrlKey: boolean
  target: EventTarget | null
}): boolean {
  if (!event.metaKey && !event.ctrlKey) return false
  const target = event.target as { closest?: (selector: string) => Element | null } | null
  if (typeof target?.closest !== 'function') return false
  // the same test as the link's click handler: an <a> with a non-empty href
  return !!target.closest('a')?.getAttribute('href')
}
