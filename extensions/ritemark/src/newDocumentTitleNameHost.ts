/**
 * #744 (Sprint 183, PR 4): the host side of a new document's name after its title (the rules: newDocumentTitleName.ts).
 *
 * When. A file still named "Untitled…" that is saved with a title is renamed once the person has moved on from it:
 * at that save when its tab is not the one in front, else when they leave its tab (another tab, or closing it) with
 * the file saved. VS Code reopens a custom editor's view on a rename (its `rename()` hands back a new editor for the
 * new name), so renaming the tab the person is typing in would reload the editor under their cursor; and with
 * Ritemark's 1-second autosave a save in front can come halfway through the title ("Proj" for "Project plan").
 *
 * How. A workspace edit, the path Documents' own rename takes: the tab and Documents show the new name, the open
 * view follows the file unbrought to front, and `onDidRenameFiles` carries the deck's own folder
 * (decks/decksHost.ts → deckFolderFollow.ts), a document's comment tasks and its Google Docs link along.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { namesFile, renameAfterTitle, untitledEnding } from './newDocumentTitleName';

/** The files a link to a document or deck can be written in: documents, decks, task cards and published pages. */
const LINKING_FILES = '**/*.{md,markdown,rtms,html,htm}';
const LINK_SCAN_LIMIT = 5000;
const LINK_SCAN_TIMEOUT_MS = 3000;

function tabUri(tab: vscode.Tab | undefined): vscode.Uri | undefined {
  const input = tab?.input;
  if (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) return input.uri;
  return undefined;
}

/** Is the file in the tab in front: the active tab of the active group. */
function inFront(uri: vscode.Uri): boolean {
  return tabUri(vscode.window.tabGroups.activeTabGroup.activeTab)?.toString() === uri.toString();
}

function openDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find(document => document.uri.toString() === uri.toString());
}

/** Does any other file in the project name this one. True when the project can't be read through in time. */
async function linkedInProject(uri: vscode.Uri, fileName: string): Promise<boolean> {
  const scan = async () => {
    const files = await vscode.workspace.findFiles(LINKING_FILES, '**/node_modules/**', LINK_SCAN_LIMIT);
    if (files.length >= LINK_SCAN_LIMIT) return true;
    for (const file of files) {
      if (file.scheme !== 'file' || file.toString() === uri.toString()) continue;
      const open = openDocument(file);
      const text = open ? open.getText() : await fs.promises.readFile(file.fsPath, 'utf8').catch(() => '');
      if (namesFile(text, fileName)) return true;
    }
    return false;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(true), LINK_SCAN_TIMEOUT_MS); });
  try {
    return await Promise.race([scan().catch(() => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function registerNewDocumentTitleNames(context: vscode.ExtensionContext): void {
  /** Untitled files saved since they were last looked at, waiting for the person to move on from them. */
  const waiting = new Set<string>();
  const renaming = new Set<string>();

  const tryRename = async (key: string) => {
    if (renaming.has(key)) return;
    const uri = vscode.Uri.parse(key);
    if (inFront(uri)) return;
    const document = openDocument(uri);
    // Unsaved changes: the next save brings it back.
    if (document?.isDirty) return;
    waiting.delete(key);
    renaming.add(key);
    try {
      const text = document ? document.getText() : await fs.promises.readFile(uri.fsPath, 'utf8').catch(() => undefined);
      if (text === undefined) return;
      const folder = path.dirname(uri.fsPath);
      const fileName = path.basename(uri.fsPath);
      await renameAfterTitle(fileName, text, {
        taken: name => fs.promises.lstat(path.join(folder, name)).then(() => true, error =>
          (error as NodeJS.ErrnoException).code !== 'ENOENT'),
        linked: name => linkedInProject(uri, name),
        rename: async name => {
          const edit = new vscode.WorkspaceEdit();
          edit.renameFile(uri, vscode.Uri.file(path.join(folder, name)), { overwrite: false });
          return vscode.workspace.applyEdit(edit).then(ok => ok, () => false);
        },
      });
    } catch (error) {
      console.warn('[newDocumentTitleName] could not rename a new document after its title', error);
    } finally {
      renaming.delete(key);
    }
  };

  const tryWaiting = () => {
    for (const key of [...waiting]) void tryRename(key);
  };

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(document => {
      if (document.uri.scheme !== 'file' || !untitledEnding(path.basename(document.uri.fsPath))) return;
      const key = document.uri.toString();
      waiting.add(key);
      void tryRename(key);
    }),
    vscode.window.tabGroups.onDidChangeTabs(tryWaiting),
    vscode.window.tabGroups.onDidChangeTabGroups(tryWaiting),
    vscode.workspace.onDidRenameFiles(event => {
      for (const file of event.files) waiting.delete(file.oldUri.toString());
    }),
    vscode.workspace.onDidDeleteFiles(event => {
      for (const file of event.files) waiting.delete(file.toString());
    }),
  );
}
