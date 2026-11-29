import * as fs from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isRelativeImagePath } from '../utils/imagePaths';
import { isInside, samePath } from '../utils/pathIdentity';
import { LIBRARY_FOLDER } from './DeckLibrary';
import { isThemeId } from './deckTheme';

/** The containing workspace wins. Only a folderless window looks for the nearest project on disk. */
export function themeRootOf(deckPath: string, named: string | null = null, home = homedir()): string {
  const workspace = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(deckPath));
  if (workspace) return workspace.uri.fsPath;
  const folder = path.dirname(deckPath);
  if (vscode.workspace.workspaceFolders?.length) return folder;
  const theme = isThemeId(named?.trim()) ? null : named?.trim();
  if (theme && (!isRelativeImagePath(theme) || theme.split(/[\\/]/).includes('..'))) return folder;
  try {
    // Walk real parents so aliases for home or a linked deck folder cannot cross the stop.
    const realHome = fs.realpathSync(home);
    for (let root = fs.realpathSync(folder); path.dirname(root) !== root; root = path.dirname(root)) {
      if (samePath(root, realHome) || isInside(realHome, root)) break;
      try {
        const marker = fs.realpathSync(path.resolve(root, theme || LIBRARY_FOLDER));
        if (!isInside(marker, root)) continue;
        const stat = fs.statSync(marker);
        if (theme ? stat.isFile() : stat.isDirectory()) return root;
      } catch {
        // No accessible marker here. Try the parent.
      }
    }
  } catch {
    // The deck's folder may have disappeared since the document opened.
  }
  return folder;
}
