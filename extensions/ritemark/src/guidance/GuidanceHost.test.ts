/**
 * Sprint 156 (#694, the review's findings 1, 2, 4–7 and 11): Home's sign-in from the card, end to end on the host,
 * with the AIs, ChatGPT's login poll and Claude's login faked and VS Code stubbed.
 *
 * - The card with no AI ready leads with ChatGPT, and Ask with is the host's every AI, in order, the lead included.
 * - A press signs in; the card waits; a sign-in that finishes settles the card into the ready request, makes that AI
 *   the AI for new chats and the last one ready, and sends nothing. It settles even when the AI's sheet restarted the
 *   login's poll (the real `CodexRuntime` poller) and when a finished login stopped the poll (status events only).
 * - Home's own give-up after 2 minutes shows the welcome's timeout line; the next press takes it away; Cancel puts the
 *   card back with no line; a ChatGPT already signed in is never asked to sign in again.
 * - Claude: a login that fails says "didn't finish", one that can't start says "couldn't start"; "Open the page
 *   again" with no page says so.
 * - With an AI ready, Ask with's sign-in leaves the ready request as it is; a failure line shows only on the card that
 *   names that AI.
 * - Round 2: a login Codex reports as failed says "didn't finish" at once, and a stopped poll puts the card back; a
 *   card naming a ready AI drops an old failure line for good; the sample's line shows only on the ready request;
 *   Cancel acts on the AI the card names; Home asks a running Claude login for the page it missed.
 * - PR B, the counts: `ai_signin_started` when Claude's login starts, ChatGPT's page opens or OpenCode's keys are saved,
 *   `from: 'home_card'` for the card's press and `'home_menu'` for Ask with; `ai_signin_finished` once, when that
 *   sign-in settles ready (OpenCode: when it reads ready after the save), whatever a later read says. A failure, a
 *   timeout and a Cancel send no finished; a declined "open the website?" and a login that can't start aren't starts;
 *   an AI already ready sends neither, and a sign-in made elsewhere isn't Home's. Only provider and from.
 * - #926: `ready_card_shown` once per project, the first time the card shows and the gate sends it; a show the gate
 *   refuses isn't remembered; a later show, a new host (a reload or relaunch) or two quick redraws send no second one;
 *   another project counts on its own; no card, no count; while an AI's check runs it waits for the answer, and
 *   the wait end counts a card seen and left; its own key survives a rewrite of the guidance record. Only kind, ai_ready and provider.
 *
 * Run: npx tsx src/guidance/GuidanceHost.test.ts
 */

import assert from 'node:assert/strict';
import * as fs from 'fs';
import Module from 'node:module';
import { mock, test, type TestContext } from 'node:test';
import { mockCloudFiles } from '../testing/cloudFile';
import * as path from 'path';
import { makeTempDir } from '../testing/tempDir';
import type { AcceptedTurn, ChatOrigin, ChatStartRequest } from '../views/UnifiedViewProvider';

// ── VS Code, stubbed: what the host calls is recorded ──

class EventEmitter<T> {
  private listeners: Array<(value: T) => void> = [];
  event = (listener: (value: T) => void) => {
    this.listeners.push(listener);
    return { dispose: () => { this.listeners = this.listeners.filter((l) => l !== listener); } };
  };
  fire(value: T): void { for (const l of [...this.listeners]) l(value); }
  dispose(): void { this.listeners = []; }
}
const none = () => ({ dispose() {} });
const configListeners: Array<(event: { affectsConfiguration(section: string): boolean }) => void> = [];
const opened: string[] = [];
const commands: string[] = [];
const handlers = new Map<string, () => unknown>();
const settings = new Map<string, unknown>();
let openWorks = true;
const vscodeStub = {
  EventEmitter,
  Uri: { parse: (value: string) => ({ toString: () => value }), file: (fsPath: string) => ({ fsPath, toString: () => `file://${fsPath}` }) },
  RelativePattern: class { constructor(public base: unknown, public pattern: string) {} },
  TabInputText: class {}, TabInputCustom: class {}, TabInputWebview: class {},
  ConfigurationTarget: { Global: 1 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  workspace: {
    getConfiguration: (section: string) => ({
      get: (key: string, fallback?: unknown) => settings.get(`${section}.${key}`) ?? fallback,
      update: async (key: string, value: unknown) => { settings.set(`${section}.${key}`, value); },
    }),
    onDidSaveTextDocument: none,
    onDidChangeTextDocument: none,
    onDidChangeConfiguration: (listener: (event: { affectsConfiguration(section: string): boolean }) => void) => { configListeners.push(listener); return none(); },
    createFileSystemWatcher: () => ({ dispose() {}, onDidCreate: none, onDidDelete: none, onDidChange: none }),
    textDocuments: [],
  },
  window: {
    tabGroups: { onDidChangeTabs: none, onDidChangeTabGroups: none, activeTabGroup: { activeTab: undefined } },
    createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }),
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => undefined,
  },
  commands: { executeCommand: async (id: string) => { commands.push(id); return handlers.get(id)?.(); }, registerCommand: (id: string, run: () => unknown) => { handlers.set(id, run); return none(); } },
  env: { openExternal: async (uri: { toString(): string }) => { opened.push(uri.toString()); return openWorks; } },
  extensions: { getExtension: () => undefined },
};
// The usage counts the host hands to the consent gate, recorded (the gate's yes, no and holding: consent.test.ts)
let feedbackSends = 0;
const counts: Array<{ event: string; held: boolean } & Record<string, unknown>> = [];
/** What the gate answers a count: false while nothing may be sent (no yes, usage data off, the kill switch). */
let gateSends = false;
const load = (Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown })._load;
(Module as unknown as { _load: unknown })._load = (request: string, ...rest: unknown[]) => {
  if (request === 'vscode') return vscodeStub;
  const loaded = load(request, ...rest);
  if (!/[\\/]analytics[\\/]posthog$/.test(request)) return loaded;
  return {
    ...(loaded as object),
    __esModule: true,
    trackEvent: async (event: string, properties: Record<string, unknown>) => { counts.push({ ...properties, event, held: false }); return gateSends; },
    sendFeedback: async () => { feedbackSends++; return true; },
    trackWelcomeEvent: async (event: string, properties: Record<string, unknown>) => { counts.push({ ...properties, event, held: true }); },
  };
};
/** The sign-in counts sent since the last look. */
const signInCounts = () => counts.splice(0).filter((count) => count.event.startsWith('ai_signin_'));
const started = (provider: string, from: string) => ({ event: 'ai_signin_started', provider, from, held: false });
const finished = (provider: string, from: string) => ({ event: 'ai_signin_finished', provider, from, held: false });

type Ai = 'claude-code' | 'codex' | 'opencode' | 'gemini';
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

