/**
 * Sprint 167 PR 4: a box of its own for the slide's bubble menu, in the slide's frame.
 *
 * TipTap 2 moved a React-owned menu element out of the frame. Inserting a
 * picture control before it could blank the slide. The box stays in the frame
 * as a stable sibling. TipTap 3 portals the menu children into its own container.
 */
import type { ReactNode } from 'react'

export function BubbleMenuBox({ children }: { children: ReactNode }) {
  return <div className="deck-bubble-box" style={{ display: 'contents' }}>{children}</div>
}
