import * as domino from '@mixmark-io/domino'
import { BubbleMenuView, type BubbleMenuViewProps } from '@tiptap/extension-bubble-menu'

export function rect(left: number, top: number, width: number, height: number): DOMRect {
  const bounds = { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height }
  return { ...bounds, toJSON: () => bounds }
}

export function layout(element: HTMLElement, bounds: DOMRect) {
  Object.defineProperties(element, {
    getBoundingClientRect: { value: () => bounds },
    clientWidth: { value: bounds.width },
    clientHeight: { value: bounds.height },
    clientLeft: { value: 0 },
    clientTop: { value: 0 },
    scrollLeft: { value: 0 },
    scrollTop: { value: 0 },
    offsetWidth: { value: bounds.width },
    offsetHeight: { value: bounds.height },
  })
}

export function placementDocument(html: string) {
  const { createWindow } = domino as unknown as { createWindow(html: string): Window & typeof globalThis }
  const window = createWindow(`<!doctype html><html><body>${html}</body></html>`)
  Object.assign(globalThis, {
    window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  })
  Object.defineProperties(window, { pageXOffset: { value: 0 }, pageYOffset: { value: 0 }, scrollX: { value: 0 }, scrollY: { value: 0 } })
  layout(window.document.documentElement, rect(0, 0, 1200, 900))
  layout(window.document.body, rect(0, 0, 1200, 900))
  const computedStyle = window.getComputedStyle.bind(window)
  Object.defineProperty(window, 'getComputedStyle', { value: (element: HTMLElement) => {
    const style = computedStyle(element)
    // Supply browser defaults Domino leaves out. Width/height follow the
    // unscaled element layout, while getBoundingClientRect measures the screen.
    return {
      position: style.position || 'static',
      overflow: style.overflow || 'visible',
      width: `${element.offsetWidth}px`,
      height: `${element.offsetHeight}px`,
      display: 'block',
      transform: 'none',
      perspective: 'none',
      filter: 'none',
      backdropFilter: 'none',
      direction: 'ltr',
    }
  } })
  Object.assign(globalThis, { getComputedStyle: window.getComputedStyle.bind(window) })
  return window.document
}

export async function placeBubble(props: Omit<BubbleMenuViewProps, 'pluginKey' | 'shouldShow'>) {
  const plugin = new BubbleMenuView({ ...props, pluginKey: 'formatting', shouldShow: () => true })
  try {
    await new Promise(resolve => setImmediate(resolve))
    const { left, top, visibility, position } = props.element.style
    return { left: parseFloat(left), top: parseFloat(top), hidden: visibility === 'hidden', position }
  } finally {
    plugin.destroy()
  }
}
