import assert from 'node:assert/strict'
import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import { formattingBubbleOptions } from './formattingBubblePlacement'
import { layout, placeBubble, placementDocument, rect } from './bubblePlacementHarness'

const doc = placementDocument('<div id="editor">Selected</div>')
const dom = doc.getElementById('editor')!

async function place(top: number) {
  const state = {
    doc: { content: { size: 8 }, eq: () => true },
    selection: { from: 1, to: 7, ranges: [{ $from: { pos: 1 }, $to: { pos: 7 } }], eq: () => true },
  }
  const view = {
    dom,
    state,
    coordsAtPos: (pos: number) => rect(pos === 1 ? 300 : 380, top, 0, 20),
  } as unknown as EditorView
  const editor = { view, state, on() {}, off() {} } as unknown as Editor
  const bubble = doc.createElement('div')
  layout(bubble, rect(0, 0, 240, 40))
  return placeBubble({ editor, view, element: bubble, options: formattingBubbleOptions(false) })
}

assert.deepEqual(await place(160), { left: 220, top: 110, hidden: false, position: 'absolute' })
assert.deepEqual(await place(4), { left: 220, top: 34, hidden: false, position: 'absolute' })

console.log('documentBubblePlacement: centered above the selection and flips below near the top')
