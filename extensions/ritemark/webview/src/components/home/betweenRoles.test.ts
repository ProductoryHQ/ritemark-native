/**
 * Sprint 193 (Track C): Project home's Between roles, rendered to markup. Hidden with no thread; right under
 * Waiting for you; newest 5, then Show all; the row's words ("1 message", no card, never "hops"); Stop and its tip;
 * a stopped row's "Stopped" and its 6-message note; a waiting message's note; a thread unfolded by
 * `ritemark.roles.openThread`, oldest first with faces; Restart only in an unfolded stopped thread.
 *
 * Show fewer folds an open list back to 5; a later waiting day is in the person's locale.
 *
 * Run: npx tsx --tsconfig webview/tsconfig.json webview/src/components/home/betweenRoles.test.ts
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import type { HomeRoleThread, HomeState } from '../../../../src/projects/protocol'

register(`data:text/javascript,${encodeURIComponent(
  "export async function load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context) }",
)}`)
const posted: unknown[] = []
Object.assign(globalThis, {
  acquireVsCodeApi: () => ({ postMessage: (message: unknown) => posted.push(message), getState: () => undefined, setState: () => {} }),
})
const React = await import('react')
Object.assign(globalThis, { React })
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { HomeView } = await import('./HomePage')
const { homeDate, threadLine, threadNotes } = await import('./homeWords')

const now = new Date(2026, 11, 21, 12, 0).getTime()
const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

function thread(id: string, overrides: Partial<HomeRoleThread> = {}): HomeRoleThread {
  return {
    id,
    from: 'writer', to: 'checker', fromName: 'Writer', toName: 'Checker', fromFace: 'f03', toFace: 'f07',
    card: 'n12abc', cardTitle: 'Northwind follow-up',
    count: 4, hopsSinceRestart: 4, stopped: false, atLimit: false, waitsUntil: null, waitingCount: 0,
    messages: [
      { from: 'writer', fromName: 'Writer', face: 'f03', text: 'Can you check the <b>draft</b>?', time: at(50) },
      { from: 'checker', fromName: 'Checker', face: 'f07', text: 'Two figures are off.', time: at(40) },
      { from: 'writer', fromName: 'Writer', face: 'f03', text: 'Fixed.', time: at(30) },
      { from: 'checker', fromName: 'Checker', face: 'f07', text: 'Looks right now.', time: at(20) },
    ],
    ...overrides,
  }
}

function home(overrides: Partial<HomeState> = {}): HomeState {
  return {
    platform: 'darwin',
    project: { name: 'Northwind', mark: 'NW', place: '~/Documents/Northwind', line: '', coverUrl: null },
    waiting: { count: 1, items: [{ id: 'card:aaaaa1', source: 'card', kind: 'needs-you', title: 'Draft the agenda', detail: null, ai: null, since: at(40), colorSlot: null }] },
    others: null,
    recent: [],
    empty: false,
    boardEnabled: true,
    decksEnabled: false,
    guidance: null,
    copilotChat: false,
    switchedFrom: null,
    missing: null,
    notice: null,
    ...overrides,
  }
}

const render = (state: HomeState) => parse(renderToStaticMarkup(createElement(HomeView, { state, coverDefault: 'cover.webp', now })))
const words = (node: { text: string }) => node.text.replace(/\s+/g, ' ').trim()
const sections = (state: HomeState) => render(state).querySelectorAll('section').map((s) => s.getAttribute('aria-label'))

// ── Hidden with no thread; right under Waiting for you ──

assert.deepEqual(sections(home()), ['Waiting for you', 'Start something'], 'no section without a thread')
assert.deepEqual(sections(home({ betweenRoles: [] })), ['Waiting for you', 'Start something'], 'no section with an empty list')
assert.deepEqual(sections(home({ betweenRoles: [thread('t1')] })), ['Waiting for you', 'Between roles', 'Start something'], 'right under Waiting for you')
assert.deepEqual(
  sections(home({ betweenRoles: [thread('t1')], waiting: { count: 0, items: [] } })),
  ['Between roles', 'Start something'],
  'first when nothing waits',
)

// ── The row ──

{
  const root = render(home({ betweenRoles: [thread('t1')] }))
  const section = root.querySelector('section.rh-between')!
  assert.equal(words(section.querySelector('h2')!), 'Between roles')
  const row = section.querySelector('.rh-thread')!
  assert.equal(words(row.querySelector('.rh-thread-line')!), 'Writer to Checker · Northwind follow-up · 4 messages')
  assert.equal(row.querySelectorAll('.rh-thread-faces img').length, 2, 'the sender’s face → the receiver’s face')
  const toggle = row.querySelector('button.rh-thread-toggle')!
  assert.equal(toggle.getAttribute('aria-expanded'), 'false', 'folded, and a button: Enter and Space unfold it')
  const stop = row.querySelector('.rh-thread-action')!
  assert.equal(words(stop), 'Stop')
  assert.equal(stop.getAttribute('aria-label'), 'Stop the thread Writer to Checker, Northwind follow-up')
  assert.equal(row.querySelector('.rh-thread-messages'), null, 'messages only when unfolded')
  assert.equal(row.querySelector('.rh-thread-restart'), null, 'no Restart on a row that isn’t stopped')
  assert.ok(!/hops?/i.test(words(section)), 'never "hops"')
}

assert.equal(threadLine({ fromName: 'Editor', toName: 'Writer', cardTitle: null, count: 1 }), 'Editor to Writer · 1 message', 'no card: the middle goes; one message, singular')
{
  const root = render(home({ betweenRoles: [thread('t1', { cardTitle: null, card: null, count: 1, messages: [] })] }))
  assert.equal(words(root.querySelector('.rh-thread-line')!), 'Writer to Checker · 1 message')
}

// ── Newest 5, then Show all ──

{
  const many = Array.from({ length: 7 }, (_, i) => thread(`t${i}`, { cardTitle: `Card ${i}` }))
  const root = render(home({ betweenRoles: many }))
  assert.deepEqual(root.querySelectorAll('.rh-thread-line').map(words).map((line) => line.split(' · ')[1]), ['Card 0', 'Card 1', 'Card 2', 'Card 3', 'Card 4'])
  assert.equal(words(root.querySelector('.rh-all-threads')!), 'Show all')
  assert.equal(render(home({ betweenRoles: many.slice(0, 5) })).querySelector('.rh-all-threads'), null, 'five or fewer: no Show all')
  // A deep link to the sixth shows them all, the sixth unfolded
  const linked = render(home({ betweenRoles: many, openThread: { id: 't5', at: 1 } }))
  assert.equal(linked.querySelectorAll('.rh-thread').length, 7)
  const fewer = linked.querySelector('.rh-all-threads')!
  assert.equal(words(fewer), 'Show fewer', 'the open list: Show fewer where Show all was')
  assert.equal(fewer.getAttribute('aria-expanded'), 'true')
  assert.equal(root.querySelector('.rh-all-threads')!.getAttribute('aria-expanded'), 'false')
  assert.equal(linked.querySelector('[data-thread="t5"] .rh-thread-toggle')!.getAttribute('aria-expanded'), 'true')
}

// ── Stopped, at the limit; folded and unfolded ──

{
  const atLimit = thread('t1', { count: 6, hopsSinceRestart: 6, stopped: true, atLimit: true })
  const folded = render(home({ betweenRoles: [atLimit] })).querySelector('.rh-thread')!
  assert.ok(folded.classList.contains('rh-thread-stopped'), 'muted ink')
  assert.equal(words(folded.querySelector('.rh-thread-state')!), 'Stopped', '"Stopped" where Stop was')
  assert.equal(folded.querySelector('.rh-thread-action'), null, 'no Stop on a stopped row')
  assert.deepEqual(folded.querySelectorAll('.rh-thread-note').map(words), ['Stopped after 6 messages. Read it and decide what’s next.'])
  assert.equal(folded.querySelector('.rh-thread-restart'), null, 'Restart never shows on the folded row')

  const open = render(home({ betweenRoles: [atLimit], openThread: { id: 't1', at: 1 } })).querySelector('.rh-thread')!
  assert.equal(open.querySelector('.rh-thread-toggle')!.getAttribute('aria-expanded'), 'true')
  const messages = open.querySelectorAll('.rh-thread-message')
  assert.deepEqual(messages.map((m) => words(m.querySelector('.rh-thread-message-from')!)), ['Writer', 'Checker', 'Writer', 'Checker'], 'oldest first')
  assert.ok(messages.every((m) => m.querySelector('img') !== null), 'each message with its face')
  assert.equal(words(messages[0].querySelector('.rh-thread-message-text')!), 'Can you check the <b>draft</b>?', 'a message is drawn as text')
  assert.equal(messages[0].querySelector('b'), null)
  const restart = open.querySelector('.rh-thread-messages > .rh-thread-restart')!
  assert.equal(words(restart), 'Restart', 'Restart under the last message')
  assert.equal(restart.getAttribute('aria-label'), 'Restart the thread Writer to Checker, Northwind follow-up')
  assert.equal(open.querySelector('.rh-thread-row .rh-thread-restart'), null, 'not on the row itself')

  // A thread the person stopped, short of the limit: Stopped, without the limit's note
  const byPerson = render(home({ betweenRoles: [thread('t2', { stopped: true })] })).querySelector('.rh-thread')!
  assert.equal(words(byPerson.querySelector('.rh-thread-state')!), 'Stopped')
  assert.equal(byPerson.querySelectorAll('.rh-thread-note').length, 0)

  // Unfolded but not stopped: no Restart (after Restart the row shows Stop again)
  const running = render(home({ betweenRoles: [thread('t3')], openThread: { id: 't3', at: 1 } })).querySelector('.rh-thread')!
  assert.ok(running.querySelector('.rh-thread-messages'))
  assert.equal(running.querySelector('.rh-thread-restart'), null)
  assert.equal(words(running.querySelector('.rh-thread-action')!), 'Stop')
}

// ── A message that waits ──

{
  const waiting = render(home({ betweenRoles: [thread('t1', { waitsUntil: '2026-12-22', waitingCount: 1 })] }))
  assert.deepEqual(waiting.querySelectorAll('.rh-thread-note').map(words), ['One message waits until tomorrow.'])
  assert.deepEqual(threadNotes({ stopped: false, atLimit: false, waitsUntil: '2026-12-22', waitingCount: 2 }, now), ['2 messages wait until tomorrow.'])
  // A later day in the person's own locale, with Home's date format (no English weekday or month written in)
  const later = new Date(2026, 11, 24).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
  assert.deepEqual(threadNotes({ stopped: false, atLimit: false, waitsUntil: '2026-12-24', waitingCount: 1 }, now), [`One message waits until ${later}.`])
  assert.equal(homeDate(new Date(2026, 11, 24)), later)
  const nextYear = new Date(2027, 0, 4).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
  assert.deepEqual(threadNotes({ stopped: false, atLimit: false, waitsUntil: '2027-01-04', waitingCount: 1 }, now), [`One message waits until ${nextYear}.`], 'another year says the year')
}

// The tooltips' words (Radix renders them only when open, so they are checked as the words they are given)
{
  const source = (await import('node:fs')).readFileSync(new URL('./homeWords.ts', import.meta.url), 'utf8')
  assert.match(source, /stopTip: 'Stop this thread\. Neither role writes in it again\.'/)
  const { restartTip } = await import('./homeWords')
  assert.equal(restartTip('Writer', 'Checker'), 'Let Writer and Checker write in this thread again, up to 6 more messages.')
}

assert.deepEqual(posted, [], 'drawing Between roles sends nothing')
console.log('Between roles render tests passed')
