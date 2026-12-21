import assert from 'node:assert/strict'
import { act, createElement, Fragment } from 'react'
import * as domino from '@mixmark-io/domino'

const { createWindow } = domino as unknown as { createWindow(): Window & typeof globalThis }
const window = createWindow()
const { document } = window
const outgoing: string[] = []
let stopped = 0
const node = { connect() {}, disconnect() {} }
Object.assign(globalThis, {
  window,
  document,
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  CustomEvent: window.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
  acquireVsCodeApi: () => ({ postMessage: (message: { type: string }) => outgoing.push(message.type) }),
  requestAnimationFrame: (run: FrameRequestCallback) => setTimeout(() => run(0), 0),
  cancelAnimationFrame: clearTimeout,
  AudioContext: class {
    sampleRate = 16000
    state = 'running'
    createMediaStreamSource() { return node }
    createScriptProcessor() { return { ...node } }
    createGain() { return { ...node, gain: { value: 1 } } }
    async close() {}
  },
})
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { userAgent: 'Macintosh', mediaDevices: {
    getUserMedia: async () => ({ getTracks: () => [{ stop: () => { stopped++ } }] }),
  } },
})

// Domino supplies the DOM but has no browser caret or focus implementation.
let focused: Element | null = null
Object.defineProperties(document, {
  activeElement: { get: () => focused ?? document.body },
  hasFocus: { value: () => true },
  oninput: { value: null },
})
const create = document.createElement.bind(document)
Object.defineProperty(document, 'createElement', {
  value(name: string) {
    const element = create(name)
    if (name === 'button' || name === 'textarea') {
      Object.defineProperties(element, {
        focus: { value: () => { focused = element } },
        getClientRects: { value: () => ({ length: 1 }) },
      })
    }
    return element
  },
})
Object.defineProperty(Object.getPrototypeOf(document.createElement('textarea')), 'setSelectionRange', {
  value(this: HTMLTextAreaElement, start: number, end: number) {
    this.selectionStart = start
    this.selectionEnd = end
  },
})

const { createRoot } = await import('react-dom/client')
const { ComposeBubble } = await import('../MarginCommentRail')
const { VoiceDictationButton } = await import('../VoiceDictationButton')
const { claimDictation, dictationTargetsDocument, ownsDictation, releaseDictation, releaseDictationAfter } = await import('../../hooks/dictationOwner')
const container = document.createElement('div')
document.body.appendChild(container)
const root = createRoot(container)
const saved: Array<[string, boolean]> = []
let closed = 0
const props = {
  initial: 'Please',
  width: 260,
  offset: 0,
  onSave: (text: string, sendNow: boolean) => { saved.push([text, sendNow]) },
  onCancel: () => { closed++ },
  onDirtyChange: () => {},
  handleRef: { current: null },
}

const render = (available: boolean, comment = true, toolbar = true) => act(async () => {
  root.render(createElement(Fragment, null,
    toolbar ? createElement(VoiceDictationButton) : null,
    comment ? createElement(ComposeBubble, { ...props, voiceDictation: available }) : null,
  ))
})
const mic = () => container.querySelector<HTMLButtonElement>('button[aria-label^="Dictate comment"]')
const editorMic = () => container.querySelector<HTMLButtonElement>('.dictation-primary')!
const field = () => container.querySelector('textarea')!
const lastRequest = () => outgoing[outgoing.length - 1]
const click = (button: HTMLButtonElement) => act(async () => {
  button.focus()
  button.dispatchEvent(new window.Event('click', { bubbles: true }))
})
const key = (key: string) => act(async () => {
  const event = new window.Event('keydown', { bubbles: true, cancelable: true })
  Object.assign(event, { key, keyCode: key === 'Enter' ? 13 : 27 })
  field().dispatchEvent(event)
})
const receive = (type: string, data = {}) => {
  const event = new window.Event('message')
  Object.assign(event, { data: { type: `dictation:${type}`, ...data } })
  window.dispatchEvent(event)
}
const host = (type: string, data = {}) => act(async () => receive(type, data))
const start = async () => {
  await click(mic()!)
  assert.equal(lastRequest(), 'dictation:prepare')
  await host('ready')
  assert.equal(lastRequest(), 'dictation:start')
  assert.ok(container.querySelector('[data-record-bar="recording"]'))
  assert.equal(document.activeElement, field(), 'mouse start returns focus to the comment')
  assert.equal(dictationTargetsDocument(), false)
}

