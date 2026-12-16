/**
 * Sprint 140 (R8; S33–S39, S41): the starting points by place, at most three, the "…" fill, and About this
 * project left out once it exists.
 * Run: npx tsx webview/src/components/ai-sidebar/startingPointWords.test.ts
 */

import assert from 'node:assert/strict'
import { fillOf, pickOrigin, readyPointOf, startingPointsFor, startingSentence } from './startingPointWords'

import { READY_REQUEST_TEXT, startingReadyRequest } from '../../../../src/guidance/readyRequest'
import { READ_KINDS_PASSED, startingPlacesForAgents } from '../../../../src/guidance/startingPlace'
import { createConversationState } from './conversationState'
import { hydrateConversations, selectStartingPlace, useAISidebarStore } from './store'
import { vscode } from '../../lib/vscode'

const labels = (place: Parameters<typeof startingPointsFor>[0], hasAbout = false) => startingPointsFor(place, { hasAbout }).map((point) => point.label)

assert.deepEqual(labels('project'), ['What is here?', 'Find what I wrote about…', 'Write “About this project”'], 'S33')
assert.deepEqual(labels('project', true), ['What is here?', 'Find what I wrote about…'], 'S41: About this project exists')
assert.deepEqual(labels('empty_project'), ['This project is for…', 'Plan a first document with me'], 'S34')
assert.deepEqual(labels('word_or_pdf'), ['Summarise this in five points', 'Turn this into a one-page brief', 'What does this say about…?'], 'S35')
assert.deepEqual(labels('short_text'), ['Write a first draft from my notes', 'What is missing?'], 'short text without a ready request')
assert.deepEqual(labels('long_text'), ['Tighten this for a client', 'What is missing?', 'Add a summary at the top'], 'S36')
assert.deepEqual(labels('table'), ['What stands out here?', 'Write a short summary of this table'], 'S37')
assert.deepEqual(labels('sample', true), ['Draft Module 4 from the brief', 'Summarise the call with the HR lead', 'What is here?'], 'S38')
for (const place of ['project', 'empty_project', 'word_or_pdf', 'short_text', 'long_text', 'table', 'sample'] as const) {
  assert.ok(startingPointsFor(place, { hasAbout: false }).length <= 3, `${place}: at most three`)
  assert.ok(!startingPointsFor(place, { hasAbout: false }).some((point) => /task/i.test(point.label)), `${place}: none asks for tasks (Jarmo, 15 October)`)
}

// Sprint 183 PR 8 (experience 35, "After 2.4", point 2): while the ready request is due it is the first point, whatever is
// open; a click fills the box with the card's own request; the place's own points drop to two, so never more than three
const filesRequest = startingReadyRequest('files', true)
assert.ok(filesRequest)
const emptyRequest = { kind: 'empty' as const, text: 'This project is for \nThen write About this project from it, and a first outline as a document.', cursor: 20 }
const readyLabels = (place: Parameters<typeof startingPointsFor>[0], readyRequest: Parameters<typeof startingPointsFor>[1]['readyRequest']) =>
  startingPointsFor(place, { hasAbout: false, readyRequest }).map((point) => point.label)
