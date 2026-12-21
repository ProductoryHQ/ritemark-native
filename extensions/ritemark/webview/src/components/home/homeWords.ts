/**
 * Home's words (Sprint 134, R4): what waits, when, and the other projects.
 * Pure functions, so the page's sentences are tested without React.
 */

import type { HomeAi, HomePlatform, HomeWaitingItem, HomeRecentItem, HomeState, StartKind } from '../../../../src/projects/protocol'

export const HOME_WORDS = {
  cover: "The project's cover picture",
  changeImage: 'Change image',
  changeImageTip: "Choose a picture for this project's cover",
  openDocuments: 'Show its files in Documents',
  projectLine: 'A line about this project',
  editLine: 'Edit the line about this project',
  writeLine: 'Write a line about this project',
  addLine: 'Add a line about this project',
  waiting: 'Waiting for you',
  nothingWaits: 'Nothing waits for you here.',
  waitingUnknown: 'Ritemark can’t tell what waits right now.',
  othersNote: 'They are counted on the left.',
  decision: 'Your decision',
  readyToReview: 'Ready to review',
  decide: 'Decide',
  review: 'Review',
  openTask: 'Open this task’s page',
  openChat: 'Open this chat on the AI’s sheet',
  start: 'Start something',
  recent: 'Last changed',
  openRecent: 'Open it in a tab',
  allDocuments: 'All documents',
  bringWork: 'Bring work in',
  orBringWork: 'Or bring work in',
  dropFiles: 'Drop files here',
  dropDescription: 'Word, PDF, spreadsheets, notes. They are copied into this project; the originals stay where they are.',
  chooseFilesTip: 'Choose files to copy into this project',
  chooseFiles: 'Choose files…',
  missingLabel: "This project's folder is not where it was",
  missingHeading: 'This project’s folder is not where it was',
  missingDescription: 'It may have been moved or renamed, or it is on a drive that is not connected now.',
  findFolder: 'Find it…',
  findFolderTip: 'Choose the folder where this project is now',
  removeFolder: 'Remove from the list',
  removeFolderTip: 'Take it off the list; the folder stays as it is',
  removedHere: 'Removing it from the list closes it in this window and leaves the folder alone, wherever it is.',
  hideNote: 'Hide this note',
  ok: 'OK',
  goBack: 'Go back',
  movedLabel: 'What moved in Ritemark 2.0',
  movedVersion: '2.0',
  movedHeading: 'What moved',
  movedTip: 'Close this, for good',
  gotIt: 'Got it',
  movedTerminal: 'The terminal is a tab.',
  movedTerminalNote: 'Yours sits beside your documents; a new one comes from the\u00a0+.',
  movedCopilot: 'Copilot Chat is in More,',
  movedCopilotNote: 'at the end of the places on the left, and opens as a tab.',
  movedSettings: 'Settings and Help are under you,',
  askWith: 'Ask with',
  askWithTip: 'Choose which AI asks',
  signIn: 'Sign in',
  setUp: 'Set up',
  checking: 'Checking…',
  sourceHeading: 'Ritemark is open source',
  sourceBody: 'Ritemark is free and open source. A star on GitHub helps other people find it, and in Discussions you can ask us and others anything.',
  sourceStar: 'Star on GitHub',
  sourceStarTip: 'Opens Ritemark on GitHub',
  sourceDiscussions: 'Discussions',
  sourceDiscussionsTip: "Opens Ritemark's Discussions on GitHub",
  sourceNote: 'Both open in your browser.',
  notNow: 'Not now',
  quickLookTip: 'Opens Login Items & Extensions',
  quickLookDismissTip: 'Hides this note',
}

