import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parse } from 'node-html-parser';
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
const stopped = parse(row({ status: 'stopped-working', botUsername: 'editor_bot' }));
assert.equal(stopped.querySelector('.truncate')?.text, 'Stopped working');
assert.equal(stopped.querySelector('.truncate')?.getAttribute('data-state'), 'closed', 'The row text has a tooltip trigger');
assert.match(stopped.toString(), /Set up again/);
const source = readFileSync(new URL('./RolePhone.tsx', import.meta.url), 'utf8');
assert.match(source, /const tip = state.status === 'stopped-working' \? \`\$\{name\}'s Telegram contact stopped working\` : line/);
assert.match(source, /<Tooltip label=\{tip\} asChild>/);
assert.match(source, /<DropdownMenuContent side="bottom" align="end" className="min-w-\[8rem\]">/);
assert.match(source, /<DropdownMenuItem onSelect=\{onOff\}>Turn off<\/DropdownMenuItem>/);
for (const state of [
  { status: 'off' },
  { status: 'on', botUsername: 'editor_bot' },
  { status: 'other-computer', botUsername: 'editor_bot' },
  { status: 'stopped-working', botUsername: 'editor_bot' },
] satisfies RolePhoneState[]) {
  const label = parse(row(state)).querySelector('.truncate')!;
  assert.ok(label.parentNode.classList.contains('h-7'));
  assert.ok(label.parentNode.classList.contains('flex-nowrap'));
}
assert.match(row({ status: 'off' }, 'Turned off. To remove Editor from Telegram too, send /deletebot to @BotFather.'), /Turned off.*\/deletebot/);

const body = (step: Parameters<typeof PhoneSetupBody>[0]['step'], qrAvailable = true) => renderToStaticMarkup(createElement(PhoneSetupBody, {
  name: 'Editor', step, qrAvailable, onQr: noop, onPaste: noop, onKey: noop, onPassword: noop, onOwner: noop,
}));
function footer(markup: string, actions: string[], primary = true) {
  const buttons = parse(markup).querySelectorAll('button');
  assert.deepEqual(buttons.map(button => button.text), actions);
  const footer = buttons[0].parentNode.parentNode;
  for (const name of ['flex-nowrap', 'justify-end', 'p-0']) {
    assert.ok(footer.classList.contains(name), `Footer uses ${name}`);
  }
  for (const [index, button] of buttons.entries()) {
    assert.equal(button.parentNode.parentNode, footer);
    assert.ok(button.classList.contains('whitespace-nowrap'));
    assert.equal(button.parentNode.getAttribute('data-state'), 'closed', 'The action has a tooltip trigger');
    assert.equal(button.classList.contains('bg-primary'), primary && index === buttons.length - 1);
  }
}
const consent = body({ kind: 'consent' });
assert.match(consent, /It keeps only Editor/);
assert.match(consent, /new login/);
assert.match(consent, /Telegram holds them for up to a day/);
assert.match(consent, /Ritemark uses the Telegram API/);
assert.match(consent, /Show the code/);
assert.match(consent, /Paste a key instead/);
assert.ok(parse(consent).firstElementChild?.classList.contains('text-pretty'));
footer(consent, ['Paste a key instead', 'Show the code']);
assert.doesNotMatch(body({ kind: 'consent' }, false), /Show the code/);
footer(body({ kind: 'consent' }, false), ['Paste a key instead'], false);
const qrStep = body({ kind: 'qr', url: 'tg://login?token=first' });
assert.match(qrStep, /Settings › Devices › Link Desktop Device/);
footer(qrStep, ['Paste a key instead'], false);
const qr = (url: string) => renderToStaticMarkup(createElement(PhoneQr, { url }));
assert.notEqual(qr('tg://login?token=first'), qr('tg://login?token=second'));
const password = body({ kind: 'password', invalid: true });
assert.match(password, /Your Telegram has a password/);
footer(password, ['Paste a key instead', 'Continue']);
const passwordForm = parse(password).querySelector('form')!;
const passwordInput = passwordForm.querySelector('input')!;
const error = passwordForm.querySelector('[role="alert"]')!;
assert.equal(error.text, 'Check your password and try again.');
assert.equal(passwordInput.parentNode.nextElementSibling, error, 'The error is directly below the labelled field');
assert.equal(passwordInput.getAttribute('aria-describedby'), error.getAttribute('id'));
assert.equal(passwordInput.getAttribute('aria-invalid'), 'true');
assert.ok(passwordInput.classList.contains('border-[var(--r-error)]'));
assert.ok(error.classList.contains('text-[var(--r-error)]'));
const validPassword = body({ kind: 'password', invalid: false });
assert.doesNotMatch(validPassword, /Check your password|aria-describedby=|aria-invalid=/);
assert.match(source, /onChange=\{event => \{ setValue\(event.target.value\); setShowError\(false\); \}\}/);
const paste = body({ kind: 'paste' });
assert.match(paste, /send \/newbot/);
assert.match(paste, /Name it Editor/);
assert.match(paste, /Copy the key BotFather sends \(it starts like 123456:ABC\) and paste it here\./);
assert.match(paste, /Key from BotFather/);
assert.match(paste, /type="password"/);
assert.match(paste, />Connect</);
footer(paste, ['Connect']);
assert.match(body({ kind: 'waiting' }), /Now send Editor any message from your phone/);
assert.match(body({ kind: 'waiting' }), /Waiting for your message…/);
const owner = body({ kind: 'owner', name: 'Person', username: 'person' });
assert.match(owner, /Editor will answer only Person \(@person\)\.<br\/>Is that you\?/);
footer(owner, ['No, start over', 'Yes']);
assert.match(body({ kind: 'owner', name: 'Person' }), /No, start over/);
assert.match(body({ kind: 'error', message: 'Try again.', madeBot: 'editor_bot' }), /Telegram made @editor_bot.*\/deletebot/);
footer(body({ kind: 'error', message: 'Try again.' }), ['Paste a key instead'], false);
console.log('rolePhone: ok');
