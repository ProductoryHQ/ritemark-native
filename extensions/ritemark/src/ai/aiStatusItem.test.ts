/**
 * The status bar's AI item follows the person (Sprint 144, P3): it names the default AI before the sheet reports a
 * chat, then the open chat's AI; it re-reads an AI's state when that AI's status changes, an OpenCode key changes, or
 * the default AI changes; it probes only the AI in question when that AI is ready, and the others cheapest first when
 * it isn't; a sign-in or repair that has only started re-reads nothing; "ready" waits for the internet's first answer;
 * and it is one item, its words only (no dot in 2.1).
 * Sprint 156: it remembers the AI in question as the AI last seen ready only when that AI is usable, never another
 * AI its probes found ready.
 *
 * Time is mocked (node:test's mock timers), so the 300 ms debounce and the 15 s reuse are stepped exactly.
 *
 * Run: npx tsx src/ai/aiStatusItem.test.ts
 */

import assert from 'node:assert/strict';
import Module from 'node:module';
import { mock } from 'node:test';

type Listener<T> = (value: T) => void;
class EventEmitter<T> {
  private listeners: Listener<T>[] = [];
  event = (listener: Listener<T>) => {
    this.listeners.push(listener);
    return { dispose: () => { this.listeners = this.listeners.filter((l) => l !== listener); } };
  };
  fire(value: T): void { for (const l of [...this.listeners]) l(value); }
  dispose(): void { this.listeners = []; }
}

interface FakeItem { id: string; text: string; tooltip?: string; color?: { id: string }; command?: string | { command: string; arguments?: unknown[] }; shown: boolean; accessibilityInformation?: { label: string; role?: string } }
const items: FakeItem[] = [];
const commands = new Map<string, (...args: unknown[]) => unknown>();
const executed: unknown[][] = [];
let selectedAgent = 'claude-code';
const configListeners: Listener<{ affectsConfiguration: (key: string) => boolean }>[] = [];
const secretListeners: Listener<unknown>[] = [];

const vscodeStub = {
  EventEmitter,
  ThemeColor: class { constructor(public id: string) {} },
  StatusBarAlignment: { Left: 1, Right: 2 },
  window: {
    createStatusBarItem: (id: string) => {
      const item: FakeItem & { show(): void; hide(): void; dispose(): void } = {
        id, text: '', shown: false,
        show() { this.shown = true; }, hide() { this.shown = false; }, dispose() {},
      };
      items.push(item);
      return item;
    },
  },
  workspace: {
    getConfiguration: () => ({ get: () => selectedAgent }),
    onDidChangeConfiguration: (listener: Listener<{ affectsConfiguration: (key: string) => boolean }>) => {
      configListeners.push(listener);
      return { dispose() {} };
    },
  },
  commands: {
    registerCommand: (id: string, run: (...args: unknown[]) => unknown) => { commands.set(id, run); return { dispose() {} }; },
    executeCommand: (id: string, ...args: unknown[]) => { executed.push([id, ...args]); return Promise.resolve(); },
  },
};
const load = (Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown })._load;
(Module as unknown as { _load: unknown })._load = (request: string, ...rest: unknown[]) => (request === 'vscode' ? vscodeStub : load(request, ...rest));

// The debounce runs on mocked time; a probe's answer is a resolved promise, so a few turns of the real event loop
// (setImmediate is not mocked) let the item finish drawing.
const DEBOUNCE_MS = 300;
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
}
async function settle(): Promise<void> {
  await flush();
  mock.timers.tick(DEBOUNCE_MS);
  await flush();
}

