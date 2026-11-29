/** The host owns personal theme files. Each theme and its pictures share a directory so Trash moves them together. */
import * as fs from 'fs/promises';
import { constants, realpath } from 'fs';
import { promisify } from 'util';
import { checkFolder, hasCode, readCopyProvenance, updateCopyProvenance, type ThemeCopyProvenance } from './themeStoreFiles';
export type { ThemeCopyProvenance } from './themeStoreFiles';
import * as os from 'os';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { ensureProjectSubfolder, isInsideProject } from '../projects/projectFolderGuard';
import { readScalar } from './deckFormat';
import { isLogoPath, isThemeId, isThemePath, parseTheme, pathKey, SECOND_LOGO_KEYS, THEMES_FOLDER } from './deckTheme';
import { availableThemeId, newThemeNameProblem, themeNameProblem, themePathFor, withThemeMetadata } from './themeFile';
import { undoPlan } from './themeChange';
import { MAX_LOGO_BYTES, logoProblem } from './themeLogo';

export const MAX_THEME_BYTES = 64 * 1024;
const STAMP = /^(\d{1,15})-([a-f0-9]{64})$/;
const THEME_FILE = 'theme.theme.md';

export interface StoredTheme {
  id: string;
  name: string;
  text: string;
  stamp: string;
  root: string;
  path: string;
}

export interface ReplacedTheme {
  projectText: string;
  undo: (restoreProject: () => Promise<void>) => Promise<void>;
}
type Added = { ok: true; id: string; name: string; stamp: string; replaced?: ReplacedTheme } | { ok: false; replace: { id: string; name: string } };
type ProjectTheme = { id?: string; fromId?: string; fromStamp?: string; name: string; path: string; text: string };
type CheckProjectFile = (absolute: string) => void;
export type ProjectThemeCopy = {
  id: string; name: string; path: string; text: string;
  undo?: (inUse: () => Promise<boolean>, check: CheckProjectFile) => Promise<void>;
  redo?: () => Promise<void>;
};

export function isNewerThemeStamp(stamp: string, fromStamp: string | undefined): boolean {
  const newer = STAMP.exec(stamp);
  const older = fromStamp && STAMP.exec(fromStamp);
  return !!(newer && older && Number(newer[1]) > Number(older[1]));
}

// Multiple deck editors can make themes at once. Reserve names and ids through the file publication.
let pending: Promise<unknown> = Promise.resolve();
export function serializeThemeWrite<T>(work: () => Promise<T>): Promise<T> {
  const next = pending.then(work);
  pending = next.catch(() => undefined);
  return next;
}

/** Descend one component at a time. A linked parent must never lead even mkdir outside the intended folder. */
async function folderBelow(anchor: string, relative: string, create: boolean): Promise<string> {
  let parent = await fs.realpath(anchor);
  for (const part of relative.split(path.sep)) {
    if (!part || part === '..' || part === '.') throw new Error('Invalid theme folder.');
    const candidate = path.join(parent, part);
    if (create) {
      await checkFolder(parent);
      try {
        await fs.mkdir(candidate, { mode: 0o700 });
      } catch (error) {
        if (!hasCode(error, 'EEXIST')) throw error;
      }
    }
    const real = await fs.realpath(candidate);
    if (!(await fs.lstat(candidate)).isDirectory() || !isInsideProject(parent, real)) {
      throw new Error('The theme folder must be a folder on this disk.');
    }
    parent = real;
  }
  return parent;
}

async function bytesInside(root: string, file: string, limit: number): Promise<Buffer> {
  const real = await fs.realpath(file);
  if (!isInsideProject(root, real)) throw new Error('The theme or its logo points outside its folder.');
  const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('The theme or its logo is too large or is not a file.');
    // Bound the read even if the file grows between the stat and the read.
    const data = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < data.length) {
      const { bytesRead } = await handle.read(data, used, data.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used !== stat.size) throw new Error('The file changed while reading it. Try again.');
    return data.subarray(0, used);
  } finally {
    await handle.close();
  }
}

