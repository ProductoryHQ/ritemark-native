/**
 * Tests for the Agents place's rows (Sprint 134, R24 and W18):
 * - an agent whose file chose a colour (`color:`, its settings' Color field) is sent with it and drawn in it;
 * - a colour guessed from the name is neither sent nor drawn, and an agent with no colour keeps the muted icon;
 * - Sprint 186 R9 (PR 5b): agent and command rows moved to Settings › AI accounts ("Each AI's own"); the colour moved
 *   with the row (drawn on its icon there), and a change of colour in the file reaches that row on the next read;
 * - every agent and command row the place has is a Settings row; a Settings action acts only on a listed file;
 * - the row menu says Reveal in Finder on the Mac and Reveal in File Explorer on Windows.
 *
 * The place's own script runs here in a small stand-in for the page, so what it draws is what is checked.
 *
 * Run: npx tsx src/views/AgentLibraryViewProvider.test.ts
 */

// ── A vscode stub, before the provider loads ─────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('module') as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean) => string;
};

interface FakeUri { fsPath: string; path: string; toString(): string }
function fakeUri(fsPath: string): FakeUri {
  return { fsPath, path: fsPath, toString: () => `vscode-resource:${fsPath}` };
}

const vscodeStub = {
  Uri: {
    file: (p: string) => fakeUri(p),
    joinPath: (base: FakeUri, ...parts: string[]) => fakeUri([base.fsPath, ...parts].join('/')),
  },
  ViewColumn: { Beside: -2 },
  commands: { executeCommand: (...args: unknown[]) => { executed.push(args); return Promise.resolve(); } },
  EventEmitter: class<T> {
    private listeners: Array<(value: T) => void> = [];
    event = (listener: (value: T) => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
    fire(value: T) { for (const listener of this.listeners) listener(value); }
  },
  window: {
    showWarningMessage: () => Promise.resolve(undefined),
    showErrorMessage: () => Promise.resolve(undefined),
  },
  workspace: {
    // What the row actions send to the trash, for the Settings action tests
    fs: { delete: (uri: FakeUri) => { trashed.push(uri.fsPath); return Promise.resolve(); } },
  },
};
const trashed: string[] = [];
const executed: unknown[][] = [];

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request: string, parent: unknown, isMain: boolean) {
  if (request === 'vscode') return '__vscode_stub_agent_library__';
  return originalResolve.call(this, request, parent, isMain);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(require as any).cache['__vscode_stub_agent_library__'] = {
  id: '__vscode_stub_agent_library__',
  filename: '__vscode_stub_agent_library__',
  loaded: true,
  children: [],
  paths: [],
  exports: vscodeStub,
};

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vm from 'node:vm';

// ~/.claude is read too: point the home at an empty folder so only this test's agents are found
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-agent-colours-home-'));
process.env.HOME = home;
process.env.USERPROFILE = home;

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AgentLibraryViewProvider, revealInOsLabel } = require('./AgentLibraryViewProvider') as typeof import('./AgentLibraryViewProvider');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { reachSettings } = require('../settings/reachSettings') as typeof import('../settings/reachSettings');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { discoverAgents } = require('../agent/discovery') as typeof import('../agent/discovery');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { AGENT_COLORS } = require('../agent/iconPack') as typeof import('../agent/iconPack');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { COLOR_OPTIONS } = require('../../webview/src/components/agent/agentSchema') as typeof import('../../webview/src/components/agent/agentSchema');

