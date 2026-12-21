/**
 * Tests for CodexRuntime.
 *
 * Run: npx tsx src/codex/CodexRuntime.test.ts
 *
 * Uses private-field patching to inject mock objects so tests run without
 * spawning the Codex binary. A minimal vscode stub is injected into the
 * require cache before loading CodexRuntime to satisfy the featureGate.ts
 * top-level `import * as vscode from 'vscode'` dependency.
 *
 * Sprint 99: the adapter is now `Map<conversationId, CodexSession>` over ONE
 * shared app-server, so the turn-scoped assertions moved from the runtime onto
 * the session. Tests 6–8 are the multi-thread regression tests (B1/B2/B3).
 */

// ── Minimal vscode stub ──────────────────────────────────────────────────────
// featureGate.ts does `import * as vscode from 'vscode'` at module load;
// pre-populate the require cache with a stub before any other imports.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('module') as {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean) => string;
  _cache: Record<string, unknown>;
};
const vscodeMod = {
  workspace: {
    getConfiguration: () => ({ get: (_key: string, def: unknown) => def }),
  },
};
// Patch _resolveFilename so 'vscode' resolves to a sentinel key
const _originalResolve = Module._resolveFilename.bind(Module);
Module._resolveFilename = function (request: string, ...rest: [unknown, boolean]) {
  if (request === 'vscode') return '__vscode_stub__';
  return _originalResolve(request, ...rest);
};
// Inject the stub under the sentinel key
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(require as any).cache['__vscode_stub__'] = {
  id: '__vscode_stub__',
  filename: '__vscode_stub__',
  loaded: true,
  children: [],
  paths: [],
  exports: vscodeMod,
};

// ── Now safe to import vscode-dependent modules ──────────────────────────────
import * as assert from 'assert';
import { CODEX_APPROVAL_METHODS } from './codexApproval';
import { CODEX_LOGIN_POLL_MS } from './codexStatusEvents';
import * as os from 'os';
import * as fs from 'fs';
import { snapshotTestKeys } from '../ai/providerKeys';
import * as path from 'path';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CodexRuntime, CodexSession, buildCodexBaseInstructions, isCodexSignInFailure } = require('./CodexRuntime') as typeof import('./CodexRuntime');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CODEX_ERROR_EVENT, CODEX_RETRY_WAIT_EVENT, CodexAppServer } = require('./codexAppServer') as typeof import('./codexAppServer');
type CodexRuntime = import('./CodexRuntime').CodexRuntime;
type CodexSession = import('./CodexRuntime').CodexSession;
import type { AgentRuntime, RuntimeSessionConfig } from '../runtime/AgentRuntime';
import { appendStreamedText, type AgentProgress } from '../agent/types';

// ── Mock CodexAppServer ──────────────────────────────────────────────────────

const calls: string[] = [];
const capturedTurnStarts: unknown[][] = [];

/** Event listeners the runtime registered on the mock, so tests can fire them. */
type Listener = (params: unknown) => void;

const capturedThreadStarts: Array<Record<string, unknown>> = [];
const toolResponses: Array<{ requestId: unknown; text: string; success: boolean }> = [];

function makeMockAppServer(threadIds: string[] = ['thread-1']) {
  const listeners = new Map<string, Listener[]>();
  let threadSeq = 0;
  return {
    listeners,
    emit(event: string, params: unknown) {
      for (const l of listeners.get(event) ?? []) l(params);
    },
    on: (event: string, listener: Listener) => {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
    },
    ensureInitialized: async () => { calls.push('ensureInitialized'); return {}; },
    threadStart: async (params: unknown, _conversationId?: string) => {
      calls.push('threadStart');
      capturedThreadStarts.push(params as Record<string, unknown>);
      const id = threadIds[Math.min(threadSeq++, threadIds.length - 1)];
      return { thread: { id }, model: 'gpt-5', reasoningEffort: 'medium' };
    },
    threadResume: async (params: { threadId: string }) => {
      calls.push(`threadResume:${params.threadId}`);
      return { thread: { id: params.threadId } };
    },
    threadRead: async (threadId: string) => ({ thread: { id: threadId } }),
    turnStart: async (...args: unknown[]) => {
      const _threadId = args[0] as string;
      capturedTurnStarts.push(args);
      calls.push('turnStart');
      return { turn: { id: `turn-${_threadId}`, status: 'running' } };
    },
    turnInterrupt: async (threadId: string, turnId: string) => {
      calls.push(`turnInterrupt:${threadId}:${turnId}`);
    },
    sendApprovalResponse: (_requestId: unknown, _decision: string) => {
      calls.push('sendApprovalResponse');
    },
    sendToolRequestUserInputResponse: () => { calls.push('answerQuestion'); },
    sendToolCallResponse: (requestId: unknown, text: string, success: boolean) => {
      toolResponses.push({ requestId, text, success });
    },
    dispose: () => { calls.push('appServerDispose'); },
  };
}

