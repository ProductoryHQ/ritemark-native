/** Run: npx tsx src/welcome/starterPack.test.ts */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { makeTempDir } from '../testing/tempDir';
import { seedProjectSkills, seedStarterPackOnFirstRun } from './starterPack';

const extensionPath = path.join(__dirname, '..', '..');
const starterPack = path.join(extensionPath, 'starter-pack');

async function main(): Promise<void> {
  const descriptions = {
    'transcript-to-memo': 'Turns a meeting transcript in this folder into a short memo with decisions and next steps.',
    'compare-returned-word-file': 'Shows what the client changed in the Word file you sent, paragraph by paragraph.',
    'on-client-word-template': "Puts this document into the client's own Word template, with its styles.",
    'on-powerpoint-template': "Puts a deck onto the client's PowerPoint template.",
    'second-opinion': "Asks another maker's AI to check this document's claims and lists what it doubts.",
  };
  for (const [name, description] of Object.entries(descriptions)) {
    const skill = fs.readFileSync(path.join(starterPack, 'skills', name, 'SKILL.md'), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]+?)\r?\n---\r?\n/.exec(skill);
    assert.ok(frontmatter, `${name} has YAML front matter`);
    assert.deepEqual(yaml.load(frontmatter[1]), { name, description });
    assert.ok(skill.trimEnd().endsWith('Comes with Ritemark in new projects. Edit it freely.'), `${name} has a provenance footer`);
  }

  const project = makeTempDir('rm-project-skills-');
  const skills = path.join(project, '.agents', 'skills');
  const mine = path.join(skills, 'transcript-to-memo');
  fs.mkdirSync(mine, { recursive: true });
  const ownFiles = { 'SKILL.md': Buffer.from('My skill\r\n'), 'notes.bin': Buffer.from([255, 0, 10]) };
  for (const [name, bytes] of Object.entries(ownFiles)) fs.writeFileSync(path.join(mine, name), bytes);
  await seedProjectSkills(extensionPath, project);
  assert.deepEqual(fs.readdirSync(mine).sort(), Object.keys(ownFiles).sort());
  for (const [name, bytes] of Object.entries(ownFiles)) assert.deepEqual(fs.readFileSync(path.join(mine, name)), bytes);
  assert.deepEqual(fs.readdirSync(skills).sort(), Object.keys(descriptions).sort());
  for (const name of Object.keys(descriptions)) {
    if (name === 'transcript-to-memo') continue;
    assert.deepEqual(
      fs.readFileSync(path.join(skills, name, 'SKILL.md')),
      fs.readFileSync(path.join(starterPack, 'skills', name, 'SKILL.md')),
      `${name} is copied into the project`,
    );
  }

  // Never seed through a link: a project whose .agents, or .agents/skills, points somewhere else
  // gets nothing written there (a junction on Windows reads as a link too).
  for (const linked of ['.agents', path.join('.agents', 'skills')]) {
    const outside = makeTempDir('rm-skills-outside-');
    const linkedProject = makeTempDir('rm-project-linked-');
    const link = path.join(linkedProject, linked);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    await seedProjectSkills(extensionPath, linkedProject);
    assert.deepEqual(fs.readdirSync(outside), [], `nothing written through a linked ${linked}`);
  }

  const home = makeTempDir('rm-home-starter-pack-');
  seedStarterPackOnFirstRun(extensionPath, home);
  const claude = path.join(home, '.claude');
  assert.deepEqual(fs.readdirSync(path.join(claude, 'skills')).sort(), [
    'frontmatter-cleanup', 'outline-from-notes', 'skill-creator',
  ]);
  for (const file of [
    'skills/frontmatter-cleanup/SKILL.md',
    'skills/outline-from-notes/SKILL.md',
    'skills/skill-creator/SKILL.md',
    'skills/skill-creator/scripts/run_eval.py',
    'agents/document-reviewer.md',
  ]) {
    assert.deepEqual(fs.readFileSync(path.join(claude, file)), fs.readFileSync(path.join(starterPack, file)));
  }
  assert.ok(fs.existsSync(path.join(home, '.ritemark', 'starter-pack-seeded')));

  console.log('✓ starterPack tests passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
