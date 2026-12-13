/**
 * Sprint 157: the project's deck files for `DeckLibrary`, through VS Code. A deck that is open is read from its
 * document (the person's unsaved changes included) and written with a `WorkspaceEdit`, saved when it was clean, as
 * the task board's `CardDocuments` does; a closed one is read and written on disk, a new file only by exclusive create.
 */
import { fileCloudState, readLocalText } from '../utils/cloudFiles';
import { deckFolderCheck } from './deckFolderListing';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { DeckFiles } from './DeckLibrary';
import { workspaceDeckPictures } from './workspaceDeckPictures';
import { DECK_GLOB } from './deckFileName';

/** Folders a deck is never looked for in. */
const SKIPPED = '**/{node_modules,.git,.ritemark}/**';
const MAX_DECKS = 2000;

function openDocument(absolute: string): vscode.TextDocument | undefined {
  return vscode.workspace.textDocuments.find(document => document.uri.scheme === 'file' && path.normalize(document.uri.fsPath) === path.normalize(absolute));
}

/** The project folder a deck path is relative to: the window's first folder on disk. */
export function projectRoot(): string | null {
  const folder = vscode.workspace.workspaceFolders?.find(entry => entry.uri.scheme === 'file');
  return folder ? folder.uri.fsPath : null;
}

/** A file's project-relative path with `/`, or null when it is outside the project. */
export function projectRelative(root: string, absolute: string): string | null {
  const relative = path.relative(root, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join('/');
}

/**
 * The file, or the nearest folder of it that exists, is inside the project once links are followed: a linked folder
 * in a project from someone else never takes a write outside it.
 */
export async function insideOnDisk(root: string, target: string): Promise<boolean> {
  let probe = target;
  for (;;) {
    try {
      const [realRoot, real] = await Promise.all([fs.promises.realpath(root), fs.promises.realpath(probe)]);
      return real === realRoot || projectRelative(realRoot, real) !== null;
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return false;
      probe = parent;
    }
  }
}

export function workspaceDeckFiles(root: string): DeckFiles {
  const absolute = async (relative: string) => {
    const target = path.resolve(root, ...relative.split('/'));
    if (projectRelative(root, target) === null || !(await insideOnDisk(root, target))) throw new Error(`${relative} is outside the project.`);
    return target;
  };
  return {
    pictures: workspaceDeckPictures(root),
    async list(options) {
      const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(root, DECK_GLOB), SKIPPED, options?.complete ? undefined : MAX_DECKS);
      const inDeckFolder = deckFolderCheck(root, async dir =>
        (await fs.promises.readdir(dir, { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => entry.name));
      const found: Array<{ path: string; modified: number; cloudOnly?: boolean }> = [];
      for (const uri of uris) {
        const relative = projectRelative(root, uri.fsPath);
        if (!relative || await inDeckFolder(relative)) continue;
        try {
          const stat = await fs.promises.stat(uri.fsPath);
          const cloudOnly = await fileCloudState(uri.fsPath, stat);
          found.push({ path: relative, modified: stat.mtimeMs, ...(cloudOnly ? { cloudOnly: true } : {}) });
        } catch {
          if (options?.complete) throw new Error('The decks using this theme could not all be checked.');
          continue;
        }
      }
      return found;
    },
    async read(relative, background) {
      let target: string;
      try {
        target = await absolute(relative);
      } catch {
        return null;
      }
      const document = openDocument(target);
      if (document) return document.getText();
      try {
        return background ? await readLocalText(target) : await fs.promises.readFile(target, 'utf8');
      } catch {
        return null;
      }
    },
    async write(relative, text, options) {
      const target = await absolute(relative);
      const document = openDocument(target);
      if (document) {
        if (options?.create) throw new Error(`${relative} already exists.`);
        const wasDirty = document.isDirty;
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), text);
        if (!(await vscode.workspace.applyEdit(edit))) throw new Error(`${relative} could not be changed.`);
        if (!wasDirty) await document.save();
        return;
      }
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      if (options?.create) {
        await fs.promises.writeFile(target, text, { encoding: 'utf8', flag: 'wx' });
        return;
      }
      // A whole file at once: written beside, then moved over it.
      const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(temporary, text, 'utf8');
      await fs.promises.rename(temporary, target);
    },
    // Sprint 165 PR 4: the Undo of a topic a library write made. To the Trash, never deleted outright.
    async remove(relative) {
      const target = await absolute(relative);
      await vscode.workspace.fs.delete(vscode.Uri.file(target), { useTrash: true });
    },
    async folderExists(relative) {
      try {
        return (await fs.promises.stat(await absolute(relative))).isDirectory();
      } catch {
        return false;
      }
    },
    // A folder the write made (`Slide library`, `Themes`), taken away only while it is empty: rmdir refuses otherwise.
    async removeEmptyFolder(relative) {
      const target = await absolute(relative);
      if (projectRelative(root, target) === null) return;
      await fs.promises.rmdir(target);
    },
  };
}
