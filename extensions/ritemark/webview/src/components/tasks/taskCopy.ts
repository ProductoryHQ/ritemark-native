/**
 * taskCopy — the words, glyph and tone for every card state (Sprint 130,
 * design.md §10), shared by the Tasks side bar, the board and the card page.
 *
 * A card's state follows its conversation, so these words come from the AI
 * sidebar's own vocabulary (Working, Needs you, Interrupted, Sending…, Queued
 * for …). Pure: no React, no host calls; tested in taskCopy.test.ts.
 */

import type { AgentId } from '../../../../src/agent/types'
import { RUNTIME_LABELS } from '../../../../src/runtime/availability'
import { runtimeOfActor } from '../../../../src/taskBoard/cardTypes'
import type { BoardCardView, CallKind, NeedsKind } from '../../../../src/taskBoard/protocol'
import type { PhosphorIconName } from '../ui/Icon'

export type Tone = 'accent' | 'amber' | 'red' | 'muted' | 'faint'

export interface CardPresentation {
  glyph: PhosphorIconName
  tone: Tone
  spin: boolean
  /** Rows and tiles; empty for a plain card. */
  row: string
  /** The full state line, on the card page. */
  full: string
  call: CallKind | null
  /** The agent is in flight or blocked mid-turn. */
  busy: boolean
  /** Waiting to start by itself. */
  waiting: boolean
  /** Nothing in flight, nothing waiting on the user: the tick circle. */
  plain: boolean
}

export const NEEDS: Record<NeedsKind, { glyph: PhosphorIconName; word: string; full: string; sentence: string }> = {
  approval: { glyph: 'shield-check', word: 'approval', full: 'Waiting for approval', sentence: 'The agent is waiting for your approval.' },
  question: { glyph: 'question', word: 'question', full: 'Needs your answer', sentence: 'The agent asked you a question.' },
  plan: { glyph: 'clipboard-text', word: 'plan review', full: 'Waiting for your review', sentence: 'The agent wrote a plan for you to review.' },
}

export const VERDICTS = {
  ready: { label: 'Good to go', glyph: 'check', tone: 'accent' },
  unclear: { label: 'Needs detail', glyph: 'pencil-simple', tone: 'muted' },
  'already-on-board': { label: 'Already on the board', glyph: 'copy', tone: 'muted' },
  'not-a-task': { label: 'Not a task', glyph: 'note-pencil', tone: 'muted' },
} as const satisfies Record<string, { label: string; glyph: PhosphorIconName; tone: Tone }>

export const STAGE_NAMES = { idea: 'Ideas', todo: 'To do', doing: 'Doing', done: 'Done' } as const

/**
 * Sprint 145 (#596; experience 41): the words around a file the board couldn't read. The row's own sentence
 * comes from the host; these are the buttons' tooltips and the one question before Remove. The system trash is
 * the Recycle Bin on Windows.
 */
export function unreadableFileWords(fileName: string, windows: boolean) {
  const bin = windows ? 'Recycle Bin' : 'Trash'
  return {
    tryAgainTip: `Read ${fileName} again`,
    tryingTip: `Reading ${fileName} again…`,
    openTip: `Open ${fileName} to fix it`,
    removeTip: `Move ${fileName} to the ${bin}`,
    removingTip: `Moving ${fileName} to the ${bin}…`,
    waitTip: 'Remove waits until the read is over',
    question: `Remove ${fileName}?`,
    questionBody: `It goes to the ${bin}, and the board stops listing it. You can put it back from the ${bin}.`,
  }
}

export function agentName(id: AgentId): string {
  return RUNTIME_LABELS[id]
}

/** Sprint 140 (R9): the AI as people know it, for the empty places' sentences. */
export function aiPeopleName(id: AgentId): string {
  return RUNTIME_LABELS[id]
}

/**
 * Sprint 140 (R9; experience 29, frame 2, without "Ask Claude for something that changes documents: it becomes a
 * task.", which 2.0 does not do and Jarmo's 15 October rule rules out: J4). Tasks says what it is for when it is empty.
 */
export function emptyTasksWords(ai: string): { title: string; sentence: string; ways: { glyph: PhosphorIconName; words: string }[]; todo: string; doing: string } {
  return {
    title: 'Nothing waits for you',
    sentence: `Tasks are work in progress, yours or ${ai}'s. Whatever needs your answer or your check shows here first, and the count on Tasks says how many.`,
    ways: [
      { glyph: 'plus', words: `Write a task yourself, and give it to ${ai} or keep it.` },
      { glyph: 'lightbulb', words: 'Keep an idea in Ideas until you decide.' },
    ],
    todo: 'No tasks yet.',
    doing: `Nothing in progress. When ${ai} needs you, its task waits here, marked.`,
  }
}

