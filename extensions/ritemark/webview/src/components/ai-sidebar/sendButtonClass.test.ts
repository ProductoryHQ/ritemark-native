import assert from 'node:assert/strict';
import { sendButtonClass } from './sendButtonClass';

const quiet = sendButtonClass(false, true);
assert.ok(quiet.split(' ').includes('bg-[var(--r-surface-soft)]'));
assert.equal(sendButtonClass(false, false), quiet, 'An empty composer stays quiet');
assert.equal(sendButtonClass(true, true), quiet, 'Disabled Send stays quiet with words');

const accent = sendButtonClass(true, false).split(' ');
assert.ok(accent.includes('bg-[var(--r-accent)]'), 'Enabled Send with words takes the accent');
assert.ok(accent.includes('text-[var(--r-on-accent)]'), 'The icon uses the on-accent colour');
assert.ok(accent.includes('hover:bg-[var(--r-accent-deep)]'), 'Hover changes the fill');

console.log('sendButtonClass: all assertions passed');
