import { setTimeout as delay } from 'node:timers/promises';
import type { Memento } from 'vscode';
import { BotApiError, type BotApi, type TelegramUpdate } from './botApi';
import type { AcquirePhoneLock } from './phoneLock';

export type PhoneState = 'polling' | 'waiting-for-lock' | 'retrying' | 'other-computer' | 'key-refused' | 'stopped';

export interface PhonePollerDeps {
  botId: number;
  ownerId: number;
  api: Pick<BotApi, 'getUpdates'>;
  memento: Pick<Memento, 'get' | 'update'>;
  acquireLock: AcquirePhoneLock;
  onStart?(signal: AbortSignal): Promise<void>;
  onUpdate(update: TelegramUpdate, signal: AbortSignal): Promise<void>;
  onStateChange(state: PhoneState): void;
  /** Injectable time for tests. The production wait is abortable. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

function fromOwner(update: TelegramUpdate, ownerId: number): boolean {
  if (update.message) {
    return update.message.from?.id === ownerId && update.message.chat?.type === 'private'
      && update.message.chat.id === ownerId;
  }
  const callback = update.callback_query;
  const chat = callback?.message?.chat;
  return callback?.from?.id === ownerId && (!chat || (chat.type === 'private' && chat.id === ownerId));
}

const LOCK_RETRY_MS = 30_000;
/** A message whose handler fails this many times is skipped, so it can't block every later message. */
export const MAX_HANDLER_ATTEMPTS = 3;

export class PhonePoller {
  private readonly controller = new AbortController();
  private task?: Promise<void>;
  private state?: PhoneState;

  constructor(private readonly deps: PhonePollerDeps) {}

  start(): void {
    if (!this.task && !this.controller.signal.aborted) this.task = this.run();
  }

  async stop(): Promise<void> {
    this.controller.abort();
    await this.task;
  }

  private report(state: PhoneState): void {
    if (this.state === state) return;
    this.state = state;
    try { this.deps.onStateChange(state); } catch { /* State observers cannot stop polling. */ }
  }

  private async wait(ms: number, signal: AbortSignal): Promise<void> {
    try {
      if (this.deps.sleep) await this.deps.sleep(ms, signal);
      else await delay(ms, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  private async run(): Promise<void> {
    const signal = this.controller.signal;
    let terminal = false;
    try {
      while (!signal.aborted) {
        try {
          const lease = await this.deps.acquireLock(this.deps.botId);
          if (!lease) {
            this.report('waiting-for-lock');
            await this.wait(LOCK_RETRY_MS, signal);
            continue;
          }
          try {
            const active = AbortSignal.any([signal, lease.signal]);
            // The hello belongs to the window holding the bot's lease. A bot
            // may not be able to write until its owner opens the Telegram chat.
            await this.deps.onStart?.(active).catch(() => undefined);
            terminal = await this.poll(active, () => lease.isHeld());
            if (terminal) return;
          } finally {
            lease.release();
          }
        } catch {
          if (terminal || signal.aborted) return;
          this.report('retrying');
          await this.wait(LOCK_RETRY_MS, signal);
        }
      }
    } finally {
      if (!terminal) this.report('stopped');
    }
  }

  /** True means a terminal Telegram state, false means stopped or the local lease was lost. */
  private async poll(signal: AbortSignal, isHeld: () => boolean): Promise<boolean> {
    const { api, botId, ownerId, memento, onUpdate } = this.deps;
    const offsetKey = `ritemark.phone.offset.${botId}`;
    let offset = memento.get<number>(offsetKey, 0);
    let pendingOffset: number | undefined;
    let backoff = 1000;
    const failures = new Map<number, number>();
    while (!signal.aborted && isHeld()) {
      this.report('polling');
      if (pendingOffset !== undefined) {
        try {
          await memento.update(offsetKey, pendingOffset);
          offset = pendingOffset;
          pendingOffset = undefined;
        } catch {
          this.report('retrying');
          await this.wait(backoff, signal);
          backoff = Math.min(backoff * 2, 60_000);
          continue;
        }
      }
      let updates: TelegramUpdate[];
      try {
        updates = await api.getUpdates(offset, signal);
      } catch (error) {
        if (signal.aborted || !isHeld()) break;
        if (error instanceof BotApiError) {
          if (error.error_code === 409 || error.error_code === 401) {
            this.report(error.error_code === 409 ? 'other-computer' : 'key-refused');
            return true;
          }
          if (error.error_code === 429 && error.retry_after !== undefined) {
            this.report('retrying');
            await this.wait(Math.max(1, error.retry_after) * 1000, signal);
            continue;
          }
        }
        this.report('retrying');
        await this.wait(backoff, signal);
        backoff = Math.min(backoff * 2, 60_000);
        continue;
      }

      try {
        for (const update of updates) {
          if (signal.aborted || !isHeld()) return false;
          if (!Number.isSafeInteger(update.update_id) || update.update_id < offset) continue;
          if (fromOwner(update, ownerId)) {
            try {
              await onUpdate(update, signal);
            } catch (error) {
              if (signal.aborted || !isHeld()) throw error;
              const count = (failures.get(update.update_id) ?? 0) + 1;
              failures.set(update.update_id, count);
              if (count < MAX_HANDLER_ATTEMPTS) throw error;
              // Give up on this one message; the ones after it still arrive.
            }
            failures.delete(update.update_id);
          }
          // Keep the lock until the handler and the durable acknowledgement finish.
          // A failure leaves this update (and the rest of the batch) unconfirmed.
          if (!isHeld()) return false;
          pendingOffset = update.update_id + 1;
          await memento.update(offsetKey, pendingOffset);
          offset = pendingOffset;
          pendingOffset = undefined;
        }
        backoff = 1000;
      } catch {
        if (signal.aborted || !isHeld()) break;
        this.report('retrying');
        await this.wait(backoff, signal);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
    return false;
  }
}