const TOOL_A = { name: 'ritemark_board_list_cards', description: 'List cards.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } };
const TOOL_B = { name: 'ritemark_board_read_card', description: 'Read a card.', inputSchema: { type: 'object', properties: { card_id: { type: 'string' } }, required: ['card_id'], additionalProperties: false } };

const dummyConfig: RuntimeSessionConfig = {
  workspacePath: '/tmp/test',
  onProgress: () => {},
  onApprovalRequest: () => {},
};

/**
 * Build a runtime with the mock app-server installed and its event listeners
 * wired, without spawning anything.
 */
function makeRuntime(threadIds?: string[]) {
  const runtime = new CodexRuntime();
  const mock = makeMockAppServer(threadIds);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = runtime as any;
  r._appServer = mock;
  r._auth = { isAuthenticated: () => true };
  r._setupEventListeners();
  return { runtime, mock };
}

/** Open a session and drive one turn through it (creates the thread). */
async function openTurn(runtime: CodexRuntime, conversationId: string, config: RuntimeSessionConfig): Promise<CodexSession> {
  const session = new CodexSession(conversationId, config, runtime);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (runtime as any)._sessions.set(conversationId, session);
  await session.prompt({ prompt: 'go' });
  return session;
}

// ── Tests ────────────────────────────────────────────────────────────────────

/** Cancelling must decline what this conversation left outstanding, not just interrupt the turn. */
async function testCancelDeclinesOutstandingApprovals(): Promise<void> {
  const { runtime } = makeRuntime(['thread-cancel']);
  const session = await openTurn(runtime, 'conv-cancel', dummyConfig);

  // Simulate an approval this conversation raised and is still waiting on:
  // the session tracks it AND the runtime holds the server-side request id.
  session._trackRequest('codex-77');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = runtime as any;
  r._requestIdMap.set('codex-77', 77);
  r._requestConversation.set('codex-77', 'conv-cancel');

  calls.length = 0;
  await session.cancel();

  assert.ok(
    calls.includes('sendApprovalResponse'),
    'cancel must answer the outstanding approval, not leave the app-server blocked on it',
  );
  console.log('✓ Test 10: cancel declines outstanding approvals');
}

async function run() {
  // Test 1: CodexRuntime structurally satisfies AgentRuntime
  {
    const runtime: AgentRuntime = new CodexRuntime();
    assert.strictEqual(runtime.id, 'codex', 'id must be "codex"');
    console.log('✓ Test 1: id is "codex"');
  }

  // Test 2: session.cancel() calls turnInterrupt() with ITS thread + turn
  {
    const { runtime } = makeRuntime(['thread-1']);
    calls.length = 0;
    const session = await openTurn(runtime, 'conv-a', dummyConfig);
    await session.cancel();
    assert.ok(calls.includes('turnInterrupt:thread-1:turn-thread-1'), `cancel() must interrupt its own turn, got ${calls}`);
    console.log('✓ Test 2: session.cancel() calls turnInterrupt() for its own thread');
  }

  // Test 3: runtime.dispose() disposes the app server and clears session state
  {
    const { runtime } = makeRuntime(['thread-1']);
    calls.length = 0;
    const session = await openTurn(runtime, 'conv-a', dummyConfig);
    runtime.dispose();
    assert.ok(calls.includes('appServerDispose'), 'dispose() must call appServer.dispose()');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = runtime as any;
    assert.strictEqual(r._appServer, null, 'dispose() must null _appServer');
    assert.strictEqual(r._sessions.size, 0, 'dispose() must drop every session');
    assert.strictEqual(session.threadId, null, 'dispose() must clear the session thread id');
    console.log('✓ Test 3: dispose() tears down the app server and all sessions');
  }

  // Codex may acknowledge turn/start before the turn is interruptible. Stop
  // waits for turn/started and retries the measured transient failure once.
  {
    const { runtime, mock } = makeRuntime(['thread-cancel-race']);
    const session = await openTurn(runtime, 'conv-cancel-race', dummyConfig);
    let attempts = 0;
    mock.turnInterrupt = async (threadId: string, turnId: string) => {
      calls.push(`turnInterrupt:${threadId}:${turnId}`);
      attempts += 1;
      if (attempts === 1) throw new Error('no active turn to interrupt');
    };
    const cancelling = session.cancel();
    await Promise.resolve();
    mock.emit('turn/started', {
      threadId: 'thread-cancel-race',
      turn: { id: 'turn-thread-cancel-race', status: 'inProgress', error: null },
    });
    await cancelling;
    assert.strictEqual(attempts, 2, 'Stop retries only after turn/started makes the turn active');
    console.log('✓ Test 3b: immediate Stop waits for turn/started and retries once');
  }

  // Test 4: respondToApproval() calls sendApprovalResponse() with correct decision
  {
    const { runtime } = makeRuntime();
    const session = new CodexSession('conv-a', dummyConfig, runtime);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._requestIdMap.set('codex-42', 42);
    let capturedId: unknown;
    let capturedDecision: string | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._appServer.sendApprovalResponse = (id: unknown, decision: string) => {
      capturedId = id;
      capturedDecision = decision;
    };
    session.respondToApproval('codex-42', true, false);
    assert.strictEqual(capturedId, 42, 'respondToApproval must resolve to original server id');
    assert.strictEqual(capturedDecision, 'accept', 'approved=true must map to "accept"');
    console.log('✓ Test 4: respondToApproval() maps to sendApprovalResponse()');
  }

  // Test 5: respondToApproval() maps approved=false to "decline"
  {
    const { runtime } = makeRuntime();
    const session = new CodexSession('conv-a', dummyConfig, runtime);
    let capturedDecision: string | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._appServer.sendApprovalResponse = (_id: unknown, decision: string) => { capturedDecision = decision; };
    session.respondToApproval('unknown-id', false, false);
    assert.strictEqual(capturedDecision, 'decline', 'approved=false must map to "decline"');
    console.log('✓ Test 5: respondToApproval() approved=false maps to "decline"');
  }

  // ── Test 6: B3 REGRESSION — two threads get their OWN streamed deltas.
  // `item/agentMessage/delta` did not even destructure threadId before Sprint 99;
  // every delta went to `this._sessionConfig`, i.e. whichever chat started last.
  {
    const { runtime, mock } = makeRuntime(['thread-a', 'thread-b']);
    const textA: string[] = [];
    const textB: string[] = [];
    const cfg = (sink: string[]): RuntimeSessionConfig => ({
      ...dummyConfig,
      onProgress: (p: AgentProgress) => { if (p.type === 'text') sink.push(p.message); },
    });
    const a = await openTurn(runtime, 'conv-a', cfg(textA));
    const b = await openTurn(runtime, 'conv-b', cfg(textB));
    assert.strictEqual(a.threadId, 'thread-a');
    assert.strictEqual(b.threadId, 'thread-b');

    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', delta: 'alpha' });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-b', delta: 'beta' });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', delta: '-again' });

    assert.deepStrictEqual(textA, ['alpha', '-again'], `A got only its own deltas, got ${JSON.stringify(textA)}`);
    assert.deepStrictEqual(textB, ['beta'], `B got only its own deltas, got ${JSON.stringify(textB)}`);

    // An unattributable delta with several sessions live is DROPPED, not misrouted.
    mock.emit('item/agentMessage/delta', { delta: 'orphan' });
    assert.ok(!textA.includes('orphan') && !textB.includes('orphan'), 'unroutable delta is dropped, never misrouted');

    // An explicit stale/foreign thread id is never eligible for fallback, even
    // after only one live conversation remains.
    const { runtime: single, mock: singleMock } = makeRuntime(['thread-only']);
    const singleText: string[] = [];
    await openTurn(single, 'conv-only', cfg(singleText));
    singleMock.emit('item/agentMessage/delta', { threadId: 'retired-thread', delta: 'stale' });
    assert.deepStrictEqual(singleText, [], 'explicit unknown thread is dropped with one live session');
    singleMock.emit('item/agentMessage/delta', { delta: 'unambiguous legacy event' });
    assert.deepStrictEqual(singleText, ['unambiguous legacy event'], 'missing thread id keeps singleton compatibility');
    console.log('✓ Test 6: B3 — streamed deltas route by threadId, orphans dropped');
  }

  // ── Test 6b: #552 — each delta names its message, so separate messages can read as separate paragraphs.
  {
    const { runtime, mock } = makeRuntime(['thread-a']);
    const deltas: Array<{ message: string; messageId?: string }> = [];
    await openTurn(runtime, 'conv-a', {
      ...dummyConfig,
      onProgress: (p: AgentProgress) => { if (p.type === 'text') deltas.push({ message: p.message, messageId: p.messageId }); },
    });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', itemId: 'msg-1', delta: 'by modification time.' });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', itemId: 'msg-2', delta: "## What's here" });
    assert.deepStrictEqual(deltas, [
      { message: 'by modification time.', messageId: 'msg-1' },
      { message: "## What's here", messageId: 'msg-2' },
    ]);
    const joined = deltas.reduce<{ text: string; id?: string }>((acc, d) => ({ text: appendStreamedText(acc.text, d.message, acc.id, d.messageId), id: d.messageId ?? acc.id }), { text: '' });
    assert.strictEqual(joined.text, "by modification time.\n\n## What's here", 'a new message starts a new paragraph');
    assert.strictEqual(appendStreamedText('a', 'b', 'm1', 'm1'), 'ab', 'the same message joins as it streams');
    assert.strictEqual(appendStreamedText('a\n', 'b', 'm1', 'm2'), 'a\n\nb');
    assert.strictEqual(appendStreamedText('a', 'b', undefined, undefined), 'ab', 'no ids (OpenCode): as before');
    console.log('✓ Test 6b: #552 — separate messages are separate paragraphs');
  }

  // ── Test 7: B2 REGRESSION — turn/completed clears only its own turn id.
  // `_turnId` was a shared scalar, so thread B completing wiped thread A's turn
  // id and made A's later cancel() a silent no-op (cancel needs both ids).
  {
    const { runtime, mock } = makeRuntime(['thread-a', 'thread-b']);
    const a = await openTurn(runtime, 'conv-a', dummyConfig);
    const b = await openTurn(runtime, 'conv-b', dummyConfig);

    mock.emit('turn/completed', { threadId: 'thread-b', turn: { id: 'turn-thread-b', status: 'completed', error: null } });
    assert.strictEqual(b.turnId, null, "B's own turn id is cleared by its completion");
    assert.strictEqual(a.turnId, 'turn-thread-a', "A's turn id must survive B completing");

    calls.length = 0;
    await a.cancel();
    assert.ok(calls.includes('turnInterrupt:thread-a:turn-thread-a'),
      `A's cancel must still reach the server, got ${calls}`);
    console.log('✓ Test 7: B2 — turn/completed clears only the completing thread');
  }

  // ── Test 7b: Sprint 130 (G4) — the completion carries the LAST assistant
  // message, so a task's result is the conclusion, not the opening narration.
  {
    const { runtime, mock } = makeRuntime(['thread-a']);
    let completed: { status: string; lastAgentMessage?: string } | null = null;
    await openTurn(runtime, 'conv-a', { ...dummyConfig, onCodexComplete: (result) => { completed = result; } });
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-thread-a' } });
    mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-thread-a', item: { type: 'agentMessage', id: 'm1' } });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', itemId: 'm1', delta: 'Let me read the notes.' });
    mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-thread-a', item: { type: 'agentMessage', id: 'm2' } });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', itemId: 'm2', delta: 'The answer ' });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', itemId: 'm2', delta: 'is 42.' });
    mock.emit('turn/completed', { threadId: 'thread-a', turn: { id: 'turn-thread-a', status: 'completed', error: null } });
    assert.strictEqual(completed?.lastAgentMessage, 'The answer is 42.', `got ${JSON.stringify(completed)}`);

    // The finished item's own text, when sent, wins over the deltas.
    completed = null;
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-2' } });
    mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-2', item: { type: 'agentMessage', id: 'm3' } });
    mock.emit('item/agentMessage/delta', { threadId: 'thread-a', itemId: 'm3', delta: 'Partial' });
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'agentMessage', id: 'm3', text: 'Complete text.' } });
    mock.emit('turn/completed', { threadId: 'thread-a', turn: { id: 'turn-2', status: 'completed', error: null } });
    assert.strictEqual(completed?.lastAgentMessage, 'Complete text.');
    console.log('✓ Test 7b: G4 — completion carries the last assistant message');
  }

  // ── #1230: the command the person said no to reads as declined; a command that failed on its own stays failed.
  {
    const { runtime, mock } = makeRuntime(['thread-a']);
    const steps: Array<{ id: string; status?: string; warning?: string }> = [];
    const approvals: string[] = [];
    const session = await openTurn(runtime, 'conv-a', {
      ...dummyConfig,
      onProgress: (p) => { if (p.step) steps.push(p.step); },
      onApprovalRequest: (req) => { approvals.push(req.requestId); },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._appServer.sendApprovalResponse = () => {};
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-thread-a' } });
    mock.emit('server-request', { id: 7, method: CODEX_APPROVAL_METHODS.execCommand, params: { threadId: 'thread-a', turnId: 'turn-thread-a', itemId: 'c1', command: 'ls CONTENT/articles', cwd: '/ws' } });
    assert.deepStrictEqual(approvals, ['codex-7']);
    session.respondToApproval('codex-7', false, false);
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'commandExecution', id: 'c1', command: 'ls CONTENT/articles', status: 'declined' } });
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'commandExecution', id: 'c2', command: 'ls Missing', status: 'failed' } });
    assert.equal(steps.find((step) => step.id === 'c1')?.status, 'declined', `got ${JSON.stringify(steps)}`);
    assert.equal(steps.find((step) => step.id === 'c2')?.status, 'failed');
    assert.equal(session._declinedItems.size, 0, 'each declined item is taken once');
    console.log('✓ #1230: a rejected Codex command reads as declined');
  }

  // ── #1322: a file change the person said no to reads as declined, from the card's answer; an allowed one doesn't.
  {
    const { runtime, mock } = makeRuntime(['thread-a']);
    const steps: Array<{ id: string; kind: string; status?: string; path?: string; change?: string; to?: string }> = [];
    const session = await openTurn(runtime, 'conv-a', {
      ...dummyConfig,
      onProgress: (p) => { if (p.step) steps.push(p.step); },
      onApprovalRequest: () => {},
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._appServer.sendApprovalResponse = () => {};
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-thread-a' } });
    const change = (file: string) => [{ path: `/ws/${file}`, kind: { type: 'update', move_path: null }, diff: '' }];
    mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-thread-a', item: { type: 'fileChange', id: 'p-no', changes: change('notes.md'), status: 'inProgress' } });
    mock.emit('server-request', { id: 8, method: CODEX_APPROVAL_METHODS.fileChange, params: { threadId: 'thread-a', turnId: 'turn-thread-a', itemId: 'p-no' } });
    session.respondToApproval('codex-8', false, false);
    // The app-server's own status is not trusted for the no: the card's answer is.
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'fileChange', id: 'p-no', status: 'failed', changes: change('notes.md') } });
    mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-thread-a', item: { type: 'fileChange', id: 'p-yes', changes: change('ok.md'), status: 'inProgress' } });
    mock.emit('server-request', { id: 9, method: CODEX_APPROVAL_METHODS.fileChange, params: { threadId: 'thread-a', turnId: 'turn-thread-a', itemId: 'p-yes' } });
    session.respondToApproval('codex-9', true, false);
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'fileChange', id: 'p-yes', status: 'completed', changes: change('ok.md') } });
    const last = (id: string) => steps.filter((step) => step.id === id).pop();
    assert.deepEqual(steps.find((step) => step.id === 'p-no'), { id: 'p-no', kind: 'edit', path: '/ws/notes.md' }, 'the change has a step from its start');
    assert.equal(last('p-no')?.status, 'declined', `got ${JSON.stringify(steps)}`);
    assert.equal(last('p-yes')?.status, 'completed');
    assert.equal(session._declinedItems.size, 0, 'each declined item is taken once');
    // The kind of change comes with the item: a new file, a deleted one, a move.
    for (const [kind, change] of [[{ type: 'add' }, 'create'], [{ type: 'delete' }, 'delete'], [{ type: 'update', move_path: '/ws/b.md' }, 'move']] as const) {
      steps.length = 0;
      mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-thread-a', item: { type: 'fileChange', id: `k-${change}`, changes: [{ path: '/ws/a.md', kind, diff: '' }], status: 'inProgress' } });
      assert.equal(steps[0]?.change, change);
      assert.equal(steps[0]?.to, change === 'move' ? '/ws/b.md' : undefined, 'a move carries where to');
    }
    console.log('✓ #1322: a rejected ChatGPT file change reads as declined');
  }

  // ── Test 7c: Sprint 155 — the turn reports the files its completed file
  // changes changed (the bundled app-server's `fileChange` item), never a
  // command's, a declined patch's or a read's.
  {
    // Portable: the workspace is under the platform's temp folder.
    const ws = path.join(os.tmpdir(), 'ritemark-155-codex');
    const at = (name: string) => path.join(ws, name);
    const { runtime, mock } = makeRuntime(['thread-a']);
    let completed: { status: string; filesModified?: string[] } | null = null;
    const written: string[] = [];
    await openTurn(runtime, 'conv-a', { ...dummyConfig, workspacePath: ws, onFileWritten: (file) => written.push(file), onCodexComplete: (result) => { completed = result; } });
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-f' } });
    // Read with a command: never a change.
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'commandExecution', id: 'c1', command: `cat "${at('Module 2.md')}"`, status: 'completed', commandActions: [{ type: 'read', path: at('Module 2.md') }] } });
    // A patch that applied: two files, one moved.
    mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-f', item: { type: 'fileChange', id: 'f1', changes: [{ path: at('Module 2.md'), kind: { type: 'update', move_path: null }, diff: '' }], status: 'inProgress' } });
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'fileChange', id: 'f1', status: 'completed', changes: [
      { path: at('Module 2.md'), kind: { type: 'update', move_path: null }, diff: '@@' },
      { path: at('old.md'), kind: { type: 'update', move_path: at('new.md') }, diff: '@@' },
      { path: at('added.md'), kind: { type: 'add' }, diff: '+x' },
    ] } });
    assert.deepStrictEqual(written, [at('Module 2.md'), at('new.md'), at('added.md')]);
    // A declined patch, and one outside the workspace.
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'fileChange', id: 'f2', status: 'declined', changes: [{ path: at('declined.md'), kind: { type: 'add' }, diff: '' }] } });
    assert.equal(written.length, 3, 'declined patch emits no write callback');
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'fileChange', id: 'f3', status: 'completed', changes: [{ path: path.join(os.tmpdir(), 'ritemark-155-elsewhere', 'elsewhere.md'), kind: { type: 'add' }, diff: '' }] } });
    mock.emit('turn/completed', { threadId: 'thread-a', turn: { id: 'turn-f', status: 'completed', error: null } });
    assert.deepStrictEqual(
      completed?.filesModified,
      [at('Module 2.md'), at('new.md'), at('added.md')],
      `changed, not read: got ${JSON.stringify(completed)}`,
    );

    // The next turn starts from nothing.
    completed = null;
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-g' } });
    mock.emit('turn/completed', { threadId: 'thread-a', turn: { id: 'turn-g', status: 'completed', error: null } });
    assert.strictEqual(completed?.filesModified, undefined, 'a turn that changed nothing reports nothing');
    console.log('✓ Test 7c: Sprint 155 — completed file changes, not commands or reads');
  }

  // ── Test 7d: Pictures with ChatGPT — the turn reports the pictures its image tool made (the bundled app-server's
  // `imageGeneration` item, with the file it saved), never a failed one; the next turn starts from nothing.
  {
    const { runtime, mock } = makeRuntime(['thread-a']);
    let completed: { picturesMade?: unknown[]; pictureFailure?: string } | null = null;
    await openTurn(runtime, 'conv-a', { ...dummyConfig, onCodexComplete: (result) => { completed = result; } });
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-p' } });
    mock.emit('item/started', { threadId: 'thread-a', turnId: 'turn-p', item: { type: 'imageGeneration', id: 'ig1', status: 'inProgress' } });
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'imageGeneration', id: 'ig1', status: 'completed', revisedPrompt: 'a lake', savedPath: '/home/codex/generated_images/t/ig1.png', result: null } });
    mock.emit('turn/completed', { threadId: 'thread-a', turn: { id: 'turn-p', status: 'completed', error: null } });
    assert.deepStrictEqual(completed?.picturesMade, [{ savedPath: '/home/codex/generated_images/t/ig1.png' }]);
    assert.strictEqual(completed?.pictureFailure, undefined);

    completed = null;
    mock.emit('turn/started', { threadId: 'thread-a', turn: { id: 'turn-q' } });
    mock.emit('item/completed', { threadId: 'thread-a', item: { type: 'imageGeneration', id: 'ig2', status: 'failed', failure: { type: 'usageLimitExceeded', limitId: 'x', resetsAt: null }, savedPath: null } });
    mock.emit('turn/completed', { threadId: 'thread-a', turn: { id: 'turn-q', status: 'completed', error: null } });
    assert.strictEqual(completed?.picturesMade, undefined, 'a failed generation made no picture');
    assert.strictEqual(completed?.pictureFailure, 'usageLimitExceeded');
    console.log('✓ Test 7d: Pictures with ChatGPT — the image tool\'s saved picture, not a failed one');
  }

  // ── Test 8: B1 REGRESSION — switching approval mode in one conversation must
  // not reset another's thread. `_threadApprovalKey` and the browser-tools
  // state were adapter scalars, so chat B switching Auto→Ask (or toggling
  // browser control) nulled `_threadId` and silently destroyed chat A's entire
  // thread context. Highest-severity bug in the sprint.
  {
    const { runtime } = makeRuntime(['thread-a', 'thread-b', 'thread-b2']);
    const a = await openTurn(runtime, 'conv-a', { ...dummyConfig, codexApprovalPolicy: 'never' });
    const b = await openTurn(runtime, 'conv-b', { ...dummyConfig, codexApprovalPolicy: 'never' });
    assert.strictEqual(a.threadId, 'thread-a');
    assert.strictEqual(b.threadId, 'thread-b');

    // B switches Auto → Ask, which legitimately forces B's thread to be recreated.
    b.applyConfig({ ...dummyConfig, codexApprovalPolicy: 'untrusted' });
    await b.prompt({ prompt: 'now in ask mode' });
    assert.strictEqual(b.threadId, 'thread-b2', "B's own thread is recreated for the new approval mode");
    assert.strictEqual(a.threadId, 'thread-a', "A's thread MUST survive B's approval-mode switch");

    // Same for a change of B's tools (browser control turned on, a board opened).
    b.applyConfig({ ...dummyConfig, codexApprovalPolicy: 'untrusted', codexDynamicTools: [TOOL_A], onDynamicToolCall: async () => ({ text: '', success: true }) });
    await b.prompt({ prompt: 'with tools' });
    assert.strictEqual(a.threadId, 'thread-a', "A's thread MUST survive B's tool change");
    assert.strictEqual(a.getToolSetForThread(), '', "A's tools are its own");
    assert.notStrictEqual(b.getToolSetForThread(), '', "B's tools are its own");
    console.log('✓ Test 8: B1 — a conversation switching approval mode or tools cannot reset a sibling');
  }

  {
    const { runtime, mock } = makeRuntime(['thread-docs']);
    const events: AgentProgress[] = [];
    await openTurn(runtime, 'conv-docs', {
      ...dummyConfig,
      onProgress: (progress) => events.push(progress),
      codexDynamicTools: [{ ...TOOL_A, name: 'read_document' }],
      onDynamicToolCall: async () => ({ text: 'The file is locked.', success: true, reason: 'password' }),
    });
    mock.emit('item/started', {
      threadId: 'thread-docs', item: { type: 'commandExecution', id: 'shell', command: 'textutil "Ref.docx"' },
    });
    for (const [id, command, commandActions, kind, path] of [
      ['list', 'rg --files', [{ type: 'listFiles', path: null }], 'folder', '.'],
      ['search', 'rg pilot Reference', [{ type: 'search', path: 'Reference' }], 'folder', 'Reference'],
      ['read-command', 'cat "01 Brief/Engagement brief.docx"', [{ type: 'read', path: '01 Brief/Engagement brief.docx' }], 'read', '01 Brief/Engagement brief.docx'],
      ['find', 'find Reference -type f', [{ type: 'unknown' }], 'folder', 'Reference'],
      ['write', 'rg --files > files.txt', [{ type: 'listFiles', path: null }], 'shell', undefined],
      ['mixed', 'rg --files', [{ type: 'listFiles', path: null }, { type: 'unknown' }], 'shell', undefined],
      // Outside the project, a listing keeps its command row: a step's label never shows a path.
      ['outside', 'ls /etc', [{ type: 'listFiles', path: '/etc' }], 'shell', undefined],
      ['up', 'find ../other -type f', [{ type: 'unknown' }], 'shell', undefined],
    ] as const) {
      const item = { type: 'commandExecution', id, command, commandActions };
      mock.emit('item/started', { threadId: 'thread-docs', item });
      mock.emit('item/completed', { threadId: 'thread-docs', item: { ...item, status: 'completed' } });
      const steps = events.filter(({ step }) => step?.id === id).map(({ step }) => step);
      assert.deepEqual(steps.map((step) => [step?.kind, step?.path, step?.status]),
        [[kind, path, undefined], [kind, path, 'completed']]);
    }
    mock.emit('item/completed', {
      threadId: 'thread-docs', item: {
        type: 'commandExecution', id: 'legacy-list', command: 'rg --files', status: 'completed',
        parsed_cmd: [{ type: 'list_files', path: null }],
        aggregatedOutput: '01 Brief/Engagement brief.docx\nReference/Annual report.pdf',
      },
    });
    assert.deepEqual(events.at(-1)?.step?.listing, ['01 Brief/Engagement brief.docx', 'Reference/Annual report.pdf']);
    mock.emit('server-request', {
      id: 81, method: 'item/tool/call', params: {
        threadId: 'thread-docs', itemId: 'read', tool: 'read_document', arguments: { path: 'Reference/Locked.docx' },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(events.find(({ step }) => step?.id === 'shell')?.step?.command, 'textutil "Ref.docx"');
    const steps = events.flatMap(({ step }) => step?.id === 'read' ? [step] : []);
    assert.equal(steps[0].path, 'Reference/Locked.docx');
    assert.equal(steps[1].warning, 'it has a password');
    runtime.dispose();
  }

  // ── Test 8b: Sprint 130 W5 — Ritemark's dynamic tools: given at thread
  // start, a call routed to onDynamicToolCall, and a new tool set starts a
  // new thread (a thread keeps the tools it started with, P2).
  {
    const { runtime, mock } = makeRuntime(['thread-t1', 'thread-t2', 'thread-t3']);
    capturedThreadStarts.length = 0;
    toolResponses.length = 0;
    const seen: Array<{ name: string; args: Record<string, unknown> }> = [];
    const onDynamicToolCall = async (name: string, args: Record<string, unknown>) => {
      seen.push({ name, args });
      return { text: `ran ${name}`, success: true };
    };
    const session = await openTurn(runtime, 'conv-t', { ...dummyConfig, codexDynamicTools: [TOOL_A], onDynamicToolCall });
    assert.deepStrictEqual((capturedThreadStarts[0].dynamicTools as Array<{ name: string }>).map((tool) => tool.name), ['ritemark_board_list_cards']);
    mock.emit('server-request', { id: 41, method: 'item/tool/call', params: { threadId: 'thread-t1', tool: 'ritemark_board_list_cards', arguments: { stage: 'todo' } } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepStrictEqual(seen, [{ name: 'ritemark_board_list_cards', args: { stage: 'todo' } }]);
    assert.deepStrictEqual(toolResponses, [{ requestId: 41, text: 'ran ritemark_board_list_cards', success: true }]);

    // The same tools keep the thread; another tool set starts a new one.
    session.applyConfig({ ...dummyConfig, codexDynamicTools: [TOOL_A], onDynamicToolCall });
    await session.prompt({ prompt: 'same tools' });
    assert.strictEqual(session.threadId, 'thread-t1');
    session.applyConfig({ ...dummyConfig, codexDynamicTools: [TOOL_A, TOOL_B], onDynamicToolCall });
    await session.prompt({ prompt: 'more tools' });
    assert.strictEqual(session.threadId, 'thread-t2', 'a new tool set starts a new thread');
    assert.strictEqual((capturedThreadStarts[1].dynamicTools as unknown[]).length, 2);

    // Without the hook no tools are given, and a call is refused.
    session.applyConfig({ ...dummyConfig });
    await session.prompt({ prompt: 'no tools' });
    assert.strictEqual(session.threadId, 'thread-t3');
    assert.strictEqual(capturedThreadStarts[2].dynamicTools, undefined);
    toolResponses.length = 0;
    mock.emit('server-request', { id: 42, method: 'item/tool/call', params: { threadId: 'thread-t3', tool: 'ritemark_board_list_cards', arguments: {} } });
    assert.deepStrictEqual(toolResponses, [{ requestId: 42, text: 'Unknown dynamic tool: ritemark_board_list_cards', success: false }]);
    console.log('✓ Test 8b: W5 — dynamic tools at thread start, calls routed, a new tool set starts a new thread');
  }

  // ── Test 9: B4 — the app-server exiting fans out to EVERY conversation ──
  {
    const { runtime, mock } = makeRuntime(['thread-a', 'thread-b']);
    const exited: string[] = [];
    await openTurn(runtime, 'conv-a', { ...dummyConfig, onExit: () => exited.push('conv-a') });
    await openTurn(runtime, 'conv-b', { ...dummyConfig, onExit: () => exited.push('conv-b') });
    mock.emit('exit', undefined);
    assert.deepStrictEqual(exited.sort(), ['conv-a', 'conv-b'], 'exit must reach every conversation');
    console.log('✓ Test 9: B4 — exit fans out to all conversations');
  }

  await testCancelDeclinesOutstandingApprovals();

  // Native continuation binds the exact compatible thread, checkpoints it,
  // and marks dispatch accepted only after turn/start acknowledges the turn.
  {
    const { runtime } = makeRuntime(['must-not-start']);
    calls.length = 0;
    const states: string[] = [];
    const checkpoints: string[] = [];
    let accepted = 0;
    const compatibility = {
      runtimeId: 'codex' as const,
      scopeId: `ps1-${'a'.repeat(40)}`,
      runtimeVersion: '0.149.0',
      adapterContractVersion: 1,
      modelId: 'gpt-5.6-codex',
      compatibilityFingerprint: 'fingerprint',
    };
    const session = await openTurn(runtime, 'conv-resume', {
      ...dummyConfig,
      model: compatibility.modelId,
      continuation: {
        compatibility,
        descriptor: {
          descriptorVersion: 1,
          ...compatibility,
          nativeReference: 'thread-resume-me',
          coveredThroughEventId: 'assistant-final-1',
          capturedAt: '2026-08-23T10:00:00.000Z',
        },
      },
      onContinuationState: (state) => states.push(state.mode),
      onContinuationCheckpoint: (descriptor) => checkpoints.push(descriptor.nativeReference),
      onDispatchAccepted: () => { accepted += 1; },
    });
    assert.strictEqual(session.threadId, 'thread-resume-me');
    assert.ok(calls.includes('threadResume:thread-resume-me'));
    assert.ok(!calls.includes('threadStart'), 'compatible native resume does not create a replacement thread');
    assert.deepStrictEqual(states, ['pending', 'native-restored']);
    assert.deepStrictEqual(checkpoints, ['thread-resume-me']);
    assert.strictEqual(accepted, 1);
    console.log('✓ Test 11: compatible native thread resume checkpoints and accepts exactly once');
  }

  // ── Test 10: Sprint 101 — baseInstructions no longer REPLACED away ──
  {
    // When capability context is present, it IS the base (superset of the legacy
    // fallback). The old `extraSystemPrompt ?? CODEX_BASE_INSTRUCTIONS` could let
    // a browser-hint-only string wipe Ritemark-awareness; buildCodexBaseInstructions
    // makes the context the base instead.
    const context = 'RITEMARK CONTEXT\nYou are running inside Ritemark, a markdown editor.';
    assert.strictEqual(
      buildCodexBaseInstructions(context),
      context,
      'capability context becomes the base instructions',
    );
    // Absent/blank context falls back to the defensive default (still Ritemark-aware).
    const fallback = buildCodexBaseInstructions(undefined);
    assert.ok(/markdown editor/i.test(fallback), 'fallback keeps markdown-editor framing');
    assert.strictEqual(buildCodexBaseInstructions('   '), fallback, 'blank context uses the fallback');
    console.log('✓ Test 10: buildCodexBaseInstructions — context is the base, no silent replace');
  }

  // Codex 0.149.0 added `isBlocking` to request_user_input. Older system
  // runtimes omit it, so Ritemark tolerates both while preserving routing.
  {
    const { runtime, mock } = makeRuntime(['thread-question']);
    const received: Array<{ requestId: string | number; question: string }> = [];
    await openTurn(runtime, 'conv-question', {
      ...dummyConfig,
      onCodexQuestion: (requestId, questions) => {
        received.push({ requestId, question: questions[0]?.question ?? '' });
      },
    });
    mock.emit('server-request', {
      id: 149,
      method: 'item/tool/requestUserInput',
      params: {
        threadId: 'thread-question',
        turnId: 'turn-thread-question',
        itemId: 'item-question',
        isBlocking: true,
        questions: [{
          id: 'choice',
          header: 'Choice',
          question: 'Continue?',
          isOther: false,
          isSecret: false,
          options: null,
        }],
      },
    });
    assert.deepStrictEqual(received, [{ requestId: 149, question: 'Continue?' }]);
    console.log('✓ Test 13: Codex 0.149 request_user_input tolerates isBlocking');
  }

  // Sprint 112: effort is per turn/per conversation; plan mode keeps it and
  // Auto restores the thread's captured default after a manual override.
  {
    const { runtime } = makeRuntime(['thread-effort-a', 'thread-effort-b', 'thread-effort-c']);
    capturedTurnStarts.length = 0;
    const a = new CodexSession('conv-effort-a', dummyConfig, runtime);
    const b = new CodexSession('conv-effort-b', dummyConfig, runtime);
    const c = new CodexSession('conv-effort-c', dummyConfig, runtime);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._sessions.set('conv-effort-a', a);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._sessions.set('conv-effort-b', b);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._sessions.set('conv-effort-c', c);
    await a.prompt({ prompt: 'work deeply', thinkingEffort: 'high', thinkingEffortDefault: 'medium' });
    await b.prompt({ prompt: 'answer quickly', thinkingEffort: 'low', thinkingEffortDefault: 'medium' });
    await a.prompt({ prompt: 'back to default', thinkingEffort: 'auto', thinkingEffortDefault: 'medium' });
    await c.prompt({ prompt: 'plan deeply', mode: 'plan', thinkingEffort: 'high', thinkingEffortDefault: 'medium' });

    assert.equal(capturedTurnStarts[0]?.[5], 'high', 'manual effort reaches turn/start');
    assert.equal(capturedTurnStarts[1]?.[5], 'low', 'a sibling conversation keeps its own effort');
    assert.equal(capturedTurnStarts[2]?.[5], 'medium', 'Auto restores the captured provider default after a manual override');
    assert.equal((capturedTurnStarts[3]?.[4] as { settings?: { reasoning_effort?: string } })?.settings?.reasoning_effort, 'high', 'plan collaboration keeps the same effort');
    console.log('✓ Test 14: Codex effort is isolated, plan-safe, and Auto-restorable');
  }

  // Every effort advertised by the exact Codex pin must survive the adapter
  // unchanged; in particular xhigh and ultra must never be coerced to a neighbour.
  {
    const { runtime } = makeRuntime(['thread-effort-matrix']);
    capturedTurnStarts.length = 0;
    const session = new CodexSession('conv-effort-matrix', dummyConfig, runtime);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._sessions.set('conv-effort-matrix', session);
    const advertised = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
    for (const effort of advertised) {
      await session.prompt({ prompt: `Use ${effort}`, thinkingEffort: effort, thinkingEffortDefault: 'medium' });
    }
    assert.deepStrictEqual(capturedTurnStarts.map((args) => args[5]), advertised);
    console.log('✓ Test 15: every advertised Codex effort reaches turn/start unchanged');
  }

  // ── 17 November: a deck's current slide reaches Codex's turn after the active file; a Text document has none ──
  {
    const { runtime } = makeRuntime(['thread-slide']);
    capturedTurnStarts.length = 0;
    const session = new CodexSession('conv-slide', dummyConfig, runtime);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (runtime as any)._sessions.set('conv-slide', session);
    await session.prompt({ prompt: 'fix this slide', activeFile: { path: 'Training.deck.md', slide: { deck: 'Training', count: 13, slides: [{ number: 5, id: 'k3f9', title: 'Agenda' }] } } });
    await session.prompt({ prompt: 'fix this', activeFile: { path: 'notes.md' } });
    const [deckTurn, textTurn] = capturedTurnStarts.map((args) => String(args[1]));
    assert.ok(deckTurn.startsWith("[Currently editing: Training.deck.md]\n[Current slide: The person is on slide 5 of 13 (\"Agenda\", id k3f9) in \"Training\".]\n\n"), deckTurn);
    assert.ok(deckTurn.trimEnd().endsWith('fix this slide'));
    assert.ok(!textTurn.includes('[Current slide'), 'a Text document has no slide line');
    assert.ok(textTurn.startsWith('[Currently editing: notes.md]\n\n'), textTurn);
    console.log('✓ Test 15b: Codex gets the deck\'s current slide, a Text document none');
  }

  // ── Test 16: the welcome's ChatGPT check tells a sign-in failure from a network one (Sprint 133) ──
  {
    for (const message of ['HTTP 401 Unauthorized', 'Your access token could not be refreshed', 'token expired', 'Please log in again', 'You are signed out']) {
      assert.equal(isCodexSignInFailure(message), true, message);
    }
    for (const message of ['connect ECONNREFUSED 127.0.0.1:443', 'getaddrinfo ENOTFOUND chatgpt.com', 'request timed out', 'HTTP 503 Service Unavailable', 'Unexpected token < in JSON at position 0']) {
      assert.equal(isCodexSignInFailure(message), false, message);
    }
    console.log('✓ Test 16: a sign-in failure is told from a network failure');
  }

  // ── Test 17: Sprint 143 (#544, R3a) — Codex's wait to try again reaches its own turn, with its length.
  {
    const { runtime, mock } = makeRuntime(['thread-a', 'thread-b']);
    const retriesA: unknown[] = [];
    const retriesB: unknown[] = [];
    await openTurn(runtime, 'conv-a', { ...dummyConfig, onRuntimeRetry: (retry) => retriesA.push(retry) });
    await openTurn(runtime, 'conv-b', { ...dummyConfig, onRuntimeRetry: (retry) => retriesB.push(retry) });
    // The notification the app-server sent against the local 429 endpoint (research/reproductions.md).
    const notice = (threadId: string, turnId: string, n: number) => ({
      error: { message: `Reconnecting... ${n}/5`, codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 429 } }, additionalDetails: 'exceeded retry limit, last status: 429 Too Many Requests' },
      willRetry: true,
      threadId,
      turnId,
    });
    // The log line came first (the usual order): the wait goes with the notification.
    const now = Date.now();
    mock.emit(CODEX_RETRY_WAIT_EVENT, { attempt: 1, of: 5, delayMs: 419_000, turnId: 'turn-a1', at: now });
    mock.emit(CODEX_ERROR_EVENT, notice('thread-a', 'turn-a1', 1));
    assert.deepStrictEqual(retriesA, [{ attempt: 1, of: 5, busy: true, retryAt: now + 419_000 }]);
    assert.deepStrictEqual(retriesB, [], 'only the turn it belongs to hears of it');
    // The notification came first: the line that follows completes it.
    mock.emit(CODEX_ERROR_EVENT, notice('thread-b', 'turn-b1', 2));
    assert.deepStrictEqual(retriesB, [{ attempt: 2, of: 5, busy: true }], 'told at once, without the length');
    mock.emit(CODEX_RETRY_WAIT_EVENT, { attempt: 2, of: 5, delayMs: 60_000, turnId: 'turn-b1', at: now });
    assert.deepStrictEqual(retriesB[1], { attempt: 2, of: 5, busy: true, retryAt: now + 60_000 }, 'then again with the length');
    // The turn's own failure (`willRetry: false`) is turn/completed's, not a retry.
    mock.emit(CODEX_ERROR_EVENT, { ...notice('thread-a', 'turn-a1', 5), willRetry: false });
    assert.strictEqual(retriesA.length, 1);
    console.log('✓ Test 17: Codex retries reach their own turn, with the wait from the log');
  }

  // ── Test 18: Sprint 143 (#544, the PR's review) — two chats retrying together don't swap their waits.
  {
    const { runtime, mock } = makeRuntime(['thread-c', 'thread-d']);
    const retriesC: Array<{ retryAt?: number }> = [];
    const retriesD: Array<{ retryAt?: number }> = [];
    await openTurn(runtime, 'conv-c', { ...dummyConfig, onRuntimeRetry: (retry) => retriesC.push(retry) });
    await openTurn(runtime, 'conv-d', { ...dummyConfig, onRuntimeRetry: (retry) => retriesD.push(retry) });
    const notice = (threadId: string, turnId: string) => ({
      error: { message: 'Reconnecting... 1/5', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 429 } } },
      willRetry: true,
      threadId,
      turnId,
    });
    const now = Date.now();
    // Both notifications first, then the lines in the other order, all within the pairing window.
    mock.emit(CODEX_ERROR_EVENT, notice('thread-c', 'turn-c1'));
    mock.emit(CODEX_ERROR_EVENT, notice('thread-d', 'turn-d1'));
    mock.emit(CODEX_RETRY_WAIT_EVENT, { attempt: 1, of: 5, delayMs: 60_000, turnId: 'turn-d1', at: now });
    mock.emit(CODEX_RETRY_WAIT_EVENT, { attempt: 1, of: 5, delayMs: 419_000, turnId: 'turn-c1', at: now });
    assert.strictEqual(retriesC.length, 2);
    assert.strictEqual(retriesD.length, 2);
    assert.strictEqual(retriesC[1].retryAt, now + 419_000, "C gets C's wait");
    assert.strictEqual(retriesD[1].retryAt, now + 60_000, "D gets D's wait");
    console.log("✓ Test 18: two chats retrying together keep their own waits");
  }

  // ── Test 19: Sprint 143 (#544, the PR's review) — the app-server reads stderr by whole lines.
  {
    const server = new CodexAppServer();
    const waits: Array<{ delayMs: number; turnId?: string }> = [];
    server.on(CODEX_RETRY_WAIT_EVENT, (wait: { delayMs: number; turnId?: string }) => waits.push(wait));
    const originalError = console.error;
    console.error = () => {};
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const s = server as any;
      // The retry line split across two chunks, with another line before it in the first.
      s.handleStderr('\u001b[33m WARN\u001b[0m codex_core::responses_retry: stream disconnected - retrying sampling req');
      assert.strictEqual(waits.length, 0, 'half a line is not read yet');
      s.handleStderr('uest (1/5 in 418.99s)... turn_id=turn-x1 retries=1\nERROR codex_core: something else\n');
      assert.deepStrictEqual(waits.map((w) => [w.delayMs, w.turnId]), [[418_990, 'turn-x1']], 'the whole line is read once');
      assert.strictEqual(s.lastStderrMessage, 'ERROR codex_core: something else', "the chunk's other line is kept too");
      // A chunk with the retry line and another line: neither is dropped.
      s.handleStderr('ERROR first\nretrying sampling request (2/5 in 60s) turn_id=turn-x2\n');
      assert.deepStrictEqual(waits.map((w) => w.turnId), ['turn-x1', 'turn-x2']);
      assert.strictEqual(s.lastStderrMessage, 'ERROR first');
    } finally {
      console.error = originalError;
    }
    console.log('✓ Test 19: stderr is read by whole lines, every line');
  }

  // ── Test 20 (Sprint 156, #694): a sign-in's poll listener survives a later startLoginPolling ──
  // The AI sheet's `login-started` listener restarts the poll with its own callback. That used to drop the first
  // caller's (the welcome's and Home's ChatGPT sign-in): Home never settled, and the welcome's timeout never came.
  {
    const { mock } = await import('node:test');
    mock.timers.enable({ apis: ['setInterval'] });
    try {
      const rt = new CodexRuntime();
      let ready = false;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (rt as any).getCodexSidebarStatus = async () => ({ state: ready ? 'ready' : rt.isLoginInProgress() ? 'auth-in-progress' : 'needs-auth' });
      const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve)); };
      const tick = async () => { mock.timers.tick(2000); await flush(); };

      const first: string[] = [];
      const sheet: string[] = [];
      const caller: string[] = [];
      const ends: string[] = [];
      rt.setLoginInProgress(true);
      rt.startLoginPolling((status) => first.push(status.state));
      rt.listenToLoginPoll((status) => caller.push(status.state), (end) => ends.push(end));
      rt.startLoginPolling((status) => sheet.push(status.state)); // the sheet's restart
      await tick();
      assert.deepStrictEqual(first, [], 'the replaced callback hears nothing more, as before');
      assert.deepStrictEqual(sheet, ['auth-in-progress'], "the sheet's own callback is unchanged");
      assert.deepStrictEqual(caller, ['auth-in-progress'], 'the listener hears the restarted poll');
      ready = true;
      await tick();
      assert.deepStrictEqual(caller, ['auth-in-progress', 'ready'], 'and the sign-in that finished');
      assert.deepStrictEqual(ends, ['ready'], 'and how the poll ended');
      await tick();
      assert.deepStrictEqual(caller, ['auth-in-progress', 'ready'], 'the poll stopped at ready, and its listener with it');

      // The give-up after 60 polls reaches a listener through a restart too (the welcome's timeout line)
      ready = false;
      const late: string[] = [];
      const lateEnds: string[] = [];
      rt.setLoginInProgress(true);
      rt.startLoginPolling(() => {});
      rt.listenToLoginPoll((status) => late.push(status.state), (end) => lateEnds.push(end));
      rt.startLoginPolling(() => {});
      for (let i = 0; i < 60; i++) await tick();
      assert.strictEqual(late.length, 61, 'each poll, then the last status');
      assert.strictEqual(late[late.length - 1], 'needs-auth', 'the give-up is heard');
      assert.deepStrictEqual(lateEnds, ['gave-up'], 'as the give-up');

      // Round 2 (N6, P2): a poll stopped, not restarted, tells its listeners how: a failed login, or a stop
      const stopped: string[] = [];
      rt.startLoginPolling(() => {});
      rt.listenToLoginPoll(() => {}, (end) => stopped.push(end));
      rt.stopLoginPolling('failed'); // loginComplete with success false
      rt.startLoginPolling(() => {});
      rt.listenToLoginPoll(() => {}, (end) => stopped.push(end));
      rt.stopLoginPolling(); // Cancel, a sign-out
      rt.stopLoginPolling('failed');
      assert.deepStrictEqual(stopped, ['failed', 'stopped'], 'each listener hears its poll\'s end once');

      // A stopped poll (Cancel, a finished login, a sign-out) drops its listeners
      const gone: string[] = [];
      rt.setLoginInProgress(true);
      rt.startLoginPolling(() => {});
      rt.listenToLoginPoll((status) => gone.push(status.state));
      rt.stopLoginPolling();
      rt.startLoginPolling(() => {});
      await tick();
      assert.deepStrictEqual(gone, [], 'a cancelled sign-in hears nothing more');
      rt.stopLoginPolling();
    } finally {
      mock.timers.reset();
    }
    console.log('✓ Test 20: a sign-in\'s poll listener survives the sheet\'s restart, hears ready and the give-up');
  }

  // ── Test 21 (Sprint 160, #696): a second sign-in joins the running one and gets the same page ──
  // The welcome, Home and the AI's sheet each called `beginLogin`, and each call asked Codex for another login.
  {
    const rt = new CodexRuntime();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = rt as any;
    r._ensureAppServer(); // a real app-server object and CodexAuth, wired as in use; nothing is spawned until a request
    const starts: Array<(url: string) => void> = [];
    r._auth.startLogin = () => new Promise<{ loginId: string; authUrl: string }>((resolve) => {
      const n = starts.length + 1;
      starts.push(() => resolve({ loginId: `login-${n}`, authUrl: `https://auth.example/login-${n}` }));
    });
    const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve)); };

    // Two presses while Codex is still answering the first: one login, one page
    rt.setLoginInProgress(true);
    const first = rt.beginLogin();
    const second = rt.beginLogin();
    assert.strictEqual(starts.length, 1, 'the second call joins the login the first started');
    assert.strictEqual(rt.signInPage(), null, 'no page before Codex gives it');
    starts[0]('');
    assert.deepStrictEqual(await Promise.all([first, second]), ['https://auth.example/login-1', 'https://auth.example/login-1'], 'both get the same page');
    await flush();
    assert.strictEqual(rt.signInPage(), 'https://auth.example/login-1', 'the page is kept for "Open the page again"');
    // A third caller later (Home after the sheet) gets it at once
    assert.strictEqual(await rt.beginLogin(), 'https://auth.example/login-1', 'a later caller gets the same page');
    assert.strictEqual(starts.length, 1, 'still one login');

    // Codex says the login ended (here without success): the next press starts a new login
    r._auth.emit('loginComplete', { success: false });
    assert.strictEqual(rt.signInPage(), null, 'an ended login has no page');
    const third = rt.beginLogin();
    assert.strictEqual(starts.length, 2, 'a new login starts after the first ends');
    starts[1]('');
    assert.strictEqual(await third, 'https://auth.example/login-2', 'with its own page');

    // Cancel (the sheet's, Home's, the welcome's: setLoginInProgress(false)) ends it too
    rt.setLoginInProgress(false);
    assert.strictEqual(rt.signInPage(), null, 'a cancelled login has no page');
    const fourth = rt.beginLogin();
    assert.strictEqual(starts.length, 3, 'a press after Cancel starts a new login');
    starts[2]('');
    await fourth;

    // A login that couldn't start is not kept: the next press tries again
    r._auth.emit('loginComplete', { success: true });
    r._auth.startLogin = () => Promise.reject(new Error('could not start'));
    await assert.rejects(rt.beginLogin(), /could not start/);
    await flush();
    let restarted = 0;
    r._auth.startLogin = async () => { restarted += 1; return { loginId: 'login-5', authUrl: 'https://auth.example/login-5' }; };
    assert.strictEqual(await rt.beginLogin(), 'https://auth.example/login-5', 'a failed start is not joined');
    assert.strictEqual(restarted, 1);

    // An app-server that exited takes its login with it: the new one never hands out the old page
    assert.strictEqual(rt.signInPage(), 'https://auth.example/login-5');
    r._appServer.emit('exit', 1);
    assert.strictEqual(rt.signInPage(), null, 'the exited app-server took its login with it');
    r._ensureAppServer();
    r._auth.startLogin = async () => ({ loginId: 'login-6', authUrl: 'https://auth.example/login-6' });
    assert.strictEqual(await rt.beginLogin(), 'https://auth.example/login-6', 'the new app-server starts its own login');
    rt.stopLoginServer();
    assert.strictEqual(rt.signInPage(), null, 'a stopped app-server took its login with it');
    rt.dispose();
    console.log('✓ Test 21: a second sign-in joins the running one and gets its page; a new one starts after it ends');
  }

  // Run the no-key case before loading the synthetic vault key into the activation snapshot.
  const tempRoot = fs.realpathSync(os.tmpdir());
  const temp = fs.mkdtempSync(path.join(tempRoot, 'codex-test-'));
  const run = path.join(temp, 'rm-reading-chatgpt.A1b2');
  const home = path.join(run, 'codex');
  const claudeHome = path.join(run, 'claude');
  const realHome = path.join(temp, '.codex');
  for (const dir of [home, claudeHome, realHome]) fs.mkdirSync(dir, { recursive: true });
  const key = 'sk-synthetic-ritemark-test-0309';
  const oldEnv = process.env;
  const log = console.error;
  const output: unknown[] = [];
  try {
    process.env = { ...oldEnv, TMPDIR: temp, CODEX_HOME: home, CLAUDE_CONFIG_DIR: claudeHome, RITEMARK_BUILD_CHANNEL: 'test' };
    console.error = (...args: unknown[]) => { output.push(args); };
    async function initialize(account: unknown = null, failLogin = false,
      server = new CodexAppServer({ trace: (...args) => { output.push(args); } }),
    ) {
      const requests: Array<{ id?: number; method: string; params?: unknown }> = [];
      server.on('progress', (event) => output.push(event));
      server.on('notification', (event) => output.push(event));
      const internals = server as any;
      const manager = internals.manager;
      manager.ensureRunning = async () => {};
      manager.send = (line: string) => {
        const request = JSON.parse(line);
        requests.push(request);
        if (request.id === undefined) return;
        const login = request.method === 'account/login/start';
        if (login && failLogin) {
          internals.handleStderr('rejected ' + key.slice(0, 10));
          internals.handleStderr(key.slice(10) + '\n');
          internals.handleStdout(JSON.stringify({ method: 'progress', params: { message: key } }) + '\n');
          const echoed = JSON.stringify({ id: request.id, error: { message: key } }) + '\n';
          internals.handleStdout(echoed.slice(0, 45));
          internals.handleStdout(echoed.slice(45));
          return;
        }
        const result = login ? { type: 'apiKey' } : request.method === 'account/read' ? { account } : {};
        internals.handleStdout(JSON.stringify({ id: request.id, result }) + '\n');
      };
      await Promise.all([server.ensureInitialized(), server.ensureInitialized()]);
      return { requests, args: manager.buildAppServerArgs('codex-app-server') };
    }
    assert.ok(!(await initialize()).requests.some(({ method }) => method === 'account/login/start'));
    process.env.RITEMARK_TEST_KEY_OPENAI = key;
    snapshotTestKeys();
    assert.strictEqual(process.env.RITEMARK_TEST_KEY_OPENAI, undefined);
    process.env.RITEMARK_BUILD_CHANNEL = 'production';
    assert.ok(!(await initialize()).requests.some(({ method }) => method === 'account/login/start'));
    process.env.RITEMARK_BUILD_CHANNEL = 'test';
    for (const profile of [path.join(os.homedir(), '.codex'), path.join(os.homedir(), '.codex-dev')]) {
      process.env.CODEX_HOME = profile;
      assert.ok(!(await initialize()).requests.some(({ method }) => method === 'account/login/start'));
    }
    process.env.CODEX_HOME = home;
    fs.rmdirSync(home);
    fs.symlinkSync(realHome, home, 'dir');
    assert.ok(!(await initialize()).requests.some(({ method }) => method === 'account/login/start'));
    fs.unlinkSync(home);
    fs.mkdirSync(home);
    assert.ok(!(await initialize({ type: 'chatgpt' })).requests.some(({ method }) => method === 'account/login/start'));
    const runtime = new CodexRuntime();
    const r = runtime as any;
    r._ensureAppServer();
    const server = r._appServer as InstanceType<typeof CodexAppServer>;
    let disposals = 0;
    (server as any).manager.dispose = () => { disposals++; };
    const reasons: string[] = [];
    const { onCodexStatusInvalidated } = require('./codexStatusEvents') as typeof import('./codexStatusEvents');
    const unsubscribe = onCodexStatusInvalidated(({ reason }) => {
      reasons.push(reason);
      if (reason === 'login-finished') runtime.dispose();
    });
    const notify = async (loginId: string | null) => {
      (server as any).handleStdout(JSON.stringify({
        method: 'account/login/completed', params: { loginId, success: true, error: null },
      }) + '\n');
      await new Promise<void>((resolve) => setImmediate(resolve));
    };
    try {
      const { requests, args } = await initialize(null, false, server);
      assert.deepStrictEqual(requests.map(({ method }) => method), [
        'initialize', 'initialized', 'account/read', 'account/login/start',
      ]);
      assert.ok(JSON.stringify(requests.at(-1)?.params) === JSON.stringify({ type: 'apiKey', apiKey: key }));
      assert.strictEqual(JSON.stringify(requests).split(key).length, 2);
      assert.deepStrictEqual(args, ['-c', 'cli_auth_credentials_store=ephemeral']);
      await notify(null);
      assert.strictEqual(disposals, 0);
      assert.ok(!reasons.includes('login-finished'));

      (server as any).handleStdout(JSON.stringify({
        method: 'account/updated', params: { authMode: 'apikey' },
      }) + '\n');
      assert.deepStrictEqual(reasons, ['status-refresh']);

      await notify('browser-login');
      assert.strictEqual(reasons.filter((reason) => reason === 'login-finished').length, 1);
      assert.strictEqual(disposals, 1);
    } finally {
      unsubscribe();
    }
    await initialize(null, true);
    assert.ok(output.some((event) => JSON.stringify(event) === '{"message":"[test key]"}'));
    assert.ok(!JSON.stringify(output).includes(key));
  } finally {
    process.env = oldEnv;
    console.error = log;
    fs.rmSync(temp, { recursive: true, force: true });
  }
  console.log('✓ Test 22: isolated vault sign-in guards, RPC and redaction');
  // ── Test 23: Sprint 181 review: an out-of-order answer is returned but never noted as current ──
  {
    const rt = new CodexRuntime();
    const status = (state: 'ready' | 'needs-auth') => ({
      enabled: true, state, version: null, authMethod: state === 'ready' ? 'chatgpt' as const : null, email: null,
      plan: null, error: null, diagnostics: [], repairCommand: null, binaryPath: null, compatibility: null,
    });
    const pending: Array<(value: ReturnType<typeof status>) => void> = [];
    (rt as any)._readCodexSidebarStatus = () => new Promise((resolve) => pending.push(resolve));
    const heard: string[] = [];
    const off = rt.onDidChangeReadiness((answer) => heard.push(answer.state));
    const slow = rt.readiness();
    const fast = rt.readiness();
    pending[1](status('needs-auth')); // the later read answers first: signed out
    assert.strictEqual((await fast).state, 'needs-auth');
    pending[0](status('ready')); // the earlier read's stale answer lands last
    assert.strictEqual((await slow).state, 'ready', 'its own caller still gets the answer it asked for');
    assert.deepStrictEqual(heard, ['needs-auth'], 'the stale answer was announced');
    assert.strictEqual(rt.lastReadiness()?.state, 'needs-auth', 'the stale answer became the last one');
    off();
    rt.dispose();
  }
  console.log('✓ Test 23: an out-of-order ChatGPT answer is never noted as current');
  // ── Test 24: Sprint 181 PR 2 (review minor): a lone read that started before a sign-out isn't noted ──
  {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { emitCodexStatusInvalidated } = require('./codexStatusEvents') as typeof import('./codexStatusEvents');
    const rt = new CodexRuntime();
    const ready = {
      enabled: true, state: 'ready' as const, version: null, authMethod: 'chatgpt' as const, email: null,
      plan: null, error: null, diagnostics: [], repairCommand: null, binaryPath: null, compatibility: null,
    };
    let answer: ((value: typeof ready) => void) | undefined;
    (rt as any)._readCodexSidebarStatus = () => new Promise((resolve) => { answer = resolve; });
    const read = rt.readiness();
    emitCodexStatusInvalidated('logout'); // the sign-out while the read runs
    answer!(ready);
    assert.strictEqual((await read).state, 'ready', 'its own caller still gets its answer');
    assert.strictEqual(rt.lastReadiness(), null, 'a read that started before the sign-out was noted as current');
    rt.dispose();
  }
  console.log('✓ Test 24: a ChatGPT read overtaken by a sign-out is never noted as current');
  // A poll or hub read can observe the new account before its login notification.
  {
    const { onCodexStatusInvalidated } = require('./codexStatusEvents') as typeof import('./codexStatusEvents');
    const rt = new CodexRuntime();
    const runtime = rt as any;
    runtime._ensureAppServer();
    const auth = runtime._auth;
    auth.startLogin = async () => ({ loginId: 'test-login', authUrl: 'https://example.test/sign-in' });
    await rt.beginLogin();
    let restarts = 0;
    const offStatus = onCodexStatusInvalidated(({ reason }) => {
      if (reason === 'login-finished') restarts++;
    });
    const heard: string[] = [];
    const offReadiness = rt.onDidChangeReadiness(({ state }) => heard.push(state));
    try {
      assert.equal(rt.completePendingBrowserLogin(), true);
      auth.emit('loginComplete', { success: true }); // arrives during session release
      assert.equal(restarts, 1, 'login completion is reported once');
      rt.resetConnection();
      auth.emit('loginComplete', { success: true }); // arrives from the disposed connection
      assert.equal(restarts, 1, 'the retired connection cannot trigger another restart');
      runtime._readCodexSidebarStatus = async () => ({ state: 'ready', authMethod: 'chatgpt' });
      assert.equal((await rt.readiness()).usable, true);
      assert.deepEqual(heard, ['ready'], 'the hub still hears the new connection');
    } finally {
      offStatus();
      offReadiness();
      rt.dispose();
    }
  }
  console.log('✓ Test 25: ChatGPT restarts once and keeps readiness listeners');

  {
    const { mock } = await import('node:test');
    mock.timers.enable({ apis: ['setInterval'] });
    const rt = new CodexRuntime();
    const runtime = rt as any;
    runtime._ensureAppServer();
    runtime._auth.startLogin = async () => ({ loginId: 'test-login', authUrl: 'https://example.test/sign-in' });
    runtime._readCodexSidebarStatus = async () => ({ state: 'ready', authMethod: 'chatgpt' });
    try {
      await rt.beginLogin(true);
      const heard: string[] = [];
      rt.startLoginPolling(() => {});
      rt.listenToLoginPoll(({ state }) => heard.push(state), (end) => heard.push(end));
      mock.timers.tick(CODEX_LOGIN_POLL_MS);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.deepEqual(heard, [], 'the account already in use does not finish the browser sign-in');
      assert.equal(rt.completePendingBrowserLogin(), false);
      assert.equal(rt.signInPage(), 'https://example.test/sign-in');
      runtime._auth.emit('loginComplete', { success: true });
      assert.deepEqual(heard, ['ready'], 'the new browser sign-in completes from Codex’s notification');
    } finally {
      rt.dispose();
      mock.timers.reset();
    }
  }
  console.log('✓ Test 26: switching ChatGPT accounts waits for the browser login');
  console.log('\nAll 26 CodexRuntime tests passed!');
}

run().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
