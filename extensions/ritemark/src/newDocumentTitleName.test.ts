/**
 * Tests for #744 (Sprint 183, PR 4): a new document or deck still named Untitled takes its title as its file name; a
 * name the person chose is never changed; a taken name gets " 2"; a file another file names keeps its name; a deck's
 * own folder follows it (through Sprint 178's follow, as the host's rename event runs it); no title, no rename.
 *
 * Run: npx tsx src/newDocumentTitleName.test.ts
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as path from 'node:path';
import { followDeckMoves, type DeckFolderFiles } from './decks/deckFolderFollow';
import { folderOf, newTopicText, partText } from './decks/deckLibraryFormat';
import { emptyDeckText } from './decks/newDeck';
import { nameFromTitle, namesFile, renameAfterTitle, titleOf, untitledEnding, type TitleNameSteps } from './newDocumentTitleName';

/** A folder of files by name, the other files' texts for the link check, and the renames asked for. */
function folder(files: Record<string, string> = {}, folders: string[] = []) {
  const content = new Map(Object.entries(files));
  const dirs = new Set(folders);
  const renames: string[] = [];
  const steps = (current: string): TitleNameSteps => ({
    taken: async name => content.has(name) || dirs.has(name) || [...content.keys()].some(file => file.toLowerCase() === name.toLowerCase()),
    linked: async name => [...content].some(([file, text]) => file !== current && namesFile(text, name)),
    rename: async name => {
      renames.push(`${current} -> ${name}`);
      content.set(name, content.get(current) ?? '');
      content.delete(current);
      return true;
    },
  });
  return { content, renames, steps };
}

test('Untitled.md takes its first heading as its name on the first save with a title', async () => {
  const { steps, renames } = folder({ 'Untitled.md': '' });
  assert.equal(await renameAfterTitle('Untitled.md', '# Project plan\n\nThe first week.\n', steps('Untitled.md')), 'Project plan.md');
  assert.deepEqual(renames, ['Untitled.md -> Project plan.md']);
});

test('Untitled 3.md is Ritemark\'s name too, and is renamed', async () => {
  const { steps, renames } = folder({ 'Untitled 3.md': '' });
  assert.equal(await renameAfterTitle('Untitled 3.md', '## Board *meeting* notes\n', steps('Untitled 3.md')), 'Board meeting notes.md');
  assert.deepEqual(renames, ['Untitled 3.md -> Board meeting notes.md']);
});

test('a name the person chose is never changed', async () => {
  for (const name of ['Notes.md', 'Untitled draft.md', 'untitled.md', 'Untitled.markdown', 'Untitled 2 copy.md', 'Untitled.MD', 'Untitled.csv']) {
    const { steps, renames } = folder({ [name]: '' });
    assert.equal(await renameAfterTitle(name, '# Project plan\n', steps(name)), null, name);
    assert.deepEqual(renames, [], name);
  }
});

test('a taken name gets " 2", then " 3"', async () => {
  const one = folder({ 'Untitled.md': '', 'Project plan.md': 'other' });
  assert.equal(await renameAfterTitle('Untitled.md', '# Project plan\n', one.steps('Untitled.md')), 'Project plan 2.md');
  const two = folder({ 'Untitled 2.md': '', 'Project plan.md': 'other', 'project plan 2.md': 'other' });
  assert.equal(await renameAfterTitle('Untitled 2.md', '# Project plan\n', two.steps('Untitled 2.md')), 'Project plan 3.md');
});

test('a file another file links to keeps its name', async () => {
  for (const link of ['See [the plan](Untitled.md).', '![](<../work/Untitled.md>)', 'See [[Untitled]].', 'See [[work/Untitled|the plan]].', '[x](Untitled%202.md)']) {
    const name = link.includes('%20') ? 'Untitled 2.md' : 'Untitled.md';
    const { steps, renames } = folder({ [name]: '', 'Index.md': link });
    assert.equal(await renameAfterTitle(name, '# Project plan\n', steps(name)), null, link);
    assert.deepEqual(renames, [], link);
  }
  // Another Untitled's name is not this one's
  assert.equal(namesFile('[[Untitled 2]] and Untitled 2.md', 'Untitled.md'), false);
  assert.equal(namesFile('[[Untitled.md#Goals]]', 'Untitled.md'), true);
});

test('no title, no rename', async () => {
  const texts = [
    '',
    'Just a first paragraph.\n',
    '```\n# not a heading\n```\n',
    '---\ntitle: Front matter\n---\n\nText.\n',
    '#\n',
    '# **  **\n',
    '# Untitled\n',
    '# CON\n',
    '# conin$\n',
    '# CONOUT$\n',
    '# ...\n',
  ];
  for (const text of texts) {
    const { steps, renames } = folder({ 'Untitled.md': '' });
    assert.equal(await renameAfterTitle('Untitled.md', text, steps('Untitled.md')), null, JSON.stringify(text));
    assert.deepEqual(renames, []);
  }
  // A heading after the front matter and a code block is the title
  assert.equal(titleOf('---\ntags: [a]\n---\n```md\n# no\n```\n\n# Yes [linked](a.md) `code`\n', '.md'), 'Yes linked code');
});