function themeBytes(text: string): Buffer {
  const data = Buffer.from(text);
  if (data.length > MAX_THEME_BYTES) throw new Error('The theme file is too large.');
  return data;
}

/** Each logo gets its own content-addressed name, so publishing a new theme text never changes another theme's picture. */
async function picturesOf(folder: string, text: string) {
  const front = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!front) throw new Error('The theme needs front matter.');
  const pictures = new Map<string, Buffer>();
  const lines = front[1].split(/\r?\n/);
  const keys: string[] = ['logo', SECOND_LOGO_KEYS.light, SECOND_LOGO_KEYS.dark];
  const fields = new Map<string, { file: string; positions: number[] }>();
  for (let i = 0; i < lines.length; i++) {
    const field = /^([\w-]+):\s*(.*)$/.exec(lines[i]);
    if (!field || !keys.includes(field[1])) continue;
    const file = readScalar(field[2]);
    if (!file) continue;
    if (!isLogoPath(file)) throw new Error('The logo must be a relative SVG or PNG file inside the theme folder.');
    let entry = fields.get(field[1]);
    if (!entry) {
      entry = { file, positions: [] };
      fields.set(field[1], entry);
    }
    entry.file = file;
    entry.positions.push(i);
  }
  // parseTheme uses the last value for a repeated key. A hand-edited file can only cause three picture reads.
  for (const [field, { file, positions }] of fields) {
    const bytes = await bytesInside(folder, path.resolve(folder, ...file.split(/[\\/]/)), MAX_LOGO_BYTES);
    const problem = logoProblem(file, bytes);
    if (problem) throw new Error(problem);
    const key = 'logo-' + createHash('sha256').update(bytes).digest('hex') + path.extname(file).toLowerCase();
    pictures.set(key, bytes);
    for (const position of positions) lines[position] = field + ': ' + key;
  }
  const start = front[0].indexOf('\n') + 1;
  return { pictures, text: text.slice(0, start) + lines.join(front[0].includes('\r\n') ? '\r\n' : '\n') + text.slice(start + front[1].length) };
}

/** Stage a complete file, then publish it by rename (replace) or link (exclusive create). */
async function writeFile(folder: string, name: string, bytes: Buffer, before: Buffer | null, check?: CheckProjectFile): Promise<void> {
  const file = path.join(folder, name);
  const temp = path.join(folder, '.theme-' + randomUUID());
  await checkFolder(folder);
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
    } finally {
      await handle.close();
    }
    await checkFolder(folder);
    if (before === null) {
      check?.(file);
      // An exclusive copy, not a hard link: exFAT/FAT drives, SMB shares and some cloud folders have no hard links.
      await fs.copyFile(temp, file, constants.COPYFILE_EXCL);
    } else {
      if (!(await fs.lstat(file)).isFile() || !(await bytesInside(folder, file, MAX_THEME_BYTES)).equals(before)) {
        throw new Error('The theme changed. Open the menu and try again.');
      }
      await checkFolder(folder);
      check?.(file);
      await fs.rename(temp, file);
    }
  } finally {
    await checkFolder(folder);
    await fs.unlink(temp).catch(error => { if (!hasCode(error, 'ENOENT')) throw error; });
  }
}

async function writePictures(folder: string, pictures: Map<string, Buffer>, created: string[]) {
  for (const [name, bytes] of pictures) {
    try {
      await writeFile(folder, name, bytes, null);
      created.push(path.join(folder, name));
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error;
      const file = path.join(folder, name);
      if (!(await fs.lstat(file)).isFile() || !(await bytesInside(folder, file, MAX_LOGO_BYTES)).equals(bytes)) {
        throw new Error('Another file occupies the place for this logo.');
      }
    }
  }
}

