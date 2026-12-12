import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDocument } from '@mixmark-io/domino'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { EditorState, NodeSelection, type Transaction } from '@tiptap/pm/state'
import { EditorView, type EditorProps } from '@tiptap/pm/view'
import { dragHandlePlugin } from './GlobalDragHandle'

const schema = getSchema([StarterKit])
const makeEvent = (dom: Document, type: string, props: object): Event => {
  const event = dom.createEvent('Event')
  event.initEvent(type, true, true)
  return Object.assign(event, props)
}

test('the gutter finds the same block through inline DOM, then ProseMirror moves its full content', () => {
  const dom = createDocument('<div><div class="tiptap ProseMirror"><p><strong>Move me</strong></p><p>Stay</p></div></div>')
  Object.defineProperty(globalThis, 'document', { value: dom, configurable: true })
  const editorDOM = dom.querySelector<HTMLElement>('.ProseMirror')!
  const source = editorDOM.firstElementChild!
  const inline = source.firstElementChild!
  const pointHits: number[][] = []
  Object.defineProperty(dom, 'elementsFromPoint', {
    value(x: number, y: number) {
      pointHits.push([x, y])
      return [inline, source, editorDOM]
    },
  })
  Object.defineProperty(source, 'getBoundingClientRect', { value: () => ({ left: 100, top: 20 }) })

  const first = schema.node('paragraph', null, schema.text('Move me', [schema.mark('bold')]))
  const second = schema.node('paragraph', null, schema.text('Stay'))
  const doc = schema.node('doc', null, [first, second])
  const plugin = dragHandlePlugin({ dragHandleWidth: 24, scrollTreshold: 100, excludedTags: [], customNodes: [] })
  const view = {
    dom: editorDOM,
    state: EditorState.create({ doc }),
    dragging: null as EditorView['dragging'],
    editable: true,
    focus() {},
    someProp(name: keyof EditorProps, use?: (prop: unknown) => unknown) {
      const prop = plugin.props[name]
      return prop && (use ? use(prop) : prop)
    },
    posAtCoords(point: { left: number; top: number }) {
      if (point.top === 21) {
        assert.equal(point.left, 174)
        return { pos: 1, inside: 0 }
      }
      assert.equal(point.top, 80)
      return { pos: doc.content.size, inside: first.nodeSize }
    },
    dispatch(tr: Transaction) {
      this.state = this.state.apply(tr)
    },
    serializeForClipboard: EditorView.prototype.serializeForClipboard,
  }
  const editorView = view as unknown as EditorView
  const pluginView = plugin.spec.view!(editorView)

  try {
    const handle = editorDOM.parentElement!.querySelector('.drag-handle')!
    const clipboard = new Map<string, string>()
    let dragImage: Element | undefined
    const dataTransfer = {
      clearData: () => clipboard.clear(),
      setData: (type: string, value: string) => clipboard.set(type, value),
      setDragImage: (element: Element) => { dragImage = element },
      effectAllowed: '',
    }
    handle.dispatchEvent(makeEvent(dom, 'dragstart', { clientX: 68, clientY: 28, ctrlKey: false, dataTransfer }))

    assert.deepEqual(pointHits, [[142, 28]])
    assert.equal(dragImage, source)
    assert.equal(dataTransfer.effectAllowed, 'copyMove')
    assert.equal(clipboard.get('text/plain'), 'Move me')
    assert.match(clipboard.get('text/html')!, /<strong>Move me<\/strong>/)
    assert.ok(view.state.selection instanceof NodeSelection)
    assert.ok(view.dragging?.slice.content.firstChild?.eq(first))

    const drop = makeEvent(dom, 'drop', { clientX: 150, clientY: 80, dataTransfer })
    EditorView.prototype.dispatchEvent.call(editorView, drop)
    assert.equal(drop.defaultPrevented, true)
    assert.ok(view.state.doc.eq(schema.node('doc', null, [second, first])))
    assert.equal(view.dragging, null)
  } finally {
    pluginView.destroy?.()
    Reflect.deleteProperty(globalThis, 'document')
  }
})
