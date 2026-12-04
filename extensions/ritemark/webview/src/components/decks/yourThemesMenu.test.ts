import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { test } from 'node:test'
import { createWindow } from '@mixmark-io/domino'
import * as React from 'react'
import { BUILT_IN_THEME, themeEntries, themeKeyOf, themeOfEntry } from '../../../../src/decks/deckTheme'
import { joinFrontMatter, splitFrontMatter } from '../../../../src/editorSync/frontMatter'

register(`data:text/javascript,${encodeURIComponent("export async function load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context) }")}`)
const window = createWindow('<div id="root"></div>')
const { document } = window
const messages: unknown[] = []
Object.assign(globalThis, { window, document, React, acquireVsCodeApi: () => ({ postMessage: (message: unknown) => messages.push(message) }) })
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { ThemeMenuBody, ThemeMenu, themeEditAction } = await import('./ThemeMenu')
const container = document.getElementById('root')!
const root = createRoot(container)
const fern = { path: 'Slide library/Themes/Fernhollow.theme.md', text: '---\nid: fern\nname: Fernhollow\n---' }
const entries = themeEntries([fern], ['fern'])
const productory = { id: 'productory', name: 'Productory', text: '---\nid: productory\nname: Productory\n---' }
const newer = { id: 'fern', name: 'Fernhollow', stamp: '2026-11-29T12:00:00.000Z' }
const base = { entries, named: 'fern', look: 'card' as const, onLook() {}, onPick() {}, onCurrent() {}, onEdit() {}, onNew() {} }
const requests: unknown[] = []
function draw(extra: Partial<React.ComponentProps<typeof ThemeMenuBody>>) {
  flushSync(() => root.render(React.createElement(ThemeMenuBody, { ...base, onYourTheme: request => requests.push(request), ...extra })))
}
function click(words: string) {
  const button = Array.from(container.querySelectorAll('button')).find(row => row.textContent === words)
  assert.ok(button, words)
  const event = document.createEvent('MouseEvent')
  event.initEvent('click', true, true)
  flushSync(() => button.dispatchEvent(event))
}

test('project themes come first, Your themes has a swatch and no count, and picking asks the host to copy it', () => {
  draw({ yours: [] })
  assert.ok(!container.textContent?.includes('Your themes'))
  draw({ yours: [productory] })
  assert.deepEqual(Array.from(container.querySelectorAll('.deck-settings-k'), n => n.textContent), ['Look', 'Theme', 'Your themes'])
  const row = Array.from(container.querySelectorAll('.deck-theme-row')).find(n => n.textContent === 'Productory')!
  assert.ok(row.querySelector('.deck-theme-swatch'))
  assert.ok(!row.querySelector('.deck-theme-row-count'))
  assert.equal(container.querySelectorAll('.deck-theme-row[aria-pressed=true]').length, 1)
  click('Productory')
  assert.deepEqual(requests[requests.length - 1], { type: 'deck/your-theme-pick', id: 'productory' })
})

test('the single Edit action uses membership and the newer stamp; Evening has no action', () => {
  draw({})
  click('Add to your themes')
  assert.deepEqual(requests[requests.length - 1], { type: 'deck/your-theme-add', path: fern.path })
  assert.equal(themeEditAction(entries.find(entry => entry.id === 'fern')!, 'Fernhollow')?.tip, 'Keep Fernhollow in your themes, for every project')
  const both = entries.map(entry => entry.id === 'fern' ? { ...entry, yourId: 'fern-saved' } : entry)
  draw({ entries: both, yours: [productory] })
  assert.equal(Array.from(container.querySelectorAll('.deck-theme-row-name')).filter(n => n.textContent === 'Fernhollow').length, 1)
  click('Remove from your themes')
  assert.deepEqual(requests[requests.length - 1], { type: 'deck/your-theme-remove', id: 'fern-saved' })
  draw({ entries: both, newer: { ...newer, dismissed: true } })
  click('Use the newer version')
  assert.deepEqual(requests[requests.length - 1], { type: 'deck/your-theme-use-newer', id: 'fern' })
  draw({ named: 'evening' })
  assert.doesNotMatch(container.textContent!, /Add to your themes|Remove from your themes|Use the newer version/)
})

test('picking a duplicate writes its path, draws its look and ticks only that file', () => {
  const copied = { path: 'Slide library/Themes/Z-copy.theme.md', text: '---\nid: fern\nname: Alpine\nbackground: "#FFEEDD"\n---' }
  const rows = themeEntries([fern, copied], ['fern'])
  let deck = '---\ndeck: 1\ntheme: fern\n---\n'
  function menu() {
    draw({ entries: rows, named: splitFrontMatter(deck).properties.theme, onPick(value) {
      const { properties, content } = splitFrontMatter(deck)
      deck = joinFrontMatter({ ...properties, theme: value }, content, deck)
    } })
  }
  menu()
  click('Fernhollow1 deck')
  assert.equal(splitFrontMatter(deck).properties.theme, fern.path)
  menu()
  click('AlpineNo decks')
  const named = splitFrontMatter(deck).properties.theme
  assert.equal(named, copied.path)
  assert.equal(themeOfEntry(rows.find(entry => entry.path === themeKeyOf(named, rows))!).bg, '#FFEEDD')
  menu()
  const tick = container.querySelectorAll('.deck-theme-row[aria-pressed=true]')
  assert.equal(tick.length, 1)
  assert.equal(tick[0].querySelector('.deck-theme-row-name')!.textContent, 'Alpine')
  click('Fernhollow1 deck')
  assert.equal(splitFrontMatter(deck).properties.theme, fern.path)
})

