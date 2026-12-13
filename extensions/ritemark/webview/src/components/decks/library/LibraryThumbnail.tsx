import { memo, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import type { AgendaDrawing } from '../../../../../src/decks/blocks/agenda'
import { AgendaContext } from '../slide/agendaContext'
import { SlideCanvas } from '../slide/SlideCanvas'

type CanvasProps = ComponentProps<typeof SlideCanvas>
type Props = Omit<CanvasProps, 'width'> & { agenda: AgendaDrawing | null }

const visibility = new Map<Element, (visible: boolean) => void>()
let observer: IntersectionObserver | undefined

/** Keep the cell's size while mounting only the slide canvases near the viewport. */
export const LibraryThumbnail = memo(function LibraryThumbnail({ agenda, ...props }: Props) {
  const frame = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const element = frame.current
    if (!element) return
    element.setAttribute('inert', '')
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) visibility.get(entry.target)?.(entry.isIntersecting)
    }, { rootMargin: '160px 0px' })
    visibility.set(element, setVisible)
    observer.observe(element)
    return () => {
      observer?.unobserve(element)
      visibility.delete(element)
    }
  }, [])

  useLayoutEffect(() => {
    const element = frame.current
    if (!visible || !element) return
    const measure = () => setWidth(element.clientWidth)
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(element)
    return () => resize.disconnect()
  }, [visible])

  return (
    <div ref={frame} className="deck-lib-picture" aria-hidden="true">
      <AgendaContext.Provider value={agenda}>
        {visible && width > 0 ? <SlideCanvas {...props} width={width} /> : null}
      </AgendaContext.Provider>
    </div>
  )
})
