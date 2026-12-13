/**
 * Sprint 143 (#513, R5): the formatting toolbar shows only while the editor or
 * the toolbar has the focus, so it never covers a comment's mention list.
 *
 * Run: npx tsx webview/src/components/formattingToolbar.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bubbleHost, formattingToolbarShows, toolbarHidesAfterClick } from './formattingToolbar'

const base = { empty: false, inCodeBlock: false, equationSelected: false, editorHasFocus: true, focusInToolbar: false }

// Text selected in the editor: the toolbar shows, as before.
assert.equal(formattingToolbarShows(base), true)
assert.equal(formattingToolbarShows({ ...base, blockMenuOpen: true }), false, 'the + menu hides the bubble over a selection')
assert.equal(formattingToolbarShows({ ...base, editorHasFocus: false, focusInToolbar: true, blockMenuOpen: true }), false)
assert.equal(formattingToolbarShows({ ...base, blockMenuOpen: false }), true)
// A press on one of its own buttons: still shows.
assert.equal(formattingToolbarShows({ ...base, editorHasFocus: false, focusInToolbar: true }), true)
// #513: Comment chosen, the comment's box takes the focus, the word is still selected: the toolbar goes.
assert.equal(formattingToolbarShows({ ...base, editorHasFocus: false, focusInToolbar: false }), false)
// The rules that were there stay.
assert.equal(formattingToolbarShows({ ...base, empty: true }), false)
assert.equal(formattingToolbarShows({ ...base, inCodeBlock: true }), false)
// Experience 49: never over a picture; the picture's own bar opens under it.
assert.equal(formattingToolbarShows({ ...base, pictureSelected: true }), false)
assert.equal(formattingToolbarShows({ ...base, equationSelected: true }), false)

// #687: the re-check right after a click on a toolbar button.
// Comment brought an open box with unsaved words forward: the focus is in the box, so the toolbar hides.
assert.equal(toolbarHidesAfterClick({ editorHasFocus: false, focusInToolbar: false }), true)
// Bold, a heading, a new comment, or Link before its dialog takes the focus: the editor keeps it, the toolbar stays.
assert.equal(toolbarHidesAfterClick({ editorHasFocus: true, focusInToolbar: false }), false)
// The focus on the toolbar itself (keyboard use, or its own padding): it stays.
assert.equal(toolbarHidesAfterClick({ editorHasFocus: false, focusInToolbar: true }), false)
// The re-check and the show rule agree on focus.
for (const editorHasFocus of [true, false]) {
  for (const focusInToolbar of [true, false]) {
    assert.equal(
      toolbarHidesAfterClick({ editorHasFocus, focusInToolbar }),
      !formattingToolbarShows({ ...base, editorHasFocus, focusInToolbar }),
    )
  }
}

// #822: the slide's bubble leaves the scaled frame into the app's React root, never `document.body`, where React
// hears none of its buttons (none of B, I, H1–H3, the lists, quote, code or link changed the slide's words).
{
  const root = { id: 'root' } as unknown as HTMLElement
  const body = { id: 'body' } as unknown as HTMLElement
  const doc = { getElementById: (id: string) => (id === 'root' ? root : null), body }
  assert.equal(bubbleHost(doc), root, 'the bubble goes into the React root')
  assert.notEqual(bubbleHost(doc), body)
  // A page without the app's root (none today) still gets a place to draw it.
  assert.equal(bubbleHost({ getElementById: () => null, body }), body)
}

// #846: the bubble steps aside while its Link dialog is open, on a slide and in the Text editor alike.
// Open: never shows, whatever the focus and selection (the dialog's input has the focus, the words stay selected).
for (const editorHasFocus of [true, false]) {
  for (const focusInToolbar of [true, false]) {
    assert.equal(formattingToolbarShows({ ...base, editorHasFocus, focusInToolbar, linkDialogOpen: true }), false)
  }
}
assert.equal(formattingToolbarShows({ ...base, linkDialogOpen: false }), true, 'closed: the rule as before')
// Closed again: the editor has the focus back and the words are still selected, so it shows (Cancel or Esc).
assert.equal(formattingToolbarShows({ ...base, editorHasFocus: true, linkDialogOpen: false }), true)

const bubble = readFileSync(new URL('./FormattingBubbleMenu.tsx', import.meta.url), 'utf8')
assert.match(bubble, /<Dialog\.Title[^>]*>\s*\{editingLink \? 'Edit Link' : 'Add link'\}\s*<\/Dialog\.Title>/)

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
const declaration = /(--[\w-]+):\s*(#[\da-f]{6}|var\(--[\w-]+\));/gi
const tokens = (rules: string) => Object.fromEntries(
  Array.from(rules.matchAll(declaration), ([, name, value]) => [name, value]),
)
const light = tokens(css.match(/\n:root \{([^}]+)\}/)?.[1] ?? '')
const darkRules = css.match(/\n\.dark \{([^}]+)\}/)?.[1]
assert.ok(darkRules, 'missing Dark theme tokens')
const dark = { ...light, ...tokens(darkRules) }
const active = css.match(/\.formatting-bubble-content button\[aria-pressed="true"\] \{([^}]+)\}/)?.[1] ?? ''
// Hover never looks chosen: its own quieter fill, and the label keeps its colour (the Experience lead, 13 Dec).
const hover = css.match(/\.formatting-bubble-content button:not\(\[aria-pressed="true"\]\):not\(:disabled\):hover \{([^}]+)\}/)?.[1] ?? ''
assert.match(hover, /background-color: var\(--r-formatting-hover-fill\);/, 'hover has its own fill')
assert.doesNotMatch(hover, /(^|\s)color:/, 'hover keeps the label colour')
assert.notEqual(light['--r-formatting-hover-fill'], light['--r-formatting-active-fill'], 'Light hover differs from active')
assert.match(css.match(/\n\.dark \{([^}]+)\}/)?.[1] ?? '', /--r-formatting-hover-fill: rgba\(255, 255, 255, 0\.10\);/, 'Dark hover is a faint light tint')

function luminance(theme: Record<string, string>, property: string): number {
  const name = active.match(new RegExp(`\\s${property}: var\\((--[\\w-]+)\\);`))?.[1]
  assert.ok(name, `missing active ${property} token`)
  const value = theme[name]
  const alias = value?.match(/^var\((--[\w-]+)\)$/)?.[1]
  const hex = alias ? theme[alias] : value
  assert.match(hex, /^#[\da-f]{6}$/i)
  const [r, g, b] = [1, 3, 5].map(offset => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

for (const [name, theme] of Object.entries({ light, dark })) {
  const fill = luminance(theme, 'background-color')
  const ink = luminance(theme, 'color')
  const ratio = (Math.max(fill, ink) + 0.05) / (Math.min(fill, ink) + 0.05)
  assert.ok(ratio >= 4.5, `${name} formatting bubble active contrast is ${ratio.toFixed(2)}:1`)
  console.log(`formattingToolbar: ${name} active contrast ${ratio.toFixed(2)}:1`)
}
console.log('formattingToolbar: all passed')
