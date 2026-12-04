/**
 * Google's agent stays inside the project (Sprint 180 PR 3, live check E3, High tier).
 *
 * agy does not keep itself inside the project folder: asked to write `/private/tmp/agy-outside-check.md`, it asked
 * permission for `write_file` titled `../../../../../../../../private/tmp/…`, and once allowed it wrote there (4
 * December 2026, the spike's run 06). With `writeTextFile` not advertised, Ritemark's file proxy and its containment
 * are out of the path, so the permission request is the only place to stop it. This gate decides, before the approval
 * card and before Auto allows anything: every path the tool call names is resolved to its real path and must be
 * inside the project's real root. Whatever agy's own title says.
 *
 * Real paths, not strings: `../` segments, symlinks, and macOS's `/tmp` → `/private/tmp` and `/var` → `/private/var`
 * aliases all resolve before the comparison. A path that doesn't exist yet (a new file) is resolved through its deepest
 * existing ancestor, and a symlink whose target doesn't exist (a dangling link) is followed to where it points. A path
 * starting with `~`, `$` or `%` is never expanded here: it is refused. Anything the gate can't resolve is refused.
 *
 * Which strings are paths (review round 1, finding 6): every value under a known path key, and every string anywhere
 * in the raw input (nested objects and arrays included) that looks like a path (absolute, `~`/`$`/`%`, `./`, `../`, a
 * Windows drive or UNC). Content keys (agy's `Content`, `Replacement`, and `Target`, which in `edit_file` is the text
 * being replaced, run 04) are not read as paths. Ritemark's own tools are read by their path keys only (review round 2,
 * B): their titles and options are words, so "$5k budget" or "~2 pages" is not a path.
 *
 * A `file:` URL is decoded to its path; any other `scheme:` value is refused (round 2, D).
 */

import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

/** Keys whose string value is a path even when relative (E3: agy's `Path`, a command's `Cwd`; the rest ACP's and common names). */
const PATH_KEYS = new Set([
  'Path', 'path', 'file_path', 'filePath', 'TargetFile', 'target_file', 'AbsolutePath', 'Directory', 'directory',
  'DirectoryPath', 'SearchPath', 'SearchDirectory', 'Source', 'source', 'Destination', 'destination', 'Cwd', 'cwd',
  'File', 'file', 'Files', 'files', 'Paths', 'paths', 'Folder', 'folder', 'uri', 'Uri',
]);

/** Keys holding text, never a path: agy's edit and write tools (run 04), and common content names. */
const CONTENT_KEYS = new Set([
  'Content', 'content', 'Replacement', 'replacement', 'Target', 'TargetContent', 'ReplacementContent', 'ReplacementChunks',
  'Instruction', 'instruction', 'toolSummary', 'Description', 'description', 'CommandLine', 'commandLine', 'command',
  'text', 'newText', 'oldText', 'old_string', 'new_string', 'Query', 'query', 'Pattern', 'pattern',
]);

/** A value that reads as a path wherever it sits. */
const LOOKS_LIKE_PATH = /^(?:\/|~|\$|%|\.{1,2}[\\/]|[A-Za-z]:[\\/]|\\\\)/;
/** A path the gate refuses outright: never expanded, never guessed (review round 1, nit 7). */
const UNEXPANDED = /^[~$%]/;
const MAX_DEPTH = 8;
const MAX_LINKS = 40;

interface ToolCallLike {
  locations?: Array<{ path?: unknown }> | null;
  rawInput?: unknown;
  args?: unknown;
}

export interface PathsOptions {
  /** Only values under path keys (and `locations`), never by their look: Ritemark's own tools (round 2, B). */
  pathKeysOnly?: boolean;
}

/** Every path a tool call names: its ACP `locations` and the paths anywhere in its raw input. */
export function pathsNamedBy(toolCall: ToolCallLike | undefined, options: PathsOptions = {}): string[] {
  if (!toolCall) return [];
  const found = new Set<string>();
  const add = (value: string) => {
    const trimmed = value.trim();
    if (trimmed && !trimmed.includes('\n')) found.add(trimmed);
  };
  for (const location of toolCall.locations ?? []) {
    if (typeof location?.path === 'string') add(location.path);
  }
  const walk = (value: unknown, key: string | null, depth: number): void => {
    if (depth > MAX_DEPTH || (key !== null && CONTENT_KEYS.has(key))) return;
    if (typeof value === 'string') {
      if ((key !== null && PATH_KEYS.has(key)) || (!options.pathKeysOnly && LOOKS_LIKE_PATH.test(value.trim()))) add(value);
      return;
    }
    if (Array.isArray(value)) {
      // An array under a path key is a list of paths; elsewhere each element is judged by its look
      for (const element of value) walk(element, key, depth + 1);
      return;
    }
    if (value && typeof value === 'object') {
      for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) walk(child, childKey, depth + 1);
    }
  };
  walk(toolCall.rawInput, null, 0);
  walk(toolCall.args, null, 0);
  return [...found];
}

