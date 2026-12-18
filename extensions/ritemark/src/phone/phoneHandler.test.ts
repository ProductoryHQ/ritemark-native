import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { makeTempDir } from '../testing/tempDir';
import { readInbox } from '../roles/roleInbox';
import { safeMatter } from '../utils/safeMatter';
import { sha256OfFile } from '../daemon/stepWrite';
import type { PhoneMessage, PhoneTurnResult, PhoneRunDeps } from '../daemon/handlers/StepRunHandler';
import { BotApi, type TelegramUpdate, type TelegramMessage } from './botApi';
import type { PhoneBotRecord } from './phoneBots';
import { createPhoneHandler, type PhoneHandlerDeps } from './phoneHandler';
import { VoiceNoteDecodeError, VoiceNoteTooLongError } from './voiceNote';

const bot: PhoneBotRecord = { workspaceId: '/folder', roleId: 'writer', botUsername: 'writer_bot', botId: 123, ownerId: 42 };
const date = new Date(2026, 11, 18, 8, 16);
const signal = new AbortController().signal;
const person = { id: bot.ownerId, first_name: 'Person', is_bot: false, language_code: 'en' };
const chat = { id: bot.ownerId, type: 'private' as const };
const file = { file_id: 'file', file_unique_id: 'unique', file_size: 10 };
const decision = { cardId: 'abc123', askAt: date.toISOString() };
const voice = { ...file, duration: 30 };

function update(id: number, fields: Partial<TelegramMessage>, language = 'en'): TelegramUpdate {
  return { update_id: id, message: { date: date.getTime() / 1000, message_id: id, chat, from: { ...person, language_code: language }, ...fields } };
}

async function fixture(t: TestContext, overrides: Partial<PhoneHandlerDeps> = {}) {
  const workspace = makeTempDir('phone-handler-');
  const calls: Array<{ method: string; body: Record<string, any> }> = [];
  const turns: PhoneMessage[] = [];
  const answers: string[] = [];
  const state = new Map<string, unknown>();
  const memory = {
    get<T>(key: string) { return state.get(key) as T | undefined; },
    async update(key: string, value: unknown) { state.set(key, value); },
  };
  let result: PhoneTurnResult = { kind: 'answer', text: 'Here is my answer.' };
  let queued: PhoneRunDeps['onQueuedResult'] | undefined;
  let messageId = 100;
  let failNextMessage = false;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const method = req.url?.startsWith('/file/') ? 'download' : req.url!.split('/').pop()!;
    calls.push({ method, body });
    if (method === 'sendMessage' && failNextMessage) {
      failNextMessage = false;
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error_code: 500 }));
      return;
    }
    if (method === 'download') { res.end('audio or photo bytes'); return; }
    const value = method === 'sendMessage'
      ? { message_id: ++messageId, date: 1, chat, text: body.text }
      : method === 'getFile' ? { ...file, file_path: 'files/one' } : true;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, result: value }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const api = new BotApi('fake-local-test-only', `http://127.0.0.1:${address.port}`);
  const handler = createPhoneHandler({
    workspace, memory, roleName: () => 'Writer', now: () => date,
    runPhoneTurn: async (_role, message, onQueuedResult) => { turns.push(message); queued = onQueuedResult; return result; },
    answerDecision: async (id, at, choice) => { assert.equal(id, decision.cardId); assert.equal(at, decision.askAt); answers.push(choice); return true; },
    decoder: () => ({ VoiceNoteTooLongError, oggOpusToWav16k: async (_bytes, duration) => {
      if ((duration ?? 0) > 600) throw new VoiceNoteTooLongError();
      return Buffer.from('wav');
    } }),
    transcribe: async wav => { assert.equal(wav.toString(), 'wav'); return { success: true, text: 'Typed note.' }; },
    ...overrides,
  });
  const submit = (value: TelegramUpdate) => handler.onUpdate(bot, value, api, signal);
  const messages = () => calls.filter(c => c.method === 'sendMessage');
  const latest = () => messages().at(-1)!.body;
  const press = async (id: number, index = 0) => {
    const data = latest().reply_markup.inline_keyboard[index][0].callback_data;
    await submit({ update_id: id, callback_query: { id: String(id), from: person, data, message: { message_id: messageId, chat, date: 1 } } });
  };
  return { workspace, calls, state, turns, answers, submit, messages, latest, press,
    hello: () => handler.hello(bot, api, signal), failNextMessage: () => { failNextMessage = true; }, result: (value: PhoneTurnResult) => { result = value; },
    queued: (value: Exclude<PhoneTurnResult, { kind: 'busy-queued' }>) => queued!([], value),
  };
}

