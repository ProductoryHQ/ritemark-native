/** Run: npx tsx webview/src/components/home/projectHomeLayout.test.ts */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import type { HomeState } from '../../../../src/projects/protocol'
import { folderBreadcrumb } from './homeWords'

register(`data:text/javascript,${encodeURIComponent(
  "export async function load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context) }",
)}`)
Object.assign(globalThis, {
  acquireVsCodeApi: () => ({ postMessage: () => {}, getState: () => undefined, setState: () => {} }),
})
const React = await import('react')
Object.assign(globalThis, { React })
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { HomeView } = await import('./HomePage')

const name = 'Sales proposal Q4'
const place = '~/Library/CloudStorage/OneDrive-Productory/Clients/Proposals/Sales proposal Q4'
const now = new Date(2026, 11, 7, 12).getTime()
const since = new Date(now - 5 * 60_000).toISOString()
const state: HomeState = {
  platform: 'darwin',
  project: { name, place, mark: 'SP', line: '', coverUrl: null },
  waiting: {
    count: 2,
    items: [
      { id: 'chat:question', source: 'chat', kind: 'question', title: 'Venue', detail: 'What day works?', ai: 'Claude', since, colorSlot: null },
      { id: 'card:review', source: 'card', kind: 'review', title: 'Review the draft', detail: null, ai: null, since, colorSlot: null },
    ],
  },
  others: null,
  recent: [{ id: 'file:1', name: 'proposal', extension: '.md', folder: 'drafts', kind: 'markdown', about: false, changedAt: since }],
  empty: false,
  boardEnabled: true,
  decksEnabled: true,
  guidance: null,
  copilotChat: false,
  switchedFrom: null,
  missing: null,
  notice: null,
}

const render = (waiting: HomeState['waiting']) =>
  parse(renderToStaticMarkup(React.createElement(HomeView, { state: { ...state, waiting }, coverDefault: 'cover.webp', now })))
const sections = (page: ReturnType<typeof render>) => page.querySelectorAll('main section').map((section) => section.getAttribute('aria-label'))

const withWaiting = render(state.waiting)
assert.deepEqual(sections(withWaiting), ['Waiting for you', 'Start something', 'Last changed'])
assert.equal(withWaiting.querySelector('.rh-heading-lead')?.text, 'Waiting for you2')
assert.deepEqual(withWaiting.querySelectorAll('.rh-wait-card').map((card) => card.querySelectorAll('button').map((button) => button.text)), [['Decide'], ['Review']])
assert.equal(withWaiting.querySelector('.rh-place-text')?.text, 'OneDrive › … › Sales proposal Q4')
assert.match(withWaiting.querySelector('.rh-place')?.getAttribute('aria-label') ?? '', /^~\/Library\/CloudStorage\/OneDrive-Productory\/Clients\/Proposals\/Sales proposal Q4\. /, 'a screen reader still hears the whole path')

const withoutWaiting = render({ count: 0, items: [] })
assert.deepEqual(sections(withoutWaiting), ['Start something', 'Last changed'])
assert.equal(withoutWaiting.querySelector('.rh-heading-lead')?.text, 'Start something')
assert.equal(withoutWaiting.querySelector('.rh-tiles + .rh-calm')?.text, 'Nothing waits for you here.')
assert.equal(withoutWaiting.querySelector('.rh-all-documents')?.text, 'All documents')

// The guidance card always sits directly before Start something; with nothing waiting it comes first
// and "Nothing waits for you here." is not said, because the card is something waiting
// (the Experience lead, 13 December 2026). "Can't tell" is still said.
{
  const guidance = { card: 'what-moved' } as HomeState['guidance']
  const page = (waiting: HomeState['waiting']) =>
    parse(renderToStaticMarkup(React.createElement(HomeView, { state: { ...state, waiting, guidance }, coverDefault: 'cover.webp', now })))
  const order = (root: ReturnType<typeof page>) =>
    root.querySelectorAll('.rh-sections > *').map((el) => {
      const label = el.getAttribute('aria-label')
      return label === 'Waiting for you' || label === 'Start something' || label === 'Last changed' ? label : 'guidance'
    })
  const none = page({ count: 0, items: [] })
  assert.deepEqual(order(none).slice(0, 2), ['guidance', 'Start something'], 'nothing waits: the guidance card first')
  assert.equal(none.querySelector('.rh-heading-lead')?.text, 'Start something', 'Start something keeps the large heading')
  assert.equal(none.querySelector('.rh-calm'), null, 'no "Nothing waits" while a guidance card shows')
  const some = page(state.waiting)
  assert.deepEqual(order(some).slice(0, 3), ['Waiting for you', 'guidance', 'Start something'], 'something waits: the card right before Start something')
  assert.equal(page({ count: null, items: [] }).querySelector('.rh-calm')?.text, 'Ritemark can’t tell what waits right now.', 'can’t tell is still said')
}

assert.equal(folderBreadcrumb(place, name, 'darwin'), 'OneDrive › … › Sales proposal Q4')
assert.equal(folderBreadcrumb(String.raw`C:\Users\Pat\OneDrive - Productory\Clients\Sales proposal Q4`, name, 'win32'), 'OneDrive › … › Sales proposal Q4')
assert.equal(folderBreadcrumb('~/Documents/Clients/Sales proposal Q4', name, 'darwin'), 'Documents › … › Sales proposal Q4')
assert.equal(folderBreadcrumb('~/Documents/Sales proposal Q4', name, 'darwin'), 'Documents › Sales proposal Q4')
assert.equal(folderBreadcrumb('/Work/', name, 'linux'), 'Work')
console.log('Project home layout tests passed')
