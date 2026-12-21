/**
 * Sprint 186 R1, R3: a role is a file in the person's folder.
 *
 *   <project>/.agents/roles/<id>/role.md    frontmatter + the role's instructions
 *   <project>/.agents/roles/<id>/notes.md   dated lines, newest at the end
 *
 * vscode-free, so the tests run without the host. Every path goes through
 * `roleDir`, which takes only an `isRoleId` id and refuses the folder when
 * `.agents`, `roles` or `<id>` is a link or a file. role.md and notes.md are
 * never read or written through a link.
 */
import { fileCloudStateSync } from '../utils/cloudFiles';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { matterEngines, safeMatter } from '../utils/safeMatter';
import { isRoleId, roleIdFromName } from './roleId';

export { isRoleId, roleIdFromName };
import { takesMessagesOf, type RoleRunsOn, type TakesMessages } from './teamTypes';
import { isThinkingEffort } from '../runtime/thinkingEffort';
export type { RoleRunsOn } from './teamTypes';
import { isAgentId } from '../runtime/registry';

export const ROLES_DIR = path.join('.agents', 'roles');
export const ROLE_FILE = 'role.md';
/** A role's name, at most (the sheet's limit). */
export const ROLE_NAME_LIMIT = 80;
export const NOTES_FILE = 'notes.md';
/** Only the last 16 KB of notes are read (Development manager, 9 December 2026). */
export const NOTES_READ_LIMIT = 16 * 1024;
/** The role's instructions put in a turn, at most (the same as the notes). */
export const ROLE_BODY_LIMIT = 16 * 1024;

/** js-yaml through gray-matter, as the task board does (`src/taskBoard/cardFile.ts`). */
const yamlEngine = (matterEngines as {
  yaml: { stringify(data: unknown, options: Record<string, unknown>): string };
}).yaml;

type Fields = Record<string, unknown>;

const KNOWN_FIELDS = new Set(['name', 'serves', 'runsOn', 'startsWithSkills', 'never', 'getsWorkFrom', 'signedBy', 'face', 'writesFirst', 'takesMessages']);

export interface RoleFile {
  id: string;
  name: string;
  /** Legacy frontmatter carried through an edit. */
  serves?: string;
  /** Empty: the chat's current AI. */
  runsOn?: RoleRunsOn;
  startsWithSkills: string[];
  never: string;
  getsWorkFrom: string;
  signedBy: string;
  face: string;
  /** Sprint 194 R8: false = the role writes only when asked. Missing means true; only false is written. */
  writesFirst?: boolean;
  /** Sprint 193 Track B: whether other roles' messages wake it. Missing or unknown means `wake`; `wake` isn't written. */
  takesMessages?: TakesMessages;
  /** The role's instructions (Markdown after the frontmatter). */
  body: string;
  /** Fields Ritemark does not know, kept as written when it saves. */
  extra: Fields;
}

type RoleRead =
  | { ok: true; role: RoleFile; modifiedMs: number }
  | { ok: false; id: string; reason: string };

export type RoleEntry = RoleRead | { ok?: never; id: string; cloudOnly: true };

export interface RoleNotes {
  /** Dated lines read (within the read limit). */
  count: number;
  /** The newest line, if any. */
  last?: string;
  /** The text read: the whole file, or its last NOTES_READ_LIMIT bytes cut at a line start. */
  text: string;
  /** True when older notes were left out. */
  truncated: boolean;
}

/** The project's roles folder, resolved. */
export function rolesRoot(projectRoot: string): string {
  return path.resolve(projectRoot, ROLES_DIR);
}

/**
 * A role's folder, or null when the id is not an `isRoleId` id, or any of
 * `.agents`, `roles` and `<id>` that exists is a link or not a folder (lstat,
 * never followed), checked from the project's real path.
 */
export function roleDir(projectRoot: string, id: string): string | null {
  if (!isRoleId(id)) return null;
  return safeUnderRealRoot(projectRoot, [...ROLES_DIR.split(path.sep), id]);
}

/**
 * Sprint 194: a folder inside a role's folder (`steps`), with the same rules as `roleDir`:
 * null when the id isn't a role id, or any part that exists is a link or not a folder.
 */
export function roleSubDir(projectRoot: string, id: string, sub: 'steps' | 'inbox'): string | null {
  if (!isRoleId(id)) return null;
  return safeUnderRealRoot(projectRoot, [...ROLES_DIR.split(path.sep), id, sub]);
}

