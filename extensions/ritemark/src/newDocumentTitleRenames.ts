/**
 * #744 (Sprint 183, PR 4): when a new document or deck is renamed after its title, and the link scan before it. The
 * rules of the name are newDocumentTitleName.ts; the VS Code side is newDocumentTitleNameHost.ts. No `vscode`, so the
 * host tests drive these with fakes.
 *
 *  - Only files Ritemark made: New → Text and New → Deck record each Untitled file, with the time it was made on
 *    disk, in Ritemark's own state for this window's workspace (workspaceState, never the file or its folder). A
 *    window acts only on the files it made, so another window's open tab is never renamed under it, and two windows
 *    on different folders never write one record. An "Untitled.md" from Obsidian or anywhere else is never renamed:
 *    Ritemark moves nothing in a folder unless asked. A lost record renames nothing. An entry goes when its file is
 *    renamed or deleted, when it is missing or another file has taken its path (its birth time differs), and when a
 *    link keeps its name for good.
 *  - A save with a title marks the rename as waiting (in that state too, so it outlives a quit). It runs when the
 *    file's last tab closes, in any group, with the file saved: VS Code reopens a custom editor's view on a rename,
 *    so a file with a tab open is never renamed under the person. On a quit the tabs are kept for the next start, so
 *    the rename waits there; at the next start it runs at once for a file whose tab was not brought back.
 *  - Never while an agent's turn runs in this window: the turn may be writing the file or have it in its context. The
 *    rename waits for the turn to end.
 *  - Right before the rename the file is looked at again: no tab, no unsaved changes, still on disk, the same text
 *    the title was read from. Anything else leaves the rename waiting.
 *  - Every path is stored and compared in one spelling, the host's `normalize` (VS Code's `Uri.file(p).fsPath`, so
 *    Windows' "C:\" from the home folder and "c:\" from an event are one file).
 */

import * as path from 'path';
import { nameFromTitle, namesFile, renameAfterTitle, titleOf, untitledEnding } from './newDocumentTitleName';

/** Ritemark's own state for this window's workspace: the extension's workspaceState. */
export interface TitleRenameState {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** File → the time it was made on disk (its birth time, in ms). */
export const MADE_KEY = 'ritemark.newDocumentTitleName.madeFiles';
/** File → the name it waits to take. */
export const WAITING_KEY = 'ritemark.newDocumentTitleName.waiting';

export interface TitleRenameHost {
  state: TitleRenameState;
  /** One spelling for a path (VS Code's `Uri.file(p).fsPath`). */
  normalize(file: string): string;
  /** When the file at this path was made on disk (birth time, ms); undefined when it is missing. */
  bornAt(file: string): Promise<number | undefined>;
  /** Is the file open in a tab, in any group. */
  hasTab(file: string): boolean;
  /** Does the file have unsaved changes. */
  isDirty(file: string): boolean;
  /** Is an agent's turn running in this window. */
  agentWorking(): boolean;
  /** The file's text (its open document's, else the disk's); undefined when it is no longer on disk. */
  readText(file: string): Promise<string | undefined>;
  /** Is this name taken beside the file. */
  taken(file: string, name: string): Promise<boolean>;
  /** Does another file in the project name this one; true when that can't be known. */
  linked(file: string, name: string): Promise<boolean>;
  /** Rename the file to this name beside it, as Documents does. */
  rename(file: string, name: string): Promise<boolean>;
  /** Try again a little later (a turn is running). */
  later(retry: () => void): void;
}

export type TitleRenameOutcome = 'renamed' | 'kept' | 'waiting';

type Records = Record<string, number>;

function recordsOf(value: unknown): Records {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, at]) => typeof at === 'number')) as Records;
}

