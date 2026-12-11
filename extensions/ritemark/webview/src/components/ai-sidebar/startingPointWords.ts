/**
 * Sprint 140 (R8; experience 35): the AI's empty sheet offers at most three
 * starting points, chosen by what is open, in the same words for every AI. A
 * click puts its words in the message box; the person presses Send. Pure.
 */

import type { StartingPlace, StartingReadyRequest } from '../../../../src/guidance/startingPlace'

export interface StartingPoint {
  /** What the card says. */
  label: string
  /** What goes in the box: the words, with "…" left out. */
  text: string
  /** Where the cursor waits: where the "…" was, else the end. */
  cursor: number
  /** Sprint 183 PR 8: the ready request's point; not a starting point in the per-place counts. */
  ready?: StartingReadyRequest['kind']
}

const WRITE_ABOUT = 'Write “About this project”'
const WHAT_IS_HERE = 'What is here?'

const POINTS: Record<StartingPlace, readonly string[]> = {
  project: ['What is here?', 'Find what I wrote about…', WRITE_ABOUT],
  empty_project: ['This project is for…', 'Plan a first document with me'],
  word_or_pdf: ['Summarise this in five points', 'Turn this into a one-page brief', 'What does this say about…?'],
  short_text: ['Fill in the outline', 'Write a first draft from my notes'],
  long_text: ['Tighten this for a client', 'What is missing?', 'Add a summary at the top'],
  table: ['What stands out here?', 'Write a short summary of this table'],
  sample: ['Draft Module 4 from the brief', 'Summarise the call with the HR lead', 'What is here?'],
  // Sprint 162 PR 5 (frame 11): a theme's tab
  theme: ['Check that the colours are easy to read', 'What is here?'],
}

/** A label's fill: "Find what I wrote about…" → "Find what I wrote about " with the cursor at its end. */
export function fillOf(label: string): { text: string; cursor: number } {
  const at = label.indexOf('…')
  if (at < 0) return { text: label, cursor: label.length }
  return { text: `${label.slice(0, at)} ${label.slice(at + 1)}`, cursor: at + 1 }
}

/**
 * Sprint 183 PR 8 (experience 35, "After 2.4", point 2): the ready request's own starting point, by the project's
 * kind, the same in every place.
 */
export const READY_POINT_LABEL: Record<StartingReadyRequest['kind'], string> = {
  files: 'Sum up this folder',
  empty: 'This project is for…',
  sample: 'Draft Module 4 from the brief',
}

/** The ready request as a starting point: its words fill the box with the card's own request (the sample's: its label). */
export function readyPointOf(request: StartingReadyRequest): StartingPoint {
  const label = READY_POINT_LABEL[request.kind]
  const fill = fillOf(label)
  return request.text === undefined
    ? { label, ...fill, ready: request.kind }
    : { label, text: request.text, cursor: request.cursor ?? request.text.length, ready: request.kind }
}

/**
 * What a click tells the host the words came from: a place's own point is a starting point (`starting_point_used`);
 * the ready request's point keeps its own count, so the per-place counts keep their meaning (Sprint 183 PR 8).
 */
export function pickOrigin(point: StartingPoint, place: StartingPlace): { startingPoint: StartingPlace } | { readyRequest: 'what_is_here' | 'what_for' } | undefined {
  switch (point.ready) {
    case 'files': return { readyRequest: 'what_is_here' }
    case 'empty': return { readyRequest: 'what_for' }
    // The sample's module_4 count belongs to Home's task hand-off.
    case 'sample': return undefined
    default: return { startingPoint: place }
  }
}

/**
 * At most three; Write “About this project” only while the project has none. The quotes show it names the file (the
 * Experience lead). Sprint 183 PR 8: while the ready request is due it comes first, whatever is open, and the place's
 * own points drop to two (one with the same words gives way to it).
 */
export function startingPointsFor(place: StartingPlace, options: { hasAbout: boolean; readyRequest?: StartingReadyRequest | null }): StartingPoint[] {
  const ready = options.readyRequest ? readyPointOf(options.readyRequest) : null
  const own = POINTS[place]
    .filter((label) => !(label === WRITE_ABOUT && options.hasAbout))
    .filter((label) => label !== ready?.label)
    // The Experience lead, 4 December: while the request is due, "What is here?" gives way to it on the project's
    // points (it asks the same); it comes back once the request is answered or hidden
    .filter((label) => !(ready && place === 'project' && label === WHAT_IS_HERE))
    .slice(0, ready ? 2 : 3)
    .map((label) => ({ label, ...fillOf(label) }))
  return ready ? [ready, ...own] : own
}

/** The sentence above them (D2), as long as it is true of that AI. */
export function startingSentence(aiName: string): string {
  return `${aiName} can work across your open documents and the whole project.`
}

/** Sprint 186 (R7): a role's empty chat speaks as the role (the Experience lead, 9 December 2026). */
export function roleStartingHeading(roleName: string): string {
  return `What shall ${roleName} work on?`
}

export function roleStartingSentence(roleName: string, aiName: string): string {
  return `${roleName} works across your open documents and the whole project, on ${aiName}.`
}
