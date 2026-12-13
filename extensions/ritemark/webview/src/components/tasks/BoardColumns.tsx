/**
 * BoardColumns — the Board tab (Sprint 130, design.md §4): Ideas, To do, Doing
 * and Done side by side. Cards move by drag and drop (native HTML5, as the
 * flow node palette) or, from the keyboard, with More actions → Move to….
 * A card that waits on the user has an accent bar and a "Your move" tag (amber
 * when an agent is blocked). Doing's header carries the Doing limit.
 */

import { useState } from 'react'
import type { BoardCardView, BoardSnapshot, CardStage } from '../../../../src/taskBoard/protocol'
import { CARD_STAGES } from '../../../../src/taskBoard/cardTypes'
import { WIP_LIMIT_MAX } from '../../../../src/taskBoard/protocol'
import { cn } from '../../lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu'
import { Icon } from '../ui/Icon'
import { Tooltip } from '../ui/tooltip'
import { act, moveCard, useBoardUi } from './boardUi'
import { useSavingStage } from './boardClient'
import type { BoardTab } from '../../../../src/taskBoard/protocol'
import { CardMenu } from './CardMenu'
import { CardGlyph, GivePromptPanel, HeaderIconButton, StateGlyph, TitleField, toneClass, useNow, usePresenter } from './CardParts'
import { Button } from '../ui/button'
import { DONE_WINDOW_DAYS, STAGE_NAMES, aiPeopleName, emptyTasksWords, finishedRecently, type CardPresentation } from './taskCopy'
import { OnlineCards } from './OnlineCards'
import { UnreadableCards } from './UnreadableCards'
import { cardRole } from './giveRoles'
import { FaceAvatar } from '../ai-sidebar/team/FaceAvatar'

const HINTS: Record<CardStage, string> = {
  idea: 'Ideas an agent can weigh up.',
  todo: 'Add a task.',
  doing: 'Tasks you give to an agent show up here.',
  done: 'Finished tasks collect here.',
}
const DONE_SHOWN = 10
const DRAG_TYPE = 'application/x-ritemark-card'