async function main(t: TestContext): Promise<void> {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const { GuidanceHost } = await import('./GuidanceHost');
  const { GuidanceStore } = await import('./guidanceStore');
  const { localDay } = await import('./guidanceState');
  const { RuntimeSignIn } = await import('../runtime/RuntimeSignIn');
  const { startComposerSignIn } = await import('../views/composerSignInSession');
  const { CodexRuntime } = await import('../codex/CodexRuntime');
  const { emitCodexStatusInvalidated } = await import('../codex/codexStatusEvents');
  const { emitClaudeStatusInvalidated, onClaudeStatusInvalidated } = await import('../agent/claudeStatusEvents');
  const { onCodexStatusInvalidated } = await import('../codex/codexStatusEvents');
  const { readLastReadyAi, noteLastReadyAi } = await import('./guidanceStore');

  // The AIs: ready or not; OpenCode with no key
  const usable: Record<Ai, boolean> = { 'claude-code': false, codex: false, opencode: false, gemini: false };
  const availability = async (id: Ai) => ({
    state: usable[id] ? 'ready' as const : id === 'opencode' ? 'needs-configuration' as const : 'needs-auth' as const,
    usable: usable[id],
    detail: null,
  });

  // Sprint 181: the hub's one event, as the runtimes give it. Each AI reads again after its own status signal (a
  // sign-in's start changes nothing yet) and announces its answer; Home hears only that.
  const onDidChangeReadiness = (listener: (change: { ai: Ai; readiness: unknown }) => void) => {
    const announce = (ai: Ai) => (event: { reason: string }) => {
      if (event.reason === 'login-started') return;
      void availability(ai).then((answer) => listener({ ai, readiness: { ...answer, how: null } }));
    };
    const offClaude = onClaudeStatusInvalidated(announce('claude-code'));
    const offCodex = onCodexStatusInvalidated(announce('codex'));
    return { dispose: () => { offClaude(); offCodex(); } };
  };

  // ChatGPT's login, the way the AI's sheet runs it (`UnifiedViewProvider.startCodexSignIn`), on the real poller
  const codex = new CodexRuntime();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (codex as any).getCodexSidebarStatus = async () => ({ state: usable.codex ? 'ready' : codex.isLoginInProgress() ? 'auth-in-progress' : 'needs-auth' });
  let codexStarts = 0;
  let codexStops = 0;
  const startCodexSignIn = async (onStatus: (state: string) => void, onEnd?: (end: 'ready' | 'failed' | 'gave-up' | 'stopped') => void) => {
    codexStarts += 1;
    codex.setLoginInProgress(true);
    codex.startLoginPolling(() => {});
    codex.listenToLoginPoll((next) => onStatus(next.state), onEnd);
    return 'https://auth.openai.com/sign-in';
  };
  // A poll that went quiet: no tick, no end, nobody told (what the AI sheet's restart used to leave behind)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const quietPoll = () => { (codex as any)._clearLoginPoll(); (codex as any)._loginPollListeners.clear(); };
  const stopCodexSignIn = async () => {
    codexStops += 1;
    codex.stopLoginPolling();
    codex.setLoginInProgress(false);
  };

  // Claude's login, faked: each begin is recorded with its callbacks
  type ClaudeCalls = { onUrl?(url: string): void; onComplete?(): void; onError?(error: string): void; onTimeout?(): void; onCancel?(): void; replayUrl?: boolean };
  let claudeLogin: ClaudeCalls | null = null;
  let claudeBegin: (options: ClaudeCalls) => 'started' | 'already-running' | 'failed-to-start' = (options) => { claudeLogin = options; return 'started'; };
  const claudeSignIn = {
    setupStatus: async () => ({ runnable: true, authCheckPath: '/bin/claude', authenticated: usable['claude-code'] }),
    begin: ((_path: string, options: ClaudeCalls) => claudeBegin(options)) as never,
    cancel: () => { const login = claudeLogin; claudeLogin = null; login?.onCancel?.(); return Boolean(login); },
  };

  const signIn = new RuntimeSignIn({
    onDidChangeReadiness: onDidChangeReadiness as never,
    claudeSetup: claudeSignIn.setupStatus,
    beginClaude: claudeSignIn.begin,
    cancelClaude: claudeSignIn.cancel,
    startCodex: startCodexSignIn,
    stopCodex: stopCodexSignIn,
    readCodex: async () => usable.codex,
    openPage: async (page) => vscodeStub.env.openExternal(page),
    openSettings: async () => {},
  });

  const state = new Map<string, unknown>();
  const secrets = new Map<string, string>();
  const globalState = { get: <T>(key: string) => state.get(key) as T | undefined, update: async (key: string, value: unknown) => { state.set(key, value); } };
  const chats: unknown[] = [];
  const folder = makeTempDir('rm-guidance-host-');
  fs.writeFileSync(path.join(folder, 'Brief.docx'), 'x');
  const store = new GuidanceStore(globalState, '2.2.0', '2.2.0', folder);
  const deps: ConstructorParameters<typeof GuidanceHost>[0] = {
    store,
    appRun: 'second',
    context: {
      extension: { packageJSON: { version: '2.2.0' } },
      globalState,
      secrets: { onDidChange: none, get: async (key: string) => secrets.get(key), store: async (key: string, value: string) => { secrets.set(key, value); } },
      globalStorageUri: { fsPath: folder },
    } as never,
    folder: undefined,
    runtimeAvailability: availability as never,
    onDidChangeReadiness: onDidChangeReadiness as never,
    startChat: async (request) => { chats.push(request); },
    signIn,
    give: async () => null,
    hasWorkingTurn: () => false,
    setStartingPlace: () => {},
    onTurnAccepted: none,
    onChatOrigin: none,
  };
  const host = new GuidanceHost(deps);
  const input = {
    folderUri: `file://${folder}`, folderPath: folder, projectName: 'Training work', empty: false, whatMoved: false,
    foundBy: 'opened' as const, chatIndex: [], handoffs: [], skipAtRoot: new Set<string>(),
  };
  const card = async () => {
    const guidance = await host.homeGuidance(input);
    assert.ok(guidance && guidance.card === 'ready-request');
    return guidance;
  };
  const press = async () => { await host.pressReadyRequest(input); await flush(); };
  const TIMED_OUT = 'The sign-in page wasn’t finished in time. Sign in again when you’re ready.';

  // ── No AI ready: ChatGPT leads, and Ask with is the host's every AI in today's order, the lead included ──
  let shown = await card();
  assert.equal((await host.homeGuidance({ ...input, whatMoved: true }, { quickLook: true }))?.card, 'what-moved');
  assert.equal((await host.homeGuidance({ ...input, foundBy: null }, { quickLook: true }))?.card, 'quick-look');
  assert.equal(store.read().readyShownOn, undefined, 'computing a card does not record an impression');
  assert.equal(shown.ai, 'codex');
  assert.equal(shown.aiName, 'ChatGPT');
  assert.equal(shown.aiReady, false);
  assert.equal(shown.button, 'Sign in with ChatGPT');
  assert.equal(shown.note, 'Any plan works, free included.');
  assert.equal(shown.signingIn, null);
  assert.deepEqual(shown.ais, [
    { id: 'claude-code', name: 'Claude', state: 'sign-in' },
    { id: 'codex', name: 'ChatGPT', state: 'sign-in' },
    { id: 'opencode', name: 'OpenCode', state: 'set-up' },
    // Sprint 180 PR 6: Gemini, placed, is on Home too
    { id: 'gemini', name: 'Gemini', state: 'sign-in' },
  ], 'Ask with is unchanged: every AI, the leading one too, each with its state (answer 5)');

  // ── Press → sign-in; the AI's sheet restarts the poll; the sign-in finishes; Home settles (finding 1) ──
  await press();
  assert.equal(codexStarts, 1, 'the press starts ChatGPT\'s sign-in');
  assert.deepEqual(opened, ['https://auth.openai.com/sign-in'], 'and opens its page');
  assert.deepEqual(signInCounts(), [started('chatgpt', 'home_card')], 'PR B: started once, from the card, with only provider and from');
  shown = await card();
  assert.equal(shown.signingIn, 'waiting', 'the card waits');
  assert.equal(shown.ais.find((ai) => ai.id === 'codex')?.state, 'signing-in');
  const request = { type: 'composer:sign-in', requestId: 'press', conversationId: 'chat', runtimeId: 'codex' } as const;
  const joined = startComposerSignIn(signIn, request, undefined);
  assert.ok(joined);
  assert.equal(codexStarts, 1, 'Sign in and send joins the running Home attempt');
  assert.equal(opened.length, 1, 'joining does not reopen the browser');
  assert.equal(await joined.attempt.reopenPage(), true);
  assert.deepEqual(opened.slice(1), opened.slice(0, 1), 'the column opens the same page Home did');
  await joined.dispose();
  assert.equal(signIn.getAttempt('codex'), joined.attempt, 'disposing the AI column leaves Home’s attempt running');
  assert.equal((await card()).signingIn, 'waiting');
  codex.startLoginPolling(() => {}); // the sheet's `login-started` listener restarts the poll with its own callback
  usable.codex = true;
  mock.timers.tick(2000);
  await flush();
  assert.equal(await joined.attempt.outcome, 'ready', 'Home’s attempt still finishes after the column goes away');
  assert.equal(await joined.attempt.reopenPage(), false, 'a completed attempt cannot reopen its page');
  shown = await card();
  assert.equal(shown.aiReady, true, 'the poll\'s ready reaches Home through the sheet\'s restart');
  assert.equal(shown.ai, 'codex');
  assert.equal(shown.button, 'Ask ChatGPT to sum up this folder', 'the same card is the ready request');
  assert.equal(shown.signingIn, null);
  assert.equal(settings.get('ritemark.ai.selectedAgent'), 'codex', 'answer 8: the AI for new chats');
  assert.equal(readLastReadyAi(globalState), 'codex', 'and the AI last seen ready');
  assert.deepEqual(chats, [], 'nothing is sent until the person presses the request');
  assert.deepEqual(signInCounts(), [finished('chatgpt', 'home_card')], 'PR B: finished once, when ChatGPT reads ready');

  // ── A login that finished stops the poll: Home settles from the status event alone ──
  usable.codex = false;
  settings.delete('ritemark.ai.selectedAgent');
  emitCodexStatusInvalidated('logout');
  await flush();
  await press();
  assert.equal(codexStarts, 2);
  quietPoll();
  usable.codex = true;
  emitCodexStatusInvalidated('login-finished');
  await flush();
  shown = await card();
  assert.equal(shown.aiReady, true, 'the status event settles Home\'s sign-in, as the welcome\'s recheck does');
  assert.equal(settings.get('ritemark.ai.selectedAgent'), 'codex');
  assert.deepEqual(chats, []);
  assert.deepEqual(signInCounts(), [started('chatgpt', 'home_card'), finished('chatgpt', 'home_card')], 'PR B: a status event\'s ready finishes it too');
  emitCodexStatusInvalidated('login-finished');
  await flush();
  assert.deepEqual(signInCounts(), [], 'PR B: exactly once: a later status event finishes nothing');

  // ── Home's own give-up: the welcome's 2 minutes and its timeout line; the next press takes it away ──
  usable.codex = false;
  emitCodexStatusInvalidated('logout');
  await flush();
  let signInRedraws = 0;
  const redraw = host.onDidChange(() => { signInRedraws += 1; });
  const startsBeforeColumn = codexStarts;
  const column = startComposerSignIn(signIn, request, undefined);
  assert.ok(column);
  assert.equal(signInRedraws, 1, 'Home redraws as soon as the AI column starts signing in');
  await column.attempt.launched;
  assert.equal(signInRedraws, 2, 'Home redraws when the browser opens');
  shown = await card();
  assert.equal(shown.signingIn, 'waiting', 'Home supplies the disabled Signing in… card while the column waits');
  assert.equal(shown.ais.find((ai) => ai.id === 'codex')?.state, 'signing-in');
  await press();
  assert.equal(codexStarts, startsBeforeColumn + 1, 'a Home press delivered while the column waits shares its attempt');
  usable.codex = true;
  assert.equal((await card()).signingIn, 'waiting', 'Home waits for the attempt to settle after a readiness read');
  usable.codex = false;
  await column.dispose();
  assert.equal(await column.attempt.outcome, 'stopped', 'the AI column stops its own attempt on disposal');
  assert.ok(signInRedraws > 2, 'Home redraws when the column stops');
  redraw.dispose();
  shown = await card();
  assert.equal(shown.signingIn, null);
  assert.equal(shown.button, 'Sign in with ChatGPT');
  assert.deepEqual(signInCounts(), [], 'the shared attempt still belongs to the column');

  await press();
  quietPoll(); // a poll that will never say so
  mock.timers.tick(120_000);
  await flush();
  shown = await card();
  assert.equal(shown.signingIn, null, 'given up after 2 minutes');
  assert.equal(shown.button, 'Sign in with ChatGPT', 'back as it was');
  assert.equal(shown.problem, TIMED_OUT, 'with the welcome\'s reason on the problem line');
  assert.deepEqual(signInCounts(), [started('chatgpt', 'home_card')], 'PR B: a timeout sends no finished');
  await press();
  shown = await card();
  assert.equal(shown.signingIn, 'waiting', 'pressing again is the retry');
  assert.equal(shown.problem, null, 'the press takes the line away (the Experience lead, f85e188)');
  assert.deepEqual(signInCounts(), [started('chatgpt', 'home_card')], 'PR B: the retry is a sign-in of its own');

  // ── Round 2, N6: a login Codex reports as failed (`loginComplete` false) says "didn't finish" at once ──
  await host.cancelSignIn();
  await flush();
  await press();
  assert.equal((await card()).signingIn, 'waiting');
  codex.stopLoginPolling('failed'); // what `loginComplete` with success false does
  await flush();
  shown = await card();
  assert.equal(shown.signingIn, null, 'no 2-minute wait');
  assert.equal(shown.problem, 'The sign-in to ChatGPT didn’t finish. Sign in again when you’re ready.');
  assert.deepEqual(signInCounts(), [started('chatgpt', 'home_card')], 'PR B: Cancel, then a failed login: no finished for either');
  // A poll stopped elsewhere (a sign-out on the AI's sheet): back as it was, with no line
  await press();
  codex.stopLoginPolling();
  await flush();
  shown = await card();
  assert.equal(shown.signingIn, null, 'a stopped poll never leaves the card on "Signing in…"');
  assert.equal(shown.problem, null);
  await press();
  assert.equal((await card()).signingIn, 'waiting', 'the card shows the sign-in its Cancel stops');

  // ── Cancel: back as it was, with no line ──
  const stopsBefore = codexStops;
  await host.cancelSignIn();
  await flush();
  shown = await card();
  assert.equal(codexStops, stopsBefore + 1, 'Cancel stops ChatGPT\'s login');
  assert.equal(shown.signingIn, null);
  assert.equal(shown.problem, null);
  assert.deepEqual(signInCounts(), [started('chatgpt', 'home_card'), started('chatgpt', 'home_card')], 'PR B: a poll stopped elsewhere and a Cancel: no finished');

  // ── "Open the website?" declined: back as it was, with no line ──
  openWorks = false;
  await press();
  openWorks = true;
  shown = await card();
  assert.equal(shown.signingIn, null);
  assert.equal(shown.problem, null);
  assert.deepEqual(signInCounts(), [], 'PR B: a declined "open the website?" isn\'t a start, so it sends neither (#690)');

  // ── ChatGPT signed in elsewhere, with the card's AIs not read again yet: the press doesn't start a second sign-in ──
  await card(); // reads the AIs: ChatGPT signs in
  usable.codex = true; // signed in on the AI's sheet, no event yet
  const startsBefore = codexStarts;
  await press();
  assert.equal(codexStarts, startsBefore, 'the readiness check before ChatGPT\'s login');
  shown = await card();
  assert.equal(shown.aiReady, true);
  assert.deepEqual(chats, []);
  assert.deepEqual(signInCounts(), [], 'PR B: an AI found ready before anything started sends neither count');

  // ── Claude, lapsed, leads; a failed login and one that can't start ──
  usable.codex = false;
  await noteLastReadyAi(globalState, 'claude-code');
  emitCodexStatusInvalidated('logout');
  await flush();
  shown = await card();
  assert.equal(shown.ai, 'claude-code', 'the last ready AI, lapsed, leads');
  assert.equal(shown.button, 'Sign in with Claude');
  await press();
  shown = await card();
  assert.equal(shown.signingIn, 'waiting');
  assert.equal((claudeLogin as ClaudeCalls | null)?.replayUrl, true, 'Home asks a running login for the page it missed (round 2, N4)');
  assert.deepEqual(signInCounts(), [started('claude', 'home_card')], 'PR B: Claude\'s login started');
  // "Open the page again" before Claude's CLI printed its page: never silent (finding 6)
  await host.reopenSignIn();
  shown = await card();
  assert.equal(shown.problem, 'Claude’s sign-in page didn’t open. Cancel, then sign in again.');
  (claudeLogin as ClaudeCalls | null)?.onUrl?.('https://claude.com/cai/oauth/authorize?x=1');
  await host.reopenSignIn();
  assert.equal(opened[opened.length - 1], 'https://claude.com/cai/oauth/authorize?x=1', 'with its page, it opens it again');
  shown = await card();
  assert.equal(shown.problem, null);
  (claudeLogin as ClaudeCalls | null)?.onError?.('exit 1');
  await flush();
  shown = await card();
  assert.equal(shown.problem, 'The sign-in to Claude didn’t finish. Sign in again when you’re ready.');
  claudeBegin = (options) => { options.onError?.('spawn failed'); return 'failed-to-start'; };
  await press();
  shown = await card();
  assert.equal(shown.problem, 'Claude’s sign-in couldn’t start. Try again in a moment.', 'the specific reason wins (finding 5)');
  assert.deepEqual(signInCounts(), [], 'PR B: a failed login sends no finished, and a login that can\'t start no started');
  claudeBegin = (options) => { claudeLogin = options; return 'started'; };

  // ── A failure line belongs to the card that names that AI (finding 2) ──
  usable['claude-code'] = true; // Claude signed in elsewhere
  emitClaudeStatusInvalidated('login-finished');
  await flush();
  shown = await card();
  assert.equal(shown.aiReady, true);
  assert.equal(shown.ai, 'claude-code');
  assert.equal(shown.problem, null, 'no old failure under the ready request');
  assert.deepEqual(signInCounts(), [], 'PR B: a sign-in made elsewhere isn\'t Home\'s to count');

  // ── With an AI ready, Ask with's sign-in leaves the ready request as it is (finding 4) ──
  await host.signIn(input.folderUri, 'codex', 'home_menu');
  await flush();
  assert.deepEqual(signInCounts(), [started('chatgpt', 'home_menu')], 'PR B: Ask with\'s sign-in is from the menu');
  shown = await card();
  assert.equal(shown.aiReady, true, 'the ready request stays usable');
  assert.equal(shown.ai, 'claude-code');
  assert.equal(shown.signingIn, null);
  assert.equal(shown.ais.find((ai) => ai.id === 'codex')?.state, 'signing-in', 'Ask with shows it signing in, as before');
  codex.stopLoginPolling();
  await flush();

  // ── Round 2, N1: a card naming a ready AI drops an old failure line; it doesn't come back with no new try ──
  usable['claude-code'] = false;
  await noteLastReadyAi(globalState, 'codex');
  emitClaudeStatusInvalidated('logout');
  await flush();
  await press(); // ChatGPT leads
  codex.stopLoginPolling('failed');
  await flush();
  assert.equal((await card()).problem, 'The sign-in to ChatGPT didn’t finish. Sign in again when you’re ready.');
  usable.opencode = true; // another AI becomes ready
  emitCodexStatusInvalidated('status-refresh');
  await flush();
  shown = await card();
  assert.equal(shown.aiReady, true);
  assert.equal(shown.problem, null);
  usable.opencode = false; // and not ready again
  emitCodexStatusInvalidated('status-refresh');
  await flush();
  shown = await card();
  assert.equal(shown.ai, 'codex');
  assert.equal(shown.problem, null, 'the old line doesn\'t return without a new try');

  // ── Round 2, N2: the sample's line belongs to the ready request; a sign-in start clears it ──
  const sample = makeTempDir('rm-guidance-sample-');
  fs.mkdirSync(path.join(sample, '.ritemark', 'tasks'), { recursive: true });
  fs.writeFileSync(path.join(sample, '.ritemark', 'tasks', 'm4d7r2.md'), '---\nstage: todo\n---\nDraft Module 4\n');
  fs.writeFileSync(path.join(sample, 'Brief.md'), 'x');
  const sampleInput = { ...input, folderUri: `file://${sample}`, folderPath: sample, projectName: 'Leadership programme' };
  const sampleCard = async () => {
    const guidance = await host.homeGuidance(sampleInput);
    assert.ok(guidance && guidance.card === 'ready-request');
    return guidance;
  };
  usable['claude-code'] = true;
  emitClaudeStatusInvalidated('login-finished');
  await flush();
  await host.pressReadyRequest(sampleInput); // no board in this window: the hand-over can't start
  await flush();
  shown = await sampleCard();
  assert.equal(shown.kind, 'sample');
  assert.match(shown.problem ?? '', /task board is not open/, 'the sample\'s line on its ready request');
  usable['claude-code'] = false;
  emitClaudeStatusInvalidated('logout');
  await flush();
  shown = await sampleCard();
  assert.equal(shown.aiReady, false);
  assert.equal(shown.problem, null, 'not on the card that signs in');
  await host.pressReadyRequest(sampleInput);
  await flush();
  shown = await sampleCard();
  assert.equal(shown.signingIn, 'waiting');
  assert.equal(shown.problem, null, 'and not under "Signing in…"');
  codex.stopLoginPolling();
  await flush();
  usable['claude-code'] = true;
  emitClaudeStatusInvalidated('login-finished');
  await flush();
  assert.equal((await sampleCard()).problem, null, 'the sign-in\'s start cleared it');
  await t.test('the sample keeps its card name when its contents are only online', async cloudTest => {
    const file = path.join(sample, '.ritemark', 'tasks', 'm4d7r2.md');
    mockCloudFiles(cloudTest, 'darwin', [file]);
    assert.equal(await host.homeGuidance(sampleInput), null, 'the online-only card cannot supply its To do stage');
    assert.ok(fs.readdirSync(path.dirname(file)).includes('m4d7r2.md'));
  });
  fs.rmSync(sample, { recursive: true, force: true });

  // ── Round 2, N3: with two sign-ins running, Cancel acts on the AI the card names ──
  usable.opencode = true; // an AI ready: Ask with's sign-ins run beside the ready request
  usable['claude-code'] = false;
  emitClaudeStatusInvalidated('logout');
  await flush();
  claudeLogin = null;
  await host.signIn(input.folderUri, 'claude-code', 'home_menu'); // started first
  await host.signIn(input.folderUri, 'codex', 'home_menu');
  await flush();
  usable.opencode = false; // no AI ready now: the card names ChatGPT, the lead, waiting
  emitCodexStatusInvalidated('status-refresh');
  await flush();
  shown = await card();
  assert.equal(shown.ai, 'codex');
  assert.equal(shown.signingIn, 'waiting');
  const stops = codexStops;
  await host.cancelSignIn();
  await flush();
  assert.equal(codexStops, stops + 1, 'Cancel stopped ChatGPT\'s sign-in, the one the card named');
  assert.ok(claudeLogin, 'and left Claude\'s running');
  shown = await card();
  assert.equal(shown.ai, 'claude-code', 'the card now names the sign-in still running');
  assert.equal(shown.signingIn, 'waiting');
  await host.cancelSignIn();
  await flush();
  assert.equal(claudeLogin, null, 'Cancel on that card stops Claude\'s');
  assert.deepEqual(signInCounts().filter((count) => count.event === 'ai_signin_finished'), [], 'PR B: none of those finished');

  // ── PR B: Ask with's sign-in that finishes: once, from the menu ──
  await host.signIn(input.folderUri, 'claude-code', 'home_menu');
  await flush();
  assert.deepEqual(signInCounts(), [started('claude', 'home_menu')]);
  usable['claude-code'] = true;
  (claudeLogin as ClaudeCalls | null)?.onComplete?.();
  emitClaudeStatusInvalidated('login-finished'); // the login's own status event, right after
  await flush();
  assert.equal((await card()).aiReady, true);
  assert.deepEqual(signInCounts(), [finished('claude', 'home_menu')], 'finished once, though the callback and the status event both said so');

  // ── PR B: finished follows the sign-in's own ready, not a later read of the AI ──
  usable['claude-code'] = false;
  emitClaudeStatusInvalidated('logout');
  await flush();
  signInCounts();
  await host.signIn(input.folderUri, 'claude-code', 'home_card');
  await flush();
  assert.deepEqual(signInCounts(), [started('claude', 'home_card')]);
  (claudeLogin as ClaudeCalls | null)?.onComplete?.(); // the login says it finished; Claude doesn't read usable yet
  await flush();
  assert.deepEqual(signInCounts(), [finished('claude', 'home_card')], 'finished on the login\'s ready settle');
  assert.equal((await card()).aiReady, false, 'though the card waits for Claude to read ready');

  // ── PR B: OpenCode is set up, not signed in: its keys saved from Home are the start ──
  usable['claude-code'] = false;
  emitClaudeStatusInvalidated('logout');
  await flush();
  signInCounts();
  assert.deepEqual(await host.saveKeys(input.folderUri, { 'openai-api-key': '  ' }, 'home_card'), { ok: false, message: 'Add at least one key to use OpenCode.' });
  assert.deepEqual(signInCounts(), [], 'a Save with no key starts nothing');
  await host.saveKeys(input.folderUri, { 'openrouter-api-key': 'test-key-value' }, 'home_menu');
  assert.deepEqual(signInCounts(), [started('opencode', 'home_menu')], 'saved, and OpenCode not ready: started, never finished');
  usable.opencode = true;
  await host.saveKeys(input.folderUri, { 'openrouter-api-key': 'test-key-value' }, 'home_card');
  assert.deepEqual(signInCounts(), [started('opencode', 'home_card'), finished('opencode', 'home_card')], 'saved from the card\'s Set up OpenCode, and ready');
  assert.deepEqual(await host.saveKeys(input.folderUri, {}, 'home_card'), { ok: true, message: null }, 'a Save with the keys already there is taken');
  assert.deepEqual(signInCounts(), [], 'but it stored no key, so it starts nothing and finishes nothing');
  assert.ok(counts.every((count) => !count.held), 'Home\'s counts are never held: they go only after a yes');

  assert.deepEqual(chats, [], 'no sign-in ever sent a message');

  // ── #926: the ready card's count, once per project ──
  const cardCounts = () => counts.splice(0).filter((count) => count.event === 'ready_card_shown');
  counts.splice(0);
  shown = await card();
  gateSends = false; // usage data off, or before the welcome's yes
  await host.readyCardShown(input.folderUri, { card: 'what-moved' });
  assert.equal(store.read().readyShownOn, undefined);
  await host.readyCardShown(input.folderUri, shown);
  assert.equal(store.read().readyShownOn, localDay(new Date()));
  assert.deepEqual(cardCounts(), [{ event: 'ready_card_shown', kind: 'files', ai_ready: shown.aiReady, provider: 'opencode', held: false }], 'handed to the gate, which sends nothing');
  gateSends = true;
  await host.readyCardShown(input.folderUri, shown);
  const sent = cardCounts();
  assert.equal(sent.length, 1, 'a refused show is not remembered: the first show the gate sends is counted');
  assert.deepEqual(Object.keys(sent[0]).filter((key) => key !== 'event' && key !== 'held').sort(), ['ai_ready', 'kind', 'provider'], 'only kind, ai_ready and provider');
  await host.readyCardShown(input.folderUri, shown);
  await host.readyCardShown(`${input.folderUri}/`, shown);
  assert.deepEqual(cardCounts(), [], 'a later show of the same project sends nothing, by any spelling of its folder');
  // A new host on the same global state: what a Reload Window or a relaunch gives
  // Another window's stale rewrite of the guidance record can't undo it (Codex P2): the marker has its own key
  await globalState.update('ritemark.guidance.v1', { v: 1, projects: {} });
  await host.readyCardShown(input.folderUri, shown);
  assert.deepEqual(cardCounts(), [], 'the guidance record rewritten whole: still no second count');
  const reloaded = new GuidanceHost({
    ...deps,
    store: new GuidanceStore(globalState, '2.3.0'),
    context: { extension: { packageJSON: { version: '2.3.0' } }, globalState, secrets: { onDidChange: none, get: async () => undefined } } as never,
    startChat: async () => {},
  });
  await reloaded.readyCardShown(input.folderUri, shown);
  assert.deepEqual(cardCounts(), [], 'nor after a reload or relaunch: it is remembered in global state');
  reloaded.dispose();
  const other = makeTempDir('rm-guidance-other-');
  const otherUri = `file://${other}`;
  await Promise.all([host.readyCardShown(otherUri, { ...shown, kind: 'empty' }), host.readyCardShown(otherUri, { ...shown, kind: 'empty' })]);
  assert.deepEqual(cardCounts().map((count) => count.kind), ['empty'], 'another project counts on its own, once though two redraws came at once');
  // While an AI's check runs, the count waits for the answer; the wait's end counts the latest show, Home seen or not
  const checking = { ...shown, ais: [{ id: 'claude-code' as const, name: 'Claude' as const, state: 'checking' as const }] };
  const third = `${otherUri}-third`;
  let redraws = 0;
  const redrawing = host.onDidChange(() => { redraws++; });
  await host.readyCardShown(third, checking);
  assert.deepEqual(cardCounts(), [], 'an AI still checking: not counted yet');
  mock.timers.tick(4_000);
  assert.equal(redraws, 1, 'Home is asked to read the AIs again');
  await host.readyCardShown(third, { ...checking, ais: [{ id: 'claude-code', name: 'Claude', state: 'ready' }], aiReady: true, ai: 'claude-code' });
  assert.deepEqual(cardCounts().map((count) => [count.ai_ready, count.provider]), [[true, 'claude']], 'counted once the check answered, with its answer');
  mock.timers.tick(1_000);
  await flush();
  assert.deepEqual(cardCounts(), [], 'and the wait end sends no second one');
  const fourth = `${otherUri}-fourth`;
  await host.readyCardShown(fourth, checking);
  await host.readyCardShown(fourth, checking);
  mock.timers.tick(4_000);
  mock.timers.tick(1_000);
  await flush();
  assert.deepEqual(cardCounts().map((count) => count.kind), ['files'], 'a card seen and left while checking is still counted, once, when the wait ends');
  assert.ok(Array.isArray(state.get('ritemark.guidance.readyCardCounted')), 'remembered in its own key, apart from the guidance record');
  redrawing.dispose();
  await host.readyCardShown(input.folderUri, { card: 'what-moved' });
  await host.readyCardShown(input.folderUri, null);
  assert.deepEqual(cardCounts(), [], 'no ready card, no count');
  fs.rmSync(other, { recursive: true, force: true });
  gateSends = false;

  // Sprint 159: the decks flag turning redraws Home's card (its counts line names decks); another setting doesn't
  let cardChanges = 0;
  const watching = host.onDidChange(() => { cardChanges++; });
  for (const listener of configListeners) listener({ affectsConfiguration: (section) => section === 'ritemark.features.decks' });
  for (const listener of configListeners) listener({ affectsConfiguration: (section) => section === 'editor.fontSize' });
  assert.equal(cardChanges, 1, 'only the decks flag redraws the card');
  watching.dispose();

  await store.initializeAppRun('second', true);
  const noReadyRequest = { ...input, foundBy: null } as const;
  for (const day of ['2026-11-01', '2026-11-02', '2026-11-03']) {
    await store.noteDocumentSaved('file', new Date(`${day}T12:00:00`), true);
  }
  assert.equal(await host.homeGuidance(noReadyRequest), null, 'the open-source card waits if a ready request showed today');
  await store.noteReadyShown('2026-11-01');
  assert.equal((await host.homeGuidance({ ...noReadyRequest, whatMoved: true }))?.card, 'what-moved');
  assert.equal((await host.homeGuidance(noReadyRequest, { quickLook: true }))?.card, 'quick-look');
  assert.equal((await host.homeGuidance(noReadyRequest))?.card, 'open-source');
  assert.equal(await store.openHomePresentation('second'), undefined, 'selection alone does not record a presentation');
  {
    // Review round 2 (#1139): a failing marker read fails closed, so Home still draws without the card.
    const realOpen = store.openHomePresentation.bind(store);
    const realReserve = store.reserveHomePresentation.bind(store);
    store.openHomePresentation = async () => { throw Object.assign(new Error('too many open files'), { code: 'EMFILE' }); };
    store.reserveHomePresentation = async () => false;
    assert.equal(await host.presentOpenSource(), false, 'a failing marker read fails closed');
    store.openHomePresentation = realOpen;
    store.reserveHomePresentation = realReserve;
  }
  const { registerFeedback } = await import('../feedback/feedbackSheet');
  registerFeedback({ subscriptions: [] } as never, {} as never);
  counts.length = 0;
  opened.length = 0;
  for (const [action, release] of [['discussions', '2.2.1'], ['dismiss', '2.2.2']] as const) {
    const actionStore = new GuidanceStore(globalState, release, release, folder);
    const actionHost = new GuidanceHost({ ...deps, store: actionStore });
    assert.equal((await actionHost.homeGuidance(noReadyRequest))?.card, 'open-source');
    assert.equal(await actionHost.presentOpenSource(), true);
    const markerFolder = path.join(folder, 'home-presentations');
    const markers = () => fs.readdirSync(markerFolder).sort().map((name) => [name, fs.readFileSync(path.join(markerFolder, name), 'utf8')]);
    const originalMarkers = markers();
    const reloadedStore = new GuidanceStore(globalState, release, release, folder);
    const reloadedHost = new GuidanceHost({ ...deps, store: reloadedStore });
    assert.equal((await reloadedHost.homeGuidance(noReadyRequest))?.card, 'open-source', 'a same-run reload restores the card');
    assert.equal(await reloadedHost.presentOpenSource(), true, 'Home can post the restored presentation');
    assert.deepEqual(markers(), originalMarkers, 'restoring a presentation spends no display');
    reloadedHost.dispose();
    if (action === 'discussions') {
      openWorks = false;
      assert.equal(await actionHost.actOnOpenSource(action), false);
      assert.ok(await actionStore.openHomePresentation('second'));
      openWorks = true;
    }
    const opens = opened.length;
    assert.equal(await actionHost.actOnOpenSource(action), true);
    assert.deepEqual(opened.slice(opens), action === 'discussions' ? ['https://github.com/ProductoryHQ/ritemark-native/discussions'] : []);
    if (action === 'discussions') {
      assert.ok(await actionStore.openHomePresentation('second'), 'Discussions leaves the presentation open');
      assert.deepEqual(markers(), originalMarkers);
    } else {
      const afterDismiss = new GuidanceHost({ ...deps, store: reloadedStore });
      assert.equal(await afterDismiss.homeGuidance(noReadyRequest), null, 'Not now survives a reload');
      assert.equal(await afterDismiss.presentOpenSource(), false);
      afterDismiss.dispose();
    }
    actionHost.dispose();
  }
  assert.equal(await host.presentOpenSource(), true, 'dismissals do not stop a different release');
  opened.length = 0;
  openWorks = false;
  assert.equal(await vscodeStub.commands.executeCommand('ritemark.help.github'), false);
  assert.equal(await host.actOnOpenSource('star'), false, 'a refused Star leaves the card in place');
  assert.ok(await store.openHomePresentation('second'));
  openWorks = true;
  assert.equal(await host.actOnOpenSource('star'), true);
  assert.equal(await store.openHomePresentation('second'), undefined);
  const afterStar = new GuidanceHost({ ...deps, store: new GuidanceStore(globalState, '2.2.0', '2.2.0', folder) });
  assert.equal(await afterStar.homeGuidance(noReadyRequest), null, 'an accepted Star survives a reload');
  assert.equal(await afterStar.presentOpenSource(), false);
  afterStar.dispose();
  const next = new GuidanceStore(globalState, '2.3.0', '2.3.0', folder);
  assert.equal(await next.homeEligible({ day: '2099-11-25', appRun: 'third' }), false, 'a Star handoff stops future releases too');
  assert.equal(await vscodeStub.commands.executeCommand('ritemark.help.discussions'), true, 'Help works after Home retires');
  assert.deepEqual(opened, [
    'https://github.com/ProductoryHQ/ritemark-native',
    'https://github.com/ProductoryHQ/ritemark-native',
    'https://github.com/ProductoryHQ/ritemark-native',
    'https://github.com/ProductoryHQ/ritemark-native/discussions',
  ]);
  assert.deepEqual(counts, [], 'the open-source card, its presentation and its actions send no usage events');
  assert.equal(feedbackSends, 0, 'the card never sends feedback');
  host.dispose();

  // ── Accepted ready points in the chat and Home's press-and-send ──
  {
    const { normalizeProjectUri } = await import('../conversations/projectScope');
    const { madeSomething } = await import('./madeSomething');
    const noteReady = mock.method(madeSomething, 'noteReadyRequestUsed');
    const origins = new EventEmitter<ChatOrigin>();
    const turns = new EventEmitter<AcceptedTurn>();
    const requests: ChatStartRequest[] = [];
    const readyHost = new GuidanceHost({
      ...deps,
      folder: { uri: vscodeStub.Uri.file(folder), name: path.basename(folder), index: 0 } as never,
      startChat: async (request) => { requests.push(request); },
      onChatOrigin: origins.event,
      onTurnAccepted: turns.event,
    });
    const key = normalizeProjectUri(input.folderUri);
    await store.updateProject(key, () => ({ ai: 'claude-code' }));
    usable['claude-code'] = true;
    const accept = async (id: string, text = 'My request') => {
      turns.fire({ clientConversationId: id, conversationId: `saved-${id}`, runtimeId: 'claude-code', text, fromTask: false });
      await flush();
    };
    const used = (kind: ChatOrigin['readyRequest']) => ({ event: 'ready_request_used', kind, provider: 'claude', held: false });
    const takeCounts = () => counts.splice(0);

    origins.fire({ conversationId: 'chat-files', readyRequest: 'what_is_here' });
    assert.deepEqual(takeCounts(), [], 'filling a ready point does not count');
    await accept('chat-files');
    await accept('chat-files');
    assert.deepEqual(takeCounts(), [used('what_is_here')], 'the chat files request counts once on send');
    assert.equal(noteReady.mock.callCount(), 1);
    assert.equal(store.project(key).chatId, undefined, 'a chat starting point does not set Home’s saved chat id');

    await readyHost.pressReadyRequest(input);
    assert.equal(requests[0]?.origin, 'what_is_here');
    assert.equal(requests[0]?.send, true);
    assert.deepEqual(takeCounts(), [used('what_is_here')], 'Home counts at the press');
    origins.fire({ conversationId: 'home-files', readyRequest: requests[0].origin, fromHome: true });
    origins.fire({ conversationId: 'other-chat-files', readyRequest: 'what_is_here' });
    await readyHost.pressReadyRequest(input);
    assert.equal(requests[1]?.conversationId, 'home-files', 'a repeat press reveals the chat opened by Home');
    assert.equal(requests[1]?.send, false);
    await accept('home-files');
    assert.deepEqual(takeCounts(), [], 'the accepted Home request adds no second count');
    assert.equal(noteReady.mock.callCount(), 2);
    assert.equal(store.project(key).chatId, 'saved-home-files');

    origins.fire({ conversationId: 'chat-empty', readyRequest: 'what_for' });
    await accept('chat-empty');
    assert.deepEqual(takeCounts(), [used('what_for')]);
    assert.equal(noteReady.mock.callCount(), 3);
    assert.equal(store.project(key).chatId, 'saved-home-files');

    // Review nit (PR #1274): the chat's own point refilling Home's chat keeps it Home's
    origins.fire({ conversationId: 'home-empty', readyRequest: 'what_for', fromHome: true });
    origins.fire({ conversationId: 'home-empty', readyRequest: 'what_for' });
    await accept('home-empty');
    assert.deepEqual(takeCounts(), [used('what_for')], 'Home’s chat refilled from the chat counts once');
    assert.equal(store.project(key).chatId, 'saved-home-empty', 'and is still saved as Home’s chat');

    origins.fire({ conversationId: 'place', startingPoint: { place: 'long_text', text: 'My request' } });
    await accept('place');
    assert.deepEqual(takeCounts(), [{ event: 'starting_point_used', place: 'long_text', edited: false, provider: 'claude', held: false }]);
    assert.equal(noteReady.mock.callCount(), 4);
    noteReady.mock.restore();
    readyHost.dispose();
  }

  // ── Sprint 183 PR 8 (experience 35, "After 2.4", point 2): while the ready request is due, the empty sheet gets it ──
  {
    const { READY_REQUEST_TEXT, READY_REQUEST_CURSOR_EMPTY } = await import('./readyRequest');
    const { normalizeProjectUri, resolveProjectScope } = await import('../conversations/projectScope');
    const withFiles = makeTempDir('rm-guidance-ready-files-');
    fs.writeFileSync(path.join(withFiles, 'Tender.docx'), 'x');
    const empty = makeTempDir('rm-guidance-ready-empty-');
    // The Experience lead, 4 December: hidden entries don't count, so a lone .gitignore is still an empty project
    fs.writeFileSync(path.join(empty, '.gitignore'), 'x');
    const sent: unknown[] = [];
    const placeStore = new GuidanceStore(globalState, '2.2.0', '2.2.0', withFiles);
    const placeHost = (root: string) => new GuidanceHost({
      ...deps,
      store: placeStore,
      folder: { uri: { fsPath: root, toString: () => `file://${root}` }, name: path.basename(root), index: 0 } as never,
      setStartingPlace: (_places, _hasAbout, readyRequest) => { sent.push(readyRequest); },
    });
    const source = (root: string, over: { foundBy?: 'opened' | 'recent' | null; chatIndex?: unknown[] } = {}) => async () => ({
      folderUri: `file://${root}`, foundBy: over.foundBy === undefined ? 'opened' as const : over.foundBy, chatIndex: (over.chatIndex ?? []) as never, handoffs: [],
    });
    // Advance the mock scheduler, then await the actual push, including its file reads.
    const observePush = (host: InstanceType<typeof GuidanceHost>) =>
      mock.method(host as unknown as { pushPlace(...args: unknown[]): Promise<void> }, 'pushPlace');
    const startPush = (push: ReturnType<typeof observePush>) => {
      const before = push.mock.callCount();
      mock.timers.tick(0);
      assert.equal(push.mock.callCount(), before + 1, 'a new place push starts');
      return push.mock.calls[before].result;
    };
    const lastSent = async (push: ReturnType<typeof observePush>) => {
      const before = sent.length;
      await startPush(push);
      assert.equal(sent.length, before + 1, 'a new place is sent');
      return sent.at(-1);
    };

    const filesHost = placeHost(withFiles);
    const filesPush = observePush(filesHost);
    filesHost.setReadySource(source(withFiles));
    assert.deepEqual(await lastSent(filesPush), { kind: 'files', text: READY_REQUEST_TEXT.files, cursor: READY_REQUEST_TEXT.files.length },
      'a folder with files: the card\'s own request, whatever is open');
    filesHost.setReadySource(source(withFiles, { foundBy: 'recent' }));
    assert.equal(await lastSent(filesPush), null, 'a project met before Ritemark opened it has no ready request');

    // #1386: a superseded source must never put the ready request back, even while the next push is scheduled.
    for (const newerFirst of [false, true]) {
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      filesHost.setReadySource(async () => {
        markStarted();
        await held;
        return source(withFiles)();
      });
      const older = startPush(filesPush);
      await started;
      filesHost.setReadySource(source(withFiles, { foundBy: 'recent' }));
      if (newerFirst) assert.equal(await lastSent(filesPush), null);
      const before = sent.length;
      release();
      await older;
      assert.equal(sent.length, before, 'a superseded source sends nothing');
      if (!newerFirst) assert.equal(await lastSent(filesPush), null);
    }

    const scopeId = resolveProjectScope({ folderUris: [`file://${withFiles}`] }).scopeId;
    filesHost.setReadySource(source(withFiles, { chatIndex: [{ conversationId: 'own', scopeId, title: 'x', lastActivityAt: '', lifecycle: { state: 'idle' } }] }));
    assert.equal(await lastSent(filesPush), null, 'a chat of the person\'s own ends it');
    await placeStore.updateProject(normalizeProjectUri(`file://${withFiles}`), (record) => ({ ...record, gone: 'hidden' }));
    filesHost.setReadySource(source(withFiles));
    assert.equal(await lastSent(filesPush), null, 'hidden on Home: gone here too');
    filesHost.dispose();
    filesPush.mock.restore();

    const emptyHost = placeHost(empty);
    const emptyPush = observePush(emptyHost);
    emptyHost.setReadySource(source(empty));
    assert.deepEqual(await lastSent(emptyPush), { kind: 'empty', text: READY_REQUEST_TEXT.empty, cursor: READY_REQUEST_CURSOR_EMPTY },
      'an empty project: the two lines, the cursor after "This project is for "');
    emptyHost.dispose();
    // Review: a source passed after dispose (opened.then) reads and posts nothing
    const before = sent.length;
    const pushesBefore = emptyPush.mock.callCount();
    emptyHost.setReadySource(source(empty));
    emptyHost.refreshPlace();
    mock.timers.tick(150);
    assert.equal(emptyPush.mock.callCount(), pushesBefore, 'a disposed host starts no push');
    assert.equal(sent.length, before, 'a disposed host posts no place');
    emptyPush.mock.restore();
    fs.rmSync(withFiles, { recursive: true, force: true });
    fs.rmSync(empty, { recursive: true, force: true });
  }
  mock.timers.reset();
  fs.rmSync(folder, { recursive: true, force: true });
  console.log('GuidanceHost.test.ts: all assertions passed');
}

test('Home guidance uses the current project and AI state', main);