test('hello once, text, typing, inbox and forwarded messages; only the owner receives replies', async t => {
  const f = await fixture(t);
  await f.hello();
  await f.hello();
  assert.equal(f.messages().length, 1);
  assert.match(f.latest().text, /Writer/);
  await f.submit(update(1, { text: 'Hello' }));
  assert.equal(f.latest().text, 'Here is my answer.');
  assert.ok(f.calls.some(c => c.method === 'sendChatAction' && c.body.action === 'typing'));
  assert.deepEqual(f.turns[0], { text: 'Hello', forwarded: false, updateId: 1, receivedAt: date.getTime() });
  await f.submit(update(2, { text: 'Forwarded quote', forward_origin: { type: 'user', date: 1 } }));
  const records = readInbox(f.workspace, bot.roleId);
  assert.equal(records.length, 2);
  assert.equal(records[0].from, '@phone');
  assert.equal(records[0].via, 'telegram');
  assert.equal(records[0].update, 1);
  assert.equal(records[1].forwarded, true);
  assert.equal(f.turns[1].forwarded, true);
  await f.submit(update(3, { text: 'Stranger', from: { ...person, id: 99 } }));
  assert.equal(f.turns.length, 2);
  assert.ok(f.calls.filter(c => 'chat_id' in c.body).every(c => c.body.chat_id === bot.ownerId));
});

test('questions use localized buttons, role options and open questions; buttons and jah answer the board', async t => {
  const f = await fixture(t);
  f.result({ kind: 'question', ...decision, text: 'Proceed?', options: ['Yes', 'No'] });
  await f.submit(update(1, { text: 'Ask me' }, 'et-EE'));
  assert.deepEqual(f.latest().reply_markup.inline_keyboard.map((row: any) => row[0].text), ['Jah', 'Ei']);
  f.result({ kind: 'answer', text: 'Done' });
  await f.press(2, 1);
  assert.deepEqual(f.answers, ['No']);
  assert.ok(f.calls.some(c => c.method === 'answerCallbackQuery'));
  const edited = f.calls.find(c => c.method === 'editMessageText')!.body;
  assert.deepEqual(edited.reply_markup.inline_keyboard, []);
  assert.match(edited.text, /No · 08:16|Ei · 08:16/);
  f.result({ kind: 'question', ...decision, text: 'Proceed?', options: ['Yes', 'No'] });
  await f.submit(update(3, { text: 'Ask again' }, 'et'));
  f.result({ kind: 'answer', text: 'Done' });
  await f.submit(update(4, { text: '  JaH  ' }, 'et'));
  assert.deepEqual(f.answers, ['No', 'Yes']);
  f.result({ kind: 'question', ...decision, text: 'Where?', options: ['Home', 'A very very very very long option', 'Office', 'Fourth'] });
  await f.submit(update(5, { text: 'Where?' }));
  const keyboard = f.latest().reply_markup.inline_keyboard;
  assert.equal(keyboard.length, 3);
  assert.ok(keyboard.every((row: any) => row[0].text.length <= 24));
  f.result({ kind: 'question', text: 'What do you think?' });
  await f.submit(update(6, { text: 'Open' }));
  assert.equal(f.latest().reply_markup, undefined);
});

