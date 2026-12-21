/**
 * Home (Sprint 134, R4, R11, R13): the project's own page, first tab on the desk.
 * - the cover (Ritemark's picture, or the project's own) with Change image;
 * - the project's mark and name, the folder it works in (opens Documents), its line;
 * - Waiting for you, with what waits in the other projects;
 * - Between roles: the threads roles write to each other, with Stop and Restart (Sprint 193, `BetweenRoles.tsx`);
 * - at most one guidance card under it, chosen by the host: the ready request,
 *   Quick Look, What moved, or the open-source card;
 * - Start something: Text, Table, Deck (flag `decks`), Web page;
 * - Last changed; an empty project's drop target (experience 29, frame 1);
 * - a project of the list whose folder is not found (experience 33, frame 2).
 *
 * The host owns the state (`src/views/HomePanel.ts`); this page draws it and
 * sends what the person does. Every name is drawn as text, never as markup.
 */

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import type { HomeMessage, HomeState } from '../../../../src/projects/protocol'
import { Button, wholeWordsTip } from '../ui/button'
import { Icon } from '../ui/Icon'
import { Tooltip } from '../ui/tooltip'
import {
  HOME_WORDS as words, backHomeWords, documentsLabel, emptyProjectWords, folderBreadcrumb, middleCut,
  movedSettingsWords, noteEndsOn, othersWords, projectLineLabel, recentIcon, removedElsewhereWords,
  startCards, switchBackWords, switchedWords, SWITCH_NOTE_MS, waitingAction, waitingCountLabel,
  waitingIcon, waitingWords, whenWords,
} from './homeWords'
import { ConversationBubbleIcon } from '../ai-sidebar/ConversationBubbleIcon'
import { FaceAvatar } from '../ai-sidebar/team/FaceAvatar'
import { send } from './homeClient'
import { usePageDrawn } from '../../lib/pageDrawn'
import { GuidanceCard } from './GuidanceCards'
import { BetweenRoles } from './BetweenRoles'
import './home.css'

function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])
  return now
}

function ProjectLine({ line }: { line: string }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(line)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) setDraft(line)
  }, [line, editing])
  useEffect(() => {
    if (editing) input.current?.focus()
  }, [editing])
  const save = () => {
    setEditing(false)
    if (draft.trim() !== line) send({ type: 'home/set-line', line: draft })
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') save()
    if (event.key === 'Escape') {
      setDraft(line)
      setEditing(false)
    }
  }
  if (editing) {
    return (
      <input
        ref={input}
        className="rh-line-input"
        value={draft}
        maxLength={200}
        aria-label={words.projectLine}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={save}
        onKeyDown={onKey}
      />
    )
  }
  return (
    <Tooltip label={line ? words.editLine : words.writeLine} asChild>
      <Button variant="ghost" className={`rh-line${line ? '' : ' empty'}`} onClick={() => setEditing(true)} aria-label={projectLineLabel(line)}>
        <span>{line || words.addLine}</span>
      </Button>
    </Tooltip>
  )
}

// A layout effect in the page, a plain effect when the page is rendered to markup (the tests)
const useLayoutEffectInPage = typeof document === 'undefined' ? useEffect : useLayoutEffect

