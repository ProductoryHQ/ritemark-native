import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import * as path from 'node:path';
import { inspect } from 'node:util';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { makeTempDir } from '../testing/tempDir';
import { BotApi, BotApiError, type TelegramUpdate, type TelegramMessage } from './botApi';
import { PhoneBots, type PhoneBotRecord } from './phoneBots';
import { PhoneLock } from './phoneLock';
import { PhonePoller, type PhonePollerDeps, type PhoneState, MAX_HANDLER_ATTEMPTS } from './phonePoller';
import { createPhoneBridge, phoneBridgeFor } from './phoneBridge';

// Deliberately synthetic; these tests never touch Telegram or real SecretStorage.
const fixtureKey = '123456:fake-for-local-tests-only';
const ownerId = 42;
const botId = 123456;
const record: PhoneBotRecord = { workspaceId: '/folder', roleId: 'writer', botUsername: 'writer_bot', botId, ownerId };

class MemorySecrets {
  readonly values = new Map<string, string>();
  async keys() { return [...this.values.keys()]; }
  async get(key: string) { return this.values.get(key); }
  async store(key: string, value: string) { this.values.set(key, value); }
  async delete(key: string) { this.values.delete(key); }
}

class MemoryMemento {
  readonly values = new Map<string, unknown>();
  get<T>(key: string, defaultValue?: T): T {
    return (this.values.get(key) ?? defaultValue) as T;
  }
  async update(key: string, value: unknown) { this.values.set(key, value); }
}

function message(updateId: number, sender = ownerId, chatType: 'private' | 'group' = 'private'): TelegramUpdate {
  return {
    update_id: updateId,
    message: {
      message_id: updateId,
      from: { id: sender, first_name: 'Person', is_bot: false },
      chat: { id: sender, type: chatType },
      date: 1,
      text: 'Hello',
    },
  };
}

function callback(updateId: number, sender = ownerId, chatType: 'private' | 'group' = 'private'): TelegramUpdate {
  return {
    update_id: updateId,
    callback_query: {
      id: String(updateId), from: { id: sender, first_name: 'Person', is_bot: false },
      message: { ...message(updateId, botId, chatType).message!, chat: { id: sender, type: chatType } }, data: 'yes',
    },
  };
}

