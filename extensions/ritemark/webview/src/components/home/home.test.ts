/**
 * Sprint 134 (R4, R7, R13, E3; S13, S16, S22–S24, S38, S39): Home's states and
 * the projects list, rendered to markup. Full, empty, a project whose folder
 * is not found, and no board; names that are markup drawn as text; and the
 * list's search.
 *
 * Run: npx tsx webview/src/components/home/home.test.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import type { HomeState, ProjectRow, ProjectsState } from '../../../../src/projects/protocol'

// HomePage.tsx and ProjectsList.tsx import './home.css', which Node cannot load:
// for this run only, a style sheet loads as an empty module.
register(`data:text/javascript,${encodeURIComponent(
  "export async function load(url, context, next) { return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context) }",
)}`)

// The host's bridge: Home posts through acquireVsCodeApi.
const posted: unknown[] = []
Object.assign(globalThis, {
  acquireVsCodeApi: () => ({ postMessage: (message: unknown) => posted.push(message), getState: () => undefined, setState: () => {} }),
})

const React = await import('react')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { parse } = await import('node-html-parser')
const { HomeView } = await import('./HomePage')
const { ProjectsListView, filterProjects } = await import('./ProjectsList')
const { HOME_WORDS, middleCut, noteEndsOn, placeParts, quoteWords, QUOTE_LIMIT, SWITCH_NOTE_MS } = await import('./homeWords')
const { mainTip, pressMain } = await import('./GuidanceCards')
const { Icon } = await import('../ui/Icon')

const now = new Date(2026, 9, 19, 12, 0).getTime()
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

function home(overrides: Partial<HomeState> = {}): HomeState {
  return {
    platform: 'darwin',
    project: { name: 'Leadership programme', mark: 'LP', place: '~/Documents/Leadership programme', line: 'Six weeks for new team leads', coverUrl: null },
    waiting: {
      count: 2,
      items: [
        { id: 'card:aaaaa1', source: 'card', kind: 'needs-you', title: 'Draft the agenda', detail: null, ai: null, since: ago(40), colorSlot: null },
        { id: 'chat:c-1', source: 'chat', kind: 'approval', title: 'Budget check', detail: null, ai: 'ChatGPT', since: ago(5), colorSlot: null },
      ],
    },
    others: [{ name: 'Sales proposal Q4', count: 2 }],
    recent: [
      { id: 'file:0', name: 'About this project', extension: '', folder: null, kind: 'markdown', about: true, changedAt: ago(30) },
      { id: 'file:1', name: 'Session notes', extension: '.md', folder: 'Modules/Week 1', kind: 'markdown', about: false, changedAt: ago(24 * 60) },
    ],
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

const render = (state: HomeState) => renderToStaticMarkup(createElement(HomeView, { state, coverDefault: 'cover.webp', now }))
const words = (node: { text: string }) => node.text.replace(/\s+/g, ' ').trim()

/** What a person reads on Home, section by section. */
function outline(markup: string) {
  const root = parse(markup)
  return {
    headings: root.querySelectorAll('h1, h2, h3').map(words),
    sections: root.querySelectorAll('section').map((section) => section.getAttribute('aria-label')),
    badge: root.querySelector('.rh-count')?.text ?? null,
    waiting: root.querySelectorAll('.rh-wait-card').map((card) =>
      ['.rh-wait-title', '.rh-wait-status', '.rh-wait-meta > span:last-child', '.rh-wait-action']
        .map((selector) => card.querySelector(selector)?.text.trim()).filter(Boolean)),
    notes: root.querySelectorAll('.rh-sub').map(words),
    tiles: root.querySelectorAll('.rh-tile').map(words),
    files: root.querySelectorAll('.rh-file').map((row) => row.childNodes.map(words).filter(Boolean)),
  }
}

// ── Full (S13) ──

const full = outline(render(home()))
assert.deepEqual(full, {
  headings: ['Leadership programme', 'Waiting for you2', 'Start something', 'Last changed'],
  sections: ['Waiting for you', 'Start something', 'Last changed'],
  badge: '2',
  waiting: [
    ['Draft the agenda', 'Waits for you', '40 minutes ago', 'Review'],
    ['ChatGPT waits for your OK in Budget check', 'Your decision', '5 minutes ago', 'Decide'],
  ],
  notes: ['In your other projects: 2 in Sales proposal Q4. They are counted on the left.'],
  tiles: ['Text', 'Table', 'Web page'],
  files: [['About this project', 'today'], ['Session notes.md', 'Modules/Week 1', 'yesterday']],
})
const fullMarkup = render(home())
assert.match(fullMarkup, /url\(&quot;cover\.webp&quot;\)/, 'Ritemark’s cover when the project has none')
assert.match(fullMarkup, />Six weeks for new team leads</, 'the line')
assert.equal(parse(fullMarkup).querySelector('.rh-place-text')?.text, 'Documents › Leadership programme', 'the folder line reads as a breadcrumb')
assert.ok(!/Codex/.test(fullMarkup), 'ChatGPT, never Codex')
assert.deepEqual(posted, [], 'drawing Home sends nothing')

// ── Start something's Deck card (Sprint 159; Jarmo, 17 November): third, New's order, only with the flag on ──

