/** The account's record of project theme copies. Paths are keys only; nothing from this file is opened as a path. */
import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isThemeId } from './deckTheme';

export interface ThemeCopyProvenance { id: string; stamp: string }
interface Entry extends ThemeCopyProvenance { path: string }

export const MAX_RECORDED_THEME_COPIES = 2000;
const MAX_LEDGER_BYTES = 16 * 1024 * 1024;
const LEDGER = 'copies.json';
const STALE_LOCK_MS = 60_000;
const activeOwners = new Set<string>();

class UnreadableLedger extends Error {}

function isUnreadableLedger(error: unknown): boolean {
  return error instanceof UnreadableLedger || hasCode(error, 'EACCES', 'EPERM', 'EIO');
}

export function hasCode(error: unknown, ...codes: string[]): boolean {
  return codes.includes((error as NodeJS.ErrnoException)?.code ?? '');
}

function valid(value: Partial<ThemeCopyProvenance> | null | undefined): value is ThemeCopyProvenance {
  return !!value && isThemeId(value.id) && typeof value.stamp === 'string' && /^\d{1,15}-[a-f0-9]{64}$/.test(value.stamp);
}

/** Also rejects a linked directory component: a validated store path may have moved since the previous await. */
export async function checkFolder(folder: string): Promise<void> {
  const real = await fs.realpath(folder);
  const different = process.platform === 'darwin'
    ? path.relative(real.normalize('NFC'), folder.normalize('NFC'))
    : path.relative(real, folder);
  if (different || !(await fs.lstat(folder)).isDirectory()) {
    throw new Error('The theme folder moved or is a link. Try again.');
  }
}

async function readEntries(folder: string, attempts = 3): Promise<Entry[]> {
  await checkFolder(folder);
  const file = path.join(folder, LEDGER);
  const seen = await fs.lstat(file).catch(error => {
    if (!hasCode(error, 'ENOENT')) throw error;
    return null;
  });
  if (!seen) return [];
  if (!seen.isFile()) throw new Error('The record of theme copies is not a regular file.');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let json: string;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('The record of theme copies is not a regular file.');
    if (stat.size > MAX_LEDGER_BYTES) throw new UnreadableLedger('The record of theme copies is too large.');
    if (seen.dev !== stat.dev || seen.ino !== stat.ino) {
      // A writer may have published between lstat and open. Never read an unchecked descriptor.
      if (attempts > 1) return readEntries(folder, attempts - 1);
      throw new Error('Another window is updating your themes. Try again.');
    }
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const read = await handle.read(bytes, used, bytes.length - used);
      if (!read.bytesRead) break;
      used += read.bytesRead;
    }
    if (used !== stat.size) throw new Error('The record of theme copies changed while it was being read.');
    json = bytes.toString('utf8', 0, used);
  } finally {
    await handle.close();
  }
  let entries: unknown;
  try {
    entries = JSON.parse(json);
  } catch {
    throw new UnreadableLedger('The record of theme copies is unreadable.');
  }
  if (!Array.isArray(entries) || entries.length > MAX_RECORDED_THEME_COPIES ||
      !entries.every(item => valid(item) && Object.keys(item).length === 3 && 'path' in item && typeof item.path === 'string' && path.isAbsolute(item.path)) ||
      new Set(entries.map(item => item.path)).size !== entries.length) {
    throw new UnreadableLedger('The record of theme copies is unreadable.');
  }
  return entries;
}

/** Caller holds the writer lock. Preserve the entire damaged file and discard all its claims. */
async function recoverEntries(folder: string): Promise<Entry[]> {
  try {
    return await readEntries(folder);
  } catch (error) {
    if (!isUnreadableLedger(error)) throw error;
    await checkFolder(folder);
    const file = path.join(folder, LEDGER);
    if (!(await fs.lstat(file)).isFile()) throw error;
    for (let time = Date.now(); ; time++) {
      const backup = path.join(folder, 'copies-unreadable-' + time + '.json');
      try {
        await fs.lstat(backup);
      } catch (missing) {
        if (!hasCode(missing, 'ENOENT')) throw missing;
        await fs.rename(file, backup);
        return [];
      }
    }
  }
}

export async function readCopyProvenance(folder: string, key: string): Promise<ThemeCopyProvenance | null> {
  const entries = await readEntries(folder).catch(error => {
    if (!isUnreadableLedger(error)) throw error;
    // Re-read under the lock: another host may already have repaired or replaced the record.
    return locked(folder, () => recoverEntries(folder));
  });
  const entry = entries.find(entry => entry.path === key);
  return entry ? { id: entry.id, stamp: entry.stamp } : null;
}

/** A lock is a nonempty directory with one unique owner. Removing an old owner's marker cannot release a new owner. */
async function releaseOwner(lock: string, owner?: string): Promise<void> {
  await checkFolder(lock);
  if (owner) await fs.unlink(path.join(lock, owner));
  await fs.rmdir(lock).catch(error => {
    // A second host may have seen the empty directory and atomically installed its own nonempty lock.
    if (!hasCode(error, 'ENOENT', 'EEXIST', 'ENOTEMPTY')) throw error;
  });
}

