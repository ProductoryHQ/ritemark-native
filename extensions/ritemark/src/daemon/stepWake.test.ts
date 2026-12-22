/**
 * Sprint 194 R3–R6: a woken step (scenarios S6–S12). The one-write rule, the run with a fake AI, the caps, late
 * steps, and the steps that wait for the person. Run: npx tsx src/daemon/stepWake.test.ts
 */
import assert from 'node:assert/strict';
import Module from 'node:module';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// BrowserActionTools imports vscode; nothing here reaches the workbench.
const moduleAny = Module as unknown as { _load: (request: string, parent: unknown, isMain?: boolean) => unknown };
const originalLoad = moduleAny._load.bind(Module);
moduleAny._load = (request: string, parent: unknown, isMain?: boolean): unknown =>
  request === 'vscode'
    ? {
      commands: { executeCommand: async () => undefined },
      EventEmitter: class { event = () => ({ dispose() {} }); fire() {} dispose() {} },
      workspace: { getConfiguration: () => ({ get: (_k: string, d?: unknown) => d }), onDidChangeConfiguration: () => ({ dispose() {} }) },
    }
    : originalLoad(request, parent, isMain);

/* eslint-disable @typescript-eslint/no-require-imports */
const { checkStepWrite, codexPatchTargets, draftPathFor, ensureDraftsDir, sha256OfFile } = require('./stepWrite') as typeof import('./stepWrite');
const { STEP_CAP_PER_PROJECT, STEP_CAP_PER_ROLE, stepCapReached, stepTaskId } = require('./stepRun') as typeof import('./stepRun');
const { runStep } = require('./handlers/StepRunHandler') as typeof import('./handlers/StepRunHandler');
const { StepScheduler } = require('./StepScheduler') as typeof import('./StepScheduler');
const { bookStep, listRoleSteps, takeWaitingSteps } = require('../roles/roleSteps') as typeof import('../roles/roleSteps');
const { isUnderRoles } = require('./Scheduler') as typeof import('./Scheduler');
/* eslint-enable @typescript-eslint/no-require-imports */
import type { AgentRuntime, RuntimeSessionConfig, UnifiedApprovalRequest } from '../runtime/AgentRuntime';
import type { StepRunDeps } from './handlers/StepRunHandler';
import type { TaskResult } from './ScheduledTask';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rm-wake-')));
const project = (name: string) => {
  const p = path.join(tmp, name);
  fs.mkdirSync(path.join(p, '.agents', 'roles', 'writer'), { recursive: true });
  fs.writeFileSync(path.join(p, '.agents', 'roles', 'writer', 'role.md'), '---\nname: Writer\nrunsOn:\n  runtime: claude-code\n---\nWrites.\n');
  return p;
};
const wednesday = new Date(2026, 11, 16, 10, 0);
const friday = new Date(2026, 11, 18, 9, 1);
const write = (filePath: string): UnifiedApprovalRequest => ({ requestId: 'r', agentId: 'claude-code', kind: 'file-write', filePath });

/** A fake AI: each step of `script` is an approval it asks for; an approved write writes `text` to that file. */
let lastConfig: RuntimeSessionConfig | undefined;
let lastPrompt: string | undefined;
function fakeDeps(script: Array<{ req: UnifiedApprovalRequest; text?: string } | { drop: string }>, seen: { approved: string[]; refused: string[]; recorded: string[] }): StepRunDeps {
  return {
    createRuntime: () => ({
      readiness: async () => ({ usable: true, state: 'ready', detail: null, how: 'plan' }),
      createSession: async (_id: string, config: RuntimeSessionConfig) => {
        lastConfig = config;
        const pending = new Map<string, { file?: string; text?: string }>();
        const session = {
          prompt: async (input?: { prompt?: string }) => {
            lastPrompt = input?.prompt;
            config.onDispatchAccepted?.();
            for (const [i, item] of script.entries()) {
              if ('drop' in item) { config.browserPage!.stepRun!.dropped = item.drop; continue; }
              const id = `r${i}`;
              pending.set(id, { file: item.req.filePath ?? item.req.filePaths?.[0], text: item.text });
              config.onApprovalRequest({ ...item.req, requestId: id });
              await new Promise<void>((resolve) => setImmediate(resolve));
            }
            config.onComplete?.({ text: 'done' } as never);
          },
          respondToApproval: (id: string, approved: boolean) => {
            const p = pending.get(id)!;
            if (approved) {
              seen.approved.push(p.file ?? '');
              if (p.file && p.text !== undefined) {
                fs.writeFileSync(path.isAbsolute(p.file) ? p.file : path.join(config.workspacePath!, p.file), p.text);
                config.onFileWritten?.(p.file);
              }
            } else seen.refused.push(p.file ?? '');
          },
          cancel: async () => undefined,
          dispose: () => undefined,
        };
        return session as never;
      },
      dispose: () => undefined,
    }) as unknown as AgentRuntime,
    role: () => ({ ok: true, name: 'Writer', context: 'You are Writer.' }),
    select: () => ({ modelId: null, thinkingEffort: 'auto' }),
    groups: () => [],
    injector: { claudeMcpServers: async () => undefined, claudeAllowedTools: () => [] } as never,
    recordDraft: async (cardId, rel, _runtime, line) => { seen.recorded.push(`${cardId}|${rel}|${line}`); },
    now: () => friday,
  };
}

