/** Sprint 194 R1: steps a role books, one file each in `.agents/roles/<id>/steps/`. Run: npx tsx src/roles/roleSteps.test.ts */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  StepError,
  bookStep,
  listRoleSteps,
  localIso,
  parseStep,
  parseWhen,
  saveStep,
  serializeStep,
  stepTimeWords,
} from './roleSteps';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-steps-'));
const project = (name: string) => {
  const p = path.join(tmp, name);
  fs.mkdirSync(path.join(p, '.agents', 'roles', 'writer'), { recursive: true });
  return p;
};
const now = new Date(2026, 11, 16, 10, 0); // Wednesday 16 December 2026, 10:00 local
const refuses = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e: unknown) => e instanceof StepError && re.test(e.message));

try {
  // ── Times: a date means 9:00 local; the calendar is checked ──
  assert.equal(parseWhen('2026-12-18')?.getHours(), 9);
  assert.equal(parseWhen('2026-12-18T14:30')?.getMinutes(), 30);
  assert.equal(parseWhen('2026-02-31'), null);
  assert.equal(parseWhen('2026-12-18T25:00'), null);
  assert.equal(parseWhen('next friday'), null);
  assert.match(localIso(new Date(2026, 11, 18, 9, 0)), /^2026-12-18T09:00:00[+-]\d{2}:\d{2}$/);
  assert.equal(stepTimeWords(new Date(2026, 11, 16, 15, 5), now), 'today at 15:05');
  assert.equal(stepTimeWords(new Date(2026, 11, 17, 9, 0), now), 'tomorrow at 9:00');
  assert.equal(stepTimeWords(new Date(2026, 11, 18, 9, 0), now), 'Friday 9:00');

  // ── Booking writes one file; the refusals of spec R1.4 write none ──
  const p1 = project('book');
  const step = bookStep(p1, { roleId: 'writer', when: '2026-12-18', what: '  Check whether   Northwind replied ', card: 'n12abc', by: 'claude-code' }, { now });
  assert.equal(step.id, '2026-12-18-check-whether-northwind-replied');
  assert.equal(step.what, 'Check whether Northwind replied');
  assert.equal(step.status, 'booked');
  const file = path.join(p1, '.agents', 'roles', 'writer', 'steps', `${step.id}.md`);
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^---\nwhen: '2026-12-18T09:00:00[+-]\d{2}:\d{2}'\ncard: n12abc\nstatus: booked\n/);
  assert.ok(text.endsWith('\n\nCheck whether Northwind replied\n'));

  const stepsDir = path.dirname(file);
  const count = () => fs.readdirSync(stepsDir).length;
  refuses(() => bookStep(p1, { roleId: 'writer', when: '2026-12-15', what: 'x', by: 'codex' }, { now }), /already passed/);
  refuses(() => bookStep(p1, { roleId: 'writer', when: '2026-12-24', what: 'x', by: 'codex' }, { now }), /at most 7 days ahead/);
  refuses(() => bookStep(p1, { roleId: 'writer', when: 'soon', what: 'x', by: 'codex' }, { now }), /Give the time/);
  refuses(() => bookStep(p1, { roleId: 'writer', when: '2026-12-18', what: '   ', by: 'codex' }, { now }), /one sentence/);
  refuses(() => bookStep(p1, { roleId: 'writer', when: '2026-12-18', what: 'x'.repeat(201), by: 'codex' }, { now }), /at most 200/);
  refuses(() => bookStep(p1, { roleId: 'writer', when: '2026-12-19', what: 'Again', card: 'n12abc', by: 'codex' }, { now }), /already has a step booked for Friday 9:00; drop that one first/);
  refuses(() => bookStep(p1, { roleId: 'writer', when: '2026-12-19', what: 'Again', card: 'zzzzzz', by: 'codex' }, { now, cardExists: () => false }), /no card zzzzzz/);
  assert.equal(count(), 1);

  // A closed step frees the card; the same sentence on the same day gets its own file.
  saveStep(p1, { ...step, status: 'done' });
  const again = bookStep(p1, { roleId: 'writer', when: '2026-12-18T15:00', what: 'Check whether Northwind replied', card: 'n12abc', by: 'codex' }, { now });
  assert.equal(again.id, '2026-12-18-check-whether-northwind-replied-2');
  assert.deepEqual(listRoleSteps(p1, 'writer').map((s) => s.status), ['done', 'booked']);

  // A file with the same name that can't be parsed is never overwritten (review of #1336).
  fs.writeFileSync(path.join(stepsDir, '2026-12-19-call-them.md'), 'hand-edited, no frontmatter');
  const beside = bookStep(p1, { roleId: 'writer', when: '2026-12-19', what: 'Call them', by: 'codex' }, { now });
  assert.equal(beside.id, '2026-12-19-call-them-2');
  assert.equal(fs.readFileSync(path.join(stepsDir, '2026-12-19-call-them.md'), 'utf8'), 'hand-edited, no frontmatter');

  // ── Unknown fields survive a save ──
  const parsed = parseStep('writer', 'x', "---\nwhen: '2026-12-18T09:00:00+02:00'\nstatus: booked\nbooked: ''\nby: codex\nmine: keep me\n---\n\nHello\n")!;
  assert.equal(parsed.extra.mine, 'keep me');
  assert.match(serializeStep({ ...parsed, status: 'dropped' }), /mine: keep me/);
  assert.equal(parseStep('writer', 'x', '---\nstatus: booked\n---\nno when'), null);

  // ── Never through a link: a linked steps folder, or a linked role folder ──
  const p2 = project('linked');
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-steps-elsewhere-'));
  fs.symlinkSync(elsewhere, path.join(p2, '.agents', 'roles', 'writer', 'steps'));
  refuses(() => bookStep(p2, { roleId: 'writer', when: '2026-12-18', what: 'x', by: 'codex' }, { now }), /link/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  assert.deepEqual(listRoleSteps(p2, 'writer'), []);

  const p3 = path.join(tmp, 'linked-role');
  fs.mkdirSync(path.join(p3, '.agents', 'roles'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(p3, '.agents', 'roles', 'writer'));
  refuses(() => bookStep(p3, { roleId: 'writer', when: '2026-12-18', what: 'x', by: 'codex' }, { now }), /link/);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  fs.rmSync(elsewhere, { recursive: true, force: true });

  // A step file that is a link is skipped when listing, and replaced, not written through, when saved.
  const p4 = project('linked-file');
  const target = path.join(tmp, 'outside.md');
  fs.writeFileSync(target, 'outside');
  fs.mkdirSync(path.join(p4, '.agents', 'roles', 'writer', 'steps'));
  fs.symlinkSync(target, path.join(p4, '.agents', 'roles', 'writer', 'steps', '2026-12-18-x.md'));
  assert.deepEqual(listRoleSteps(p4, 'writer'), []);
  // A role id that is a path is refused.
  assert.deepEqual(listRoleSteps(p4, '../writer'), []);
  refuses(() => saveStep(p4, { ...step, roleId: 'writer', id: '../escape' }), /date and a short name/);

  console.log('roles/roleSteps: all assertions passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
