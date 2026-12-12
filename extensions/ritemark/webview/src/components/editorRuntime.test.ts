import assert from 'node:assert/strict'
import { register } from 'node:module'
import * as domino from '@mixmark-io/domino'
import { Editor } from '@tiptap/core'
import { undoDepth } from '@tiptap/pm/history'
import { installTestDocument } from '../utils/markdownFidelity'
import { editorHTMLToMarkdown, ensureCommentMarkedPipeline, markdownToEditorHTML } from '../utils/editorMarkdown'
import { ensureSlideCommentPipeline } from './decks/blocks/slideEditorMarkdown'
// The production extension lists import node views and their styles through the
// React components. Node can exercise the editor without loading those styles.
register(`data:text/javascript,${encodeURIComponent(
  "export async function load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context) }",
)}`)
const { createDocumentEditorExtensions } = await import('./Editor')
const { createSlideEditorExtensions, initialSlideContent } = await import('./decks/blocks/SlideEditor')

installTestDocument()
const { createWindow } = domino as unknown as { createWindow(): Window & typeof globalThis }
const window = createWindow()
Object.assign(globalThis, {
  window,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  getComputedStyle: window.getComputedStyle.bind(window),
  requestAnimationFrame: (run: FrameRequestCallback) => setTimeout(() => run(0), 0),
  cancelAnimationFrame: clearTimeout,
})
Object.assign(window, {
  requestAnimationFrame,
  cancelAnimationFrame,
  MutationObserver: class {
    observe() {}
    disconnect() {}
    takeRecords() { return [] }
  },
  DOMParser: class {
    parseFromString(html: string) { return domino.createDocument(html) }
  },
})
Object.defineProperty(document, 'getSelection', { value: () => ({ rangeCount: 0 }) })

function mount(options: Partial<Editor['options']>, test: (editor: Editor) => void) {
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = new Editor({ injectCSS: false, ...options, element })
  try {
    test(editor)
  } finally {
    editor.destroy()
    element.remove()
  }
}

ensureCommentMarkedPipeline()
const cases = [
  ['| Name |\n| --- |\n| Pier |', 'table'],
  ['![Pier](images/pier.png)', 'image'],
  ['```js\nconst pier = 1\n```', 'codeBlock'],
] as const

for (const [lastBlock, nodeName] of cases) {
  let updates = 0
  mount({
    extensions: createDocumentEditorExtensions({ placeholder: 'Start writing...', commentCallouts: true }),
    content: markdownToEditorHTML(`Harbour\n\n${lastBlock}`),
    onUpdate: () => { updates++ },
  }, editor => {
    assert.equal(editor.state.doc.lastChild?.type.name, nodeName)
    // An ordinary document-changing transaction runs the appendTransaction plugins.
    editor.view.dispatch(editor.state.tr.insertText(' plans', 8))
    assert.equal(editor.state.doc.childCount, 2)
    assert.equal(editor.state.doc.lastChild?.type.name, nodeName)
    assert.equal(editorHTMLToMarkdown(editor.getHTML()).trimEnd(), `Harbour plans\n\n${lastBlock}`)
    assert.equal(undoDepth(editor.state), 1)
    assert.equal(updates, 1)
    assert.equal(editor.commands.setContent('<p>Replacement</p>', { emitUpdate: false }), true)
    assert.equal(editor.getText(), 'Replacement')
    assert.equal(updates, 1, 'a silent replacement emits no update')
  })
}

mount({
  extensions: createDocumentEditorExtensions({ placeholder: 'Start writing...', commentCallouts: true }),
  content: '<p><u>Plain</u> <a href="notes/report.md">Report</a> <a href="#section">Section</a></p>',
}, editor => {
  assert.equal(editor.schema.marks.underline, undefined)
  assert.equal(editorHTMLToMarkdown(editor.getHTML()).trimEnd(), 'Plain [Report](notes/report.md) [Section](#section)')
  editor.commands.setTextSelection({ from: 1, to: 6 })
  for (const href of ['notes/report.md', '#section']) {
    assert.equal(editor.commands.setLink({ href }), true)
    assert.match(editor.getHTML(), new RegExp(`href="${href.replace('.', '\\.')}">`))
  }
  editor.commands.setContent('<p></p>', { emitUpdate: false })
  editor.view.pasteText('notes/report.md and #section', new window.Event('paste') as ClipboardEvent)
  assert.equal(editor.getHTML(), '<p>notes/report.md and #section</p>')
  editor.view.dispatch(editor.state.tr.insertText(' example.com '))
  assert.match(editor.getHTML(), /href="http:\/\/example\.com"/)
})

ensureSlideCommentPipeline()
let outerUndos = 0
mount({
  extensions: createSlideEditorExtensions({
    undoOuter: () => { outerUndos++ },
    redoOuter: () => {},
    getTools: () => null,
    divHandlers: { pickIcon: () => {} },
    agendaSource: { current: () => ({ entries: [], hint: true }), subscribe: () => () => {} },
    missingPictures: () => new Set(),
    tableHandles: true,
    commentCallouts: true,
  }),
  onBeforeCreate: initialSlideContent('# Three berths\n\nOne plan', {}),
}, editor => {
  assert.equal(editor.state.doc.firstChild?.type.name, 'heading')
  assert.equal(editor.getText(), 'Three berths\n\nOne plan')
  assert.equal(editor.extensionManager.extensions.some(extension => extension.name === 'undoRedo'), false)
  assert.equal(editor.state.plugins.some(plugin => plugin.spec.key?.getState(editor.state)?.undone !== undefined), false)
  editor.view.dispatch(editor.state.tr.insertText('New ', 1))
  assert.equal(undoDepth(editor.state), 0)
  const mac = /Mac/.test(navigator.platform)
  const shortcut = { key: 'z', keyCode: 90, ctrlKey: !mac, metaKey: mac } as KeyboardEvent
  assert.equal(editor.view.someProp('handleKeyDown', handle => handle(editor.view, shortcut)), true)
  assert.equal(outerUndos, 1)
  assert.equal(editor.state.doc.firstChild?.textContent, 'New Three berths')
})

console.log('editorRuntime: document endings, silent setContent, links and slide initialization/undo passed')
