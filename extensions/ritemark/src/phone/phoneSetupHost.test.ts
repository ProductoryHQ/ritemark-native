import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhoneBots } from './phoneBots';
import { PhoneSetupHost } from './phoneSetupHost';
import type { PhoneMessage, PhoneRequest } from './phoneProtocol';
import type { PhoneState } from './phonePoller';

const record = { workspaceId: '/folder', roleId: 'writer', botUsername: 'writer_bot', botId: 123, ownerId: 42 };
const target = { roleId: 'writer', requestId: 'request' };
const success = { ok: true, botUsername: record.botUsername, botId: record.botId, ownerId: record.ownerId, privacyPolicySet: true, finished: true } as const;

function fixture(overrides: Partial<ConstructorParameters<typeof PhoneSetupHost>[0]> = {}) {
  const values = new Map<string, string>();
  const offsets = new Map<string, unknown>();
  const bots = new PhoneBots({
    keys: async () => [...values.keys()],
    get: async key => values.get(key),
    store: async (key, value) => { values.set(key, value); },
    delete: async key => { values.delete(key); },
  });
  const messages: PhoneMessage[] = [];
  const calls: string[] = [];
  let state: PhoneState = 'polling';
  const bridge = {
    ready: Promise.resolve(),
    stateFor: () => state,
    onDidChangeState: () => ({ dispose() {} }),
    stopBot: async () => { calls.push('stop'); },
    startBot: async () => {
      calls.push('start');
      assert.equal(offsets.get('ritemark.phone.offset.123'), 8);
    },
  };
  const host = new PhoneSetupHost({
    workspaceId: record.workspaceId, folderName: 'Northwind', extensionPath: '/extension', bots,
    workspaceState: {
      get: <T>(key: string, defaultValue?: T) => (offsets.get(key) ?? defaultValue) as T,
      update: async (key, value) => { calls.push('offset'); offsets.set(key, value); },
    },
    roleName: role => role === 'writer' ? 'Writer' : undefined,
    post: message => { messages.push(message); },
    identity: () => null,
    bridge: () => bridge,
    ...overrides,
  });
  return { host, messages, bots, calls, setState: (next: PhoneState) => { state = next; },
    send: (action: Omit<PhoneRequest, 'roleId' | 'requestId'> & Record<string, unknown>) => host.handle({ ...target, ...action } as PhoneRequest) };
}

test('no identity offers the pasted key only and never calls QR setup', async () => {
  const f = fixture({ qr: async () => { assert.fail('QR called'); } });
  await f.send({ type: 'roles/phone-state' });
  assert.deepEqual(f.messages[0], { ...target, type: 'roles/phone-state-result', state: { status: 'off' }, qrAvailable: false });
  await f.send({ type: 'roles/phone-qr' });
  assert.ok(f.messages.some(m => m.type === 'roles/phone-step' && m.step.kind === 'error'));
});

test('pasted setup waits for owner, stores next offset before starting the bridge, and reports on', async () => {
  let f: ReturnType<typeof fixture>;
  f = fixture({ paste: async (deps, options) => {
    options.onWaitingForMessage();
    assert.equal(await options.confirmOwner({ firstName: 'Person', username: 'person' }), true);
    await deps.bots.save(record, 'synthetic');
    return { ...success, nextOffset: 8 };
  } });
  const pending = f.send({ type: 'roles/phone-paste', key: 'synthetic' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.messages.map(m => m.type === 'roles/phone-step' && m.step.kind), ['connecting', 'waiting', 'owner']);
  await f.send({ type: 'roles/phone-owner', yes: true });
  await pending;
  assert.deepEqual(f.calls, ['stop', 'offset', 'start']);
  assert.deepEqual(f.messages.at(-1), { ...target, type: 'roles/phone-state-result', state: { status: 'on', botUsername: record.botUsername }, qrAvailable: false, turnedOff: false, error: undefined });
  for (const [polling, status] of [['other-computer', 'other-computer'], ['key-refused', 'stopped-working']] as const) {
    f.setState(polling);
    await f.send({ type: 'roles/phone-state' });
    const message = f.messages.at(-1);
    assert.ok(message?.type === 'roles/phone-state-result');
    assert.equal(message.state.status, status);
  }
  await f.send({ type: 'roles/phone-off' });
  assert.equal(await f.bots.load(record.workspaceId, record.roleId), undefined);
  assert.deepEqual(f.calls, ['stop', 'offset', 'start', 'stop']);
  assert.deepEqual(f.messages.at(-1), { ...target, type: 'roles/phone-state-result', state: { status: 'off' }, qrAvailable: false, turnedOff: true, error: undefined });
});

test('QR refresh and password are driven by host callbacks; a made bot failure has safe wording', async () => {
  const f = fixture({
    identity: () => ({ apiId: 1, apiHash: 'synthetic' }),
    qr: async (_deps, options) => {
      options.onQr('tg://login?token=first', new Date());
      options.onQr('tg://login?token=second', new Date());
      assert.equal(await options.password(''), 'synthetic');
      return { ok: false, error: 'telegram-error', madeBot: 'writer_bot' };
    },
  });
  const pending = f.send({ type: 'roles/phone-qr' });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.messages.filter(m => m.type === 'roles/phone-step').map(m => m.step), [
    { kind: 'connecting' }, { kind: 'qr', url: 'tg://login?token=first' },
    { kind: 'qr', url: 'tg://login?token=second' }, { kind: 'password', invalid: false },
  ]);
  await f.send({ type: 'roles/phone-password', password: 'synthetic' });
  await pending;
  assert.deepEqual(f.messages.at(-2), { ...target, type: 'roles/phone-step',
    step: { kind: 'error', message: "Couldn't connect to Telegram. Try again.", madeBot: 'writer_bot' } });
});

test('cancel and No, start over release pending callbacks', async () => {
  const f = fixture({ paste: async (_deps, options) => {
    await assert.rejects(async () => options.confirmOwner({ firstName: 'Person' }));
    assert.equal(options.signal.aborted, true);
    return { ok: false, error: 'cancelled' };
  } });
  for (const action of [{ type: 'roles/phone-owner', yes: false }, { type: 'roles/phone-cancel' }] as const) {
    const pending = f.send({ type: 'roles/phone-paste', key: 'synthetic' });
    await new Promise(resolve => setImmediate(resolve));
    await f.send(action);
    await pending;
    assert.deepEqual(f.messages.at(-2), { ...target, type: 'roles/phone-step', step: { kind: 'cancelled' } });
  }
});

test('an unknown phone message or a wrong field type is dropped before anything starts', async () => {
  const f = fixture({
    paste: async () => { assert.fail('paste called'); },
    qr: async () => { assert.fail('QR called'); },
  });
  await f.send({ type: 'roles/phone-unknown' });
  await f.send({ type: 'roles/phone-paste', key: 42 });
  await f.send({ type: 'roles/phone-password', password: { secret: true } });
  await f.send({ type: 'roles/phone-owner', yes: 'yes' });
  assert.deepEqual(f.messages, []);
  assert.deepEqual(f.calls, []);
});
