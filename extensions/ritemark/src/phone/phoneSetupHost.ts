import type { Memento } from 'vscode';
import type { PhoneBots } from './phoneBots';
import { onDidRegisterPhoneBridge, phoneBridgeFor } from './phoneBridge';
import { setupWithQr, setupWithPastedKey, turnOff, type PhoneSetupResult } from './phoneSetup';
import { telegramAppIdentity } from './telegramApp';
import type { PhoneMessage, PhoneRequest, PhoneSetupStep, RolePhoneState } from './phoneProtocol';

interface Deps {
  workspaceId: string;
  folderName: string;
  extensionPath: string;
  bots: PhoneBots;
  workspaceState: Pick<Memento, 'get' | 'update'>;
  roleName(roleId: string): string | undefined;
  post(message: PhoneMessage): void;
  identity?: typeof telegramAppIdentity;
  bridge?: typeof phoneBridgeFor;
  qr?: typeof setupWithQr;
  paste?: typeof setupWithPastedKey;
  off?: typeof turnOff;
}

type Target = Pick<PhoneRequest, 'roleId' | 'requestId'>;
interface Attempt extends Target {
  controller: AbortController;
  password?: (password: string) => void;
  owner?: (yes: boolean) => void;
}

function failureWords(result: Extract<PhoneSetupResult, { ok: false }>, name: string): string {
  switch (result.error) {
    case 'botfather-stopped': return "Couldn't make the contact with @BotFather.";
    case 'invalid-token': return 'Check the key from BotFather and try again.';
    case 'key-refused': return `${name}'s Telegram contact stopped working`;
    case 'other-computer': return 'Answering from your other computer';
    case 'storage-error': return "Couldn't save the Telegram contact.";
    case 'cancelled': return 'Setup cancelled.';
    case 'telegram-error': return "Couldn't connect to Telegram. Try again.";
  }
}

function answer<T>(signal: AbortSignal, register: (resolve: (value: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('Setup cancelled.'));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    register(value => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    });
  });
}

/** One setup per role and view; the daemon's bridge remains alive when the view goes. */
const PHONE_REQUEST_TYPES = new Set<string>([
  'roles/phone-state', 'roles/phone-qr', 'roles/phone-cancel', 'roles/phone-off',
  'roles/phone-password', 'roles/phone-paste', 'roles/phone-owner',
]);

export class PhoneSetupHost {
  private attempts = new Map<string, Attempt>();
  private watched = new Map<string, Target>();
  private bridgeSubscription: { dispose(): void } | undefined;
  private subscribedBridge: ReturnType<typeof phoneBridgeFor>;
  private disposed = false;

  private registration: { dispose(): void } | undefined;

  constructor(private readonly deps: Deps) {
    // PR 3b: the daemon re-creates the folder's bridge when a bot is saved; follow the new one at once,
    // so 'other computer' and 'stopped working' reach the card without waiting for its next message.
    if (!deps.bridge) {
      this.registration = onDidRegisterPhoneBridge(workspaceId => {
        if (workspaceId !== this.deps.workspaceId || this.disposed) return;
        this.bridge();
        for (const target of this.watched.values()) {
          if (!this.attempts.has(target.roleId)) void this.sendState(target);
        }
      });
    }
  }

  private bridge() {
    const bridge = (this.deps.bridge ?? phoneBridgeFor)(this.deps.workspaceId);
    if (this.subscribedBridge !== bridge) {
      this.bridgeSubscription?.dispose();
      this.subscribedBridge = bridge;
      this.bridgeSubscription = bridge?.onDidChangeState(({ bot }) => {
        const target = this.watched.get(bot.roleId);
        if (target && !this.attempts.has(bot.roleId)) void this.sendState(target);
      });
    }
    return bridge;
  }

  private identity() { return (this.deps.identity ?? telegramAppIdentity)(); }

  private post(message: PhoneMessage) {
    if (!this.disposed) this.deps.post(message);
  }

  private step(target: Target, step: PhoneSetupStep) {
    this.post({ type: 'roles/phone-step', roleId: target.roleId, requestId: target.requestId, step });
  }

  private async sendState(target: Target, extra: { turnedOff?: boolean; error?: string } = {}) {
    const { workspaceId, bots } = this.deps;
    let state: RolePhoneState = { status: 'off' };
    try {
      const bot = await bots.load(workspaceId, target.roleId);
      if (bot) {
        const polling = this.bridge()?.stateFor(target.roleId);
        state = { status: polling === 'key-refused' ? 'stopped-working' : polling === 'other-computer' ? 'other-computer' : 'on',
          botUsername: bot.botUsername };
      }
    } catch {
      extra = { ...extra, error: "Couldn't read the Telegram contact." };
    }
    this.post({ type: 'roles/phone-state-result', roleId: target.roleId, requestId: target.requestId,
      state, qrAvailable: Boolean(this.identity()), ...extra });
  }

