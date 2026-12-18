import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhoneRow, PhoneSetupBody, PhoneQr } from './RolePhone';
import type { RolePhoneState } from '../../../../../src/phone/phoneProtocol';

const noop = () => {};
const row = (state: RolePhoneState, notice?: string) => renderToStaticMarkup(createElement(PhoneRow, {
  name: 'Editor', state, notice, onSetup: noop, onOff: noop, onOpen: noop,
}));
assert.match(row({ status: 'off' }), /Text Editor from Telegram/);
assert.match(row({ status: 'off' }), />Set up</);
assert.match(row({ status: 'on', botUsername: 'editor_bot' }), /Open in Telegram/);
assert.match(row({ status: 'on', botUsername: 'editor_bot' }), /Phone options/);
assert.match(row({ status: 'other-computer', botUsername: 'editor_bot' }), /Answering from your other computer/);
assert.match(row({ status: 'stopped-working', botUsername: 'editor_bot' }), /Editor&#x27;s Telegram contact stopped working/);
assert.match(row({ status: 'stopped-working', botUsername: 'editor_bot' }), /Set up again/);
assert.match(row({ status: 'off' }, 'Turned off. To remove Editor from Telegram too, send /deletebot to @BotFather.'), /Turned off.*\/deletebot/);

const body = (step: Parameters<typeof PhoneSetupBody>[0]['step'], qrAvailable = true) => renderToStaticMarkup(createElement(PhoneSetupBody, {
  name: 'Editor', step, qrAvailable, onQr: noop, onPaste: noop, onKey: noop, onPassword: noop, onOwner: noop,
}));
const consent = body({ kind: 'consent' });
assert.match(consent, /It keeps only Editor/);
assert.match(consent, /new login/);
assert.match(consent, /Telegram holds them for up to a day/);
assert.match(consent, /Ritemark uses the Telegram API/);
assert.match(consent, /Show the code/);
assert.match(consent, /Paste a key instead/);
assert.doesNotMatch(body({ kind: 'consent' }, false), /Show the code/);
assert.match(body({ kind: 'qr', url: 'tg://login?token=first' }), /Settings › Devices › Link Desktop Device/);
const qr = (url: string) => renderToStaticMarkup(createElement(PhoneQr, { url }));
assert.notEqual(qr('tg://login?token=first'), qr('tg://login?token=second'));
assert.match(body({ kind: 'password', invalid: true }), /Your Telegram has a password/);
assert.match(body({ kind: 'password', invalid: true }), /Check your password/);
const paste = body({ kind: 'paste' });
assert.match(paste, /send \/newbot/);
assert.match(paste, /Name it Editor/);
assert.match(paste, /Key from BotFather/);
assert.match(paste, /type="password"/);
assert.match(paste, />Connect</);
assert.match(body({ kind: 'waiting' }), /Now send Editor any message from your phone/);
assert.match(body({ kind: 'waiting' }), /Waiting for your message…/);
assert.match(body({ kind: 'owner', name: 'Person', username: 'person' }), /Editor will answer only Person \(@person\). Is that you\?/);
assert.match(body({ kind: 'owner', name: 'Person' }), /No, start over/);
assert.match(body({ kind: 'error', message: 'Try again.', madeBot: 'editor_bot' }), /Telegram made @editor_bot.*\/deletebot/);
console.log('rolePhone: ok');
