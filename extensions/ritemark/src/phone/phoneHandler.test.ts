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
import { phoneWords } from './phoneWords';
import { phoneFilename, savePhoneFile } from './phoneFiles';
import { createPhoneHandler, type PhoneHandlerDeps } from './phoneHandler';
import { VoiceNoteDecodeError, VoiceNoteTooLongError } from './voiceNote';

const bot: PhoneBotRecord = { workspaceId: '/folder', roleId: 'writer', botUsername: 'writer_bot', botId: 123, ownerId: 42 };
const date = new Date(2026, 11, 18, 8, 16);
const person = { id: bot.ownerId, first_name: 'Person', is_bot: false, language_code: 'en' };
const chat = { id: bot.ownerId, type: 'private' as const };
const file = { file_id: 'file', file_unique_id: 'unique', file_size: 10 };
const decision = { cardId: 'abc123', askAt: date.toISOString() };
const voice = { ...file, duration: 30 };

function update(id: number, fields: Partial<TelegramMessage>, language = 'en'): TelegramUpdate {
  return { update_id: id, message: { date: date.getTime() / 1000, message_id: id, chat, from: { ...person, language_code: language }, ...fields } };
}

async function fixture(t: TestContext, overrides: Partial<PhoneHandlerDeps> = {}) {
  const controller = new AbortController();
  const signal = controller.signal;
  t.after(() => controller.abort());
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
    const raw = Buffer.concat(chunks);
    const body = req.headers['content-type']?.startsWith('multipart/form-data')
      ? { raw: raw.toString('utf8') }
      : chunks.length ? JSON.parse(raw.toString()) : {};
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
  const deps: PhoneHandlerDeps = {
    workspace, memory, roleName: () => 'Writer', now: () => date,
    runPhoneTurn: async (_role, message, onQueuedResult) => { turns.push(message); queued = onQueuedResult; return result; },
    hasBoardController: () => true,
    answerDecision: async (id, at, choice) => { assert.equal(id, decision.cardId); assert.equal(at, decision.askAt); answers.push(choice); return true; },
    decoder: () => ({ VoiceNoteTooLongError, oggOpusToWav16k: async (_bytes, duration) => {
      if ((duration ?? 0) > 600) throw new VoiceNoteTooLongError();
      return Buffer.from('wav');
    } }),
    transcribe: async wav => { assert.equal(wav.toString(), 'wav'); return { success: true, text: 'Typed note.' }; },
    ...overrides,
  };
  let handler = createPhoneHandler(deps);
  const submit = (value: TelegramUpdate) => handler.onUpdate(bot, value, api, signal);
  const messages = () => calls.filter(c => c.method === 'sendMessage');
  const latest = () => messages().at(-1)!.body;
  const press = async (id: number, index = 0) => {
    const data = latest().reply_markup.inline_keyboard[index][0].callback_data;
    await submit({ update_id: id, callback_query: { id: String(id), from: person, data, message: { message_id: messageId, chat, date: 1 } } });
  };
  return { workspace, calls, state, turns, answers, submit, messages, latest, press, restart: () => { handler = createPhoneHandler(deps); },
    hello: () => handler.hello(bot, api, signal), failNextMessage: () => { failNextMessage = true; }, result: (value: PhoneTurnResult) => { result = value; },
    queued: (value: Exclude<PhoneTurnResult, { kind: 'busy-queued' }>) => queued!([], value),
  };
}

test('hello once, text, typing, inbox and forwarded messages; only the owner receives replies', async t => {
  const posted: string[][] = [];
  const f = await fixture(t, { postConversation: async (roleId, text, answer) => { posted.push([roleId, text, answer]); } });
  await f.hello();
  await f.hello();
  assert.equal(f.messages().length, 1);
  assert.match(f.latest().text, /Writer/);
  await f.submit(update(1, { text: 'Hello' }));
  assert.equal(f.latest().text, 'Here is my answer.');
  assert.deepEqual(posted, [[bot.roleId, 'Hello', 'Here is my answer.']]);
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
  f.result({ kind: 'question', ...decision, text: 'Where?', options: ['Home', 'A very very very very long option', 'Office'] });
  await f.submit(update(5, { text: 'Where?' }));
  const keyboard = f.latest().reply_markup.inline_keyboard;
  assert.equal(keyboard.length, 3);
  assert.ok(keyboard.every((row: any) => row[0].text.length <= 24));
  f.result({ kind: 'question', ...decision, text: 'Where?', options: ['Home', 'Office', 'Shop', 'Fourth'] });
  await f.submit(update(6, { text: 'Four options' }));
  assert.equal(f.latest().text, 'Where?\n\nHome\nOffice\nShop\nFourth');
  assert.equal(f.latest().reply_markup, undefined);
  f.result({ kind: 'question', text: 'What do you think?' });
  await f.submit(update(7, { text: 'Open' }));
  assert.equal(f.latest().reply_markup, undefined);
});

