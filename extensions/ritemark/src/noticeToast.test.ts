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

console.log('noticeToast: all assertions passed');
