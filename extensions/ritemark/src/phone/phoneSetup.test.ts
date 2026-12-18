import assert from 'node:assert/strict';
import { createServer, type ServerResponse } from 'node:http';
import { test, type TestContext } from 'node:test';
import { inspect } from 'node:util';
import { BaseTelegramClient, Long, MemoryStorage, PeersIndex, RawUpdateInfo, tl, WebSocketTransport } from '@mtcute/web';
import { createTelegramSession, endSession, startQrLogin } from './telegramSession';
import { PhoneBots } from './phoneBots';
import { createPhoneBridge } from './phoneBridge';
import { botNameFor, setupWithQr, setupWithPastedKey, turnOff } from './phoneSetup';
import { makeTempDir } from '../testing/tempDir';
import type { TelegramUpdate } from './botApi';

// Synthetic offline fixture, never a real credential.
const fakeToken = `123456:${'a'.repeat(35)}`;
const credentials = { apiId: 12345, apiHash: 'fake-api-hash' };
const target = { workspaceId: '/folder', roleId: 'writer', roleName: 'Writer', folderName: 'Northwind' };
const bot = { botId: 123456, botUsername: 'Writer1234_bot', ownerId: 42 };
/** The username the fake BotFather last accepted; getMe answers with it. */
let madeUsername: string | undefined;
const privacyUrl = 'https://ritemark.app/en/privacy#telegram';