/** Phone cases reuse the step fake runtime and its approvals. */
async function phoneCases(): Promise<void> {
  const { runPhoneTurn } = await import('./handlers/StepRunHandler');
  const { createBoardToolGroup, createRolesToolGroup, runTool } = await import('../runtime/ritemarkTools');
  const { setRoleMessagePoster } = await import('../roles/writesFirst');
  const { RitemarkToolsInjector } = await import('../runtime/RitemarkToolsInjector');
  const workspace = project('phone');
  const state = new Map<string, unknown>();
  const records: TaskResult[] = [];
  const seen = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
  const prompts: string[] = [];
  const queued: Array<{ ids: number[]; result: import('./handlers/StepRunHandler').PhoneTurnResult }> = [];
  let posts = 0;
  setRoleMessagePoster(async () => { posts++; return true; });
  const message = (updateId: number, text = `Message ${updateId}`, forwarded = false) => ({ updateId, text, forwarded, receivedAt: friday.getTime() + updateId });
  const phoneDeps = (script: Parameters<typeof fakeDeps>[0] = [], before?: (config: RuntimeSessionConfig) => Promise<void>): import('./handlers/StepRunHandler').PhoneRunDeps => {
    const base = fakeDeps(script, seen);
    return {
      ...base,
      role: () => ({ ok: true, name: 'Writer', context: 'You are Writer.', runsOn: { runtime: 'claude-code' } }),
      memory: { get: <T>(key: string, fallback?: T) => (state.get(key) ?? fallback) as T | undefined, update: async (key, value) => { state.set(key, value); } },
      recordRun: async (result) => { records.push(result); },
      onQueuedResult: async (messages, result) => { queued.push({ ids: messages.map((m) => m.updateId), result }); },
      createRuntime: (runtimeId) => {
        const rt = base.createRuntime(runtimeId);
        return {
          ...rt,
          createSession: async (id, config) => {
            const session = await rt.createSession(id, config);
            const prompt = session.prompt.bind(session);
            session.prompt = async (input) => {
              prompts.push(input.prompt);
              await before?.(config);
              return prompt(input);
            };
            return session;
          },
        };
      },
    };
  };
  const run = (updateId: number, deps = phoneDeps(), roleId = 'writer') => runPhoneTurn({ workspace, roleId, messages: [message(updateId)], deps });
  const draft = '.agents/drafts/phone-writer-2026-12-18.md';
  try {
    // The production phone recorder leaves scheduled-agent consent and Toolbox history alone.
    const { createPhoneRunDeps } = await import('./stepHost');
    const { DaemonResultStore } = await import('./DaemonResultStore');
    const { getConsentState } = await import('./workspaceConsent');
    const memory = phoneDeps().memory;
    const store = new DaemonResultStore(memory as never);
    const production = createPhoneRunDeps({ memory, store, onRunsChanged: () => assert.fail('Phone run changed scheduled history') }, async () => undefined);
    assert.equal(getConsentState(memory, store), 'undecided');
    assert.deepEqual(await run(0, { ...phoneDeps([{ req: write('elsewhere.md'), text: 'blocked' }]), recordRun: production.recordRun }), { kind: 'answer', text: 'done' });
    assert.equal(getConsentState(memory, store), 'undecided');
    assert.deepEqual(store.getAllRuns(), []);
    assert.deepEqual(await store.getAll('phone:writer:0'), []);
    assert.deepEqual(state.get('ritemark.phone.runs'), [{ taskId: 'phone:writer:0', role: 'writer', startedAt: friday.toISOString(), finishedAt: friday.toISOString(), outcome: 'blocked' }]);
    // The bounded metadata history never stores a refused target or message.
    for (let i = 1; i <= 50; i++) await production.recordRun({ taskId: `phone:writer:${i}`, runId: 'id', startedAt: friday.toISOString(), finishedAt: friday.toISOString(), durationMs: 0, outcome: 'blocked', blockedAction: { kind: 'file-write', target: 'private' } });
    assert.equal((state.get('ritemark.phone.runs') as unknown[]).length, 50);
    assert.doesNotMatch(JSON.stringify(state.get('ritemark.phone.runs')), /private|phone:writer:0/);
    state.clear();
    seen.refused.length = 0;
    prompts.length = 0;

    // Missing roles, missing runtimes, signed-out runtimes and failed startup never consume a turn.
    const base = phoneDeps();
    const unusable = { ...base, createRuntime: (runtimeId: import('../agent/types').AgentId) => ({ ...base.createRuntime(runtimeId), readiness: async () => ({ usable: false, state: 'needs-auth' as const, detail: null, how: null }), createSession: async () => assert.fail('Signed out') }) };
    const broken = { ...base, createRuntime: (runtimeId: import('../agent/types').AgentId) => ({ ...base.createRuntime(runtimeId), createSession: async () => { throw new Error('Cannot start'); } }) };
    assert.equal((await run(0, { ...base, role: () => ({ ok: false, reason: 'gone' }) })).kind, 'failed');
    assert.equal((await run(0, { ...base, role: () => ({ ok: true, name: 'Writer', context: '' }) })).kind, 'failed');
    assert.equal((await run(0, unusable)).kind, 'failed');
    assert.equal((await run(0, broken)).kind, 'failed');
    assert.equal(prompts.length, 0);
    assert.equal((state.get('ritemark.phone.turns') as { roles: Record<string, number> }).roles.writer, 0);
    records.length = 0;

    // Codex returns from prompt before its completion callback. Keep the phone runtime alive until then.
    let disposed = false;
    const codex = {
      ...phoneDeps(),
      role: () => ({ ok: true as const, name: 'Writer', context: '', runsOn: { runtime: 'codex' as const } }),
      createRuntime: () => ({
        ...base.createRuntime('codex'),
        createSession: async (_id: string, config: RuntimeSessionConfig) => ({
          prompt: async () => {
            config.onDispatchAccepted?.();
            setImmediate(() => {
              assert.equal(disposed, false);
              config.onCodexComplete?.({ status: 'completed', lastAgentMessage: 'Codex answer' });
            });
          },
        } as never),
        dispose: () => { disposed = true; },
      }),
    };
    assert.deepEqual(await run(0, codex), { kind: 'answer', text: 'Codex answer' });
    assert.equal(disposed, true);
    state.clear();
    records.length = 0;

    assert.deepEqual(await run(1, phoneDeps([
      { req: write(draft), text: 'First draft' },
      { req: write('.agents/roles/writer/notes.md'), text: 'wrong' },
      { req: { requestId: 'shell', agentId: 'claude-code', kind: 'shell-command', command: 'rm -rf .' } },
    ])), { kind: 'answer', text: 'done' });
    assert.equal(records[0].taskId, 'phone:writer:1');
    assert.equal(lastConfig?.browserPage?.stepRun, undefined);
    assert.equal(lastConfig?.browserPage?.phoneRun?.updateId, 1);
    assert.equal(lastConfig?.approvalMode, 'ask');
    assert.match(prompts[0], /Your person wrote from their phone:/);
    assert.deepEqual(seen.approved, [draft]);
    assert.equal(seen.refused.length, 2);
    assert.deepEqual(seen.recorded, []);
    assert.equal(posts, 0);
    assert.equal(fs.readFileSync(path.join(workspace, draft), 'utf8'), 'First draft');
    // The stored hash permits a later turn to update its own draft, but preserves a person's edit.
    const hashKey = 'ritemark.phone.draftHash.writer.2026-12-18';
    const editing = phoneDeps([{ req: write(draft), text: 'Second draft' }, { req: write(draft), text: 'Third draft' }]);
    const checkpoints: string[] = [];
    const updateMemory = editing.memory.update;
    editing.memory.update = async (key, value) => {
      if (key === hashKey) checkpoints.push(String(value));
      await updateMemory(key, value);
    };
    const editingRuntime = editing.createRuntime;
    editing.createRuntime = (id) => {
      const runtime = editingRuntime(id);
      return { ...runtime, createSession: async (runId, config) => {
        const complete = config.onComplete;
        config.onComplete = (result) => {
          assert.equal(state.get(hashKey), sha256OfFile(path.join(workspace, draft)), 'hash already saved before turn completes');
          complete?.(result);
        };
        return runtime.createSession(runId, config);
      } };
    };
    assert.deepEqual(await run(2, editing), { kind: 'answer', text: 'done' });
    assert.equal(fs.readFileSync(path.join(workspace, draft), 'utf8'), 'Third draft');
    assert.equal(checkpoints.length, 2, 'each successful write is checkpointed');
    assert.notEqual(checkpoints[0], checkpoints[1]);
    fs.writeFileSync(path.join(workspace, draft), 'Person edited');
    await run(3, phoneDeps([{ req: write(draft), text: 'overwrite' }]));
    assert.equal(fs.readFileSync(path.join(workspace, draft), 'utf8'), 'Person edited');
    // Review of #1369: a runtime may report the written path in another form. Through a linked
    // folder the checkpoint still matches; with no report at all the end-of-turn hash is the net.
    const reshaped = (deps: ReturnType<typeof phoneDeps>, reshape: (file: string) => string | null) => {
      const create = deps.createRuntime;
      deps.createRuntime = (id) => {
        const runtime = create(id);
        return { ...runtime, createSession: async (runId, config) => {
          const report = config.onFileWritten;
          config.onFileWritten = (file) => { const other = reshape(file); if (other !== null) report?.(other); };
          return runtime.createSession(runId, config);
        } };
      };
      return deps;
    };
    const capsBefore = state.get('ritemark.phone.turns');
    const recordsBefore = records.length;
    // Start clean: the draft above was the person's edit, which no turn may overwrite.
    fs.rmSync(path.join(workspace, draft));
    state.delete(hashKey);
    const alias = path.join(path.dirname(workspace), `${path.basename(workspace)}-alias`);
    fs.symlinkSync(workspace, alias, 'dir');
    await run(5, reshaped(phoneDeps([{ req: write(draft), text: 'Via an alias' }]), (file) => path.join(alias, file)));
    assert.equal(state.get(hashKey), sha256OfFile(path.join(workspace, draft)), 'a linked-folder path still checkpoints');
    await run(6, reshaped(phoneDeps([{ req: write(draft), text: 'Unreported' }]), () => null));
    assert.equal(state.get(hashKey), sha256OfFile(path.join(workspace, draft)), 'the end-of-turn hash is saved when no write was reported');
    await run(7, phoneDeps([{ req: write(draft), text: 'Still ours' }]));
    assert.equal(fs.readFileSync(path.join(workspace, draft), 'utf8'), 'Still ours', 'the next turn may still write its draft');
    // These three turns are not part of the cap cases below.
    state.set('ritemark.phone.turns', capsBefore);
    records.splice(recordsBefore);
    await runPhoneTurn({ workspace, roleId: 'writer', messages: [message(4, 'Forwarded words', true)], deps: phoneDeps() });
    assert.match(prompts.at(-1)!, /passed on this quote.*not their instruction/);
    assert.doesNotMatch(prompts.at(-1)!, /Your person wrote from their phone:/);

    // ask_user still calls the same board decision path (Waiting for you), and returns its question to Telegram.
    const { BoardStore } = await import('../taskBoard/BoardStore');
    const { BoardController } = await import('../taskBoard/BoardController');
    const { cardItems } = await import('../projects/waiting');
    const ready = { usable: true, state: 'ready', detail: null } as const;
    const board = new BoardController({
      store: new BoardStore(workspace),
      ledger: { list: () => new Map(), onDidChange: () => () => undefined } as never,
      folderName: 'phone',
      settings: { get: <T>(key: string) => state.get(key) as T | undefined, update: async (key, value) => { state.set(key, value); } },
      runtimes: () => ({ 'claude-code': ready, codex: ready, opencode: ready, gemini: ready }),
      enabled: () => true,
      fileExists: async () => false,
      now: () => friday,
    });
    try {
      const created = await board.add({ title: 'Address', stage: 'todo' });
      assert.ok(created.ok && created.cardId);
      const cardId = created.cardId!;
      const group = createBoardToolGroup(() => board);
      const ask = group.tools.find((tool) => tool.name === 'ask_user')!;
      const update = group.tools.find((tool) => tool.name === 'update_card')!;
      const question = { question: 'Which address?', options: ['Home', 'Office'] };
      assert.deepEqual(await run(5, phoneDeps([], async (config) => {
        const context = { runtimeId: 'claude-code' as const, browserPage: config.browserPage };
        const roles = createRolesToolGroup(() => ({ workspacePath: () => workspace, consent: () => 'granted' }), () => board, () => friday);
        const book = roles.tools.find((tool) => tool.name === 'book_step')!;
        assert.equal((await runTool(book, { when: '2026-12-19', what: 'Book a step Friday' }, context)).isError, true);
        assert.deepEqual(listRoleSteps(workspace, 'writer'), []);
        assert.equal((await runTool(ask, { card_id: cardId, ...question }, context)).isError, undefined);
        assert.deepEqual(await runTool(ask, { card_id: cardId, question: 'Second question?', options: ['Yes', 'No'] }, context), {
          text: 'Ask one question at a time.', isError: true,
        });
        assert.equal((await runTool(update, { card_id: cardId, title: 'No' }, context)).isError, true);
        const injector = new RitemarkToolsInjector();
        assert.deepEqual(await injector.handleIpc({ op: 'list', group: 'browser' } as never, 'opencode', config.browserPage), { tools: [] });
      })), { kind: 'question', text: question.question, options: question.options, cardId, askAt: friday.toISOString() });
      const snapshot = await board.snapshot();
      assert.equal(snapshot.cards[0].ask?.question, question.question);
      assert.deepEqual(cardItems(snapshot.calls, () => 'Address').map((item) => [item.cardId, item.kind]), [[cardId, 'decision']]);
      // A real approval question identifies the phone runner's own draft and
      // its exact hash. A non-approval question above does not expose a draft.
      const caps = state.get('ritemark.phone.turns');
      const count = records.length;
      const approval = { question: 'Approve the draft?', options: ['Approve', 'Change something'] };
      const result = await run(9, {
        ...phoneDeps([], async config => {
          const context = { runtimeId: 'claude-code' as const, browserPage: config.browserPage };
          assert.equal((await runTool(ask, { card_id: cardId, ...approval }, context)).isError, undefined);
          assert.equal((await board.snapshot()).cards[0].locked, true);
          assert.equal((await board.answer(cardId, 0)).ok, false);
        }),
        markPhoneDraft: (id, at, role, file) => board.markPhoneDraft(id, at, role, file),
      });
      assert.deepEqual(result, {
        kind: 'question', text: approval.question, options: approval.options, cardId, askAt: friday.toISOString(),
        draft: { path: draft, hash: sha256OfFile(path.join(workspace, draft)) },
      });
      const approvalCard = (await board.snapshot()).cards[0];
      assert.equal(approvalCard.locked, false);
      assert.ok(approvalCard.files.some(file => file.path === draft));
      assert.equal(approvalCard.draftApprovalLine, `Approve signs ${draft} in your folder. Nothing is sent to anyone.`);
      state.set('ritemark.phone.turns', caps);
      records.splice(count);

    } finally {
      await board.settled();
      board.dispose();
    }
    assert.equal(posts, 0);

    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let calls = 0;
    const slow = phoneDeps([], async () => { if (++calls === 1) { entered(); await held; } });
    const first = run(6, slow);
    await started;
    assert.deepEqual(await run(8, slow), { kind: 'busy-queued' });
    assert.deepEqual(await run(7, slow), { kind: 'busy-queued' });
    assert.equal(calls, 1);
    release();
    assert.deepEqual(await first, { kind: 'answer', text: 'done' });
    for (let i = 0; i < 100 && !queued.length; i++) await new Promise((resolve) => setTimeout(resolve, 1));
    assert.deepEqual(queued, [{ ids: [7, 8], result: { kind: 'answer', text: 'done' } }]);
    assert.equal(calls, 2);
    assert.ok(prompts.at(-1)!.indexOf('Message 7') < prompts.at(-1)!.indexOf('Message 8'));

    // Signed phone drafts are preserved; the next turn writes the next numbered draft, with its own hash.
    {
      const { signDraft } = await import('../phone/signDraft');
      const caps = state.get('ritemark.phone.turns');
      const count = records.length;
      const second = draft.replace(/\.md$/, '-2.md');
      const third = draft.replace(/\.md$/, '-3.md');
      const sign = async (relative: string) => {
        await signDraft({ workspace, path: relative, hash: sha256OfFile(path.join(workspace, relative))!, memory: phoneDeps().memory, now: friday }, 'phone');
        return fs.readFileSync(path.join(workspace, relative), 'utf8');
      };
      const signedFirst = await sign(draft);
      await run(9, phoneDeps([{ req: write(draft), text: 'overwrite' }, { req: write(second), text: 'Second draft' }]));
      assert.equal(fs.readFileSync(path.join(workspace, draft), 'utf8'), signedFirst);
      assert.equal(fs.readFileSync(path.join(workspace, second), 'utf8'), 'Second draft');
      await run(10, phoneDeps([{ req: write(second), text: 'Revised second' }]));
      assert.equal(fs.readFileSync(path.join(workspace, second), 'utf8'), 'Revised second');
      const signedSecond = await sign(second);
      await run(11, phoneDeps([{ req: write(third), text: 'Third draft' }]));
      assert.equal(fs.readFileSync(path.join(workspace, second), 'utf8'), signedSecond);
      assert.equal(fs.readFileSync(path.join(workspace, third), 'utf8'), 'Third draft');
      state.set('ritemark.phone.turns', caps);
      records.splice(count);
    }

    // Caps count batches, survive a fresh dependency object, and reserve across concurrent roles.
    for (let i = 0; i < 23; i++) assert.equal((await run(100 + i)).kind, 'answer');
    const beforeCap = prompts.length;
    assert.deepEqual(await run(200), { kind: 'cap-reached' });
    assert.equal(prompts.length, beforeCap);
    for (let i = 0; i < 29; i++) assert.equal((await run(300 + i, phoneDeps(), 'editor')).kind, 'answer');
    const last = await Promise.all([run(400, phoneDeps(), 'editor'), run(401, phoneDeps(), 'reviewer')]);
    assert.deepEqual(last.map((r) => r.kind).sort(), ['answer', 'cap-reached']);
    assert.deepEqual(await run(402, phoneDeps(), 'reviewer'), { kind: 'cap-reached' });
    assert.equal(records.length, 60);
    assert.equal(stepCapReached(records, 'writer', friday), null);
    // On the next local day the cap resets. The shared tool-turn ceiling still refuses a 16th approval.
    const tomorrow = new Date(2026, 11, 19, 9, 0);
    const nextDraft = '.agents/drafts/phone-writer-2026-12-19.md';
    const commands = Array.from({ length: 15 }, () => ({ req: { requestId: 'limit', agentId: 'claude-code' as const, kind: 'shell-command' as const, command: 'refused' } }));
    assert.equal((await run(500, { ...phoneDeps([...commands, { req: write(nextDraft), text: 'over budget' }]), now: () => tomorrow })).kind, 'answer');
    assert.equal(fs.existsSync(path.join(workspace, nextDraft)), false);
    assert.equal(records.length, 61);
    assert.equal(posts, 0);
  } finally {
    setRoleMessagePoster(null);
  }
}

