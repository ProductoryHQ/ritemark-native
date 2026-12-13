import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'
import { createWindow } from '@mixmark-io/domino'
import * as React from 'react'
import { decodeLibraryRequest, LIBRARY_SLIDE_MIME } from '../../../../../src/decks/deckProtocol'

register(`data:text/javascript,${encodeURIComponent(
  "export async function load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context) }",
)}`)

const window = createWindow('<div id="root"></div>')
const { document } = window
const messages: unknown[] = []
let intersections: IntersectionObserverCallback
const observed = new Set<Element>()
Object.assign(window, { scrollTo() {} })
Object.assign(window.HTMLElement.prototype, {
  getBoundingClientRect: () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }),
})
Object.assign(globalThis, {
  window,
  document,
  getComputedStyle: window.getComputedStyle.bind(window),
  React,
  CSS: { escape: (value: string) => value },
  acquireVsCodeApi: () => ({ postMessage: (message: unknown) => messages.push(message) }),
  IntersectionObserver: class {
    constructor(callback: IntersectionObserverCallback) { intersections = callback }
    observe(element: Element) { observed.add(element) }
    unobserve(element: Element) { observed.delete(element) }
  },
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
})

const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { SlideLibraryPanel } = await import('./SlideLibraryPanel')
const container = document.getElementById('root')!
const root = createRoot(container)
const path = 'Clients/North/Workshop.rtms'
const deck = {
  path, name: 'Workshop', topic: false, modified: 8, theme: null, borderless: false,
  slides: [
    { index: 0, id: 'hidden', kind: 'statement', data: { title: 'Skipped cover', skip: true } },
    { index: 1, id: 'start', kind: 'statement', data: { title: 'Cover to show' } },
    { index: 2, id: 'section', kind: 'section', data: { title: 'Practice', number: '1' } },
    { index: 3, id: 'exercise', kind: 'statement', data: { title: 'Try it' } },
    { index: 4, kind: 'statement', data: { title: 'Older slide' } },
  ],
}
const active = { path: 'Destination.rtms', name: 'Destination', count: 2, current: 0 }
const state = {
  type: 'library/state', enabled: true, project: true, assets: {}, themes: {}, active, query: '', projectName: 'Project',
  decks: [
    { ...deck, name: 'Older', path: 'Clients/North/Older.rtms', modified: 3 },
    { ...deck, name: 'Topic', path: 'Slide library/Topic.rtms', topic: true },
    deck,
    { ...deck, name: 'Destination', path: active.path },
  ],
}

function receive(message: object) {
  const event = document.createEvent('Event')
  event.initEvent('message', false, false)
  Object.assign(event, { data: message })
  flushSync(() => window.dispatchEvent(event))
}

function control(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find(button =>
    (button.getAttribute('aria-label') ?? button.textContent?.trim()) === label)
  assert.ok(button, label)
  return button
}

function click(label: string) {
  const event = document.createEvent('MouseEvent')
  event.initEvent('click', true, true)
  flushSync(() => control(label).dispatchEvent(event))
}

test('the panel shows grouped covers and opens the clicked slide in deck order', () => {
  try {
    flushSync(() => root.render(<SlideLibraryPanel />))
    receive(state)
    assert.deepEqual(Array.from(container.querySelectorAll('.deck-lib-deck-name')).map(element => element.textContent), ['Topic', 'Workshop', 'Older'])
    assert.match(container.textContent!, /Other decksClients › North/)
    assert.equal(observed.size, 3)
    const cover = Array.from(container.querySelectorAll('.deck-lib-picture'))[1]
    assert.equal(cover.childNodes.length, 0, 'an offscreen canvas is not mounted')
    Object.defineProperty(cover, 'clientWidth', { value: 128 })
    flushSync(() => intersections([{ target: cover, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))
    assert.match(cover.textContent!, /Cover to show/)
    assert.doesNotMatch(cover.textContent!, /Skipped cover/)
    flushSync(() => intersections([{ target: cover, isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver))
    assert.equal(cover.childNodes.length, 0, 'the canvas unmounts after scrolling away')

    click('Open deck Workshop')
    assert.deepEqual(messages[messages.length - 1], { type: 'library/open', path })
    click('Show 5 slides in Workshop')
    assert.deepEqual(Array.from(container.querySelectorAll('.deck-lib-slide-number')).map(element => element.textContent), ['1', '2', '3', '4', '5'])
    assert.deepEqual(Array.from(container.querySelectorAll('.deck-lib-section [data-library-slide]')).map(element => element.getAttribute('data-library-slide')),
      [`${path}#section`, `${path}#exercise`, `${path}#4`])
    click('Open slide 4, Try it')
    const request = { type: 'library/open-slide', path, index: 3, id: 'exercise' }
    assert.deepEqual(messages[messages.length - 1], request)
    assert.deepEqual(decodeLibraryRequest(messages[messages.length - 1]), request)
    click('Open slide 5, Older slide')
    assert.deepEqual(messages[messages.length - 1], { type: 'library/open-slide', path, index: 4 })
    click('Add slide 4 to this deck')
    assert.deepEqual(messages[messages.length - 1], { type: 'library/insert', path, id: 'exercise' })

    const transfer = new Map<string, string>()
    const drag = document.createEvent('Event')
    drag.initEvent('dragstart', true, true)
    Object.assign(drag, { dataTransfer: { setData: transfer.set.bind(transfer), setDragImage() {} } })
    flushSync(() => control('Open slide 4, Try it').dispatchEvent(drag))
    assert.deepEqual(JSON.parse(transfer.get(LIBRARY_SLIDE_MIME)!), { type: 'library/insert', path, id: 'exercise' })

    receive({ ...state, active: { path, name: deck.name, count: 5, current: 3 } })
    assert.equal(container.querySelectorAll('.deck-lib-slide-number').length, 5, 'opening a slide keeps its deck visible in the panel')
    const escape = document.createEvent('Event')
    escape.initEvent('keydown', true, true)
    Object.assign(escape, { key: 'Escape' })
    flushSync(() => control('All decks').dispatchEvent(escape))
    assert.equal(container.querySelectorAll('.deck-lib-slide-number').length, 0)
  } finally {
    flushSync(() => root.unmount())
  }
})
