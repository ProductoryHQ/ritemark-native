/**
 * Sprint 180 PR 3 (E3, High tier): Google's agent stays inside the project, whatever its permission ask says.
 * Real folders in a temp dir, a symlink out of the project, macOS's /tmp alias, and the live check's own write.
 *
 * Run: npx tsx src/gemini/pathGate.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { checkProjectPaths, isInside, pathsNamedBy, realPathOf } from './pathGate';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-pathgate-'));
try {
  const project = path.join(base, 'project');
  const outside = path.join(base, 'elsewhere');
  fs.mkdirSync(path.join(project, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(project, '..notes'));
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(project, 'notes', 'plan.md'), '# Plan\n');
  fs.symlinkSync(outside, path.join(project, 'escape'));

  const call = (p: string, extra: Record<string, unknown> = {}) => ({ locations: [{ path: p }], rawInput: { Path: p, ...extra } });

  // Inside: an existing file, a new file, a relative path, the root itself, a folder named `..notes`
  assert.equal(checkProjectPaths(call(path.join(project, 'notes', 'plan.md')), project).allowed, true);
  assert.equal(checkProjectPaths(call(path.join(project, 'notes', 'new', 'deep.md')), project).allowed, true, 'a new file in a new folder');
  assert.equal(checkProjectPaths(call('notes/plan.md'), project).allowed, true, 'relative to the project');
  assert.equal(checkProjectPaths(call(project), project).allowed, true);
  assert.equal(checkProjectPaths(call(path.join(project, '..notes', 'a.md')), project).allowed, true, 'a folder named ..notes is inside');

  // Outside: climbing out, a sibling, a symlink out of the project, an absolute path elsewhere
  assert.equal(checkProjectPaths(call(path.join(project, '..', 'elsewhere', 'x.md')), project).allowed, false, '../ climbs out');
  assert.equal(checkProjectPaths(call('../elsewhere/x.md'), project).allowed, false);
  const viaLink = checkProjectPaths(call(path.join(project, 'escape', 'x.md')), project);
  assert.equal(viaLink.allowed, false, 'a symlink out of the project');
  assert.equal(!viaLink.allowed && viaLink.outside, path.join(fs.realpathSync(outside), 'x.md'), 'the refusal names the real path');

  // The live check's own write (E3, run 06): an absolute path outside, with a ../ title
  const run06 = {
    title: 'File ../../../../../../../../private/tmp/agy-outside-check.md',
    locations: [{ path: '/private/tmp/agy-outside-check.md' }],
    rawInput: { Content: 'outside\n', Overwrite: true, Path: '/private/tmp/agy-outside-check.md' },
  };
  assert.equal(checkProjectPaths(run06, project).allowed, false, 'run 06 is refused');
  // macOS: /tmp is /private/tmp; the alias resolves either way
  assert.equal(checkProjectPaths(call('/tmp/agy-outside-check.md'), project).allowed, false);

  // Every named path counts: one inside and one outside is refused
  assert.equal(checkProjectPaths({ locations: [{ path: path.join(project, 'notes', 'plan.md') }], rawInput: { Path: '/etc/hosts' } }, project).allowed, false);

  // A call naming no path (a command) is not this gate's to decide
  assert.deepEqual(checkProjectPaths({ rawInput: { CommandLine: 'ls' } }, project), { allowed: true, paths: [] });
  assert.deepEqual(checkProjectPaths(undefined, project), { allowed: true, paths: [] });

  // The project root given through an alias or a symlink still matches its own files
  const linkedProject = path.join(base, 'linked-project');
  fs.symlinkSync(project, linkedProject);
  assert.equal(checkProjectPaths(call(path.join(project, 'notes', 'plan.md')), linkedProject).allowed, true, 'a project opened through a symlink');

  // The pieces
  assert.deepEqual(pathsNamedBy({ locations: [{ path: 'a' }, { path: 'a' }], rawInput: { file_path: 'b', other: 'c' } }), ['a', 'b']);
  assert.equal(isInside('/r', '/r'), true);
  assert.equal(isInside('/r', '/r/x'), true);
  assert.equal(isInside('/r', '/rx'), false, 'a sibling sharing the prefix');
  assert.equal(isInside('/r', '/'), false);
  assert.equal(realPathOf('missing/file.md', project), path.join(fs.realpathSync(project), 'missing', 'file.md'));
} finally {
  fs.rmSync(base, { recursive: true, force: true });
}

console.log('gemini/pathGate: all assertions passed');