/** How long something has waited: "just now", "12 min", "2h", "3d". */
export function waited(sinceIso: string | null | undefined, now: Date): string {
  if (!sinceIso) return 'just now'
  const minutes = Math.floor((now.getTime() - Date.parse(sinceIso)) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

/** When something happened, as a phrase: "just now", "12 min ago", "2h ago". */
export function ago(sinceIso: string | null | undefined, now: Date): string {
  const span = waited(sinceIso, now)
  return span === 'just now' ? span : `${span} ago`
}

/** A turn's length: "52s", "4m 12s". */
export function duration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  if (whole < 60) return `${whole}s`
  return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** A day for rows: "Today", "Yesterday", "Tue" within a week, else "12 Oct". */
export function shortDay(iso: string, now: Date): string {
  const date = new Date(iso)
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return DAY[date.getDay()]
  return `${date.getDate()} ${MONTH[date.getMonth()]}`
}

/** A day heading in the Log: "Today", "Yesterday", "Tuesday", "12 Oct". */
export function logDay(iso: string, now: Date): string {
  const label = shortDay(iso, now)
  const index = DAY.indexOf(label)
  return index >= 0 ? DAY_LONG[index] : label
}

/** A history time: "Today 10:31", "Tue 14:05", "12 Oct 09:02". */
export function historyTime(iso: string, now: Date): string {
  if (Number.isNaN(Date.parse(iso))) return iso
  return `${shortDay(iso, now)} ${clock(new Date(iso))}`
}

export function timeOfDay(iso: string): string {
  return Number.isNaN(Date.parse(iso)) ? '' : clock(new Date(iso))
}

/** "Draft the steering…" for tight places: cut at a word, as the host's history lines are. */
export function shortTitle(title: string, max = 26): string {
  if (title.length <= max) return title
  const cut = title.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** The Done column shows what finished in the last four weeks; older work is
 *  in the Log, and Archive takes it off the board (Jarmo, 2026-10-13). */
export const DONE_WINDOW_DAYS = 28

/** Finished within the Done window (a card with no known finish time counts as recent). */
export function finishedRecently(card: BoardCardView, now: Date, days = DONE_WINDOW_DAYS): boolean {
  const at = doneAt(card)
  const time = at ? Date.parse(at) : Number.NaN
  return Number.isNaN(time) || now.getTime() - time <= days * 24 * 60 * 60 * 1000
}

export function doneAt(card: BoardCardView): string | null {
  for (let index = card.history.length - 1; index >= 0; index -= 1) {
    if (card.history[index].what === 'Marked done') return card.history[index].at
  }
  return card.updated
}

/**
 * The state of one card. `titleOf` names another card (Starts after "…"),
 * `call` comes from the snapshot (who moves next is derived on the host).
 */
export function presentCard(
  card: BoardCardView,
  context: { now: Date; titleOf: (cardId: string) => string | null; /** Sprint 186 R8: a role's name, for a card given to it. */ roleNameOf?: (roleId: string) => string | null },
): CardPresentation {
  const base = { spin: false, call: card.call, busy: false, waiting: false, plain: false }
  const h = card.handoff
  const since = (iso: string | null | undefined) => waited(iso, context.now)

  if (card.archived !== null) {
    const day = card.archived ? shortDay(card.archived, context.now) : ''
    return {
      ...base,
      glyph: 'archive',
      tone: 'faint',
      row: day ? `Archived · ${day}` : 'Archived',
      full: card.archived ? `Archived · ${day} ${timeOfDay(card.archived)}` : 'Archived',
      call: null,
    }
  }
  if (card.stage === 'done') {
    const at = doneAt(card)
    const day = at ? shortDay(at, context.now) : 'Today'
    return { ...base, glyph: 'check-circle', tone: 'muted', row: `Done · ${day}`, full: at ? `Done · ${day} ${timeOfDay(at)}` : 'Done', call: null }
  }
  if (card.stage === 'idea' && !h) {
    if (card.dropped) return { ...base, glyph: 'eye-slash', tone: 'faint', row: 'Dropped', full: 'Dropped', call: null }
    if (card.reviewing) {
      const words = `Reviewing · ${agentName(card.reviewing.runtimeId)}`
      return { ...base, glyph: 'circle-notch', spin: true, tone: 'accent', row: words, full: words }
    }
    if (card.reviewFailure) {
      return { ...base, glyph: 'x-circle', tone: 'red', row: 'Review didn’t come back', full: 'Review didn’t come back' }
    }
    if (card.review) {
      const verdict = VERDICTS[card.review.verdict]
      return { ...base, glyph: verdict.glyph, tone: verdict.tone, row: verdict.label, full: verdict.label }
    }
    return { ...base, glyph: 'lightbulb', tone: 'faint', row: 'Not reviewed', full: 'Not reviewed' }
  }

  if (h?.state === 'waiting') {
    const waitFor = h.waitFor
    if (waitFor?.kind === 'conflict') {
      const title = context.titleOf(waitFor.cardId) ?? 'another task'
      return { ...base, glyph: 'clock', tone: 'muted', row: `Starts after “${shortTitle(title)}”`, full: `Starts when “${title}” finishes`, waiting: true }
    }
    const words = waitFor?.kind === 'capacity' ? 'Starts when the AI sidebar has room' : 'Starts when Doing has room'
    return { ...base, glyph: 'clock', tone: 'muted', row: words, full: words, waiting: true }
  }

  if (h) {
    const agent = (h.roleId ? context.roleNameOf?.(h.roleId) : null) ?? agentName(h.runtimeId)
    switch (h.state) {
      case 'accepting':
        return { ...base, glyph: 'circle-notch', spin: true, tone: 'accent', row: `Sending to ${agent}…`, full: `Sending to ${agent}…`, busy: true }
      case 'queued':
        return { ...base, glyph: 'clock', tone: 'muted', row: `Queued for ${agent}`, full: `Queued for ${agent}`, busy: true }
      case 'running':
        return { ...base, glyph: 'circle-notch', spin: true, tone: 'accent', row: `Working · ${agent}`, full: `Working · ${agent}`, busy: true }
      case 'needs-user': {
        const needs = NEEDS[h.needs ?? 'approval']
        return { ...base, glyph: needs.glyph, tone: 'amber', row: `Needs you · ${needs.word} · ${since(h.since)}`, full: needs.full, busy: true }
      }
      default:
        break
    }
  }

  if (card.ask) {
    return { ...base, glyph: 'question', tone: 'accent', row: `Decision for you · ${since(card.ask.at)}`, full: 'Decision for you' }
  }
  if (h?.state === 'failed') {
    const reason = h.failure ?? 'something went wrong'
    return { ...base, glyph: 'x-circle', tone: 'red', row: `Failed · ${reason} · ${since(h.since)}`, full: `Failed · ${reason}` }
  }
  if (h?.state === 'interrupted') {
    return { ...base, glyph: 'warning', tone: 'muted', row: `Interrupted · ${since(h.since)}`, full: 'Interrupted when Ritemark closed' }
  }
  if (h?.state === 'conversation-gone') {
    return { ...base, glyph: 'warning', tone: 'muted', row: 'Conversation no longer available', full: 'Conversation no longer available' }
  }
  if (card.call === 'review' && card.result) {
    const check = card.result.check.length
    return {
      ...base,
      glyph: 'eye',
      tone: 'accent',
      row: `Ready to review · ${since(card.result.at)}${check ? ` · ${check} to check` : ''}`,
      full: 'Ready to review',
    }
  }
  if (h?.state === 'cancelled') {
    return { ...base, glyph: 'x', tone: 'faint', row: 'Stopped', full: 'Stopped' }
  }
  return { ...base, glyph: 'circle', tone: 'faint', row: '', full: '', plain: true }
}

/**
 * "Claude finished in 4m 12s" for a result, when the turn's length is known. Sprint 186 R8: a card a role ran
 * says the role's name ("Writer finished in 19s"), when the role is still on the team and ran on that AI.
 */
/**
 * Who asks on a decision card: the role's name when a role on the team asked on that AI (as `finishedLine`),
 * else the AI's name ("Writer asks:", not "Claude asks:"; Sprint 195 PR 3c, the phone draft's card).
 */
export function askerName(card: BoardCardView, fallback: string, roleNameOf?: (roleId: string) => string | null): string {
  const runtime = card.ask ? runtimeOfActor(card.ask.by) : undefined
  const roleName = card.handoff?.roleId && runtime && card.handoff.runtimeId === runtime ? roleNameOf?.(card.handoff.roleId) : null
  return roleName ?? fallback
}

export function finishedLine(card: BoardCardView, roleNameOf?: (roleId: string) => string | null): string | null {
  if (!card.result) return null
  const runtime = runtimeOfActor(card.result.by)
  const roleName = card.handoff?.roleId && card.handoff.runtimeId === runtime ? roleNameOf?.(card.handoff.roleId) : null
  const agent = roleName ?? (runtime ? RUNTIME_LABELS[runtime] : 'The agent')
  return card.result.seconds !== undefined ? `${agent} finished in ${duration(card.result.seconds)}` : `${agent} finished`
}

/** The agent a card's actions name: its conversation's, else the board's default. */
export function cardAgent(card: BoardCardView, fallback: AgentId): AgentId {
  return card.handoff?.runtimeId ?? fallback
}

/** "Modified 2 files: plan.md, notes.md". */
export function modifiedLine(files: string[]): string {
  if (files.length === 0) return 'No files changed'
  const names = files.map((file) => file.split('/').pop() ?? file)
  return `Modified ${files.length} file${files.length === 1 ? '' : 's'}: ${names.join(', ')}`
}