export function BoardColumns({ snapshot, onShowTab }: { snapshot: BoardSnapshot; onShowTab?: (tab: BoardTab) => void }) {
  const now = useNow()
  const present = usePresenter(snapshot, now)
  const [adding, setAdding] = useState<CardStage | null>(null)
  const [allDone, setAllDone] = useState(false)
  const [drop, setDrop] = useState<{ stage: CardStage; beforeId: string | null } | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)

  const column = (stage: CardStage) =>
    snapshot.cards.filter((card) => card.stage === stage && !(stage === 'idea' && card.dropped))
  // Done shows the last four weeks; older work is in the Log (D15).
  const allDoneCards = column('done')
  const recentDone = allDoneCards.filter((card) => finishedRecently(card, now))
  const olderDone = allDoneCards.length - recentDone.length
  const archiveAllDone = async () => {
    const answer = await act({ type: 'board/archive-done' })
    if (answer.ok && answer.count) {
      useBoardUi.getState().showNotice(`Archived ${answer.count} card${answer.count === 1 ? '' : 's'}. They are at the bottom of the Tasks side bar.`)
    }
  }

  const onDrop = (stage: CardStage) => {
    const id = dragging
    const target = drop
    setDrop(null)
    setDragging(null)
    if (!id || !target || target.stage !== stage) return
    if (target.beforeId === id) return
    void moveCard(id, stage, target.beforeId ? { beforeCardId: target.beforeId } : { atEnd: true })
  }

  // Sprint 140 (R9; experience 29, frame 2): an empty board says what Tasks are for; New task stays on the bar.
  if (snapshot.cards.length === 0 && snapshot.archived.length === 0 && snapshot.unreadable.length === 0 && !snapshot.online?.length) {
    return <EmptyBoard ai={aiPeopleName(snapshot.defaultRuntime)} />
  }

  return (
    <>
      <div className="tb-cols">
        {CARD_STAGES.map((stage) => {
          const all = stage === 'done' ? recentDone : column(stage)
          const cards = stage === 'done' && !allDone ? all.slice(0, DONE_SHOWN) : all
          return (
            <section
              key={stage}
              className={cn('tb-col', drop?.stage === stage && 'drop')}
              aria-label={STAGE_NAMES[stage]}
              onDragOver={(event) => {
                if (!dragging) return
                event.preventDefault()
                // The card under the pointer: drop before it, or at the end.
                const tiles = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-card]'))
                const before = tiles.find((tile) => {
                  const box = tile.getBoundingClientRect()
                  return event.clientY < box.top + box.height / 2
                })
                const beforeId = before?.dataset.card ?? null
                if (drop?.stage !== stage || drop.beforeId !== beforeId) setDrop({ stage, beforeId })
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null)
              }}
              onDrop={(event) => {
                event.preventDefault()
                onDrop(stage)
              }}
            >
              <div className="tb-colhead">
                {STAGE_NAMES[stage]}{' '}
                {stage === 'doing' ? <DoingLimit snapshot={snapshot} /> : <span className="n">{all.length}</span>}
                {stage === 'idea' || stage === 'todo' ? (
                  <HeaderIconButton
                    icon="plus"
                    label={stage === 'idea' ? 'Add an idea' : 'Add a task'}
                    tip={stage === 'idea' ? 'Add an idea' : 'Add a task'}
                    className="ml-auto"
                    onClick={() => setAdding(stage)}
                  />
                ) : null}
                {stage === 'done' && allDoneCards.length ? (
                  <HeaderIconButton
                    icon="archive"
                    label="Archive all done cards"
                    tip={`Archive all ${allDoneCards.length} done cards. They go to Archived, at the bottom of the Tasks side bar`}
                    className="ml-auto"
                    onClick={() => void archiveAllDone()}
                  />
                ) : null}
              </div>
              {adding === stage ? <AddRow stage={stage} onDone={() => setAdding(null)} /> : null}
              {cards.length
                ? cards.map((card) => (
                    <div key={card.id}>
                      {drop?.stage === stage && drop.beforeId === card.id && dragging !== card.id ? <div className="tb-dropline" /> : null}
                      <Tile
                        card={card}
                        p={present(card)}
                        snapshot={snapshot}
                        dragging={dragging === card.id}
                        onDragStart={() => setDragging(card.id)}
                        onDragEnd={() => {
                          setDragging(null)
                          setDrop(null)
                        }}
                      />
                    </div>
                  ))
                : <div className="tb-colhint">{stage === 'done' && olderDone ? `Nothing finished in the last ${DONE_WINDOW_DAYS / 7} weeks.` : HINTS[stage]}</div>}
              {drop?.stage === stage && drop.beforeId === null && cards.length ? <div className="tb-dropline" /> : null}
              {stage === 'done' && all.length > DONE_SHOWN ? (
                <Tooltip label={allDone ? 'Show only the latest finished tasks' : 'Show every task finished in the last four weeks'}>
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto px-1.5 py-1 text-[12px] font-semibold"
                    onClick={() => setAllDone(!allDone)}
                  >
                    {allDone ? 'Show fewer' : `Show all ${all.length}`}
                  </Button>
                </Tooltip>
              ) : null}
              {stage === 'done' && olderDone ? (
                <div className="tb-colnote">
                  {olderDone} finished more than {DONE_WINDOW_DAYS / 7} weeks ago
                  {onShowTab ? (
                    <>
                      {' · '}
                      <Tooltip label="Every finished task is in the Log, day by day">
                        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-[12px] font-semibold" onClick={() => onShowTab('log')}>
                          See the Log
                        </Button>
                      </Tooltip>
                    </>
                  ) : null}
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
      <div className="px-2">
        <OnlineCards files={snapshot.online ?? []} />
        <UnreadableCards snapshot={snapshot} variant="board" />
      </div>
      <div className="tb-foot">Tasks are saved in this folder, so they travel with it.</div>
    </>
  )
}

/** The column's add field, below its header. */
function AddRow({ stage, onDone }: { stage: CardStage; onDone: () => void }) {
  const [title, setTitle] = useState('')
  return (
    <div className="tb-addrow">
      <TitleField
        autoFocus
        placeholder={stage === 'idea' ? 'Write an idea…' : 'Add a task…'}
        label="New card title"
        submitLabel={stage === 'idea' ? 'Add the idea' : 'Add the task'}
        value={title}
        onChange={setTitle}
        onBlur={() => !title.trim() && onDone()}
        onEscape={onDone}
        onSubmit={async () => {
          const answer = await act({ type: 'board/add', title, stage })
          if (answer.ok) setTitle('')
        }}
      />
    </div>
  )
}

/** "3/3 full ▾": Doing's count against its limit, and the menu to change it. */
function DoingLimit({ snapshot }: { snapshot: BoardSnapshot }) {
  const { count, limit } = snapshot.doing
  const state = limit === null ? '' : count > limit ? 'over' : count === limit ? 'full' : ''
  const tip = limit ? `Doing holds at most ${limit} tasks at once. Change the limit` : 'No limit on Doing. Set one'
  return (
    <DropdownMenu modal={false}>
      <Tooltip label={tip} className="ml-auto" >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label="Doing limit"
            className={cn(
              'tb-wip h-5 gap-1 rounded-[6px] px-1.5 py-0 text-[11px] font-normal text-[var(--r-ink-faint)] hover:bg-[var(--r-surface-soft)] hover:text-[var(--r-ink-strong)] has-[>svg]:px-1.5',
              state === 'full' && 'bg-[var(--r-accent-soft)] font-semibold text-[var(--r-accent-deep)] hover:bg-[var(--r-accent-soft)] hover:text-[var(--r-accent-deep)]',
              state === 'over' && 'bg-[var(--r-warning-soft)] font-semibold text-[var(--r-warning)] hover:bg-[var(--r-warning-soft)] hover:text-[var(--r-warning)]',
            )}
            style={{ marginTop: -2, marginBottom: -2, marginRight: 3 }}
          >
            {limit === null ? `${count}` : `${count}/${limit}`}
            {state ? <span>{state}</span> : null}
            <Icon name="caret-down" size={12} tone="inherit" className="size-3" />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-[200px]">
        <div className="px-2 pb-1.5 pt-1 text-[11px] text-ink-muted">At most this many tasks in Doing</div>
        {[...Array.from({ length: WIP_LIMIT_MAX }, (_, index) => index + 1), null].map((value) => (
          <DropdownMenuItem
            key={value ?? 'none'}
            role="menuitemradio"
            aria-checked={limit === value}
            onSelect={() => void act({ type: 'board/set-wip', limit: value })}
          >
            {limit === value ? <Icon name="check" size={14} tone="inherit" /> : <span className="w-[14px]" />}
            <span>{value ?? 'No limit'}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Tile({
  card,
  p,
  snapshot,
  dragging,
  onDragStart,
  onDragEnd,
}: {
  card: BoardCardView
  p: CardPresentation
  snapshot: BoardSnapshot
  dragging: boolean
  onDragStart: () => void
  onDragEnd: () => void
}) {
  const openCard = useBoardUi((state) => state.openCard)
  const prompt = useBoardUi((state) => state.prompt)
  // Sprint 145 (#597; experience 41): a move still being saved after a second shows a quiet turning mark in the
  // ⋯ menu's place, even under the pointer that dropped it; the menu comes back when the move is saved.
  const saving = useSavingStage(card.id)
  const role = cardRole(card, snapshot)
  const mark = p.call === 'needs-you' ? 'tb-blocked' : p.call ? 'tb-you' : ''
  return (
    <div
      className={cn('tb-tile', mark, dragging && 'dragging', saving && 'saving')}
      data-card={card.id}
      // A working card can be dragged; the host refuses a move out of Doing
      // and the notice says why (S7a).
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, card.id)
        event.dataTransfer.effectAllowed = 'move'
        onDragStart()
      }}
      onDragEnd={onDragEnd}
    >
      <button
        type="button"
        className="absolute inset-0 rounded-lg border-0 bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--r-focus-ring)]"
        aria-label={`${card.title}, ${p.row || STAGE_NAMES[card.stage]}`}
        onClick={(event) => openCard(card.id, event.detail === 0)}
      />
      <div className="pointer-events-none relative flex items-start gap-2 pr-5">
        {p.plain ? <CardGlyph card={card} p={p} /> : <StateGlyph p={p} />}
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 break-words text-[13px] font-medium text-ink-strong">{card.title}</div>
          {p.row ? (
            <div className={cn('mt-0.5 flex min-w-0 items-center gap-1 text-[11px]', toneClass(p.tone === 'faint' ? 'muted' : p.tone))}>
              {/* Sprint 186 R8: a card given to a role shows its face beside the role's name. */}
              {role ? <FaceAvatar faceId={role.face} size={14} className="shrink-0" /> : null}
              <span className="truncate">{p.row.replace(/ · \d+ to check$/, '')}</span>
            </div>
          ) : card.nextUp ? (
            <div className="tone-accent mt-0.5 text-[11px] font-semibold">Next up</div>
          ) : null}
          {p.call ? <div className="tb-yourmove">Your move</div> : null}
          {card.checkboxes.total || card.files.length ? (
            <div className="mt-1.5 flex items-center gap-3">
              {card.checkboxes.total ? (
                <span className="tb-progress">
                  <Icon name="list-checks" size={12} tone="inherit" />
                  {card.checkboxes.done}/{card.checkboxes.total}
                </span>
              ) : null}
              {card.files.length ? (
                <span className="tb-progress">
                  <Icon name="file-text" size={12} tone="inherit" />
                  {card.files.length}
                </span>
              ) : null}
            </div>
          ) : null}
          {prompt && prompt.cardId === card.id ? (
            <div className="pointer-events-auto relative z-10">
              <GivePromptPanel prompt={prompt} snapshot={snapshot} />
            </div>
          ) : null}
        </div>
      </div>
      {/* The menu stays mounted while the sign shows, so a keyboard focus on it is never dropped (tasks.css). */}
      <span className="mt">
        <CardMenu card={card} p={p} snapshot={snapshot} className="relative z-10" />
      </span>
      {saving ? (
        <span className="tb-saving" role="status" aria-label={`Saving the move to ${STAGE_NAMES[saving]}`}>
          <Icon name="circle-notch" size={12} tone="inherit" className="tb-spin size-3" />
        </span>
      ) : null}
    </div>
  )
}

function EmptyBoard({ ai }: { ai: string }) {
  const words = emptyTasksWords(ai)
  return (
    <section className="tb-emptyboard" aria-labelledby="tb-empty-title">
      <span className="tb-emptyboard-ic" aria-hidden="true"><Icon name="check-square" size={20} tone="inherit" /></span>
      <h2 className="tb-emptyboard-title" id="tb-empty-title">{words.title}</h2>
      <p>{words.sentence}</p>
      <ul className="tb-emptyboard-ways">
        {words.ways.map((way) => (
          <li key={way.words}><Icon name={way.glyph} size={16} tone="inherit" />{way.words}</li>
        ))}
      </ul>
    </section>
  )
}