test('approve signs the requested unchanged draft with a body hash and consumes the keyboard', async t => {
  const f = await fixture(t);
  const folder = path.join(f.workspace, 'Northwind');
  fs.mkdirSync(folder);
  const relative = 'Northwind/Memo.md';
  const draft = path.join(f.workspace, relative);
  const body = 'This is the memo.\n\nSecond paragraph.\n';
  fs.writeFileSync(draft, '---\ntitle: Memo\n---\n' + body);
  fs.writeFileSync(path.join(folder, 'Other.md'), 'Do not change');
  f.result({ kind: 'question', ...decision, text: 'Approve the memo?', options: ['Approve', 'Change something'], draft: { path: relative, hash: sha256OfFile(draft)! } });
  await f.submit(update(1, { text: 'Show draft' }, 'et'));
  assert.deepEqual(f.latest().reply_markup.inline_keyboard.map((row: any) => row[0].text), ['Kinnita', 'Muuda midagi']);
  const callbackData = f.latest().reply_markup.inline_keyboard[0][0].callback_data;
  const messageId = 102;
  await f.submit({ update_id: 2, callback_query: { id: '2', from: { ...person, language_code: 'et' }, data: callbackData, message: { message_id: messageId, chat, date: 1 } } });
  const parsed = safeMatter(fs.readFileSync(draft, 'utf8'));
  assert.deepEqual(parsed.data, { title: 'Memo', signed: '2026-12-18 08:16', signedBy: 'you', signedFrom: 'phone' });
  assert.equal(parsed.content, body);
  assert.equal(f.state.get('ritemark.signed.' + relative), createHash('sha256').update(body).digest('hex'));
  assert.equal(fs.readFileSync(path.join(folder, 'Other.md'), 'utf8'), 'Do not change');
  assert.equal(f.turns.length, 1);
  assert.equal(f.latest().text, 'Allkirjastasid kell 08:16. See on failis Northwind/Memo.md. Ma pole seda kellelegi saatnud.');
  await f.submit({ update_id: 3, callback_query: { id: '3', from: person, data: callbackData, message: { message_id: messageId, chat, date: 1 } } });
  assert.deepEqual(f.answers, ['Approve']);
});

test('a stale draft or forwarded yes cannot sign', async t => {
  const f = await fixture(t);
  fs.mkdirSync(path.join(f.workspace, 'Drafts'));
  const draft = path.join(f.workspace, 'Drafts/Memo.md');
  fs.writeFileSync(draft, 'Original');
  f.result({ kind: 'question', ...decision, text: 'Approve?', options: ['Approve', 'Change something'], draft: { path: 'Drafts/Memo.md', hash: sha256OfFile(draft)! } });
  await f.submit(update(1, { text: 'Draft' }));
  f.result({ kind: 'answer', text: 'Quote received' });
  await f.submit(update(2, { text: 'yes', forward_origin: { type: 'user', date: 1 } }));
  assert.deepEqual(f.answers, []);
  fs.writeFileSync(draft, 'Changed');
  await f.submit(update(3, { text: 'approve' }));
  assert.deepEqual(f.answers, []);
  assert.equal(fs.readFileSync(draft, 'utf8'), 'Changed');
});

test('caps, failures and queued results', async t => {
  const f = await fixture(t);
  f.result({ kind: 'cap-reached' });
  await f.submit(update(1, { text: 'Hi' }));
  assert.match(f.latest().text, /my limit for today/);
  f.result({ kind: 'failed' });
  await f.submit(update(2, { text: 'Hi' }));
  assert.equal(f.latest().text, "Something went wrong and I couldn't answer. Send it again, or ask me in Ritemark on your computer.");
  f.result({ kind: 'busy-queued' });
  const count = f.messages().length;
  await f.submit(update(3, { text: 'Hi' }));
  assert.equal(f.messages().length, count);
  await f.queued({ kind: 'answer', text: 'Batched result' });
  assert.equal(f.latest().text, 'Batched result');
});