{
  const tilesOf = (state: HomeState) => parse(render(state)).querySelectorAll('.rh-tile').map(words)
  assert.deepEqual(tilesOf(home({ decksEnabled: true })), ['Text', 'Table', 'Deck', 'Web page'], 'the flag on: Deck third, after Table and before Web page')
  assert.deepEqual(tilesOf(home({ decksEnabled: false })), ['Text', 'Table', 'Web page'], 'the flag off: the three cards, as before')
  assert.equal(tilesOf(home({ decksEnabled: true, empty: true, recent: [] })).length, 4, 'an empty project has the Deck card too')
  const deckMarkup = render(home({ decksEnabled: true }))
  assert.equal(parse(deckMarkup).querySelector('section.rh-start')?.getAttribute('aria-label'), 'Start something', 'the row has a short section label')
  // Its icon is the deck's own easel, as in Documents and the tab (#753)
  const deckIcon = renderToStaticMarkup(createElement(Icon, { name: 'presentation', size: 16, tone: 'inherit' }))
  assert.equal(parse(deckMarkup).querySelectorAll('.rh-tile .rh-ic')[2].innerHTML, deckIcon, 'the Deck card wears the presentation icon')
  const { startCards } = await import('./homeWords')
  assert.deepEqual(startCards(true).map((card) => card.kind), ['text', 'table', 'deck', 'web'])
  assert.deepEqual(startCards(false).map((card) => card.kind), ['text', 'table', 'web'])
  assert.equal(startCards(true)[2].tip, 'Make a new deck in this project')
}

// The four starts share a compact row, with room to wrap on the narrowest desks.
{
  const css = readFileSync(new URL('./home.css', import.meta.url), 'utf8')
  assert.match(css, /\.rh-tiles \{[^}]*display: flex;[^}]*flex-wrap: wrap;[^}]*gap: 8px/)
  assert.match(css, /\.rh-tile \{[^}]*height: 36px/)
  // #1304: the note wraps beneath the split action and the narrow card gives the action its whole width.
  assert.match(css, /\.rh-guide \.rh-guide-go \{[^}]*flex-wrap: wrap;/)
  assert.match(css, /\.rh-split \{[^}]*flex: none;[^}]*width: max-content;/)
  assert.match(css, /@container rh-desk \(max-width: 360px\) \{[^}]*padding-inline: 12px;[^}]*\}\s*\.rh-guide \.rh-guide-go \{ margin-left: 0; \}/)
}

// ── What moved (Sprint 136, Windows round 5): Copilot Chat's line only while it is installed ──

const movedLines = (state: HomeState) => parse(render(state)).querySelectorAll('.rh-moved').map(words)
assert.equal(movedLines(home()).length, 0, 'no What moved unless the profile came from Ritemark 1')
assert.deepEqual(movedLines(home({ guidance: { card: 'what-moved' } })).map((line) => line.split(' ').slice(0, 4).join(' ')), ['The terminal is a', 'Settings and Help are'], 'no Copilot Chat line without Copilot Chat')
assert.deepEqual(movedLines(home({ guidance: { card: 'what-moved' }, copilotChat: true })).map((line) => line.split(' ').slice(0, 4).join(' ')), ['The terminal is a', 'Copilot Chat is in', 'Settings and Help are'])

// ── Empty (R4, S39): the starts and a drop target, no Last changed ──

const empty = outline(render(home({ empty: true, recent: [], waiting: { count: 0, items: [] }, others: [{ name: 'Sales proposal Q4', count: 2 }, { name: 'Board report 2026', count: 1 }] })))
assert.deepEqual(empty.sections, ['Start something', 'Bring work in'])
assert.deepEqual(empty.headings.slice(1), ['Start something', 'Or bring work in'], 'no badge with nothing here')
// R4: an empty project says so, above what waits elsewhere.
assert.deepEqual(empty.notes, ['Leadership programme is empty for now. The AI works only inside this folder.', 'Nothing waits for you here.', 'Three things, in your other projects. They are counted on the left.'])
assert.deepEqual(empty.tiles, ['Text', 'Table', 'Web page'])
assert.deepEqual(empty.files, [])
assert.match(render(home({ empty: true, recent: [] })), /Drop files here[\s\S]*the originals stay where they are\.[\s\S]*Choose files…/)
// Not yet looked at (recent: null) and a project with files but none Ritemark opens: no Last changed, no drop target.
assert.deepEqual(outline(render(home({ recent: null }))).sections, ['Waiting for you', 'Start something'])
assert.deepEqual(outline(render(home({ recent: [] }))).sections, ['Waiting for you', 'Start something'])

// ── Not found (R13, S38): the head, muted, and one box ──

const missing = home({ missing: { id: 'project:moved1', name: 'Moved', mark: 'MO', place: '~/Documents/Moved', here: false } })
const missingMarkup = render(missing)
// S43: what Find it… said shows in the box itself.
assert.match(render(home({ notice: 'That folder is already Board report 2026, another project in the list. The list is as it was.', missing: { id: 'project:moved1', name: 'Moved', mark: 'MO', place: '~/Documents/Moved', here: false } })),
  /class="rh-missing-notice" role="status">.*That folder is already Board report 2026/)
// S53: this window's own folder gone: no way back to a Home of its own, and Remove says it closes the folder.
const hereMissing = render(home({ missing: { id: 'here:abc', name: 'Moved', mark: 'MO', place: '~/Documents/Moved', here: true } }))
assert.doesNotMatch(hereMissing, /Back to /)
assert.match(hereMissing, /closes it in this window/)
assert.deepEqual(outline(missingMarkup), {
  headings: ['Moved', 'This project’s folder is not where it was'],
  sections: ['This project\'s folder is not where it was'],
  badge: null,
  waiting: [],
  notes: [],
  tiles: [],
  files: [],
})
const box = parse(missingMarkup).querySelector('.rh-missing')!
assert.equal(words(box.querySelector('.rh-path')!), '~/Documents/Moved')
assert.deepEqual(box.querySelectorAll('button').map(words), ['Find it…', 'Remove from the list'])
assert.match(words(box), /You stay in Leadership programme meanwhile\.$/)
assert.ok(!missingMarkup.includes('rh-cover'), 'no cover, no Change image')

