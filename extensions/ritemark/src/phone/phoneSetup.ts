import { randomInt } from 'node:crypto';
import type { RawUpdateInfo, tl } from '@mtcute/web';
import { BotApi, BotApiError } from './botApi';
import { loadPhoneHost, type PhoneHost } from './loadPhoneHost';
import type { PhoneBots, PhoneBotRecord } from './phoneBots';
import type { createPhoneBridge } from './phoneBridge';

type Session = ReturnType<PhoneHost['createTelegramSession']>;
type RoleKey = Pick<PhoneBotRecord, 'workspaceId' | 'roleId'>;
type SetupTarget = RoleKey & { roleName: string; folderName: string; signal: AbortSignal };
type ConnectedBot = Pick<PhoneBotRecord, 'botUsername' | 'botId' | 'ownerId'>;

export interface PhoneSetupDeps {
  bots: PhoneBots;
  baseUrl?: string;
  bridge?: Pick<ReturnType<typeof createPhoneBridge>, 'stopBot'>;
}

export interface QrSetupDeps extends PhoneSetupDeps {
  extensionPath: string;
  apiId: number;
  apiHash: string;
  /** Offline tests fix the username's four digits; production uses crypto.randomInt. */
  usernameDigits?: () => number;
  /** Offline tests provide the same host interface with a scripted transport. */
  loadPhoneHost?: (extensionPath: string) => Pick<PhoneHost, 'createTelegramSession' | 'startQrLogin' | 'endSession'>;
}

export type BotFatherStopReason = 'limit' | 'too-many-attempts' | 'name-taken' | 'unknown';

export class BotFatherStopped extends Error {
  constructor(readonly reason: BotFatherStopReason) {
    super('BotFather stopped setup.');
    this.name = 'BotFatherStopped';
  }
}

export type SetupFailure =
  | { ok: false; error: 'botfather-stopped'; reason: BotFatherStopReason }
  | { ok: false; error: 'cancelled' | 'invalid-token' | 'key-refused' | 'other-computer' | 'telegram-error' | 'storage-error' };

/**
 * `nextOffset` (pasted-key path only) is the update offset just past the owner's
 * confirming message. The caller saves it as the poller's offset, so that message
 * is not answered again as a phone message after the hello.
 */
export type PhoneSetupResult = (SetupFailure & {
  /** Set when BotFather already made the bot but setup could not keep it, so the person can delete it (/deletebot). */
  madeBot?: string;
}) | ({ ok: true; privacyPolicySet: boolean; finished: boolean; nextOffset?: number } & ConnectedBot);
export type TurnOffResult = { ok: true } | { ok: false; error: 'storage-error' };

export type QrSetupOptions = SetupTarget & Pick<Parameters<PhoneHost['startQrLogin']>[1], 'onQr' | 'password' | 'onInvalidPassword'>;
export type PastedKeySetupOptions = SetupTarget & {
  token: string;
  onWaitingForMessage(): void;
  confirmOwner(person: { firstName: string; username?: string }): boolean | Promise<boolean>;
};

const TOKEN_SHAPE = /(?<![A-Za-z0-9_-])\d+:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/;
const PRIVACY_URL = 'https://ritemark.app/en/privacy#telegram';
const REPLY_TIMEOUT_MS = 30_000;

/** Race operations that may be waiting on Telegram or on a UI callback. */
async function untilAborted<T>(signal: AbortSignal, run: () => T | Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error('Setup cancelled.'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([aborted, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return run();
    })]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Register before sending so even a reply arriving before the send RPC returns is seen. */
async function exchange(client: Session, peer: tl.RawInputPeerUser, text: string, signal: AbortSignal): Promise<string> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(REPLY_TIMEOUT_MS)]);
  const received: tl.RawMessage[] = [];
  let sentId: number | undefined;
  let resolveReply!: (text: string) => void;
  const reply = new Promise<string>(resolve => { resolveReply = resolve; });
  const check = () => {
    const next = received.find(message => sentId !== undefined && message.id > sentId);
    if (next) resolveReply(next.message);
  };
  const onUpdate = ({ update }: RawUpdateInfo) => {
    if (update._ !== 'updateNewMessage') return;
    const message = update.message;
    if (message._ !== 'message' || message.out || message.peerId._ !== 'peerUser' || message.peerId.userId !== peer.userId) return;
    received.push(message);
    check();
  };
  client.onRawUpdate.add(onUpdate);
  try {
    return await untilAborted(deadline, async () => {
      const sent = await client.sendText(peer, text, { abortSignal: deadline, disableWebPreview: true });
      sentId = sent.id;
      check();
      return reply;
    });
  } finally {
    client.onRawUpdate.remove(onUpdate);
  }
}

