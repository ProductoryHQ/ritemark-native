import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import Module from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { makeTempDir } from '../testing/tempDir';

const folder = fs.realpathSync(makeTempDir('ritemark-page-command-'));
const page = path.join(folder, 'a.html');
fs.writeFileSync(page, '<html></html>');
const messages: string[][] = [];
const commands: unknown[][] = [];
let workspaceFolders: { uri: { scheme: string; fsPath: string } }[] | undefined;
let choice: string | undefined;
const host = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const load = host._load;
host._load = (name, ...rest) => name === 'vscode' ? {
  workspace: { getWorkspaceFolder: () => undefined, get workspaceFolders() { return workspaceFolders; } },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  window: { showInformationMessage: async (...args: string[]) => { messages.push(args); return choice; } },
  commands: { executeCommand: async (...args: unknown[]) => { commands.push(args); } },
} : load(name, ...rest);
const { publishPage, OUTSIDE_PROJECT_MESSAGE } = require('./pageCommands') as typeof import('./pageCommands');
host._load = load;

test('Publish offers Open Folder in an empty window, and opens it only when chosen', async () => {
  for (choice of [undefined, 'Open Folder']) {
    assert.equal(await publishPage(pathToFileURL(page).href), undefined);
    assert.deepEqual(messages.shift(), ["Open the deck's folder to publish it.", 'Open Folder']);
    assert.deepEqual(commands.splice(0), choice ? [['vscode.openFolder', { fsPath: folder }, { forceReuseWindow: true }]] : []);
  }
});

test('the page command offers the project folder when the page is below a Slide library project', async () => {
  const pages = path.join(folder, 'Pages');
  fs.mkdirSync(pages);
  fs.mkdirSync(path.join(folder, 'Slide library'));
  const nested = path.join(pages, 'nested.html');
  fs.writeFileSync(nested, '<html></html>');
  choice = 'Open Folder';
  assert.equal(await publishPage(pathToFileURL(nested).href), undefined);
  assert.deepEqual(messages.shift(), ["Open the deck's folder to publish it.", 'Open Folder']);
  assert.deepEqual(commands.splice(0), [['vscode.openFolder', { fsPath: folder }, { forceReuseWindow: true }]]);
});

test('a file outside an open project gets the existing notice with no action', async () => {
  workspaceFolders = [{ uri: { scheme: 'file', fsPath: path.join(folder, 'other') } }];
  fs.mkdirSync(workspaceFolders[0].uri.fsPath);
  assert.equal(await publishPage(pathToFileURL(page).href), undefined);
  assert.deepEqual(messages.shift(), [OUTSIDE_PROJECT_MESSAGE]);
  assert.deepEqual(commands, []);
});