// ── No board (R13, S22): chats still count; no card is listed ──

const chatOnly = home({
  boardEnabled: false,
  waiting: { count: 1, items: [{ id: 'chat:c-2', source: 'chat', kind: 'question', title: 'Venue ideas', detail: null, ai: 'Claude', since: ago(90), colorSlot: null }] },
  others: null,
})
assert.deepEqual(outline(render(chatOnly)).waiting, [['Claude asks you something in Venue ideas', 'Your decision', '2 hours ago', 'Decide']])
assert.equal(outline(render(chatOnly)).badge, '1')
assert.doesNotMatch(render(chatOnly), /Waits for you|Ready to review|Didn’t finish/)
// No board file and nothing in chats: no count; a count that can't be read is not a zero.
const nothing = outline(render(home({ boardEnabled: false, waiting: { count: 0, items: [] }, others: [] })))
assert.equal(nothing.badge, null)
assert.deepEqual(nothing.notes, ['Nothing waits for you here.'])
assert.deepEqual(outline(render(home({ waiting: { count: null, items: [] }, others: null }))).notes, ['Ritemark can’t tell what waits right now.'])
assert.equal(outline(render(home({ waiting: { count: 120, items: [] }, others: [] }))).badge, '99+')

// ── Names that are markup, drawn as text (R4, S16) ──