// ── A project with agents: chosen, guessed, none, and colours the Color field doesn't offer ──
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-agent-colours-ws-'));
const agentsDir = path.join(workspace, '.claude', 'agents');
fs.mkdirSync(agentsDir, { recursive: true });
function writeAgent(slug: string, fields: string[]): string {
  const filePath = path.join(agentsDir, `${slug}.md`);
  fs.writeFileSync(filePath, ['---', `name: ${slug}`, ...fields, '---', '', 'Body.', ''].join('\n'), 'utf8');
  return filePath;
}
const outliner = writeAgent('outliner', ['description: Turns notes into outlines', 'color: yellow']);
writeAgent('quoted-red', ['description: Keeps a tidy tone', 'color: "Red"']);
// "review" makes the name guess blue (iconPack's heuristics): guessed, not chosen
writeAgent('draft-reviewer', ['description: Reads drafts']);
writeAgent('helper', ['description: Helps']);
// indigo is a colour iconPack knows but the Color field does not offer; magenta is no colour at all
writeAgent('old-indigo', ['description: From an older file', 'color: indigo']);
writeAgent('magenta', ['description: Mistyped', 'color: magenta']);
// CLAUDE.md is instructions, not an agent: no colour of its own on its row
fs.writeFileSync(path.join(workspace, 'CLAUDE.md'), '---\ncolor: red\n---\n\nInstructions.\n', 'utf8');

// ── The place, with a stand-in webview view ──────────────────────────────────
type Message = { type: string; [key: string]: unknown };
type AgentRow = { id: string; filePath: string; color: string; chosenColor?: string; isMainAgent: boolean; scope: string };

function openPlace() {
  const posted: Message[] = [];
  let onMessage: (message: Message) => void = () => undefined;
  const view = {
    webview: {
      options: {},
      html: '',
      cspSource: 'vscode-resource:',
      asWebviewUri: (uri: FakeUri) => uri.toString(),
      onDidReceiveMessage: (listener: (message: Message) => void) => {
        onMessage = listener;
        return { dispose() { /* nothing */ } };
      },
      postMessage: (message: Message) => {
        posted.push(message);
        return Promise.resolve(true);
      },
    },
  };
  const provider = new AgentLibraryViewProvider(fakeUri('/ext') as never, workspace);
  provider.resolveWebviewView(view as never, {} as never, {} as never);
  onMessage({ type: 'ready' });
  const lastItems = () => [...posted].reverse().find(message => message.type === 'items') as Message & { agents: AgentRow[] };
  return { provider, view, posted, lastItems };
}

/** The place's page script, run against a minimal page: enough for render() and the row menu. */
function runPage(html: string) {
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(script, 'the page has its script');
  const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  class FakeElement {
    children: FakeElement[] = [];
    className = '';
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    classList = { add() { /* nothing */ }, remove() { /* nothing */ }, toggle() { /* nothing */ }, contains: () => false };
    private _text = '';
    private _html = '';
    get textContent() { return this._text; }
    set textContent(value: string) { this._text = String(value); this._html = escapeText(this._text); }
    get innerHTML() { return this._html; }
    set innerHTML(value: string) { this._html = value; this.children = []; }
    addEventListener() { /* nothing */ }
    setAttribute() { /* nothing */ }
    focus() { /* nothing */ }
    select() { /* nothing */ }
    appendChild(child: FakeElement) { this.children.push(child); return child; }
    querySelectorAll() { return []; }
    querySelector() { return null; }
    contains() { return false; }
    getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }; }
  }
  const elements = new Map<string, FakeElement>();
  const listeners: Array<(event: { data: unknown }) => void> = [];
  const context: Record<string, unknown> = {
    acquireVsCodeApi: () => ({ postMessage: () => undefined }),
    document: {
      getElementById: (id: string) => {
        if (!elements.has(id)) elements.set(id, new FakeElement());
        return elements.get(id);
      },
      createElement: () => new FakeElement(),
      addEventListener() { /* nothing */ },
    },
    window: {
      addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
        if (type === 'message') listeners.push(listener);
      },
      innerWidth: 300,
      innerHeight: 800,
    },
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
    console,
  };
  vm.createContext(context);
  vm.runInContext(script!, context);
  return {
    send: (data: unknown) => listeners.forEach(listener => listener({ data })),
    content: () => elements.get('content')!.innerHTML,
    stepMenuLabels: (step: unknown) => {
      const entries = (context.stepMenuEntries as (s: unknown) => unknown[])(step);
      (context.showContextMenu as (x: number, y: number, item: null, a: undefined, e: unknown[]) => void)(0, 0, null, undefined, entries);
      return elements.get('contextMenu')!.children.filter(child => child.className.startsWith('context-menu-item')).map(child => child.textContent);
    },
    menuLabels: (item: AgentRow) => {
      (context.showContextMenu as (x: number, y: number, item: AgentRow) => void)(0, 0, item);
      return elements.get('contextMenu')!.children.filter(child => child.className.startsWith('context-menu-item')).map(child => child.textContent);
    },
  };
}

