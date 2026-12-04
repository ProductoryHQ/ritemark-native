/**
 * #744 (Sprint 183, PR 4): the VS Code side of a new document's name after its title. When and whether is
 * newDocumentTitleRenames.ts, the name newDocumentTitleName.ts.
 *
 * How. A workspace edit, the path Documents' own rename takes: Documents shows the new name, and `onDidRenameFiles`
 * carries the deck's own folder (decks/decksHost.ts → deckFolderFollow.ts), a document's comment tasks and its Google
 * Docs link along. It runs only once the file's last tab has closed, so no open view is reloaded by it.
 *
 * Two windows on one folder each keep their own tabs: a file closed in one and still open in the other may be renamed
 * by the first (the second's tab then follows the rename as it does any rename in Documents).
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { titleOf, untitledEnding } from './newDocumentTitleName';
import { linkedInProject, TitleRenames, worthReading } from './newDocumentTitleRenames';

/** The files a link to a document or deck can be written in: documents, decks, task cards, pages and settings. */
const LINKING_FILES = '**/*.{md,markdown,rtms,html,htm,json}';
const LINK_SCAN_TIMEOUT_MS = 3000;
const AGENT_RETRY_MS = 5000;

let renames: TitleRenames | null = null;

/** New → Text and New → Deck: Ritemark made this Untitled file, so it may take its title as its name. */
export function noteUntitledMade(fsPath: string): void {
  void renames?.noteMade(fsPath).catch(error => console.warn('[newDocumentTitleName] could not record a new file', error));
}

/** The title an Untitled file Ritemark made shows on its tab until it is renamed; null for any other file. */
export function untitledTabTitle(fsPath: string, text: string): string | null {
  const ending = untitledEnding(path.basename(fsPath));
  if (!ending || !renames?.isMade(fsPath)) return null;
  return titleOf(text, ending);
}

function tabUri(tab: vscode.Tab): vscode.Uri | undefined {
  const input = tab.input;
  if (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) return input.uri;
  return undefined;
}

function hasTab(fsPath: string): boolean {
  return vscode.window.tabGroups.all.some(group => group.tabs.some(tab => {
    const uri = tabUri(tab);
    return uri?.scheme === 'file' && uri.fsPath === fsPath;
  }));
}

function openDocument(fsPath: string): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find(document => document.uri.scheme === 'file' && document.uri.fsPath === fsPath);
}

export function registerNewDocumentTitleNames(context: vscode.ExtensionContext, agentWorking: () => boolean): void {
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  renames = new TitleRenames({
    state: context.globalState,
    hasTab,
    isDirty: file => openDocument(file)?.isDirty ?? false,
    agentWorking,
    async readText(file) {
      if (!(await fs.promises.lstat(file).then(() => true, () => false))) return undefined;
      const open = openDocument(file);
      return open ? open.getText() : fs.promises.readFile(file, 'utf8').catch(() => undefined);
    },
    taken: (file, name) => fs.promises.lstat(path.join(path.dirname(file), name)).then(() => true, error =>
      (error as NodeJS.ErrnoException).code !== 'ENOENT'),
    async linked(file) {
      const madeAt = await fs.promises.stat(file).then(stat => stat.birthtimeMs || stat.ctimeMs, () => 0);
      return linkedInProject(file, path.basename(file), {
        list: async () => (await vscode.workspace.findFiles(LINKING_FILES, '**/node_modules/**', 5000))
          .filter(uri => uri.scheme === 'file').map(uri => uri.fsPath),
        worthReading: async other => openDocument(other) !== undefined ||
          fs.promises.stat(other).then(stat => worthReading(stat, madeAt, process.platform), () => false),
        read: async (other, signal) => openDocument(other)?.getText() ?? fs.promises.readFile(other, { encoding: 'utf8', signal }),
      }, LINK_SCAN_TIMEOUT_MS);
    },
    async rename(file, name) {
      const edit = new vscode.WorkspaceEdit();
      edit.renameFile(vscode.Uri.file(file), vscode.Uri.file(path.join(path.dirname(file), name)), { overwrite: false });
      return vscode.workspace.applyEdit(edit).then(ok => ok, () => false);
    },
    later(retry) {
      if (retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        retry();
      }, AGENT_RETRY_MS);
    },
  });
  const current = renames;
  const warn = (error: unknown) => console.warn('[newDocumentTitleName] could not rename a new file after its title', error);
  const retryAll = () => void current.retryAll().catch(warn);

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(document => {
      if (document.uri.scheme !== 'file' || !untitledEnding(path.basename(document.uri.fsPath))) return;
      void current.saved(document.uri.fsPath, document.getText()).catch(warn);
    }),
    // A tab closed: when it was the file's last, its waiting rename runs
    vscode.window.tabGroups.onDidChangeTabs(event => { if (event.closed.length) retryAll(); }),
    vscode.window.tabGroups.onDidChangeTabGroups(event => { if (event.closed.length) retryAll(); }),
    vscode.workspace.onDidRenameFiles(event => {
      for (const file of event.files) if (file.oldUri.scheme === 'file') void current.gone(file.oldUri.fsPath).catch(warn);
    }),
    vscode.workspace.onDidDeleteFiles(event => {
      for (const file of event.files) if (file.scheme === 'file') void current.gone(file.fsPath).catch(warn);
    }),
    { dispose: () => { clearTimeout(retryTimer); renames = null; } },
  );
  // A rename left waiting by a quit: at once for a file whose tab did not come back, else when its last tab closes
  setTimeout(retryAll, 2000);
}
