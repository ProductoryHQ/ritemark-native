declare const __RITEMARK_TELEGRAM_API_ID__: string | undefined;
declare const __RITEMARK_TELEGRAM_API_HASH__: string | undefined;

// Keep the two compiled values together for the release bundle check.
const telegramAppBuild = {
  apiId: typeof __RITEMARK_TELEGRAM_API_ID__ === 'string' ? __RITEMARK_TELEGRAM_API_ID__ : undefined,
  apiHash: typeof __RITEMARK_TELEGRAM_API_HASH__ === 'string' ? __RITEMARK_TELEGRAM_API_HASH__ : undefined,
};

/** Source runs can use the environment; bundled runs use their built-in identity. */
export function resolveTelegramApp(
  env: Record<string, string | undefined> = process.env,
): { apiId: number; apiHash: string } | null {
  const apiId = telegramAppBuild.apiId ?? env.RITEMARK_TELEGRAM_API_ID ?? '';
  const apiHash = telegramAppBuild.apiHash ?? env.RITEMARK_TELEGRAM_API_HASH ?? '';
  if (!/^[0-9]+$/.test(apiId) || !/^[0-9a-f]{32}$/.test(apiHash)) return null;
  return { apiId: Number(apiId), apiHash };
}

/** The setup UI's name for the same reader (PR 4b): one reader, one rule. */
export function telegramAppIdentity(): { apiId: number; apiHash: string } | null {
  return resolveTelegramApp();
}