  async handle(request: PhoneRequest): Promise<void> {
    if (this.disposed || typeof request.requestId !== 'string' || typeof request.roleId !== 'string') return;
    // Only the phone messages this host knows, each with its fields of the right type (review of #1374, nit 2).
    if (!PHONE_REQUEST_TYPES.has(request.type)
      || (request.type === 'roles/phone-paste' && typeof request.key !== 'string')
      || (request.type === 'roles/phone-password' && typeof request.password !== 'string')
      || (request.type === 'roles/phone-owner' && typeof request.yes !== 'boolean')) return;
    const { roleId, requestId } = request;
    const roleName = this.deps.roleName(roleId);
    if (!roleName) return;
    const target = { roleId, requestId };
    const active = this.attempts.get(roleId);
    switch (request.type) {
      case 'roles/phone-state':
        this.watched.set(roleId, target);
        this.bridge();
        await this.sendState(target);
        return;
      case 'roles/phone-cancel':
        if (active?.requestId === requestId) active.controller.abort();
        return;
      case 'roles/phone-password':
        if (active?.requestId === requestId && typeof request.password === 'string') {
          const resolve = active.password;
          active.password = undefined;
          resolve?.(request.password);
        }
        return;
      case 'roles/phone-owner':
        if (active?.requestId === requestId && active.owner && typeof request.yes === 'boolean') {
          const resolve = active.owner;
          active.owner = undefined;
          if (!request.yes) active.controller.abort();
          else resolve(true);
        }
        return;
    }
    if (active) {
      this.step(target, { kind: 'error', message: 'Setup is still finishing. Try again.' });
      return;
    }
    const attempt: Attempt = { ...target, controller: new AbortController() };
    this.attempts.set(roleId, attempt);
    const { bots, workspaceId, folderName, extensionPath, workspaceState } = this.deps;
    const bridge = this.bridge();
    const deps = { bots, bridge };
    const signal = attempt.controller.signal;
    let turnedOff = false;
    let stateError: string | undefined;
    try {
      if (request.type === 'roles/phone-off') {
        const result = await (this.deps.off ?? turnOff)(deps, { workspaceId, roleId });
        turnedOff = result.ok;
        if (!result.ok) stateError = "Couldn't turn off the Telegram contact.";
        return;
      }
      await bridge?.ready;
      signal.throwIfAborted();
      const options = { workspaceId, roleId, roleName, folderName, signal };
      this.step(target, { kind: 'connecting' });
      let result: PhoneSetupResult;
      if (request.type === 'roles/phone-qr') {
        const identity = this.identity();
        if (!identity) {
          this.step(target, { kind: 'error', message: 'Paste a key instead' });
          return;
        }
        let invalid = false;
        result = await (this.deps.qr ?? setupWithQr)({ ...deps, extensionPath, ...identity }, {
          ...options,
          onQr: url => { if (!signal.aborted) this.step(target, { kind: 'qr', url }); },
          onInvalidPassword: () => { invalid = true; },
          password: () => answer<string>(signal, resolve => {
            attempt.password = resolve;
            this.step(target, { kind: 'password', invalid });
          }),
        });
      } else if (request.type === 'roles/phone-paste' && typeof request.key === 'string') {
        result = await (this.deps.paste ?? setupWithPastedKey)(deps, {
          ...options, token: request.key,
          onWaitingForMessage: () => { if (!signal.aborted) this.step(target, { kind: 'waiting' }); },
          confirmOwner: person => answer<boolean>(signal, resolve => {
            attempt.owner = resolve;
            this.step(target, { kind: 'owner', name: person.firstName, username: person.username });
          }),
        });
      } else return;
      if (!result.ok) {
        if (result.error === 'cancelled' && !result.madeBot) this.step(target, { kind: 'cancelled' });
        else this.step(target, { kind: 'error', message: failureWords(result, roleName), madeBot: result.madeBot });
        return;
      }
      // A replacement may have a paused poller. Stop it before changing the offset.
      // Read the bridge again: saving the bot may have re-created it (review of #1376).
      await this.bridge()?.stopBot(workspaceId, roleId);
      if (result.nextOffset !== undefined) {
        try {
          await workspaceState.update(`ritemark.phone.offset.${result.botId}`, result.nextOffset);
        } catch {
          await bots.remove(workspaceId, roleId);
          throw new Error('Could not save phone offset.');
        }
      }
      await this.bridge()?.startBot(roleId);
      this.step(target, { kind: 'done' });
    } catch {
      if (signal.aborted) this.step(target, { kind: 'cancelled' });
      else this.step(target, { kind: 'error', message: "Couldn't finish setting up the Telegram contact." });
    } finally {
      this.attempts.delete(roleId);
      await this.sendState(target, { turnedOff, error: stateError });
    }
  }

  dispose() {
    this.disposed = true;
    this.bridgeSubscription?.dispose();
    this.registration?.dispose();
    for (const attempt of this.attempts.values()) attempt.controller.abort();
    this.watched.clear();
  }
}
