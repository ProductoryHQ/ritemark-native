/**
 * Sprint 145 R1 (revised 1 November, #588): blocks, the base and the three-way block merge.
 *
 * Run: npx tsx src/editorSync/merge.test.ts
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareBlocks, findBase, mergeBlocks, replaceBlocks, sameBlocks, splitBlocks, trackRange } from './merge';

const join = (text: string, kind: 'markdown' | 'csv' = 'markdown') => {
  const { blocks, separators } = splitBlocks(text, kind);
  return blocks.map((block, index) => block + separators[index]).join('');
};

test('blocks: paragraphs, a list, a table, a fenced code block and front matter; joined back exactly', () => {
  const text = '---\ntitle: X\n\nnotes: y\n---\n\n# Title\n\nA paragraph\nwrapped.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n\nLast.\n';
  const { blocks } = splitBlocks(text, 'markdown');
  assert.deepEqual(blocks, [
    '---\ntitle: X\n\nnotes: y\n---',
    '# Title',
    'A paragraph\nwrapped.',
    '- one\n- two',
    '| a | b |\n|---|---|\n| 1 | 2 |',
    '```js\nconst a = 1;\n\nconst b = 2;\n```',
    'Last.',
  ]);
  assert.equal(join(text), text);
  assert.equal(join('No trailing newline'), 'No trailing newline');
  assert.equal(join('\n\nLeading blank lines\n'), '\n\nLeading blank lines\n');
  assert.equal(join('a,b\n1,2\n', 'csv'), 'a,b\n1,2\n');
  assert.deepEqual(splitBlocks('a\r\n\r\nb\r\n', 'markdown').blocks, ['a', 'b'], 'CRLF is logical text');
});

const BASE = '# Title\n\nThe second line.\n\nThe third line. Alpha.\n';
const MINE = '# Title\n\nThe second line.\n\nThe third line. Alpha. Bravo.\n';
const THEIRS = '# Title, edited\n\nThe second line.\n\nThe third line. Alpha.\n';

test('S1: the writer\'s block and the person\'s block both land; nothing conflicts', () => {
  const result = mergeBlocks(BASE, MINE, THEIRS, 'markdown');
  assert.equal(result.text, '# Title, edited\n\nThe second line.\n\nThe third line. Alpha. Bravo.\n');
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.takenFromTheirs, 1);
});

test('S56: both changed one block: the person\'s stays and it is a conflict; the writer\'s other block lands', () => {
  const theirs = '# Title\n\nThe second line, shorter.\n\nThe third line, tightened by the writer.\n';
  const result = mergeBlocks(BASE, MINE, theirs, 'markdown');
  assert.equal(result.text, '# Title\n\nThe second line, shorter.\n\nThe third line. Alpha. Bravo.\n');
  assert.deepEqual(result.conflicts, [{ mine: 'The third line. Alpha. Bravo.', theirs: 'The third line, tightened by the writer.', at: 2, length: 1 }]);
});

test('adjacent changes: the person rewrote a block, the writer added one right after it', () => {
  const theirs = '# Title\n\nThe second line.\n\nThe third line. Alpha.\n\nA new paragraph from the writer.\n';
  const result = mergeBlocks(BASE, MINE, theirs, 'markdown');
  assert.equal(result.text, '# Title\n\nThe second line.\n\nThe third line. Alpha. Bravo.\n\nA new paragraph from the writer.\n');
  assert.deepEqual(result.conflicts, []);
});

test('adjacent rewrites by different sides are both taken', () => {
  const mine = '# Title\n\nThe second line.\n\nThe third line, mine.\n';
  const theirs = '# Title\n\nThe second line, theirs.\n\nThe third line. Alpha.\n';
  const result = mergeBlocks(BASE, mine, theirs, 'markdown');
  assert.equal(result.text, '# Title\n\nThe second line, theirs.\n\nThe third line, mine.\n');
  assert.deepEqual(result.conflicts, []);
});

test('inserts at one place from both sides are one place both changed (the same insert once); deletions land', () => {
  const mine = '# Title\n\nMine inserted.\n\nThe second line.\n\nThe third line. Alpha.\n';
  const theirs = '# Title\n\nTheirs inserted.\n\nThe second line.\n';
  const result = mergeBlocks(BASE, mine, theirs, 'markdown');
  assert.equal(result.text, '# Title\n\nMine inserted.\n\nThe second line.\n');
  assert.deepEqual(result.conflicts, [{ mine: 'Mine inserted.', theirs: 'Theirs inserted.', at: 1, length: 1 }]);
  // Review round 2 (#605): the same insert on both sides is taken once.
  const same = mergeBlocks('A\n\nB\n', 'A\n\nX\n\nB\n', 'A\n\nX\n\nB\n', 'markdown');
  assert.equal(same.text, 'A\n\nX\n\nB\n');
  assert.deepEqual(same.conflicts, []);
  // A paragraph the person added and the writer rewrote, merged on an older base, is one place, never two copies.
  const rewritten = mergeBlocks('# T\n\nOne.\n', '# T\n\nOne.\n\nA new paragraph.\n', '# T\n\nOne.\n\nQuite another one.\n', 'markdown');
  assert.equal(rewritten.text, '# T\n\nOne.\n\nA new paragraph.\n');
  assert.deepEqual(rewritten.conflicts, [{ mine: 'A new paragraph.', theirs: 'Quite another one.', at: 2, length: 1 }]);
});

test('the same change on both sides is taken once; a block the person changed and the writer deleted is a conflict', () => {
  const same = mergeBlocks(BASE, THEIRS, THEIRS, 'markdown');
  assert.equal(same.text, THEIRS);
  assert.deepEqual(same.conflicts, []);
  const deleted = mergeBlocks(BASE, MINE, '# Title\n\nThe second line.\n', 'markdown');
  assert.equal(deleted.text, MINE);
  assert.deepEqual(deleted.conflicts, [{ mine: 'The third line. Alpha. Bravo.', theirs: '', at: 2, length: 1 }]);
});

test('S7: CSV rows, front matter and CRLF line endings', () => {
  const csv = mergeBlocks('name,amount\nTea,3\nCoffee,4\n', 'name,amount\nTea,3\nCoffee,4\nCake,5\n', 'name,amount\nTea,3\nCoffee,9\n', 'csv');
  assert.equal(csv.text, 'name,amount\nTea,3\nCoffee,9\nCake,5\n');
  const fm = mergeBlocks(`---\ntitle: Run\n---\n\n${BASE}`, `---\ntitle: Run\n---\n\n${MINE}`, `---\ntitle: Run\n---\n\n${THEIRS}`, 'markdown');
  assert.equal(fm.text, `---\ntitle: Run\n---\n\n# Title, edited\n\nThe second line.\n\nThe third line. Alpha. Bravo.\n`);
  const crlf = mergeBlocks(BASE.replace(/\n/g, '\r\n'), MINE.replace(/\n/g, '\r\n'), THEIRS.replace(/\n/g, '\r\n'), 'markdown', '\r\n');
  assert.equal(crlf.text, '# Title, edited\r\n\r\nThe second line.\r\n\r\nThe third line. Alpha. Bravo.\r\n');
});

test('the base: the save the copy shares most blocks with, the oldest on a tie, none when nothing is shared', () => {
  const saveA = BASE;
  const saveB = '# Title\n\nThe second line.\n\nThe third line. Alpha.\n\nBravo in its own paragraph.\n';
  assert.equal(findBase([saveA, saveB], THEIRS, 'markdown'), 0, 'the save the writer read');
  assert.equal(findBase([saveA, saveA], THEIRS, 'markdown'), 0, 'the oldest of equals');
  assert.equal(findBase([saveA], '# Something else\n\nEntirely rewritten.\n\nNothing in common.\n', 'markdown'), -1, 'no base');
  assert.equal(findBase([saveA], '# Title\n\nThe second line, rewritten.\n\nThe third line, rewritten.\n', 'markdown'), 0, 'one paragraph of three in place is enough');
  // S63: an older base is found when five saves later the writer writes a copy of the second.
  const saves = [1, 2, 3, 4, 5].map(n => `# Title\n\n${Array.from({ length: n }, (_, i) => `Sentence ${i + 1}.`).join('\n\n')}\n`);
  const copyOfSecond = saves[1].replace('# Title', '# Title, edited');
  assert.equal(findBase(saves, copyOfSecond, 'markdown'), 1);
  const merged = mergeBlocks(saves[1], saves[4], copyOfSecond, 'markdown');
  assert.equal(merged.text, saves[4].replace('# Title', '# Title, edited'));
});

// Review round 1 (#605): what the first review found.
test('blocks: whitespace-only lines between blocks stay as written, and a merge keeps the text whole', () => {
  for (const text of ['A\n  \nB\n', 'A\n\t\n\nB', '\n \nA\n\nB\n  \n', '  \n']) {
    assert.equal(join(text), text, JSON.stringify(text));
  }
  assert.deepEqual(splitBlocks('A\n  \nB\n', 'markdown'), { blocks: ['A', 'B'], separators: ['\n  \n', '\n'] });
  const base = '# Title\n\nOne.\n  \nTwo.\n';
  const result = mergeBlocks(base, '# Title\n\nOne.\n  \nTwo. Added.\n', '# Title, by the writer\n\nOne.\n  \nTwo.\n', 'markdown');
  assert.equal(result.text, '# Title, by the writer\n\nOne.\n  \nTwo. Added.\n');
});

test('the base: a writer that rewrote the paragraph the person had just added read the save that added it', () => {
  const before = '# Title\n\nThe second line.\n\nThe third line.\n';
  const added = `${before}\nA brand new paragraph.\n`;
  const theirs = `${before}\nA brand-new paragraph, tightened.\n`;
  assert.equal(findBase([before, added], theirs, 'markdown'), 1, 'its words show it read the newer save');
  const result = mergeBlocks(added, added, theirs, 'markdown');
  assert.equal(result.text, theirs, 'taken as written: no second copy of the paragraph');
  // When the copy carries no word of the newer save's block, the older base stays (S4: the person's words stay).
  const s4 = '# Title\n\nThe second line.\n\nThe third line. The writer\'s own words.\n';
  assert.equal(findBase([before, before.replace('The third line.', 'The third line. Alpha words.')], s4, 'markdown'), 0);
});

test('the same blocks with other blank lines or no final newline are the same text for the import', () => {
  assert.ok(sameBlocks('A\n\nB2\n', 'A\n\n\nB2', 'markdown'));
  assert.ok(sameBlocks('A\n\nB2\n', 'A\n\nB2\n\n', 'markdown'));
  assert.ok(!sameBlocks('A\n\nB2\n', 'A\n\nB3\n', 'markdown'));
});

test('a place both changed is followed through later edits, and replaced by block', () => {
  const before = ['# T', 'Mine.', 'Other.'];
  const place = (range: { at: number; length: number }) => ({ at: range.at, length: range.length });
  assert.deepEqual(place(trackRange(before, ['# T', 'Mine.', 'Other!'], 1, 1)), { at: 1, length: 1 }, 'an edit elsewhere');
  assert.deepEqual(place(trackRange(before, ['New.', '# T', 'Mine.', 'Other.'], 1, 1)), { at: 2, length: 1 }, 'a block added above');
  assert.deepEqual(place(trackRange(before, ['# T', 'Mine, typed on.', 'Other.'], 1, 1)), { at: 1, length: 1 }, 'the person kept typing in it');
  assert.deepEqual(place(trackRange(before, ['# T', 'Other.'], 1, 1)), { at: 1, length: 0 }, 'the person removed it');
  assert.deepEqual(place(trackRange(['# T', 'Other.'], ['# T', 'Other.'], 1, 0)), { at: 1, length: 0 }, 'a removed place stays where it was');
  assert.deepEqual(place(trackRange(['# T', 'Second.'], ['# T', 'Second, typed on.'], 2, 0)), { at: 2, length: 0 }, 'a removed place after a block the person changed stays after it');
  assert.deepEqual(place(trackRange(['# T', 'Mine.', 'Next.'], ['# T', 'Mine, typed on.', 'Next, changed.'], 1, 1)), { at: 1, length: 1 }, 'a neighbour changed too: the place keeps its own block');
  // Review round 3 (#605): a neighbour changed and a block added in one change; a block added after the last one.
  assert.deepEqual(place(trackRange(['A', 'B1', 'C'], ['A', 'B1 more words', 'C edited', 'D new at the end'], 1, 1)), { at: 1, length: 1 });
  assert.deepEqual(place(trackRange(['A', 'P'], ['A', 'P, typed on', 'Q, a new paragraph'], 1, 1)), { at: 1, length: 1 });

  const text = '# T\n\n```\na\n\n\nb\n```\n\nMine.\n\nLast.\n';
  assert.equal(replaceBlocks(text, 'markdown', 2, 1, 'Theirs.'), '# T\n\n```\na\n\n\nb\n```\n\nTheirs.\n\nLast.\n');
  assert.equal(replaceBlocks(text, 'markdown', 2, 1, ''), '# T\n\n```\na\n\n\nb\n```\n\nLast.\n', 'removed: the code block keeps its blank lines');
  assert.equal(replaceBlocks(text, 'markdown', 3, 1, ''), '# T\n\n```\na\n\n\nb\n```\n\nMine.\n', 'the last block removed');
  assert.equal(replaceBlocks(text, 'markdown', 4, 0, 'Theirs.'), '# T\n\n```\na\n\n\nb\n```\n\nMine.\n\nLast.\n\nTheirs.\n', 'added at the end');
  assert.equal(replaceBlocks(text, 'markdown', 2, 0, 'Theirs.'), '# T\n\n```\na\n\n\nb\n```\n\nTheirs.\n\nMine.\n\nLast.\n', 'put back where the person removed it');
  assert.equal(replaceBlocks('a,b\n1,2\n3,4', 'csv', 1, 1, '1,9'), 'a,b\n1,9\n3,4');
});

// Review round 2 (#605).
test('CSV: the final newline ends the last row, and a merge keeps the person\'s', () => {
  assert.deepEqual(splitBlocks('h\n1\n', 'csv'), { blocks: ['h', '1'], separators: ['\n', '\n'] });
  assert.equal(join('a\n\nb\n', 'csv'), 'a\n\nb\n');
  assert.equal(join('h\n1', 'csv'), 'h\n1');
  assert.equal(mergeBlocks('h\n1\n', 'h\n1\n2\n', 'h\n1x', 'csv').text, 'h\n1x\n2\n');
});

test('a removed place stays empty, and what was typed into it since is its gap', () => {
  assert.deepEqual(trackRange(['# T', 'A', 'C'], ['# T', 'A', 'B2', 'C'], 2, 0), { at: 2, length: 0, gapAt: 2, gapLength: 1 }, 'what was typed there is in the gap; the place stays empty');
  assert.deepEqual(trackRange(['# T', 'A', 'C'], ['# T', 'A', 'C'], 2, 0), { at: 2, length: 0, gapAt: 2, gapLength: 0 });
});

// Review round 3 (#605).
test('a rule followed by a blank line is a thematic break, not front matter', () => {
  assert.deepEqual(splitBlocks('---\n\n# T\n\nA\n\n---\n\nB', 'markdown').blocks, ['---', '# T', 'A', '---', 'B']);
  assert.equal(splitBlocks('---\ntitle: X\n---\n\nA\n', 'markdown').blocks[0], '---\ntitle: X\n---');
});

test('an insertion inside a place both changed stays in the person\'s order', () => {
  const result = mergeBlocks('S\n\na\n\nb\n\nc\n\nE\n', 'S\n\na2\n\nb\n\nN\n\nc\n\nE\n', 'S\n\nZ\n\nE\n', 'markdown');
  assert.equal(result.text, 'S\n\na2\n\nb\n\nN\n\nc\n\nE\n');
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual({ at: result.conflicts[0].at, length: result.conflicts[0].length }, { at: 1, length: 4 });
});

// Codex's review of #605 (245f160): a quoted CSV field can hold newlines.
test('CSV: a record with a quoted multiline field is one block, and both changing it is one place both changed', () => {
  assert.deepEqual(splitBlocks('id,text\n1,"alpha\nbeta"\n2,"say ""hi""\nthere"\n', 'csv').blocks,
    ['id,text', '1,"alpha\nbeta"', '2,"say ""hi""\nthere"']);
  assert.equal(join('id,text\n1,"alpha\nbeta"\n', 'csv'), 'id,text\n1,"alpha\nbeta"\n');
  const base = 'id,text\n1,"alpha\nbeta"\n';
  const mine = 'id,text\n1,"alpha2\nbeta"\n';
  const theirs = 'id,text\n1,"alpha\nbeta2"\n';
  const result = mergeBlocks(base, mine, theirs, 'csv');
  assert.equal(result.text, mine, 'never a cell neither side wrote ("alpha2\nbeta2")');
  assert.deepEqual(result.conflicts.map(({ mine: m, theirs: t2 }) => ({ mine: m, theirs: t2 })), [{ mine: '1,"alpha2\nbeta"', theirs: '1,"alpha\nbeta2"' }]);
});

test('two-way comparison preserves each full version and supports mixed choices', () => {
  const mine = '\nShared\n\nMy paragraph\n\nKeep this\n\nMy ending';
  const theirs = '\nShared\n\nTheir paragraph\n\nKeep this\n\nTheir ending\n';
  const compare = compareBlocks(mine, theirs, 'markdown');
  assert.deepEqual(compare.items, [
    { id: 1, mine: 'My paragraph', theirs: 'Their paragraph' },
    { id: 2, mine: 'My ending', theirs: 'Their ending' },
  ]);
  // The file ends as the copy that supplied its last block ends (theirs with a newline, mine without).
  assert.equal(compare.resolve(['keep-mine', 'keep-mine']), mine);
  assert.equal(compare.resolve(['use-theirs', 'use-theirs']), theirs);
  assert.equal(compare.resolve(['use-theirs', 'keep-mine']), mine.replace('My paragraph', 'Their paragraph'));
  assert.equal(compare.resolve(['keep-mine', 'use-theirs']), `${mine.replace('My ending', 'Their ending')}\n`);
});

test('#768: a comparison ends as the copy that supplied the last block, and a block that ended its copy is joined as a paragraph mid-document', () => {
  // Mine ends with a newline, the disk copy without.
  const mineNewline = compareBlocks('A\n\nMine\n', 'A\n\nTheirs', 'markdown');
  assert.equal(mineNewline.resolve(['keep-mine']), 'A\n\nMine\n', 'all mine: my final newline');
  assert.equal(mineNewline.resolve(['use-theirs']), 'A\n\nTheirs', 'their last block: their ending (none)');
  // The reverse: mine without, the disk copy with.
  const diskNewline = compareBlocks('A\n\nMine', 'A\n\nTheirs\n', 'markdown');
  assert.equal(diskNewline.resolve(['keep-mine']), 'A\n\nMine', 'all mine: no final newline, as mine');
  assert.equal(diskNewline.resolve(['use-theirs']), 'A\n\nTheirs\n', 'their last block: their final newline');
  // My last block ("Tail\n") goes mid-document when their extra block follows it: a blank line between, not one newline.
  const tail = compareBlocks('A\n\nTail\n', 'A\n\nOther\n\nMore\n', 'markdown');
  assert.equal(tail.items.length, 1);
  assert.equal(tail.resolve(['keep-mine']), 'A\n\nTail\n');
  const appended = compareBlocks('A\n\nTail\n', 'A\n\nTail\n\nMore\n', 'markdown');
  assert.equal(appended.resolve(['use-theirs']), 'A\n\nTail\n\nMore\n');
  const moved = compareBlocks('A\n\nB\n\nTail\n', 'B\n\nA\n\nTail\n', 'markdown');
  assert.equal(moved.resolve(['use-theirs']), 'B\n\nA\n\nTail\n');
});

test('#768: a moved paragraph is one item: either choice keeps it exactly once, in the chosen place', () => {
  const mine = '# Plan\n\nGoals first.\n\nThe budget.\n\nThe dates.\n';
  const theirs = '# Plan\n\nThe budget.\n\nThe dates.\n\nGoals first.\n';
  const compare = compareBlocks(mine, theirs, 'markdown');
  assert.equal(compare.items.length, 1, 'not "mine, no text" plus "no text, theirs"');
  assert.deepEqual(compare.items[0], {
    id: 1, mine: 'Goals first.', theirs: 'Goals first.', moved: { mineAfter: '# Plan', theirsAfter: 'The dates.' },
  });
  assert.equal(compare.resolve(['keep-mine']), mine, 'Keep mine: where I had it, once');
  assert.equal(compare.resolve(['use-theirs']), theirs, 'Use theirs: where they have it, once');
  // A move next to a real change: each has its own choice, in both orders.
  const mixedMine = 'Moved.\n\nA\n\nMy edit\n';
  const mixedTheirs = 'A\n\nTheir edit\n\nMoved.\n';
  const mixed = compareBlocks(mixedMine, mixedTheirs, 'markdown');
  assert.deepEqual(mixed.items.map(item => !!item.moved), [true, false]);
  const count = (text: string) => text.split('Moved.').length - 1;
  for (const choices of [['keep-mine', 'keep-mine'], ['keep-mine', 'use-theirs'], ['use-theirs', 'keep-mine'], ['use-theirs', 'use-theirs']] as const) {
    assert.equal(count(mixed.resolve(choices)), 1, choices.join(' + '));
  }
  assert.equal(mixed.resolve(['keep-mine', 'use-theirs']), 'Moved.\n\nA\n\nTheir edit\n');
  assert.equal(mixed.resolve(['use-theirs', 'keep-mine']), 'A\n\nMy edit\n\nMoved.\n');
  // A blank block before a moved one is skipped: the anchor is the block the person sees.
  const blank = compareBlocks('\n\nIntro\n\nMoved.\n\nA\n\nB\n', 'Intro\n\nA\n\nB\n\nMoved.\n', 'markdown');
  const movedItem = blank.items.find(item => item.moved);
  assert.ok(movedItem);
  assert.equal(movedItem!.moved!.mineAfter, 'Intro');
  // The same block added twice on their side: only one is the move; the other stays a choice of its own.
  const twice = compareBlocks('X\n\nA\n', 'A\n\nX\n\nX\n', 'markdown');
  assert.equal(twice.items.filter(item => item.moved).length, 1);
  assert.equal(twice.items.length, 2);
});

test('two-way comparison handles inserted and deleted blocks and multiline CSV rows', () => {
  const compare = compareBlocks('First\n\nDeleted\n\nLast\n', 'Inserted\n\nFirst\n\nLast\n', 'markdown');
  assert.deepEqual(compare.items, [
    { id: 1, mine: '', theirs: 'Inserted' },
    { id: 2, mine: 'Deleted', theirs: '' },
  ]);
  assert.equal(compare.resolve(['use-theirs', 'keep-mine']), 'Inserted\n\nFirst\n\nDeleted\n\nLast\n');
  assert.equal(compare.resolve(['keep-mine', 'use-theirs']), 'First\n\nLast\n');
  const insertions = compareBlocks('First\n\nLast\n', 'First\n\nOne\n\nTwo\n\nLast\n', 'markdown');
  assert.deepEqual(insertions.items.map(item => item.theirs), ['One', 'Two']);
  assert.equal(insertions.resolve(['keep-mine', 'use-theirs']), 'First\n\nTwo\n\nLast\n');
  const csv = compareBlocks('id,note\n1,"My\nnote"\n', 'id,note\n1,"Their\nnote"\n', 'csv');
  assert.deepEqual(csv.items, [{ id: 1, mine: '1,"My\nnote"', theirs: '1,"Their\nnote"' }]);
  assert.equal(csv.resolve(['use-theirs']), 'id,note\n1,"Their\nnote"\n');
});
