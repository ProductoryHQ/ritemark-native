/**
 * Sprint 198 PR 7 (#1241): Settings' per-item "What each AI can use", drawn: its groups and sources, each column's
 * state and link, the narrow layout (one block per AI below 480 px), and a ✓ in ink, never green.
 * Run (from webview/): npx tsx --tsconfig tsconfig.json src/components/settings/reachTable.test.ts
 */
import assert from 'node:assert/strict'

const React = await import('react')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
const { createElement } = React
const { renderToStaticMarkup } = await import('react-dom/server')
const { ReachTable, reachColumnStates, openFileMessage } = await import('./ReachTable')

const data = {
  ritemarkTools: [{ group: 'browser', name: 'browser_open', description: '' }, { group: 'board', name: 'card_add', description: '' }],
  projectSkills: [{ name: 'cite-sources', description: 'Cite' }],
  byRuntime: {},
  fromFiles: { codex: [{ kind: 'connector' as const, name: 'Gmail', origin: 'ai-own' as const, place: 'account' as const, plugin: 'gmail' }], gemini: [] },
  claudeFolderSkills: [],
  opencodeFileFound: false,
}
const columns = ['claude-code', 'codex', 'opencode', 'gemini'] as const
const states = { 'claude-code': 'signed-out', codex: 'ready', opencode: 'needs-key', gemini: 'not-installed' } as const
const draw = (width: number) => renderToStaticMarkup(createElement(ReachTable, { data, columns: [...columns], states, initialWidth: width }))

const wide = draw(520)
assert.match(wide, /data-reach-layout="table"/)
assert.ok(wide.indexOf('From Ritemark') < wide.indexOf('This project&#x27;s skills') && wide.indexOf('This project&#x27;s skills') < wide.indexOf('Each AI&#x27;s own'), 'the three groups, in order')
for (const words of ['Browser', 'Opens and reads web pages', 'Tasks', 'cite-sources', '.agents/skills in this folder', 'Gmail', 'Plugin in your ChatGPT account']) assert.ok(wide.includes(words), words)
for (const words of ['Manage in Claude ↗', 'Manage in ChatGPT ↗', 'Manage in Gemini ↗']) assert.ok(wide.includes(`aria-label="${words.replace(' ↗', '')}"`), `${words}: the link's accessible name names the AI`)
assert.ok(wide.includes('A blank means Ritemark can'), 'what a blank cell means')
assert.ok(wide.includes('Not on this computer') && wide.includes('Not signed in') && wide.includes('Needs an API key'), 'each column says what it can’t show')
assert.ok(!/overflow-x-auto|overflow-x-scroll/.test(wide), 'no horizontal scroll')
// Every link and button stays on one line
assert.equal((wide.match(/<button/g) ?? []).length, (wide.match(/<button[^>]*whitespace-nowrap/g) ?? []).length, 'single-line buttons')