function stopReason(reply: string): BotFatherStopReason | undefined {
  if (/too many (?:attempts|requests)|try again later|flood/i.test(reply)) return 'too-many-attempts';
  if (/\b20\s+bots?\b|\bbot\s+limit\b|\btoo many bots\b|\bmaximum number of bots\b/i.test(reply)) return 'limit';
  if (/\btaken\b|\boccupied\b|\binvalid\b|\bnot available\b|\balready (?:in use|used)\b/i.test(reply)) return 'name-taken';
}

/**
 * The role's name as BotFather receives it: never a command (no leading '/'), one
 * line, at most 64 characters (BotFather's limit). Falls back to "Ritemark role".
 */
export function botNameFor(roleName: string): string {
  const name = roleName.replace(/\s+/g, ' ').trim().replace(/^\/+/, '').trim().slice(0, 64).trim();
  return name || 'Ritemark role';
}

function usernameFor(roleName: string, tried: Set<string>, digitsOf: () => number = () => randomInt(10_000)): string {
  const slug = roleName.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').replace(/^\d+/, '').slice(0, 24) || 'Role';
  let digits = digitsOf() % 10_000;
  let username = `${slug}${String(digits).padStart(4, '0')}_bot`;
  while (tried.has(username)) {
    digits = (digits + 1) % 10_000;
    username = `${slug}${String(digits).padStart(4, '0')}_bot`;
  }
  tried.add(username);
  return username;
}