export const projectLineLabel = (line: string) => line ? `${line.replace(/[.!?…]+$/, '')}. ${HOME_WORDS.editLine}` : HOME_WORDS.addLine
export const documentsLabel = (place: string) => `${place}. ${HOME_WORDS.openDocuments}`
export const waitingCountLabel = (count: number) => `${count} ${count === 1 ? 'thing waits' : 'things wait'}`
export const emptyProjectWords = (name: string) => `${name} is empty for now. The AI works only inside this folder.`
export const removedElsewhereWords = (name: string) => `Removing it from the list leaves the folder alone, wherever it is. You stay in ${name} meanwhile.`
export const backHomeWords = (name: string) => `Back to ${name}’s Home`
export const switchedWords = (here: string, from: string) => `Switched to ${here}. ${from} is kept as you left it.`
export const switchBackWords = (from: string) => `Switch back to ${from}`
export const movedSettingsWords = (platform: HomePlatform) => `at the top right; ${platform === 'win32' ? 'Ctrl+,' : '⌘,'} opens Settings.`

export function guidanceMainWords(name: HomeAi['name'], kind: 'sign-in' | 'files' | 'empty' | 'sample'): string {
  switch (kind) {
    case 'sign-in': return `Opens ${name}’s sign-in in your browser`
    case 'files': return `Sends this request in a new chat with ${name}`
    case 'empty': return `Opens a new chat with ${name}, ready for your sentence`
    case 'sample': return `Gives the task on the board to ${name}`
  }
}

const DAY = 24 * 60 * 60 * 1000

/** "40 minutes ago", "yesterday", "2 days ago", "last week"; "today" for a file changed today. */
export function whenWords(iso: string, now: number, precision: 'minutes' | 'days'): string {
  const then = Date.parse(iso)
  if (!Number.isFinite(then)) return ''
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const today = startOfToday.getTime()
  if (then >= today) {
    if (precision === 'days') return 'today'
    const minutes = Math.max(0, Math.round((now - then) / 60000))
    if (minutes < 1) return 'just now'
    if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
    const hours = Math.round(minutes / 60)
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  }
  if (then >= today - DAY) return 'yesterday'
  const days = Math.ceil((today - then) / DAY)
  if (days < 7) return `${days} days ago`
  if (days < 14) return 'last week'
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return homeDate(new Date(then), true)
}

/** Home's dates in the person's own locale ("22 December", "December 22"), with the year when asked. */
export function homeDate(at: Date, withYear = false): string {
  return at.toLocaleDateString(undefined, withYear ? { day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'long' })
}

/**
 * A folder's path in three parts, for the cut in the middle (#525; Sprint 142 R4, #557): the start, the project's
 * parent folder and the project's own folder. `~/Documents/Ritemark/Harbour` is `~/Documents`, `/Ritemark/` and
 * `Harbour`. A Windows path splits at its backslashes. A path of one or two parts is all folder.
 */
export function placeParts(place: string): { start: string; parent: string; folder: string } {
  const separator = place.includes('/') || !place.includes('\\') ? '/' : '\\'
  const parts = place.split(separator)
  if (parts.length < 3) return { start: '', parent: '', folder: place }
  return { start: parts.slice(0, -2).join(separator), parent: separator + parts[parts.length - 2] + separator, folder: parts[parts.length - 1] }
}

export const ELLIPSIS = '…'

/** Keep the location and project folder, collapsing any intervening folders. */
export function folderBreadcrumb(place: string, name: string, platform: HomePlatform): string {
  const path = platform === 'win32' ? place.replace(/^[a-z]:/i, '') : place
  const parts = path.split(platform === 'win32' ? /[\\/]+/ : /\/+/).filter((part) => part && part !== '~')
  const folder = parts.pop() ?? name
  const oneDrive = parts.findIndex((part) => /^OneDrive(?:\s*-\s*.+)?$/i.test(part))
  const local = parts.findIndex((part) => /^(Documents|Desktop|Downloads|Volumes)$/i.test(part))
  const location = oneDrive >= 0 ? oneDrive : local >= 0 ? local : parts.length - 1
  if (location < 0) return folder
  const root = oneDrive >= 0 ? 'OneDrive' : parts[location]
  return (location < parts.length - 1 ? [root, ELLIPSIS, folder] : [root, folder]).join(' › ')
}