export class TitleRenames {
  private readonly running = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly host: TitleRenameHost) {}

  /** Called when a file's record comes or goes (its tab's title follows). */
  onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  private made(): Records {
    return recordsOf(this.host.state.get<unknown>(MADE_KEY));
  }

  private waiting(): Record<string, string> {
    const value = this.host.state.get<unknown>(WAITING_KEY);
    return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, string>) } : {};
  }

  private async setWaiting(file: string, name: string | null): Promise<void> {
    const waiting = this.waiting();
    if (name === null ? !(file in waiting) : waiting[file] === name) return;
    if (name === null) delete waiting[file];
    else waiting[file] = name;
    await this.host.state.update(WAITING_KEY, waiting);
  }

  isMade(file: string): boolean {
    return this.host.normalize(file) in this.made();
  }

  /** New → Text or New → Deck made this file. */
  async noteMade(file: string): Promise<void> {
    const key = this.host.normalize(file);
    if (!untitledEnding(path.basename(key))) return;
    const bornAt = await this.host.bornAt(key);
    if (bornAt === undefined) return;
    await this.host.state.update(MADE_KEY, { ...this.made(), [key]: bornAt });
    this.changed();
  }

  /** The file (or a folder holding it) was renamed or deleted, by Ritemark or anyone, or keeps its name for good. */
  async gone(file: string): Promise<void> {
    const key = this.host.normalize(file);
    const affected = (other: string) => other === key || other.startsWith(key + path.sep);
    const made = this.made();
    const left = Object.fromEntries(Object.entries(made).filter(([other]) => !affected(other)));
    if (Object.keys(left).length !== Object.keys(made).length) await this.host.state.update(MADE_KEY, left);
    const waiting = this.waiting();
    const stillWaiting = Object.fromEntries(Object.entries(waiting).filter(([other]) => !affected(other)));
    if (Object.keys(stillWaiting).length !== Object.keys(waiting).length) await this.host.state.update(WAITING_KEY, stillWaiting);
    if (Object.keys(left).length !== Object.keys(made).length) this.changed();
  }

  private changed(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.warn('[newDocumentTitleName] a listener failed', error);
      }
    }
  }

  /** Is the file at this path still the one Ritemark made: on disk, born when it was recorded. Else its record goes. */
  private async stillMade(file: string): Promise<boolean> {
    const recorded = this.made()[file];
    if (recorded === undefined) return false;
    const bornAt = await this.host.bornAt(file);
    if (bornAt !== undefined && Math.abs(bornAt - recorded) < 1) return true;
    await this.gone(file);
    return false;
  }

  /** At start: records of files that are missing or were replaced go; then each waiting rename is tried. */
  async start(): Promise<void> {
    for (const file of Object.keys(this.made())) await this.stillMade(file);
    for (const file of Object.keys(this.waiting())) if (!(file in this.made())) await this.setWaiting(file, null);
    await this.retryAll();
  }

  /** The file was saved with this text: with a title, its rename waits for its last tab to close. */
  async saved(file: string, text: string): Promise<TitleRenameOutcome> {
    const key = this.host.normalize(file);
    const ending = untitledEnding(path.basename(key));
    if (!ending || !this.isMade(key)) return 'kept';
    const title = titleOf(text, ending);
    const name = title === null ? null : nameFromTitle(title);
    await this.setWaiting(key, name);
    return name ? this.attempt(key) : 'kept';
  }

  /** Tabs closed, a turn ended, or Ritemark started: try each waiting rename. */
  async retryAll(): Promise<void> {
    for (const file of Object.keys(this.waiting())) await this.attempt(file);
  }

  private ready(file: string): boolean {
    return !this.host.hasTab(file) && !this.host.isDirty(file) && !this.host.agentWorking();
  }

  async attempt(file: string): Promise<TitleRenameOutcome> {
    if (this.running.has(file) || !(file in this.waiting())) return 'waiting';
    if (!this.isMade(file)) {
      await this.setWaiting(file, null);
      return 'kept';
    }
    if (!this.ready(file)) {
      if (this.host.agentWorking()) this.host.later(() => void this.retryAll());
      return 'waiting';
    }
    this.running.add(file);
    try {
      if (!(await this.stillMade(file))) return 'kept';
      const text = await this.host.readText(file);
      if (text === undefined) return 'waiting';
      let deferred = false;
      let linked = false;
      const renamed = await renameAfterTitle(path.basename(file), text, {
        taken: name => this.host.taken(file, name),
        linked: async name => (linked = await this.host.linked(file, name)),
        rename: async name => {
          // Looked at again right before: the scan took time, and the person or an agent may have come back to it
          if (!this.ready(file) || (await this.host.readText(file)) !== text || !this.ready(file)) {
            deferred = true;
            if (this.host.agentWorking()) this.host.later(() => void this.retryAll());
            return false;
          }
          if (await this.host.rename(file, name)) return true;
          // Refused (Ritemark closing, say): it waits for the next try
          deferred = true;
          return false;
        },
      });
      if (renamed) {
        await this.gone(file);
        return 'renamed';
      }
      if (deferred) return 'waiting';
      // A file another file names keeps its name for good: its record goes, and its tab shows its file name again
      if (linked) await this.gone(file);
      else await this.setWaiting(file, null);
      return 'kept';
    } finally {
      this.running.delete(file);
    }
  }
}