/** Keep the missing folder's path readable when a person needs to find it again. */
function PlaceText({ place }: { place: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState({ text: place, wrap: false })
  useLayoutEffectInPage(() => {
    const span = ref.current
    const owner = span?.parentElement
    const container = owner?.parentElement
    if (!span || !owner || !container) return
    const canvas = document.createElement('canvas').getContext('2d')
    const measure = () => {
      if (!canvas) return
      canvas.font = getComputedStyle(span).font
      const room = container.clientWidth - (owner.offsetWidth - span.offsetWidth)
      setCut(room <= 0 ? { text: place, wrap: true } : middleCut(place, (text) => canvas.measureText(text).width <= room))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    void document.fonts?.ready.then(measure)
    return () => observer.disconnect()
  }, [place])
  return <span ref={ref} className={`rh-place-text${cut.wrap ? ' rh-place-wrap' : ''}`}>{cut.text}</span>
}

function Head({ state }: { state: HomeState }) {
  const { project } = state
  const breadcrumb = folderBreadcrumb(project.place, project.name, state.platform)
  return (
    <>
      <span className="rh-mark" aria-hidden="true">{project.mark}</span>
      <h1 className="rh-name">{project.name}</h1>
      <div className="rh-meta">
        <Tooltip label={<><span className="block break-all">{project.place}</span><span className="block">{words.openDocuments}</span></>} asChild>
          <Button variant="ghost" className="rh-place" onClick={() => send({ type: 'home/open-documents' })} aria-label={documentsLabel(project.place)}>
            <Icon name="folder-simple" size={14} tone="inherit" />
            <span className="rh-place-text">{breadcrumb}</span>
          </Button>
        </Tooltip>
        <ProjectLine line={project.line} />
      </div>
    </>
  )
}

function WhatMoved({ state }: { state: HomeState }) {
  return (
    <section className="rh-card" aria-label={words.movedLabel}>
      <div className="rh-card-head">
        <span className="rh-version">{words.movedVersion}</span>
        {words.movedHeading}
        <Tooltip label={words.movedTip} className="rh-card-action">
          <Button variant="outline" size="sm" onClick={() => send({ type: 'home/what-moved-seen' })}>{words.gotIt}</Button>
        </Tooltip>
      </div>
      <div className="rh-moved"><span className="rh-ic"><Icon name="terminal" size={12} tone="inherit" /></span><span><b>{words.movedTerminal}</b> {words.movedTerminalNote}</span></div>
      {state.copilotChat && <div className="rh-moved"><span className="rh-ic"><Icon name="dots-three" size={12} tone="inherit" /></span><span><b>{words.movedCopilot}</b> {words.movedCopilotNote}</span></div>}
      <div className="rh-moved"><span className="rh-ic"><Icon name="user" size={12} tone="inherit" /></span><span><b>{words.movedSettings}</b> {movedSettingsWords(state.platform)}</span></div>
    </section>
  )
}

function OtherProjects({ state }: { state: HomeState }) {
  const others = othersWords(state.others, state.waiting.items.length)
  return others && <p className="rh-sub rh-other-projects">{others} {words.othersNote}</p>
}

function Waiting({ state, now }: { state: HomeState; now: number }) {
  const { waiting } = state
  return (
    <section className="rh-waiting" aria-label={words.waiting}>
      <h2 className="rh-h3 rh-heading-lead">
        {words.waiting}
        {waiting.count !== null && waiting.count > 0 && <span className="rh-count" aria-label={waitingCountLabel(waiting.count)}>{waiting.count > 99 ? '99+' : waiting.count}</span>}
      </h2>
      <div className="rh-waiting-list">
        {waiting.items.map((item) => {
          const content = waitingWords(item)
          const action = waitingAction(item)
          const questionDetail = item.kind === 'question' && item.detail && content.tag
          const status = action.state ?? content.tag
          const time = whenWords(item.since, now, 'minutes')
          return (
            <Fragment key={item.id}>
              {/* A click anywhere on the card opens it, as the whole row did before (#1231's README); the button is the keyboard's way in. */}
              <div
                className={`rh-wait-card${action.isDecision ? ' rh-wait-decision' : ''}`}
                onClick={() => send({ type: 'home/open-waiting', id: item.id })}
              >
                <span className={`rh-wait-icon${item.face ? ' rh-wait-face' : ''}`}>
                  {/* Sprint 198 (the Experience lead): a role's comment reply shows the role's face, as the team rail does,
                      so two Checker rows look the same; without a role the icon stays */}
                  {/* Sprint 194 (the Experience lead, 18 December 2026): a role's unasked message is in the role's
                      colours, as on the history dot: red while it waits for a yes, the accent when only unread */}
                  {item.face
                    ? <FaceAvatar faceId={item.face} size={36} />
                    : item.role && !item.commentReply
                    ? <span data-role-wait={item.roleWaitsForYes ? 'yes' : 'unread'} style={{ color: item.roleWaitsForYes ? 'var(--r-error)' : 'var(--r-accent)' }}><Icon name="chat-circle" size={16} tone="inherit" /></span>
                    : item.source === 'chat' && item.kind === 'reply' && item.colorSlot !== null
                    ? <ConversationBubbleIcon identityColorSlot={item.colorSlot} size={16} />
                    : <Icon name={waitingIcon(item)} size={16} tone="inherit" />}
                </span>
                <div className="rh-wait-copy">
                  <div className={`rh-wait-title${content.documentName !== undefined ? ' rh-comment-reply' : ''}`} id={`rh-wait-title-${item.id}`}>
                    {content.documentName !== undefined
                      ? <>
                          <span className="shrink-0">{`${content.text}\u00a0`}</span>
                          <Tooltip label={<span className="[overflow-wrap:anywhere]">{content.documentName}</span>} asChild>
                            <span className="min-w-0 truncate">{content.documentName}</span>
                          </Tooltip>
                        </>
                      : content.quote === undefined
                      ? questionDetail || content.text
                      : <><span>{`${content.text} “`}</span><span className="rh-quote">{content.quote}</span><span>”</span></>}
                  </div>
                  <div className="rh-wait-meta" id={`rh-wait-meta-${item.id}`}>
                    {status && <span className="rh-wait-status">{status}</span>}
                    {questionDetail && <> · <span>{content.text}</span></>}
                    {status && time && ' · '}
                    <span>{time}</span>
                  </div>
                </div>
                {/* To its left, so the tip never covers the next card (the Experience lead, 13 December 2026). */}
                <Tooltip label={action.tip} side="left" asChild>
                <Button
                  variant={action.isDecision ? 'default' : 'outline'}
                  size="sm"
                  className="rh-wait-action"
                  aria-labelledby={`rh-wait-action-${item.id} rh-wait-title-${item.id}`}
                  aria-describedby={`rh-wait-meta-${item.id}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    send({ type: 'home/open-waiting', id: item.id })
                  }}
                >
                  <span id={`rh-wait-action-${item.id}`}>{action.label}</span>
                </Button>
                </Tooltip>
              </div>
            </Fragment>
          )
        })}
      </div>
      <OtherProjects state={state} />
    </section>
  )
}

/**
 * `lead`: nothing waits, so Start something takes the large heading. `calm`: no guidance card
 * shows either, so "Nothing waits for you here." may be said; a guidance card is something
 * waiting (the Experience lead, 13 December 2026). "Can't tell" is said either way.
 */
function StartSomething({ state, lead, calm }: { state: HomeState; lead: boolean; calm: boolean }) {
  const cards = startCards(state.decksEnabled)
  return (
    <section className="rh-start" aria-label={words.start}>
      <h2 className={lead ? 'rh-h3 rh-heading-lead' : 'rh-h3'}>{words.start}</h2>
      <div className="rh-tiles">
        {cards.map((start) => (
          <Tooltip key={start.kind} label={start.tip} asChild>
            <Button variant="outline" className="rh-tile" onClick={() => send({ type: 'home/start', kind: start.kind })}>
              <span className="rh-ic"><Icon name={start.icon} size={16} tone="inherit" /></span>
              {start.name}
            </Button>
          </Tooltip>
        ))}
      </div>
      {lead && (
        <>
          {(state.waiting.count === null || calm) && (
            <p className="rh-sub rh-calm">
              <Icon name={state.waiting.count === null ? 'info' : 'check-circle'} size={16} tone="inherit" />
              {state.waiting.count === null ? words.waitingUnknown : words.nothingWaits}
            </p>
          )}
          <OtherProjects state={state} />
        </>
      )}
    </section>
  )
}

function LastChanged({ state, now }: { state: HomeState; now: number }) {
  if (!state.recent || state.recent.length === 0) return null
  return (
    <section className="rh-recent" aria-label={words.recent}>
      <h2 className="rh-h3">{words.recent}</h2>
      <ul className="rh-files">
        {state.recent.map((file) => (
          <li key={file.id}>
            <Tooltip label={words.openRecent} asChild>
              <Button variant="ghost" className="rh-file" onClick={() => send({ type: 'home/open-recent', id: file.id })}>
                <Icon name={recentIcon(file)} size={14} tone="muted" />
                <span className="rh-file-name">{file.name}{file.extension && <span className="rh-ext">{file.extension}</span>}</span>
                {file.folder && <span className="rh-where">{file.folder}</span>}
                <span className="rh-when">{whenWords(file.changedAt, now, 'days')}</span>
              </Button>
            </Tooltip>
          </li>
        ))}
      </ul>
      <Tooltip label={words.openDocuments} asChild>
        <Button variant="link" className="rh-all-documents" onClick={() => send({ type: 'home/open-documents' })}>{words.allDocuments}</Button>
      </Tooltip>
    </section>
  )
}

function DropFiles() {
  const [over, setOver] = useState(false)
  const accepts = (event: DragEvent) => Array.from(event.dataTransfer.types).some((type) => type === 'text/uri-list' || type === 'Files')
  return (
    <section className="rh-bring-work" aria-label={words.bringWork}>
      <h2 className="rh-h3">{words.orBringWork}</h2>
      <div
        className={`rh-drop${over ? ' over' : ''}`}
        onDragOver={(event) => {
          if (!accepts(event)) return
          event.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault()
          setOver(false)
          const uris = (event.dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('file:'))
          if (uris.length > 0) send({ type: 'home/drop-files', uris: uris.slice(0, 200) })
          else send({ type: 'home/add-files' })
        }}
      >
        <span className="rh-ic"><Icon name="tray-arrow-down" size={16} tone="inherit" /></span>
        <span className="rh-drop-text"><b>{words.dropFiles}</b>{words.dropDescription}</span>
        <Tooltip label={words.chooseFilesTip} className="rh-drop-action">
          <Button variant="outline" size="sm" onClick={() => send({ type: 'home/add-files' })}>{words.chooseFiles}</Button>
        </Tooltip>
      </div>
    </section>
  )
}

function Missing({ state }: { state: HomeState }) {
  const missing = state.missing!
  return (
    <div className="rh-desk">
      <div className="rh-fit">
      <div className="rh-page no-cover">
        <span className="rh-mark muted" aria-hidden="true">{missing.mark}</span>
        <h1 className="rh-name">{missing.name}</h1>
        <section className="rh-missing" aria-label={words.missingLabel}>
          {/* What Find it… or Remove said, here in the box where the person is (S43) */}
          {state.notice && <p className="rh-missing-notice" role="status"><Icon name="info" size={14} tone="inherit" />{state.notice}</p>}
          <h3>{words.missingHeading}</h3>
          <p>{words.missingDescription}</p>
          <span className="rh-path"><Icon name="folder-simple" size={14} tone="inherit" /><PlaceText place={missing.place} /></span>
          <div className="rh-actions">
            <Tooltip label={words.findFolderTip}>
              <Button size="sm" onClick={() => send({ type: 'home/find-missing', id: missing.id })}><Icon name="magnifying-glass" size={14} tone="inherit" />{words.findFolder}</Button>
            </Tooltip>
            <Tooltip label={words.removeFolderTip}>
              <Button variant="outline" size="sm" onClick={() => send({ type: 'home/remove-missing', id: missing.id })}>{words.removeFolder}</Button>
            </Tooltip>
          </div>
          {missing.here
            ? <p className="rh-foot">{words.removedHere}</p>
            : <p className="rh-foot">{removedElsewhereWords(state.project.name)}</p>}
        </section>
        {/* The open project's own folder gone (S53): there is no Home of its own to go back to */}
        {!missing.here && (
          <div style={{ marginTop: 16 }}>
            <Tooltip label={backHomeWords(state.project.name)} className="rh-back">
              <Button variant="ghost" size="sm" onClick={() => send({ type: 'home/dismiss-missing' })}><Icon name="caret-left" size={12} tone="inherit" /><span className="rh-back-name">{state.project.name}</span></Button>
            </Tooltip>
          </div>
        )}
      </div>
      </div>
    </div>
  )
}

export function HomeView({ state, coverDefault, now }: { state: HomeState; coverDefault: string; now: number }) {
  if (state.missing) return <Missing state={state} />
  const cover = state.project.coverUrl ?? coverDefault
  const hasWaiting = state.waiting.items.length > 0 || (state.waiting.count ?? 0) > 0
  const waiting = <Waiting key="waiting" state={state} now={now} />
  const hasGuidance = state.guidance != null
  const start = <StartSomething key="start" state={state} lead={!hasWaiting} calm={!hasGuidance} />
  const guidance = <GuidanceCard key="guidance" guidance={state.guidance} whatMoved={<WhatMoved state={state} />} />
  // Sprint 193 (Track C): right under Waiting for you, only when a thread between roles exists
  const between = <BetweenRoles key="between" threads={state.betweenRoles ?? []} openThread={state.openThread} now={now} />
  return (
    <div className="rh-desk">
      <div className="rh-fit">
      <div className="rh-cover" style={{ backgroundImage: `url("${cover.replace(/"/g, '%22')}")` }} role="img" aria-label={words.cover}>
        {/* #566: on the shared rule, its icon alone when its first word doesn't fit; the words first in its tooltip */}
        <Tooltip label={wholeWordsTip(words.changeImage, words.changeImageTip)} className="rh-change">
          <Button className="rh-chip-button" iconWhenNarrow onClick={() => send({ type: 'home/change-cover' })}><Icon name="image" size={14} tone="inherit" />{words.changeImage}</Button>
        </Tooltip>
      </div>
      <main className="rh-page">
        <Head state={state} />
        {/* An empty project says so (R4; experience 29, frame 1). */}
        {state.empty && <p className="rh-sub rh-empty-line">{emptyProjectWords(state.project.name)}</p>}
        {state.notice && (
          <div className="rh-notice" role="status">
            <Icon name="info" size={14} tone="inherit" />
            <span>{state.notice}</span>
            <Tooltip label={words.hideNote} className="rh-notice-action">
              <Button variant="ghost" size="sm" onClick={() => send({ type: 'home/dismiss-notice' })}>{words.ok}</Button>
            </Tooltip>
          </div>
        )}
        <div className="rh-sections">
          {/* The guidance card always sits directly before Start something. */}
          {hasWaiting ? [waiting, between, guidance, start] : [between, guidance, start]}
          {state.empty ? <DropFiles /> : <LastChanged state={state} now={now} />}
        </div>
      </main>
      </div>
      {state.switchedFrom && <SwitchNote here={state.project.name} from={state.switchedFrom.name} />}
    </div>
  )
}

/**
 * "Switched to … kept as you left it." with Go back (experience 3, frame 3; Sprint 142 R3, #557). One line at the
 * desk's foot. It goes 6 seconds after it shows, held while the pointer is on it or it has the keyboard's focus,
 * and at once when the person starts something on Home: a press outside it, a key, files dragged over, or Home
 * losing the keyboard to the rest of the window. The host ends it for a tab chosen or a message sent.
 */
function SwitchNote({ here, from }: { here: string; from: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const gone = useRef(false)
  const end = useCallback(() => {
    if (gone.current) return
    gone.current = true
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduce) {
      send({ type: 'home/dismiss-switched' })
      return
    }
    setLeaving(true)
    window.setTimeout(() => send({ type: 'home/dismiss-switched' }), 160)
  }, [])
  // Six seconds, started again whenever the pointer and the focus have both left it
  useEffect(() => {
    if (hovered || focused) return
    const timer = window.setTimeout(end, SWITCH_NOTE_MS)
    return () => window.clearTimeout(timer)
  }, [hovered, focused, end])
  // At once, when the person starts something on Home
  useEffect(() => {
    const shownAt = Date.now()
    const inside = (target: EventTarget | null) => target instanceof Node && Boolean(ref.current?.contains(target))
    const onPointer = (event: PointerEvent) => {
      if (noteEndsOn({ type: 'pointerdown', insideNote: inside(event.target) })) end()
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (noteEndsOn({ type: 'keydown', insideNote: inside(event.target), key: event.key })) end()
    }
    const onDrag = (event: globalThis.DragEvent) => {
      const files = Array.from(event.dataTransfer?.types ?? []).some((type) => type === 'Files' || type === 'text/uri-list')
      if (noteEndsOn({ type: 'dragenter', insideNote: false, files })) end()
    }
    // The window settling after the switch can move the focus; only the person's own move ends the note
    const onBlur = () => {
      if (Date.now() - shownAt > 1500) end()
    }
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('dragenter', onDrag, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('dragenter', onDrag, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [end])
  return (
    <div
      ref={ref}
      className={`rh-toast${leaving ? ' leaving' : ''}`}
      role="status"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false)
      }}
    >
      <span>{switchedWords(here, from)}</span>
      <Tooltip label={switchBackWords(from)}>
        <Button variant="ghost" size="sm" className="rh-toast-action" onClick={() => send({ type: 'home/go-back' })}>{words.goBack}</Button>
      </Tooltip>
      <Tooltip label={words.hideNote}>
        <Button variant="ghost" size="icon-sm" className="rh-toast-action" aria-label={words.hideNote} onClick={() => send({ type: 'home/dismiss-switched' })}><Icon name="x" size={12} tone="inherit" /></Button>
      </Tooltip>
    </div>
  )
}

export function HomePage() {
  const root = document.getElementById('root')
  const coverDefault = root?.getAttribute('data-cover') ?? ''
  const [state, setState] = useState<HomeState | null>(null)
  const now = useNow()
  useEffect(() => {
    const onMessage = (event: MessageEvent<HomeMessage>) => {
      if (event.data?.type === 'home/state') setState(event.data.state)
    }
    window.addEventListener('message', onMessage)
    send({ type: 'home/ready' })
    return () => window.removeEventListener('message', onMessage)
  }, [])
  usePageDrawn(state !== null) // Sprint 152, PR 3: the shell's loading look stays until Home is drawn
  if (!state) return <div className="rh-desk" aria-busy="true" />
  return <HomeView state={state} coverDefault={coverDefault} now={now} />
}