/**
 * Sprint 142 R4 (experience 3, #557): the path line as one string, cut in the middle when `fits` says the whole path
 * doesn't. The start gives way first, from its end, then the parent folder; the ellipsis joins what is left with no
 * space ("/private/tmp/rm-smo…/proj/Leadership programme"). The project's own folder is never cut: when even
 * "…/Folder" doesn't fit, the line is the folder's name on its own, and `wrap` says it wraps at its spaces (anywhere,
 * if it has none), as experience 3 draws it.
 */
export function middleCut(place: string, fits: (text: string) => boolean): { text: string; wrap: boolean } {
  if (fits(place)) return { text: place, wrap: false }
  const { start, parent, folder } = placeParts(place)
  if (!parent) return { text: place, wrap: true }
  // The longest of a run of candidates (longest first) that fits; candidates shrink as `keep` falls
  const longest = (count: number, make: (keep: number) => string): string | null => {
    let low = 0
    let high = count - 1
    let found: string | null = null
    while (low <= high) {
      const keep = Math.floor((low + high) / 2)
      const text = make(keep)
      if (fits(text)) {
        found = text
        low = keep + 1
      } else {
        high = keep - 1
      }
    }
    return found
  }
  // The start, from all but its last character down to none ("…/proj/Folder")
  const fromStart = longest(start.length, (keep) => start.slice(0, keep).trimEnd() + ELLIPSIS + parent + folder)
  if (fromStart) return { text: fromStart, wrap: false }
  // Then the parent folder's name, down to none ("…/Folder")
  const separator = parent[0]
  const parentName = parent.slice(1, -1)
  const fromParent = longest(parentName.length, (keep) =>
    keep === 0 ? ELLIPSIS + separator + folder : ELLIPSIS + separator + parentName.slice(0, keep).trimEnd() + ELLIPSIS + separator + folder)
  if (fromParent) return { text: fromParent, wrap: false }
  // The folder's name on its own, on one line if it fits there, wrapped if not
  return { text: folder, wrap: !fits(folder) }
}

/** Sprint 142 R3 (experience 3; experience 36's Done note): the switch note goes this long after it shows. */
export const SWITCH_NOTE_MS = 6000

/**
 * Sprint 142 R3: what on Home ends the switch note at once, because the person started something: a press on the
 * page outside the note, a key typed (Tab only moves the focus, and a modifier alone types nothing), or files
 * dragged over Home. Inside the note, a press or a key is the person using the note.
 */
export function noteEndsOn(event: { type: 'pointerdown' | 'keydown' | 'dragenter'; insideNote: boolean; key?: string; files?: boolean }): boolean {
  if (event.type === 'dragenter') return event.files === true
  if (event.insideNote) return false
  if (event.type === 'pointerdown') return true
  const key = event.key ?? ''
  return !['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn'].includes(key)
}

/** Home's row fits about this much of a quoted message beside its lead and time at the page's width. */
export const QUOTE_LIMIT = 56