assert.deepEqual(readyLabels('long_text', filesRequest), ['Sum up this folder', 'Tighten this for a client', 'What is missing?'], 'a document open: the request first, its own two after')
assert.deepEqual(readyLabels('project', filesRequest), ['Sum up this folder', 'Find what I wrote about…', 'Write “About this project”'], 'files, nothing open: What is here? gives way while the request is due')
assert.deepEqual(startingPointsFor('project', { hasAbout: true, readyRequest: filesRequest }).map((point) => point.label), ['Sum up this folder', 'Find what I wrote about…'], 'About this project exists')
assert.deepEqual(readyLabels('project', null), ['What is here?', 'Find what I wrote about…', 'Write “About this project”'], 'answered or hidden: What is here? comes back')
// Sprint 183 PR 8 (review): the ready point is not a starting point in the per-place counts; a place's own point is
assert.deepEqual(pickOrigin(startingPointsFor('long_text', { hasAbout: false, readyRequest: filesRequest })[0], 'long_text'), { readyRequest: 'what_is_here' })
assert.deepEqual(pickOrigin(startingPointsFor('long_text', { hasAbout: false, readyRequest: filesRequest })[1], 'long_text'), { startingPoint: 'long_text' }, 'a document\'s own point still counts')
assert.deepEqual(pickOrigin(startingPointsFor('empty_project', { hasAbout: false, readyRequest: emptyRequest })[0], 'empty_project'), { readyRequest: 'what_for' })
assert.deepEqual(pickOrigin(startingPointsFor('empty_project', { hasAbout: false })[0], 'empty_project'), { startingPoint: 'empty_project' }, 'not due: This project is for… counts as before')
assert.deepEqual(startingPointsFor('long_text', { hasAbout: false, readyRequest: filesRequest })[0], { label: 'Sum up this folder', text: READY_REQUEST_TEXT.files, cursor: READY_REQUEST_TEXT.files.length, ready: 'files' }, 'the same request the card sends')
assert.deepEqual(readyLabels('empty_project', emptyRequest), ['This project is for…', 'Plan a first document with me'], 'the empty project: its own point gives way, no twin')
assert.deepEqual(startingPointsFor('empty_project', { hasAbout: false, readyRequest: emptyRequest })[0], { label: 'This project is for…', text: emptyRequest.text, cursor: 20, ready: 'empty' }, 'the two lines, the cursor after the lead')
assert.deepEqual(readyLabels('short_text', filesRequest), ['Sum up this folder', 'Write a first draft from my notes', 'What is missing?'], 'short text with a folder request due')
assert.deepEqual(readyLabels('short_text', emptyRequest), ['This project is for…', 'Write a first draft from my notes', 'What is missing?'])
assert.deepEqual(readyLabels('word_or_pdf', { kind: 'sample' }), ['Draft Module 4 from the brief', 'Summarise this in five points', 'Turn this into a one-page brief'], 'the sample\'s own request')
assert.deepEqual(startingPointsFor('sample', { hasAbout: false, readyRequest: { kind: 'sample' } }).map((point) => point.label), ['Draft Module 4 from the brief', 'Summarise the call with the HR lead', 'What is here?'], 'the sample on Home: no twin')
assert.deepEqual(startingPointsFor('table', { hasAbout: false, readyRequest: { kind: 'sample' } })[0], { label: 'Draft Module 4 from the brief', text: 'Draft Module 4 from the brief', cursor: 29, ready: 'sample' })
assert.equal(pickOrigin(readyPointOf({ kind: 'sample' }), 'sample'), undefined)
assert.deepEqual(readyLabels('long_text', null), labels('long_text'), 'not due: the place\'s own three')
for (const place of ['project', 'empty_project', 'word_or_pdf', 'short_text', 'long_text', 'table', 'sample', 'theme'] as const) {
  for (const readyRequest of [filesRequest, emptyRequest, { kind: 'sample' as const }]) {
    const points = startingPointsFor(place, { hasAbout: false, readyRequest })
    assert.ok(points.length <= 3, `${place} with ${readyRequest.kind}: at most three`)
    assert.equal(points[0].label, readyPointOf(readyRequest).label, `${place} with ${readyRequest.kind}: the request first`)
    assert.equal(new Set(points.map((point) => point.label)).size, points.length, `${place}: no twin`)
  }
}

// S39: the fill, and where the cursor waits
assert.deepEqual(fillOf('Summarise this in five points'), { text: 'Summarise this in five points', cursor: 29 })
assert.deepEqual(fillOf('Find what I wrote about…'), { text: 'Find what I wrote about ', cursor: 24 })
assert.deepEqual(fillOf('What does this say about…?'), { text: 'What does this say about ?', cursor: 25 })
assert.equal(fillOf('What does this say about…?').text.slice(0, 25), 'What does this say about ', 'the cursor waits before the "?"')
assert.deepEqual(fillOf('This project is for…'), { text: 'This project is for ', cursor: 20 }, 'the same words as the empty project\'s ready request')

