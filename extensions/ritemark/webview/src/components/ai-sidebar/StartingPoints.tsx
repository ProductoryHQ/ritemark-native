/**
 * StartingPoints — the AI's empty sheet (Sprint 140, R8; experience 35, frames
 * 1, 3, 4 and 5): "What shall we work on?", the sentence about what the AI can
 * work across (D2), and at most three starting points chosen by what is open.
 * Word and PDF points depend on the chosen AI. A click puts the words in the
 * message box and the person presses Send. While the box holds the person's
 * own words the points step aside, keeping their room so the box does not move
 * (D4). Replaces 2.0's three examples, which sent at once.
 */

import type { ReactNode } from 'react'
import { Button } from '../ui/button'
import { Tooltip } from '../ui/tooltip'
import { selectStartingPlace, useAISidebarStore } from './store'
import { pickOrigin, roleStartingHeading, roleStartingSentence, startingPointsFor, startingSentence } from './startingPointWords'
import { roleIdOfConversation } from './team/teamModel'

export function StartingPoints({ aiName, notice, onPicked, sentence = true }: { aiName: string; notice?: ReactNode; onPicked?: () => void; sentence?: boolean }) {
  const place = useAISidebarStore(selectStartingPlace)
  const hasAbout = useAISidebarStore((s) => s.startingPlace?.hasAbout ?? false)
  // Sprint 183 PR 8: while the ready request is due, it is the first point, whatever is open
  const readyRequest = useAISidebarStore((s) => s.startingPlace?.readyRequest ?? null)
  const composerEmpty = useAISidebarStore((s) => s.composerEmpty)
  const fillComposer = useAISidebarStore((s) => s.fillComposer)
  const points = place ? startingPointsFor(place, { hasAbout, readyRequest }) : []
  // Sprint 186 (R7): in a role's chat the sheet speaks as the role; the conversations panel (no sentence) stays general
  const roleName = useAISidebarStore((s) => {
    if (!sentence) return null
    const id = roleIdOfConversation(s.conversations, s.hostConversations, s.activeConversationId)
    return id ? s.teamRoles.find((r) => r.id === id)?.name ?? null : null
  })
  return (
    <div className={`flex flex-col justify-center px-4 py-6 ${roleName ? 'flex-auto shrink-0' : 'flex-1 overflow-y-auto'}`}>
      {notice && <div className="mb-4 text-left">{notice}</div>}
      <h2 className="m-0 text-center text-[17px] font-semibold leading-6 text-[var(--r-ink-strong)]">{roleName ? roleStartingHeading(roleName) : 'What shall we work on?'}</h2>
      {/* The conversations panel draws the heading and the points only (experience 29, frame 3) */}
      {sentence && <p className="m-0 mt-2 text-center text-[13px] leading-5 text-[var(--r-ink-muted)]">{roleName ? roleStartingSentence(roleName, aiName) : startingSentence(aiName)}</p>}
      {points.length > 0 && (
        <ul
          className="m-0 mt-4 grid list-none gap-2 p-0"
          aria-label="Starting points"
          aria-hidden={!composerEmpty}
          style={{ visibility: composerEmpty ? 'visible' : 'hidden' }}
        >
          {points.map((point) => (
            <li key={point.label} className="min-w-0">
              <Tooltip label="Puts this in the message box, ready for Send" className="block w-full">
                <Button
                  type="button"
                  variant="ghost"
                  tabIndex={composerEmpty ? 0 : -1}
                  className="h-auto w-full justify-start whitespace-normal rounded-lg bg-[var(--r-surface)] px-3 py-2 text-left text-[13px] font-normal leading-5 text-[var(--r-ink-strong)] shadow-[0_0_0_1px_var(--r-hairline)] hover:bg-[var(--r-surface-soft)]"
                  onClick={() => {
                    onPicked?.()
                    fillComposer(point.text, point.cursor, place ? pickOrigin(point, place) : undefined)
                  }}
                >
                  {/* #1190 (the Experience lead, 4 December 2026): a starting point wraps onto a second line in a narrow
                      column and never ends in a "…" it didn't write */}
                  <span className="min-w-0 [overflow-wrap:anywhere]">{point.label}</span>
                </Button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
