import { readFileSync } from 'node:fs';
import { MemoryStorage, TelegramClient, WebCryptoProvider, WebPlatform, type TelegramTransport } from '@mtcute/web';

declare const __RITEMARK_TELEGRAM_WASM__: string;

function telegramCrypto(): WebCryptoProvider {
  // The host bundle embeds the runtime asset. Source-level tests resolve the
  // installed package's own asset through Node's package resolution.
  const bytes = typeof __RITEMARK_TELEGRAM_WASM__ === 'string'
    ? Buffer.from(__RITEMARK_TELEGRAM_WASM__, 'base64')
    : readFileSync(require.resolve('@mtcute/wasm/mtcute.wasm'));
  return new WebCryptoProvider({ wasmInput: new WebAssembly.Module(new Uint8Array(bytes)) });
}

class ExtensionHostPlatform extends WebPlatform {
  // Node has no browser online/offline events or navigator.onLine. Let the
  // WebSocket transport discover connectivity and reconnect on its own.
  override isOnline(): boolean { return true; }
  override onNetworkChanged(): () => void { return () => {}; }
  override getDefaultLogLevel(): number { return 0; }
}

export function createTelegramSession(options: {
  apiId: number;
  apiHash: string;
  transport?: TelegramTransport;
}): TelegramClient {
  return new TelegramClient({
    apiId: options.apiId,
    apiHash: options.apiHash,
    ...(options.transport ? { transport: options.transport } : {}),
    storage: new MemoryStorage(),
    crypto: telegramCrypto(),
    platform: new ExtensionHostPlatform(),
    logLevel: 0,
  });
}

export function startQrLogin(client: TelegramClient, callbacks: {
  onQr(url: string, expires: Date): void;
  password(hint: string): string | Promise<string>;
  /** Called when Telegram refused the last password, before `password` is asked again. */
  onInvalidPassword?(): void;
  /** Cancels a pending QR log-in, e.g. when the person closes setup. */
  signal?: AbortSignal;
}) {
  const login = client.signInQr({
    onUrlUpdated: callbacks.onQr,
    password: async () => {
      const { hint } = await client.call({ _: 'account.getPassword' });
      return callbacks.password(hint ?? '');
    },
    invalidPasswordCallback: () => { callbacks.onInvalidPassword?.(); },
    abortSignal: callbacks.signal ? AbortSignal.any([client.stopSignal, callbacks.signal]) : client.stopSignal,
  });
  const signal = callbacks.signal;
  if (!signal) return login;
  // mtcute calls onUrlUpdated before it starts waiting, so an abort at that moment
  // would be lost until the QR expires. Reject on the caller's signal ourselves.
  login.catch(() => undefined);
  return new Promise<Awaited<typeof login>>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('QR log-in cancelled.'));
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    login.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** Always release the local session, including after a failed sign-in or logout. */
export async function endSession(client: TelegramClient): Promise<void> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    // A disconnected client may keep reconnecting. Bound the remote logout
    // attempt so a lost connection cannot keep the local session alive forever.
    await Promise.race([
      client.logOut(),
      new Promise<void>(resolve => { deadline = setTimeout(resolve, 10_000); }),
    ]);
  } catch {
    // The session may not have been authorized, or Telegram may be unreachable.
  } finally {
    clearTimeout(deadline);
    try {
      await client.destroy();
    } catch {
      // Teardown is best effort; the caller can discard this in-memory client.
    }
    try {
      await client.storage.clear(true);
    } catch {
      // The caller can discard this in-memory client even if cleanup failed.
    }
  }
}