test('a visible row uses a path even if its duplicate is outside the menu limit', () => {
  const alsoFern = { ...fern, path: 'Slide library/Themes/Z.theme.md' }
  const references: string[] = []
  for (const files of [[fern, alsoFern], [fern]]) {
    draw({ entries: themeEntries(files, [], 1), named: 'evening', onPick: value => references.push(value) })
    click('FernhollowNo decks')
  }
  assert.deepEqual(references, [fern.path, 'fern'])
})

test('the existing menu asks before replacing; Cancel closes and Replace confirms the named copy', () => {
  let closed = false
  const count = requests.length
  draw({ replace: { path: fern.path, name: 'Productory', id: 'older-productory' }, onCurrent() { closed = true } })
  assert.equal(container.querySelector('[role=status]')?.textContent, 'Replace Productory in your themes?')
  click('Cancel')
  assert.ok(closed)
  assert.equal(requests.length, count)
  click('Replace')
  assert.deepEqual(requests[requests.length - 1], { type: 'deck/your-theme-add', path: fern.path, replace: 'older-productory' })
})

test('a missing theme names itself on the bar, has an empty dashed swatch and no menu tick', () => {
  const missing = { name: 'Productory' }
  draw({ named: 'productory', missing })
  assert.equal(container.querySelectorAll('[aria-pressed=true]').length, 0)
  flushSync(() => root.render(React.createElement(ThemeMenu, { ...base, theme: BUILT_IN_THEME, missing, open: false, setOpen() {} })))
  const chip = container.querySelector('button[aria-label="Theme: Productory"]')!
  assert.equal(chip.querySelector('.deck-theme-swatch.is-missing')?.childNodes.length, 0)
  assert.match(readFileSync(new URL('./decks.css', import.meta.url), 'utf8'), /\.deck-theme-swatch\.is-missing\s*\{[^}]*dashed/)
  assert.match(readFileSync(new URL('./ThemeMenu.tsx', import.meta.url), 'utf8'), /isn't on this computer\. Shown in Evening until it is\./)
})

test('the bar offers each missing reference or newer stamp once and sends the choice it showed', async () => {
  const { themePrompt } = await import('./theme/yourThemeNotices')
  let opened = false
  const seen = new Set<string>()
  const choose = () => { opened = true }
  const missing = { name: 'Productory' }
  const first = themePrompt('productory', { missing }, seen, choose)!
  assert.equal(first.text, "Productory isn't on this computer. Shown in Evening.")
  assert.deepEqual([first.action.label, first.secondAction.label], ['Choose a theme', 'Dismiss'])
  // #1184: Dismiss is the bar's 24 px icon button (×) right after Choose a theme, not words at the end.
  assert.equal(first.secondAction.icon, 'x')
  first.action.run()
  assert.ok(opened)
  assert.equal(themePrompt('productory', { missing }, seen, choose), null)
  const ask = themePrompt('fern', { newer }, seen, choose)!
  assert.equal(ask.text, 'Fernhollow has a newer look in your themes.')
  assert.deepEqual([ask.action.label, ask.secondAction.label], ['Use it', 'Keep this look'])
  ask.secondAction.run()
  assert.deepEqual(messages[messages.length - 1], { type: 'deck/your-theme-keep', id: 'fern', stamp: newer.stamp })
  assert.equal(themePrompt('fern', { newer }, seen, choose), null)
  assert.equal(themePrompt('fern', { newer: { ...newer, dismissed: true } }, new Set(), choose), null)
  const next = themePrompt('fern', { newer: { ...newer, stamp: 'later' } }, seen, choose)!
  next.action.run()
  assert.deepEqual(messages[messages.length - 1], { type: 'deck/your-theme-use-newer', id: 'fern' })
})

test('removal and adopting the newer look offer the host Undo for this change', async () => {
  const { yourThemeChangeNotice } = await import('./theme/yourThemeNotices')
  const withoutUndo = yourThemeChangeNotice({ type: 'deck/your-theme-remove', ok: true, name: 'Productory' })
  assert.equal(withoutUndo?.text, 'Productory is out of your themes. Projects that use it keep their copy.')
  assert.equal(withoutUndo?.action, undefined)
  const remove = yourThemeChangeNotice({ type: 'deck/your-theme-remove', ok: true, name: 'Productory', undo: 'undo-1' })!
  assert.equal(remove.text, 'Productory is out of your themes. Projects that use it keep their copy.')
  assert.ok(remove.action)
  remove.action.run()
  assert.deepEqual(messages[messages.length - 1], { type: 'deck/your-theme-undo', token: 'undo-1' })
  const use = yourThemeChangeNotice({ type: 'deck/your-theme-use-newer', ok: true, name: 'Productory', decks: 4, undo: 'undo-2' })!
  assert.equal(use.text, '4 decks use the newer Productory.')
  assert.ok(use.action)
  use.action.run()
  assert.deepEqual(messages[messages.length - 1], { type: 'deck/your-theme-undo', token: 'undo-2' })
})

test.after(() => root.unmount())
