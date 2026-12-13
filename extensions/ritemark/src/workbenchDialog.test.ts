import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const patch = readFileSync(path.resolve(__dirname, '../../../patches/vscode/018-ritemark-surfaces.patch'), 'utf8');
const sections = patch.split('\ndiff --git ');
const stylesheet = sections.find(section => section.startsWith('a/src/vs/workbench/browser/media/ritemarkSurfaces.css '));
const dialog = sections.find(section => section.startsWith('a/src/vs/base/browser/ui/dialog/dialog.ts '));
assert.ok(stylesheet, 'the shell patch includes the surfaces stylesheet');
assert.ok(dialog, 'the shell patch includes the shared dialog');

const css = stylesheet.split('\n').filter(line => line.startsWith('+')).map(line => line.slice(1)).join('\n');
const row = '.monaco-workbench .monaco-dialog-box > .dialog-buttons-row > .dialog-buttons';
const horizontalRow = '.monaco-workbench .monaco-dialog-box:not(.align-vertical) > .dialog-buttons-row > .dialog-buttons';
const cancelButton = `${horizontalRow} :is(.monaco-button.ritemark-dialog-cancel, .ritemark-dialog-cancel > .monaco-button)`;

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `missing rule for ${selector}`);
  return css.slice(start, css.indexOf('}', start));
}

assert.match(rule(row), /min-width: calc-size\(max-content, min\(size, calc\(90vw - 40px\)\)\);/, 'the sheet widens so the buttons fit on one row');
assert.match(rule(row), /flex-wrap: wrap;/, 'a window too narrow for one row wraps rather than cutting a button');
assert.match(rule(`${row} > .monaco-button`), /flex-shrink: 0;/, 'buttons never shrink below their words');
assert.match(rule(`${row} > .monaco-button`), /white-space: nowrap;/, 'button labels stay on one line');
assert.match(
  rule('.monaco-workbench .monaco-dialog-box:not(.align-vertical) > .dialog-buttons-row > .dialog-buttons > .ritemark-dialog-cancel'),
  /margin-right: auto;/,
  'Cancel leaves the remaining space between itself and the actions',
);
assert.match(rule(cancelButton), /background-color: transparent !important;/);
assert.match(rule(`${cancelButton}:not(:focus)`), /box-shadow: none;/);
assert.match(rule(`${cancelButton}:hover`), /background-color: var\(--rm-hover\) !important;/);
assert.match(rule(`${cancelButton}:focus`), /box-shadow: 0 0 0 2px var\(--rm-desk\), 0 0 0 4px var\(--vscode-focusBorder\);/, 'a focused Cancel has a solid 2 px ring');
assert.match(dialog, /buttonMap\[index\]\.index === this\.options\.cancelId\) \{\n\+\s+button\.element\.classList\.add\('ritemark-dialog-cancel'\)/);
assert.match(
  dialog,
  /buttonMap\.reverse\(\);\n\+\s+const cancelIndex = buttonMap\.findIndex\(button => button\.index === cancelId\);\n\+\s+if \(cancelIndex > 0\) \{\n\+\s+buttonMap\.unshift\(\.\.\.buttonMap\.splice\(cancelIndex, 1\)\);/,
  'the shared dialog renders its cancel index first and its primary action last',
);

console.log('workbenchDialog: all assertions passed');
