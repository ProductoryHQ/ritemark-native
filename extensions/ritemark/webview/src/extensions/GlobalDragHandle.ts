/*! @license Adapted from tiptap-extension-global-drag-handle (MIT License)
 *
 * Copyright (c) 2024, Niclas Gregor
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { Extension } from '@tiptap/core'
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

interface DragHandleOptions {
  dragHandleWidth: number
  scrollTreshold: number
  dragHandleSelector?: string
  excludedTags: string[]
  customNodes: string[]
}

export const dragHandleChangeEvent = 'ritemark:drag-handle-change'

export function dragHandleLeft(blockLeft: number, handleWidth: number, containingLeft = 0): number {
  return blockLeft - handleWidth - containingLeft
}

const contentProbe = 50
/** Containers whose blocks keep their own handle column (table cells and tab panes). */
const nestedContainers = 'td, th, .blk-tabpanes'
const blockSelector = 'li, p:not(:first-child), pre, blockquote, h1, h2, h3, h4, h5, h6'

// Made from the editor's own document so the event belongs to it.
function announceChange(view: EditorView) {
  const event = view.dom.ownerDocument.createEvent('Event')
  event.initEvent(dragHandleChangeEvent, false, false)
  view.dom.dispatchEvent(event)
}

function blockPosition(doc: PMNode, pos: number) {
  const $pos = doc.resolve(pos)
  return $pos.depth > 1 ? $pos.before($pos.depth) : pos
}

