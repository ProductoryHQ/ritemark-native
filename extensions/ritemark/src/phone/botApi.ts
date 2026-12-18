/** The portion of Telegram's Bot API used by the phone bridge. */
export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
  language_code?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
}

export interface TelegramAttachment {
  file_id: string;
  file_unique_id: string;
  file_size?: number;
}

export interface TelegramFile extends TelegramAttachment {
  file_path?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  forward_origin?: { type: string; date: number };
  voice?: TelegramAttachment & { duration: number; mime_type?: string };
  photo?: Array<TelegramAttachment & { width: number; height: number }>;
  document?: TelegramAttachment & { file_name?: string; mime_type?: string };
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    from: TelegramUser;
    message?: TelegramMessage;
    data?: string;
  };
}

export type InlineKeyboard = Array<Array<{ text: string; callback_data: string } | { text: string; url: string }>>;

export class BotApiError extends Error {
  constructor(readonly error_code: number, readonly retry_after?: number) {
    // Telegram can echo request URLs and credentials in its descriptions.
    super(`Telegram refused the request (code ${error_code}).`);
    this.name = 'BotApiError';
  }
}

type ApiResponse<T> =
  | { ok: true; result: T }
  | { ok: false; error_code: number; parameters?: { retry_after?: number } };

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export class TelegramFileTooLargeError extends Error {
  constructor() {
    super('Telegram file is larger than 20 MB.');
    this.name = 'TelegramFileTooLargeError';
  }
}

export class BotApi {
  readonly #token: string;
  private readonly baseUrl: string;

  constructor(token: string, baseUrl = 'https://api.telegram.org') {
    this.#token = token;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async request<T>(method: string, params: object, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/bot${this.#token}/${method}`, {
        method: 'POST',
        ...(params instanceof FormData ? { body: params } : {
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
        }),
        signal: AbortSignal.any([AbortSignal.timeout(65_000), ...(signal ? [signal] : [])]),
        redirect: 'error',
      });
    } catch {
      // Fetch errors (including causes) can contain the URL.
      throw new Error('Telegram request failed.');
    }
    let body: ApiResponse<T> | undefined;
    try {
      body = await response.json() as ApiResponse<T>;
    } catch {
      if (!response.ok) throw new BotApiError(response.status);
      throw new Error('Invalid Telegram response.');
    }
    if (body?.ok === false) {
      const code = Number.isSafeInteger(body.error_code) ? body.error_code : response.status;
      const retry = body.parameters?.retry_after;
      throw new BotApiError(code, typeof retry === 'number' && Number.isFinite(retry) && retry >= 0 ? retry : undefined);
    }
    if (!response.ok) throw new BotApiError(response.status);
    if (body?.ok !== true || body.result === undefined) throw new Error('Invalid Telegram response.');
    return body.result;
  }

  getMe(signal?: AbortSignal): Promise<TelegramUser & { can_join_groups?: boolean }> {
    return this.request('getMe', {}, signal);
  }

  getUpdates(offset: number, signal?: AbortSignal): Promise<TelegramUpdate[]> {
    return this.request('getUpdates', {
      offset,
      timeout: 50,
      allowed_updates: ['message', 'callback_query'],
    }, signal);
  }

  /**
   * Tell Telegram every update below `offset` is handled, so no poller sees it again.
   * A getUpdates call with that offset and no wait confirms them on Telegram's side.
   */
  async confirmUpdates(offset: number, signal?: AbortSignal): Promise<void> {
    await this.request('getUpdates', { offset, timeout: 0, limit: 1, allowed_updates: ['message', 'callback_query'] }, signal);
  }

  sendMessage(chatId: number, text: string, keyboard?: InlineKeyboard, signal?: AbortSignal): Promise<TelegramMessage> {
    return this.request('sendMessage', {
      chat_id: chatId, text, ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    }, signal);
  }

  sendDocument(chatId: number, filename: string, bytes: Buffer, signal?: AbortSignal): Promise<TelegramMessage> {
    const form = new FormData();
    form.set('chat_id', String(chatId));
    form.set('document', new Blob([Uint8Array.from(bytes)], { type: 'text/markdown' }), filename);
    return this.request('sendDocument', form, signal);
  }

  editMessageText(chatId: number, messageId: number, text: string, signal?: AbortSignal): Promise<TelegramMessage> {
    return this.request('editMessageText', {
      chat_id: chatId, message_id: messageId, text, reply_markup: { inline_keyboard: [] },
    }, signal);
  }

  answerCallbackQuery(id: string, text?: string, signal?: AbortSignal): Promise<boolean> {
    return this.request('answerCallbackQuery', { callback_query_id: id, text }, signal);
  }

  sendChatAction(chatId: number, action: 'typing' | 'upload_photo' | 'upload_document' | 'record_voice' | 'upload_voice', signal?: AbortSignal): Promise<boolean> {
    return this.request('sendChatAction', { chat_id: chatId, action }, signal);
  }

  getFile(fileId: string, signal?: AbortSignal): Promise<TelegramFile> {
    return this.request('getFile', { file_id: fileId }, signal);
  }

  async downloadFile(filePath: string, signal?: AbortSignal): Promise<Buffer> {
    const parts = filePath.split('/');
    if (parts.some(part => !part || part === '.' || part === '..')) {
      throw new Error('Invalid Telegram file path.');
    }
    try {
      const path = parts.map(encodeURIComponent).join('/');
      const response = await fetch(`${this.baseUrl}/file/bot${this.#token}/${path}`, {
        signal: AbortSignal.any([AbortSignal.timeout(65_000), ...(signal ? [signal] : [])]),
        redirect: 'error',
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new BotApiError(response.status);
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return Buffer.concat(chunks, size);
        size += value.byteLength;
        if (size > MAX_FILE_BYTES) {
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    } catch (error) {
      if (error instanceof BotApiError) throw error;
      // Do not propagate a transport error containing the download URL.
      throw new Error('Telegram file download failed.');
    }
    throw new TelegramFileTooLargeError();
  }

  setMySettings(settings: { can_join_groups: boolean }, signal?: AbortSignal): Promise<boolean> {
    return this.request('setMySettings', settings, signal);
  }

  setMyDescription(description: string, signal?: AbortSignal): Promise<boolean> {
    return this.request('setMyDescription', { description }, signal);
  }
}
