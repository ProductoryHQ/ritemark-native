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

export type StepWriteRefusal = 'not-a-write' | 'no-path' | 'elsewhere' | 'link' | 'edited-by-person' | 'not-ritemarks';
export type StepWriteVerdict = { allow: true } | { allow: false; reason: StepWriteRefusal };

/** The draft file's path for a card, or null when the card id isn't a card id. */
export function draftPathFor(projectRoot: string, cardId: string): string | null {
  if (!/^[a-z0-9]{6}$/.test(cardId)) return null;
  return path.join(path.resolve(projectRoot), DRAFTS_DIR, `${cardId}.md`);
}

export function sha256OfFile(file: string): string | null {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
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
 * Whether a woken step may make this change. `expectedHash` is the sha256 of the draft Ritemark last wrote
 * for this card (from the step file); without one, a draft already on disk is someone else's and is refused.
 */
export function checkStepWrite(
  req: UnifiedApprovalRequest,
  options: { projectRoot: string; draft: string; expectedHash?: string },
): StepWriteVerdict {
  if (req.kind === 'plan') return { allow: true };
  if (req.kind !== 'file-write') return { allow: false, reason: 'not-a-write' };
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
  if (st.isSymbolicLink() || !st.isFile()) return { allow: false, reason: 'link' };
  if (!options.expectedHash) return { allow: false, reason: 'not-ritemarks' };
  return sha256OfFile(want) === options.expectedHash ? { allow: true } : { allow: false, reason: 'edited-by-person' };
}

/**
 * The folder the draft goes in, made if missing, or null when `.ritemark`, `tasks` or `drafts`
 * is a link or a file (never followed), so a draft can't be written through one.
 */
export function ensureDraftsDir(projectRoot: string): string | null {
  let p = fs.realpathSync(projectRoot);
  for (const part of DRAFTS_DIR.split(path.sep)) {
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
 * Codex names a patch's files as the keys of `fileChanges`, or, in the newer protocol, as `path` on each
 * change in a list. Anything else gives no paths, and the write is refused.
 */
export function codexChangedPaths(fileChanges: unknown): string[] {
  if (Array.isArray(fileChanges)) {
    return fileChanges.flatMap((c) => (c && typeof c === 'object' && typeof (c as { path?: unknown }).path === 'string' ? [(c as { path: string }).path] : []));
  }
  if (!fileChanges || typeof fileChanges !== 'object') return [];
  const entries = Object.entries(fileChanges as Record<string, unknown>);
  if (entries.every(([key]) => /^\d+$/.test(key))) return codexChangedPaths(entries.map(([, v]) => v));
  return entries.map(([key]) => key);
}
