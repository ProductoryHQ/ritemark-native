import assert from 'node:assert/strict'
import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import { slideBubbleReference } from './slideBubblePlacement'
import { formattingBubbleOptions } from '../../formattingBubblePlacement'
import { layout, placeBubble, placementDocument, rect } from '../../bubblePlacementHarness'

const doc = placementDocument('<div id="stage"><div id="slide"><div id="editor">Chosen words</div></div></div>')
const stage = doc.getElementById('stage')!
const slide = doc.getElementById('slide')!
const editor = doc.getElementById('editor')!
const text = editor.firstChild!
const stageRect = rect(200, 100, 600, 400)
layout(stage, stageRect)

async function place(selection: DOMRect, scale = 1, ranges = [{ $from: { pos: 1 }, $to: { pos: 7 } }], scrollTop = 0) {
  Object.defineProperty(slide, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect(stageRect.left, stageRect.top - scrollTop, 960 * scale, 540 * scale),
  })
  // Stub the browser's range measurement, which already applies the canvas transform.
  Object.defineProperty(doc, 'createRange', { configurable: true, value: () => ({
    setStart: (node: Node, offset: number) => assert.deepEqual([node, offset], [text, 0]),
    setEnd: (node: Node, offset: number) => assert.deepEqual([node, offset], [text, 6]),
    getBoundingClientRect: () => selection.width === 0 && selection.height === 0 ? selection : rect(
      stageRect.left + selection.left * scale, stageRect.top + selection.top * scale - scrollTop,
      selection.width * scale, selection.height * scale,
    ),
  }) })
  const selectionState = { from: ranges[0].$from.pos, to: ranges[0].$to.pos, ranges }
  const view = {
    dom: editor,
    state: {
      doc: { content: { size: text.textContent!.length }, eq: () => true },
      selection: { ...selectionState, eq: () => true },
    },
    coordsAtPos: (position: number, side?: number) => {
      assert.deepEqual([position, side], position === 1 ? [1, undefined] : [7, -1])
      return rect(position === 1 ? 300 : 380, 260, 0, 20)
    },
    domAtPos: (position: number) => ({ node: text, offset: position - 1 }),
  } as unknown as EditorView
  const tiptap = { view, state: view.state, on() {}, off() {} } as unknown as Editor
  const bubble = doc.createElement('div')
  layout(bubble, rect(0, 0, 240, 40))
  const { left, top, hidden, position } = await placeBubble({
    editor: tiptap,
    view,
    element: bubble,
    appendTo: doc.body,
    options: formattingBubbleOptions(true, stage),
    getReferencedVirtualElement: () => slideBubbleReference(tiptap),
  })
  if (!hidden) assert.equal(position, 'fixed')
  return { left, top, hidden }
}

assert.deepEqual(await place(rect(100, 160, 80, 20)), { left: 300, top: 210, hidden: false })
assert.deepEqual(await place(rect(100, 4, 80, 20)), { left: 300, top: 134, hidden: false })
assert.deepEqual(await place(rect(540, 160, 50, 20)), { left: 555, top: 210, hidden: false })
assert.deepEqual(await place(rect(100, 160, 80, 20), 0.5), { left: 250, top: 130, hidden: false })
assert.deepEqual(await place(rect(100, 160, 80, 20), 1.5), { left: 350, top: 290, hidden: false })

for (const scale of [0.5, 1, 1.5]) {
  const selection = rect(Math.min(900, 540 / scale), 500, 20, 20)
  // At 1.5× these words are drawn below the slide's unscaled clientHeight.
  assert.equal((await place(selection, scale, undefined, 520 * scale - 200)).hidden, false)
  assert.equal((await place(selection, scale, undefined, 520 * scale - 1)).hidden, false)
  assert.equal((await place(selection, scale, undefined, 520 * scale)).hidden, true)
}

// An empty DOM range at a block boundary uses the editor's endpoint geometry.
assert.deepEqual(await place(rect(0, 0, 0, 0)), { left: 300, top: 210, hidden: false })

// CellSelection puts the head cell first, even when it is last in document order.
assert.deepEqual(await place(rect(100, 160, 80, 20), 1, [
  { $from: { pos: 5 }, $to: { pos: 7 } },
  { $from: { pos: 1 }, $to: { pos: 3 } },
]), { left: 300, top: 210, hidden: false })

console.log('slideBubblePlacement: passed')
