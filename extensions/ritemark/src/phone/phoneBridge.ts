import type { Memento } from 'vscode';
import { BotApi, type TelegramUpdate } from './botApi';
import { PhoneBots, type PhoneBotRecord, type SavedPhoneBot } from './phoneBots';
import { PhoneLock } from './phoneLock';
import { PhonePoller, type PhoneState } from './phonePoller';

export interface PhoneBridgeDeps {
  workspaceId: string;
  bots: PhoneBots;
  workspaceState: Pick<Memento, 'get' | 'update'>;
  globalStoragePath: string;
  onUpdate(bot: PhoneBotRecord, update: TelegramUpdate, api: BotApi, signal: AbortSignal): Promise<void>;
  onStart?(bot: PhoneBotRecord, api: BotApi, signal: AbortSignal): Promise<void>;
  baseUrl?: string;
}

export interface PhoneStateChange {
  bot: PhoneBotRecord;
  state: PhoneState;
}

type PhoneBridge = ReturnType<typeof createPhoneBridge>;

const bridges = new Map<string, Pick<PhoneBridge, 'ready' | 'stateFor' | 'startBot' | 'stopBot' | 'onDidChangeState'>>();

/** The folder's daemon owns this bridge; setup uses the same pollers. */
export function phoneBridgeFor(workspaceId: string) {
  return bridges.get(workspaceId);
}

const registered = new Set<(workspaceId: string) => void>();

/** Called when a folder's bridge is (re)created, e.g. after a new bot is saved, so setup can follow its states. */
export function onDidRegisterPhoneBridge(listener: (workspaceId: string) => void): { dispose(): void } {
  registered.add(listener);
  return { dispose: () => { registered.delete(listener); } };
}

/** Start the saved bots for a single folder; the daemon's phone service creates it (PR 3b), and setup (PR 4b) uses the same pollers. */
export function createPhoneBridge(deps: PhoneBridgeDeps) {
  const listeners = new Set<(event: PhoneStateChange) => void>();
  const pollers = new Map<string, PhonePoller>();
  const locks = new PhoneLock(deps.globalStoragePath);
  let stopped = false;

  const states = new Map<string, PhoneState>();
  function start({ token, ...bot }: SavedPhoneBot) {
    if (stopped || pollers.has(bot.roleId)) return;
    const api = new BotApi(token, deps.baseUrl);
    const poller = new PhonePoller({
      botId: bot.botId,
      ownerId: bot.ownerId,
      api,
      memento: deps.workspaceState,
      acquireLock: botId => locks.acquireLock(botId),
      // PR 3b: the hello, sent once by the window that holds the bot's lease.
      onStart: signal => deps.onStart?.(bot, api, signal) ?? Promise.resolve(),
      onUpdate: (update, signal) => deps.onUpdate(bot, update, api, signal),
      onStateChange: state => {
        states.set(bot.roleId, state);
        for (const listener of listeners) {
          try { listener({ bot, state }); } catch { /* A subscriber cannot stop the bridge. */ }
        }
      },
    });
    pollers.set(bot.roleId, poller);
    poller.start();
  }

  const ready = (async () => {
    for (const bot of await deps.bots.list(deps.workspaceId)) start(bot);
  })();
  // Callers may never await `ready`; a failure must not become an unhandled rejection.
  ready.catch(() => undefined);

  const bridge = {
    ready,
    stateFor(roleId: string) { return states.get(roleId); },
    async startBot(roleId: string) {
      await ready;
      const bot = await deps.bots.load(deps.workspaceId, roleId);
      if (bot) start(bot);
    },
    onDidChangeState(listener: (event: PhoneStateChange) => void) {
      listeners.add(listener);
      return { dispose: () => { listeners.delete(listener); } };
    },
    async stopBot(workspaceId: string, roleId: string) {
      if (workspaceId !== deps.workspaceId) return;
      // Even if starting the bridge failed, turning off a saved bot must work.
      await ready.catch(() => undefined);
      const poller = pollers.get(roleId);
      if (poller) {
        await poller.stop();
        pollers.delete(roleId);
        states.delete(roleId);
      }
    },
    async stop() {
      stopped = true;
      if (bridges.get(deps.workspaceId) === bridge) bridges.delete(deps.workspaceId);
      try {
        await ready;
      } finally {
        await Promise.all([...pollers.values()].map(poller => poller.stop()));
        listeners.clear();
      }
    },
  };
  bridges.set(deps.workspaceId, bridge);
  for (const listener of registered) {
    try { listener(deps.workspaceId); } catch { /* A listener cannot stop the bridge. */ }
  }
  return bridge;
}