const evil = '<script>alert("x")</script> & \'quoted\''
const evilState = home({
  project: { name: `<img src=x onerror=alert(1)> ${evil}`, mark: '<b>', place: `~/Documents/${evil}`, line: `Line ${evil}`, coverUrl: 'https://file+.vscode-resource/x");background:url("evil' },
  waiting: {
    count: 2,
    items: [
      { id: 'card:aaaaa1', source: 'card', kind: 'decision', title: '<b>Bold</b>', detail: null, ai: null, since: ago(1), colorSlot: null },
      { id: 'chat:c-1', source: 'chat', kind: 'question', title: evil, detail: `Is ${evil} right?`, ai: 'OpenCode', since: ago(1), colorSlot: null },
    ],
  },
  others: [{ name: evil, count: 1 }],
  recent: [{ id: 'file:0', name: evil, extension: '.md"><script>', folder: `<i>${evil}</i>`, kind: 'markdown', about: false, changedAt: ago(1) }],
  notice: `Ritemark couldn’t copy ${evil} into this project.`,
  switchedFrom: { name: evil },
})
const projectsWithMarkup: ProjectsState = {
  platform: 'darwin',
  projects: [{ id: 'project:evil01', name: evil, mark: '<b>', count: 1, open: false, missing: true, place: `~/${evil}` }],
}
for (const [label, markup] of [
  ['Home', render(evilState)],
  ['Home, not found', render(home({ project: evilState.project, missing: { id: 'project:evil01', name: evil, mark: '<b>', place: `~/${evil}`, here: false } }))],
  ['the projects list', renderToStaticMarkup(createElement(ProjectsListView, { state: projectsWithMarkup }))],
] as const) {
  assert.doesNotMatch(markup, /<script|<img|<b>&lt;|<b>Bold|<i[ >]/, `${label}: no name becomes a tag`)
  assert.match(markup, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; &#x27;quoted&#x27;/, `${label}: the name, escaped`)
}
const evilMarkup = render(evilState)
assert.match(evilMarkup, /&lt;b&gt;Bold&lt;\/b&gt;/, 'a card title as text')
assert.match(evilMarkup, /OpenCode asks: Is &lt;script&gt;/, 'a question’s detail as text')
assert.match(evilMarkup, /\.md&quot;&gt;&lt;script&gt;/, 'a file’s extension as text')
assert.match(evilMarkup, /url\(&quot;https:\/\/file\+\.vscode-resource\/x%22\);background:url\(%22evil&quot;\)/, 'a cover address stays inside its url("…")')

// ── The projects list (R7, R13, S23, S38) ──

const rows: ProjectRow[] = [
  { id: 'project:lead01', name: 'Leadership programme', mark: 'LP', count: 0, open: true, missing: false, place: '~/Documents/Leadership programme' },
  { id: 'project:sale01', name: 'Sales proposal Q4', mark: 'SP', count: 2, open: false, missing: false, place: '~/Documents/Sales proposal Q4' },
  { id: 'project:resr01', name: 'Research: hybrid work', mark: 'RH', count: 120, open: false, missing: false, place: '~/Documents/Research' },
  { id: 'project:boar01', name: 'Board report 2026', mark: 'BR', count: null, open: false, missing: false, place: '~/Documents/Board report 2026' },
  { id: 'project:move01', name: 'Moved', mark: 'MO', count: 3, open: false, missing: true, place: '~/Documents/Moved' },
]
const list = parse(renderToStaticMarkup(createElement(ProjectsListView, { state: { platform: 'darwin', projects: rows } })))
assert.deepEqual(list.querySelectorAll('.rp-row[aria-label]').map((row) => [row.getAttribute('aria-label'), row.getAttribute('aria-current') ?? null, row.childNodes.map(words).filter(Boolean)]), [
  ['Leadership programme, open', 'true', ['LP', 'Leadership programme']],
  ['Sales proposal Q4, 2 wait', null, ['SP', 'Sales proposal Q4', '2']],
  ['Research: hybrid work, 120 wait', null, ['RH', 'Research: hybrid work', '99+']],
  ['Board report 2026', null, ['BR', 'Board report 2026']],
  ['Moved, not found. It was at ~/Documents/Moved', null, ['MO', 'Moved', 'Not found']],
], 'the open one current; muted counts; unknown shows none; Not found keeps its place and drops its count')
assert.equal(list.querySelector('.rp-row.missing')?.getAttribute('aria-label'), 'Moved, not found. It was at ~/Documents/Moved')
assert.equal(list.querySelector('input[type=search]')?.getAttribute('placeholder'), 'Search all projects')
assert.match(words(list.querySelector('.rp-add')!), /^Add a project…$/)

// ── Searching (S24): by name, every word, any case ──

const names = (query: string) => filterProjects(rows, query).map((row) => row.name)
assert.deepEqual(names('sal'), ['Sales proposal Q4'])
assert.deepEqual(names('SAL'), ['Sales proposal Q4'])
assert.deepEqual(names('q4 sales'), ['Sales proposal Q4'], 'every word, in any order')
assert.deepEqual(names('pro'), ['Leadership programme', 'Sales proposal Q4'], 'inside a word too, in the list’s order')
assert.deepEqual(names('WORK research:'), ['Research: hybrid work'])
assert.deepEqual(names('documents'), [], 'by name only, not by place')
assert.deepEqual(names('zzz'), [])
assert.deepEqual(names('  '), rows.map((row) => row.name), 'a cleared field shows all')
assert.notEqual(filterProjects(rows, ''), rows, 'a copy, never the list itself')

// An unread reply (the Experience lead, 19 October): one sentence, the chat's own coloured bubble as its icon.
const replied = render(home({ waiting: { count: 1, items: [{ id: 'chat:c-9', source: 'chat', kind: 'reply', title: 'Plan Module 5', detail: null, ai: 'Claude', since: ago(3), colorSlot: 4 }] }, others: [] }))
assert.match(replied, /class="rh-wait-icon"><span class="inline-flex shrink-0 [^"]*" style="color:[^"]+">/)
assert.match(replied, />Claude replied in Plan Module 5</)

// #1311: a comment reply names its role and full document, with only the document clipped at the row edge.
const documentName = 'Handover proposal with a very long name covering all the interviews and recommendations'
const commentReply = { id: 'chat:comment', source: 'chat', kind: 'reply', title: documentName, detail: null, ai: 'Claude', since: ago(2), colorSlot: 1, commentReply: true } as const
for (const role of ['Checker', undefined]) {
  const row = parse(render(home({ waiting: { count: 1, items: [{ ...commentReply, role }] } }))).querySelector('.rh-wait-title')!
  assert.equal(words(row), `${role ?? 'Claude'} replied in ${documentName}`)
  assert.ok(row.classList.contains('rh-comment-reply'))
  const name = row.querySelector('.truncate')!
  assert.equal(name.text, documentName)
  assert.equal(name.getAttribute('data-state'), 'closed', 'the document itself triggers the shared tooltip')
  assert.equal(name.getAttribute('title'), undefined)
  assert.equal(row.querySelectorAll('.truncate').length, 1)
}
// Sprint 198 (the Experience lead): a role's comment reply shows the role's face in place of the tile, the same in
// every chat; without a role the chat's bubble stays.
{
  const faced = parse(render(home({ waiting: { count: 2, items: [
    { ...commentReply, id: 'chat:a', role: 'Checker', face: 'checker', colorSlot: 1 },
    { ...commentReply, id: 'chat:b', role: 'Checker', face: 'checker', colorSlot: 5 },
    { ...commentReply, id: 'chat:c', colorSlot: 2 },
  ] } })))
  const icons = faced.querySelectorAll('.rh-wait-icon')
  assert.deepEqual(icons.map((icon) => icon.classList.contains('rh-wait-face')), [true, true, false])
  assert.equal(icons[0].toString(), icons[1].toString(), 'two Checker rows draw the same face whatever their chats\' colours')
  assert.match(icons[0].toString(), /<img src="data:image\/svg\+xml/)
  assert.equal(icons[2].querySelector('img'), null, 'a reply with no role keeps its icon')
  const css = readFileSync(new URL('./home.css', import.meta.url), 'utf8')
  assert.match(css, /\.rh-wait-icon\.rh-wait-face \{ background: none; border-radius: 50%; \}/)
}
const homePageSource = readFileSync(new URL('./HomePage.tsx', import.meta.url), 'utf8')
assert.match(homePageSource, /<Tooltip label=\{<span className="\[overflow-wrap:anywhere\]">\{content\.documentName\}<\/span>\} asChild>\s*<span className="min-w-0 truncate">\{content\.documentName\}<\/span>/)

// Sprint 194 (the Experience lead, 16 December 2026): a role's unasked message is "<Role> wrote to you", the chat
// header's words; a real reply in a role's chat stays "<AI> replied in …"
const wrote = render(home({ waiting: { count: 1, items: [{ id: 'chat:c-11', source: 'chat', kind: 'reply', title: 'Northwind', detail: null, ai: 'Claude', since: ago(1), colorSlot: 3, role: 'Writer' }] }, others: [] }))
assert.match(wrote, />Writer wrote to you</)
assert.doesNotMatch(wrote, /replied/)
// Its icon is in the role's colours, as on the history dot, never the chat's bubble colour (the Experience lead, 18 December 2026)
assert.match(wrote, /data-role-wait="unread" style="color:var\(--r-accent\)"/)
const wroteYes = render(home({ waiting: { count: 1, items: [{ id: 'chat:c-12', source: 'chat', kind: 'reply', title: 'Writer', detail: null, ai: 'Claude', since: ago(1), colorSlot: 3, role: 'Writer', roleWaitsForYes: true }] }, others: [] }))
assert.match(wroteYes, /data-role-wait="yes" style="color:var\(--r-error\)"/)

// A chat titled by its first message is quoted, "to" not "in", the quote cut inside its marks (the Experience lead, 19 October)
const quoted = render(home({ waiting: { count: 1, items: [{ id: 'chat:c-10', source: 'chat', kind: 'reply', title: 'In one sentence, what is a module plan?', detail: null, ai: 'Claude', since: ago(2), colorSlot: 1, quoted: true }] }, others: [] }))
assert.match(quoted, /<div class="rh-wait-title"[^>]*><span>Claude replied to “<\/span><span class="rh-quote">In one sentence, what is a module plan\?<\/span><span>”<\/span><\/div>/)
assert.doesNotMatch(quoted, /replied in/)
// A long first message is cut at a word, the ellipsis inside the marks; a short one is whole
assert.equal(quoteWords('Read the three briefs in Research and tell me which parts of the module plan we should rewrite'), 'Read the three briefs in Research and tell me which…')
assert.equal(quoteWords('In one sentence, what is a module plan?'), 'In one sentence, what is a module plan?')
assert.equal(quoteWords('Plan the kickoff, the venue, the agenda, the invitations, the budget and more'), 'Plan the kickoff, the venue, the agenda, the…')
assert.ok(quoteWords('x'.repeat(200)).length <= QUOTE_LIMIT)
// The same rule for a question without its words: the quote, cut inside its marks
const asked = render(home({ waiting: { count: 1, items: [{ id: 'chat:c-11', source: 'chat', kind: 'question', title: 'Can you draft the venue email?', detail: null, ai: 'ChatGPT', since: ago(2), colorSlot: null, quoted: true }] }, others: [] }))
assert.match(asked, /ChatGPT asks you something in “<\/span><span class="rh-quote">Can you draft the venue email\?<\/span>/)

// #525, Sprint 142 R4 (#557): the folder's path in three parts. The start gives way first, then the parent folder,
// never the project's own folder, and the ellipsis touches the next character
assert.deepEqual(placeParts('~/Documents/Ritemark/Harbour'), { start: '~/Documents', parent: '/Ritemark/', folder: 'Harbour' })
assert.deepEqual(placeParts('~/Library/CloudStorage/OneDrive-Productory/Clients/Harbour leadership programme'), { start: '~/Library/CloudStorage/OneDrive-Productory', parent: '/Clients/', folder: 'Harbour leadership programme' })
assert.deepEqual(placeParts('C:\\Users\\a\\OneDrive - Productory\\Clients\\Harbour'), { start: 'C:\\Users\\a\\OneDrive - Productory', parent: '\\Clients\\', folder: 'Harbour' }, 'a Windows path splits at its backslashes')
assert.deepEqual(placeParts('~/Documents/X'), { start: '~', parent: '/Documents/', folder: 'X' })
assert.deepEqual(placeParts('/Work'), { start: '', parent: '', folder: '/Work' }, 'too short to cut')
// A width test by characters stands in for the line's measure
const fitsIn = (n: number) => (text: string) => text.length <= n
const long = '/private/tmp/claude-501/s142/T/rm-smoke-20261026/proj/Leadership programme'
assert.deepEqual(middleCut(long, fitsIn(200)), { text: long, wrap: false }, 'a path that fits is whole')
assert.deepEqual(middleCut(long, fitsIn(48)), { text: '/private/tmp/claude-5…/proj/Leadership programme', wrap: false }, 'the start gives way from its end; the ellipsis joins the parent with no space')
assert.deepEqual(middleCut(long, fitsIn(34)), { text: '/privat…/proj/Leadership programme', wrap: false })
assert.deepEqual(middleCut(long, fitsIn(27)), { text: '…/proj/Leadership programme', wrap: false }, 'then the start is only the ellipsis')
assert.deepEqual(middleCut(long, fitsIn(26)), { text: '…/pr…/Leadership programme', wrap: false }, 'then the parent folder gives way')
assert.deepEqual(middleCut(long, fitsIn(22)), { text: '…/Leadership programme', wrap: false }, 'the project’s own folder is never cut')
assert.deepEqual(middleCut(long, fitsIn(21)), { text: 'Leadership programme', wrap: false }, 'with no room for "…/", the folder alone')
assert.deepEqual(middleCut(long, fitsIn(12)), { text: 'Leadership programme', wrap: true }, 'a folder wider than the line on its own wraps')
assert.deepEqual(middleCut('C:\\Users\\a\\OneDrive - Productory\\Clients\\Harbour', fitsIn(30)), { text: 'C:\\Users\\a\\On…\\Clients\\Harbour', wrap: false }, 'a Windows path cuts at its backslashes')
assert.deepEqual(middleCut('/Work', fitsIn(3)), { text: '/Work', wrap: true }, 'a path of one folder wraps, never cut')
for (let n = 10; n < long.length; n++) {
  const { text } = middleCut(long, fitsIn(n))
  assert.ok(!/ …|… /.test(text), `no space beside the ellipsis at ${n}`)
  assert.ok(text.endsWith('Leadership programme'), `the folder whole at ${n}`)
}
assert.equal(parse(render(home())).querySelector('.rh-place')?.getAttribute('aria-label'),
  '~/Documents/Leadership programme. Show its files in Documents', 'the button still names the whole path, as on main; the breadcrumb is only what is drawn')
const missingPath = parse(render(home({ missing: { id: 'old-work', name: 'Old work', mark: 'OW', place: '~/Projects/Clients/Old work', here: false } }))).querySelector('.rh-path .rh-place-text')
assert.equal(missingPath?.text, '~/Projects/Clients/Old work', 'a missing project’s path is drawn the same way, and reads whole')

// Sprint 142 R3 (#557): what ends the switch note at once
assert.equal(SWITCH_NOTE_MS, 6000)
assert.equal(noteEndsOn({ type: 'pointerdown', insideNote: false }), true, 'a press on the page')
assert.equal(noteEndsOn({ type: 'pointerdown', insideNote: true }), false, 'a press on the note is using it')
assert.equal(noteEndsOn({ type: 'keydown', insideNote: false, key: 'a' }), true, 'typing')
assert.equal(noteEndsOn({ type: 'keydown', insideNote: false, key: 'Tab' }), false, 'Tab only moves the focus')
assert.equal(noteEndsOn({ type: 'keydown', insideNote: false, key: 'Meta' }), false, 'a modifier alone types nothing')
assert.equal(noteEndsOn({ type: 'keydown', insideNote: true, key: 'Enter' }), false, 'Enter on Go back')
assert.equal(noteEndsOn({ type: 'dragenter', insideNote: false, files: true }), true, 'files dragged over Home')
assert.equal(noteEndsOn({ type: 'dragenter', insideNote: false, files: false }), false, 'a drag of something else')
// What moved's first line never leaves "+." alone on a line (the Experience lead, #525)
assert.match(render(home({ guidance: { card: 'what-moved' } })), /a new one comes from the\u00a0\+\./)
// The cover, the page and the toast: the page and the cover sit in the desk's container, the toast outside it (a container would pin it)
const fitted = parse(render(home({ switchedFrom: { name: 'Sales proposal Q4' } } as Partial<HomeState>)))
assert.ok(fitted.querySelector('.rh-fit > .rh-cover') && fitted.querySelector('.rh-fit > .rh-page'), 'the cover and the page are in .rh-fit')
assert.ok(fitted.querySelector('.rh-desk > .rh-toast'), 'the toast stays outside .rh-fit')

// ── Sprint 140 (R2, R3, R14; S6, S9, S10, S13, S14, S15, S19, S61): the one guidance card, under Waiting for you ──

const ais = [
  { id: 'claude-code', name: 'Claude', state: 'ready' },
  { id: 'codex', name: 'ChatGPT', state: 'sign-in' },
  { id: 'opencode', name: 'OpenCode', state: 'set-up' },
] as const
const keysSet = { 'google-ai-key': false, 'openai-api-key': false, 'anthropic-api-key': false, 'openrouter-api-key': false }
const ready = (overrides: Record<string, unknown> = {}): HomeState['guidance'] => ({
  card: 'ready-request',
  kind: 'files',
  icon: 'folder-simple',
  heading: 'Nothing in this folder was moved or changed',
  body: 'Claude works only inside it. 37 files: 20 Word documents, 10 PDFs, 4 spreadsheets and 3 text documents.',
  button: 'Ask Claude what is here',
  note: 'Reads the names, then the five newest documents.',
  hide: 'Hide this in Training work',
  ai: 'claude-code',
  aiName: 'Claude',
  aiReady: true,
  signingIn: null,
  ais: [...ais],
  keysSet,
  problem: null,
  ...overrides,
} as HomeState['guidance'])
const withCard = parse(render(home({ guidance: ready() })))
assert.deepEqual(withCard.querySelectorAll('section').map((section) => section.getAttribute('aria-label') ?? section.getAttribute('aria-labelledby')),
  ['Waiting for you', 'rh-guide-head', 'Start something', 'Last changed'], 'S6, S9: Waiting for you first, then the one card, then Start something')
const guide = withCard.querySelector('.rh-guide')!
assert.equal(words(guide.querySelector('.rh-guide-hd')!), 'Nothing in this folder was moved or changed', 'S10: the heading')
assert.equal(words(guide.querySelector('.rh-guide-body')!), 'Claude works only inside it. 37 files: 20 Word documents, 10 PDFs, 4 spreadsheets and 3 text documents.')
assert.equal(words(guide.querySelector('.rh-split-main')!), 'Ask Claude what is here')
assert.equal(words(guide.querySelector('.rh-guide-note')!), 'Reads the names, then the five newest documents.')
assert.deepEqual(guide.querySelectorAll('button').map((button) => button.getAttribute('aria-label') ?? words(button)), ['Hide this in Training work', 'Ask Claude what is here', 'Ask with'], 'S15: the ×, the button and its caret, all named')
assert.equal(withCard.querySelectorAll('.rh-moved').length, 0, 'one card at a time')
// ── Sprint 156 (experience 35, "With no AI ready"; the Experience lead's answers 1–3, 5): with no AI ready the card signs in ──
// (its words are in two parts since #566, the first word apart, so they are read as text, not matched in the markup)
const noAiStates = [
  { id: 'claude-code', name: 'Claude', state: 'sign-in' },
  { id: 'codex', name: 'ChatGPT', state: 'sign-in' },
  { id: 'opencode', name: 'OpenCode', state: 'set-up' },
] as const
const noAi = (overrides: Record<string, unknown> = {}) => ready({
  body: 'ChatGPT works only inside it. 37 files: 20 Word documents, 10 PDFs, 4 spreadsheets and 3 text documents.',
  button: 'Sign in with ChatGPT',
  note: 'Any plan works, free included.',
  ai: 'codex',
  aiName: 'ChatGPT',
  aiReady: false,
  ais: [...noAiStates],
  ...overrides,
})
const signInCard = parse(render(home({ guidance: noAi() }))).querySelector('.rh-guide')!
assert.equal(words(signInCard.querySelector('.rh-guide-hd')!), 'Nothing in this folder was moved or changed', 'the heading stays')
assert.equal(words(signInCard.querySelector('.rh-guide-body')!), 'ChatGPT works only inside it. 37 files: 20 Word documents, 10 PDFs, 4 spreadsheets and 3 text documents.', 'the body names the AI')
assert.equal(words(signInCard.querySelector('.rh-split-main')!), 'Sign in with ChatGPT', 'the main part is the sign-in')
assert.equal(words(signInCard.querySelector('.rh-guide-note')!), 'Any plan works, free included.', 'the note says which plans work')
const iconMarkup = (name: 'sign-in' | 'chat-circle') => renderToStaticMarkup(createElement(Icon, { name, size: 14, tone: 'inherit' }))
assert.ok(signInCard.querySelector('.rh-split-main')!.innerHTML.includes(iconMarkup('sign-in')), 'the sign-in icon')
assert.ok(!signInCard.querySelector('.rh-split-main')!.innerHTML.includes(iconMarkup('chat-circle')), 'not the request\'s icon')
assert.ok(guide.querySelector('.rh-split-main')!.innerHTML.includes(iconMarkup('chat-circle')), 'a ready card keeps the request\'s icon')
assert.equal(signInCard.querySelector('.rm-split')!.hasAttribute('data-busy'), false, 'not waiting before the press')
assert.deepEqual(signInCard.querySelectorAll('button').map((button) => button.getAttribute('aria-label') ?? words(button)), ['Hide this in Training work', 'Sign in with ChatGPT', 'Ask with'], 'no Cancel or second line before the press')
assert.equal(signInCard.querySelector('.rh-guide-problem'), null)
assert.equal(mainTip(noAi() as never), 'Opens ChatGPT’s sign-in in your browser', 'answer 3: what the press opens')
assert.equal(mainTip(noAi({ ai: 'claude-code', aiName: 'Claude' }) as never), 'Opens Claude’s sign-in in your browser', 'Claude\'s, when Claude leads')
assert.equal(mainTip(noAi({ ai: 'opencode', aiName: 'OpenCode' }) as never), 'Add an API key of your own for OpenCode', 'OpenCode\'s Set up, in the welcome\'s words')
assert.equal(mainTip(ready({ ai: 'codex', aiName: 'ChatGPT' }) as never), 'Sends this request in a new chat with ChatGPT', 'the name comes from the host, never a fallback to Claude')
assert.equal(words(parse(render(home({ guidance: noAi({ ai: 'claude-code', aiName: 'Claude', button: 'Sign in with Claude', note: 'Needs a paid plan, such as Pro or Max.' }) }))).querySelector('.rh-split-main')!), 'Sign in with Claude', 'a lapsed Claude leads')

// A press of the main part with no AI ready goes to the host (it opened Ask with until 2.2); Set up OpenCode opens the key sheet
const page = { sheet: 0, pressing: 0, openKeySheet() { this.sheet += 1 }, startPressing() { this.pressing += 1 } }
const before = posted.length
pressMain(noAi() as never, page)
assert.deepEqual(posted.slice(before), [{ type: 'home/ready-request' }], 'the press sends home/ready-request, which signs in')
pressMain(noAi({ kind: 'sample' }) as never, page)
assert.equal(page.pressing, 0, 'a sample\'s card with no AI ready signs in; it isn\'t the board\'s hand-over')
pressMain(noAi({ ai: 'opencode', aiName: 'OpenCode' }) as never, page)
assert.equal(page.sheet, 1, 'Set up OpenCode opens the key sheet, as Ask with does')
assert.deepEqual(posted.slice(before), [{ type: 'home/ready-request' }, { type: 'home/ready-request' }], 'and sends nothing')
pressMain(ready({ kind: 'sample' }) as never, page)
assert.equal(page.pressing, 1, 'a ready sample still waits for the board')
posted.splice(before)

// Ask with is unchanged (answer 5): the host's list is asserted where the host builds it (src/guidance/GuidanceHost.test.ts)

// Signing in, before the page is open (VS Code may ask "open the website?" first): the button waits, nothing else yet
const starting = parse(render(home({ guidance: noAi({ signingIn: 'starting' }) }))).querySelector('.rh-guide')!
assert.equal(words(starting.querySelector('.rh-split-main')!), 'Signing in…')
assert.ok(starting.querySelector('.rm-split')!.hasAttribute('data-busy'), 'the whole button waits, caret too')
assert.equal(words(starting.querySelector('.rh-guide-note')!), 'Any plan works, free included.', 'it doesn\'t say the browser opened before it has')
assert.deepEqual(starting.querySelectorAll('button').map((button) => button.getAttribute('aria-label') ?? words(button)), ['Hide this in Training work', 'Signing in…', 'Ask with'])

// Signing in, the page open: the welcome's frame 2 in the card's own parts (answer 1)
const waiting = parse(render(home({ guidance: noAi({ signingIn: 'waiting' }) }))).querySelector('.rh-guide')!
assert.equal(words(waiting.querySelector('.rh-split-main')!), 'Signing in…', 'the main part waits with the spinner')
assert.ok(waiting.querySelector('.rm-split')!.hasAttribute('data-busy'))
assert.ok(waiting.querySelector('.rh-split-main')!.hasAttribute('disabled') && waiting.querySelector('.rm-split-more')!.hasAttribute('disabled'), 'a second press can\'t start another (answer 7)')
assert.equal(words(waiting.querySelector('.rh-guide-note')!), 'Your browser opened ChatGPT’s sign-in page.', 'the note is the welcome\'s')
assert.deepEqual(waiting.querySelectorAll('button').map((button) => button.getAttribute('aria-label') ?? words(button)),
  ['Hide this in Training work', 'Signing in…', 'Ask with', 'Cancel', 'Did nothing open? Open the page again'], 'Cancel follows the button; the line under the row re-opens the page')
const waitRows = waiting.querySelectorAll('.rh-guide-go')
assert.equal(waitRows.length, 2, 'the reopen line is its own row, under the button\'s')
assert.ok(waitRows[0].querySelector('.rh-split') && words(waitRows[0].querySelectorAll('button')[2]) === 'Cancel', 'Cancel is in the button\'s row')
assert.equal(words(waitRows[1]), 'Did nothing open? Open the page again')
assert.match(render(home({ guidance: noAi({ signingIn: 'waiting', ai: 'claude-code', aiName: 'Claude' }) })), /Your browser opened Claude’s sign-in page\./, 'Claude\'s, when Claude leads')
const settingsWait = parse(render(home({ guidance: noAi({ signingIn: 'waiting', ai: 'opencode', aiName: 'OpenCode' }) }))).querySelector('.rh-guide')!
assert.equal(words(settingsWait.querySelector('.rh-split-main')!), 'Signing in…')
assert.ok(settingsWait.querySelector('.rh-split-main')!.hasAttribute('disabled'))
assert.equal(settingsWait.querySelectorAll('.rh-guide-go').length, 1, 'Settings sign-in has no browser reopen row')

// A failure or a timeout: back as it was, with the welcome's reason on the card's problem line; pressing again retries
const failedSignIn = parse(render(home({ guidance: noAi({ problem: 'The sign-in page wasn’t finished in time. Sign in again when you’re ready.' }) }))).querySelector('.rh-guide')!
assert.equal(words(failedSignIn.querySelector('.rh-guide-problem')!), 'The sign-in page wasn’t finished in time. Sign in again when you’re ready.')
assert.equal(words(failedSignIn.querySelector('.rh-split-main')!), 'Sign in with ChatGPT', 'the card is back as it was: its press is the retry')
assert.deepEqual(failedSignIn.querySelectorAll('button').map((button) => button.getAttribute('aria-label') ?? words(button)), ['Hide this in Training work', 'Sign in with ChatGPT', 'Ask with'], 'no Try again button')
// A press that did not start says so on the card
assert.match(render(home({ guidance: ready({ problem: 'That card is no longer on the board.' }) })), /role="status">That card is no longer on the board\./)

// Experience 53, frame 6: the open-source card in the guidance slot.
const openSource = parse(render(home({ guidance: { card: 'open-source' } }))).querySelector('.rh-guide')!
assert.equal(words(openSource.querySelector('.rh-guide-hd')!), 'Ritemark is open source')
assert.equal(words(openSource.querySelector('.rh-guide-body')!), 'Ritemark is free and open source. A star on GitHub helps other people find it, and in Discussions you can ask us and others anything.')
assert.equal(words(openSource.querySelector('.rh-guide-note')!), 'Both open in your browser.')
assert.deepEqual(openSource.querySelectorAll('button').map((button) => button.getAttribute('aria-label') ?? words(button)), ['Not now', 'Star on GitHub', 'Discussions'])
assert.equal(openSource.querySelectorAll('.rh-guide-go button.h-7').length, 2)
assert.equal(openSource.querySelector('input'), null)
const guidanceSource = readFileSync(new URL('./GuidanceCards.tsx', import.meta.url), 'utf8')
assert.equal(HOME_WORDS.sourceStarTip, 'Opens Ritemark on GitHub')
assert.equal(HOME_WORDS.sourceDiscussionsTip, "Opens Ritemark's Discussions on GitHub")
assert.match(guidanceSource, /<Tooltip label=\{words\.sourceStarTip\} asChild>\s*<Button[^\n]*action: 'star'/)
assert.match(guidanceSource, /<Tooltip label=\{words\.sourceDiscussionsTip\} asChild>\s*<Button[^\n]*action: 'discussions'/)
assert.deepEqual(openSource.querySelectorAll('.rh-guide-go button[data-state="closed"]').map(words), ['Star on GitHub', 'Discussions'])

assert.deepEqual(posted, [], 'drawing sends nothing to the host')

// Sprint 159 (deck icons): under Last changed a deck shows the deck's own icon, a document the page
{
  const { recentIcon } = await import('./homeWords')
  const row = { id: 'file:1', name: 'Talk.deck', extension: '.md', folder: null, about: false, changedAt: '2026-11-16T18:00:00.000Z' }
  assert.equal(recentIcon({ ...row, kind: 'deck' }), 'presentation', 'a deck')
  assert.equal(recentIcon({ ...row, kind: 'markdown' }), 'file-text', 'a document')
  assert.equal(recentIcon({ ...row, name: 'Pitch', extension: '.pptx', kind: 'slides' }), 'file-ppt', 'PowerPoint keeps its own page, as in Documents')
}
const quickLook = parse(render(home({ guidance: {
  card: 'quick-look',
  body: 'Finder can show your decks’ first slides.',
  button: 'Open System Settings',
} })))
const note = quickLook.querySelector('section[aria-labelledby="rh-quick-look-note"]')!
assert.equal(note.querySelector('#rh-quick-look-note')?.text, 'Finder can show your decks’ first slides.')
assert.deepEqual(note.querySelectorAll('button').map(words), ['Open System Settings', 'Not now'])
assert.equal(note.querySelectorAll('.rh-guide-go > span[data-state="closed"] > button').length, 2, 'both note actions use Tooltip triggers')

console.log('home: all assertions passed')

// #1311 screen check: the list's one column may shrink below its longest title, so a long document name ends with "…"
assert.match(readFileSync(new URL('./home.css', import.meta.url), 'utf8'), /\.rh-waiting-list \{ display: grid; grid-template-columns: minmax\(0, 1fr\);/)