/** Only take back an imported picture if every remaining project theme can be checked, including unsaved edits. */
async function pictureIsUnused(folder: string, name: string, check: CheckProjectFile): Promise<boolean> {
  for (const entry of await fs.readdir(folder)) {
    if (!isThemePath(entry)) continue;
    const file = path.join(folder, entry);
    check(file);
    const text = (await bytesInside(folder, file, MAX_THEME_BYTES)).toString('utf8');
    // Also keep a reference in a hand-written or currently inactive logo field.
    if (text.toLowerCase().includes(name.toLowerCase())) return false;
  }
  return true;
}

async function projectThemes(root: string): Promise<ProjectTheme[]> {
  const found: ProjectTheme[] = [];
  const folder = await folderBelow(root, path.normalize(THEMES_FOLDER), false);
  for (const file of await fs.readdir(folder, { withFileTypes: true })) {
    if (!isThemePath(file.name)) continue;
    // A linked or otherwise unreadable theme still occupies its file name; never write through it.
    if (!file.isFile() && !file.isSymbolicLink()) continue;
    const bytes = await bytesInside(folder, path.join(folder, file.name), MAX_THEME_BYTES).catch(() => null);
    if (!bytes) continue;
    const text = bytes.toString('utf8');
    const { id, name, fromId, fromStamp } = parseTheme(text.replace(/^\uFEFF/, ''));
    found.push({ id, name, fromId, fromStamp, path: THEMES_FOLDER + '/' + file.name, text });
  }
  return found;
}

async function systemTrash(absolute: string): Promise<void> {
  const vscode = require('vscode') as typeof import('vscode');
  await vscode.workspace.fs.delete(vscode.Uri.file(absolute), { recursive: true, useTrash: true });
}

const nativeRealPath = promisify(realpath.native);