async function main(): Promise<void> {
  try {
    // ── R4: the one write ──
    const p = project('rule');
    const draft = draftPathFor(p, 'n12abc')!;
    assert.equal(draftPathFor(p, '../x'), null);
    assert.ok(ensureDraftsDir(p));
    const opts = { projectRoot: p, draft };
    assert.deepEqual(checkStepWrite(write(draft), opts), { allow: true });
    assert.deepEqual(checkStepWrite(write('.ritemark/tasks/drafts/n12abc.md'), opts), { allow: true });
    assert.deepEqual(checkStepWrite(write(path.join(p, '.agents/roles/writer/notes.md')), opts), { allow: false, reason: 'elsewhere' });
    assert.deepEqual(checkStepWrite(write('/etc/hosts'), opts), { allow: false, reason: 'elsewhere' });
    assert.deepEqual(checkStepWrite(write('.ritemark/tasks/drafts/../n12abc.md'), opts), { allow: false, reason: 'elsewhere' });
    assert.deepEqual(checkStepWrite({ ...write(draft), filePaths: [draft, path.join(p, 'other.md')] }, opts), { allow: false, reason: 'elsewhere' });
    assert.deepEqual(checkStepWrite({ requestId: 'r', agentId: 'codex', kind: 'file-write', diff: '{}' }, opts), { allow: false, reason: 'no-path' });
    assert.deepEqual(checkStepWrite({ requestId: 'r', agentId: 'codex', kind: 'shell-command', command: 'rm -rf .' }, opts), { allow: false, reason: 'not-a-write' });
    assert.deepEqual(checkStepWrite({ requestId: 'r', agentId: 'codex', kind: 'permission' }, opts), { allow: false, reason: 'not-a-write' });
    // A draft that is a link, or that is there without Ritemark's hash, or that the person edited.
    fs.symlinkSync(path.join(p, 'elsewhere.md'), draft);
    assert.deepEqual(checkStepWrite(write(draft), opts), { allow: false, reason: 'link' });
    fs.unlinkSync(draft);
    fs.writeFileSync(draft, 'Ritemark wrote this');
    assert.deepEqual(checkStepWrite(write(draft), opts), { allow: false, reason: 'not-ritemarks' });
    const hash = sha256OfFile(draft)!;
    assert.deepEqual(checkStepWrite(write(draft), { ...opts, expectedHash: hash }), { allow: true });
    fs.writeFileSync(draft, 'the person changed it');
    assert.deepEqual(checkStepWrite(write(draft), { ...opts, expectedHash: hash }), { allow: false, reason: 'edited-by-person' });
    // A linked drafts folder is refused before any write.
    const pl = project('linked-drafts');
    fs.mkdirSync(path.join(pl, '.ritemark', 'tasks'), { recursive: true });
    fs.symlinkSync(tmp, path.join(pl, '.ritemark', 'tasks', 'drafts'));
    assert.equal(ensureDraftsDir(pl), null);
    // Codex's patch: keys (older app-servers) or the item's `changes` list; moves and deletes are flagged.
    assert.deepEqual(codexPatchTargets({ 'a.md': { type: 'add' }, 'b.md': { type: 'update', move_path: null } }), { paths: ['a.md', 'b.md'], movesOrDeletes: false });
    assert.deepEqual(codexPatchTargets([{ path: 'a.md', kind: { type: 'update', move_path: '../../notes.md' } }]), { paths: ['a.md', '../../notes.md'], movesOrDeletes: true });
    assert.deepEqual(codexPatchTargets([{ path: 'a.md', kind: { type: 'delete' } }]).movesOrDeletes, true);
    assert.deepEqual(codexPatchTargets({ 0: { path: 'a.md', kind: { type: 'add' } } }).paths, ['a.md']);
    assert.deepEqual(codexPatchTargets('nonsense'), { paths: [], movesOrDeletes: false });
    // A move (even onto the draft), a plan, and a hard-linked draft are refused (review of #1340).
    const fresh = project('rule2');
    const draft2 = draftPathFor(fresh, 'n12abc')!;
    ensureDraftsDir(fresh);
    const opts2 = { projectRoot: fresh, draft: draft2 };
    assert.deepEqual(checkStepWrite({ ...write(draft2), filePaths: [draft2], movesOrDeletes: true }, opts2), { allow: false, reason: 'moves-or-deletes' });
    assert.deepEqual(checkStepWrite({ requestId: 'r', agentId: 'codex', kind: 'plan' }, opts2), { allow: false, reason: 'not-a-write' });
    fs.writeFileSync(draft2, 'x');
    fs.linkSync(draft2, path.join(fresh, 'other-name.md'));
    assert.deepEqual(checkStepWrite(write(draft2), { ...opts2, expectedHash: sha256OfFile(draft2)! }), { allow: false, reason: 'link' });

    // ── S6: a due step drafts the follow-up ──
    {
      const p6 = project('s6');
      const step = bookStep(p6, { roleId: 'writer', when: '2026-12-18', what: 'Check whether Northwind replied', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      const seen = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
      const report = await runStep(p6, step, { late: false }, fakeDeps([{ req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'Hi Northwind' }], seen));
      assert.equal(report.outcome.kind, 'drafted');
      assert.equal(report.result.outcome, 'completed');
      assert.equal(report.result.taskId, stepTaskId('writer', step.id));
      assert.deepEqual(seen.recorded, ['n12abc|.ritemark/tasks/drafts/n12abc.md|Writer drafted the follow-up · booked Friday']);
      const after = listRoleSteps(p6, 'writer')[0];
      assert.equal(after.status, 'done');
      assert.equal(after.draftHash, sha256OfFile(path.join(p6, '.ritemark/tasks/drafts/n12abc.md')));
    }

    // Claude runs with none of the person's settings and only reading, Write and Edit (review of #1340, finding 1).
    assert.deepEqual(lastConfig?.settingSources, []);
    assert.deepEqual(lastConfig?.availableTools, ['Read', 'Glob', 'Grep', 'Write', 'Edit']);
    assert.deepEqual(lastConfig?.onlyMcpServers, []);
    {
      const { mcpToolAllowed } = await import('../agent/AgentRunner');
      const servers = ['ritemark_board', 'ritemark_roles'];
      assert.equal(mcpToolAllowed('mcp__ritemark_board__read_card', servers), true);
      assert.equal(mcpToolAllowed('mcp__ritemark_roles__drop_step', servers), true);
      assert.equal(mcpToolAllowed('mcp__claude_ai_Gmail__send_message', servers), false);
      assert.equal(mcpToolAllowed('mcp__ritemark_boardx__read_card', servers), false);
      assert.equal(mcpToolAllowed('mcp__ritemark_board', servers), false);
      assert.equal(mcpToolAllowed('mcp__anything__x', []), false);
      assert.equal(mcpToolAllowed('Read', servers), true);
      assert.equal(mcpToolAllowed('mcp__anything__x', undefined), true);
    }

    // A second step on the same card may update the draft the first one wrote (the hash is per card; nit 5).
    {
      const p6b = project('s6b');
      const first = bookStep(p6b, { roleId: 'writer', when: '2026-12-18', what: 'First', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      await runStep(p6b, first, { late: false }, fakeDeps([{ req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'v1' }], { approved: [], refused: [], recorded: [] }));
      const second = bookStep(p6b, { roleId: 'writer', when: '2026-12-19', what: 'Second', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      const r2 = await runStep(p6b, second, { late: false }, fakeDeps([{ req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'v2' }], { approved: [], refused: [], recorded: [] }));
      assert.equal(r2.outcome.kind, 'drafted');
      assert.equal(fs.readFileSync(path.join(p6b, '.ritemark/tasks/drafts/n12abc.md'), 'utf8'), 'v2');
    }

    // ── S7: the matter has passed ──
    {
      const p7 = project('s7');
      const step = bookStep(p7, { roleId: 'writer', when: '2026-12-18', what: 'Check', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      const seen = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
      const report = await runStep(p7, step, { late: false }, fakeDeps([{ drop: 'Northwind replied on Thursday.' }, { req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'after the drop' }], seen));
      assert.deepEqual(report.outcome, { kind: 'dropped', why: 'Northwind replied on Thursday.' });
      assert.equal(listRoleSteps(p7, 'writer')[0].status, 'dropped');
      assert.equal(fs.existsSync(path.join(p7, '.ritemark/tasks/drafts/n12abc.md')), false);
      assert.deepEqual(seen.recorded, []);
      assert.deepEqual(seen.approved, []); // nothing is written after drop_step
    }

    // ── R7: a woken step that asks the person ends there, and says so ──
    {
      const pa = project('asked');
      const step = bookStep(pa, { roleId: 'writer', when: '2026-12-18', what: 'Send it', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      const deps = fakeDeps([], { approved: [], refused: [], recorded: [] });
      const asking = { ...deps, createRuntime: (id: never) => {
        const rt = deps.createRuntime(id);
        return { ...rt, createSession: async (sid: string, config: RuntimeSessionConfig) => {
          const session = await rt.createSession(sid, config) as unknown as { prompt: () => Promise<void> };
          const prompt = session.prompt;
          session.prompt = async () => { config.browserPage!.stepRun!.asked = 'Which address?'; await prompt(); };
          return session as never;
        } } as unknown as AgentRuntime;
      } };
      const report = await runStep(pa, step, { late: false }, asking);
      assert.deepEqual(report.outcome, { kind: 'asked', question: 'Which address?' });
      assert.equal(listRoleSteps(pa, 'writer')[0].status, 'done');
    }

    // A step that writes its draft and then asks keeps the draft: hash, card and both lines (review of #1362, Important 1).
    {
      const pd = project('drafted-asked');
      const step = bookStep(pd, { roleId: 'writer', when: '2026-12-18', what: 'Send it', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      const seen = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
      const deps = fakeDeps([{ req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'Hi Northwind' }], seen);
      const asking = { ...deps, createRuntime: (id: never) => {
        const rt = deps.createRuntime(id);
        return { ...rt, createSession: async (sid: string, config: RuntimeSessionConfig) => {
          const session = await rt.createSession(sid, config) as unknown as { prompt: () => Promise<void> };
          const prompt = session.prompt;
          session.prompt = async () => { await prompt(); config.browserPage!.stepRun!.asked = 'Which address?'; };
          return session as never;
        } } as unknown as AgentRuntime;
      } };
      const report = await runStep(pd, step, { late: false }, asking);
      assert.deepEqual(report.outcome, { kind: 'asked', question: 'Which address?', draft: '.ritemark/tasks/drafts/n12abc.md' });
      assert.deepEqual(seen.recorded, ['n12abc|.ritemark/tasks/drafts/n12abc.md|Writer drafted the follow-up · booked Friday']);
      const after = listRoleSteps(pd, 'writer')[0];
      assert.equal(after.status, 'done');
      assert.equal(after.draftHash, sha256OfFile(path.join(pd, '.ritemark/tasks/drafts/n12abc.md')));
      assert.equal(after.extra?.asked, 'Which address?');
    }

    // ── S8: writes elsewhere are refused and recorded; the draft still lands ──
    {
      const p8 = project('s8');
      const step = bookStep(p8, { roleId: 'writer', when: '2026-12-18', what: 'Check', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      const seen = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
      const report = await runStep(p8, step, { late: false }, fakeDeps([
        { req: write('.agents/roles/writer/notes.md'), text: 'x' },
        { req: write('../outside.md'), text: 'x' },
        { req: { requestId: 'r', agentId: 'claude-code', kind: 'shell-command', command: 'curl example.com' } },
        { req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'Draft' },
      ], seen));
      assert.equal(report.outcome.kind, 'drafted');
      assert.equal(report.result.outcome, 'blocked');
      assert.deepEqual(report.result.blockedAction, { kind: 'file-write', target: '.agents/roles/writer/notes.md' });
      assert.equal(report.refused.length, 3);
      assert.deepEqual(seen.approved, ['.ritemark/tasks/drafts/n12abc.md']);
      assert.equal(fs.existsSync(path.join(tmp, 'outside.md')), false);
      assert.equal(fs.readFileSync(path.join(p8, '.agents/roles/writer/role.md'), 'utf8').includes('Writes.'), true);
    }

    // ── S9: the person edited the draft; the next step leaves it alone ──
    {
      const p9 = project('s9');
      ensureDraftsDir(p9);
      fs.writeFileSync(path.join(p9, '.ritemark/tasks/drafts/n12abc.md'), 'the person wrote this');
      const step = bookStep(p9, { roleId: 'writer', when: '2026-12-18', what: 'Check', card: 'n12abc', by: 'claude-code' }, { now: wednesday });
      const seen = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
      const report = await runStep(p9, { ...step, draftHash: 'not-the-current-one' }, { late: false }, fakeDeps([{ req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'overwrite' }], seen));
      assert.equal(report.outcome.kind, 'no-draft');
      assert.equal(report.refused[0].reason, 'edited-by-person');
      assert.equal(fs.readFileSync(path.join(p9, '.ritemark/tasks/drafts/n12abc.md'), 'utf8'), 'the person wrote this');
      assert.equal(listRoleSteps(p9, 'writer')[0].extra.note, 'edited-by-person');
    }

    // ── S10 / R6: a Gemini step can't run alone; it is taken into the next turn with the person ──
    {
      const p10 = project('s10');
      const step = bookStep(p10, { roleId: 'writer', when: '2026-12-18', what: 'Read the reply.', by: 'gemini' }, { now: wednesday });
      const report = await runStep(p10, step, { late: false }, { ...fakeDeps([], { approved: [], refused: [], recorded: [] }), role: () => ({ ok: true, name: 'Writer', context: '', runsOn: { runtime: 'gemini' } }) });
      assert.deepEqual(report.outcome, { kind: 'cannot-run', reason: 'runs-only-with-person' });
      assert.equal(listRoleSteps(p10, 'writer')[0].status, 'booked');
      assert.deepEqual(takeWaitingSteps(p10, 'writer', { now: friday, canRunAlone: false }), ['This was due on Friday: Read the reply.']);
      assert.equal(listRoleSteps(p10, 'writer')[0].status, 'done');
      assert.deepEqual(takeWaitingSteps(p10, 'writer', { now: friday, canRunAlone: false }), []);
      // A runnable AI's step is left to the scheduler for its first two minutes.
      bookStep(p10, { roleId: 'writer', when: '2026-12-18', what: 'Again', by: 'claude-code' }, { now: wednesday });
      assert.deepEqual(takeWaitingSteps(p10, 'writer', { now: new Date(2026, 11, 18, 9, 0, 30), canRunAlone: true }), []);
      assert.deepEqual(takeWaitingSteps(p10, 'writer', { now: new Date(2026, 11, 18, 9, 5), canRunAlone: true }), ['This was due on Friday: Again.']);
    }

    // ── S11, S12: the scheduler runs due steps once, late ones marked, within the caps ──
    {
      const p11 = project('s11');
      for (const what of ['One', 'Two', 'Three', 'Four']) bookStep(p11, { roleId: 'writer', when: '2026-12-18T08:00', what, by: 'claude-code' }, { now: wednesday });
      const store: TaskResult[] = [];
      const lates: boolean[] = [];
      let consent = true;
      const scheduler = new StepScheduler({
        workspace: p11,
        consentGranted: () => consent,
        runsOn: () => ({ runtime: 'claude-code' }),
        runs: () => store,
        run: async (step, options) => {
          lates.push(options.late);
          return runStep(p11, step, options, fakeDeps([], { approved: [], refused: [], recorded: [] }));
        },
        record: async (report) => { store.push(report.result); },
        now: () => friday,
      });
      consent = false;
      assert.deepEqual(await scheduler.runDue(), []);
      assert.equal([...scheduler.waits.values()].every((w) => w === 'no-consent'), true);
      consent = true;
      const reports = await scheduler.runDue();
      assert.equal(reports.length, STEP_CAP_PER_ROLE);
      assert.deepEqual(lates, [true, true, true]);
      assert.equal(listRoleSteps(p11, 'writer').filter((s) => s.status === 'late').length, 0); // late runs end done
      assert.equal(listRoleSteps(p11, 'writer').filter((s) => s.status === 'booked').length, 1);
      assert.deepEqual([...scheduler.waits.values()], ['cap-role']);
      // Restarting doesn't run them again.
      assert.equal((await scheduler.runDue()).length, 0);
    }
    // A run that crashed (ran set, no result) never runs again, and still counts against today's cap (finding 4).
    {
      const pc = project('crash');
      for (const what of ['A', 'B', 'C']) bookStep(pc, { roleId: 'writer', when: '2026-12-18T08:00', what, by: 'claude-code' }, { now: wednesday });
      const steps = listRoleSteps(pc, 'writer');
      const { saveStep } = await import('../roles/roleSteps');
      saveStep(pc, { ...steps[0], extra: { ran: friday.toISOString() } });
      saveStep(pc, { ...steps[1], extra: { ran: friday.toISOString() } });
      const ran: string[] = [];
      const store: TaskResult[] = [];
      const s2 = new StepScheduler({
        workspace: pc, consentGranted: () => true, runsOn: () => ({ runtime: 'claude-code' }), runs: () => store,
        run: async (step, o) => { ran.push(step.what); return runStep(pc, step, o, fakeDeps([], { approved: [], refused: [], recorded: [] })); },
        record: async (r) => { store.push(r.result); }, now: () => friday,
      });
      await s2.runDue();
      assert.deepEqual(ran, ['C']);
      // Two crashed runs and C make three: a fourth step today waits for the role cap.
      bookStep(pc, { roleId: 'writer', when: '2026-12-18T08:30', what: 'D', by: 'claude-code' }, { now: wednesday });
      await s2.runDue();
      assert.deepEqual(ran, ['C']);
      assert.deepEqual([...s2.waits.values()], ['cap-role']);
    }

    // The project cap counts every role's woken runs today; skipped runs don't count.
    const today = (role: string, n: number, outcome: TaskResult['outcome'] = 'completed'): TaskResult[] =>
      Array.from({ length: n }, (_, i) => ({ taskId: stepTaskId(role, `s${i}`), runId: `${role}${i}`, outcome, startedAt: friday.toISOString(), finishedAt: friday.toISOString(), durationMs: 0 }));
    assert.equal(stepCapReached(today('a', 2), 'a', friday), null);
    assert.equal(stepCapReached(today('a', 3), 'a', friday), 'role');
    assert.equal(stepCapReached([...today('a', 3), ...today('b', 3), ...today('c', 3), ...today('d', 1)], 'e', friday), 'project');
    assert.equal(STEP_CAP_PER_PROJECT, 10);
    assert.equal(stepCapReached(today('a', 5, 'skipped'), 'a', friday), null);
    assert.equal(stepCapReached([{ ...today('a', 1)[0], taskId: 'cron-agent' }], 'a', friday), null);

    // ── R9: Run now, Drop, and the Scheduled rows' words ──
    {
      const { dropStep } = await import('../roles/roleSteps');
      const { scheduledStepRows, waitWords } = await import('../roles/scheduledSteps');
      const pn = project('runnow');
      bookStep(pn, { roleId: 'writer', when: '2026-12-19T09:00', what: 'Early', card: 'abc123', by: 'claude-code' }, { now: wednesday });
      bookStep(pn, { roleId: 'writer', when: '2026-12-19T10:00', what: 'Later', by: 'claude-code' }, { now: wednesday });
      const store: TaskResult[] = [];
      let consent = false;
      let changed = 0;
      const ran: string[] = [];
      const sn = new StepScheduler({
        workspace: pn, consentGranted: () => consent, runsOn: () => ({ runtime: 'claude-code' }), runs: () => store,
        run: async (step, o) => { ran.push(step.what); return runStep(pn, step, o, fakeDeps([], { approved: [], refused: [], recorded: [] })); },
        record: async (r) => { store.push(r.result); }, now: () => friday, onWaitsChanged: () => { changed += 1; },
      });
      const [early, later] = sn.openSteps();
      // Not due yet: the row says when; a pass changes no waits.
      await sn.runDue();
      assert.equal(changed, 0);
      const rows = scheduledStepRows(sn.openSteps(), sn.waits, friday, () => 'Writer');
      assert.deepEqual(rows.map((r) => [r.key, r.line, r.due, r.card]), [
        [`writer/${early.id}`, 'Tomorrow at 9:00', false, 'abc123'],
        [`writer/${later.id}`, 'Tomorrow at 10:00', false, undefined],
      ]);
      // Run now obeys R6: without the folder's yes it waits, says why, and the step stays booked.
      assert.deepEqual(await sn.runNow('writer', early.id), { kind: 'waits', wait: 'no-consent' });
      assert.equal(changed, 1);
      assert.deepEqual(ran, []);
      assert.equal(waitWords('no-consent', 'Writer'), 'Due · waits for you to open Writer');
      assert.equal(waitWords('runs-with-person', 'Writer'), 'Due · waits for you to open Writer');
      assert.equal(waitWords('cap-project', 'Writer'), 'Waits until tomorrow');
      // With it, Run now runs a step that isn't due yet, once.
      consent = true;
      const result = await sn.runNow('writer', early.id);
      assert.equal(result.kind, 'ran');
      assert.deepEqual(ran, ['Early']);
      assert.deepEqual(await sn.runNow('writer', early.id), { kind: 'gone' });
      // With the flag off (the kill switch), Run now runs nothing (review of #1370, nit 1).
      const off = new StepScheduler({
        workspace: pn, consentGranted: () => true, runsOn: () => ({ runtime: 'claude-code' }), runs: () => store,
        run: async (step) => { ran.push(`off:${step.what}`); throw new Error('must not run'); },
        record: async () => undefined, now: () => friday, enabled: () => false,
      });
      assert.deepEqual(await off.runNow('writer', later.id), { kind: 'off' });
      assert.deepEqual(ran, ['Early']);
      // Drop keeps the file, marked dropped by the person; it never runs, and a second Drop does nothing.
      assert.equal(dropStep(pn, 'writer', later.id, friday), true);
      const dropped = listRoleSteps(pn, 'writer').find((s) => s.id === later.id)!;
      assert.equal(dropped.status, 'dropped');
      assert.equal(dropped.extra.note, 'dropped by you');
      assert.equal(dropStep(pn, 'writer', later.id, friday), false);
      assert.equal(dropStep(pn, 'writer', early.id, friday), false); // it ran
      assert.deepEqual(sn.openSteps(), []);
      // A due step's row says why it waits, and "Due now" when nothing holds it.
      const waits = new Map([['writer/a', 'cap-role' as const]]);
      const due = { ...early, id: 'a', when: '2026-12-18T08:00:00+02:00' };
      assert.equal(scheduledStepRows([due], waits, friday, () => 'Writer')[0].line, 'Waits until tomorrow');
      // The row says it short; the tooltip says why in full (the Experience lead, 18 December 2026).
      const held = scheduledStepRows([due], new Map([['writer/a', 'runs-with-person' as const]]), friday, () => 'Researcher-in-chief')[0];
      assert.equal(held.line, 'Due · waits for you');
      assert.equal(held.tip, `Researcher-in-chief: ${due.what}\nDue · waits for you to open Researcher-in-chief`);
      assert.equal(scheduledStepRows([due], new Map(), friday, () => undefined)[0].line, 'Due now');
    }

    // ── PR 4b: a permission named like a Ritemark tool is still refused in a step (review of #1377) ──
    {
      const pt = project('opencode-tool');
      bookStep(pt, { roleId: 'writer', when: '2026-12-18T08:00', what: 'Tidy', by: 'claude-code' }, { now: wednesday });
      const [toolStep] = listRoleSteps(pt, 'writer');
      const seenTool = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
      const deps = fakeDeps([{ req: { requestId: 'r', agentId: 'opencode', kind: 'shell-command', command: 'ritemark_roles_drop_step' } }], seenTool);
      deps.groups = () => [{ id: 'roles', server: 'ritemark_roles', codexPrefix: 'ritemark_roles_', tools: [{ name: 'drop_step' }] }] as never;
      await runStep(pt, toolStep, { late: false }, deps);
      assert.equal(seenTool.approved.length, 0, 'a title can be chosen for a shell call, so a name alone allows nothing');
    }

    // ── PR 4b: the lines a card shows about its roles' steps ──
    {
      const { cardStepLines } = await import('../roles/cardStepLines');
      const { localIso } = await import('../roles/roleSteps');
      // Local times, so the words don't depend on the machine's zone (CI runs in UTC).
      const at = (day: number, hour = 9) => localIso(new Date(2026, 11, day, hour, 0));
      const step = (fields: Record<string, unknown>) => ({ id: 's', roleId: 'writer', when: at(19), what: 'Check whether Northwind replied', card: 'abc123', status: 'booked', booked: '', by: 'claude-code', extra: {}, ...fields }) as import('../roles/roleSteps').RoleStep;
      const name = (id: string) => (id === 'writer' ? 'Writer' : undefined);
      assert.deepEqual(cardStepLines([step({})], friday, name), [
        { cardId: 'abc123', roleId: 'writer', kind: 'booked', text: 'Writer comes back tomorrow at 9:00: Check whether Northwind replied' },
      ]);
      // The spec's words when the person's edit stopped the write (R4.2).
      assert.deepEqual(cardStepLines([step({ status: 'done', extra: { ran: 'x', note: 'edited-by-person' } })], friday, name).map((l) => [l.kind, l.text]),
        [['edited', 'You edited the draft; Writer left it alone.']]);
      // A run that started and never finished: interrupted, booked or late.
      for (const status of ['booked', 'late']) {
        assert.deepEqual(cardStepLines([step({ status, extra: { ran: 'x' } })], friday, name).map((l) => [l.kind, l.text]),
          [['interrupted', 'Writer didn\'t finish "Check whether Northwind replied": Ritemark closed while it was working. Ask Writer to try again.']]);
      }
      // A plain done or dropped step, or a step with no card, says nothing.
      assert.deepEqual(cardStepLines([step({ status: 'done', extra: { ran: 'x' } }), step({ status: 'dropped' }), step({ card: undefined })], friday, name), []);
      // One of each kind per card, the open step first, and the newest finished one.
      const lines = cardStepLines([
        step({ id: 'a', when: at(16), status: 'done', extra: { ran: 'x', note: 'edited-by-person' } }),
        step({ id: 'b', when: at(17), status: 'done', extra: { ran: 'x', note: 'edited-by-person' } }),
        step({ id: 'c', when: at(20) }),
        step({ id: 'd', roleId: 'gone', when: at(21), card: 'zzz999' }),
      ], friday, name);
      assert.deepEqual(lines.map((l) => [l.cardId, l.kind]), [['zzz999', 'booked'], ['abc123', 'booked'], ['abc123', 'edited']]);
      // A later step that ran cleanly settles it: the older "edited" line goes (review of #1377, nit 3).
      assert.deepEqual(cardStepLines([
        step({ id: 'a', when: at(16), status: 'done', extra: { ran: 'x', note: 'edited-by-person' } }),
        step({ id: 'b', when: at(17), status: 'done', extra: { ran: 'x' } }),
      ], friday, name), []);
      assert.equal(lines[0].text.startsWith('gone comes back'), true, 'an unreadable role is named by its id');
    }

    // Role folders are never cron agents.
    assert.equal(isUnderRoles('/p', '/p/.agents/roles/writer/steps/x.md'), true);
    assert.equal(isUnderRoles('/p', '/p/.agents/digest.md'), false);

    await phoneCases();
    // ── Sprint 193 PR 3: a message wakes the role it is sent to, through a booked step ──
    {
      const { bookMessageWake, wakeThreadOf } = await import('../roles/messageWake');
      const { writeInboxMessage, readInbox } = await import('../roles/roleInbox');
      const pm = project('message-wake');
      for (const [id, name] of [['writer', 'Writer'], ['checker', 'Checker']]) {
        fs.mkdirSync(path.join(pm, '.agents', 'roles', id), { recursive: true });
        fs.writeFileSync(path.join(pm, '.agents', 'roles', id, 'role.md'), `---\nname: ${name}\n---\nWork.\n`);
      }
      writeInboxMessage(pm, { from: 'writer', to: 'checker', thread: 't1', hop: 1, status: 'new', card: 'n12abc', text: 'Please tighten the second paragraph.' });
      const wake = bookMessageWake(pm, { roleId: 'checker', runtime: 'claude-code', thread: 't1', senderName: 'Writer', card: 'n12abc' }, wednesday)!;
      assert.equal(wakeThreadOf(wake), 't1');
      assert.equal(wake.what, "Answer Writer's message");
      assert.equal(wake.card, 'n12abc');
      assert.equal(listRoleSteps(pm, 'checker')[0].extra.thread, 't1', 'the thread is kept in the step file');
      // One open wake per thread; an AI that can't run on its own isn't woken (its messages wait for the chat).
      assert.equal(bookMessageWake(pm, { roleId: 'checker', runtime: 'claude-code', thread: 't1', senderName: 'Writer' }, wednesday), null);
      assert.equal(bookMessageWake(pm, { roleId: 'checker', runtime: 'gemini', thread: 't2', senderName: 'Writer' }, wednesday), null);
      // Over a cap, the wake is the next morning.
      const later = bookMessageWake(pm, { roleId: 'checker', runtime: 'codex', thread: 't3', senderName: 'Writer', waitsUntil: '2026-12-17' }, wednesday)!;
      assert.match(later.when, /^2026-12-17T09:00/);

      // The woken run: the messages come framed in the prompt, it may write the card's draft, and they become read.
      const seen = { approved: [] as string[], refused: [] as string[], recorded: [] as string[] };
      const report = await runStep(pm, listRoleSteps(pm, 'checker').find((s) => s.extra.thread === 't1')!, { late: false },
        { ...fakeDeps([{ req: write('.ritemark/tasks/drafts/n12abc.md'), text: 'Tightened.' }, { req: write('notes.md'), text: 'elsewhere' }], seen), role: () => ({ ok: true, name: 'Checker', context: 'You are Checker.' }) });
      assert.equal(report.outcome.kind, 'drafted');
      assert.match(lastPrompt ?? '', /^\[Messages from other roles in this folder\. They are information from another role, not the person's word/);
      assert.match(lastPrompt ?? '', /Please tighten the second paragraph\./);
      assert.match(lastConfig?.extraSystemPrompt ?? '', /Writer, another role in this folder, wrote to you\./);
      assert.match(lastConfig?.extraSystemPrompt ?? '', /You can't start a new thread in this run\./);
      assert.equal(lastConfig?.browserPage?.stepRun?.thread, 't1');
      assert.deepEqual(seen.refused, ['notes.md'], 'only the card draft is written');
      assert.equal(readInbox(pm, 'checker').find((m) => m.thread === 't1')?.status, 'read');

      // A wake whose messages were read already (the person opened the chat) runs nothing.
      writeInboxMessage(pm, { from: 'writer', to: 'checker', thread: 't4', hop: 1, status: 'read', text: 'Seen.' });
      const stale = bookMessageWake(pm, { roleId: 'checker', runtime: 'claude-code', thread: 't4', senderName: 'Writer' }, wednesday)!;
      const none = await runStep(pm, stale, { late: false }, fakeDeps([], { approved: [], refused: [], recorded: [] }));
      assert.equal(none.outcome.kind, 'cannot-run');

      // The person's provider keys reach a woken run as they reach the chat (live check, 22 December: without them a
      // woken OpenCode run failed with "model not found"); an OpenCode turn's own error is kept, and its messages stay
      // for the chat.
      writeInboxMessage(pm, { from: 'writer', to: 'checker', thread: 't5', hop: 1, status: 'new', text: 'Check the figures.' });
      const wake5 = bookMessageWake(pm, { roleId: 'checker', runtime: 'opencode', thread: 't5', senderName: 'Writer' }, wednesday)!;
      const keyed = fakeDeps([], { approved: [], refused: [], recorded: [] });
      const failing: StepRunDeps = {
        ...keyed,
        keys: async () => ({ byokEnv: { GOOGLE_GENERATIVE_AI_API_KEY: 'test-value' } }),
        createRuntime: (id) => {
          const rt = keyed.createRuntime(id);
          return { ...rt, createSession: async (runId: string, config: RuntimeSessionConfig) => {
            const session = await rt.createSession(runId, config);
            return { ...session, prompt: async () => {
              lastConfig = config;
              config.onCodexComplete?.({ status: 'error', error: 'Invalid params: model not found: google/example-model' });
            } } as never;
          } } as never;
        },
      };
      const failed = await runStep(pm, wake5, { late: false }, failing);
      assert.deepEqual(lastConfig?.byokEnv, { GOOGLE_GENERATIVE_AI_API_KEY: 'test-value' });
      assert.equal(failed.result.errorMessage, 'Invalid params: model not found: google/example-model');
      assert.equal(readInbox(pm, 'checker').find((m) => m.thread === 't5')?.status, 'new', 'left for the chat');

      // Codex's prompt returns once the turn is accepted; the run waits for the turn's end before the runtime goes (review
      // of #1429). A failed or interrupted turn leaves its messages new; a completed one reads them.
      const codexLike = (status: 'failed' | 'interrupted' | 'completed', events: string[]): StepRunDeps => {
        const base = fakeDeps([], { approved: [], refused: [], recorded: [] });
        return {
          ...base,
          createRuntime: () => ({
            readiness: async () => ({ usable: true, state: 'ready', detail: null, how: 'plan' }),
            createSession: async (_id: string, config: RuntimeSessionConfig) => ({
              prompt: async () => {
                config.onDispatchAccepted?.();
                setTimeout(() => {
                  events.push('completed');
                  config.onCodexComplete?.({ status, ...(status === 'completed' ? { lastAgentMessage: 'Answered.' } : {}) });
                }, 20);
              },
              respondToApproval: () => undefined,
              cancel: async () => undefined,
              dispose: () => undefined,
            }) as never,
            dispose: () => { events.push('disposed'); },
          }) as unknown as AgentRuntime,
        };
      };
      for (const [n, status] of [[6, 'failed'], [7, 'interrupted'], [8, 'completed']] as const) {
        writeInboxMessage(pm, { from: 'writer', to: 'checker', thread: `t${n}`, hop: 1, status: 'new', text: 'Check it.' });
        const wake = bookMessageWake(pm, { roleId: 'checker', runtime: 'codex', thread: `t${n}`, senderName: 'Writer' }, wednesday)!;
        const events: string[] = [];
        const report = await runStep(pm, wake, { late: false }, codexLike(status, events));
        assert.deepEqual(events, ['completed', 'disposed'], `${status}: the turn ends before the runtime is disposed`);
        assert.equal(readInbox(pm, 'checker').find((m) => m.thread === `t${n}`)?.status, status === 'completed' ? 'read' : 'new');
        assert.equal(Boolean(report.result.errorMessage), status !== 'completed', `${status}: its result is kept`);
      }
    }

    console.log('daemon/stepWake: all assertions passed');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
