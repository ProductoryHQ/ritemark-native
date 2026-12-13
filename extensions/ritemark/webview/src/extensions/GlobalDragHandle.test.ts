import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDocument } from '@mixmark-io/domino'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { EditorState, NodeSelection, type Transaction } from '@tiptap/pm/state'
import { EditorView, type EditorProps } from '@tiptap/pm/view'
import { dragHandleLeft, dragHandlePlugin } from './GlobalDragHandle'

const schema = getSchema([StarterKit.configure({ trailingNode: false, underline: false, listKeymap: false, link: false })])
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

test('the handle tells the + button each time it shows, moves, hides or goes away', () => {
  const dom = createDocument('<div><div class="tiptap ProseMirror"><p>One</p><ul><li>Two</li></ul></div></div>')
  Object.defineProperty(globalThis, 'document', { value: dom, configurable: true })
  Object.defineProperty(globalThis, 'window', {
    value: { getComputedStyle: () => ({ lineHeight: '24px', fontSize: '16px', paddingLeft: '64px', paddingTop: '0px', transform: 'none' }) },
    configurable: true,
  })
  const editorDOM = dom.querySelector<HTMLElement>('.ProseMirror')!
  const one = editorDOM.querySelector('p')!
  const two = editorDOM.querySelector('li')!
  let hit: Element = one
  Object.defineProperty(dom, 'elementsFromPoint', { value: () => [hit, editorDOM] })
  Object.defineProperty(editorDOM, 'getBoundingClientRect', { value: () => ({ left: 120 }) })
  Object.defineProperty(editorDOM, 'clientLeft', { value: 0 })
  Object.defineProperty(one, 'getBoundingClientRect', { value: () => ({ left: 184, top: 20 }) })
  Object.defineProperty(two, 'getBoundingClientRect', { value: () => ({ left: 211, top: 60 }) })

  let changes = 0
  editorDOM.addEventListener('ritemark:drag-handle-change', () => { changes++ })
  const plugin = dragHandlePlugin({ dragHandleWidth: 24, scrollTreshold: 100, excludedTags: [], customNodes: [] })
  const view = { dom: editorDOM, editable: true } as unknown as EditorView
  const pluginView = plugin.spec.view!(view)
  const mousemove = plugin.props.handleDOMEvents!.mousemove! as (view: EditorView, event: MouseEvent) => boolean
  const keydown = plugin.props.handleDOMEvents!.keydown! as (view: EditorView, event: KeyboardEvent) => boolean
  const move = () => mousemove.call(plugin, view, makeEvent(dom, 'mousemove', { clientX: 110, clientY: 30 }) as MouseEvent)

  try {
    const handle = editorDOM.parentElement!.querySelector<HTMLElement>('.drag-handle')!
    move()
    assert.equal(changes, 1, 'shown')
    assert.equal(handle.classList.contains('hide'), false)
    const column = dragHandleLeft(184, 24)
    assert.equal(column, 160) // CSS shifts the control 8px left, to 152.
    assert.equal(handle.style.left, `${column}px`)
    move()
    assert.equal(changes, 1, 'the same place sends nothing')
    hit = two
    move()
    assert.equal(changes, 2, 'moved')
    assert.equal(handle.style.left, `${column}px`, 'the list indent does not move the handle right')
    assert.equal(handle.style.top, '60px')
    keydown.call(plugin, view, makeEvent(dom, 'keydown', {}) as KeyboardEvent)
    assert.equal(changes, 3, 'hidden')
    keydown.call(plugin, view, makeEvent(dom, 'keydown', {}) as KeyboardEvent)
    assert.equal(changes, 3, 'hiding twice sends nothing')
  } finally {
    pluginView.destroy?.()
    assert.equal(changes, 4, 'destroy tells the + button')
    assert.ok(!editorDOM.parentElement!.querySelector('.drag-handle'), 'the handle is removed')
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
  }
})

test('a block in a table cell or a tab pane keeps the handle beside its own content', () => {
  const dom = createDocument('<div><div class="tiptap ProseMirror"><p>Flow</p><table><tbody><tr><td><p>A</p><p>Cell</p></td></tr></tbody></table><div class="blk-tabs"><div class="blk-tabpanes"><div><p>B</p><p>Pane</p></div></div></div></div></div>')
  Object.defineProperty(globalThis, 'document', { value: dom, configurable: true })
  Object.defineProperty(globalThis, 'window', {
    value: { getComputedStyle: () => ({ lineHeight: '24px', fontSize: '16px', paddingLeft: '64px', paddingTop: '0px', transform: 'none' }) },
    configurable: true,
  })
  const editorDOM = dom.querySelector<HTMLElement>('.ProseMirror')!
  // The handle takes p:not(:first-child), so each nested block is its container's second paragraph.
  const [flow, , cell, , pane] = Array.from(editorDOM.querySelectorAll('p')) as HTMLElement[]
  let hit: Element = flow
  Object.defineProperty(dom, 'elementsFromPoint', { value: () => [hit, editorDOM] })
  Object.defineProperty(editorDOM, 'getBoundingClientRect', { value: () => ({ left: 120 }) })
  Object.defineProperty(editorDOM, 'clientLeft', { value: 0 })
  Object.defineProperty(flow, 'getBoundingClientRect', { value: () => ({ left: 184, top: 20 }) })
  Object.defineProperty(cell, 'getBoundingClientRect', { value: () => ({ left: 520, top: 60 }) })
  Object.defineProperty(pane, 'getBoundingClientRect', { value: () => ({ left: 300, top: 100 }) })

  const plugin = dragHandlePlugin({ dragHandleWidth: 24, scrollTreshold: 100, excludedTags: [], customNodes: [] })
  const view = { dom: editorDOM, editable: true } as unknown as EditorView
  const pluginView = plugin.spec.view!(view)
  const mousemove = plugin.props.handleDOMEvents!.mousemove! as (view: EditorView, event: MouseEvent) => boolean
  const move = () => mousemove.call(plugin, view, makeEvent(dom, 'mousemove', { clientX: 110, clientY: 30 }) as MouseEvent)

  try {
    const handle = editorDOM.parentElement!.querySelector<HTMLElement>('.drag-handle')!
    move()
    assert.equal(handle.style.left, `${dragHandleLeft(184, 24)}px`, 'the document flow uses the one column')
    hit = cell
    move()
    assert.equal(handle.style.left, `${dragHandleLeft(520, 24)}px`, 'a cell block sits beside its own content, not past the neighbouring cells')
    hit = pane
    move()
    assert.equal(handle.style.left, `${dragHandleLeft(300, 24)}px`, 'a tab pane block sits beside its own content')
  } finally {
    pluginView.destroy?.()
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
  }
})
