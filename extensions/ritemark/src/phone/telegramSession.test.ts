import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { BaseTelegramClient, MemoryStorage, tl, WebSocketTransport } from '@mtcute/web';
import { createTelegramSession, endSession, startQrLogin } from './telegramSession';

const fakeCredentials = { apiId: 12345, apiHash: 'fake-api-hash' };

function offlineSession() {
  const transport = new WebSocketTransport();
  transport.connect = async () => assert.fail('Unexpected network connection');
  const client = createTelegramSession({ ...fakeCredentials, transport });
  const base = client._client as BaseTelegramClient;
  assert.equal(base.params.transport, transport);
  assert.ok(base.params.storage instanceof MemoryStorage);
  return { client, base };
}

test('prepares memory storage and WASM crypto without connecting', async () => {
  const { client, base } = offlineSession();
  try {
    assert.equal(base.platform.isOnline(), true);
    assert.ok(typeof WebSocket === 'function');
    await client.prepare();
    const input = Buffer.from('local crypto check');
    assert.deepEqual(Buffer.from(base.crypto.sha256(input)), createHash('sha256').update(input).digest());
  } finally {
    await client.destroy();
  }
});

test('QR login exposes a Telegram login URL and logout sends the RPC before destruction', async () => {
  const { client, base } = offlineSession();
  const calls: string[] = [];
  const expires = Math.floor(Date.now() / 1000) + 60;
  const self = { _: 'user', id: 42 } as tl.RawUser;
  let exported = false;
  base.call = (async (request: tl.RpcMethod) => {
    calls.push(request._);
    switch (request._) {
      case 'auth.exportLoginToken':
        assert.equal(request.apiId, fakeCredentials.apiId);
        assert.equal(request.apiHash, fakeCredentials.apiHash);
        if (exported) return { _: 'auth.loginTokenSuccess', authorization: { _: 'auth.authorization', user: self } };
        exported = true;
        return { _: 'auth.loginToken', token: new Uint8Array([1, 2, 3]), expires };
      case 'users.getUsers': return [self];
      case 'auth.logOut': return { _: 'auth.loggedOut' };
      default: assert.fail(`Unexpected RPC ${request._}`);
    }
  }) as typeof base.call;
  base.notifyLoggedIn = async () => self;
  base.notifyLoggedOut = async () => {};
  let qrCount = 0;
  try {
    const user = await startQrLogin(client, {
      onQr(url, expiry) {
        qrCount++;
        assert.equal(url, 'tg://login?token=AQID');
        assert.equal(expiry.getTime(), expires * 1000);
        setImmediate(() => base.onServerUpdate.emit({ _: 'updateShort', update: { _: 'updateLoginToken' }, date: 0 }));
      },
      password: () => assert.fail('Unexpected password prompt'),
    });
    assert.equal(user.id, self.id);
    assert.equal(qrCount, 1);
  } finally {
    await endSession(client);
  }
  assert.deepEqual(calls, ['auth.exportLoginToken', 'auth.exportLoginToken', 'users.getUsers', 'auth.logOut']);
  assert.ok(base.destroyed);
});

test('SESSION_PASSWORD_NEEDED requests the password with its hint and checks it', async () => {
  const { client, base } = offlineSession();
  const self = { _: 'user', id: 42 } as tl.RawUser;
  const hints: string[] = [];
  let attempts = 0;
  let invalid = 0;
  base.call = (async (request: tl.RpcMethod) => {
    switch (request._) {
      case 'auth.exportLoginToken': throw new tl.RpcError(401, 'SESSION_PASSWORD_NEEDED');
      case 'account.getPassword': return { _: 'account.password', hint: 'fake hint' };
      case 'auth.checkPassword':
        if (++attempts === 1) throw new tl.RpcError(400, 'PASSWORD_HASH_INVALID');
        return { _: 'auth.authorization', user: self };
      case 'auth.logOut': return { _: 'auth.loggedOut' };
      default: assert.fail(`Unexpected RPC ${request._}`);
    }
  }) as typeof base.call;
  base.computeSrpParams = async (_request, password) => {
    assert.equal(password, 'fake password');
    return { _: 'inputCheckPasswordSRP', srpId: 0n, A: new Uint8Array(), M1: new Uint8Array() } as unknown as tl.RawInputCheckPasswordSRP;
  };
  base.notifyLoggedIn = async () => self;
  base.notifyLoggedOut = async () => {};
  try {
    const user = await startQrLogin(client, {
      onQr: () => assert.fail('Unexpected QR refresh'),
      password: async hint => { hints.push(hint); return 'fake password'; },
      onInvalidPassword: () => { invalid++; },
    });
    assert.equal(user.id, self.id);
    assert.equal(invalid, 1);
    assert.deepEqual(hints, ['fake hint', 'fake hint']);
    assert.equal(attempts, 2);
  } finally {
    await endSession(client);
  }
});

test('logout and destruction failures do not escape endSession', async () => {
  const { client, base } = offlineSession();
  const calls: string[] = [];
  base.call = (async (request: tl.RpcMethod) => {
    calls.push(request._);
    throw new Error('Offline');
  }) as typeof base.call;
  const destroy = base.destroy.bind(base);
  base.destroy = async () => {
    calls.push('destroy');
    await destroy();
    throw new Error('Teardown failed');
  };
  await endSession(client);
  assert.deepEqual(calls, ['auth.logOut', 'destroy']);
  assert.ok(base.destroyed);
});

test('a stalled logout still destroys and clears the memory session', async t => {
  const { client, base } = offlineSession();
  const storage = base.params.storage as MemoryStorage;
  await storage.authKeys.set(2, new Uint8Array([1, 2, 3]));
  let logoutCalled = false;
  base.call = ((request: tl.RpcMethod) => {
    assert.equal(request._, 'auth.logOut');
    logoutCalled = true;
    return new Promise(() => {});
  }) as typeof base.call;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ending = endSession(client);
  t.mock.timers.tick(10_000);
  await ending;
  assert.ok(logoutCalled);
  assert.ok(base.destroyed);
  assert.equal(await storage.authKeys.get(2), null);
});

test('the caller can cancel a pending QR log-in', async () => {
  const { client, base } = offlineSession();
  const expires = Math.floor(Date.now() / 1000) + 60;
  base.call = (async (request: tl.RpcMethod) => {
    switch (request._) {
      case 'auth.exportLoginToken': return { _: 'auth.loginToken', expires, token: new Uint8Array([1]) };
      case 'auth.logOut': return { _: 'auth.loggedOut' };
      default: return { _: 'boolTrue' };
    }
  }) as typeof base.call;
  base.notifyLoggedOut = async () => {};
  const controller = new AbortController();
  try {
    const login = startQrLogin(client, {
      onQr: () => { controller.abort(); },
      password: () => assert.fail('Unexpected password request'),
      signal: controller.signal,
    });
    await assert.rejects(login);
  } finally {
    await endSession(client);
  }
});
