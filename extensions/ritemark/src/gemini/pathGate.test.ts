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

  // Review round 1, finding 5: a dangling symlink inside the project is followed to where it points
  fs.symlinkSync(path.join(outside, 'LaunchAgents', 'x.plist'), path.join(project, 'dangling.md'));
  const dangling = checkProjectPaths(call(path.join(project, 'dangling.md')), project);
  assert.equal(dangling.allowed, false, 'a dangling link pointing outside is refused');
  assert.equal(!dangling.allowed && dangling.outside, path.join(fs.realpathSync(outside), 'LaunchAgents', 'x.plist'));
  fs.symlinkSync(path.join(project, 'notes', 'later.md'), path.join(project, 'later-link.md'));
  assert.equal(checkProjectPaths(call(path.join(project, 'later-link.md')), project).allowed, true, 'a dangling link pointing inside is fine');
  fs.symlinkSync(path.join(project, 'loop-b'), path.join(project, 'loop-a'));
  fs.symlinkSync(path.join(project, 'loop-a'), path.join(project, 'loop-b'));
  assert.equal(checkProjectPaths(call(path.join(project, 'loop-a', 'x.md')), project).allowed, false, 'a link loop is refused');

  // Finding 6: paths anywhere in the raw input, nested and in arrays, under any key, are checked
  for (const rawInput of [
    { Source: path.join(project, 'notes', 'plan.md'), Destination: '/etc/x' },
    { SearchPath: '/etc' },
    { Edits: [{ File: path.join(project, 'notes', 'plan.md') }, { File: '/etc/hosts' }] },
    { Targets: ['/etc/hosts'] },
    { Options: { Deep: { Where: '../elsewhere/x.md' } } },
  ]) {
    assert.equal(checkProjectPaths({ rawInput }, project).allowed, false, JSON.stringify(rawInput));
  }
  // A Windows drive or UNC path under any key is collected (on macOS it is only a file name, so not refused here)
  assert.deepEqual(pathsNamedBy({ rawInput: { Unknown: 'C:\\Windows\\x', Share: ['\\\\server\\x'] } }), ['C:\\Windows\\x', '\\\\server\\x']);
  // Text is not a path: agy's edit_file puts the replaced text under Target, its new text under Replacement (run 04)
  const edit = { Path: path.join(project, 'notes', 'plan.md'), Target: '/etc/passwd is mentioned here', Replacement: '/etc/hosts', Content: '../../x' };
  assert.deepEqual(checkProjectPaths({ rawInput: edit }, project), { allowed: true, paths: [path.join(fs.realpathSync(project), 'notes', 'plan.md')] });
  assert.deepEqual(pathsNamedBy({ rawInput: { Note: 'a line\nwith /etc in it' } }), [], 'a multi-line string is not a path');

  // Nit 7: ~, $ and % are never expanded or guessed; agy sent `~/.zshrc` as it is, live on 4 December
  for (const named of ['~/.zshrc', '~', '$HOME/.ssh/id_rsa', '%USERPROFILE%\\x']) {
    assert.deepEqual(checkProjectPaths({ rawInput: { Path: named } }, project), { allowed: false, outside: named }, named);
  }
  // A folder named `~notes` inside the project, given relatively, still reads as unexpanded: refused (fails closed)
  assert.equal(checkProjectPaths({ rawInput: { Path: '~notes/a.md' } }, project).allowed, false);

  // Round 2, D: a file: URL is decoded to its path; any other scheme is refused
  assert.equal(checkProjectPaths({ rawInput: { uri: 'file:///etc/hosts' } }, project).allowed, false, 'file:///etc/hosts is outside');
  assert.equal(checkProjectPaths({ rawInput: { uri: `file://${path.join(project, 'notes', 'plan.md')}` } }, project).allowed, true, 'a file: URL inside');
  for (const value of ['https://example.com/x', 'vscode-resource:/x', 'smb://server/share']) {
    assert.equal(checkProjectPaths({ rawInput: { uri: value } }, project).allowed, false, value);
  }
  assert.equal(checkProjectPaths({ rawInput: { Path: 'C:\\x' } }, project).allowed, true, 'a one-letter drive is not a scheme (on macOS a file name)');
  // Path keys only (Ritemark's own tools): words are not read by their look
  assert.deepEqual(pathsNamedBy({ rawInput: { title: '$5k', files: ['a.md'], note: '/x' } }, { pathKeysOnly: true }), ['a.md']);

  // An unreadable folder on the way is refused, not climbed past
  const denied = { realpathSync: () => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); } };
  assert.equal(checkProjectPaths({ rawInput: { Path: 'notes/plan.md' } }, project, denied).allowed, false, 'an error other than missing fails closed');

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