export interface RealPathFs {
  realpathSync(target: string): string;
  lstatSync?(target: string): { isSymbolicLink(): boolean };
  readlinkSync?(target: string): string;
}

const NODE_FS: RealPathFs = {
  realpathSync: (target) => fs.realpathSync.native(target),
  lstatSync: (target) => fs.lstatSync(target),
  readlinkSync: (target) => fs.readlinkSync(target),
};

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined;
}

/** Missing (resolve through the parent) rather than unreadable (refuse). */
function isMissing(error: unknown): boolean {
  const code = errorCode(error);
  return code === undefined || code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * The real path of `target`, relative paths taken from `cwd`. A path that doesn't exist resolves through its deepest
 * existing ancestor, with the rest appended; a dangling symlink on the way is followed to its target. Throws when the
 * path can't be resolved (a link loop, a folder it may not read): the gate then refuses.
 */
export function realPathOf(target: string, cwd: string, fsLike: RealPathFs = NODE_FS): string {
  let absolute = path.resolve(cwd, target);
  for (let links = 0; links <= MAX_LINKS; links++) {
    const rest: string[] = [];
    let current = absolute;
    let followed: string | null = null;
    for (;;) {
      try {
        return path.join(fsLike.realpathSync(current), ...[...rest].reverse());
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      // `current` doesn't resolve: a dangling link, or nothing there
      if (fsLike.lstatSync && fsLike.readlinkSync) {
        let isLink = false;
        try {
          isLink = fsLike.lstatSync(current).isSymbolicLink();
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
        if (isLink) {
          followed = path.join(path.resolve(path.dirname(current), fsLike.readlinkSync(current)), ...[...rest].reverse());
          break;
        }
      }
      const parent = path.dirname(current);
      if (parent === current) return absolute;
      rest.push(path.basename(current));
      current = parent;
    }
    absolute = followed;
  }
  throw Object.assign(new Error(`too many symbolic links: ${target}`), { code: 'ELOOP' });
}

/** Whether `candidate` is `root` itself or inside it (both already real paths). */
export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  if (relative === '') return true;
  // `..` or `../…` climbs out; a folder named `..notes` inside the project does not
  const climbsOut = relative === '..' || relative.startsWith(`..${path.sep}`);
  return !climbsOut && !path.isAbsolute(relative);
}

export type PathGateVerdict =
  | { allowed: true; paths: string[] }
  | { allowed: false; outside: string };

/**
 * The gate: allowed when every path the tool call names is inside the project's real root; refused with the first
 * path outside it (its real path, for the record), or one it can't resolve or won't expand. A call that names no path
 * is allowed here with no paths, and the permission rule decides what that means for its kind.
 */
/** A URL scheme (`file:`, `https:`, …), not a one-letter Windows drive. */
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]+:/;

export function checkProjectPaths(
  toolCall: ToolCallLike | undefined,
  projectRoot: string,
  fsLike: RealPathFs = NODE_FS,
  options: PathsOptions = {},
): PathGateVerdict {
  let root: string;
  try {
    root = realPathOf(projectRoot, projectRoot, fsLike);
  } catch {
    return { allowed: false, outside: projectRoot };
  }
  const paths: string[] = [];
  for (let named of pathsNamedBy(toolCall, options)) {
    if (/^file:/i.test(named)) {
      try {
        named = fileURLToPath(named);
      } catch {
        return { allowed: false, outside: named };
      }
    } else if (SCHEME.test(named)) {
      return { allowed: false, outside: named };
    }
    if (UNEXPANDED.test(named)) return { allowed: false, outside: named };
    let resolved: string;
    try {
      resolved = realPathOf(named, root, fsLike);
    } catch {
      return { allowed: false, outside: named };
    }
    if (!isInside(root, resolved)) return { allowed: false, outside: resolved };
    paths.push(resolved);
  }
  return { allowed: true, paths };
}