/** The tab's title for a file, debounced: written at once the first time, then about 300 ms after the last edit. */
export function titleTabUpdater(
  read: () => string | null,
  write: (title: string) => void,
  delayMs = 300,
  timers: { set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void } = {
    set: (run, ms) => setTimeout(run, ms),
    clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
): { now(): void; schedule(): void; dispose(): void } {
  let shown: string | null | undefined;
  let timer: unknown;
  const now = () => {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
    const title = read();
    if (title === shown) return;
    shown = title;
    write(title ?? '');
  };
  return {
    now,
    schedule() {
      if (timer !== undefined) timers.clear(timer);
      timer = timers.set(now, delayMs);
    },
    dispose() {
      if (timer !== undefined) timers.clear(timer);
      timer = undefined;
    },
  };
}

/** What the link scan reads through. */
export interface LinkScanFiles {
  /** The project's files a link can be written in. */
  list(): Promise<string[]>;
  /** Should this file be read (`worthReading`; an open document always is). */
  worthReading(file: string): Promise<boolean>;
  read(file: string, signal: AbortSignal): Promise<string>;
}

export const LINK_SCAN_LIMIT = 5000;

/**
 * Does any project file other than `self` name `fileName`. True ("can't know") when the project has too many files,
 * when a file can't be read, or when time runs out: then the signal aborts and no read continues.
 */
export async function linkedInProject(self: string, fileName: string, files: LinkScanFiles, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(true);
    }, timeoutMs);
  });
  const scan = async (): Promise<boolean> => {
    const list = await files.list();
    if (list.length >= LINK_SCAN_LIMIT) return true;
    for (const file of list) {
      if (signal.aborted) return true;
      if (file === self || !(await files.worthReading(file))) continue;
      if (signal.aborted) return true;
      if (namesFile(await files.read(file, signal), fileName)) return true;
    }
    return signal.aborted;
  };
  try {
    return await Promise.race([scan().catch(() => true), timeout]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/** Time a file's dates may be off by between the disk and a sync client. */
const CLOCK_SLACK_MS = 5000;

/**
 * Is a file on disk worth reading for a link to a file Ritemark made at `madeAt`: only a file changed since then can
 * name it, so older files are never read. That is also what keeps a cloud placeholder (OneDrive, iCloud Drive) from
 * being downloaded by the scan: a file left in the cloud was not written here since. On macOS a placeholder is also
 * known for sure, a dataless file with a size and no blocks, and is skipped whatever its date. Windows' stat shows no
 * blocks and Node exposes neither the recall-on-access nor the offline attribute, so there the date is the test.
 */
export function worthReading(stat: { size: number; blocks?: number; mtimeMs: number }, madeAt: number, platform: NodeJS.Platform): boolean {
  if (stat.mtimeMs < madeAt - CLOCK_SLACK_MS) return false;
  if (platform === 'darwin' && stat.size > 0 && stat.blocks === 0) return false;
  return true;
}
