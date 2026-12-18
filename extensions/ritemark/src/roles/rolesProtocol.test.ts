/**
 * #1354: a skill added while a role's sheet is open reaches the sheet. The roles list carries the folder's skills,
 * and the folders those skills come from are watched like the roles folder, so the list is sent again.
 * Run: npx tsx src/roles/rolesProtocol.test.ts
 */
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ROLES_LIST_WATCH_GLOBS, rolesListMessage } from './rolesProtocol';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roles-protocol-'));
const addSkill = (base: string, name: string) => {
  const dir = path.join(root, base, 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} help\n---\nBody\n`);
  return path.posix.join(base, 'skills', name, 'SKILL.md');
};
const watched = (relative: string) => ROLES_LIST_WATCH_GLOBS.some((glob) => path.posix.matchesGlob(relative, glob));

try {
  assert.deepEqual(rolesListMessage(root).skills, [], 'no skills yet');

  const codexSkill = addSkill('.agents', 'cite-sources');
  const claudeSkill = addSkill('.claude', 'plain-words');
  assert.deepEqual(rolesListMessage(root).skills.map((s) => s.name), ['cite-sources', 'plain-words'], 'both folders feed the sheet');

  // Every file a role sheet's skill list is read from is watched, so adding or removing it sends roles/list again.
  assert.ok(watched(codexSkill), `${codexSkill} is watched`);
  assert.ok(watched(claudeSkill), `${claudeSkill} is watched`);
  assert.ok(watched('.agents/roles/editor/role.md'), 'roles stay watched');
  assert.ok(!watched('docs/notes.md'), 'other files are not');

  fs.rmSync(path.join(root, '.agents', 'skills', 'cite-sources'), { recursive: true });
  assert.deepEqual(rolesListMessage(root).skills.map((s) => s.name), ['plain-words'], 'a removed skill leaves the list');
  console.log('rolesProtocol: all passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