test('voice notes are typed out, named uniquely, and no audio is stored; long notes are refused', async t => {
  const f = await fixture(t);
  await f.submit(update(1, { voice }));
  await f.submit(update(2, { voice }));
  assert.deepEqual(fs.readdirSync(path.join(f.workspace, 'Notes')).sort(), ['Voice note 2026-12-18 08.16 2.md', 'Voice note 2026-12-18 08.16.md']);
  assert.equal(fs.readFileSync(path.join(f.workspace, 'Notes/Voice note 2026-12-18 08.16.md'), 'utf8'), 'Typed note.');
  assert.match(f.turns[0].text, /Notes\/Voice note 2026-12-18 08.16.md/);
  await f.submit(update(3, { voice: { ...voice, duration: 601 } }));
  assert.match(f.latest().text, /10 minutes/);
  assert.equal(f.turns.length, 2);
});

test('decode and Whisper failures save OGG with the appropriate words', async t => {
  const f = await fixture(t, { platform: 'win32', decoder: () => ({ VoiceNoteTooLongError, oggOpusToWav16k: async () => { throw new VoiceNoteDecodeError(); } }) });
  await f.submit(update(1, { voice }, 'et'));
  assert.equal(fs.readFileSync(path.join(f.workspace, 'Notes/Voice note 2026-12-18 08.16.ogg'), 'utf8'), 'audio or photo bytes');
  assert.match(f.latest().text, /^Salvestasin su häälsõnumi faili Notes\/Voice note .*\.ogg, aga Windowsis ma seda veel tekstiks teha ei oska\.$/);
  const mac = await fixture(t, { platform: 'darwin', transcribe: async () => ({ success: false, text: '' }) });
  await mac.submit(update(1, { voice }));
  assert.match(mac.latest().text, /couldn't type it out/);
  assert.equal(mac.turns.length, 0);
});

test('photo uses largest size; files sanitize traversal and reserve unique names; links and huge files are refused', async t => {
  const f = await fixture(t);
  await f.submit(update(1, { photo: [{ ...file, file_id: 'big', width: 100, height: 100 }, { ...file, file_id: 'small', width: 10, height: 10 }] }));
  assert.equal(f.calls.find(c => c.method === 'getFile')!.body.file_id, 'big');
  assert.ok(fs.existsSync(path.join(f.workspace, 'Pictures/Photo 2026-12-18 08.16.jpg')));
  await f.submit(update(2, { document: { ...file, file_name: '../../outside.txt' } }));
  await f.submit(update(3, { document: { ...file, file_name: '..\\outside.txt' } }));
  assert.deepEqual(fs.readdirSync(path.join(f.workspace, 'Inbox from phone')).sort(), ['outside 2.txt', 'outside.txt']);
  assert.match(f.turns[2].text, /Inbox from phone\/outside 2.txt/);
  const downloads = f.calls.filter(c => c.method === 'getFile').length;
  await f.submit(update(4, { document: { ...file, file_size: 21 * 1024 * 1024 } }));
  assert.equal(f.calls.filter(c => c.method === 'getFile').length, downloads);
  assert.match(f.latest().text, /20 MB/);
  const other = makeTempDir('phone-handler-outside-');
  fs.symlinkSync(other, path.join(f.workspace, 'Notes'), 'junction');
  await f.submit(update(5, { voice }));
  assert.deepEqual(fs.readdirSync(other), []);
  assert.equal(f.turns.length, 3);
});

test('a refused reply is retried without another turn, file or inbox record', async t => {
  const f = await fixture(t);
  await f.hello();
  f.failNextMessage();
  const incoming = update(1, { document: { ...file, file_name: 'Report.pdf' } });
  await assert.rejects(() => f.submit(incoming));
  await f.submit(incoming);
  assert.equal(f.latest().text, 'Here is my answer.');
  assert.equal(f.turns.length, 1);
  assert.equal(readInbox(f.workspace, bot.roleId).length, 1);
  assert.deepEqual(fs.readdirSync(path.join(f.workspace, 'Inbox from phone')), ['Report.pdf']);
});
