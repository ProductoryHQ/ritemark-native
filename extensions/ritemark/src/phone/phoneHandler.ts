import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_FILE_BYTES, TelegramFileTooLargeError, type BotApi, type TelegramAttachment, type TelegramMessage, type TelegramUpdate, type InlineKeyboard } from './botApi';
import type { PhoneBotRecord } from './phoneBots';
import type { PhoneMessage, PhoneTurnResult, PhoneRunDeps } from '../daemon/handlers/StepRunHandler';
import { phoneDay, type PhoneRunMemory } from '../daemon/stepRun';
import { writeInboxMessage } from '../roles/roleInbox';
import { phoneTime, signDraft, unchangedDraft } from './signDraft';
import { savePhoneFile } from './phoneFiles';
import { isEstonian, phoneWords } from './phoneWords';
import type { PhoneHost } from './loadPhoneHost';
import type { TranscriptionResult } from '../voiceDictation/whisperCpp';

type Finished = Exclude<PhoneTurnResult, { kind: 'busy-queued' }>;
type Question = Extract<PhoneTurnResult, { kind: 'question' }>;
type Decoder = Pick<PhoneHost, 'oggOpusToWav16k' | 'VoiceNoteTooLongError'>;

export interface PhoneHandlerDeps {
  workspace: string;
  memory: PhoneRunMemory;
  roleName(roleId: string): string;
  runPhoneTurn(roleId: string, message: PhoneMessage, onQueuedResult: PhoneRunDeps['onQueuedResult'], signal: AbortSignal): Promise<PhoneTurnResult>;
  answerDecision(cardId: string, askAt: string, choice: string, signal: AbortSignal): Promise<boolean>;
  decoder(): Decoder;
  transcribe(wav: Buffer, signal: AbortSignal): Promise<TranscriptionResult>;
  now?: () => Date;
  platform?: NodeJS.Platform;
}

interface Choice {
  label: string;
  value: string;
  affirmative?: boolean;
  sign?: boolean;
  selected: string;
}
interface PendingQuestion {
  id: string;
  messageId: number;
  ownerId: number;
  roleId: string;
  text: string;
  cardId?: string;
  askAt?: string;
  choices: Choice[];
  draft?: Question['draft'];
}

const affirmative = /^(yes|ok|approve|jah|kinnita)$/i;
const yes = /^(yes|jah)$/i;
const no = /^(no|ei)$/i;
const approve = /^(approve|kinnita)$/i;
const change = /^(change something|muuda midagi)$/i;

function choicesFor(question: Question, et: boolean): Choice[] {
  const words = phoneWords(et);
  const options = question.options ?? [];
  const approval = options.find(option => approve.test(option));
  const changes = options.find(option => change.test(option));
  const yesOption = options.find(option => yes.test(option));
  const noOption = options.find(option => no.test(option));
  // A draft is signable only when the restricted turn identified its own
  // unchanged draft and explicitly asked for approval.
  if (question.draft && options.length === 2 && approval && changes) return [
    { label: words.approve, value: approval, affirmative: true, sign: true, selected: words.approved },
    { label: words.change, value: changes, selected: words.changed },
  ];
  if (question.draft && options.length === 2 && yesOption && noOption) return [
    { label: words.approve, value: yesOption, affirmative: true, sign: true, selected: words.approved },
    { label: words.change, value: noOption, selected: words.changed },
  ];
  if (options.length === 2 && yesOption && noOption) return [
    { label: words.yes, value: yesOption, affirmative: true, selected: words.yes },
    { label: words.no, value: noOption, selected: words.no },
  ];
  return options.slice(0, 3).map(value => ({
    label: Array.from(value).slice(0, 24).join(''), value, selected: value, affirmative: yes.test(value) || approve.test(value),
  }));
}

async function download(api: BotApi, attachment: TelegramAttachment, signal: AbortSignal): Promise<Buffer> {
  if ((attachment.file_size ?? 0) > MAX_FILE_BYTES) throw new TelegramFileTooLargeError();
  const file = await api.getFile(attachment.file_id, signal);
  if ((file.file_size ?? 0) > MAX_FILE_BYTES) throw new TelegramFileTooLargeError();
  if (!file.file_path) throw new Error('Telegram file is unavailable.');
  return api.downloadFile(file.file_path, signal);
}