// OpenCode with no file: plain muted words, not a faded or disabled link (the Experience lead, #1394)
assert.match(wide, /data-reach-no-file[^>]*text-\[var\(--r-ink-muted\)\][^>]*>No file yet</)
assert.ok(!/<button[^>]*\sdisabled=""/.test(wide), 'no disabled link')
// Gemini: no file → its docs link; a file → "Open its file", which names only the AI (the host finds the path)
assert.ok(wide.includes('aria-label="Manage in Gemini"'))
assert.ok(/<button[^>]*aria-label="Manage in ChatGPT"[^>]*>Manage ↗<\/button>/.test(wide), 'the name is on the button itself')
let opened: string | undefined
const withFile = renderToStaticMarkup(createElement(ReachTable, { data: { ...data, geminiFileFound: true }, columns: ['gemini'], states: { gemini: 'ready' }, initialWidth: 520, onOpenFile: (ai: string) => { opened = ai } }))
assert.match(withFile, /data-reach-manage="gemini"[\s\S]*aria-label="Open Gemini&#x27;s file"[^>]*>Open its file/)
assert.ok(!withFile.includes('Manage in Gemini'), 'the docs link only without a file')
void opened
// One line says what a blank and a — mean
assert.match(wide, /data-reach-key[^>]*>A blank means Ritemark can&#x27;t tell yet\. — means it doesn&#x27;t have it\./)
assert.match(withFile, /data-reach-key[^>]*>— means it doesn&#x27;t have it\./, 'no blank: only the —')

const narrow = draw(400)
assert.match(narrow, /data-reach-layout="blocks"/)
assert.ok(!narrow.includes('<table'), 'no table below 480 px')
for (const id of columns) assert.ok(narrow.includes(`data-reach-block="${id}"`), `a block for ${id}`)
// The shared rows once, at the top, under "Every AI here can use"; no marks anywhere (the Experience lead, #1394)
assert.ok(narrow.indexOf('data-reach-shared') < narrow.indexOf('data-reach-block='), 'the shared block comes first')
assert.match(narrow, /data-reach-shared[^>]*><h4[^>]*>Every AI here can use<\/h4>/)
assert.equal(narrow.split('>Browser<').length - 1, 1, 'Browser is listed once')
assert.equal(narrow.split('>cite-sources<').length - 1, 1, 'the project skill is listed once')
assert.ok(!narrow.includes('data-reach-mark'), 'no ✓ or — in the blocks')
assert.ok(!narrow.includes('data-reach-key'), 'no key for marks the blocks don’t draw (review 2 of #1394)')
const block = (id: string) => narrow.slice(narrow.indexOf(`data-reach-block="${id}"`), (narrow.indexOf('<section', narrow.indexOf(`data-reach-block="${id}"`)) + 1 || narrow.length + 1) - 1)
assert.ok(block('codex').includes('>Gmail<') && block('codex').includes('Plugin in your ChatGPT account'), 'ChatGPT’s block lists its own')
assert.ok(!block('claude-code').includes('>Gmail<'), 'only its own')
assert.ok(!block('codex').includes('>Browser<'), 'shared rows are not repeated')
assert.ok(block('opencode').includes('Needs an API key') && !block('opencode').includes('found yet'), 'not known: its status, not “none found”')
assert.match(narrow, /<h4[^>]*>Claude<\/h4>/, 'the AI’s name as its heading')
for (const words of ['Manage in Claude ↗', 'Manage in ChatGPT ↗', 'Manage in Gemini ↗', 'No file yet']) assert.ok(narrow.includes(words), `${words} in full in a block`)
assert.ok(!/overflow-x-auto|overflow-x-scroll/.test(narrow))

// ✓ in ink and — muted; nothing green
const wideGeminiReady = renderToStaticMarkup(createElement(ReachTable, { data, columns: [...columns], states: { ...states, gemini: 'ready' }, initialWidth: 520 }))
for (const markup of [wideGeminiReady]) {
  assert.ok(markup.includes('data-reach-mark="yes"') && markup.includes('data-reach-mark="no"'))
  assert.ok(/data-reach-mark="yes"[^>]*text-\[var\(--r-ink-strong\)\]/.test(markup), 'the ✓ is drawn in ink')
  assert.ok(!/success|green|emerald/i.test(markup), 'no green anywhere in the table')
}
assert.ok(!/success|green|emerald/i.test(narrow), 'no green in the blocks')
assert.ok(!/success|green|emerald/i.test(narrow), 'no green in the blocks')

// Column states from AI accounts' rows
const settings = {
  componentStatus: { claudeCode: { state: 'not-installed' } },
  pending: {},
  openaiKeyConfigured: false, anthropicKeyConfigured: false, googleKeyConfigured: false, openrouterKeyConfigured: false, openrouterEnabled: true,
} as never
const got = reachColumnStates(settings, { enabled: true, binaryMissing: true } as never, false, null, {})
assert.deepEqual(got, { 'claude-code': 'not-installed', codex: 'not-installed', gemini: 'checking', opencode: 'needs-key' })
const ready = reachColumnStates({ ...(settings as object), componentStatus: { claudeCode: { state: 'ready' } }, openaiKeyConfigured: true } as never, { enabled: true, authenticated: true } as never, false,
  { install: { state: 'missing', message: '' }, sign: { state: 'signed-out' } } as never, {})
assert.deepEqual(ready, { 'claude-code': 'ready', codex: 'ready', gemini: 'not-installed', opencode: 'ready' })
// Gemini's install states, as its AI accounts row (review of #1394)
const geminiState = (install: object) => reachColumnStates(settings, { enabled: true } as never, false, { install, sign: { state: 'signed-out' } } as never, {}).gemini
assert.equal(geminiState({ state: 'getting' }), 'getting')
assert.equal(geminiState({ state: 'check-failed', message: '' }), 'cant-start')
assert.equal(geminiState({ state: 'refused', message: '', source: 'path', path: '/x' }), 'cant-start')
assert.equal(geminiState({ state: 'missing', message: '' }), 'not-installed')
// The agents list under the table is "Each AI's agents", with its per-AI subheading (the Experience lead, #1394)
const { ReachSection } = await import('./ReachSection')
const section = renderToStaticMarkup(createElement(ReachSection, {
  data: { type: 'settings:reach', ...data, eachAiOwn: [], revealLabel: 'Reveal in Finder' } as never,
  shown: { gemini: true, opencode: true }, states, onAction() {},
}))
assert.match(section, /<h3[^>]*>Each AI&#x27;s agents<\/h3>/)
assert.ok(!/<h3[^>]*>Each AI&#x27;s own<\/h3>/.test(section), 'the table’s group keeps “Each AI’s own”; the list no longer does')
assert.ok(section.includes('>Claude</div>'), 'its per-AI subheading stays')
// Claude signed out, its list unknown: the sign-in line in its block and under the table's own rows; ChatGPT keeps
// "none found" (its list comes from its files) (the Experience lead, #1394)
const signInLine = "Sign in to see Claude&#x27;s own skills and connectors."
assert.match(narrow, new RegExp(`data-reach-block="claude-code"[^]*?Not signed in</span><div data-reach-sign-in="claude-code"[^>]*>${signInLine}`))
assert.ok(wide.includes(`data-reach-sign-in="claude-code"`) && wide.includes(signInLine), 'in the full table too')
const chatgptOut = renderToStaticMarkup(createElement(ReachTable, { data: { ...data, fromFiles: { codex: [] } }, columns: ['codex'], states: { codex: 'signed-out' }, initialWidth: 400 }))
assert.ok(!chatgptOut.includes('data-reach-sign-in') && chatgptOut.includes('No skills or connectors of its own found yet.'), 'ChatGPT signed out: none found, no sign-in line')
// Review 2 of #1394
// The sign-in line wins: never "none found" beside it in the table
const signedOutTable = renderToStaticMarkup(createElement(ReachTable, { data: { ...data, fromFiles: { codex: [] } }, columns: ['claude-code', 'codex'], states: { 'claude-code': 'signed-out', codex: 'ready' }, initialWidth: 520 }))
assert.ok(signedOutTable.includes('data-reach-sign-in="claude-code"') && !signedOutTable.includes('of their own found yet'), 'sign-in line alone')
// No project skills at all: the narrow layout says so
const noSkills = renderToStaticMarkup(createElement(ReachTable, { data: { ...data, projectSkills: [] }, columns: [...columns], states, initialWidth: 400 }))
assert.match(noSkills, /data-reach-shared[^]*No skills in \.agents\/skills here yet\./)
// An AI that can't start: no "Read from its last chat"
const cantStart = renderToStaticMarkup(createElement(ReachTable, { data: { ...data, byRuntime: { gemini: { items: [], at: Date.now() } } }, columns: ['gemini'], states: { gemini: 'cant-start' }, initialWidth: 520 }))
assert.ok(!cantStart.includes('Read from its last chat'))
const readyAge = renderToStaticMarkup(createElement(ReachTable, { data: { ...data, byRuntime: { gemini: { items: [], at: Date.now() } } }, columns: ['gemini'], states: { gemini: 'ready' }, initialWidth: 520 }))
assert.ok(readyAge.includes('Read from its last chat'))

// "Open its file", clicked: the page sends only the AI's name; the host finds the file
{
  const { createDocument } = await import('@mixmark-io/domino')
  const { flushSync } = await import('react-dom')
  const { createRoot } = await import('react-dom/client')
  const doc = createDocument('<!doctype html><html><body></body></html>') as unknown as Document
  const host = doc.createElement('div')
  doc.body.appendChild(host)
  const globals = { document: doc, window: globalThis, HTMLIFrameElement: class {}, ResizeObserver: class { observe() {} disconnect() {} } }
  Object.assign(globalThis, globals)
  const sent: unknown[] = []
  const root = createRoot(host)
  try {
    flushSync(() => root.render(createElement(ReachTable, { data: { ...data, geminiFileFound: true }, columns: ['gemini'], states: { gemini: 'ready' }, initialWidth: 520, onOpenFile: (ai) => sent.push(openFileMessage(ai)) })))
    const button = host.querySelector('button[aria-label="Open Gemini\'s file"]')!
    assert.ok(button, 'the button is there')
    const event = doc.createEvent('Event')
    event.initEvent('click', true, true)
    flushSync(() => button.dispatchEvent(event))
    assert.deepEqual(sent, [{ type: 'reach:openFile', ai: 'gemini' }], 'only the AI, never a path')
  } finally {
    root.unmount()
    for (const key of Object.keys(globals)) Reflect.deleteProperty(globalThis, key)
  }
}
console.log('reachTable (webview): ok')