/** The class of the icon on the row for a file. */
function iconClassFor(content: string, filePath: string): string | undefined {
  const at = content.indexOf(`data-filepath="${filePath}"`);
  if (at === -1) return undefined;
  return /<i class="([^"]*)"/.exec(content.slice(at))?.[1];
}

function withPlatform<T>(platform: NodeJS.Platform, run: () => T): T {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...original, value: platform });
  try {
    return run();
  } finally {
    Object.defineProperty(process, 'platform', original);
  }
}

let failures = 0;
async function test(name: string, run: () => void | Promise<void>): Promise<void> {
  try {
    await run();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failures++;
    console.error(`  ✗ ${name}\n    ${(error as Error).message.split('\n').join('\n    ')}`);
  }
}

async function main(): Promise<void> {
  await test('the eight agent colours are the ones the Color field offers', () => {
    assert.deepEqual([...AGENT_COLORS].sort(), [...COLOR_OPTIONS].sort());
  });

  await test('discovery carries a chosen colour apart from a guessed one', () => {
    const byId = new Map(discoverAgents(workspace).map(agent => [agent.id, agent]));
    assert.equal(byId.get('outliner')?.chosenColor, 'yellow');
    assert.equal(byId.get('quoted-red')?.chosenColor, 'red');
    // the name still guesses a colour, which stays in `color` and is not chosen
    assert.equal(byId.get('draft-reviewer')?.color, 'blue');
    assert.equal(byId.get('draft-reviewer')?.chosenColor, undefined);
    assert.equal(byId.get('helper')?.chosenColor, undefined);
    assert.equal(byId.get('old-indigo')?.chosenColor, undefined);
    assert.equal(byId.get('magenta')?.chosenColor, undefined);
    assert.equal(byId.get('CLAUDE')?.isMainAgent, true);
    assert.equal(byId.get('CLAUDE')?.chosenColor, undefined);
  });

  await test('the row data sends a chosen colour and no guessed one', () => {
    const { lastItems } = openPlace();
    const sent = new Map(lastItems().agents.map(agent => [agent.id, agent]));
    assert.deepEqual(
      Object.fromEntries([...sent].map(([id, agent]) => [id, agent.chosenColor ?? null])),
      { CLAUDE: null, 'draft-reviewer': null, helper: null, magenta: null, 'old-indigo': null, outliner: 'yellow', 'quoted-red': 'red' },
    );
  });

  // Sprint 186 R9 (PR 5b): the place's agent and command rows moved to Settings › AI accounts ("Each AI's own").
  // Checked against what the place itself sends and draws from (its items message, both scopes, no instruction files),
  // not against the discovery filters Settings uses (review of #1266).
  await test('every agent and command row the place has is a Settings row, in both scopes', () => {
    const { lastItems } = openPlace();
    const sent = lastItems() as Message & { agents: Array<AgentRow & { isMainAgent?: boolean; filePath: string }>; commands: Array<{ filePath: string }> };
    const placeRows = [
      ...sent.agents.filter((agent) => !agent.isMainAgent).map((agent) => agent.filePath),
      ...sent.commands.map((command) => command.filePath),
    ].sort();
    assert.ok(placeRows.length > 0);
    const settingsRows = reachSettings(workspace, { ritemarkTools: [], revealLabel: 'x' }).eachAiOwn.map((row) => row.filePath).sort();
    assert.deepEqual(settingsRows, placeRows);
  });

  await test('a Settings row keeps the place\'s warning and its path for the tooltip', () => {
    const rows = reachSettings(workspace, { ritemarkTools: [], revealLabel: 'x' }).eachAiOwn;
    const outlinerRow = rows.find((row) => row.filePath === outliner);
    assert.equal(outlinerRow?.displayPath, path.join('.claude', 'agents', 'outliner.md'));
    assert.equal(outlinerRow?.warn, undefined);
    const helperRow = rows.find((row) => row.filePath === path.join(agentsDir, 'helper.md'));
    assert.ok(helperRow, 'helper has a row');
  });

  await test('a Settings action acts only on a listed agent or command file (review of #1266)', async () => {
    const { provider } = openPlace();
    trashed.length = 0;
    const outside = path.join(workspace, 'notes.md');
    fs.writeFileSync(outside, '# notes\n', 'utf8');
    try {
      assert.equal(await provider.runItemAction('trash', outside), false, 'a file outside the list');
      assert.equal(await provider.runItemAction('trash', path.join(os.homedir(), '.ssh', 'id_rsa')), false, 'a file outside the folder');
      assert.equal(await provider.runItemAction('trash', path.join(agentsDir, '..', '..', 'notes.md')), false, 'a path that climbs out');
      assert.equal(await provider.runItemAction('trash', 'relative/outliner.md'), false, 'a relative path');
      assert.equal(await provider.runItemAction('launchChat', outliner, 'helper'), false, 'an agent id of another row');
      assert.deepEqual(trashed, [], 'nothing went to the trash');
      // A listed file, written with a detour, is acted on as its listed path
      const detour = path.join(agentsDir, '..', 'agents', 'helper.md');
      assert.equal(await provider.runItemAction('trash', detour), true);
      assert.deepEqual(trashed, [path.join(agentsDir, 'helper.md')]);
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });

  // The colour moved with the agent's row to Settings (hard rule 1; review of #1266)
  await test('a chosen colour goes with the agent\'s row to Settings; a guessed one or none sends no colour', () => {
    const rows = reachSettings(workspace, { ritemarkTools: [], revealLabel: 'x' }).eachAiOwn;
    const colorOf = (file: string) => rows.find((row) => row.filePath === file)?.color;
    assert.equal(colorOf(outliner), 'yellow');
    assert.equal(colorOf(path.join(agentsDir, 'quoted-red.md')), 'red');
    for (const slug of ['draft-reviewer', 'helper', 'old-indigo', 'magenta']) {
      assert.ok(rows.some((row) => row.filePath === path.join(agentsDir, `${slug}.md`)), `${slug} has a row`);
      assert.equal(colorOf(path.join(agentsDir, `${slug}.md`)), undefined, slug);
    }
  });

  await test('a colour changed in the agent\'s file reaches its Settings row on the next read', () => {
    const original = fs.readFileSync(outliner, 'utf8');
    const colorOf = () => reachSettings(workspace, { ritemarkTools: [], revealLabel: 'x' }).eachAiOwn.find((row) => row.filePath === outliner)?.color;
    try {
      fs.writeFileSync(outliner, original.replace('color: yellow', 'color: cyan'), 'utf8');
      assert.equal(colorOf(), 'cyan');
      fs.writeFileSync(outliner, original.replace('color: yellow\n', ''), 'utf8');
      assert.equal(colorOf(), undefined);
    } finally {
      fs.writeFileSync(outliner, original, 'utf8');
    }
  });

  await test('Duplicate refuses an agent file that is a link, and copies a plain one (review of #1266)', async () => {
    const { provider } = openPlace();
    const secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-secret-'));
    const secret = path.join(secretDir, 'id_rsa');
    fs.writeFileSync(secret, '---\nname: linked\ndescription: not an agent\n---\nSECRET\n', 'utf8');
    const link = path.join(agentsDir, 'linked.md');
    fs.symlinkSync(secret, link);
    try {
      // The link is a listed row, so the refusal is Duplicate's own, not the path guard's
      assert.ok(reachSettings(workspace, { ritemarkTools: [], revealLabel: 'x' }).eachAiOwn.some((row) => row.filePath === link), 'the link is a row');
      await provider.runItemAction('duplicate', link);
      assert.ok(!fs.existsSync(path.join(agentsDir, 'linked-copy.md')), 'the link target was not copied into the project');
      assert.ok(await provider.runItemAction('duplicate', path.join(agentsDir, 'helper.md')));
      assert.ok(fs.existsSync(path.join(agentsDir, 'helper-copy.md')), 'a plain agent is duplicated');
    } finally {
      fs.rmSync(link, { force: true });
      fs.rmSync(path.join(agentsDir, 'helper-copy.md'), { force: true });
      fs.rmSync(secretDir, { recursive: true, force: true });
    }
  });

  await test('Duplicate and New never write through a dangling link planted at the new name (review of #1267)', async () => {
    const { provider } = openPlace();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-outside-'));
    const target = path.join(outsideDir, 'bin-x');
    const plantedCopy = path.join(agentsDir, 'helper-copy.md');
    const plantedNew = path.join(agentsDir, 'planted.md');
    fs.symlinkSync(target, plantedCopy);
    fs.symlinkSync(path.join(outsideDir, 'bin-y'), plantedNew);
    const made: string[] = [];
    try {
      assert.ok(await provider.runItemAction('duplicate', path.join(agentsDir, 'helper.md')));
      assert.ok(!fs.existsSync(target), 'nothing written through the planted -copy link');
      made.push(path.join(agentsDir, 'helper-copy-2.md'));
      assert.ok(fs.existsSync(made[0]), 'the copy took the next free name');
      await (provider as unknown as { _createHelper(payload: { type: string; scope: string; name: string }): Promise<void> })._createHelper({ type: 'agent', scope: 'project', name: 'Planted' });
      assert.ok(!fs.existsSync(path.join(outsideDir, 'bin-y')), 'nothing written through the planted link');
      made.push(path.join(agentsDir, 'planted-2.md'));
      assert.ok(fs.existsSync(made[1]), 'the new agent took the next free name');
    } finally {
      for (const file of [plantedCopy, plantedNew, ...made]) fs.rmSync(file, { force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  await test('an agent or command made in the Toolbox opens its Settings row; a skill does not (Sprint 186 PR 6)', async () => {
    const { provider } = openPlace();
    const create = (type: string, name: string) => (provider as unknown as { _createHelper(payload: { type: string; scope: string; name: string }): Promise<void> })._createHelper({ type, scope: 'project', name });
    const reveals = () => executed.filter((call) => call[0] === 'ritemark.settings.revealEachAiOwnRow').map((call) => call[1]);
    const made = [path.join(agentsDir, 'scout.md'), path.join(workspace, '.claude', 'commands', 'ship.md'), path.join(workspace, '.claude', 'skills', 'tidy')];
    executed.length = 0;
    try {
      await create('agent', 'Scout');
      await create('command', 'Ship');
      await create('skill', 'Tidy');
      assert.deepEqual(reveals(), [made[0], made[1]]);
    } finally {
      for (const file of made) fs.rmSync(file, { recursive: true, force: true });
    }
  });

  await test('the Agents place says where the agents went, as a link to Settings', () => {
    const { view, lastItems } = openPlace();
    const page = runPage(view.webview.html);
    page.send(lastItems());
    // One line; only "Settings" is the link, and it opens AI accounts (the Experience lead)
    assert.match(page.content(), /Agents are now in <button[^>]*data-open-ai-settings[^>]*>Settings<\/button>/);
  });

  await test('each colour class draws its theme colour, and the plain icon stays muted', () => {
    const { view } = openPlace();
    const html = view.webview.html;
    assert.match(html, /\.row-icon \{[^}]*color: var\(--r-ink-muted\);/);
    for (const name of AGENT_COLORS) {
      assert.ok(
        html.includes(`.item .row-icon.agent-color-${name} { color: var(--vscode-ritemark-agentColor\\.${name}); }`),
        `no rule for ${name}`,
      );
    }
  });

  await test('Reveal\'s words follow the system', () => {
    assert.equal(revealInOsLabel('darwin'), 'Reveal in Finder');
    assert.equal(revealInOsLabel('win32'), 'Reveal in File Explorer');
    assert.equal(revealInOsLabel('linux'), 'Open Containing Folder');
  });

  // Sprint 194 R9: the steps roles booked are Scheduled rows above the run history, with Open card, Run now and Drop
  await test('a booked step is a Scheduled row with its role, sentence and time, and its menu', () => {
    const { view, lastItems } = openPlace();
    const page = runPage(view.webview.html);
    const steps = [
      { key: 'writer/2026-12-19-send', roleId: 'writer', stepId: '2026-12-19-send', roleName: 'Writer', card: 'abc123', what: 'Send the <Northwind> draft.v2', line: 'Tomorrow at 9:00', tip: 'Writer: Send the <Northwind> draft.v2\nTomorrow at 9:00', due: false, file: '/w/s.md' },
      { key: 'checker/2026-12-18-read', roleId: 'checker', stepId: '2026-12-18-read', roleName: 'Checker', what: 'Read it', line: 'Due · waits for you', tip: 'Checker: Read it\nDue · waits for you to open Checker', due: true, file: '/w/t.md' },
    ];
    page.send({ ...lastItems(), scheduledSteps: steps, scheduledRuns: [] });
    const content = page.content();
    assert.match(content, /data-group="Scheduled"[^>]*>Scheduled<span class="count">2<\/span>/);
    assert.match(content, /data-step="writer\/2026-12-19-send"/);
    assert.match(content, /<span class="step-face" title="Writer" aria-label="Writer">W<\/span>/);
    assert.ok(content.includes('title="Checker: Read it\nDue · waits for you to open Checker"'), 'the tooltip keeps the full reason');
    // the sentence is plain text: escaped, and no part of it styled as a file extension
    assert.ok(content.includes('<span class="step-what">Send the &lt;Northwind&gt; draft.v2</span>'), content);
    assert.match(content, /<span class="step-when">Tomorrow at 9:00</);
    assert.match(content, /<span class="step-when step-due">Due · waits for you</);
    assert.ok(content.indexOf('Send the') < content.indexOf('Read it'));
    assert.deepEqual(page.stepMenuLabels(steps[0]), ['Open card', 'Run now', 'Drop']);
    assert.deepEqual(page.stepMenuLabels(steps[1]), ['Open', 'Run now', 'Drop']);
  });

  // Sprint 194 PR 4b: a role's step run reads "<Role>: <what>" and has no "Approval needed"; a cron run's stays
  await test('a step run in the history is named and offers nothing to approve', () => {
    const { view, lastItems } = openPlace();
    const page = runPage(view.webview.html);
    const runs = [
      { taskId: 'step:writer/2026-12-19-check', runId: 'r1', outcome: 'blocked', startedAt: new Date().toISOString(), label: 'Writer: Check whether Northwind replied', stepRun: true, blockedAction: { kind: 'file-write', target: 'notes.md' } },
      { taskId: 'digest', runId: 'r2', outcome: 'blocked', startedAt: new Date().toISOString(), blockedAction: { kind: 'file-write', target: 'x.md' } },
    ];
    page.send({ ...lastItems(), scheduledRuns: runs, scheduledSteps: [] });
    const content = page.content();
    assert.ok(content.includes('Writer: Check whether Northwind replied'), content);
    assert.ok(content.includes('data-task="step:writer/2026-12-19-check"'), 'the row keeps the task id for actions');
    assert.equal((content.match(/sched-approve/g) || []).length, 1, 'only the cron run offers Approval needed');
    assert.match(content, /data-task="digest"[^>]*>[\s\S]*?Approval needed/);
  });

  await test('the row menu says Reveal in File Explorer on Windows and Reveal in Finder on the Mac', () => {
    for (const [platform, words, not] of [['win32', 'Reveal in File Explorer', 'Reveal in Finder'], ['darwin', 'Reveal in Finder', 'Reveal in File Explorer']] as const) {
      const { view, lastItems } = withPlatform(platform, () => openPlace());
      const page = runPage(view.webview.html);
      page.send(lastItems());
      const agent = lastItems().agents.find(row => row.id === 'outliner')!;
      const labels = page.menuLabels(agent);
      assert.ok(labels.includes(words), `${platform}: ${labels.join(', ')}`);
      assert.ok(!labels.includes(not), `${platform}: ${labels.join(', ')}`);
    }
  });
}

main()
  .catch(error => {
    failures++;
    console.error(error);
  })
  .finally(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    if (failures) {
      console.error(`\n${failures} failing`);
      process.exit(1);
    }
    console.log('\nAll Agents place row tests passed');
  });