export function dragHandlePlugin(options: DragHandleOptions) {
  const { dragHandleWidth, scrollTreshold, dragHandleSelector, excludedTags, customNodes } = options
  const probeOffset = contentProbe + dragHandleWidth
  const candidates = [blockSelector, ...customNodes.map(name => `[data-type=${name}]`)].join(', ')
  const excluded = [...excludedTags, 'ol', 'ul'].join(', ')
  let handle: HTMLElement | null = null
  let hoveredBlock: Element | null = null
  let sourceListTag: string | undefined
  let handleDrag: NonNullable<EditorView['dragging']> | null = null

  function blockAtPointer(view: EditorView, event: MouseEvent) {
    return view.dom.ownerDocument.elementsFromPoint(event.clientX + probeOffset, event.clientY)
      .find(element => element.parentElement?.matches('.ProseMirror') || element.matches(candidates))
  }

  function showHandle(view: EditorView, node: Element) {
    if (!handle) return

    const style = window.getComputedStyle(node)
    const parsedLineHeight = parseInt(style.lineHeight, 10)
    const lineHeight = Number.isNaN(parsedLineHeight) ? parseInt(style.fontSize, 10) * 1.2 : parsedLineHeight
    const editorDOM = view.dom
    // Every block in the document's flow shares the text column, including indented list items.
    // A block inside a table cell or a tab pane keeps the handle at its own left edge, beside its
    // content, as before: the document's column would put it past the neighbouring cells.
    const nested = node.closest(nestedContainers)
    const blockLeft = nested && editorDOM.contains(nested)
      ? node.getBoundingClientRect().left
      : editorDOM.getBoundingClientRect().left + editorDOM.clientLeft +
        parseFloat(window.getComputedStyle(editorDOM).paddingLeft || '0')
    let top = node.getBoundingClientRect().top + (lineHeight - 24) / 2 + parseInt(style.paddingTop, 10)
    const dialog = node.closest('[role="dialog"]')
    let containingLeft = 0
    if (dialog && window.getComputedStyle(dialog).transform !== 'none') {
      const dialogRect = dialog.getBoundingClientRect()
      containingLeft = dialogRect.left
      top -= dialogRect.top
    }

    const x = `${dragHandleLeft(blockLeft, dragHandleWidth, containingLeft)}px`
    const y = `${top}px`
    hoveredBlock = node
    if (handle.style.left === x && handle.style.top === y && !handle.classList.contains('hide')) return
    handle.style.left = x
    handle.style.top = y
    handle.classList.remove('hide')
    announceChange(view)
  }

  function hideHandle(view: EditorView) {
    hoveredBlock = null
    if (!handle || handle.classList.contains('hide')) return
    handle.classList.add('hide')
    announceChange(view)
  }

  function startDrag(view: EditorView, event: DragEvent) {
    view.focus()
    const { dataTransfer } = event
    if (!dataTransfer) return

    const node = hoveredBlock && view.dom.contains(hoveredBlock) ? hoveredBlock : blockAtPointer(view, event)
    if (!node) return
    const rect = node.getBoundingClientRect()
    const inside = view.posAtCoords({ left: rect.left + probeOffset, top: rect.top + 1 })?.inside
    if (inside == null || inside < 0) return

    const { doc, selection } = view.state
    const pos = blockPosition(doc, inside)
    const nodeAtPos = doc.nodeAt(pos)
    if (!nodeAtPos) return
    const $start = doc.resolve(blockPosition(doc, selection.from))
    const startsInSelectedBlock = $start.depth > 0 &&
      pos + 1 >= $start.before() && pos <= $start.after()

    let draggedSelection
    if (startsInSelectedBlock && !selection.empty && !(selection instanceof NodeSelection)) {
      const endNode = doc.nodeAt(selection.to - 1)
      const end = endNode ? selection.to - 1 + endNode.nodeSize : selection.to
      draggedSelection = TextSelection.create(doc, pos, end)
    } else {
      const $pos = doc.resolve(pos)
      const selectParent = $pos.depth > 0 && (nodeAtPos.isInline || nodeAtPos.type.name === 'tableRow')
      draggedSelection = NodeSelection.create(doc, selectParent ? $pos.before() : pos)
    }
    view.dispatch(view.state.tr.setSelection(draggedSelection))

    const selected = view.state.selection
    sourceListTag = selected instanceof NodeSelection && selected.node.type.name === 'listItem'
      ? node.parentElement?.tagName
      : undefined
    const slice = selected.content()
    const { dom, text } = view.serializeForClipboard(slice)
    dataTransfer.clearData()
    dataTransfer.setData('text/html', dom.innerHTML)
    dataTransfer.setData('text/plain', text)
    dataTransfer.effectAllowed = 'copyMove'
    dataTransfer.setDragImage(node, 0, 0)

    // ProseMirror performs the drop, maps the destination after deleting the
    // selection on a move, and handles the platform's copy modifier.
    handleDrag = { slice, move: event.ctrlKey }
    view.dragging = handleDrag
  }

  return new Plugin({
    key: new PluginKey('globalDragHandle'),
    view(view) {
      const existing = dragHandleSelector
        ? view.dom.ownerDocument.querySelector<HTMLElement>(dragHandleSelector)
        : null
      const element = existing ?? view.dom.ownerDocument.createElement('div')
      handle = element
      element.draggable = true
      element.setAttribute('data-drag-handle', '')
      element.classList.add('drag-handle', 'hide')

      const onDragStart = (event: DragEvent) => startDrag(view, event)
      const onDrag = (event: DragEvent) => {
        hideHandle(view)
        if (event.clientY < scrollTreshold) {
          window.scrollTo({ top: window.scrollY - 30, behavior: 'smooth' })
        } else if (window.innerHeight - event.clientY < scrollTreshold) {
          window.scrollTo({ top: window.scrollY + 30, behavior: 'smooth' })
        }
      }
      const onDragEnd = () => {
        if (handleDrag && view.dragging === handleDrag) view.dragging = null
        handleDrag = null
        sourceListTag = undefined
      }
      const parent = view.dom.parentElement
      const onMouseOut = (event: MouseEvent) => {
        const next = event.relatedTarget
        if (next instanceof Node && (parent?.contains(next) || element.contains(next))) return
        hideHandle(view)
      }

      if (!existing) parent?.appendChild(element)
      parent?.addEventListener('mouseout', onMouseOut)
      element.addEventListener('dragstart', onDragStart)
      element.addEventListener('drag', onDrag)
      element.addEventListener('dragend', onDragEnd)

      return {
        destroy() {
          onDragEnd()
          parent?.removeEventListener('mouseout', onMouseOut)
          element.removeEventListener('dragstart', onDragStart)
          element.removeEventListener('drag', onDrag)
          element.removeEventListener('dragend', onDragEnd)
          if (!existing) element.remove()
          handle = null
          hoveredBlock = null
          // The + button follows this event; tell it the handle is gone.
          announceChange(view)
        },
      }
    },
    props: {
      handleDOMEvents: {
        mousemove(view, event) {
          if (!view.editable) return
          const node = blockAtPointer(view, event)
          if (node && !node.matches(excluded) && !node.closest('.not-draggable')) showHandle(view, node)
          else hideHandle(view)
        },
        keydown: hideHandle,
        mousewheel: hideHandle,
        dragstart(view) {
          view.dom.classList.add('dragging')
        },
        drop(view, event) {
          view.dom.classList.remove('dragging')
          hideHandle(view)
          const { doc, schema, selection } = view.state
          // Keep the numbering when an ordered-list item is dropped outside a list.
          if (view.dragging !== handleDrag || sourceListTag !== 'OL' ||
              !(selection instanceof NodeSelection) || selection.node.type.name !== 'listItem') return
          const point = view.posAtCoords({ left: event.clientX, top: event.clientY })
          if (!point || doc.resolve(point.pos).parent.type.name === 'listItem') return
          const list = schema.nodes.orderedList?.createAndFill(null, selection.node)
          if (list) {
            handleDrag = { slice: new Slice(Fragment.from(list), 0, 0), move: event.ctrlKey }
            view.dragging = handleDrag
          }
        },
        dragend(view) {
          view.dom.classList.remove('dragging')
        },
      },
    },
  })
}

export const GlobalDragHandle = Extension.create<DragHandleOptions>({
  name: 'globalDragHandle',
  addOptions: () => ({
    dragHandleWidth: 20,
    scrollTreshold: 100,
    excludedTags: [],
    customNodes: [],
  }),
  addProseMirrorPlugins() {
    return [dragHandlePlugin(this.options)]
  },
})