try {
  await render(false)
  assert.ok(!mic())
  await render(true)
  assert.ok(mic(), 'the available comment has the composer microphone')

  await start()
  await host('transcription', { text: ' review this' })
  assert.equal(field().value, 'Please review this')
  await key('Escape')
  assert.equal(lastRequest(), 'dictation:cancel')
  assert.equal(field().value, 'Please')
  assert.equal(closed, 0, 'Esc while recording cancels the recording first and leaves the comment open')
  await host('transcription', { text: 'late words' })
  assert.equal(field().value, 'Please')
  await host('status', { status: 'idle' })

  await start()
  await key('Enter')
  assert.equal(lastRequest(), 'dictation:stop')
  assert.deepEqual(saved, [], 'Send waits for the final words')
  await act(async () => {
    receive('transcription', { text: 'read' })
    receive('transcription', { text: 'this' })
    receive('status', { status: 'idle' })
  })
  assert.equal(field().value, 'Please read this')
  assert.deepEqual(saved, [['Please read this', false]])

  await start()
  await click(container.querySelector<HTMLButtonElement>('button[aria-label="Stop"]')!)
  await host('transcription', { text: ' first' })
  await host('status', { status: 'idle' })
  assert.equal(field().value, 'Please read this first')
  assert.equal(saved.length, 1, 'Stop leaves the comment open for editing')

  await start()
  await render(true, false)
  assert.equal(lastRequest(), 'dictation:cancel')
  assert.equal(stopped, 4)
  await click(editorMic())
  assert.equal(lastRequest(), 'dictation:cancel', 'the toolbar waits for the closed comment to finish cancelling')
  await host('transcription', { text: 'from the closed comment' })
  assert.equal(dictationTargetsDocument(), false, 'late text stays out of the document')
  await host('status', { status: 'idle' })
  await click(editorMic())
  assert.equal(dictationTargetsDocument(), true, 'the toolbar can record after the comment closes')
  await host('cancelled')

  // Review of #1296, 2: while the document records, the comment's mic is disabled and says why
  const busyMic = () => container.querySelector<HTMLButtonElement>('button[aria-label^="Dictation is on in the document"]')
  await render(true, false)
  await click(editorMic())
  assert.equal(lastRequest(), 'dictation:prepare')
  await host('ready')
  assert.equal(lastRequest(), 'dictation:start')
  await render(true)
  assert.ok(busyMic(), 'the comment mic names why it waits')
  assert.equal(busyMic()!.disabled, true)
  assert.ok(!mic())

  // Review of #1296, 1: the document's button unmounting mid-recording stops and keeps the words (main's behaviour)
  await render(true, true, false)
  assert.equal(lastRequest(), 'dictation:stop', 'the document stops, never cancels, when its button goes')
  assert.equal(dictationTargetsDocument(), true, 'the words still coming go into the document')
  assert.equal(busyMic()!.disabled, true)
  await host('transcription', { text: 'still for the document' })
  assert.equal(dictationTargetsDocument(), true)
  assert.equal(field().value, 'Please', 'the comment takes none of the document words')
  await host('status', { status: 'idle' })
  assert.equal(dictationTargetsDocument(), false)
  assert.ok(mic() && !mic()!.disabled, 'the comment mic is free again once the host is idle')

  // A fake clock: the release timeout runs on it, never on the machine's (the real-time version flaked on CI, #1417)
  let now = 0
  let nextId = 0
  const due: { at: number; run: () => void; id: number }[] = []
  const clock = {
    setTimeout: (run: () => void, ms: number) => { const id = ++nextId; due.push({ at: now + ms, run, id }); return id },
    clearTimeout: (id: unknown) => { const i = due.findIndex(t => t.id === id); if (i >= 0) due.splice(i, 1) },
  }
  const nextDue = () => due.filter(t => t.at <= now).sort((a, b) => a.at - b.at)[0]
  const advance = (ms: number) => act(async () => {
    now += ms
    for (let next = nextDue(); next; next = nextDue()) {
      due.splice(due.indexOf(next), 1)
      next.run()
    }
  })

  // Review of #1296, 3: a host that never answers lets go of the dictation after the timeout
  const stuck = { document: false, discarding: false }
  assert.equal(claimDictation(stuck), true)
  releaseDictationAfter(stuck, () => false, { timeoutMs: 20, timers: clock })
  await advance(19)
  assert.equal(ownsDictation(stuck), true, 'held until the timeout')
  await advance(1)
  assert.equal(ownsDictation(stuck), false, 'released after the timeout')
  releaseDictation(stuck)

  // Delta review of #1296: the timeout measures the host's silence, and the document keeps its late words after it
  const page = { document: true, discarding: false }
  assert.equal(claimDictation(page), true)
  releaseDictationAfter(page, message => message.type === 'dictation:status' && (message as { status?: string }).status === 'idle', { discard: false, timeoutMs: 30, timers: clock })
  for (let i = 0; i < 5; i++) {
    await advance(29)
    await host('status', { status: 'finishing' })
  }
  assert.equal(ownsDictation(page), true, 'a host still talking keeps the claim, however long transcription takes')
  await advance(29)
  assert.equal(ownsDictation(page), true, 'still held one tick before the timeout')
  await advance(1)
  assert.equal(ownsDictation(page), false, 'a silent host lets go of the busy claim')
  await host('transcription', { text: 'words after the timeout' })
  assert.equal(dictationTargetsDocument(), true, 'a transcription after the timeout still lands in the document')
  await host('status', { status: 'idle' })
  assert.equal(dictationTargetsDocument(), false, 'the host going idle ends it')
} finally {
  await act(async () => root.unmount())
}

console.log('comment dictation passed')