/** A quoted first message, cut at a word with the ellipsis inside the quote marks. */
export function quoteWords(message: string, limit = QUOTE_LIMIT): string {
  const text = message.replace(/\s+/g, ' ').trim()
  if (text.length <= limit) return text
  const cut = text.slice(0, limit - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space >= limit * 0.55 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?…–—-]+$/, '')}…`
}

/**
 * The row's sentence, and the muted tag after it. A chat titled by its first
 * message is quoted, the quote cut inside its marks (`quote`): Claude replied
 * to “In one sentence…” (the Experience lead, 19 October).
 */
export function waitingWords(item: HomeWaitingItem): { text: string; quote?: string; documentName?: string; tag: string | null } {
  const ai = item.ai ?? 'The AI'
  if (item.source === 'chat') {
    const named = (lead: string) => (item.quoted ? { text: lead, quote: quoteWords(item.title) } : { text: `${lead} ${item.title}` })
    switch (item.kind) {
      case 'question':
        return item.detail
          ? { text: `${ai} asks: ${item.detail}`, tag: item.quoted ? `“${quoteWords(item.title)}”` : item.title }
          : { ...named(`${ai} asks you something in`), tag: null }
      case 'approval':
        return { ...named(`${ai} waits for your OK in`), tag: null }
      case 'plan-review':
        return { ...named(`${ai}’s plan waits for you in`), tag: null }
      default:
        if (item.commentReply) return { text: `${item.role ?? ai} replied in`, documentName: item.title, tag: null }
        // Sprint 194 (the Experience lead, 16 December 2026): a role's unasked message isn't a reply
        if (item.role) return { text: `${item.role} wrote to you`, tag: null }
        return item.quoted ? { text: `${ai} replied to`, quote: quoteWords(item.title), tag: null } : { text: `${ai} replied in ${item.title}`, tag: null }
    }
  }
  switch (item.kind) {
    case 'needs-you':
      return { text: item.title, tag: 'Waits for you' }
    case 'decision':
      return { text: item.title, tag: HOME_WORDS.decision }
    case 'review':
      return { text: item.title, tag: HOME_WORDS.readyToReview }
    default:
      return { text: item.title, tag: 'Didn’t finish' }
  }
}

export function waitingAction(item: HomeWaitingItem) {
  const isDecision = item.kind === 'decision' || item.kind === 'question' || item.kind === 'approval'
  return {
    isDecision,
    label: isDecision ? HOME_WORDS.decide : HOME_WORDS.review,
    state: isDecision ? HOME_WORDS.decision : item.kind === 'plan-review' ? HOME_WORDS.readyToReview : null,
    tip: item.source === 'card' ? HOME_WORDS.openTask : HOME_WORDS.openChat,
  }
}

/** The icon for a waiting row (the Icon component's names). */
export function waitingIcon(item: HomeWaitingItem): 'question' | 'shield-check' | 'list-checks' | 'chat-circle' | 'hand-pointing' | 'eye' | 'warning-circle' {
  switch (item.kind) {
    case 'question':
    case 'decision':
      return 'question'
    case 'approval':
      return 'shield-check'
    case 'plan-review':
      return 'list-checks'
    case 'reply':
      return 'chat-circle'
    case 'needs-you':
      return 'hand-pointing'
    case 'review':
      return 'eye'
    default:
      return 'warning-circle'
  }
}

const SMALL = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']

/**
 * The line about the other projects (experience 3 frame 1; experience 29 frame 1):
 * "In your other projects: 1 in Sales proposal Q4, 1 in Research: hybrid work."
 * or, when nothing waits here, "Three things, in your other projects."
 */
export function othersWords(others: HomeState['others'], hereCount: number): string | null {
  if (!others || others.length === 0) return null
  if (hereCount > 0) return `In your other projects: ${others.map((other) => `${other.count} in ${other.name}`).join(', ')}.`
  const total = others.reduce((sum, other) => sum + other.count, 0)
  const number = total < SMALL.length ? SMALL[total] : String(total)
  return `${number} ${total === 1 ? 'thing' : 'things'}, in your other projects.`
}

/** The icon for a file row. */
export function recentIcon(item: HomeRecentItem): 'book-open-text' | 'file-text' | 'file-pdf' | 'file-doc' | 'file-ppt' | 'table' | 'presentation' | 'graph' | 'flow-arrow' | 'file' {
  if (item.about) return 'book-open-text'
  switch (item.kind) {
    case 'markdown': return 'file-text'
    case 'pdf': return 'file-pdf'
    case 'word': return 'file-doc'
    case 'sheet': return 'table'
    case 'slides': return 'file-ppt' // PowerPoint keeps the page Documents gives it; only a deck has the easel (Sprint 159)
    case 'deck': return 'presentation'
    case 'drawing': return 'graph'
    case 'flow': return 'flow-arrow'
    default: return 'file'
  }
}

export interface StartCard {
  kind: StartKind
  icon: 'file-text' | 'table' | 'presentation' | 'globe'
  name: string
  tip: string
}

/**
 * Start something's cards, in the New menu's order: Text, Table, Deck, Web page. Deck (Sprint 159; Jarmo, 17 November:
 * "there could be a Deck here too") is there only while the `decks` flag is on; with it off the row is the three cards
 * it always was.
 */
export function startCards(decksEnabled: boolean): StartCard[] {
  const cards: StartCard[] = [
    { kind: 'text', icon: 'file-text', name: 'Text', tip: 'Make a new document in this project' },
    { kind: 'table', icon: 'table', name: 'Table', tip: 'Make a new table in this project' },
    { kind: 'deck', icon: 'presentation', name: 'Deck', tip: 'Make a new deck in this project' },
    { kind: 'web', icon: 'globe', name: 'Web page', tip: 'Open a web page in a new tab' },
  ]
  return decksEnabled ? cards : cards.filter((card) => card.kind !== 'deck')
}

/**
 * Sprint 193 (Track C): Between roles' words. Those the Experience lead wrote (21 December 2026) are exact: the
 * row's line, Stop and its tip, "Stopped", Restart and its tip, and the two row notes. Always "messages", never "hops".
 */
export const BETWEEN_ROLES_WORDS = {
  heading: 'Between roles',
  stop: 'Stop',
  stopTip: 'Stop this thread. Neither role writes in it again.',
  stopped: 'Stopped',
  restart: 'Restart',
  showAll: 'Show all',
  showFewer: 'Show fewer',
  /** The limit the Development manager set (16 December): `THREAD_HOP_LIMIT` in `roleThreads.ts`. */
  limit: 6,
}

/** How many rows Between roles shows before "Show all". */
export const BETWEEN_ROLES_SHOWN = 5

type ThreadNames = { fromName: string; toName: string; cardTitle: string | null }

/** "Writer to Checker · Northwind follow-up · 4 messages"; with no card the middle part goes. */
export function threadLine(thread: ThreadNames & { count: number }): string {
  const parts = [`${thread.fromName} to ${thread.toName}`]
  if (thread.cardTitle) parts.push(thread.cardTitle)
  parts.push(thread.count === 1 ? '1 message' : `${thread.count} messages`)
  return parts.join(' · ')
}

export const restartTip = (fromName: string, toName: string) =>
  `Let ${fromName} and ${toName} write in this thread again, up to ${BETWEEN_ROLES_WORDS.limit} more messages.`

const threadName = (thread: ThreadNames) => `${thread.fromName} to ${thread.toName}${thread.cardTitle ? `, ${thread.cardTitle}` : ''}`
/** The buttons' accessible names start with their visible word, then say which thread. */
export const stopLabel = (thread: ThreadNames) => `${BETWEEN_ROLES_WORDS.stop} the thread ${threadName(thread)}`
export const restartLabel = (thread: ThreadNames) => `${BETWEEN_ROLES_WORDS.restart} the thread ${threadName(thread)}`

const dayOf = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

/** The notes under a row: the limit reached, and a message that waits for a later day. */
export function threadNotes(
  thread: { stopped: boolean; atLimit: boolean; waitsUntil: string | null; waitingCount: number },
  now: number,
): string[] {
  const notes: string[] = []
  if (thread.stopped && thread.atLimit) notes.push(`Stopped after ${BETWEEN_ROLES_WORDS.limit} messages. Read it and decide what’s next.`)
  if (thread.waitsUntil && thread.waitingCount > 0) {
    const today = new Date(now)
    const tomorrow = dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1))
    const [y, m, d] = thread.waitsUntil.split('-').map(Number)
    const when = thread.waitsUntil === tomorrow
      ? 'tomorrow'
      : homeDate(new Date(y, m - 1, d), y !== today.getFullYear())
    notes.push(thread.waitingCount === 1 ? `One message waits until ${when}.` : `${thread.waitingCount} messages wait until ${when}.`)
  }
  return notes
}
