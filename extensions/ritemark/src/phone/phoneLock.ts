import * as fs from 'node:fs';
import * as path from 'node:path';

const STALE_MS = 90_000;
const HEARTBEAT_MS = 15_000;

export interface PhoneLease {
  /** Aborted if the lock is lost while the poller is running. */
  readonly signal: AbortSignal;
  isHeld(): boolean;
  release(): void;
}

export type AcquirePhoneLock = (botId: number) => PhoneLease | undefined | PromiseLike<PhoneLease | undefined>;

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function exists(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'EEXIST';
}

/** On Windows a lock file being deleted while its holder's fd is still open answers EPERM, not EEXIST. */
function busy(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'EEXIST' || (process.platform === 'win32' && code === 'EPERM');
}

function stat(file: string): fs.Stats | undefined {
  try {
    return fs.statSync(file);
  } catch (error) {
    if (!missing(error)) throw error;
  }
}

function sameFile(a: fs.Stats, b: fs.Stats | undefined): boolean {
  // The owner's open fd pins the inode. On macOS setting an older mtime can
  // also change birthtime, so birthtime is not a stable file identity.
  return !!b && a.dev === b.dev && a.ino === b.ino;
}

/**
 * Serialize deletion of a particular lock generation, including competing stale
 * takeovers and an old holder releasing. A crashed remover's claim also expires.
 * The generation check inside the claim protects a newer lock at the same path.
 */
function removeLock(file: string, generation: fs.Stats, staleOnly: boolean): void {
  const claim = `${file}.remove-${generation.dev}-${generation.ino}`;
  try {
    fs.writeFileSync(claim, '', { flag: 'wx' });
  } catch (error) {
    if (!exists(error)) throw error;
    const held = stat(claim);
    if (held && Date.now() - held.mtimeMs >= STALE_MS) {
      // The remover died during its short, synchronous critical section.
      try { fs.unlinkSync(claim); } catch (error) { if (!missing(error)) throw error; }
    }
    return;
  }
  try {
    const current = stat(file);
    if (current && sameFile(generation, current) && (!staleOnly || Date.now() - current.mtimeMs >= STALE_MS)) {
      fs.unlinkSync(file);
    }
  } finally {
    fs.unlinkSync(claim);
  }
}

/** One renewable exclusive file per bot, shared by all extension hosts on this computer. */
export class PhoneLock {
  private readonly directory: string;

  constructor(globalStoragePath: string) {
    this.directory = path.join(globalStoragePath, 'phone', 'locks');
  }

  acquireLock(botId: number): PhoneLease | undefined {
    if (!Number.isSafeInteger(botId) || botId <= 0) throw new Error('Invalid phone bot ID.');
    fs.mkdirSync(this.directory, { recursive: true });
    const file = path.join(this.directory, `${botId}.lock`);
    let fd: number;
    try {
      fd = fs.openSync(file, 'wx', 0o600);
    } catch (error) {
      if (!busy(error)) throw error;
      const seen = stat(file);
      if (!seen || Date.now() - seen.mtimeMs < STALE_MS) return undefined;
      removeLock(file, seen, true);
      try {
        fd = fs.openSync(file, 'wx', 0o600);
      } catch (error) {
        if (busy(error)) return undefined;
        throw error;
      }
    }

    // The fd keeps this generation distinct from any later file at the same path.
    const generation = fs.fstatSync(fd);
    const lost = new AbortController();
    let closed = false;

    const isHeld = (): boolean => {
      if (closed || lost.signal.aborted) return false;
      try {
        const current = stat(file);
        if (current && sameFile(generation, current) && Date.now() - current.mtimeMs < STALE_MS) return true;
      } catch {
        // Loss of access to the lock also means we cannot safely poll.
      }
      lost.abort();
      return false;
    };

    const heartbeat = setInterval(() => {
      if (!isHeld()) return;
      try {
        const now = new Date();
        fs.futimesSync(fd, now, now);
      } catch {
        lost.abort();
      }
    }, HEARTBEAT_MS);
    heartbeat.unref();

    return {
      signal: lost.signal,
      isHeld,
      release: () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        lost.abort();
        try {
          removeLock(file, generation, false);
        } finally {
          fs.closeSync(fd);
        }
      },
    };
  }
}