async function setPrivacyPolicy(send: (text: string) => Promise<string>, username: string, signal: AbortSignal): Promise<boolean> {
  const refused = (reply: string) => !!stopReason(reply)
    || /\berror\b|\bfailed\b|\bcan't\b|\bcannot\b|\bunable\b|\bnot (?:found|allowed|set|saved|updated|successful)\b/i.test(reply);
  try {
    if (refused(await send('/setprivacypolicy'))) return false;
    if (refused(await send(`@${username}`))) return false;
    const reply = await send(PRIVACY_URL);
    return !refused(reply) && /\bsuccess(?:fully)?\b|\bupdated\b|\bsaved\b|\bdone\b/i.test(reply);
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

async function createBot(client: Session, roleName: string, signal: AbortSignal, digitsOf?: () => number) {
  try {
    const peer = await untilAborted(AbortSignal.any([signal, AbortSignal.timeout(REPLY_TIMEOUT_MS)]), () => client.resolvePeer('@BotFather'));
    if (peer._ !== 'inputPeerUser') throw new BotFatherStopped('unknown');
    const send = (text: string) => exchange(client, peer, text, signal);
    for (const text of ['/newbot', botNameFor(roleName)]) {
      const reason = stopReason(await send(text));
      if (reason) throw new BotFatherStopped(reason);
    }
    const tried = new Set<string>();
    for (let attempt = 0; attempt < 3; attempt++) {
      const username = usernameFor(roleName, tried, digitsOf);
      const reply = await send(username);
      const token = reply.match(TOKEN_SHAPE)?.[0];
      if (token) {
        const privacyPolicySet = await setPrivacyPolicy(send, username, signal);
        return { token, privacyPolicySet, username };
      }
      const reason = stopReason(reply) ?? 'unknown';
      if (reason !== 'name-taken') throw new BotFatherStopped(reason);
    }
    throw new BotFatherStopped('name-taken');
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof BotFatherStopped) throw error;
    throw new BotFatherStopped('unknown');
  }
}

function failure(error: unknown, signal: AbortSignal): SetupFailure {
  if (signal.aborted) return { ok: false, error: 'cancelled' };
  if (error instanceof BotFatherStopped) return { ok: false, error: 'botfather-stopped', reason: error.reason };
  if (error instanceof BotApiError) {
    if (error.error_code === 401) return { ok: false, error: 'key-refused' };
    if (error.error_code === 409) return { ok: false, error: 'other-computer' };
  }
  return { ok: false, error: 'telegram-error' };
}

/** Check the key and read the bot's identity. With `expected`, the bot must be the one just made. */
async function identify(api: BotApi, signal: AbortSignal, expected?: string): Promise<Pick<ConnectedBot, 'botUsername' | 'botId'>> {
  signal.throwIfAborted();
  const me = await api.getMe(signal);
  if (!me.is_bot || !me.username || !/^[A-Za-z0-9_]{1,32}$/.test(me.username) || !Number.isSafeInteger(me.id) || me.id <= 0
    || (expected !== undefined && me.username.toLowerCase() !== expected.toLowerCase())) {
    throw new Error('Invalid bot identity.');
  }
  return { botUsername: me.username, botId: me.id };
}

/**
 * The description and groups off, after the record is saved, so a failure here never
 * loses a bot that already exists. Groups are dropped by the poller in any case.
 */
async function finish(api: BotApi, options: SetupTarget): Promise<boolean> {
  const { signal, roleName, folderName } = options;
  try {
    const description = `${botNameFor(roleName)}, a role in your Ritemark folder ${folderName}. Answers while Ritemark is open on your computer.`;
    const described = await api.setMyDescription(description, signal);
    const settled = await api.setMySettings({ can_join_groups: false }, signal);
    return !!described && !!settled;
  } catch {
    return false;
  }
}

async function save(deps: PhoneSetupDeps, options: SetupTarget, bot: ConnectedBot, token: string): Promise<boolean> {
  const { workspaceId, roleId } = options;
  try {
    await deps.bots.save({ workspaceId, roleId, ...bot }, token);
    return true;
  } catch {
    return false;
  }
}

export async function setupWithQr(deps: QrSetupDeps, options: QrSetupOptions): Promise<PhoneSetupResult> {
  const { signal } = options;
  let made: string | undefined;
  try {
    signal.throwIfAborted();
    const host = (deps.loadPhoneHost ?? loadPhoneHost)(deps.extensionPath);
    const client = host.createTelegramSession({ apiId: deps.apiId, apiHash: deps.apiHash });
    let ownerId: number;
    let created: Awaited<ReturnType<typeof createBot>>;
    try {
      const user = await host.startQrLogin(client, options);
      ownerId = user.id;
      created = await createBot(client, options.roleName, signal, deps.usernameDigits);
      made = created.username;
    } finally {
      await host.endSession(client);
    }
    const api = new BotApi(created.token, deps.baseUrl);
    const bot = { ...await identify(api, signal, created.username), ownerId };
    signal.throwIfAborted();
    // Save before anything else can fail, so the new bot is never lost.
    if (!await save(deps, options, bot, created.token)) return { ok: false, error: 'storage-error', madeBot: made };
    const finished = await finish(api, options);
    return { ok: true, ...bot, privacyPolicySet: created.privacyPolicySet, finished };
  } catch (error) {
    const result = failure(error, signal);
    return made ? { ...result, madeBot: made } : result;
  }
}

export async function setupWithPastedKey(deps: PhoneSetupDeps, options: PastedKeySetupOptions): Promise<PhoneSetupResult> {
  const { signal, onWaitingForMessage, confirmOwner } = options;
  const token = options.token.trim();
  if (token.match(TOKEN_SHAPE)?.[0] !== token) return { ok: false, error: 'invalid-token' };
  try {
    const api = new BotApi(token, deps.baseUrl);
    // Only read the bot here: nothing about it changes before the person confirmed.
    const identity = await identify(api, signal);
    let offset = 0;
    onWaitingForMessage();
    for (;;) {
      signal.throwIfAborted();
      const updates = await api.getUpdates(offset, signal);
      for (const update of updates) {
        signal.throwIfAborted();
        if (!Number.isSafeInteger(update.update_id) || update.update_id < offset) continue;
        offset = update.update_id + 1;
        const message = update.message;
        const from = message?.from;
        if (!from || from.is_bot || !Number.isSafeInteger(from.id) || from.id <= 0
          || message?.chat.type !== 'private' || message.chat.id !== from.id) continue;
        if (await untilAborted(signal, () => confirmOwner({ firstName: from.first_name, username: from.username }))) {
          const bot = { ...identity, ownerId: from.id };
          // Before the record is saved (which re-creates the folder's bridge and starts a poller), Telegram
          // itself forgets the setup messages, so no poller can answer them as phone messages (review of #1376).
          await api.confirmUpdates(offset, signal);
          if (!await save(deps, options, bot, token)) return { ok: false, error: 'storage-error' };
          const finished = await finish(api, options);
          return { ok: true, ...bot, privacyPolicySet: false, finished, nextOffset: offset };
        }
        onWaitingForMessage();
      }
    }
  } catch (error) {
    return failure(error, signal);
  }
}

export async function turnOff(deps: PhoneSetupDeps, { workspaceId, roleId }: RoleKey): Promise<TurnOffResult> {
  try {
    try {
      await deps.bridge?.stopBot(workspaceId, roleId);
    } finally {
      // The key and record go even if stopping the poller failed.
      await deps.bots.remove(workspaceId, roleId);
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'storage-error' };
  }
}
