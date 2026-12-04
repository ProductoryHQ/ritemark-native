/**
 * #744 (Sprint 183, PR 4): when a new document or deck is renamed after its title, and the link scan before it. The
 * rules of the name are newDocumentTitleName.ts; the VS Code side is newDocumentTitleNameHost.ts. No `vscode`, so the
 * host tests drive these with fakes.
 *
 *  - Only files Ritemark made: New → Text and New → Deck record each Untitled file in Ritemark's own state (never in
 *    the file or its folder). An "Untitled.md" from Obsidian or anywhere else is never renamed: Ritemark moves nothing
 *    in a folder unless asked. A lost record renames nothing. An entry goes when its file is renamed or deleted.
 *  - A save with a title marks the rename as waiting (in Ritemark's state too, so it outlives a quit). It runs when
 *    the file's last tab closes, in any group, with the file saved: VS Code reopens a custom editor's view on a rename,
 *    so a file with a tab open is never renamed under the person. On a quit the tabs are kept for the next start, so
 *    the rename waits there; at the next start it runs at once for a file whose tab was not brought back.
 *  - Never while an agent's turn runs in this window: the turn may be writing the file or have it in its context. The
 *    rename waits for the turn to end.
 *  - Right before the rename the file is looked at again: no tab, no unsaved changes, still on disk, the same text
 *    the title was read from. Anything else leaves the rename waiting.
 */

import * as path from 'path';
import { nameFromTitle, namesFile, renameAfterTitle, titleOf, untitledEnding } from './newDocumentTitleName';

/** Ritemark's own state: the extension's globalState. */
export interface TitleRenameState {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

export const MADE_KEY = 'ritemark.newDocumentTitleName.made';
export const WAITING_KEY = 'ritemark.newDocumentTitleName.waiting';

export interface TitleRenameHost {
  state: TitleRenameState;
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

export class TitleRenames {
  private readonly running = new Set<string>();

  constructor(private readonly host: TitleRenameHost) {}

  private made(): string[] {
    const value = this.host.state.get<unknown>(MADE_KEY);
    return Array.isArray(value) ? value.filter((file): file is string => typeof file === 'string') : [];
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
    return this.made().includes(file);
  }

  /** New → Text or New → Deck made this file. */
  async noteMade(file: string): Promise<void> {
    if (!untitledEnding(path.basename(file)) || this.isMade(file)) return;
    await this.host.state.update(MADE_KEY, [...this.made(), file]);
  }

  /** The file was renamed or deleted, by Ritemark or anyone: its entries go. */
  async gone(file: string): Promise<void> {
    const affected = (other: string) => other === file || other.startsWith(file + path.sep);
    const made = this.made();
    if (made.some(affected)) await this.host.state.update(MADE_KEY, made.filter(other => !affected(other)));
    const waiting = this.waiting();
    const left = Object.fromEntries(Object.entries(waiting).filter(([other]) => !affected(other)));
    if (Object.keys(left).length !== Object.keys(waiting).length) await this.host.state.update(WAITING_KEY, left);
  }

  /** The file was saved with this text: with a title, its rename waits for its last tab to close. */
  async saved(file: string, text: string): Promise<TitleRenameOutcome> {
    const ending = untitledEnding(path.basename(file));
    if (!ending || !this.isMade(file)) return 'kept';
    const title = titleOf(text, ending);
    const name = title === null ? null : nameFromTitle(title);
    await this.setWaiting(file, name);
    return name ? this.attempt(file) : 'kept';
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
      const text = await this.host.readText(file);
      if (text === undefined) return 'waiting';
      let deferred = false;
      const renamed = await renameAfterTitle(path.basename(file), text, {
        taken: name => this.host.taken(file, name),
        linked: name => this.host.linked(file, name),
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
      await this.setWaiting(file, null);
      return 'kept';
    } finally {
      this.running.delete(file);
    }
  }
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
