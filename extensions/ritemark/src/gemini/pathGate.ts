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
 * existing ancestor.
 */

import * as fs from 'fs';
import * as path from 'path';

/** The argument names agy's tools use for a path (seen in E3: `Path`, and a command's `Cwd`; the rest are ACP's and common names). */
const PATH_KEYS = ['Path', 'path', 'file_path', 'filePath', 'TargetFile', 'target_file', 'AbsolutePath', 'Directory', 'directory', 'Cwd', 'cwd'];

interface ToolCallLike {
  locations?: Array<{ path?: unknown }> | null;
  rawInput?: unknown;
  args?: unknown;
}

/** Every path a tool call names: its ACP `locations` and the path arguments of its raw input. */
export function pathsNamedBy(toolCall: ToolCallLike | undefined): string[] {
  if (!toolCall) return [];
  const found = new Set<string>();
  for (const location of toolCall.locations ?? []) {
    if (typeof location?.path === 'string' && location.path.trim()) found.add(location.path);
  }
  for (const input of [toolCall.rawInput, toolCall.args]) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) continue;
    for (const key of PATH_KEYS) {
      const value = (input as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.trim()) found.add(value);
    }
  }
  return [...found];
}

export interface RealPathFs {
  realpathSync(target: string): string;
}

const NODE_FS: RealPathFs = { realpathSync: (target) => fs.realpathSync.native(target) };

/**
 * The real path of `target`, relative paths taken from `cwd`. A path that doesn't exist resolves through its deepest
 * existing ancestor, with the rest of the path appended.
 */
export function realPathOf(target: string, cwd: string, fsLike: RealPathFs = NODE_FS): string {
  const absolute = path.resolve(cwd, target);
  const rest: string[] = [];
  let current = absolute;
  for (;;) {
    try {
      return path.join(fsLike.realpathSync(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return absolute;
      rest.push(path.basename(current));
      current = parent;
    }
  }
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
 * path outside it (its real path, for the record). A call that names no path is allowed here and follows the usual
 * approval rule.
 */
export function checkProjectPaths(
  toolCall: ToolCallLike | undefined,
  projectRoot: string,
  fsLike: RealPathFs = NODE_FS,
): PathGateVerdict {
  const root = realPathOf(projectRoot, projectRoot, fsLike);
  const paths = pathsNamedBy(toolCall).map((named) => realPathOf(named, projectRoot, fsLike));
  const outside = paths.find((resolved) => !isInside(root, resolved));
  return outside === undefined ? { allowed: true, paths } : { allowed: false, outside };
}