assert.equal(startingSentence('ChatGPT'), 'ChatGPT can work across your open documents and the whole project.', 'D2')

// Sprint 173, S39 and S40: deliver the host's places once per platform, then switch AIs in the column.
// Its own gate, independent of which AIs have passed since: Claude passed on the Mac only, the others not yet.
const passed = {
  'claude-code': { darwin: true, win32: false },
  codex: { darwin: false, win32: false },
  opencode: { darwin: false, win32: false },
  gemini: { darwin: false, win32: false },
} satisfies typeof READ_KINDS_PASSED
const word = { viewType: 'ritemark.docxViewer', fileName: 'Tender.docx' }
const pdf = { viewType: 'ritemark.pdfViewer', fileName: 'Tender.pdf' }
const conversation = createConversationState('starting-points', { selectedAgent: 'claude-code' })
hydrateConversations([conversation], conversation.id)
const store = useAISidebarStore.getState
const originalPostMessage = vscode.postMessage
vscode.postMessage = () => undefined

try {
  const receivePlaces = (platform: NodeJS.Platform) => {
    store().handleExtensionMessage({ type: 'starting-place', places: startingPlacesForAgents(word, 'files', platform, passed), hasAbout: false })
  }
  const offeredLabels = () => {
    const place = selectStartingPlace(store())
    return place ? labels(place, store().startingPlace?.hasAbout) : []
  }

  // Sprint 183 PR 8: the host's ready request reaches the store; something unknown is none
  store().handleExtensionMessage({ type: 'starting-place', places: startingPlacesForAgents(word, 'files', 'darwin', passed), hasAbout: false, readyRequest: filesRequest })
  assert.deepEqual(store().startingPlace?.readyRequest, filesRequest, 'the store keeps the ready request')
  store().handleExtensionMessage({ type: 'starting-place', places: startingPlacesForAgents(word, 'files', 'darwin', passed), hasAbout: false, readyRequest: { kind: 'other' } as never })
  assert.equal(store().startingPlace?.readyRequest, null, 'an unknown kind is none')

  receivePlaces('darwin')
  assert.deepEqual(offeredLabels(), labels('word_or_pdf'), 'S39: Claude offers all three Word points')
  store().selectAgent('codex')
  assert.deepEqual(offeredLabels(), labels('project'), 'S39: switching to ChatGPT immediately offers the project points')
  store().selectAgent('opencode')
  assert.deepEqual(offeredLabels(), labels('project'), 'OpenCode also needs its own pass')
  store().selectAgent('claude-code')
  assert.deepEqual(offeredLabels(), labels('word_or_pdf'), 'S40: Claude passed on Mac')
  receivePlaces('win32')
  assert.deepEqual(offeredLabels(), labels('project'), 'S40: Claude failed on Windows')
  receivePlaces('linux')
  assert.deepEqual(offeredLabels(), labels('project'), 'Linux always follows the project')
  assert.equal(startingPlacesForAgents(pdf, 'files', 'darwin', passed)['claude-code'], 'word_or_pdf')
  assert.equal(startingPlacesForAgents(pdf, 'files', 'win32', passed)['claude-code'], 'project')
} finally {
  vscode.postMessage = originalPostMessage
}

console.log('startingPointWords: all assertions passed')

// #1190 (the Experience lead, 4 December 2026): a starting point wraps in a narrow column, never cut with "…"
{
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('./StartingPoints.tsx', import.meta.url), 'utf8')
  const button = source.slice(source.indexOf('<Button'), source.indexOf('</Button>'))
  assert.ok(button.includes('whitespace-normal') && !button.includes('whitespace-nowrap'), 'A starting point may take more than one line')
  assert.ok(!button.includes('truncate') && !button.includes('text-ellipsis') && !button.includes('line-clamp'), 'A starting point is never cut with "…"')
}
