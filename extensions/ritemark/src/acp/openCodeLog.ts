/**
 * A provider's quota or rate limit, read from OpenCode's own log line.
 *
 * OpenCode (1.19.6) retries a provider's 429 by itself, up to five times and as long as the provider's
 * `retry-after` says, and sends nothing over ACP while it waits: no session update carries its retry
 * status. Its ACP answer gives the error only once the retries end, often after Ritemark's 90-second
 * quiet window has ended the turn as "did not respond". The provider's words reach Ritemark earlier only
 * in OpenCode's log, which `OPENCODE_PRINT_LOGS=1` also writes to stderr (besides its own log file):
 *
 *   level=ERROR message="stream error" providerID=google modelID=gemini-3.8-flash session.id=ses_…
 *   error.error="AI_RetryError: Failed after 3 attempts. Last error: You exceeded your current quota…"
 *
 * Only that line is read, only its ids and its error text are kept, and only when the text is a quota or
 * rate limit. Nothing else from the log is kept or traced.
 */

/** The words providers use for a quota or rate limit (Google, OpenAI, Anthropic, OpenRouter). */
const PROVIDER_LIMIT = /exceeded your current quota|quota exceeded|RESOURCE_EXHAUSTED|insufficient_quota|credit balance is too low|prepayment credits are depleted|insufficient credits|rate[ _-]?limit|too many requests|\b429\b/i;

/** OpenCode's logfmt line: `timestamp=… level=…`. */
const OPENCODE_LOG_LINE = /^timestamp=\S+ level=[A-Z]+\b/;

export interface OpenCodeProviderLimit {
  /** The ACP session (`ses_…`) the line names, when it names one. */
  sessionId?: string;
  providerId?: string;
  modelId?: string;
  /** The provider's own words, without the AI SDK's retry wrapper. */
  message: string;
}

export function isOpenCodeLogLine(line: string): boolean {
  return OPENCODE_LOG_LINE.test(line);
}

function logfmtFields(line: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const match of line.matchAll(/(?:^|\s)([\w.]+)=("(?:[^"\\]|\\.)*"|\S*)/g)) {
    let value = match[2];
    if (value.startsWith('"')) {
      try {
        value = JSON.parse(value) as string;
      } catch {
        value = value.slice(1, -1);
      }
    }
    if (!fields.has(match[1])) fields.set(match[1], value);
  }
  return fields;
}

/** The provider's quota or rate limit in an OpenCode `stream error` line, or undefined for any other line. */
export function openCodeProviderLimit(line: string): OpenCodeProviderLimit | undefined {
  if (!isOpenCodeLogLine(line) || !/\bmessage="?stream error"?/.test(line)) return undefined;
  const fields = logfmtFields(line);
  if (fields.get('level') !== 'ERROR' || fields.get('message') !== 'stream error') return undefined;
  const raw = fields.get('error.error') ?? fields.get('error.message') ?? fields.get('error');
  if (!raw || !PROVIDER_LIMIT.test(raw)) return undefined;
  const message = raw
    .replace(/^AI_\w+Error:\s*/, '')
    .replace(/^Failed after \d+ attempts\.\s*Last error:\s*/i, '')
    .trim();
  if (!message) return undefined;
  const sessionId = fields.get('session.id');
  const providerId = fields.get('providerID');
  const modelId = fields.get('modelID');
  return {
    ...(sessionId ? { sessionId } : {}),
    ...(providerId ? { providerId } : {}),
    ...(modelId ? { modelId } : {}),
    message,
  };
}
