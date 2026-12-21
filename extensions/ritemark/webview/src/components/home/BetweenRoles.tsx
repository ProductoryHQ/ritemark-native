/**
 * Sprint 193 (Track C): Project home's "Between roles", right under Waiting for you, shown only when a thread
 * between two roles exists (spec "The Between roles view"; the Experience lead, 21 December 2026).
 * - newest 5 rows, then Show all; once open, Show fewer in its place folds back to the newest 5;
 * - a row: the sender's face → the receiver's face, "Writer to Checker · Northwind follow-up · 4 messages", and
 *   Stop at the right (a quiet text button); a stopped row keeps its place in muted ink and reads "Stopped";
 * - a press on the row unfolds the thread in place, oldest first, each message with its face; in an unfolded
 *   stopped thread only, Restart under its last message.
 * The host owns the threads (`src/roles/betweenRoles.ts`); this draws them and sends Stop and Restart.
 * Every name and message is drawn as text.
 */

import { useEffect, useRef, useState } from 'react'
import type { HomeRoleThread, HomeState } from '../../../../src/projects/protocol'
import { Button } from '../ui/button'
import { Icon } from '../ui/Icon'
import { Tooltip } from '../ui/tooltip'
import { FaceAvatar } from '../ai-sidebar/team/FaceAvatar'
import {
  BETWEEN_ROLES_SHOWN, BETWEEN_ROLES_WORDS as words, restartLabel, restartTip, stopLabel, threadLine, threadNotes, whenWords,
} from './homeWords'
import { send } from './homeClient'

const rowDomId = (id: string) => `rh-thread-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`

function ThreadRow({ thread, open, onToggle, now }: { thread: HomeRoleThread; open: boolean; onToggle: () => void; now: number }) {
  const domId = rowDomId(thread.id)
  const notes = threadNotes(thread, now)
  return (
    <li className={`rh-thread${thread.stopped ? ' rh-thread-stopped' : ''}${open ? ' rh-thread-open' : ''}`} data-thread={thread.id}>
      <div className="rh-thread-row">
        {/* The row's own button: a press, Enter or Space unfolds the thread in place */}
        <button
          type="button"
          id={`${domId}-row`}
          className="rh-thread-toggle"
          aria-expanded={open}
          aria-controls={`${domId}-messages`}
          onClick={onToggle}
        >
          <span className="rh-thread-faces" aria-hidden="true">
            <FaceAvatar faceId={thread.fromFace ?? undefined} size={24} faded={thread.stopped} />
            <Icon name="arrow-right" size={12} tone="inherit" />
            <FaceAvatar faceId={thread.toFace ?? undefined} size={24} faded={thread.stopped} />
          </span>
          <span className="rh-thread-copy">
            <span className="rh-thread-line">{threadLine(thread)}</span>
            {notes.map((note) => <span key={note} className="rh-thread-note">{note}</span>)}
          </span>
        </button>
        {thread.stopped
          ? <span className="rh-thread-state">{words.stopped}</span>
          : (
            <Tooltip label={words.stopTip} side="left" asChild>
              <Button
                variant="ghost"
                size="compact"
                className="rh-thread-action"
                aria-label={stopLabel(thread)}
                onClick={() => send({ type: 'home/stop-thread', thread: thread.id })}
              >
                {words.stop}
              </Button>
            </Tooltip>
          )}
      </div>
      {open && (
        <div className="rh-thread-messages" id={`${domId}-messages`} role="region" aria-labelledby={`${domId}-row`}>
          <ol>
            {thread.messages.map((message, index) => (
              <li key={index} className="rh-thread-message">
                <FaceAvatar faceId={message.face ?? undefined} size={20} />
                <div className="rh-thread-message-copy">
                  <div className="rh-thread-message-head">
                    <span className="rh-thread-message-from">{message.fromName}</span>
                    {message.time && <span className="rh-thread-message-when">{whenWords(message.time, now, 'minutes')}</span>}
                  </div>
                  <p className="rh-thread-message-text">{message.text}</p>
                </div>
              </li>
            ))}
          </ol>
          {/* Restart only here, under the last message of an unfolded stopped thread (the Experience lead) */}
          {thread.stopped && (
            <Tooltip label={restartTip(thread.fromName, thread.toName)} side="right" asChild>
              <Button
                variant="ghost"
                size="compact"
                className="rh-thread-action rh-thread-restart"
                aria-label={restartLabel(thread)}
                onClick={() => send({ type: 'home/restart-thread', thread: thread.id })}
              >
                {words.restart}
              </Button>
            </Tooltip>
          )}
        </div>
      )}
    </li>
  )
}

export function BetweenRoles({ threads, openThread, now }: { threads: HomeRoleThread[]; openThread?: HomeState['openThread']; now: number }) {
  const askedIndex = openThread ? threads.findIndex((thread) => thread.id === openThread.id) : -1
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(askedIndex >= 0 ? [openThread!.id] : []))
  const [showAll, setShowAll] = useState(() => askedIndex >= BETWEEN_ROLES_SHOWN)
  // `ritemark.roles.openThread`: each new ask unfolds its thread once, shows it, and gives it the keyboard
  const applied = useRef<number | null>(null)
  useEffect(() => {
    if (!openThread || applied.current === openThread.at) return
    const index = threads.findIndex((thread) => thread.id === openThread.id)
    if (index < 0) return
    applied.current = openThread.at
    setOpen((current) => new Set([...current, openThread.id]))
    if (index >= BETWEEN_ROLES_SHOWN) setShowAll(true)
    window.requestAnimationFrame(() => {
      const row = document.getElementById(`${rowDomId(openThread.id)}-row`)
      row?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      row?.focus({ preventScroll: true })
    })
  }, [openThread, threads])
  if (threads.length === 0) return null
  const shown = showAll ? threads : threads.slice(0, BETWEEN_ROLES_SHOWN)
  const toggle = (id: string) => setOpen((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  return (
    <section className="rh-between" aria-label={words.heading}>
      <h2 className="rh-h3">{words.heading}</h2>
      <ul className="rh-threads">
        {shown.map((thread) => (
          <ThreadRow key={thread.id} thread={thread} open={open.has(thread.id)} onToggle={() => toggle(thread.id)} now={now} />
        ))}
      </ul>
      {/* Show all opens the list; in its place, Show fewer folds it back to the newest 5 (the Experience lead) */}
      {threads.length > BETWEEN_ROLES_SHOWN && (
        <Button variant="link" className="rh-all-threads" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? words.showFewer : words.showAll}
        </Button>
      )}
    </section>
  )
}
