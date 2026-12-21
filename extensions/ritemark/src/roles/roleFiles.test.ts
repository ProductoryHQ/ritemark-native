import { makeTempDir } from '../testing/tempDir';
import { test } from 'node:test';
/** Sprint 186 R1, R3, R4: role files in `.agents/roles/`, their notes and the role context. */
import { commentRoles, listRoleChoices, roleChoice, roleFieldsFrom, rolesListMessage } from './rolesProtocol';
import { mockCloudFiles } from '../testing/cloudFile';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  NOTES_READ_LIMIT,
  ROLE_BODY_LIMIT,
  RoleNameError,
  buildRoleContext,
  isRoleId,
  renameWithRetry,
  listRoles,
  parseRole,
  readNotes,
  readRole,
  roleDir,
  roleIdFromName,
  saveRole,
  serializeRole,
} from './roleFiles';
import { STARTERS } from './starters';
import { isAgentId } from '../runtime/registry';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-roles-'));
const project = (name: string) => {
  const p = path.join(tmp, name);
  fs.mkdirSync(p, { recursive: true });
  return p;
};

try {
  // ── Ids: made from the display name, never a path ──
  assert.equal(roleIdFromName('Writer'), 'writer');
  assert.equal(roleIdFromName('  Grant Writer 2 '), 'grant-writer-2');
  assert.equal(roleIdFromName('Kõne-kirjutaja'), 'kone-kirjutaja');
  assert.equal(roleIdFromName('../../etc'), 'etc');
  assert.equal(roleIdFromName('a/b\\c'), 'a-b-c');
  assert.equal(roleIdFromName('.hidden'), 'hidden');
  assert.equal(roleIdFromName('...'), null);
  assert.equal(roleIdFromName('   '), null);
  assert.equal(roleIdFromName('日本語'), null);
  // The allowlist /^[a-z0-9][a-z0-9_-]{0,63}$/, minus Windows device names (any case).
  for (const bad of ['', '..', '.x', 'a/b', 'a\\b', 'A', '-a', '_a', 'a.b', 'a b', 'a:b', 'x'.repeat(65), 'con', 'prn', 'aux', 'nul', 'com0', 'com1', 'com9', 'lpt0', 'lpt1', 'lpt9', 'conin$', 'conout$', 'clock$', 'com¹']) assert.equal(isRoleId(bad), false, bad);
  for (const ok of ['com', 'com10', 'console', 'nul-writer', 'lpt', 'a-', 'a--b', 'a_b', 'x'.repeat(64)]) assert.equal(isRoleId(ok), true, ok);
  assert.equal(roleIdFromName('CON'), null, 'a Windows device name is no folder');
  assert.equal(roleIdFromName('Aux'), null);
  const p0 = project('ids');
  assert.equal(roleDir(p0, '../x'), null);
  assert.equal(roleDir(p0, 'writer'), path.join(fs.realpathSync(p0) === p0 ? p0 : p0, '.agents', 'roles', 'writer'));

  // ── Save a starter, read it back ──
  const p1 = project('starter');
  const id = saveRole(p1, { ...STARTERS.writer, extra: {} });
  assert.equal(id, 'writer');
  const file = path.join(p1, '.agents', 'roles', 'writer', 'role.md');
  assert.ok(fs.existsSync(file));
  assert.equal(fs.readFileSync(path.join(p1, '.agents', 'roles', 'writer', 'notes.md'), 'utf8'), '', 'an empty notes file beside it (scenario 1)');
  const read = readRole(p1, 'writer');
  assert.ok(read.ok);
  if (read.ok) {
    assert.equal(read.role.name, 'Writer');
    assert.equal(read.role.never, STARTERS.writer.never);
    assert.equal(read.role.body.trim(), STARTERS.writer.body.trim());
    assert.equal(read.role.getsWorkFrom, 'you');
    assert.equal(read.role.signedBy, 'you');
    assert.equal(read.role.serves, undefined, 'new roles have no serves field');
  }

  // Duplicate names: refused, whatever the case.
  assert.throws(() => saveRole(p1, { ...STARTERS.writer, name: 'writer', extra: {} }), RoleNameError);
  assert.throws(() => saveRole(p1, { ...STARTERS.writer, name: '...', extra: {} }), RoleNameError);
  for (const bad of ['../../x', '.hidden', 'a/b', 'a\\b']) assert.throws(() => saveRole(p1, { ...STARTERS.writer, name: bad, extra: {} }), RoleNameError, bad);
  assert.equal(fs.existsSync(path.join(p1, '.agents', 'roles', 'x')), false);

  // ── Hand-written file: read as written, unknown fields kept on save ──
  const p2 = project('hand');
  const dir2 = path.join(p2, '.agents', 'roles', 'grant-writer');
  fs.mkdirSync(dir2, { recursive: true });
  fs.writeFileSync(path.join(dir2, 'role.md'), [
    '---',
    'name: "Grant writer: EU"',
    'serves: " the board "',
    'runsOn:',
    '  runtime: codex',
    '  model: some-model',
    'startsWithSkills: [budget, "tone: formal"]',
    'never: Don\'t say "guaranteed".',
    'colour: teal',
    'reviewedBy:',
    '  - Mari',
    '---',
    '',
    '# Grants',
    '',
    'Write grants.',
    '',
  ].join('\r\n'));
  const hand = readRole(p2, 'grant-writer');
  assert.ok(hand.ok);
  if (hand.ok) {
    assert.equal(hand.role.name, 'Grant writer: EU');
    assert.equal(hand.role.serves, ' the board ');
    assert.deepEqual(hand.role.runsOn, { runtime: 'codex', model: 'some-model' });
    assert.deepEqual(hand.role.startsWithSkills, ['budget', 'tone: formal']);
    assert.equal(hand.role.never, 'Don\'t say "guaranteed".');
    assert.deepEqual(hand.role.extra, { colour: 'teal', reviewedBy: ['Mari'] });
    assert.equal(hand.role.body, '# Grants\n\nWrite grants.\n');
    const context = buildRoleContext(hand.role, readNotes(p2, hand.role.id));
    assert.ok(context.includes(`You are working as "${hand.role.name}", a role on this person's team in Ritemark. The person gives you the work and signs what you make.`));
    assert.doesNotMatch(context, /It serves|the board/);
    // The edit sheet receives the legacy value and sends it back untouched.
    const [listed] = rolesListMessage(p2).roles;
    const fields = roleFieldsFrom({ ...listed, never: 'Keep the original figures.' }, isAgentId);
    assert.ok(fields);
    assert.equal(fields.serves, ' the board ');
    const again = saveRole(p2, { ...hand.role, ...fields });
    assert.equal(again, 'grant-writer');
    const back = readRole(p2, 'grant-writer');
    assert.ok(back.ok);
    if (back.ok) {
      assert.equal(back.role.serves, ' the board ');
      assert.equal(back.role.never, 'Keep the original figures.');
      assert.deepEqual(back.role.extra, { colour: 'teal', reviewedBy: ['Mari'] });
      assert.deepEqual(back.role.startsWithSkills, ['budget', 'tone: formal']);
      assert.equal(back.role.body, '# Grants\n\nWrite grants.\n');
    }
  }
  // An unknown runtime is read as "the chat's AI", not an error.
  const roleWithEffort = (runsOn: string) => parseRole('writer', `---\nname: Writer\nrunsOn:\n  runtime: codex\n${runsOn}---\n`);
  const modelAndEffort = roleWithEffort('  model: some-model\n  effort: xhigh\n');
  const expectedRunsOn = { runtime: 'codex', model: 'some-model', effort: 'xhigh' };
  assert.deepEqual(modelAndEffort.runsOn, expectedRunsOn);
  assert.deepEqual(roleChoice({ ok: true, role: modelAndEffort, modifiedMs: 0 })?.runsOn, expectedRunsOn);
  assert.deepEqual(parseRole('writer', serializeRole(modelAndEffort)).runsOn, expectedRunsOn);
  const fields = { name: 'Writer', runsOn: expectedRunsOn };
  assert.deepEqual(roleFieldsFrom(fields, isAgentId)?.runsOn, expectedRunsOn);
  const manySkills = [...Array.from({ length: 20 }, (_, i) => `skill-${i}`), 'missing-'.padEnd(130, 'x')];
  assert.deepEqual(roleFieldsFrom({ ...fields, startsWithSkills: manySkills }, isAgentId)?.startsWithSkills, manySkills);
  const runtimeAndModel = { runtime: 'codex', model: 'some-model' };
  assert.deepEqual(roleWithEffort('  model: some-model\n  effort: invalid\n').runsOn, runtimeAndModel);
  assert.deepEqual(roleFieldsFrom({ ...fields, runsOn: { ...expectedRunsOn, effort: false } }, isAgentId)?.runsOn, runtimeAndModel);
  assert.deepEqual(roleWithEffort('  model: some-model\n').runsOn, runtimeAndModel);
  assert.deepEqual(roleWithEffort('').runsOn, { runtime: 'codex' });
  assert.doesNotMatch(serializeRole(roleWithEffort('')), /effort:|model:/);

  assert.equal(parseRole('x', '---\nname: X\nrunsOn:\n  runtime: llama\n---\n').runsOn, undefined);
  // Round trip of serialize → parse.
  const rt = parseRole('w', serializeRole({ ...STARTERS.checker, id: 'w', extra: { a: 1 } }));
  assert.equal(rt.name, 'Checker');
  assert.deepEqual(rt.extra, { a: 1 });

  // ── Sprint 193 Track B: takesMessages. Missing or invalid is wake; wake isn't written; wait and off are kept ──
  const takes = (line: string) => parseRole('writer', `---\nname: Writer\n${line}---\n`);
  assert.equal(takes('').takesMessages, undefined, 'missing reads as wake (no field)');
  assert.equal(takes('takesMessages: sometimes\n').takesMessages, undefined, 'invalid reads as wake');
  assert.equal(takes('takesMessages: wake\n').takesMessages, undefined, 'wake is the default');
  assert.deepEqual(takes('takesMessages: sometimes\n').extra, {}, 'an invalid value is not kept as an unknown field');
  for (const value of ['wait', 'off'] as const) {
    const role = takes(`takesMessages: ${value}\n`);
    assert.equal(role.takesMessages, value);
    // js-yaml quotes `off` (a YAML 1.1 boolean) when it writes; a hand-written bare `off` still reads as the word.
    assert.match(serializeRole(role), new RegExp(`^takesMessages: '?${value}'?$`, 'm'));
    assert.equal(parseRole('writer', serializeRole(role)).takesMessages, value, `${value} round-trips`);
  }
  assert.doesNotMatch(serializeRole({ ...takes(''), takesMessages: 'wake' }), /takesMessages/, 'wake is not written');
  assert.doesNotMatch(serializeRole(takes('takesMessages: sometimes\n')), /takesMessages/, 'an invalid value is dropped on save');
  // The sheet's field: a known value is sent on, anything else leaves the saved one.
  assert.equal(roleFieldsFrom({ name: 'Writer', takesMessages: 'off' }, isAgentId)?.takesMessages, 'off');
  assert.equal(roleFieldsFrom({ name: 'Writer', takesMessages: 'wake' }, isAgentId)?.takesMessages, 'wake');
  assert.ok(!('takesMessages' in roleFieldsFrom({ name: 'Writer', takesMessages: 'loud' }, isAgentId)!));
  assert.ok(!('takesMessages' in roleFieldsFrom({ name: 'Writer' }, isAgentId)!));
  {
    const p = project('takes-messages');
    const id = saveRole(p, { ...takes('takesMessages: off\n'), id: undefined });
    assert.equal(rolesListMessage(p).roles.find((r) => r.id === id)?.takesMessages, 'off');
    const saved = readRole(p, id);
    assert.ok(saved.ok);
    // Choosing "Answer on its own" on the sheet writes the file without the field.
    saveRole(p, { ...saved.role, ...roleFieldsFrom({ name: 'Writer', takesMessages: 'wake' }, isAgentId)! });
    assert.doesNotMatch(fs.readFileSync(path.join(p, '.agents', 'roles', id, 'role.md'), 'utf8'), /takesMessages/);
    assert.equal(rolesListMessage(p).roles.find((r) => r.id === id)?.takesMessages, 'wake');
  }

  // ── Broken files: shown with a note, never dropped or deleted ──
  const p3 = project('broken');
  const roles3 = path.join(p3, '.agents', 'roles');
  fs.mkdirSync(path.join(roles3, 'nofm'), { recursive: true });
  fs.writeFileSync(path.join(roles3, 'nofm', 'role.md'), 'just text');
  fs.mkdirSync(path.join(roles3, 'badyaml'), { recursive: true });
  fs.writeFileSync(path.join(roles3, 'badyaml', 'role.md'), '---\nname: [unclosed\n---\n');
  fs.mkdirSync(path.join(roles3, 'nofile'), { recursive: true });
  fs.mkdirSync(path.join(roles3, 'Bad Name'), { recursive: true });
  saveRole(p3, { ...STARTERS.researcher, extra: {} });
  const listed = listRoles(p3);
  assert.deepEqual(listed.map((e) => (e.ok ? e.role.id : `!${e.id}`)), ['!badyaml', '!nofile', '!nofm', 'researcher']);
  for (const e of listed) if (!e.ok) assert.equal(e.reason, "can't read this role file");
  assert.equal(fs.readFileSync(path.join(roles3, 'nofm', 'role.md'), 'utf8'), 'just text', 'never deleted');

  // ── Links out of the project are refused ──
  const outside = project('outside');
  fs.mkdirSync(path.join(outside, 'evil'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'evil', 'role.md'), '---\nname: Evil\n---\n');
  fs.writeFileSync(path.join(outside, 'evil', 'notes.md'), 'secret\n');
  const p4 = project('links');
  fs.mkdirSync(path.join(p4, '.agents', 'roles'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'evil'), path.join(p4, '.agents', 'roles', 'evil'));
  assert.equal(roleDir(p4, 'evil'), null);
  assert.equal(readRole(p4, 'evil').ok, false);
  assert.equal(readNotes(p4, 'evil').count, 0);
  assert.deepEqual(listRoles(p4), [], 'a linked folder is not a directory entry and is skipped');
  assert.throws(() => saveRole(p4, { ...STARTERS.writer, name: 'Evil', extra: {} }), RoleNameError);
  assert.equal(fs.readFileSync(path.join(outside, 'evil', 'role.md'), 'utf8'), '---\nname: Evil\n---\n', 'nothing written outside');
  // The whole roles folder linked outside.
  const p5 = project('rootlink');
  fs.mkdirSync(path.join(p5, '.agents'), { recursive: true });
  fs.symlinkSync(outside, path.join(p5, '.agents', 'roles'));
  assert.deepEqual(listRoles(p5), []);
  assert.throws(() => saveRole(p5, { ...STARTERS.writer, extra: {} }), RoleNameError);
  assert.equal(fs.existsSync(path.join(outside, 'writer')), false);
  // role.md itself a link: not read.
  const p6 = project('filelink');
  fs.mkdirSync(path.join(p6, '.agents', 'roles', 'w'), { recursive: true });
  fs.symlinkSync(path.join(outside, 'evil', 'role.md'), path.join(p6, '.agents', 'roles', 'w', 'role.md'));
  assert.equal(readRole(p6, 'w').ok, false);

  // A dangling link planted as role.md (or notes.md) is replaced, never written through (PR 1250 review).
  const p8 = project('dangling');
  fs.mkdirSync(path.join(p8, '.agents', 'roles', 'writer'), { recursive: true });
  const planted = path.join(outside, 'planted.txt');
  fs.symlinkSync(planted, path.join(p8, '.agents', 'roles', 'writer', 'role.md'));
  assert.throws(() => saveRole(p8, { ...STARTERS.writer, id: 'writer', extra: {} }), RoleNameError, 'a link is not a role file');
  assert.equal(fs.existsSync(planted), false, 'nothing written outside');
  // A new role's folder can't exist before it (refused above), so its notes.md can't be planted; 'wx' covers a race.
  const p9 = project('fresh');
  saveRole(p9, { ...STARTERS.writer, extra: {} });
  assert.deepEqual(fs.readdirSync(path.join(p9, '.agents', 'roles', 'writer')).sort(), ['notes.md', 'role.md'], 'no temp file left behind');

  // Review of #1261: a role can't take an AI's @ word as its id.
  const pAi = project('ainame');
  for (const name of ['Claude', 'ChatGPT', 'Gemini', 'OpenCode', 'codex']) {
    assert.throws(() => saveRole(pAi, { ...STARTERS.writer, name, extra: {} }), new RegExp(`${name} is already the name of an AI here\\. Give the role another name\\.$`), name);
  }
  assert.equal(saveRole(pAi, { ...STARTERS.writer, name: 'Claude Helper', extra: {} }), 'claude-helper');

  // A link anywhere on the way is refused, even one that stays inside the project (lstat walk).
  const p10 = project('agentslink');
  fs.mkdirSync(path.join(p10, 'real', 'roles', 'writer'), { recursive: true });
  fs.symlinkSync(path.join(p10, 'real'), path.join(p10, '.agents'));
  assert.deepEqual(listRoles(p10), []);
  assert.equal(readRole(p10, 'writer').ok, false);
  assert.throws(() => saveRole(p10, { ...STARTERS.writer, extra: {} }), RoleNameError);
  const p11 = project('idlink');
  fs.mkdirSync(path.join(p11, 'elsewhere'), { recursive: true });
  fs.mkdirSync(path.join(p11, '.agents', 'roles'), { recursive: true });
  fs.symlinkSync(path.join(p11, 'elsewhere'), path.join(p11, '.agents', 'roles', 'writer'));
  assert.throws(() => saveRole(p11, { ...STARTERS.writer, id: 'writer', extra: {} }), RoleNameError);
  assert.deepEqual(fs.readdirSync(path.join(p11, 'elsewhere')), [], 'nothing written through the id link');
  // `.agents` as a file is refused too.
  const p12 = project('agentsfile');
  fs.writeFileSync(path.join(p12, '.agents'), '');
  assert.throws(() => saveRole(p12, { ...STARTERS.writer, extra: {} }), RoleNameError);

  // Rename retry: only on Windows, only for EPERM/EBUSY/EACCES, and it gives up.
  const slept: number[] = [];
  const noSleep = (ms: number) => { slept.push(ms); };
  const busy = (code: string, failures: number) => {
    let calls = 0;
    return { rename: () => { calls++; if (calls <= failures) throw Object.assign(new Error(code), { code }); }, calls: () => calls };
  };
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const r = busy(code, 2);
    renameWithRetry('a', 'b', 'win32', r.rename, noSleep);
    assert.equal(r.calls(), 3, `${code} retried on win32`);
  }
  const mac = busy('EBUSY', 1);
  assert.throws(() => renameWithRetry('a', 'b', 'darwin', mac.rename, noSleep));
  assert.equal(mac.calls(), 1, 'no retry off Windows');
  const other = busy('ENOENT', 1);
  assert.throws(() => renameWithRetry('a', 'b', 'win32', other.rename, noSleep));
  assert.equal(other.calls(), 1, 'no retry for other codes');
  const stuck = busy('EBUSY', 99);
  slept.length = 0;
  assert.throws(() => renameWithRetry('a', 'b', 'win32', stuck.rename, noSleep));
  assert.equal(stuck.calls(), 6, 'gives up after five retries');
  assert.deepEqual(slept, [25, 50, 100, 200, 400]);

  // A rename that never works: the save fails and leaves no temp file behind.
  const p13 = project('stuckrename');
  saveRole(p13, { ...STARTERS.writer, extra: {} });
  const stuckSave = busy('EBUSY', 99);
  assert.throws(() => saveRole(p13, { ...STARTERS.writer, id: 'writer', body: 'changed', extra: {} }, { platform: 'win32', rename: stuckSave.rename, sleep: noSleep }));
  assert.deepEqual(fs.readdirSync(path.join(p13, '.agents', 'roles', 'writer')).sort(), ['notes.md', 'role.md'], 'no .role.md.*.tmp left');
  assert.equal(readRole(p13, 'writer').ok && readRole(p13, 'writer').role.body.includes('changed'), false, 'role.md unchanged');

  // The message says why: the folder is a link, not a bad name.
  assert.throws(() => saveRole(p10, { ...STARTERS.writer, extra: {} }), /is a link or a file/);

  // A dangling notes.md link: not read, and a new role never writes through it.
  const p14 = project('notesdangling');
  saveRole(p14, { ...STARTERS.writer, extra: {} });
  const notesTarget = path.join(outside, 'notes-planted.txt');
  fs.rmSync(path.join(p14, '.agents', 'roles', 'writer', 'notes.md'));
  fs.symlinkSync(notesTarget, path.join(p14, '.agents', 'roles', 'writer', 'notes.md'));
  assert.deepEqual(readNotes(p14, 'writer'), { count: 0, text: '', truncated: false });
  saveRole(p14, { ...STARTERS.writer, id: 'writer', extra: {} });
  assert.equal(fs.existsSync(notesTarget), false, 'nothing written through the notes link');

  // roles/remove trashes only what roleDir gives: a linked role folder gives null, so nothing outside is trashed.
  assert.equal(roleDir(p11, 'writer'), null);
  assert.equal(roleDir(p10, 'writer'), null);

  // ── Notes ──
  const p7 = project('notes');
  saveRole(p7, { ...STARTERS.writer, extra: {} });
  assert.deepEqual(readNotes(p7, 'writer'), { count: 0, text: '', truncated: false }, 'an empty file = empty memory');
  fs.rmSync(path.join(p7, '.agents', 'roles', 'writer', 'notes.md'));
  assert.deepEqual(readNotes(p7, 'writer'), { count: 0, text: '', truncated: false }, 'missing file = empty memory');
  const notesFile = path.join(p7, '.agents', 'roles', 'writer', 'notes.md');
  fs.writeFileSync(notesFile, '2026-12-01 Uses "we", not "I".\r\n\r\n2026-12-05 Board prefers short intros.\n');
  const n = readNotes(p7, 'writer');
  assert.equal(n.count, 2);
  assert.equal(n.last, '2026-12-05 Board prefers short intros.');
  assert.equal(n.truncated, false);
  // Over 16 KB: only the last 16 KB, starting at a whole line.
  const line = (i: number) => `2026-12-01 note ${String(i).padStart(5, '0')} ${'x'.repeat(80)}`;
  fs.writeFileSync(notesFile, Array.from({ length: 400 }, (_, i) => line(i)).join('\n') + '\n');
  const big = readNotes(p7, 'writer');
  assert.equal(big.truncated, true);
  assert.ok(Buffer.byteLength(big.text) <= NOTES_READ_LIMIT);
  assert.equal(big.last, line(399));
  assert.ok(big.text.split('\n').every((l) => /^2026-12-01 note \d{5} x+$/.test(l)), 'no cut line');
  // Over 16 KB with no line break in the last 16 KB: kept, not "no notes".
  fs.writeFileSync(notesFile, 'x'.repeat(NOTES_READ_LIMIT + 500));
  const oneLine = readNotes(p7, 'writer');
  assert.equal(oneLine.count, 1);
  assert.equal(oneLine.truncated, true);
  fs.writeFileSync(notesFile, Array.from({ length: 400 }, (_, i) => line(i)).join('\n') + '\n');

  // ── The role context ──
  const writer = readRole(p7, 'writer');
  assert.ok(writer.ok);
  if (writer.ok) {
    const ctx = buildRoleContext(writer.role, n);
    assert.ok(ctx.startsWith('<ritemark-role name="Writer">'));
    assert.ok(ctx.includes(STARTERS.writer.body.split('\n')[0]));
    assert.ok(ctx.includes(`Never: ${STARTERS.writer.never}`));
    assert.ok(ctx.includes('2026-12-05 Board prefers short intros.'));
    assert.ok(!ctx.includes('older notes not read'));
    assert.ok(buildRoleContext(writer.role, big).includes('older notes not read'));
    assert.ok(buildRoleContext(writer.role, { count: 0, text: '', truncated: false }).includes('You have no notes yet.'));
    assert.ok(buildRoleContext({ ...writer.role, startsWithSkills: ['outline', 'voice'] }, n).includes('Begin with these skills where they fit: outline, voice.'));
    assert.ok(buildRoleContext({ ...writer.role, name: 'A "b" <c>' }, n).startsWith('<ritemark-role name="A &quot;b&quot; &lt;c>">'));
    // The instructions are capped like the notes.
    const huge = buildRoleContext({ ...writer.role, body: 'y'.repeat(ROLE_BODY_LIMIT * 3) }, n);
    assert.ok(huge.includes('[The rest of role.md was not read.]'));
    assert.ok(Buffer.byteLength(huge) < ROLE_BODY_LIMIT + 4096);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('roleFiles: ok');

test('online-only roles stay in the team and board lists and reserve their names', t => {
  const root = fs.realpathSync(makeTempDir('cloud-role-'));
  const id = saveRole(root, { ...STARTERS.writer, extra: {} });
  const other = saveRole(root, { ...STARTERS.writer, name: 'Other', extra: {} });
  const file = path.join(root, '.agents', 'roles', id, 'role.md');
  const notes = path.join(path.dirname(file), 'notes.md');
  fs.writeFileSync(notes, 'private notes');
  mockCloudFiles(t, 'darwin', [file, notes]);
  assert.equal(readNotes(root, id, true).text, '');
  const team = rolesListMessage(root);
  assert.equal(team.roles.find(role => role.id === id)?.name, id);
  assert.deepEqual(team.unreadable, []);
  const online = { id, name: id, face: '' };
  assert.deepEqual(listRoleChoices(root).find(role => role.id === id), online, 'the board uses the same role choices');
  assert.deepEqual(commentRoles(root).find(role => role.id === id), online);
  assert.throws(() => saveRole(root, { ...STARTERS.writer, id: other, name: 'WRITER', extra: {} }), /already on the team/);
});

test('the roles list sends the folder skills (as discovery names them) and descriptions on each read', () => {
  const root = makeTempDir('role-skills-');
  const skill = path.join(root, '.agents', 'skills', 'check-figures');
  assert.deepEqual(rolesListMessage(undefined).skills, []);
  assert.deepEqual(rolesListMessage(root).skills, []);
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: Figures\ndescription: Check the figures.\n---\n');
  assert.deepEqual(rolesListMessage(root).skills, [{ name: 'Figures', description: 'Check the figures.' }]);
  // Skills under .claude/skills are the folder's too, listed once per name (the Experience lead, RC3)
  const claudeSkill = path.join(root, '.claude', 'skills', 'house-style');
  fs.mkdirSync(claudeSkill, { recursive: true });
  fs.writeFileSync(path.join(claudeSkill, 'SKILL.md'), '---\ndescription: Apply the house style.\n---\n');
  const twin = path.join(root, '.claude', 'skills', 'figures-twin');
  fs.mkdirSync(twin, { recursive: true });
  fs.writeFileSync(path.join(twin, 'SKILL.md'), '---\nname: Figures\ndescription: The Claude copy.\n---\n');
  assert.deepEqual(rolesListMessage(root).skills.map((s) => s.name), ['Figures', 'house-style']);
  fs.rmSync(skill, { recursive: true });
  fs.rmSync(path.join(root, '.claude'), { recursive: true });
  assert.deepEqual(rolesListMessage(root).skills, []);
});
