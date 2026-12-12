/**
 * Sprint 167 PR 4 (an adjacent fix, a defect on main): a picture going missing while its slide is on the stage blanked
 * the whole deck view, and so did Behind chosen in Slide settings once the corner chip came.
 *
 * TipTap 2 moved a React-owned menu element out of the frame. React then tried
 * to insert a button before that element and blanked the deck. BubbleMenuBox
 * gives React a stable sibling. TipTap 3 also gives the menu its own portal.
 *
 * The stand-in keeps reproducing the original detached-sibling failure and
 * checks that the slide's box protects the canvas and the replacement button.
 *
 * Run: npx tsx webview/src/components/decks/blocks/bubbleMenuBox.test.ts
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { installTestDocument } from '../../../utils/markdownFidelity'

installTestDocument()
const doc = (globalThis as unknown as { document: Document }).document
Object.assign(globalThis, { window: globalThis, IS_REACT_ACT_ENVIRONMENT: false, HTMLIFrameElement: class {} })
const React = await import('react')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
const { createElement, useLayoutEffect, useRef } = React
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { BubbleMenuBox } = await import('./BubbleMenuBox')

const here = path.dirname(fileURLToPath(import.meta.url))

/** Simulate the detached React sibling that used to blank the slide. */
function LeavingMenu() {
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => { ref.current?.remove() }, [])
  return createElement('div', { ref, className: 'bubble' })
}

function Frame({ missing, boxed }: { missing: boolean; boxed: boolean }) {
  const menu = createElement(LeavingMenu)
  return createElement('div', { className: 'deck-slide' },
    createElement('div', { className: 'deck-sl' }, 'Three berths, one plan'),
    missing ? createElement('button', { className: 'deck-replace-picture' }, 'Replace picture…') : null,
    boxed ? createElement(BubbleMenuBox, null, menu) : menu,
  )
}

function draw(boxed: boolean): { before: string; after: string; error: unknown } {
  const host = doc.createElement('div')
  doc.body.appendChild(host)
  const root = createRoot(host)
  const quiet = console.error
  console.error = () => {}
  let error: unknown = null
  try {
    flushSync(() => root.render(createElement(Frame, { missing: false, boxed })))
    const before = host.innerHTML
    try {
      // The host says the slide's picture is missing: Replace picture… comes onto the frame.
      flushSync(() => root.render(createElement(Frame, { missing: true, boxed })))
    } catch (thrown) {
      error = thrown
    }
    return { before, after: host.innerHTML, error }
  } finally {
    console.error = quiet
    host.remove()
  }
}

// ---- 1. TipTap 3 portals the menu children into a detached container that the plugin can move.
{
  const require = createRequire(import.meta.url)
  const reactMenu = fs.readFileSync(require.resolve('@tiptap/react/menus'), 'utf8')
  assert.match(reactMenu, /createPortal.*\(children, menuEl\.current\)/)
  const plugin = fs.readFileSync(require.resolve('@tiptap/extension-bubble-menu'), 'utf8')
  assert.ok(plugin.includes('this.element.remove()'), 'TipTap detaches the menu container when it hides')
}

// ---- 2. Without the box in the original failure case: a missing picture's button blanks the deck view.
{
  const { before, after, error } = draw(false)
  assert.ok(before.includes('Three berths'), 'drawn at first')
  assert.ok(error || !after.includes('Three berths'), 'without the box the view is blanked (or throws): the fault')
}

// ---- 3. With the box: the button comes, the slide stays drawn.
{
  const { before, after, error } = draw(true)
  assert.ok(before.includes('Three berths'))
  assert.equal(error, null, 'nothing thrown')
  assert.ok(after.includes('Three berths'), 'the slide is still drawn')
  assert.ok(after.includes('Replace picture…'), 'with the missing picture\'s button')
  assert.ok(after.includes('deck-bubble-box'), 'the box stays in the frame')
}

// ---- 4. The slide editor keeps its bubble menu in the box, and the corner chip comes before the canvas.
{
  const editor = fs.readFileSync(path.join(here, 'SlideEditor.tsx'), 'utf8')
  assert.ok(editor.includes('<BubbleMenuBox>{editor ? <FormattingBubbleMenu editor={editor} appendToBody /> : null}</BubbleMenuBox>'))
  const chipAt = editor.indexOf('<BehindChip')
  const canvasAt = editor.indexOf('<div className={classes} style={{ transform:')
  assert.ok(chipAt > 0 && canvasAt > 0 && chipAt < canvasAt, 'the chip comes before the canvas')
}

console.log('bubbleMenuBox: passed')