async function recoverLock(lock: string): Promise<void> {
  try {
    await checkFolder(lock);
    const markers = await fs.readdir(lock);
    if (!markers.length) return await releaseOwner(lock);
    const owner = markers[0];
    const match = /^(\d+)-[a-f0-9-]{36}$/.exec(owner);
    if (markers.length !== 1 || !match) throw new Error('The record of theme copies is busy.');
    if (activeOwners.has(owner)) return;
    const pid = Number(match[1]);
    const marker = await fs.lstat(path.join(lock, owner));
    if (!marker.isFile()) throw new Error('The theme-copy lock marker is not a regular file.');
    if (pid !== process.pid && Date.now() - marker.mtimeMs <= STALE_LOCK_MS) {
      try {
        process.kill(pid, 0);
        return;
      } catch (error) {
        // EPERM also identifies a running process.
        if (!hasCode(error, 'ESRCH')) return;
      }
    }
    await checkFolder(path.dirname(lock));
    await fs.unlink(path.join(path.dirname(lock), '.copies-' + owner + '.tmp')).catch(error => {
      if (!hasCode(error, 'ENOENT')) throw error;
    });
    await releaseOwner(lock, owner);
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
  }
}

async function locked<T>(folder: string, work: (owner: string) => Promise<T>): Promise<T> {
  const owner = process.pid + '-' + randomUUID();
  const prepared = path.join(folder, '.copies-lock-' + owner);
  const lock = path.join(folder, LEDGER + '.lock');
  await checkFolder(folder);
  await fs.mkdir(prepared, { mode: 0o700 });
  let held = false;
  let finished = false;
  activeOwners.add(owner);
  try {
    await checkFolder(prepared);
    await fs.writeFile(path.join(prepared, owner), '', { flag: 'wx', mode: 0o600 });
    const until = Date.now() + 5000;
    for (;;) {
      await checkFolder(folder);
      // Publish the owner along with the lock. A crash can't leave an ownerless lock between mkdir and writeFile.
      try {
        await fs.rename(prepared, lock);
        held = true;
        break;
      } catch (error) {
        if (!hasCode(error, 'EEXIST', 'ENOTEMPTY', 'EACCES', 'EPERM')) throw error;
      }
      await recoverLock(lock);
      if (Date.now() >= until) throw new Error('Another window is updating your themes. Try again.');
      await delay(10);
    }
    const result = await work(owner);
    finished = true;
    return result;
  } finally {
    await releaseOwner(held ? lock : prepared, owner).catch(error => {
      if (hasCode(error, 'ENOENT')) return;
      if (!finished) throw error;
      // The ledger was published. A cleanup error must not roll back the corresponding project write.
      console.warn('[Decks] Could not release the theme-copy record lock.', error);
    }).finally(() => activeOwners.delete(owner));
  }
}

export async function updateCopyProvenance(
  folder: string, key: string, value: ThemeCopyProvenance | null, expected: ThemeCopyProvenance | null | undefined,
  checkProjectPath: () => Promise<void>,
): Promise<void> {
  if (value && !valid(value)) throw new Error('The saved theme version is invalid.');
  await locked(folder, async owner => {
    const entries = await recoverEntries(folder);
    const index = entries.findIndex(entry => entry.path === key);
    const before = entries[index];
    if (expected !== undefined && (before?.id !== expected?.id || before?.stamp !== expected?.stamp)) {
      throw new Error('The project theme changed. Try again.');
    }
    if (!value && !before) return;
    if (index >= 0) entries.splice(index, 1);
    if (value) entries.push({ path: key, id: value.id, stamp: value.stamp });
    const rows = entries.slice(-MAX_RECORDED_THEME_COPIES).map(entry => JSON.stringify(entry));
    let size = rows.reduce((total, row) => total + Buffer.byteLength(row) + 1, 1);
    let oldest = 0;
    // Very long filesystem names can hit the byte limit first. Keep the newest copies under both bounds.
    while (size > MAX_LEDGER_BYTES && oldest < rows.length) size -= Buffer.byteLength(rows[oldest++]) + 1;
    const json = '[' + rows.slice(oldest).join(',') + ']';
    const temporary = path.join(folder, '.copies-' + owner + '.tmp');
    await checkFolder(folder);
    const temp = await fs.open(temporary, 'wx', 0o600);
    let published = false;
    try {
      try {
        await temp.writeFile(json);
        await temp.sync();
      } finally {
        await temp.close();
      }
      await checkProjectPath();
      await checkFolder(folder);
      // Rename a complete file even for the very first publication. No reader sees partial JSON.
      const target = path.join(folder, LEDGER);
      const stat = await fs.lstat(target).catch(error => {
        if (!hasCode(error, 'ENOENT')) throw error;
        return null;
      });
      if (stat && !stat.isFile()) throw new Error('The record of theme copies is not a regular file.');
      await fs.rename(temporary, target);
      published = true;
    } finally {
      if (!published) {
        await checkFolder(folder);
        await fs.unlink(temporary).catch(error => { if (!hasCode(error, 'ENOENT')) throw error; });
      }
    }
  });
}
