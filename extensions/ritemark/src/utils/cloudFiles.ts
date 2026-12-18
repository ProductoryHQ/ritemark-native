/**
 * Sprint 148 (R1, A4): a file kept only online is never downloaded.
 *
 * - The Mac: iCloud Drive's and the File Provider clouds' (OneDrive, Dropbox,
 *   Google Drive) evicted files are "dataless": a size and no blocks on disk.
 *   `stat` and `readdir` don't download them; reading would. Such a file is
 *   found by its name. (A sparse file with nothing written in it has no blocks
 *   either; it holds no words, so being found by name loses nothing. A file the
 *   file system stores compressed keeps its blocks and is read: A4.)
 * - Windows: nothing under a OneDrive folder is read until audit A4 proves a
 *   check that tells an online-only file without opening it (spec R1). The
 *   folders are the `OneDrive*` environment variables' and any folder named
 *   "OneDrive" or "OneDrive - <organisation>".
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export type CloudState = 'online-only' | 'cloud-folder' | null;

const ONEDRIVE_FOLDER = /^onedrive( - .+)?$/i;

/** Copied, with `inOneDriveFolder`, into VS Code's text search by patch 024 (`services/search/node/ritemarkOnlineOnly.ts`): keep them in step. */
export function oneDriveRootsFromEnv(env: Record<string, string | undefined>): string[] {
  const roots = new Set<string>();
  for (const name of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    const value = env[name]?.trim();
    if (value) roots.add(value);
  }
  return [...roots];
}

function isUnder(candidate: string, root: string): boolean {
  const a = path.win32.normalize(candidate).toLowerCase();
  const b = path.win32.normalize(root).toLowerCase().replace(/[\\/]+$/, '');
  return a === b || a.startsWith(`${b}\\`);
}

/** Windows: is this path in a OneDrive folder? */
export function inOneDriveFolder(filePath: string, oneDriveRoots: readonly string[]): boolean {
  if (oneDriveRoots.some((root) => isUnder(filePath, root))) return true;
  return path.win32.normalize(filePath).split('\\').some((segment) => ONEDRIVE_FOLDER.test(segment));
}

export interface StatShape {
  size: number;
  blocks?: number;
}

/**
 * Whether a file may be read without downloading it. The Mac rule (bytes but no blocks) is copied into VS Code's
 * text search by patch 024 (`isOnlineOnlyCandidate` in `services/search/node/ritemarkOnlineOnly.ts`, #1285):
 * keep the two in step. The same file also copies `oneDriveRootsFromEnv` and `inOneDriveFolder` above; there
 * only OneDrive placeholders are skipped on Windows.
 */
export function cloudState(filePath: string, stat: StatShape, platform: string = process.platform, oneDriveRoots?: readonly string[]): CloudState {
  if (platform === 'win32') return inOneDriveFolder(filePath, oneDriveRoots ?? oneDriveRootsFromEnv(process.env)) ? 'cloud-folder' : null;
  if (platform === 'darwin' && stat.size > 0 && stat.blocks === 0) return 'online-only';
  return null;
}

/** Probe allocation on the Mac. Windows skips by path before opening the file. */
export async function fileCloudState(file: string, stat?: fs.Stats): Promise<CloudState> {
  if (process.platform !== 'darwin') return cloudState(file, WINDOWS_STAT);
  const info = stat ?? await fs.promises.stat(file);
  return info.isFile() ? cloudState(file, info) : null;
}

export function fileCloudStateSync(file: string, stat?: fs.Stats): CloudState {
  if (process.platform !== 'darwin') return cloudState(file, WINDOWS_STAT);
  const info = stat ?? fs.statSync(file);
  return info.isFile() ? cloudState(file, info) : null;
}

// Windows uses the folder rule, independent of file size or allocation.
const WINDOWS_STAT = { size: 0 };

export class CloudFileError extends Error {
  constructor() {
    super('This file cannot be read without risking a download.');
  }
}

export async function requireLocalFile(file: string, stat?: fs.Stats): Promise<void> {
  const state = await fileCloudState(file, stat);
  if (!state) return;
  // F_OK preserves missing-file handling for callers that may create a file at this path.
  if (state === 'cloud-folder') await fs.promises.access(file);
  throw new CloudFileError();
}

export function requireLocalFileSync(file: string, stat?: fs.Stats): void {
  if (fileCloudStateSync(file, stat)) throw new CloudFileError();
}

/** The same text read a caller already makes, after the metadata check. */
export async function readLocalText(file: string, signal?: AbortSignal): Promise<string> {
  await requireLocalFile(file);
  return fs.promises.readFile(file, { encoding: 'utf8', signal });
}