test('approve signs the requested unchanged draft with a body hash and consumes the keyboard', async t => {
  const posted: string[][] = [];
  const f = await fixture(t, { postConversation: async (roleId, text, answer) => { posted.push([roleId, text, answer]); } });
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
  assert.equal(f.messages().at(-2)!.body.text, '---\ntitle: Memo\n---\n' + body);
  assert.equal(f.latest().text, 'Approve the memo?\n\nKinnita allkirjastab faili Northwind/Memo.md sinu kaustas. Kellelegi midagi ei saadeta.');
  const messageId = 103;
  await f.submit({ update_id: 2, callback_query: { id: '2', from: { ...person, language_code: 'et' }, data: callbackData, message: { message_id: messageId, chat, date: 1 } } });
  const parsed = safeMatter(fs.readFileSync(draft, 'utf8'));
  assert.deepEqual(parsed.data, { title: 'Memo', signed: '2026-12-18 08:16', signedBy: 'you', signedFrom: 'phone' });
  assert.equal(parsed.content, body);
  assert.equal(f.state.get('ritemark.signed.' + relative), createHash('sha256').update(body).digest('hex'));
  assert.equal(fs.readFileSync(path.join(folder, 'Other.md'), 'utf8'), 'Do not change');
  assert.equal(f.turns.length, 1);
  assert.equal(f.latest().text, 'Allkirjastasid kell 08:16. See on failis Northwind/Memo.md. Ma pole seda kellelegi saatnud.');
  assert.deepEqual(posted.at(-1), [bot.roleId, 'Approve', phoneWords(true).signed('08:16', relative)]);
  await f.submit({ update_id: 3, callback_query: { id: '3', from: person, data: callbackData, message: { message_id: messageId, chat, date: 1 } } });
  assert.deepEqual(f.answers, ['Approve']);
});

