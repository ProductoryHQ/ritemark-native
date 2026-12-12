import { posToDOMRect, type Editor } from '@tiptap/core'
import type { VirtualElement } from '@floating-ui/dom'

export function slideBubbleReference(editor: Editor): VirtualElement {
  const { view } = editor
  return {
    contextElement: view.dom,
    getBoundingClientRect() {
      const { ranges } = view.state.selection
      const from = Math.min(...ranges.map(({ $from }) => $from.pos))
      const to = Math.max(...ranges.map(({ $to }) => $to.pos))
      const start = view.domAtPos(from, 1)
      const end = view.domAtPos(to, -1)
      const range = view.dom.ownerDocument.createRange()
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      // Range geometry already includes the canvas transform. The menu is in the unscaled app root.
      const bounds = range.getBoundingClientRect()
      return bounds.width === 0 && bounds.height === 0 ? posToDOMRect(view, from, to) : bounds
    },
  }
}
