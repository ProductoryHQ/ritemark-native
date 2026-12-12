import type { BubbleMenuProps } from '@tiptap/react/menus'

const gap = 10

export function formattingBubbleOptions(slide: boolean, boundary?: HTMLElement): NonNullable<BubbleMenuProps['options']> {
  const horizontalPadding = { left: 5, right: 5 }
  return {
    strategy: slide ? 'fixed' : 'absolute',
    placement: slide ? 'top-start' : 'top',
    offset: gap,
    // TipTap runs flip and shift before offset. Include the gap in the tested edges.
    flip: ({ placement }) => ({
      boundary,
      padding: {
        ...horizontalPadding,
        top: 5 + (placement.startsWith('top') ? gap : 0),
        bottom: 5 + (placement.startsWith('bottom') ? gap : 0),
      },
      ...(slide ? { fallbackPlacements: ['bottom-start'], crossAxis: false } : {}),
    }),
    shift: ({ placement }) => {
      const verticalOffset = placement.startsWith('top') ? -gap : gap
      return {
        boundary,
        padding: { ...horizontalPadding, top: 2 - verticalOffset, bottom: 2 + verticalOffset },
        crossAxis: slide,
      }
    },
    hide: boundary ? { boundary, strategy: 'referenceHidden' } : false,
  }
}