function json(response: ServerResponse, body: unknown, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

function ok(response: ServerResponse, result: unknown) {
  json(response, { ok: true, result });
}

interface Call {
  method: string;
  body: Record<string, unknown>;
  response: ServerResponse;
  at: number;
}

async function fakeApi(t: TestContext, handle: (call: Call) => void) {
  const calls: Call[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const url = request.url ?? '';
    const method = url.startsWith(`/file/bot${fixtureKey}/`) ? 'download' : url.split('/').pop()!;
    assert.ok(url.startsWith(`/bot${fixtureKey}/`) || url.startsWith(`/file/bot${fixtureKey}/`), 'Bot API path');
    const call = { method, body, response, at: Date.now() };
    calls.push(call);
    handle(call);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return { api: new BotApi(fixtureKey, baseUrl), baseUrl, calls };
}

async function eventually(predicate: () => boolean, description: string) {
  const end = Date.now() + 4000;
  while (!predicate() && Date.now() < end) await delay(5);
  assert.ok(predicate(), description);
}

function poller(api: BotApi, memento: MemoryMemento, lock: PhoneLock, overrides: Partial<PhonePollerDeps> = {}) {
  const states: PhoneState[] = [];
  const handled: number[] = [];
  const instance = new PhonePoller({
    api, botId, ownerId, memento,
    acquireLock: id => lock.acquireLock(id),
    onUpdate: async update => { handled.push(update.update_id); },
    onStateChange: state => states.push(state),
    ...overrides,
  });
  instance.start();
  return { instance, states, handled };
}

test('typed Bot API methods send the expected Telegram parameters', async t => {
  const { api, calls } = await fakeApi(t, call => {
    switch (call.method) {
      case 'getMe': ok(call.response, { id: botId, username: record.botUsername }); break;
      case 'getUpdates': ok(call.response, [message(1)]); break;
      case 'sendMessage': ok(call.response, message(1).message); break;
      case 'getFile': ok(call.response, { file_id: 'photo', file_unique_id: 'unique', file_path: 'photos/one.jpg' }); break;
      case 'download': call.response.end('file bytes'); break;
      default: ok(call.response, true);
    }
  });
  assert.equal((await api.getMe()).id, botId);
  assert.deepEqual(await api.getUpdates(0), [message(1)]);
  const keyboard = [[{ text: 'Yes', callback_data: 'yes' }]];
  assert.deepEqual(await api.sendMessage(ownerId, 'Hello', keyboard), message(1).message);
  await api.sendMessage(ownerId, 'Hello');
  assert.equal(await api.answerCallbackQuery('123', 'Done'), true);
  assert.equal(await api.sendChatAction(ownerId, 'typing'), true);
  const file = await api.getFile('photo');
  assert.equal((await api.downloadFile(file.file_path!)).toString(), 'file bytes');
  assert.equal(await api.setMySettings({ can_join_groups: false }), true);
  assert.equal(await api.setMyDescription('Writer'), true);
  assert.deepEqual(calls.map(call => [call.method, call.body]), [
    ['getMe', {}],
    ['getUpdates', { offset: 0, timeout: 50, allowed_updates: ['message', 'callback_query'] }],
    ['sendMessage', { chat_id: ownerId, text: 'Hello', reply_markup: { inline_keyboard: keyboard } }],
    ['sendMessage', { chat_id: ownerId, text: 'Hello' }],
    ['answerCallbackQuery', { callback_query_id: '123', text: 'Done' }],
    ['sendChatAction', { chat_id: ownerId, action: 'typing' }],
    ['getFile', { file_id: 'photo' }],
    ['download', {}],
    ['setMySettings', { can_join_groups: false }],
    ['setMyDescription', { description: 'Writer' }],
  ]);
});

test('API and transport errors expose no credential even when the server echoes it', async t => {
  const lines: string[] = [];
  const originals = [console.log, console.error, console.warn, console.info, console.debug] as const;
  const capture = (...args: unknown[]) => lines.push(inspect(args));
  [console.log, console.error, console.warn, console.info, console.debug] = Array(5).fill(capture) as typeof originals;
  try {
    const { api } = await fakeApi(t, ({ method, response }) => {
      if (method === 'getMe') {
        json(response, { ok: false, error_code: 429, description: fixtureKey, parameters: { retry_after: 2 } }, 429);
      } else if (method === 'getUpdates') {
        response.destroy();
      } else if (method === 'download') {
        response.destroy();
      } else {
        response.end(`malformed: ${fixtureKey}`);
      }
    });
    const check = (error: unknown) => {
      lines.push(inspect(error), String(error), JSON.stringify(error));
      return true;
    };
    await assert.rejects(api.getMe(), error => {
      assert.ok(error instanceof BotApiError);
      assert.equal(error.error_code, 429);
      assert.equal(error.retry_after, 2);
      return check(error);
    });
    await assert.rejects(api.getUpdates(0), check);
    await assert.rejects(api.sendMessage(ownerId, 'hello'), check);
    await assert.rejects(api.downloadFile('voice/one.ogg'), check);
    await assert.rejects(api.downloadFile('../bad'), check);
    assert.ok(lines.every(line => !line.includes(fixtureKey) && !line.includes(encodeURIComponent(fixtureKey))));
  } finally {
    [console.log, console.error, console.warn, console.info, console.debug] = originals;
  }
});

test('SecretStorage round trip, folder isolation, replace and remove', async () => {
  const secrets = new MemorySecrets();
  const bots = new PhoneBots(secrets);
  const otherRole = { ...record, roleId: 'checker', botId: 99 };
  const otherFolder = { ...record, workspaceId: '/other' };
  await secrets.store('unrelated', 'leave alone');
  await bots.save(record, fixtureKey);
  await bots.save(otherRole, fixtureKey);
  await bots.save(otherFolder, fixtureKey);
  assert.equal(secrets.values.size, 4);
  assert.deepEqual(await bots.load(record.workspaceId, record.roleId), { ...record, token: fixtureKey });
  assert.deepEqual(await bots.list(record.workspaceId), [{ ...record, token: fixtureKey }, { ...otherRole, token: fixtureKey }]);
  assert.deepEqual(await bots.list(otherFolder.workspaceId), [{ ...otherFolder, token: fixtureKey }]);
  await bots.save({ ...record, ownerId: 100 }, fixtureKey);
  assert.equal((await bots.load(record.workspaceId, record.roleId))?.ownerId, 100);
  await bots.remove(record.workspaceId, record.roleId);
  assert.equal(await bots.load(record.workspaceId, record.roleId), undefined);
  assert.equal((await bots.list(record.workspaceId)).length, 1);
  assert.equal(await secrets.get('unrelated'), 'leave alone');
});

test('one damaged saved bot does not hide the others', async () => {
  const secrets = new MemorySecrets();
  const bots = new PhoneBots(secrets);
  const otherRole = { ...record, roleId: 'checker', botId: 99 };
  await bots.save(record, fixtureKey);
  await bots.save(otherRole, fixtureKey);
  const damaged = [...secrets.values.keys()].find(name => name.endsWith('.checker'))!;
  await secrets.store(damaged, 'not json');
  assert.deepEqual(await bots.list(record.workspaceId), [{ ...record, token: fixtureKey }]);
});

test('only private owner messages and callbacks are handled; offset survives restart', async t => {
  const { api, calls } = await fakeApi(t, ({ body, response }) => {
    if (body.offset === 0) ok(response, [
      message(10), message(11, 99), message(12, ownerId, 'group'),
      callback(13), callback(14, 99), callback(15, ownerId, 'group'), { update_id: 16 },
      { ...callback(17), callback_query: { ...callback(17).callback_query!, message: undefined } },
      { ...callback(18), callback_query: { ...callback(18).callback_query!, message: { ...callback(18).callback_query!.message!, chat: undefined } as unknown as TelegramMessage } },
    ]);
    // Keep the new long poll open until stop aborts it.
  });
  const memo = new MemoryMemento();
  const lock = new PhoneLock(makeTempDir('rm-phone-filter-'));
  const first = poller(api, memo, lock);
  try {
    await eventually(() => calls.length >= 2, 'offset acknowledged');
    assert.deepEqual(first.handled, [10, 13, 17, 18]);
    assert.equal(calls[1].body.offset, 19);
  } finally { await first.instance.stop(); }
  const second = poller(api, memo, lock);
  try {
    await eventually(() => calls.length >= 3, 'second poller started');
    assert.equal(calls[2].body.offset, 19);
    assert.deepEqual(second.handled, []);
  } finally { await second.instance.stop(); }
});

test('a failed handler never acknowledges that update or the rest of the batch', async t => {
  const { api, calls } = await fakeApi(t, ({ body, response }) => {
    if (calls.length === 1) ok(response, [message(10), message(11), message(12)]);
    else assert.equal(body.offset, 11);
  });
  const memo = new MemoryMemento();
  const lock = new PhoneLock(makeTempDir('rm-phone-handler-'));
  const handled: number[] = [];
  const { instance } = poller(api, memo, lock, {
    onUpdate: async update => {
      handled.push(update.update_id);
      if (update.update_id === 11) throw new Error('handler failure');
    },
    sleep: async () => {},
  });
  try {
    await eventually(() => calls.length >= 2, 'failed update retried');
    assert.deepEqual(handled, [10, 11]);
    assert.equal(calls[1].body.offset, 11);
    assert.deepEqual([...memo.values.values()], [11]);
  } finally { await instance.stop(); }
});

test('a message whose handler keeps failing is skipped after MAX_HANDLER_ATTEMPTS, so later messages arrive', async t => {
  const { api, calls } = await fakeApi(t, ({ body, response }) => {
    if (body.offset === 0 || body.offset === 11) ok(response, [message(11), message(12)]);
  });
  const memo = new MemoryMemento();
  const lock = new PhoneLock(makeTempDir('rm-phone-poison-'));
  const handled: number[] = [];
  const { instance } = poller(api, memo, lock, {
    onUpdate: async update => {
      handled.push(update.update_id);
      if (update.update_id === 11) throw new Error('handler failure');
    },
    sleep: async () => {},
  });
  try {
    await eventually(() => handled.includes(12), 'later message handled');
    assert.deepEqual(handled.filter(id => id === 11).length, MAX_HANDLER_ATTEMPTS);
    await eventually(() => [...memo.values.values()].includes(13), 'offset past both');
  } finally { await instance.stop(); }
});

test('stop holds the lease until a resolved handler saves its offset', async t => {
  const { api, calls } = await fakeApi(t, ({ response }) => ok(response, [message(10)]));
  const memo = new MemoryMemento();
  const dir = makeTempDir('rm-phone-stop-handler-');
  const lock = new PhoneLock(dir);
  let handlerSignal: AbortSignal | undefined;
  let finish!: () => void;
  const handled = new Promise<void>(resolve => { finish = resolve; });
  const { instance } = poller(api, memo, lock, {
    onUpdate: async (_update, signal) => {
      handlerSignal = signal;
      await handled;
    },
  });
  try {
    await eventually(() => !!handlerSignal, 'handler started');
    assert.equal(memo.values.size, 0);
    const stopped = instance.stop();
    assert.equal(handlerSignal!.aborted, true);
    assert.equal(new PhoneLock(dir).acquireLock(botId), undefined);
    finish();
    await stopped;
    assert.deepEqual([...memo.values.values()], [11]);
    assert.equal(calls.length, 1);
    const next = new PhoneLock(dir).acquireLock(botId);
    assert.ok(next, 'the saved offset precedes releasing the lock');
    next.release();
  } finally {
    finish();
    await instance.stop();
  }
});

test('a failed offset write is retried before another poll without repeating the handler', async t => {
  const { api, calls } = await fakeApi(t, ({ body, response }) => {
    if (body.offset === 0) ok(response, [message(10)]);
  });
  const memo = new MemoryMemento();
  const updateOffset = memo.update.bind(memo);
  let attempts = 0;
  memo.update = async (key, value) => {
    if (++attempts === 1) throw new Error('memento write failed');
    await updateOffset(key, value);
  };
  const { instance, handled } = poller(api, memo, new PhoneLock(makeTempDir('rm-phone-memento-')), {
    sleep: async () => {},
  });
  try {
    await eventually(() => calls.length >= 2, 'offset write retried');
    assert.equal(attempts, 2);
    assert.deepEqual(handled, [10]);
    assert.equal(calls[1].body.offset, 11);
  } finally { await instance.stop(); }
});

for (const [code, state] of [[409, 'other-computer'], [401, 'key-refused']] as const) {
  test(`${code} reports ${state} and stops polling`, async t => {
    const { api, calls } = await fakeApi(t, ({ response }) => {
      json(response, { ok: false, error_code: code, description: fixtureKey }, code);
    });
    const lock = new PhoneLock(makeTempDir('rm-phone-terminal-'));
    const { instance, states } = poller(api, new MemoryMemento(), lock);
    try {
      await eventually(() => states.includes(state), 'terminal state');
      await delay(30);
      assert.equal(calls.length, 1);
      const lease = lock.acquireLock(botId);
      assert.ok(lease, 'terminal poller released the lock');
      lease.release();
    } finally { await instance.stop(); }
    assert.equal(states.at(-1), state);
  });
}

test('429 waits retry_after before making the next poll', async t => {
  const { api, calls } = await fakeApi(t, ({ response }) => {
    if (calls.length === 1) json(response, { ok: false, error_code: 429, parameters: { retry_after: 1 } }, 429);
  });
  const { instance, states } = poller(api, new MemoryMemento(), new PhoneLock(makeTempDir('rm-phone-rate-')));
  try {
    await eventually(() => states.includes('retrying'), 'rate limited');
    await delay(100);
    assert.equal(calls.length, 1);
    await eventually(() => calls.length === 2, 'retry after a second');
    assert.ok(calls[1].at - calls[0].at >= 1000);
  } finally { await instance.stop(); }
});

test('network failures use exponential backoff capped at 60 seconds', async t => {
  const { api } = await fakeApi(t, ({ response }) => response.destroy());
  const waits: number[] = [];
  const { instance } = poller(api, new MemoryMemento(), new PhoneLock(makeTempDir('rm-phone-network-')), {
    sleep: async (ms, signal) => {
      waits.push(ms);
      if (waits.length >= 8) await delay(60_000, undefined, { signal });
    },
  });
  try {
    await eventually(() => waits.length >= 8, 'network backoff');
    assert.deepEqual(waits, [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  } finally { await instance.stop(); }
});

test('two windows use one lock, and the waiting poller takes over after stop', async t => {
  let firstClosed = false;
  const { api, calls } = await fakeApi(t, ({ response }) => {
    if (calls.length === 1) response.once('close', () => { firstClosed = true; });
  });
  const dir = makeTempDir('rm-phone-two-windows-');
  const memo = new MemoryMemento();
  const a = poller(api, memo, new PhoneLock(dir));
  const waits: number[] = [];
  const b = poller(api, memo, new PhoneLock(dir), {
    sleep: async (ms, signal) => { waits.push(ms); await delay(10, undefined, { signal }); },
  });
  try {
    await eventually(() => calls.length === 1 && waits.length >= 2, 'one window polling and other waiting');
    assert.ok(b.states.includes('waiting-for-lock'));
    assert.ok(waits.every(ms => ms === 30_000));
    await a.instance.stop();
    await eventually(() => firstClosed && calls.length === 2, 'aborted request and takeover');
    assert.ok(b.states.includes('polling'));
  } finally {
    await a.instance.stop();
    await b.instance.stop();
  }
});

test('fresh heartbeat holds the lease; a stale lock is replaced and old release cannot remove the replacement', t => {
  const dir = makeTempDir('rm-phone-stale-');
  const a = new PhoneLock(dir);
  const b = new PhoneLock(dir);
  const file = path.join(dir, 'phone', 'locks', `${botId}.lock`);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const first = a.acquireLock(botId)!;
  try {
    assert.ok(first.isHeld());
    const nearlyStale = new Date(Date.now() - 80_000);
    fs.utimesSync(file, nearlyStale, nearlyStale);
    t.mock.timers.tick(15_000);
    assert.ok(Date.now() - fs.statSync(file).mtimeMs < 5000);
    assert.equal(b.acquireLock(botId), undefined);
    const stale = new Date(Date.now() - 91_000);
    fs.utimesSync(file, stale, stale);
    const second = b.acquireLock(botId);
    assert.ok(second, 'stale lock replaced');
    try {
      assert.equal(first.isHeld(), false);
      assert.equal(first.signal.aborted, true);
      first.release();
      assert.equal(second.isHeld(), true);
      assert.equal(a.acquireLock(botId), undefined);
    } finally { second.release(); }
    assert.equal(fs.existsSync(file), false);
  } finally { first.release(); }
});

test('bridge starts saved bots only for its folder and emits safe state changes', async t => {
  const { baseUrl, calls } = await fakeApi(t, ({ body, response }) => {
    if (body.offset === 0) ok(response, [message(1)]);
  });
  const bots = new PhoneBots(new MemorySecrets());
  await bots.save(record, fixtureKey);
  await bots.save({ ...record, workspaceId: '/other' }, fixtureKey);
  const handled: number[] = [];
  const started: number[] = [];
  const states: string[] = [];
  const bridge = createPhoneBridge({
    workspaceId: record.workspaceId, bots, baseUrl, workspaceState: new MemoryMemento(),
    globalStoragePath: makeTempDir('rm-phone-bridge-'),
    onStart: async (bot, api, signal) => {
      assert.deepEqual(bot, record);
      assert.ok(api instanceof BotApi);
      assert.equal(signal.aborted, false);
      started.push(bot.botId);
    },
    onUpdate: async (bot, update, api) => {
      assert.deepEqual(bot, record);
      assert.ok(api instanceof BotApi);
      handled.push(update.update_id);
    },
  });
  const subscription = bridge.onDidChangeState(event => {
    states.push(JSON.stringify(event));
  });
  try {
    await bridge.ready;
    await eventually(() => calls.length === 2, 'saved bot long polling');
    assert.deepEqual(handled, [1]);
    assert.deepEqual(started, [record.botId]);
    assert.equal(calls[1].body.offset, 2);
    assert.ok(states.some(state => state.includes('polling')));
    assert.ok(states.every(state => !state.includes(fixtureKey)));
    subscription.dispose();
    const seen = states.length;
    await bridge.stop();
    assert.equal(states.length, seen);
  } finally { await bridge.stop(); }
});

test('a newly saved bot starts on the existing folder bridge at its stored offset', async t => {
  const { baseUrl, calls } = await fakeApi(t, () => { /* Keep the long poll open. */ });
  const bots = new PhoneBots(new MemorySecrets());
  const memory = new MemoryMemento();
  const bridge = createPhoneBridge({
    workspaceId: record.workspaceId, bots, baseUrl, workspaceState: memory,
    globalStoragePath: makeTempDir('rm-phone-bridge-new-'),
    onUpdate: async () => { assert.fail('Unexpected update'); },
  });
  try {
    await bridge.ready;
    assert.equal(phoneBridgeFor(record.workspaceId), bridge);
    await bots.save(record, fixtureKey);
    await memory.update(`ritemark.phone.offset.${record.botId}`, 10);
    await bridge.startBot(record.roleId);
    await eventually(() => calls.length === 1, 'new bot long polling');
    assert.equal(calls[0].body.offset, 10);
    assert.equal(bridge.stateFor(record.roleId), 'polling');
    await bridge.stopBot(record.workspaceId, record.roleId);
    assert.equal(bridge.stateFor(record.roleId), undefined);
  } finally { await bridge.stop(); }
  assert.equal(phoneBridgeFor(record.workspaceId), undefined);
});

test('a newly created bridge is announced, so setup can follow its states (PR 3b)', async t => {
  const { onDidRegisterPhoneBridge } = await import('./phoneBridge');
  const seen: string[] = [];
  const subscription = onDidRegisterPhoneBridge(workspaceId => { seen.push(workspaceId); });
  const bots = new PhoneBots(new MemorySecrets());
  const bridge = createPhoneBridge({
    workspaceId: '/announced', bots, workspaceState: new MemoryMemento(),
    globalStoragePath: makeTempDir('rm-phone-announce-'), onUpdate: async () => {},
  });
  t.after(async () => { subscription.dispose(); await bridge.stop(); });
  assert.deepEqual(seen, ['/announced']);
  assert.equal(phoneBridgeFor('/announced'), bridge);
});