test('a question already answered at the computer cannot sign from an old phone keyboard', async t => {
  const f = await fixture(t, { decisionIsCurrent: async () => false });
  const relative = 'Memo.md';
  const file = path.join(f.workspace, relative);
  fs.writeFileSync(file, 'Memo body');
  f.result({ kind: 'question', ...decision, text: 'Approve?', options: ['Approve', 'Change something'],
    draft: { path: relative, hash: sha256OfFile(file)! } });
  await f.submit(update(1, { text: 'Show draft' }));
  await f.press(2, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Memo body');
  assert.equal(f.state.get('ritemark.signed.Memo.md'), undefined);
  assert.deepEqual(f.answers, []);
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
  assert.equal(f.state.get(`ritemark.phone.pending.${bot.botId}`), undefined);
  f.result({ kind: 'question', ...decision, text: 'Approve?', options: ['Approve', 'Change something'], draft: { path: 'Drafts/Memo.md', hash: sha256OfFile(draft)! } });
  await f.submit(update(3, { text: 'Ask again' }));
  fs.writeFileSync(draft, 'Changed');
  await f.submit(update(4, { text: 'approve' }));
  assert.match(f.calls.filter(c => c.method === 'editMessageText').at(-1)!.body.text, /already closed/);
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

const pendingKey = `ritemark.phone.pending.${bot.botId}`;

test('a different message clears a question and a question expires at 24 hours', async t => {
  let now = date;
  const f = await fixture(t, { now: () => now });
  const question = { kind: 'question' as const, ...decision, text: 'Proceed?', options: ['Yes', 'No'] };
  f.result(question);
  await f.submit(update(1, { text: 'Ask' }));
  f.result({ kind: 'answer', text: 'Done' });
  await f.submit(update(2, { text: 'Another topic' }));
  assert.equal(f.state.get(pendingKey), undefined);
  await f.submit(update(3, { text: 'yes' }));
  assert.deepEqual(f.answers, []);
  f.result(question);
  await f.submit(update(4, { text: 'Ask again' }));
  f.result({ kind: 'answer', text: 'Done' });
  now = new Date(date.getTime() + 24 * 60 * 60 * 1000);
  await f.submit(update(5, { text: 'yes' }));
  assert.equal(f.state.get(pendingKey), undefined);
  assert.deepEqual(f.answers, []);
});

test('one-word answers distinguish Yes and Approve; ok never guesses', async t => {
  const f = await fixture(t);
  let id = 0;
  async function ask(options: string[]) {
    f.result({ kind: 'question', ...decision, text: 'Choose', options });
    await f.submit(update(++id, { text: 'Ask' }));
    f.result({ kind: 'answer', text: 'Done' });
  }
  async function word(text: string) { await f.submit(update(++id, { text })); }
  await ask(['Yes', 'Approve', 'No']);
  await word('ok');
  assert.deepEqual(f.answers, []);
  await word('jah');
  assert.deepEqual(f.answers, ['Yes']);
  await ask(['Yes', 'Approve']);
  await word('kinnita');
  assert.deepEqual(f.answers, ['Yes', 'Approve']);
  await ask(['Approve', 'Change something']);
  await word('yes');
  assert.deepEqual(f.answers, ['Yes', 'Approve']);
  await word('ok');
  assert.deepEqual(f.answers, ['Yes', 'Approve', 'Approve']);
  await ask(['Yes', 'No']);
  await word('approve');
  assert.deepEqual(f.answers, ['Yes', 'Approve', 'Approve']);
  await word('ok');
  assert.deepEqual(f.answers, ['Yes', 'Approve', 'Approve', 'Yes']);
});

test('no board controller retains the pending question and tells the owner it failed', async t => {
  let available = false;
  const f = await fixture(t, { hasBoardController: () => available });
  f.result({ kind: 'question', ...decision, text: 'Proceed?', options: ['Yes', 'No'] });
  await f.submit(update(1, { text: 'Ask' }));
  const pending = f.state.get(pendingKey);
  await f.submit(update(2, { text: 'yes' }));
  assert.equal(f.latest().text, phoneWords(false).failed);
  assert.equal(f.state.get(pendingKey), pending);
  assert.deepEqual(f.answers, []);
  available = true;
  f.result({ kind: 'answer', text: 'Done' });
  await f.submit(update(3, { text: 'yes' }));
  assert.deepEqual(f.answers, ['Yes']);
});

test('large drafts are attached byte-for-byte before the question; sign precedes a failed board answer', async t => {
  let signedBeforeAnswer = false;
  let workspace: string;
  const f = await fixture(t, { answerDecision: async () => {
    signedBeforeAnswer = safeMatter(fs.readFileSync(path.join(workspace, 'Memo.md'), 'utf8')).data.signedBy === 'you';
    return false;
  } });
  workspace = f.workspace;
  const body = 'Draft ä 🌱\r\n'.repeat(500);
  const target = path.join(workspace, 'Memo.md');
  fs.writeFileSync(target, body);
  f.result({ kind: 'question', ...decision, text: 'Approve?', options: ['Approve', 'Change something'], draft: { path: 'Memo.md', hash: sha256OfFile(target)! } });
  await f.submit(update(1, { text: 'Ask' }));
  const doc = f.calls.findIndex(c => c.method === 'sendDocument');
  assert.ok(doc >= 0);
  assert.match(f.calls[doc].body.raw, /filename="Memo.md"/);
  assert.ok(f.calls[doc].body.raw.includes('\r\n\r\n' + body + '\r\n--'));
  assert.equal(f.calls[doc + 1].method, 'sendMessage');
  assert.equal(f.latest().text, 'Approve?\n\nApprove signs Memo.md in your folder. Nothing is sent to anyone.');
  await f.submit(update(2, { text: 'approve' }));
  assert.ok(signedBeforeAnswer);
  assert.equal(safeMatter(fs.readFileSync(target, 'utf8')).content, body);
  assert.match(f.messages().at(-2)!.body.text, /Signed by you/);
  assert.equal(f.latest().text, phoneWords(false).failed);
  assert.equal(f.state.get(pendingKey), undefined);
});

test('a failed signature leaves the board decision untouched', async t => {
  const f = await fixture(t);
  const target = path.join(f.workspace, 'Memo.md');
  fs.writeFileSync(target, '---js\nthrow new Error("unsafe")\n---\nDraft');
  f.result({ kind: 'question', ...decision, text: 'Approve?', options: ['Approve', 'Change something'], draft: { path: 'Memo.md', hash: sha256OfFile(target)! } });
  await f.submit(update(1, { text: 'Ask' }));
  await f.submit(update(2, { text: 'approve' }));
  assert.deepEqual(f.answers, []);
  assert.equal(f.latest().text, phoneWords(false).signFailed('Memo.md'));
});

test('a draft changed before sending never gets approval buttons', async t => {
  const f = await fixture(t);
  const target = path.join(f.workspace, 'Memo.md');
  fs.writeFileSync(target, 'Original');
  f.result({ kind: 'question', ...decision, text: 'Approve?', options: ['Approve', 'Change something'], draft: { path: 'Memo.md', hash: sha256OfFile(target)! } });
  fs.writeFileSync(target, 'Different');
  await f.submit(update(1, { text: 'Ask' }));
  assert.equal(f.latest().text, phoneWords(false).stale);
  assert.equal(f.state.get(pendingKey), undefined);
});

test('file names strip bidi controls and preserve known compound extensions on clashes', () => {
  const workspace = makeTempDir('phone-filenames-');
  assert.equal(phoneFilename('a\u202ab\u202bc\u202cd\u202de\u202ef\u2066g\u2067h\u2068i\u2069j\u200ek\u200fl.txt'), 'abcdefghijkl.txt');
  for (const [name, clash] of [['Backup.tar.gz', 'Backup 2.tar.gz'], ['Backup.TAR.BZ2', 'Backup 2.TAR.BZ2'], ['Report.final.pdf', 'Report.final 2.pdf']]) {
    assert.equal(savePhoneFile(workspace, 'Files', name, 'one'), 'Files/' + name);
    assert.equal(savePhoneFile(workspace, 'Files', name, 'two'), 'Files/' + clash);
  }
});

test('a saved attachment is checkpointed before sending and remains idempotent after handler restart', async t => {
  const f = await fixture(t);
  await f.hello();
  f.failNextMessage();
  const incoming = update(1, { document: { ...file, file_name: 'Report.pdf' } });
  await assert.rejects(() => f.submit(incoming));
  const saved = f.state.get(`ritemark.phone.attachment.${bot.botId}`) as { updateId: number; item: { saved: string } };
  assert.equal(saved.updateId, 1);
  assert.equal(saved.item.saved, 'Inbox from phone/Report.pdf');
  f.restart();
  await f.submit(incoming);
  assert.equal(f.calls.filter(c => c.method === 'getFile').length, 1);
  assert.deepEqual(fs.readdirSync(path.join(f.workspace, 'Inbox from phone')), ['Report.pdf']);
  assert.equal(readInbox(f.workspace, bot.roleId).length, 1);
});

test('owner callbacks with no chat are acknowledged in their language; strangers are ignored', async t => {
  const f = await fixture(t);
  for (const language_code of ['en', 'et']) {
    const message = language_code === 'et' ? { message_id: 1, date: 1 } as TelegramMessage : undefined;
    await f.submit({ update_id: 1, callback_query: { id: language_code, from: { ...person, language_code }, message } });
    assert.equal(f.calls.at(-1)!.method, 'answerCallbackQuery');
    assert.equal(f.calls.at(-1)!.body.text, phoneWords(language_code === 'et').missingQuestion);
  }
  const count = f.calls.length;
  await f.submit({ update_id: 3, callback_query: { id: 'stranger', from: { ...person, id: 99 } } });
  assert.equal(f.calls.length, count);
  assert.deepEqual(f.answers, []);
});

test('Yes/No with a draft never signs; only explicit Approve can sign', async t => {
  const f = await fixture(t);
  const target = path.join(f.workspace, 'Memo.md');
  fs.writeFileSync(target, 'Original');
  f.result({ kind: 'question', ...decision, text: 'Proceed?', options: ['Yes', 'No'], draft: { path: 'Memo.md', hash: sha256OfFile(target)! } });
  await f.submit(update(1, { text: 'Ask' }));
  assert.deepEqual(f.latest().reply_markup.inline_keyboard.map((row: any) => row[0].text), ['Yes', 'No']);
  f.result({ kind: 'answer', text: 'Done' });
  await f.submit(update(2, { text: 'yes' }));
  assert.deepEqual(f.answers, ['Yes']);
  assert.equal(fs.readFileSync(target, 'utf8'), 'Original');
});

test('if the board disappears just before answering, the question remains pending', async t => {
  const f = await fixture(t, { answerDecision: async () => undefined });
  f.result({ kind: 'question', ...decision, text: 'Proceed?', options: ['Yes', 'No'] });
  await f.submit(update(1, { text: 'Ask' }));
  const pending = f.state.get(pendingKey);
  await f.submit(update(2, { text: 'yes' }));
  assert.equal(f.state.get(pendingKey), pending);
  assert.equal(f.latest().text, phoneWords(false).failed);
});