/**
 * `<project>/<parts…>`, or null when one of the parts that exists is
 * a link or not a folder (lstat, never followed), or the result leaves the project.
 * Parts that don't exist yet are fine: mkdir makes them as folders.
 */
export function safeUnderRealRoot(projectRoot: string, parts: string[]): string | null {
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\/]/.test(part))) return null;
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(projectRoot);
  } catch {
    return null;
  }
  let p = realRoot;
  let missing = false;
  for (const part of parts) {
    p = path.join(p, part);
    if (missing) continue;
    const st = lstatOrNull(p);
    if (!st) { missing = true; continue; }
    if (st.isSymbolicLink() || !st.isDirectory()) return null;
  }
  const rel = path.relative(realRoot, p);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  // The project's own path as the caller gave it: its parts below were checked on the real path.
  return path.join(path.resolve(projectRoot), rel);
}

function str(fm: Fields, key: string): string {
  const v = fm[key];
  return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
}

function list(fm: Fields, key: string): string[] {
  const v = fm[key];
  if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return v.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

function runsOnOf(fm: Fields): RoleRunsOn | undefined {
  const raw = fm.runsOn;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const v = raw as Record<string, unknown>;
  const runtime = String(v.runtime ?? '').trim();
  if (!isAgentId(runtime)) return undefined;
  const model = typeof v.model === 'string' && v.model.trim() ? v.model.trim() : undefined;
  const effort = typeof v.effort === 'string' ? v.effort.trim() : undefined;
  return { runtime, ...(model ? { model } : {}), ...(isThinkingEffort(effort) ? { effort } : {}) };
}

/** Parse a role.md text. Throws when it has no frontmatter block, its YAML does not parse, or it has no name. */
export function parseRole(id: string, text: string): RoleFile {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!/^---[ \t]*\n/.test(normalized)) throw new Error('no frontmatter');
  const parsed = safeMatter(normalized);
  const fm: Fields = parsed.data && typeof parsed.data === 'object' ? (parsed.data as Fields) : {};
  // The sheet allows 80 characters; a hand-edited role.md is held to the same (review of #1342).
  const name = str(fm, 'name').trim().slice(0, ROLE_NAME_LIMIT).trim();
  if (!name) throw new Error('no name');
  const extra: Fields = {};
  for (const [k, v] of Object.entries(fm)) if (!KNOWN_FIELDS.has(k)) extra[k] = v;
  return {
    id,
    name,
    ...(Object.prototype.hasOwnProperty.call(fm, 'serves') ? { serves: str(fm, 'serves') } : {}),
    runsOn: runsOnOf(fm),
    startsWithSkills: list(fm, 'startsWithSkills'),
    never: str(fm, 'never'),
    getsWorkFrom: str(fm, 'getsWorkFrom') || 'you',
    signedBy: str(fm, 'signedBy') || 'you',
    face: str(fm, 'face'),
    ...(fm.writesFirst === false || fm.writesFirst === 'false' ? { writesFirst: false } : {}),
    ...(takesMessagesOf(fm.takesMessages) !== 'wake' ? { takesMessages: takesMessagesOf(fm.takesMessages) } : {}),
    body: parsed.content.replace(/^\n+/, ''),
    extra,
  };
}

/** The role.md text for a role; unknown fields are written after the known ones. */
export function serializeRole(role: RoleFile): string {
  const fm: Fields = { name: role.name };
  if (role.serves !== undefined) fm.serves = role.serves;
  if (role.runsOn) {
    const { runtime, model, effort } = role.runsOn;
    fm.runsOn = { runtime, ...(model ? { model } : {}), ...(isThinkingEffort(effort) ? { effort } : {}) };
  }
  if (role.startsWithSkills.length) fm.startsWithSkills = [...role.startsWithSkills];
  if (role.never) fm.never = role.never;
  fm.getsWorkFrom = role.getsWorkFrom || 'you';
  fm.signedBy = role.signedBy || 'you';
  if (role.face) fm.face = role.face;
  if (role.writesFirst === false) fm.writesFirst = false;
  const takesMessages = takesMessagesOf(role.takesMessages);
  if (takesMessages !== 'wake') fm.takesMessages = takesMessages;
  for (const [k, v] of Object.entries(role.extra)) if (!KNOWN_FIELDS.has(k)) fm[k] = v;
  const yaml = yamlEngine.stringify(fm, { lineWidth: -1, noRefs: true }).replace(/\n+$/, '');
  const body = role.body.replace(/\r\n/g, '\n').replace(/^\n+/, '');
  return `---\n${yaml}\n---\n\n${body}${body.endsWith('\n') || !body ? '' : '\n'}`;
}

