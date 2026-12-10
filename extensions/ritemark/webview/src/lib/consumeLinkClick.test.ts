/**
 * #1248: Cmd/Ctrl+click on a link opens it and leaves the selection alone; the link plugin claims that click so
 * ProseMirror doesn't select the paragraph.
 * Run: npx tsx webview/src/lib/consumeLinkClick.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isModifierLinkClick } from './consumeLinkClick'

const anchor = (href: string | null) => ({ closest: (selector: string) => (selector === 'a' ? { getAttribute: () => href } : null) })
const inLink = anchor('https://ritemark.app')
const inEmptyLink = anchor('')
const inText = { closest: () => null }
const click = (target: unknown, keys: { metaKey?: boolean; ctrlKey?: boolean } = {}) => ({
  metaKey: false,
  ctrlKey: false,
  ...keys,
  target: target as EventTarget | null,
})

assert.equal(isModifierLinkClick(click(inLink, { metaKey: true })), true)
assert.equal(isModifierLinkClick(click(inLink, { ctrlKey: true })), true)
// A plain click on a link, a modifier click on plain text, or no target: ProseMirror keeps its own handling
assert.equal(isModifierLinkClick(click(inLink)), false)
assert.equal(isModifierLinkClick(click(inText, { metaKey: true })), false)
assert.equal(isModifierLinkClick(click(null, { metaKey: true })), false)
assert.equal(isModifierLinkClick(click({}, { ctrlKey: true })), false)
// An empty href is not a link to the click handler either, so ProseMirror keeps its own handling there too
assert.equal(isModifierLinkClick(click(inEmptyLink, { metaKey: true })), false)

// The link plugin answers ProseMirror's handleClick with it (handleClick runs before selectClickedNode)
const plugin = readFileSync('webview/src/extensions/CustomLink.ts', 'utf8')
assert.match(plugin, /handleClick\(_view, _pos, event\) \{\s*return isModifierLinkClick\(event\)\s*\}/)

console.log('modifier link click passed')
