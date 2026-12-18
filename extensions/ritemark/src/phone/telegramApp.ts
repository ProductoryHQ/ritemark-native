declare const __RITEMARK_TELEGRAM_API_ID__: string;
declare const __RITEMARK_TELEGRAM_API_HASH__: string;

/** A bundled build uses its embedded identity; source runs may use the environment. */
export function telegramAppIdentity(): { apiId: number; apiHash: string } | null {
  const apiId = Number(typeof __RITEMARK_TELEGRAM_API_ID__ === 'undefined'
    ? process.env.RITEMARK_TELEGRAM_API_ID : __RITEMARK_TELEGRAM_API_ID__);
  const apiHash = typeof __RITEMARK_TELEGRAM_API_HASH__ === 'undefined'
    ? process.env.RITEMARK_TELEGRAM_API_HASH : __RITEMARK_TELEGRAM_API_HASH__;
  return Number.isSafeInteger(apiId) && apiId > 0 && apiHash?.trim()
    ? { apiId, apiHash: apiHash.trim() } : null;
}