/** Read one role. Unreadable files come back as `{ ok: false }`, never dropped. */
export function readRole(projectRoot: string, id: string): RoleRead;
export function readRole(projectRoot: string, id: string, background: true): RoleEntry;
export function readRole(projectRoot: string, id: string, background = false): RoleEntry {
  const dir = roleDir(projectRoot, id);
  if (!dir) return { ok: false, id, reason: 'not inside the roles folder' };
  const file = path.join(dir, ROLE_FILE);
  try {
    const stat = lstatOrNull(file);
    if (!stat?.isFile()) return { ok: false, id, reason: "can't read this role file" };
    if (background && fileCloudStateSync(file, stat)) {
      return { id, cloudOnly: true };
    }
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return { ok: false, id, reason: "can't read this role file" };
      return { ok: true, role: parseRole(id, fs.readFileSync(fd, 'utf8')), modifiedMs: st.mtimeMs };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return { ok: false, id, reason: "can't read this role file" };
  }
}

/** Every folder under `.agents/roles/`, sorted by name; unsafe names and links are skipped. */
export function listRoles(projectRoot: string): RoleEntry[] {
  let names: fs.Dirent[];
  try {
    const root = safeUnderRealRoot(projectRoot, ROLES_DIR.split(path.sep));
    if (!root) return [];
    names = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries = names
    .filter((d) => d.isDirectory() && isRoleId(d.name))
    .map((d) => readRole(projectRoot, d.name, true));
  return entries.sort((a, b) => (a.ok ? a.role.name : a.id).localeCompare(b.ok ? b.role.name : b.id));
}

export class RoleNameError extends Error {}

/** The words `@` already gives an AI (the comment @'s spellings): no role takes one of them as its id. */
const AI_MENTIONS: ReadonlySet<string> = new Set(['claude', 'codex', 'chatgpt', 'gemini', 'opencode']);

/**
 * Write a role. A new role takes the id `roleIdFromName(role.name)`; that id
 * must be free. An existing role keeps its id (its folder is not renamed).
 * Returns the id written.
 */
/** Test seams for saveRole: the rename and the retry sleep. */
export interface SaveRoleIo {
  rename?: (from: string, to: string) => void;
  sleep?: (ms: number) => void;
  platform?: NodeJS.Platform;
}

const LINKED_ROLES_FOLDER = "This project's .agents folder, or a folder inside it, is a link or a file, so Ritemark won't write roles there.";

export function saveRole(projectRoot: string, role: Omit<RoleFile, 'id'> & { id?: string }, io: SaveRoleIo = {}): string {
  let id = role.id;
  const isNew = !id;
  if (isNew) {
    if (/^\s*\./.test(role.name) || /[\\/]/.test(role.name)) throw new RoleNameError('A name can’t start with a dot or have / or \\ in it.');
    const made = roleIdFromName(role.name);
    if (!made) throw new RoleNameError('Use letters or digits in the name.');
    // Review of #1261: `@claude` names the AI, so a role can't be called that (in a comment or the composer's @).
    if (AI_MENTIONS.has(made)) throw new RoleNameError(`${role.name.trim()} is already the name of an AI here. Give the role another name.`);
    id = made;
  }
  if (!isRoleId(id!)) throw new RoleNameError('This name cannot be a folder.');
  const dir = roleDir(projectRoot, id!);
  if (!dir) throw new RoleNameError(LINKED_ROLES_FOLDER);
  if (isNew && fs.existsSync(dir)) throw new RoleNameError('A role with this name is already on the team.');
  const name = role.name.trim().toLowerCase();
  const taken = listRoles(projectRoot).some(entry => {
    if (entry.ok) return entry.role.id !== id && entry.role.name.trim().toLowerCase() === name;
    return 'cloudOnly' in entry && entry.id !== id && entry.id === roleIdFromName(name);
  });
  if (taken) throw new RoleNameError('A role with this name is already on the team.');
  fs.mkdirSync(dir, { recursive: true });
  // Check again now the folder exists: a link made in between is refused.
  if (!roleDir(projectRoot, id!)) throw new RoleNameError(LINKED_ROLES_FOLDER);
  const file = path.join(dir, ROLE_FILE);
  // lstat, never existsSync: a link (even one to nothing) is not followed. The text goes to a new file in the
  // role's folder and is renamed into place, so a link planted as role.md is replaced, not written through.
  const current = lstatOrNull(file);
  if (current && !current.isFile()) throw new RoleNameError("can't write this role file");
  const temp = path.join(dir, `.role.md.${crypto.randomBytes(8).toString('hex')}.tmp`);
  try {
    writeNewFile(temp, serializeRole({ ...role, id: id! }));
    renameWithRetry(temp, file, io.platform, io.rename, io.sleep);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  // A new role gets an empty notes file, so the person sees where its memory lives (never through a link).
  if (isNew && !lstatOrNull(path.join(dir, NOTES_FILE))) {
    try { writeNewFile(path.join(dir, NOTES_FILE), ''); } catch { /* an empty memory either way */ }
  }
  return id!;
}

/** O_EXCL | O_NOFOLLOW where the platform has it: a new file, never one that exists, never through a link. */
const NEW_FILE_FLAGS = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);

export function writeNewFile(file: string, text: string | Buffer, mode = 0o666): void {
  const fd = fs.openSync(file, NEW_FILE_FLAGS, mode);
  try {
    fs.writeFileSync(fd, text);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * On Windows an antivirus or indexer can hold role.md for a moment: retry the rename a few times.
 * The sleep is synchronous (saveRole is), so a role.md that stays held blocks the extension host
 * for up to ~775 ms before the save fails. That happens only on Windows, only while the file is held.
 */
const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_BACKOFF_MS = [25, 50, 100, 200, 400];

export function renameWithRetry(
  from: string,
  to: string,
  platform: NodeJS.Platform = process.platform,
  rename: (a: string, b: string) => void = fs.renameSync,
  sleep: (ms: number) => void = sleepSync,
): void {
  for (let attempt = 0; ; attempt++) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (platform !== 'win32' || !code || !RENAME_RETRY_CODES.has(code) || attempt >= RENAME_BACKOFF_MS.length) throw error;
      sleep(RENAME_BACKOFF_MS[attempt]);
    }
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function lstatOrNull(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** The role's notes: a missing file is an empty memory. Only the last 16 KB are read. */
export function readNotes(projectRoot: string, id: string, background = false): RoleNotes {
  const empty: RoleNotes = { count: 0, text: '', truncated: false };
  const dir = roleDir(projectRoot, id);
  if (!dir) return empty;
  const file = path.join(dir, NOTES_FILE);
  let fd: number | undefined;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || (background && fileCloudStateSync(file, st))) return empty;
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const start = Math.max(0, st.size - NOTES_READ_LIMIT);
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    let text = buf.toString('utf8').replace(/\r\n/g, '\n');
    const truncated = start > 0;
    if (truncated) {
      // Start at a whole line; a last 16 KB with no line break at all is kept as it is (PR 1250 review).
      const nl = text.indexOf('\n');
      if (nl >= 0) text = text.slice(nl + 1);
    }
    const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
    const last = lines[lines.length - 1];
    return { count: lines.length, ...(last ? { last } : {}), text: lines.join('\n'), truncated };
  } catch {
    return empty;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * The context put first in a role's turn: who it is, its instructions, Never,
 * where to begin and its notes. Never is an instruction, not a lock: the
 * approval setting and the path gate still decide what runs (R4).
 */
export function buildRoleContext(role: RoleFile, notes: RoleNotes): string {
  const parts: string[] = [];
  parts.push(`<ritemark-role name="${escapeAttr(role.name)}">`);
  parts.push(`You are working as "${role.name}", a role on this person's team in Ritemark. The person gives you the work and signs what you make.`);
  const body = role.body.trim();
  if (body) {
    // Capped like the notes, so a pasted book can't fill every turn (PR 1250 review).
    const capped = Buffer.byteLength(body) > ROLE_BODY_LIMIT ? `${Buffer.from(body).subarray(0, ROLE_BODY_LIMIT).toString('utf8').replace(/\uFFFD+$/, '')}\n[The rest of role.md was not read.]` : body;
    parts.push(`Instructions (from .agents/roles/${role.id}/role.md):\n${capped}`);
  }
  if (role.never.trim()) parts.push(`Never: ${role.never.trim()}`);
  if (role.startsWithSkills.length) parts.push(`Begin with these skills where they fit: ${role.startsWithSkills.join(', ')}.`);
  if (notes.count > 0) {
    parts.push(`Your notes (from .agents/roles/${role.id}/notes.md, newest last${notes.truncated ? '; older notes not read' : ''}):\n${notes.text}`);
  } else {
    parts.push('You have no notes yet.');
  }
  parts.push('</ritemark-role>');
  return parts.join('\n\n');
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
