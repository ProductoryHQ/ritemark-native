import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'

type ClientRect = (() => DOMRect | null) | null | undefined

const middleware = [
  offset(8),
  flip({ padding: 5 }),
  shift({ padding: { top: 2, bottom: 2, left: 5, right: 5 } }),
]

export function suggestionPopup(element: HTMLElement, contextElement: HTMLElement, initialRect: ClientRect) {
  let clientRect = initialRect
  let revision = 0

  const updatePosition = () => {
    const currentRevision = ++revision
    const rect = clientRect?.()
    if (!rect) {
      element.style.visibility = 'hidden'
      return
    }
    void computePosition({ contextElement, getBoundingClientRect: () => rect }, element, {
      placement: 'bottom-start',
      middleware,
    }).then(({ x, y }) => {
      if (currentRevision !== revision) return
      Object.assign(element.style, { left: `${x}px`, top: `${y}px`, visibility: 'visible' })
    })
  }

  Object.assign(element.style, {
    position: 'absolute', top: '0', left: '0', width: 'max-content', zIndex: '9999', visibility: 'hidden',
  })
  contextElement.ownerDocument.body.appendChild(element)
  const stop = autoUpdate({
    contextElement,
    getBoundingClientRect: () => clientRect?.() ?? new DOMRect(),
  }, element, updatePosition)

  return {
    update(rect: ClientRect) {
      clientRect = rect
      updatePosition()
    },
    destroy() {
      revision++
      stop()
      element.remove()
    },
  }
}