class MemorySecrets {
  readonly values = new Map<string, string>();
  async keys() { return [...this.values.keys()]; }
  async get(key: string) { return this.values.get(key); }
  async store(key: string, value: string) { this.values.set(key, value); }
  async delete(key: string) { this.values.delete(key); }
}
class MemoryMemento {
  readonly values = new Map<string, unknown>();
  get<T>(key: string, defaultValue?: T): T { return (this.values.get(key) ?? defaultValue) as T; }
  async update(key: string, value: unknown) { this.values.set(key, value); }
}
interface ApiCall { method: string; body: Record<string, unknown>; response: ServerResponse }
function ok(response: ServerResponse, result: unknown) {
  response.writeHead(200, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify({ ok: true, result }));
}
function configure(call: ApiCall) {
  if (call.method === 'getMe') ok(call.response, { id: bot.botId, username: madeUsername ?? bot.botUsername, is_bot: true, first_name: 'Writer' });
  else ok(call.response, true);
}
async function fakeApi(t: TestContext, handle = configure) {
  const calls: ApiCall[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.ok(request.url?.startsWith(`/bot${fakeToken}/`), 'Bot API path');
    const call = { method: request.url!.split('/').pop()!, body, response };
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
  return { baseUrl: `http://127.0.0.1:${address.port}`, calls };
}

function scriptedFather(respond: (text: string, index: number) => string | undefined) {
  madeUsername = undefined;
  const transport = new WebSocketTransport();
  transport.connect = async () => assert.fail('Unexpected Telegram network connection');
  const client = createTelegramSession({ ...credentials, transport });
  const base = client._client as BaseTelegramClient;
  assert.ok(base.params.storage instanceof MemoryStorage);
  const self = { _: 'user', id: 42 } as tl.RawUser;
  const father = { _: 'user', id: 93372553, accessHash: Long.ONE, bot: true, username: 'BotFather' } as tl.RawUser;
  const rpc: string[] = [];
  const sent: string[] = [];
  let messageId = 100;
  base.notifyLoggedIn = async () => self;
  base.notifyLoggedOut = async () => {};
  base.handleClientUpdate = () => {};
  const peers = new PeersIndex();
  peers.users.set(father.id, father);
  peers.users.set(self.id, self);
  const emit = (text: string, id: number, sender = father.id, out = false) => {
    base.onRawUpdate.emit(new RawUpdateInfo({
      _: 'updateNewMessage', pts: id, ptsCount: 1,
      message: { _: 'message', id, peerId: { _: 'peerUser', userId: sender }, message: text, date: 1, out },
    }, peers));
  };
  base.call = (async (request: tl.RpcMethod) => {
    rpc.push(request._);
    switch (request._) {
      case 'auth.exportLoginToken': return { _: 'auth.loginTokenSuccess', authorization: { _: 'auth.authorization', user: self } };
      case 'users.getUsers': return [self];
      case 'contacts.resolveUsername':
        assert.equal(request.username, 'BotFather');
        return { _: 'contacts.resolvedPeer', peer: { _: 'peerUser', userId: father.id }, users: [father], chats: [] };
      case 'messages.sendMessage': {
        assert.equal(request.peer._, 'inputPeerUser');
        assert.equal((request.peer as tl.RawInputPeerUser).userId, father.id);
        const id = ++messageId;
        sent.push(request.message);
        if (/^[A-Za-z][A-Za-z0-9_]*_bot$/.test(request.message)) madeUsername = request.message;
        // Ignore outgoing, unrelated and stale messages. The reply arrives before the send RPC returns.
        emit('unrelated', id + 1, 987);
        emit('outgoing', id + 1, father.id, true);
        emit('stale', id - 1);
        const reply = respond(request.message, sent.length - 1);
        if (reply !== undefined) emit(reply, ++messageId);
        return { _: 'updates', date: 1, seq: 1, chats: [], users: [self, father], updates: [
          { _: 'updateMessageID', id, randomId: request.randomId },
          { _: 'updateNewMessage', pts: id, ptsCount: 1, message: {
            _: 'message', id, out: true, peerId: { _: 'peerUser', userId: father.id }, message: request.message, date: 1,
          } },
        ] };
      }
      case 'auth.logOut': return { _: 'auth.loggedOut' };
      default: assert.fail(`Unexpected RPC ${request._}`);
    }
  }) as typeof base.call;
  const loadPhoneHost = () => ({ createTelegramSession: (options: typeof credentials) => {
    assert.deepEqual(options, credentials);
    return client;
  }, endSession, startQrLogin });
  const checkLogout = () => {
    assert.equal(rpc.filter(call => call === 'auth.logOut').length, 1);
    assert.ok(base.destroyed);
  };
  return { loadPhoneHost, sent, checkLogout };
}
const successReplies = ['Name?', 'Username?', `Here is the key: ${fakeToken}`, 'Choose a bot', 'Send the URL', 'Privacy policy updated.'];
async function runQr(t: TestContext, respond: Parameters<typeof scriptedFather>[0], signal = new AbortController().signal, handle = configure) {
  const father = scriptedFather(respond);
  const { baseUrl, calls } = await fakeApi(t, call => {
    father.checkLogout();
    handle(call);
  });
  const bots = new PhoneBots(new MemorySecrets());
  const result = await setupWithQr({ ...credentials, extensionPath: '/extension', ...father, bots, baseUrl, usernameDigits: () => 1234 }, {
    ...target, signal, onQr: () => {}, password: () => assert.fail('Unexpected password prompt'),
  });
  father.checkLogout();
  return { result, bots, calls, sent: father.sent };
}
function checkUsername(name: string) {
  assert.match(name, /^[A-Za-z][A-Za-z0-9]*\d{4}_bot$/);
  assert.ok(name.length <= 32);
}
function checkConfiguration(calls: ApiCall[]) {
  assert.deepEqual(calls.slice(0, 3).map(({ method, body }) => [method, body]), [
    ['getMe', {}],
    ['setMyDescription', { description: 'Writer, a role in your Ritemark folder Northwind. Answers while Ritemark is open on your computer.' }],
    ['setMySettings', { can_join_groups: false }],
  ]);
}

test('QR setup extracts a shaped key, sets privacy, logs out and saves the logged-in owner', async t => {
  const { result, bots, calls, sent } = await runQr(t, (_text, index) => successReplies[index]);
  assert.deepEqual(result, { ok: true, ...bot, privacyPolicySet: true, finished: true });
  checkUsername(sent[2]);
  assert.deepEqual(sent, ['/newbot', target.roleName, sent[2], '/setprivacypolicy', `@${sent[2]}`, privacyUrl]);
  checkConfiguration(calls);
  const saved = await bots.load(target.workspaceId, target.roleId);
  assert.equal(saved?.ownerId, bot.ownerId);
  assert.ok(saved?.token === fakeToken, 'the key is saved');
  assert.equal(saved?.botUsername, bot.botUsername);
});
test('QR setup tries distinct usernames after two taken or invalid replies', async t => {
  const replies = [...successReplies.slice(0, 2), 'Sorry, this username is already taken.', 'Invalid username.', ...successReplies.slice(2)];
  const { result, sent } = await runQr(t, (_text, index) => replies[index]);
  assert.equal(result.ok, true);
  const names = sent.slice(2, 5);
  names.forEach(checkUsername);
  assert.equal(new Set(names).size, 3);
  assert.equal(sent[6], `@${names[2]}`);
});
for (const [label, replies, reason] of [
  ['three taken usernames', ['Name?', 'Username?', 'Taken', 'Taken', 'Taken'], 'name-taken'],
  ['20-bot limit', ['Sorry, you can only create 20 bots.'], 'limit'],
  ['rate limit', ['Name?', 'Username?', 'Too many attempts.'], 'too-many-attempts'],
  ['unknown token reply', ['Name?', 'Username?', 'Something changed.'], 'unknown'],
  ['overlong key', ['Name?', 'Username?', `${fakeToken}a`], 'unknown'],
] as const) {
  test(`QR setup stops safely on ${label}`, async t => {
    const { result, bots, sent, calls } = await runQr(t, (_text, index) => replies[index]);
    assert.deepEqual(result, { ok: false, error: 'botfather-stopped', reason });
    assert.equal(sent.length, replies.length);
    assert.equal(calls.length, 0);
    assert.equal(await bots.load(target.workspaceId, target.roleId), undefined);
  });
}
test('QR setup continues if privacy policy could not be set', async t => {
  const { result, sent } = await runQr(t, (_text, index) => index === 5 ? 'Error: invalid URL' : successReplies[index]);
  assert.deepEqual(result, { ok: true, ...bot, privacyPolicySet: false, finished: true });
  assert.equal(sent.at(-1), privacyUrl);
});
test('QR setup reports uncertain privacy acknowledgement without discarding the bot', async t => {
  const { result } = await runQr(t, (_text, index) => index === 5 ? 'Open the settings menu.' : successReplies[index]);
  assert.deepEqual(result, { ok: true, ...bot, privacyPolicySet: false, finished: true });
});
test('a missing BotFather reply times out and logs out', async t => {
  const deadline = new AbortController();
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  let timeouts = 0;
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    if (ms !== 30_000) return timeout(ms);
    timeouts++;
    return deadline.signal;
  });
  const { result, calls } = await runQr(t, (_text, index) => {
    if (index === 2) { setImmediate(() => deadline.abort()); return undefined; }
    return successReplies[index];
  });
  assert.equal(timeouts, 4); // Resolve the peer and wait for three replies.
  assert.deepEqual(result, { ok: false, error: 'botfather-stopped', reason: 'unknown' });
  assert.equal(calls.length, 0);
});
test('abort during the BotFather exchange logs out and saves nothing', async t => {
  const controller = new AbortController();
  const { result, bots, calls } = await runQr(t, (_text, index) => {
    if (index === 2) { controller.abort(new Error(fakeToken)); return undefined; }
    return successReplies[index];
  }, controller.signal);
  assert.deepEqual(result, { ok: false, error: 'cancelled' });
  assert.equal(calls.length, 0);
  assert.equal(await bots.load(target.workspaceId, target.roleId), undefined);
});
test('raw Telegram failures never escape in logs or results', async t => {
  const lines: string[] = [];
  const originals = [console.log, console.error, console.warn, console.info, console.debug] as const;
  const capture = (...args: unknown[]) => lines.push(inspect(args));
  [console.log, console.error, console.warn, console.info, console.debug] = Array(5).fill(capture) as typeof originals;
  try {
    const { result } = await runQr(t, () => { throw new Error(fakeToken); });
    lines.push(inspect(result), JSON.stringify(result));
    assert.deepEqual(result, { ok: false, error: 'botfather-stopped', reason: 'unknown' });
    const refused = await runQr(t, (_text, index) => successReplies[index], undefined, ({ response }) => {
      response.writeHead(401, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ ok: false, error_code: 401, description: fakeToken }));
    });
    lines.push(inspect(refused.result), JSON.stringify(refused.result));
    // BotFather already made the bot, so the result names it for the person to delete.
    assert.deepEqual(refused.result, { ok: false, error: 'key-refused', madeBot: 'Writer1234_bot' });
    assert.equal(await refused.bots.load(target.workspaceId, target.roleId), undefined);
    const completed = await runQr(t, (_text, index) => successReplies[index]);
    lines.push(inspect(completed.result), JSON.stringify(completed.result));
    assert.equal(completed.result.ok, true);
    assert.ok(lines.every(line => !line.includes(fakeToken) && !line.includes(encodeURIComponent(fakeToken))), 'no token in captured output');
  } finally {
    [console.log, console.error, console.warn, console.info, console.debug] = originals;
  }
});

