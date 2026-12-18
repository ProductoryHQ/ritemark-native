/**
 * Sprint 194 R4: the one write a woken step may make, its card's draft file
 * (`.ritemark/tasks/drafts/<card-id>.md`, the Development manager's D4a, 16 December 2026).
 *
 * Fail closed: an approval is allowed only when it names files, every file it names
 * resolves to the draft's real path inside the project, the leaf is not a link, and
 * a draft already there is still the one Ritemark last wrote. Everything else is refused.
 * vscode-free, so the tests run without the host.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { UnifiedApprovalRequest } from '../runtime/AgentRuntime';

export const DRAFTS_DIR = path.join('.ritemark', 'tasks', 'drafts');
export const PHONE_DRAFTS_DIR = path.join('.agents', 'drafts');

export type StepWriteRefusal = 'not-a-write' | 'no-path' | 'elsewhere' | 'link' | 'edited-by-person' | 'not-ritemarks' | 'moves-or-deletes';
export type StepWriteVerdict = { allow: true } | { allow: false; reason: StepWriteRefusal };

/** The draft file's path for a card, or null when the card id isn't a card id. */
export function draftPathFor(projectRoot: string, cardId: string): string | null {
  if (!/^[a-z0-9]{6}$/.test(cardId)) return null;
  return path.join(path.resolve(projectRoot), DRAFTS_DIR, `${cardId}.md`);
}

export function sha256OfFile(file: string): string | null {
  let fd: number | undefined;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink > 1) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(fd)).digest('hex');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Every file an approval would change: `filePaths`, else `filePath`. */
export function approvalPaths(req: UnifiedApprovalRequest): string[] {
  if (req.filePaths?.length) return req.filePaths;
  return req.filePath ? [req.filePath] : [];
}

/** A path as the project's real path would have it (its folder resolved, the leaf kept as named). */
function realTarget(projectRoot: string, p: string): string | null {
  const abs = path.isAbsolute(p) ? p : path.resolve(projectRoot, p);
  try {
    return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs));
  } catch {
    return null;
  }
}

/**
 * Whether two paths name the same file once links in their folders are resolved,
 * ignoring letter case on Windows (a runtime may report `c:\\…` for `C:\\…`).
 */
export function sameRealFile(projectRoot: string, a: string, b: string): boolean {
  const left = realTarget(projectRoot, a);
  const right = realTarget(projectRoot, b);
  if (!left || !right) return false;
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/**
 * Whether a woken step may make this change. `expectedHash` is the sha256 of the draft Ritemark last wrote
 * for this card (from the step file); without one, a draft already on disk is someone else's and is refused.
 */
export function checkStepWrite(
  req: UnifiedApprovalRequest,
  options: { projectRoot: string; draft: string; expectedHash?: string },
): StepWriteVerdict {
  // A plan writes nothing, but a woken step has no plan to approve (review of #1340, nit 9).
  if (req.kind !== 'file-write') return { allow: false, reason: 'not-a-write' };
  if (req.movesOrDeletes) return { allow: false, reason: 'moves-or-deletes' };
  const paths = approvalPaths(req);
  if (!paths.length) return { allow: false, reason: 'no-path' };
  const want = realTarget(options.projectRoot, options.draft);
  if (!want) return { allow: false, reason: 'elsewhere' };
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(options.projectRoot);
  } catch {
    return { allow: false, reason: 'elsewhere' };
  }
  const rel = path.relative(realRoot, want);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return { allow: false, reason: 'elsewhere' };
  for (const p of paths) {
    if (realTarget(options.projectRoot, p) !== want) return { allow: false, reason: 'elsewhere' };
  }
  let st: fs.Stats | null = null;
  try {
    st = fs.lstatSync(want);
  } catch {
    st = null;
  }
  if (!st) return { allow: true }; // a new draft
  // A hard link would change the other name too (review of #1340, nit 6).
  if (st.isSymbolicLink() || !st.isFile() || st.nlink > 1) return { allow: false, reason: 'link' };
  if (!options.expectedHash) return { allow: false, reason: 'not-ritemarks' };
  return sha256OfFile(want) === options.expectedHash ? { allow: true } : { allow: false, reason: 'edited-by-person' };
}

/**
 * The step or phone drafts folder, made if missing, or null when any component below
 * the project root is a link or a file (never followed).
 */
export function ensureDraftsDir(projectRoot: string, kind: 'step' | 'phone' = 'step'): string | null {
  const directory = kind === 'phone' ? PHONE_DRAFTS_DIR : DRAFTS_DIR;
  let p = fs.realpathSync(projectRoot);
  for (const part of directory.split(path.sep)) {
    p = path.join(p, part);
    let st: fs.Stats | null = null;
    try {
      st = fs.lstatSync(p);
    } catch {
      st = null;
    }
    if (!st) {
      fs.mkdirSync(p);
      continue;
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return null;
  }
  return p;
}

/**
 * The files a Codex patch would touch, and whether it moves or deletes one. The patch comes as the approval's
 * `fileChanges` (older app-servers: a record keyed by path, each `{ type, move_path }`) or, in the current schema,
 * only on the `fileChange` item that `item/started` announced (`changes: [{ path, kind: { type, move_path } }]`).
 * Anything it can't read gives no paths, and the write is refused.
 */
export function codexPatchTargets(changes: unknown): { paths: string[]; movesOrDeletes: boolean } {
  const paths: string[] = [];
  let movesOrDeletes = false;
  const take = (p: unknown, kind: unknown) => {
    if (typeof p !== 'string' || !p) return;
    paths.push(p);
    const k = (kind && typeof kind === 'object' ? kind : {}) as { type?: unknown; move_path?: unknown };
    if (k.type === 'delete') movesOrDeletes = true;
    if (typeof k.move_path === 'string' && k.move_path) {
      movesOrDeletes = true;
      paths.push(k.move_path);
    }
  };
  if (Array.isArray(changes)) {
    for (const c of changes) if (c && typeof c === 'object') take((c as { path?: unknown }).path, (c as { kind?: unknown }).kind);
  } else if (changes && typeof changes === 'object') {
    const entries = Object.entries(changes as Record<string, unknown>);
    if (entries.length && entries.every(([key]) => /^\d+$/.test(key))) return codexPatchTargets(entries.map(([, v]) => v));
    for (const [key, value] of entries) take(key, value);
  }
  return { paths, movesOrDeletes };
}
