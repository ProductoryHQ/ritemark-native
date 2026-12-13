import assert from 'node:assert/strict';
import { pastedImage } from './composerPaste';

const picture = new File([new Uint8Array([137, 80, 78, 71])], 'image.png', { type: 'image/png' });
const item = (type: string, file: File | null) => ({ type, getAsFile: () => file });

// #1233: a pasted screenshot is taken whatever AI is chosen: the helper has no runtime to ask.
assert.equal(pastedImage([item('text/plain', null), item('image/png', picture)]), picture);
assert.equal(pastedImage([item('text/plain', null), item('text/html', null)]), null, 'a text paste stays the editor\'s');
assert.equal(pastedImage(undefined), null);
assert.equal(pastedImage([item('image/png', null)]), null, 'an image item without a file adds nothing');

console.log('composerPaste tests passed.');