function message(updateId: number, sender: number, type: 'private' | 'group' = 'private'): TelegramUpdate {
  return { update_id: updateId, message: {
    message_id: updateId, date: 1, text: 'Hello', chat: { id: sender, type },
    from: { id: sender, first_name: `Person ${sender}`, username: `person${sender}`, is_bot: false },
  } };
}
function pasteOptions(signal = new AbortController().signal) {
  return { ...target, token: fakeToken, signal, onWaitingForMessage: () => {}, confirmOwner: () => true };
}
test('pasted key with bad shape is refused before any requests', async t => {
  const { baseUrl, calls } = await fakeApi(t);
  const bots = new PhoneBots(new MemorySecrets());
  const result = await setupWithPastedKey({ bots, baseUrl }, { ...pasteOptions(), token: 'bad key' });
  assert.deepEqual(result, { ok: false, error: 'invalid-token' });
  assert.equal(calls.length, 0);
});
test('pasted key waits for confirmation, skips groups, then accepts a second user', async t => {
  const { baseUrl, calls } = await fakeApi(t, call => {
    if (call.method !== 'getUpdates') return configure(call);
    if (call.body.offset === 0) ok(call.response, [message(1, 99, 'group'), message(2, 99)]);
    else if (call.body.offset === 3) ok(call.response, [message(3, 42)]);
    // Review of #1376: before saving, the setup messages are confirmed on Telegram's side.
    else if (call.body.offset === 4 && call.body.timeout === 0) ok(call.response, []);
    else assert.fail('Unexpected offset');
  });
  const bots = new PhoneBots(new MemorySecrets());
  const seen: Array<{ firstName: string; username?: string }> = [];
  let waiting = 0;
  const result = await setupWithPastedKey({ bots, baseUrl }, {
    ...pasteOptions(), onWaitingForMessage: () => { waiting++; },
    confirmOwner: async person => {
      assert.equal(await bots.load(target.workspaceId, target.roleId), undefined);
      seen.push(person);
      return seen.length === 2;
    },
  });
  // Only getMe before the person confirmed; the description and settings change after.
  assert.deepEqual(calls.map(({ method }) => method), ['getMe', 'getUpdates', 'getUpdates', 'getUpdates', 'setMyDescription', 'setMySettings']);
  assert.deepEqual(calls[3].body, { offset: 4, timeout: 0, limit: 1, allowed_updates: ['message', 'callback_query'] }, 'the setup messages are confirmed before the bot is saved');
  assert.deepEqual(seen, [{ firstName: 'Person 99', username: 'person99' }, { firstName: 'Person 42', username: 'person42' }]);
  assert.equal(waiting, 2);
  // nextOffset is past the confirming message, so the poller won't answer it again.
  assert.deepEqual(result, { ok: true, ...bot, privacyPolicySet: false, finished: true, nextOffset: 4 });
  assert.equal((await bots.load(target.workspaceId, target.roleId))?.ownerId, 42);
});
test('pasted key aborts an in-flight long poll without saving', async t => {
  const controller = new AbortController();
  const { baseUrl } = await fakeApi(t, call => {
    if (call.method === 'getUpdates') controller.abort(new Error(fakeToken));
    else configure(call);
  });
  const bots = new PhoneBots(new MemorySecrets());
  const result = await setupWithPastedKey({ bots, baseUrl }, pasteOptions(controller.signal));
  assert.deepEqual(result, { ok: false, error: 'cancelled' });
  assert.equal(await bots.load(target.workspaceId, target.roleId), undefined);
});
test('pasted key aborts a pending owner confirmation', async t => {
  const controller = new AbortController();
  const { baseUrl } = await fakeApi(t, call => {
    if (call.method === 'getUpdates') ok(call.response, [message(1, 42)]);
    else configure(call);
  });
  const bots = new PhoneBots(new MemorySecrets());
  const result = await setupWithPastedKey({ bots, baseUrl }, {
    ...pasteOptions(controller.signal), confirmOwner: () => {
      controller.abort();
      return new Promise(() => {});
    },
  });
  assert.deepEqual(result, { ok: false, error: 'cancelled' });
  assert.equal(await bots.load(target.workspaceId, target.roleId), undefined);
});
test('turn off stops only the selected poller and removes its secret', async t => {
  const { baseUrl, calls } = await fakeApi(t, () => { /* Keep both long polls open. */ });
  const bots = new PhoneBots(new MemorySecrets());
  await bots.save({ ...target, ...bot }, fakeToken);
  await bots.save({ ...target, ...bot, roleId: 'checker', botId: 654321 }, fakeToken);
  const bridge = createPhoneBridge({
    workspaceId: target.workspaceId, bots, baseUrl, workspaceState: new MemoryMemento(),
    globalStoragePath: makeTempDir('rm-phone-turn-off-'), onUpdate: async () => {},
  });
  const states: string[] = [];
  bridge.onDidChangeState(({ bot, state }) => states.push(`${bot.roleId}:${state}`));
  try {
    await bridge.ready;
    assert.deepEqual(await turnOff({ bots, bridge }, target), { ok: true });
    assert.ok(states.includes('writer:stopped'));
    assert.ok(!states.includes('checker:stopped'));
    assert.equal(await bots.load(target.workspaceId, target.roleId), undefined);
    assert.ok(await bots.load(target.workspaceId, 'checker'));
    assert.ok(calls.every(call => call.method === 'getUpdates'));
  } finally { await bridge.stop(); }
});

test('a role name is never sent to BotFather as a command', () => {
  assert.equal(botNameFor('/deletebot'), 'deletebot');
  assert.equal(botNameFor('  //revoke\nnow '), 'revoke now');
  assert.equal(botNameFor('/'), 'Ritemark role');
  assert.equal(botNameFor('W'.repeat(80)).length, 64);
});

test('turning off removes the key even when stopping the poller fails', async () => {
  const bots = new PhoneBots(new MemorySecrets());
  await bots.save({ ...target, ...bot }, fakeToken);
  const result = await turnOff({ bots, bridge: { stopBot: async () => { throw new Error('stop failed'); } } }, target);
  assert.deepEqual(result, { ok: false, error: 'storage-error' });
  assert.equal(await bots.load(target.workspaceId, target.roleId), undefined);
});

test('a pasted key with a trailing newline is accepted', async t => {
  const { baseUrl } = await fakeApi(t, call => {
    if (call.method !== 'getUpdates') return configure(call);
    ok(call.response, [message(1, 42)]);
  });
  const bots = new PhoneBots(new MemorySecrets());
  const result = await setupWithPastedKey({ bots, baseUrl }, { ...pasteOptions(), token: `${fakeToken}\n` });
  assert.equal(result.ok, true);
});