/** Resolve the project's own root (possibly an alias), then verify each managed component and the file itself. */
async function projectCopyKey(absolute: string, requireFile = false): Promise<string> {
  const root = path.dirname(path.dirname(path.dirname(absolute)));
  const name = path.basename(absolute);
  const relative = path.relative(root, absolute);
  if (!path.isAbsolute(absolute) || !isThemePath(name) || pathKey(relative) !== pathKey(path.join(THEMES_FOLDER, name))) {
    throw new Error('Choose a project theme.');
  }
  const folder = await folderBelow(root, path.dirname(relative), false);
  const parent = await nativeRealPath(folder);
  if (parent !== await nativeRealPath(path.join(root, THEMES_FOLDER))) throw new Error('Choose a project theme.');
  const file = path.join(parent, name);
  const stat = await fs.lstat(file).catch(error => {
    if (!hasCode(error, 'ENOENT')) throw error;
    return null;
  });
  if ((requireFile && !stat) || (stat && !stat.isFile())) throw new Error('Choose a project theme file on this disk.');
  const canonical = stat ? await nativeRealPath(file) : file;
  if (stat) {
    const after = await fs.lstat(file);
    if (!after.isFile() || stat.dev !== after.dev || stat.ino !== after.ino ||
        path.dirname(canonical) !== parent) throw new Error('Choose a project theme file on this disk.');
  }
  await checkFolder(parent);
  // Fold case and NFC only when this volume resolves the spelling to the very same file. For an Undo after
  // removal, the managed parent ("Slide library/Themes") provides the same case check.
  const folded = pathKey(canonical.normalize('NFC'));
  if (folded === canonical) return folded;
  if (!stat && await fs.lstat(folded).catch(error => {
    if (!hasCode(error, 'ENOENT', 'ENOTDIR')) throw error;
    return null;
  })) return canonical; // another actual file owns the folded spelling
  const probe = stat ? folded : path.dirname(folded);
  const resolved = await nativeRealPath(probe).catch(error => {
    if (!hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTDIR')) throw error;
    return null;
  });
  return resolved === (stat ? canonical : parent) ? folded : canonical;
}

export class YourThemes {
  constructor(readonly root = path.join(os.homedir(), '.ritemark', 'themes'), private readonly trash = systemTrash) {}

  private folder(create: boolean) {
    const parent = path.dirname(this.root);
    const anchor = path.basename(parent) === '.ritemark' ? path.dirname(parent) : parent;
    return folderBelow(anchor, path.relative(anchor, this.root), create);
  }

  async copyProvenance(absolute: string): Promise<ThemeCopyProvenance | null> {
    try {
      const key = await projectCopyKey(absolute);
      return await readCopyProvenance(await this.folder(false), key);
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return null;
      throw error;
    }
  }

  async setCopyProvenance(absolute: string, value: ThemeCopyProvenance | null, expected?: ThemeCopyProvenance | null): Promise<void> {
    const key = await projectCopyKey(absolute, value !== null);
    let folder: string;
    try {
      folder = await this.folder(value !== null);
    } catch (error) {
      if (!value && !expected && hasCode(error, 'ENOENT')) return;
      throw error;
    }
    await updateCopyProvenance(folder, key, value, expected, async () => {
      if (await projectCopyKey(absolute, value !== null) !== key) throw new Error('The project theme moved. Try again.');
    });
  }

  async list(): Promise<StoredTheme[]> {
    let root: string;
    try {
      root = await this.folder(false);
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return [];
      throw error;
    }
    const found: StoredTheme[] = [];
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('theme-')) continue;
      const id = entry.name.slice('theme-'.length).normalize('NFC');
      if (!isThemeId(id)) continue;
      // A damaged entry does not hide other themes. Its package name still reserves its id.
      const theme = await this.read(id).catch(() => null);
      if (theme) found.push(theme);
    }
    return found.sort((a, b) => a.name.localeCompare(b.name));
  }

  async read(id: string): Promise<StoredTheme | null> {
    if (!isThemeId(id)) return null;
    try {
      const folder = await folderBelow(await this.folder(false), 'theme-' + id, false);
      const text = (await bytesInside(folder, path.join(folder, THEME_FILE), MAX_THEME_BYTES)).toString('utf8');
      const theme = parseTheme(text.replace(/^\uFEFF/, ''));
      if (theme.id !== id || !theme.stamp || !STAMP.test(theme.stamp) || themeNameProblem(theme.name)) {
        throw new Error('The saved theme has invalid details.');
      }
      return { id, name: theme.name, text, stamp: theme.stamp, root: folder, path: THEME_FILE };
    } catch (error) {
      if (hasCode(error, 'ENOENT')) return null;
      throw error;
    }
  }

  add(projectRoot: string, themePath: string, check?: CheckProjectFile, expectedText?: string): Promise<Added> {
    return serializeThemeWrite(() => this.save(projectRoot, themePath, { check, expectedText }));
  }

  /** Replace from the Theme menu, after the person confirmed the named theme. */
  replace(projectRoot: string, themePath: string, confirmedId: string, check?: CheckProjectFile): Promise<Added> {
    return serializeThemeWrite(() => this.save(projectRoot, themePath, { check, confirmedId }));
  }

  /** A theme-tab save may replace only the copy this store stamped at this path. */
  replaceForSave(projectRoot: string, themePath: string, before: string, after: string, check: CheckProjectFile): Promise<ReplacedTheme | null> {
    return serializeThemeWrite(async () => {
      const { fromStamp, fromId, id } = parseTheme(before.replace(/^\uFEFF/, ''));
      const personalId = fromId ?? id;
      if (!fromStamp || !personalId || !isThemePath(themePath) || path.posix.dirname(themePath) !== THEMES_FOLDER) return null;
      let previous: ThemeCopyProvenance | null;
      try {
        const folder = await folderBelow(projectRoot, path.normalize(THEMES_FOLDER), false);
        previous = await this.copyProvenance(path.join(folder, path.basename(themePath)));
      } catch (error) {
        console.warn('[Themes] Could not verify the project copy:', error);
        return null;
      }
      if (previous?.stamp !== fromStamp || previous.id !== personalId || !await this.read(personalId)) return null;
      const result = await this.save(projectRoot, themePath, { check, confirmedId: personalId, tabSave: { text: after, previous } });
      if (!result.ok || !result.replaced) throw new Error('Could not update your themes.');
      return result.replaced;
    });
  }

  private async save(projectRoot: string, themePath: string, options: {
    check?: CheckProjectFile;
    confirmedId?: string;
    expectedText?: string;
    tabSave?: { text: string; previous: ThemeCopyProvenance };
  }): Promise<Added> {
    const { check, confirmedId, expectedText, tabSave } = options;
    if (!isThemePath(themePath) || path.posix.dirname(themePath) !== THEMES_FOLDER) throw new Error('Choose a project theme.');
    const folder = await folderBelow(projectRoot, path.normalize(THEMES_FOLDER), false);
    const files = await projectThemes(projectRoot);
    const source = files.find(file => file.path === themePath);
    if (!source) throw new Error('The project theme is missing.');
    if (expectedText !== undefined && source.text !== expectedText) throw new Error('The project theme changed. Ask again to add it.');
    if (tabSave && source.text.replace(/^\uFEFF/, '') !== tabSave.text.replace(/^\uFEFF/, '')) {
      throw new Error('The project theme changed since the save.');
    }
    if (!(await fs.lstat(path.join(folder, path.basename(themePath)))).isFile()) throw new Error('Choose a project theme file on this disk.');
    const problem = themeNameProblem(source.name);
    if (problem) throw new Error(problem);
    if (source.name.toLowerCase() === 'evening' || source.id === 'evening') throw new Error('Evening is already built in.');
    const assets = await picturesOf(folder, source.text);
    const stored = await this.list();
    const linkedId = tabSave ? tabSave.previous.id : source.fromStamp && (source.fromId ?? source.id);
    const linked = linkedId ? stored.find(other => other.id === linkedId) : undefined;
    const named = stored.find(other => other.name.toLowerCase() === source.name.toLowerCase());
    if (linked && named && linked.id !== named.id) throw new Error('Another saved theme already has this name.');
    const same = named ?? linked;
    if (confirmedId !== undefined && confirmedId !== same?.id) throw new Error('The theme to replace changed.');
    if (same && confirmedId === undefined) return { ok: false, replace: { id: same.id, name: same.name } };
    const projectIds = files.filter(file => file !== source && file.id).map(file => file.id!);
    const root = await this.folder(true);
    // Include unreadable, incomplete and linked packages. Nothing else may take their place.
    const reserved = (await fs.readdir(root)).filter(name => name.startsWith('theme-')).map(name => name.slice('theme-'.length).normalize('NFC'));
    const localId = source.id ?? availableThemeId(same?.id ?? source.name, ['evening', ...projectIds, ...reserved.filter(id => id !== same?.id)]);
    const id = same?.id ?? availableThemeId(localId, ['evening', ...reserved]);
    const plain = withThemeMetadata(assets.text, { id, stamp: null, 'from-stamp': null, 'from-id': null });
    // Logo names contain their byte hashes, so the content hash covers every picture too.
    const hash = createHash('sha256').update(plain).digest('hex');
    const previous = same && STAMP.exec(same.stamp);
    const stamp = previous && previous[2] === hash ? same!.stamp : Math.max(Date.now(), Number(previous?.[1] ?? 0) + 1) + '-' + hash;
    const storedBytes = themeBytes(withThemeMetadata(plain, { stamp }));
    const projectBytes = themeBytes(withThemeMetadata(source.text, {
      id: localId, stamp: null, 'from-id': localId === id ? null : id, 'from-stamp': stamp,
    }));
    const packageFolder = same?.root ?? path.join(root, 'theme-' + id);
    const projectFile = path.join(folder, path.basename(themePath));
    const previousProof = tabSave?.previous ?? await this.copyProvenance(projectFile);
    const proof = { id, stamp };
    await checkFolder(root);
    if (!same) await fs.mkdir(packageFolder, { mode: 0o700 });
    const created: string[] = [];
    let installed = false;
    try {
      await writePictures(packageFolder, assets.pictures, created);
      await writeFile(packageFolder, THEME_FILE, storedBytes, same ? Buffer.from(same.text) : null);
      installed = true;
      await this.writeProjectCopy(projectFile, projectBytes, Buffer.from(source.text), proof, previousProof, check);
    } catch (error) {
      await checkFolder(packageFolder);
      if (installed) {
        if (same) await writeFile(packageFolder, THEME_FILE, Buffer.from(same.text), storedBytes);
        else await fs.unlink(path.join(packageFolder, THEME_FILE));
      }
      for (const file of created) await fs.unlink(file);
      if (!same) await fs.rmdir(packageFolder);
      throw error;
    }
    const result = { ok: true as const, id, name: source.name, stamp };
    if (!same || !tabSave) return result;
    // Old logos keep their content-addressed names in the package. Restoring the exact previous text restores them too.
    const previousBytes = themeBytes(same.text);
    const undo = (restoreProject: () => Promise<void>) => serializeThemeWrite(async () => {
      if (same.name.toLowerCase() !== source.name.toLowerCase() &&
          (await this.list()).some(other => other.id !== id && other.name.toLowerCase() === same.name.toLowerCase())) {
        throw new Error('Another theme now has the old name.');
      }
      const folder = await folderBelow(await this.folder(false), 'theme-' + id, false);
      await writeFile(folder, THEME_FILE, previousBytes, storedBytes);
      try {
        await this.setCopyProvenance(projectFile, tabSave.previous, proof);
        try {
          await restoreProject();
        } catch (error) {
          await this.setCopyProvenance(projectFile, proof, tabSave.previous);
          throw error;
        }
      } catch (error) {
        await writeFile(folder, THEME_FILE, storedBytes, previousBytes);
        throw error;
      }
    });
    return { ...result, replaced: { projectText: projectBytes.toString('utf8'), undo } };
  }

  /** Publish the project file before recording it. If the record fails, take back exactly this write. */
  private async writeProjectCopy(file: string, bytes: Buffer, before: Buffer | null, proof: ThemeCopyProvenance | null,
    previous: ThemeCopyProvenance | null, check?: CheckProjectFile): Promise<void> {
    const folder = path.dirname(file);
    const name = path.basename(file);
    await writeFile(folder, name, bytes, before, check);
    try {
      await this.setCopyProvenance(file, proof, previous);
    } catch (error) {
      if (before) {
        await writeFile(folder, name, before, bytes, check);
      } else {
        await checkFolder(folder);
        if ((await fs.lstat(file)).isFile() && (await bytesInside(folder, file, MAX_THEME_BYTES)).equals(bytes)) {
          check?.(file);
          await fs.unlink(file);
        }
      }
      throw error;
    }
  }

  async remove(id: string, expectedStamp?: string): Promise<void> {
    return serializeThemeWrite(async () => {
      const theme = await this.read(id);
      if (!theme) throw new Error('That theme is no longer in your themes.');
      if (expectedStamp !== undefined && theme.stamp !== expectedStamp) throw new Error('The saved theme changed. Ask again to remove it.');
      await checkFolder(theme.root);
      await this.trash(theme.root);
    });
  }

  /** Keep the removed version, including its two possible logos, for the deck bar's Undo. */
  removeForUndo(id: string) {
    return serializeThemeWrite(async () => {
      const theme = await this.read(id);
      if (!theme) throw new Error('That theme is no longer in your themes.');
      // A missing or damaged logo prevents Undo, but the package can still go to Trash.
      const pictures = await picturesOf(theme.root, theme.text).then(snapshot => snapshot.pictures, () => null);
      await checkFolder(theme.root);
      await this.trash(theme.root);
      if (!pictures) return { name: theme.name };
      const undo = () => serializeThemeWrite(async () => {
        const existing = await this.list();
        if (existing.some(item => item.id === id || item.name.toLowerCase() === theme.name.toLowerCase())) {
          throw new Error('Another theme has taken its place in your themes.');
        }
        const root = await this.folder(true);
        const folder = path.join(root, 'theme-' + id);
        await checkFolder(root);
        await fs.mkdir(folder, { mode: 0o700 });
        const created: string[] = [];
        try {
          await writePictures(folder, pictures, created);
          await writeFile(folder, THEME_FILE, themeBytes(theme.text), null);
        } catch (error) {
          await checkFolder(folder);
          for (const file of created) await fs.unlink(file);
          await fs.rmdir(folder);
          throw error;
        }
      });
      return { name: theme.name, undo };
    });
  }

  pick(projectRoot: string, id: string, check?: CheckProjectFile, expectedStamp?: string): Promise<ProjectThemeCopy> {
    return serializeThemeWrite(() => this.copy(projectRoot, id, false, check, expectedStamp));
  }

  useNewer(projectRoot: string, id: string, check?: CheckProjectFile): Promise<ProjectThemeCopy> {
    return serializeThemeWrite(() => this.copy(projectRoot, id, true, check));
  }

  private async takeUnusedPictures(folder: string, created: string[], removed: Map<string, Buffer>, check: CheckProjectFile) {
    for (const picture of created) {
      const name = path.basename(picture);
      try {
        if (!await pictureIsUnused(folder, name, check)) continue;
        if (!(await fs.lstat(picture)).isFile()) continue;
        const data = await bytesInside(folder, picture, MAX_LOGO_BYTES);
        const hash = createHash('sha256').update(data).digest('hex');
        if (name !== 'logo-' + hash + path.extname(name)) continue;
        await checkFolder(folder);
        check(picture);
        await this.trash(picture);
        removed.set(name, data);
      } catch {
        // An unreadable or unsaved theme may still use this file. Keep the picture.
      }
    }
  }

  private async copy(root: string, id: string, update: boolean, check?: CheckProjectFile, expectedStamp?: string): Promise<ProjectThemeCopy> {
    if (!isThemeId(id)) throw new Error('Choose a theme.');
    let files: ProjectTheme[];
    try {
      files = await projectThemes(root);
    } catch (error) {
      if (!hasCode(error, 'ENOENT')) throw error;
      files = [];
    }
    const linked = files.find(file => (file.fromId ?? file.id) === id);
    const current = update ? files.find(file => file.id === id) ?? linked : linked;
    const saved = await this.read(update ? current?.fromId ?? current?.id ?? id : id);
    if (!saved) throw new Error('That theme is no longer in your themes.');
    if (expectedStamp !== undefined && saved.stamp !== expectedStamp) throw new Error('The saved theme changed. Choose it again.');
    if (update && (!current || !isNewerThemeStamp(saved.stamp, current.fromStamp))) {
      throw new Error('There is no newer version of this theme.');
    }
    if (!update && current?.id) return { id: current.id, name: current.name, path: current.path, text: current.text };
    const assets = await picturesOf(saved.root, saved.text);
    // Check each missing parent before creation, including Slide library itself.
    const folder = await ensureProjectSubfolder(root, THEMES_FOLDER, {
      mkdir: async () => { await folderBelow(root, path.normalize(THEMES_FOLDER), true); },
    });
    const real = await folderBelow(root, path.relative(root, folder), false);
    if (current && !(await fs.lstat(path.join(real, path.basename(current.path)))).isFile()) throw new Error('Choose a project theme file on this disk.');
    if (!current) {
      const problem = newThemeNameProblem(saved.name, { names: files.map(item => item.name), files: await fs.readdir(real) });
      if (problem) throw new Error(problem);
    }
    const target = current?.path ?? themePathFor(saved.name);
    const localId = current?.id ?? availableThemeId(saved.id, files.flatMap(file => file.id ? [file.id] : []));
    const text = withThemeMetadata(assets.text, { id: localId, stamp: null, 'from-stamp': saved.stamp, 'from-id': localId === saved.id ? null : saved.id });
    const bytes = themeBytes(text);
    const file = path.join(real, path.basename(target));
    const previousProof = await this.copyProvenance(file);
    const proof = { id: saved.id, stamp: saved.stamp };
    const created: string[] = [];
    try {
      await writePictures(real, assets.pictures, created);
      await this.writeProjectCopy(file, bytes, current ? Buffer.from(current.text) : null, proof, previousProof, check);
    } catch (error) {
      await checkFolder(real);
      for (const file of created) await fs.unlink(file);
      throw error;
    }
    const copy = { id: localId, name: saved.name, path: target, text };
    return { ...copy, ...this.copyHistory(root, copy, current?.text ?? null, text, created, proof, previousProof, check) };
  }

  private copyHistory(root: string, copy: ProjectThemeCopy, before: string | null, text: string, created: string[],
    proof: ThemeCopyProvenance, previousProof: ThemeCopyProvenance | null, check?: CheckProjectFile) {
    const bytes = themeBytes(text);
    const name = path.basename(copy.path);
    let removed = false;
    // Only retain bytes that Undo actually took away. Shared pictures stay where the other themes read them.
    const removedPictures = new Map<string, Buffer>();
    const undo = (inUse: () => Promise<boolean>, check: CheckProjectFile) => serializeThemeWrite(async () => {
      const folder = await folderBelow(root, path.normalize(THEMES_FOLDER), false);
      const file = path.join(folder, name);
      check(file);
      if (!(await fs.lstat(file)).isFile()) throw new Error('The project theme changed since then.');
      const now = await bytesInside(folder, file, MAX_THEME_BYTES);
      const used = before === null && await inUse();
      const { theme } = undoPlan({ decks: [], themeBefore: before, themeAfter: text }, {
        deckLines: {}, themeText: now.toString('utf8'), decksUsingAfter: () => Number(used),
      });
      if (theme.action === 'restore') await this.writeProjectCopy(file, themeBytes(theme.text), bytes, previousProof, proof, check);
      if (theme.action === 'remove') {
        await this.setCopyProvenance(file, null, proof);
        try {
          await checkFolder(folder);
          if (!(await fs.lstat(file)).isFile() || !(await bytesInside(folder, file, MAX_THEME_BYTES)).equals(bytes)) {
            throw new Error('The project theme changed since then.');
          }
          check(file);
          await this.trash(file);
        } catch (error) {
          await this.setCopyProvenance(file, proof, null);
          throw error;
        }
        removed = true;
        await this.takeUnusedPictures(folder, created, removedPictures, check);
      }
      if (theme.action === 'keep' && theme.reason === 'changed') throw new Error('The project theme changed since then.');
    });
    if (before !== null) return { undo };
    const redo = () => serializeThemeWrite(async () => {
      if (!removed) return; // another deck kept this copy
      const folder = await folderBelow(root, path.normalize(THEMES_FOLDER), false);
      const other = await projectThemes(root);
      const occupied = other.find(item => item.id === copy.id || item.name.toLowerCase() === copy.name.toLowerCase());
      if (occupied) {
        if (occupied.path !== copy.path || occupied.text !== text) throw new Error('Another theme has taken its place in this project.');
        removed = false;
        return;
      }
      const restored: string[] = [];
      try {
        await writePictures(folder, removedPictures, restored);
        await picturesOf(folder, text);
        await this.writeProjectCopy(path.join(folder, name), bytes, null, proof, null, check);
      } catch (error) {
        await checkFolder(folder);
        for (const file of restored) await fs.unlink(file);
        throw error;
      }
      removedPictures.clear();
      removed = false;
    });
    return { undo, redo };
  }
}

export const yourThemes = new YourThemes();