async function main(): Promise<void> {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { initAiStatusItem } = await import('./aiStatusItem');
  const usable: Record<string, boolean> = { 'claude-code': true, codex: true, opencode: false };
  // Sprint 181: how each AI is connected, and the hub's one change event
  const how: Record<string, 'plan' | 'api-key' | null> = { 'claude-code': 'plan', codex: 'plan', opencode: 'api-key' };
  const answerOf = (id: string) => ({ state: usable[id] ? 'ready' as const : 'needs-auth' as const, usable: usable[id], detail: null, how: how[id] });
  const readinessListeners: Array<(change: { ai: 'claude-code' | 'codex' | 'opencode'; readiness: ReturnType<typeof answerOf> }) => void> = [];
  const changed = (ai: 'claude-code' | 'codex' | 'opencode') => { for (const l of readinessListeners) l({ ai, readiness: answerOf(ai) }); };
  // A probe can be held open, to answer after a newer request has started (Codex P2 on #694)
  const gates: Record<string, Promise<void> | undefined> = {};
  const probes: string[] = [];
  let openChat: { agentId: 'claude-code' | 'codex' | 'opencode'; signInEnded: boolean; keyRefused?: boolean } | null = null;
  const openChatListeners: Array<() => void> = [];
  const internetListeners: Array<() => void> = [];
  const internet = { online: true, answered: false };
  const internetChanged = () => { for (const l of internetListeners) l(); };

  // Sprint 156: the profile's global state, where the AI last seen ready is kept
  const state = new Map<string, unknown>();
  const globalState = { get: (key: string) => state.get(key), update: async (key: string, value: unknown) => { state.set(key, value); } };
  const lastReady = () => state.get('ritemark.guidance.lastReadyAi');
  initAiStatusItem(
    { subscriptions: [], globalState, secrets: { onDidChange: (l: Listener<unknown>) => { secretListeners.push(l); return { dispose() {} }; } } } as never,
    {
      readiness: async (id) => {
        probes.push(id);
        await gates[id];
        return answerOf(id);
      },
      onDidChangeReadiness: (listener) => { readinessListeners.push(listener as never); return { dispose() {} }; },
      openChat: () => openChat,
      onDidChangeOpenChat: (listener) => { openChatListeners.push(listener); return { dispose() {} }; },
      internet: {
        isOnline: () => internet.online,
        hasAnswered: () => internet.answered,
        onDidChange: (listener) => { internetListeners.push(listener); return { dispose() {} }; },
        whenFirstRound: () => Promise.resolve(),
      },
    },
  );
  assert.equal(items.length, 1, 'one item, its words only: no dot in 2.1');
  const [words] = items;
  assert.equal(words.id, 'ritemark.aiStatus');
  async function click(expected: unknown[]): Promise<void> {
    const command = words.command;
    assert.ok(command);
    const id = typeof command === 'string' ? command : command.command;
    const args = typeof command === 'string' ? [] : command.arguments ?? [];
    assert.equal(id, 'ritemark.aiStatus.open');
    assert.ok(commands.has(id));
    await commands.get(id)!(...args);
    assert.deepEqual(executed.splice(0), [expected]);
  }

  // An offline start: the first round failed, so connectivity still guesses online, and Claude is signed in. The item
  // claims nothing until the internet answers.
  await flush();
  assert.equal(words.shown, false, 'no "Claude ready" before the internet has answered once');
  assert.deepEqual(probes, ['claude-code'], 'a ready AI: only it is probed');
  assert.equal(lastReady(), 'claude-code', 'Sprint 156: a usable default AI is remembered as the last ready');

  // The internet answers.
  internet.answered = true;
  internetChanged();
  await settle();
  assert.equal(words.text, 'Claude ready', 'before the sheet reports a chat, the default AI');
  assert.equal(words.shown, true);
  assert.equal(words.accessibilityInformation?.label, 'Claude ready', 'one screen-reader name');
  assert.equal(words.color, undefined, 'the words stay in body ink');
  assert.deepEqual(probes, ['claude-code'], 'the 15 s reuse: no second probe for the same AI');

  // The sheet reports a chat on ChatGPT; the debounce holds the answer back for 300 ms, not a moment less.
  openChat = { agentId: 'codex', signInEnded: false };
  for (const l of openChatListeners) l();
  await flush();
  mock.timers.tick(DEBOUNCE_MS - 1);
  await flush();
  assert.equal(words.text, 'Claude ready', 'still debouncing at 299 ms');
  mock.timers.tick(1);
  await flush();
  assert.equal(words.text, 'ChatGPT ready', 'the open chat names its AI');
  await click(['ritemark.showAIPanel', 'codex']);
  assert.equal(words.tooltip, 'Signed in to ChatGPT\nStart a new chat with ChatGPT');
  assert.equal(lastReady(), 'codex', 'Sprint 156: the open chat\'s usable AI is remembered');

  // Its last turn failed on sign-in.
  openChat = { agentId: 'codex', signInEnded: true };
  for (const l of openChatListeners) l();
  await settle();
  assert.equal(words.text, 'ChatGPT: sign in again');
  await click(['ritemark.showAIPanel']);
  assert.equal(words.tooltip, 'Your ChatGPT sign-in has ended\nOpen the AI column to sign in');

  // Sprint 181 (#746): the failure was ChatGPT's API key refused. ChatGPT's key is Codex's own, so the item says what
  // to do, never "sign in again", and opens the AI column, where ChatGPT can sign in with its account instead.
  openChat = { agentId: 'codex', signInEnded: true, keyRefused: true };
  for (const l of openChatListeners) l();
  await settle();
  assert.equal(words.text, 'ChatGPT: check API key');
  assert.equal(words.tooltip, "OpenAI didn't accept the API key Codex uses. Sign in with your ChatGPT account instead, or fix the key in Codex.\nOpen the AI column to sign in");
  await click(['ritemark.showAIPanel']);

  // An announced answer is the answer: kept as is, with no probe of its own.
  openChat = { agentId: 'codex', signInEnded: false };
  for (const l of openChatListeners) l();
  await settle();
  probes.length = 0;
  mock.timers.tick(15_000); // past the reuse window, so a re-read would probe
  changed('codex');
  await settle();
  assert.deepEqual(probes, [], 'the announced answer is used, not read again');
  assert.equal(words.text, 'ChatGPT ready');

  // Claude, still the default, signs out while ChatGPT is ready: "Claude: sign in", not "again". The others are
  // probed cheapest first (OpenCode, then ChatGPT), stopping at the first that can take a turn.
  openChat = null;
  usable['claude-code'] = false;
  state.delete('ritemark.guidance.lastReadyAi');
  for (const l of openChatListeners) l();
  changed('claude-code');
  await settle();
  assert.equal(words.text, 'Claude: sign in');
  assert.equal(words.tooltip, 'Sign in to Claude to work with it here\nOpen the AI column to sign in');
  assert.deepEqual(probes, ['opencode'], 'Claude\'s and ChatGPT\'s answers were just announced, so only OpenCode is probed; cheapest first, ChatGPT ready stops it');
  assert.equal(lastReady(), undefined, 'Sprint 156: an AI that can\'t take a turn is never stored, and ChatGPT found ready by the others\' probe isn\'t either');

  // ChatGPT signs out too: nothing is ready.
  usable.codex = false;
  changed('codex');
  await settle();
  assert.equal(words.text, 'No AI yet');
  assert.equal(words.tooltip, 'Sign in to an AI to work with it here\nOpen the AI column to sign in');
  await click(['ritemark.showAIPanel']);
  assert.equal(lastReady(), undefined, 'Sprint 156: nothing usable, nothing stored');
  // Unread for 15 s, they're probed again: the target, then the others cheapest first
  probes.length = 0;
  mock.timers.tick(15_000);
  for (const l of openChatListeners) l();
  await settle();
  // Gemini last: not placed, its answer is `disabled` and asking never starts agy (Sprint 180 PR 3)
  assert.deepEqual(probes, ['claude-code', 'opencode', 'codex', 'gemini'], 'the target, then the others cheapest first');

  // The internet goes: Offline comes first; and back.
  internet.online = false;
  internetChanged();
  await settle();
  assert.equal(words.text, 'Offline');
  internet.online = true;
  internetChanged();
  await settle();
  assert.equal(words.text, 'No AI yet');

  // An OpenCode key is saved and OpenCode becomes the default.
  usable.opencode = true;
  selectedAgent = 'opencode';
  changed('opencode');
  for (const l of configListeners) l({ affectsConfiguration: (key) => key === 'ritemark.ai.selectedAgent' });
  await settle();
  assert.equal(words.text, 'OpenCode ready');
  assert.equal(words.tooltip, 'OpenCode is ready with your API key\nStart a new chat with OpenCode', '#746: on keys, never "Signed in"');
  assert.equal(lastReady(), 'opencode');

  // OpenCode's model list empties: its runtime announces the change, which the item takes as it is.
  usable.opencode = false;
  changed('opencode');
  await settle();
  assert.equal(words.text, 'No AI yet', 'the announced answer is shown');
  assert.equal(lastReady(), 'opencode', 'Sprint 156: OpenCode no longer usable stays the last seen ready');

  // Sprint 181 (#746): Claude on an API key. Ready says so; a refused key says what to do and opens AI Settings,
  // where Claude's key is, as the chat card's "Open AI Settings" does.
  selectedAgent = 'claude-code';
  usable['claude-code'] = true;
  how['claude-code'] = 'api-key';
  changed('claude-code');
  for (const l of configListeners) l({ affectsConfiguration: (key) => key === 'ritemark.ai.selectedAgent' });
  await settle();
  assert.equal(words.text, 'Claude ready');
  assert.equal(words.tooltip, 'Claude is ready with your API key\nStart a new chat with Claude');
  openChat = { agentId: 'claude-code', signInEnded: true, keyRefused: true };
  for (const l of openChatListeners) l();
  await settle();
  assert.equal(words.text, 'Claude: check API key');
  assert.equal(words.tooltip, "Claude didn't accept the saved API key. Update it in AI Settings.\nOpen AI Settings");
  const keyCommand = words.command;
  assert.ok(keyCommand && typeof keyCommand !== 'string');
  assert.equal(keyCommand.command, 'ritemark.aiSettings', 'the item opens the key in AI Settings');
  // A Claude.ai sign-in that ended still says "sign in again"
  how['claude-code'] = 'plan';
  openChat = { agentId: 'claude-code', signInEnded: true, keyRefused: false };
  for (const l of openChatListeners) l();
  await settle();
  assert.equal(words.text, 'Claude: sign in again');
  selectedAgent = 'opencode';
  for (const l of configListeners) l({ affectsConfiguration: (key) => key === 'ritemark.ai.selectedAgent' });

  // Codex P2 on #694: an older probe that answers after a newer request started never records its AI. Claude is
  // the open chat's AI and its probe is held; the open chat moves to ChatGPT, which answers at once and is
  // recorded; then Claude's old answer arrives. It must not overwrite ChatGPT.
  let releaseClaude: () => void = () => {};
  gates['claude-code'] = new Promise<void>((resolve) => { releaseClaude = resolve; });
  usable['claude-code'] = true;
  usable.codex = true;
  state.delete('ritemark.guidance.lastReadyAi');
  mock.timers.tick(15_000); // past the reuse window: both AIs are probed
  openChat = { agentId: 'claude-code', signInEnded: false };
  for (const l of openChatListeners) l();
  await settle();
  assert.equal(lastReady(), undefined, 'Claude\'s probe is still out');
  openChat = { agentId: 'codex', signInEnded: false };
  for (const l of openChatListeners) l();
  await settle();
  assert.equal(lastReady(), 'codex', 'the newer request records ChatGPT');
  releaseClaude();
  gates['claude-code'] = undefined;
  await flush();
  assert.equal(lastReady(), 'codex', 'Codex P2 on #694: Claude\'s older, slower answer does not overwrite it');
  openChat = null;
  for (const l of openChatListeners) l();
  await settle();

  mock.timers.reset();
  console.log('aiStatusItem.test.ts passed');
}

void main().catch((error) => { console.error(error); process.exit(1); });
