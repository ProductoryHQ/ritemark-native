import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const patch = readFileSync(path.resolve(__dirname, '../../../patches/vscode/018-ritemark-surfaces.patch'), 'utf8');
const stylesheet = patch.split('\ndiff --git ').find(section =>
  section.startsWith('a/src/vs/workbench/browser/media/ritemarkSurfaces.css '));
assert.ok(stylesheet, 'the shell patch includes the surfaces stylesheet');

const css = stylesheet.split('\n').filter(line => line.startsWith('+')).map(line => line.slice(1)).join('\n');
const toastList = '.monaco-workbench > .notifications-toasts .notifications-list-container';
const wrapRule = css.match(/([^{}]+)\{\s*text-wrap: pretty;\s*\}/);
assert.ok(wrapRule, 'toasts use pretty wrapping');
assert.deepEqual(wrapRule[1].split(',').map(selector => selector.trim()), [
  `${toastList} .notification-list-item .notification-list-item-message`,
  `${toastList} .notification-offset-helper`,
], 'the visible message and its height helper use the same wrapping');

const emptyDetails = `${toastList} .notification-list-item > .notification-list-item-details-row:not(:has(.notification-list-item-source:not(:empty), .notification-list-item-buttons-container:not(:empty)))`;
assert.ok(css.includes(`${emptyDetails} {\n\tdisplay: none;\n}`), 'the toast hides its details row only when it has neither source text nor buttons');

// The height helper measures a collapsed toast's message at the width the CSS draws it in: keep the numbers in step.
const viewer = patch.split('\ndiff --git ').find(section =>
  section.startsWith('a/src/vs/workbench/browser/parts/notifications/notificationsViewer.ts '));
assert.ok(viewer, 'the shell patch changes the notifications viewer');
const inset = viewer.match(/TOAST_MESSAGE_INSET = 5 \+ 5 \+ 4 \+ 18 \+ 4;/);
assert.ok(inset, 'the helper subtracts the row padding (5 + 5) and the icon with its margins (4 + 18 + 4)');
const collapsed = `${toastList} .notification-list-item:not(.expanded)`;
assert.ok(css.includes(`${collapsed} .notification-list-item-icon {\n\tflex-basis: 18px;\n}`), 'a collapsed toast\'s icon is 18 wide, as the helper counts it');
assert.ok(viewer.includes('return buttons > 0 ? 4 + 26 * buttons : 0;'), 'the buttons\' box is 4, then 26 for each 22 button and its 4 margin');
assert.ok(css.includes(`${collapsed} .notification-list-item-message > span:first-child::before,\n${toastList} .notification-offset-helper.ritemark-toast-tools::before {\n\tcontent: '';\n\tfloat: right;\n\twidth: var(--ritemark-toast-tools);\n\theight: 20px;\n}`),
  'the message and the height helper keep the same box on their first line');
const toolbar = `${collapsed} .notification-list-item-toolbar-container {`;
assert.ok(css.includes(`${toolbar}\n\tdisplay: block;\n\tposition: absolute;`), 'a collapsed toast\'s toolbar sits in its box and never narrows the message');
assert.ok(!/mask-image/.test(css.slice(css.indexOf(toolbar) - 2000, css.indexOf(toolbar) + 2000)), 'no fade: nothing covers the text');

console.log('noticeToast: all assertions passed');