test('the name is the title made safe for a file, by the rule a new topic uses', () => {
  assert.equal(nameFromTitle('Q3: plan / budget?'), 'Q3 plan budget');
  assert.equal(nameFromTitle('  .hidden  '), 'hidden');
  assert.equal(nameFromTitle('Ends with a dot.'), 'Ends with a dot');
  assert.equal(nameFromTitle('Tab\there'), 'Tab here');
  const long = nameFromTitle('word '.repeat(40))!;
  assert.ok(long.length <= 80 && !long.endsWith(' ') && long.startsWith('word word'), long);
});

test('a new deck takes its title slide\'s title; the words it starts with are no title', async () => {
  const empty = emptyDeckText(() => 0.5);
  assert.equal(untitledEnding('Untitled.rtms'), '.rtms');
  assert.equal(untitledEnding('Untitled 4.deck.md'), '.deck.md');
  assert.equal(titleOf(empty, '.rtms'), null);
  const { steps, renames } = folder({ 'Untitled.rtms': empty });
  assert.equal(await renameAfterTitle('Untitled.rtms', empty, steps('Untitled.rtms')), null);
  const titled = empty.replace("title: The deck's title", 'title: Kickoff');
  assert.equal(await renameAfterTitle('Untitled.rtms', titled, steps('Untitled.rtms')), 'Kickoff.rtms');
  assert.deepEqual(renames, ['Untitled.rtms -> Kickoff.rtms']);
  // An older deck keeps its ending
  const legacy = folder({ 'Untitled 2.deck.md': titled });
  assert.equal(await renameAfterTitle('Untitled 2.deck.md', titled, legacy.steps('Untitled 2.deck.md')), 'Kickoff.deck.md');
});

test('a deck of block slides (deck: 2, as New → Deck saves once edited) takes its first slide\'s title', async () => {
  const block = (markdown: string) => newTopicText('themes/x.json', partText('', `---\nid: s1\n---\n${markdown}`, ''), true);
  const titled = block('# Kickoff\n\nThe first words');
  assert.equal(titleOf(titled, '.rtms'), 'Kickoff');
  const { steps, renames } = folder({ 'Untitled.rtms': titled });
  assert.equal(await renameAfterTitle('Untitled.rtms', titled, steps('Untitled.rtms')), 'Kickoff.rtms');
  assert.deepEqual(renames, ['Untitled.rtms -> Kickoff.rtms']);
  // The words a new deck starts with, and a first slide with no heading, are no title
  assert.equal(titleOf(block("# The deck's title"), '.rtms'), null);
  assert.equal(titleOf(block('Only words'), '.rtms'), null);
});

test('a deck\'s name is taken by a deck of either ending, or by its folder\'s name', async () => {
  const titled = emptyDeckText(() => 0.5).replace("title: The deck's title", 'title: Kickoff');
  const byLegacy = folder({ 'Untitled.rtms': titled, 'Kickoff.deck.md': 'old' });
  assert.equal(await renameAfterTitle('Untitled.rtms', titled, byLegacy.steps('Untitled.rtms')), 'Kickoff 2.rtms');
  const byFolder = folder({ 'Untitled.rtms': titled }, ['Kickoff.rtms.files']);
  assert.equal(await renameAfterTitle('Untitled.rtms', titled, byFolder.steps('Untitled.rtms')), 'Kickoff 2.rtms');
});

test('a deck\'s own folder follows its rename, as Documents\' rename carries it (Sprint 178)', async () => {
  const deck = 'work/Untitled.rtms';
  const assets = 'work/Untitled.rtms.files';
  const text = emptyDeckText(() => 0.5).replace("title: The deck's title", 'title: Kickoff\nimage: Untitled.rtms.files/x.png');
  const content = new Map([[deck, text], [assets + '/x.png', 'x']]);
  const folders = new Set([assets]);
  const moved: string[] = [];
  const files: DeckFolderFiles = {
    kind: async file => folders.has(file) ? 'folder' : content.has(file) ? 'file' : undefined,
    listMarkdown: async () => [...content.keys()].filter(file => /\.(md|rtms)$/.test(file)),
    readDeck: async file => content.get(file) ?? Promise.reject(new Error('missing')),
    async *listFolder(dir) {
      for (const file of content.keys()) if (folderOf(file) === dir) yield { name: path.posix.basename(file), kind: 'file' as const };
    },
    readPage: async file => content.get(file) ?? '',
    rename: async (from, to) => {
      folders.delete(from);
      folders.add(to);
      for (const [file, bytes] of [...content]) {
        if (!file.startsWith(from + '/')) continue;
        content.delete(file);
        content.set(to + file.slice(from.length), bytes);
      }
      moved.push(`${from} -> ${to}`);
    },
    trash: async () => assert.fail('nothing goes to the Trash'),
    copy: async () => false,
    notice: message => assert.fail(message),
  };
  const result = await renameAfterTitle('Untitled.rtms', text, {
    taken: async name => content.has(`work/${name}`) || folders.has(`work/${name}`),
    linked: async name => [...content].some(([file, other]) => file !== deck && namesFile(other, name)),
    // The host's workspace edit: the file moves, then the rename event runs the deck's folder follow
    rename: async name => {
      const to = `work/${name}`;
      content.set(to, content.get(deck)!);
      content.delete(deck);
      await followDeckMoves([{ from: deck, to }], [{ from: deck, to }], files);
      return true;
    },
  });
  assert.equal(result, 'Kickoff.rtms');
  assert.deepEqual(moved, ['work/Untitled.rtms.files -> work/Kickoff.rtms.files']);
  assert.ok(content.has('work/Kickoff.rtms.files/x.png'));
});