export function createPhoneHandler(deps: PhoneHandlerDeps) {
  const now = deps.now ?? (() => new Date());
  const key = (bot: PhoneBotRecord) => `ritemark.phone.pending.${bot.botId}`;
  const localeKey = (bot: PhoneBotRecord) => `ritemark.phone.language.${bot.botId}`;

  async function hello(bot: PhoneBotRecord, api: BotApi, signal: AbortSignal): Promise<void> {
    const sentKey = `ritemark.phone.helloSent.${bot.botId}`;
    if (signal.aborted || deps.memory.get<boolean>(sentKey)) return;
    const et = deps.memory.get<boolean>(localeKey(bot)) ?? false;
    await api.sendMessage(bot.ownerId, phoneWords(et).hello(undefined, deps.roleName(bot.roleId), path.basename(deps.workspace)), undefined, signal);
    await deps.memory.update(sentKey, true);
  }

  async function deliver(bot: PhoneBotRecord, api: BotApi, result: Finished, et: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    const words = phoneWords(et);
    if (result.kind === 'question') {
      const choices = choicesFor(result, et);
      const id = randomUUID();
      const keyboard: InlineKeyboard | undefined = choices.length
        ? choices.map((choice, index) => [{ text: choice.label, callback_data: `${id}:${index}` }])
        : undefined;
      const previous = deps.memory.get<PendingQuestion>(key(bot));
      if (previous && previous.ownerId === bot.ownerId && previous.roleId === bot.roleId) {
        await deps.memory.update(key(bot), undefined);
        await api.editMessageText(bot.ownerId, previous.messageId, previous.text, signal).catch(() => undefined);
      }
      const sent = await api.sendMessage(bot.ownerId, result.text, keyboard, signal);
      if (choices.length) await deps.memory.update(key(bot), {
        id, messageId: sent.message_id, ownerId: bot.ownerId, roleId: bot.roleId, text: result.text, cardId: result.cardId, askAt: result.askAt,
        choices, draft: result.draft,
      } satisfies PendingQuestion);
      return;
    }
    const text = result.kind === 'answer' ? result.text : result.kind === 'cap-reached' ? words.cap : words.failed;
    // Telegram limits text to 4096 characters.
    const chars = Array.from(text);
    for (let start = 0; start < chars.length; start += 4096) {
      await api.sendMessage(bot.ownerId, chars.slice(start, start + 4096).join(''), undefined, signal);
    }
  }

  // Keep the last outbound result in memory until the poller confirms the
  // update. A transient Telegram failure must not re-run the model or save a
  // second copy of an attachment when the poller retries.
  const retries = new Map<number, { updateId: number; ownerId: number; roleId: string; deliver: (api: BotApi, signal: AbortSignal) => Promise<void> }>();
  async function reply(bot: PhoneBotRecord, updateId: number, api: BotApi, signal: AbortSignal, deliverReply: (api: BotApi, signal: AbortSignal) => Promise<void>) {
    retries.set(bot.botId, { updateId, ownerId: bot.ownerId, roleId: bot.roleId, deliver: deliverReply });
    await deliverReply(api, signal);
    retries.delete(bot.botId);
  }

  const typingTurns = new Map<number, { count: number; stop: () => void }>();
  function startTyping(bot: PhoneBotRecord, api: BotApi, signal: AbortSignal) {
    const active = typingTurns.get(bot.botId);
    if (active) { active.count++; return; }
    const typing = () => { if (!signal.aborted) void api.sendChatAction(bot.ownerId, 'typing', signal).catch(() => undefined); };
    typing();
    const interval = setInterval(typing, 4000);
    const stop = () => {
      clearInterval(interval);
      signal.removeEventListener('abort', stop);
      typingTurns.delete(bot.botId);
    };
    signal.addEventListener('abort', stop, { once: true });
    typingTurns.set(bot.botId, { count: 1, stop });
  }

  function finishTyping(bot: PhoneBotRecord, count = 1) {
    const active = typingTurns.get(bot.botId);
    if (active && (active.count -= count) <= 0) active.stop();
  }

  async function turn(bot: PhoneBotRecord, api: BotApi, message: PhoneMessage, et: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    startTyping(bot, api, signal);
    let queued = false;
    try {
      const result = await deps.runPhoneTurn(bot.roleId, message, async (messages, result) => {
        try { await deliver(bot, api, result, deps.memory.get<boolean>(localeKey(bot)) ?? et, signal); }
        finally { finishTyping(bot, Math.max(messages.length, 1)); }
      }, signal);
      queued = result.kind === 'busy-queued';
      if (result.kind !== 'busy-queued') {
        await reply(bot, message.updateId, api, signal, (api, signal) => deliver(bot, api, result, et, signal));
      }
    } finally {
      if (!queued) finishTyping(bot);
    }
  }

  async function record(bot: PhoneBotRecord, update: TelegramUpdate, text: string, forwarded: boolean): Promise<void> {
    // The offset is committed by the poller. This separate checkpoint avoids
    // duplicating the record if delivery of the reply has to be retried.
    const recordKey = `ritemark.phone.inboxRecorded.${bot.botId}`;
    if ((deps.memory.get<number>(recordKey) ?? -1) >= update.update_id) return;
    writeInboxMessage(deps.workspace, {
      from: '@phone', to: bot.roleId, thread: `phone:${bot.botId}`, hop: 0, status: 'new',
      via: 'telegram', update: update.update_id, ...(forwarded ? { forwarded: true } : {}),
      text: Array.from(text).slice(0, 4096).join(''),
    });
    await deps.memory.update(recordKey, update.update_id);
  }

  async function choose(bot: PhoneBotRecord, api: BotApi, update: TelegramUpdate, pending: PendingQuestion, choice: Choice, et: boolean, signal: AbortSignal): Promise<void> {
    const words = phoneWords(et);
    const date = now();
    const draft = choice.sign && pending.draft ? { ...pending.draft, workspace: deps.workspace, memory: deps.memory, now: date } : undefined;
    signal.throwIfAborted();
    const valid = (!draft || unchangedDraft(draft)) && pending.cardId && pending.askAt
      && await deps.answerDecision(pending.cardId, pending.askAt, choice.value, signal);
    await deps.memory.update(key(bot), undefined);
    signal.throwIfAborted();
    let line = valid ? `${choice.selected} · ${phoneTime(date)}` : words.stale;
    let signed: string | undefined;
    if (valid && draft) {
      try {
        await signDraft(draft, 'phone');
        signed = words.signed(phoneTime(date), draft.path);
      } catch {
        line = words.signFailed(draft.path);
      }
    }
    let edited = false;
    await reply(bot, update.update_id, api, signal, async (api, signal) => {
      if (!edited) {
        await api.editMessageText(bot.ownerId, pending.messageId, `${pending.text}\n\n${line}`, signal);
        edited = true;
      }
      if (signed) await api.sendMessage(bot.ownerId, signed, undefined, signal);
      else if (valid && choice.selected === words.changed) {
        // The Experience lead: after Change something, the next message asks what to change.
        await api.sendMessage(bot.ownerId, words.whatToChange, undefined, signal);
      } else if (valid && !draft) {
        await turn(bot, api, {
          updateId: update.update_id, text: `I chose: ${choice.value}`, forwarded: false,
          receivedAt: update.message ? update.message.date * 1000 : date,
        }, et, signal);
      }
    });
  }

  async function attachment(api: BotApi, message: TelegramMessage, et: boolean, signal: AbortSignal): Promise<{ text: string; reply?: string }> {
    const words = phoneWords(et);
    const date = new Date(message.date * 1000);
    const stamp = `${phoneDay(date)} ${phoneTime(date).replace(':', '.')}`;
    let saved: string;
    if (message.voice) {
      const name = `Voice note ${stamp}`;
      const bytes = await download(api, message.voice, signal);
      signal.throwIfAborted();
      let text: string;
      let decoder: Decoder | undefined;
      try {
        decoder = deps.decoder();
        const wav = await decoder.oggOpusToWav16k(bytes, message.voice.duration);
        signal.throwIfAborted();
        const result = await deps.transcribe(wav, signal);
        if (!result.success) throw new Error('Voice transcription failed.');
        text = result.text;
      } catch (error) {
        signal.throwIfAborted();
        if (decoder && error instanceof decoder.VoiceNoteTooLongError) return { text: 'Voice note longer than 10 minutes.', reply: words.tooLong };
        saved = savePhoneFile(deps.workspace, 'Notes', `${name}.ogg`, bytes);
        return { text: `Voice note saved as ${saved}.`, reply: words.voiceFailed((deps.platform ?? process.platform) === 'win32', saved) };
      }
      signal.throwIfAborted();
      saved = savePhoneFile(deps.workspace, 'Notes', `${name}.md`, text);
      return { text: `Voice note saved as ${saved}.` };
    }
    if (message.photo?.length) {
      const photo = [...message.photo].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      const bytes = await download(api, photo, signal);
      signal.throwIfAborted();
      saved = savePhoneFile(deps.workspace, 'Pictures', `Photo ${stamp}.jpg`, bytes);
    } else if (message.document) {
      const bytes = await download(api, message.document, signal);
      signal.throwIfAborted();
      saved = savePhoneFile(deps.workspace, 'Inbox from phone', message.document.file_name || 'File', bytes);
    } else {
      return { text: message.text ?? message.caption ?? '' };
    }
    return { text: `File saved as ${saved}.${message.caption ? `\n${message.caption}` : ''}` };
  }

  async function onUpdate(bot: PhoneBotRecord, update: TelegramUpdate, api: BotApi, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const sender = update.message?.from ?? update.callback_query?.from;
    const chat = update.message?.chat ?? update.callback_query?.message?.chat;
    if (sender?.id !== bot.ownerId || chat?.id !== bot.ownerId || chat.type !== 'private') return;
    const et = sender.language_code ? isEstonian(sender.language_code) : deps.memory.get<boolean>(localeKey(bot)) ?? false;
    await deps.memory.update(localeKey(bot), et);
    await hello(bot, api, signal).catch(() => undefined);
    const retry = retries.get(bot.botId);
    if (retry?.updateId === update.update_id && retry.ownerId === bot.ownerId && retry.roleId === bot.roleId) {
      await retry.deliver(api, signal);
      retries.delete(bot.botId);
      return;
    }
    retries.delete(bot.botId);
    const savedPending = deps.memory.get<PendingQuestion>(key(bot));
    const pending = savedPending?.ownerId === bot.ownerId && savedPending.roleId === bot.roleId ? savedPending : undefined;
    const callback = update.callback_query;
    if (callback) {
      await api.answerCallbackQuery(callback.id, undefined, signal);
      const index = pending?.choices.findIndex((_, i) => callback.data === `${pending.id}:${i}`) ?? -1;
      if (!pending || index < 0 || callback.message?.message_id !== pending.messageId) return;
      const choice = pending.choices[index];
      await record(bot, update, choice.value, false);
      await choose(bot, api, update, pending, choice, et, signal);
      return;
    }
    const message = update.message;
    if (!message) return;
    const forwarded = Boolean(message.forward_origin);
    const oneWord = !forwarded && !message.voice && !message.photo && !message.document && affirmative.test(message.text?.trim() ?? '');
    const choice = oneWord ? pending?.choices.find(item => item.affirmative) : undefined;
    if (pending && choice) {
      await record(bot, update, message.text!, false);
      await choose(bot, api, update, pending, choice, et, signal);
      return;
    }
    let item: { text: string; reply?: string };
    try {
      item = await attachment(api, message, et, signal);
    } catch (error) {
      signal.throwIfAborted();
      item = { text: message.text ?? message.caption ?? 'File could not be saved.', reply: error instanceof TelegramFileTooLargeError ? phoneWords(et).tooLarge : phoneWords(et).failed };
    }
    signal.throwIfAborted();
    if (!item.text) return;
    await record(bot, update, item.text, forwarded);
    if (item.reply) await reply(bot, update.update_id, api, signal, async (api, signal) => { await api.sendMessage(bot.ownerId, item.reply!, undefined, signal); });
    else await turn(bot, api, { updateId: update.update_id, text: item.text, forwarded, receivedAt: message.date * 1000 }, et, signal);
  }

  return { onUpdate, hello };
}
