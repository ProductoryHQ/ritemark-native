/**
 * #744 (Sprint 183, PR 4): a new document or deck takes its title as its file name. New → Text makes "Untitled.md"
 * and New → Deck "Untitled.rtms" (newDocumentLocation.ts, decks/newDeck.ts); once the person has typed the title (a
 * document's first heading, a deck's title slide) the file is renamed after it.
 *
 *  - Only while the file still has the name Ritemark gave it: "Untitled" or "Untitled N" with the type's ending
 *    (`.md`, `.rtms`, an older deck's `.deck.md`). A name the person chose is never changed.
 *  - The new name is the title made safe for a file by the rule a new topic's file uses (`nameSafeForFile`); when
 *    that name is taken it gets " 2", " 3" and on, as New's own names do.
 *  - Links to the old name are not rewritten: when any file in the project already names it, the rename is skipped.
 *  - The rename itself is the host's (newDocumentTitleNameHost.ts), a workspace edit as Documents' own rename, so a
 *    deck's own folder (`<deck>.rtms.files`) follows it (Sprint 178, decks/deckFolderFollow.ts).
 *
 * Pure: no `vscode`, so the test runs the same rules and steps the host uses.
 */

import { blockTitleOf, EMPTY_DECK_TITLE, isBlockSlide, parseDeck, slideDataOf, splitBlockSlide } from './decks/deckFormat';
import { deckPictureFolderName, LEGACY_DECK_EXTENSION, nameSafeForFile } from './decks/deckFileName';

/** The endings Ritemark's New makes an Untitled file with, a document's and a deck's (and an older deck's). */
const UNTITLED_NAME = /^Untitled(?: [1-9][0-9]*)?(\.md|\.rtms|\.deck\.md)$/;

/** The ending of a file that still has the name Ritemark gave it, or null for any other name. */
export function untitledEnding(fileName: string): string | null {
  return UNTITLED_NAME.exec(fileName)?.[1] ?? null;
}

/** A title's Markdown marks taken off: links and pictures to their words, emphasis, code and HTML marks dropped. */
function plainWords(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, target: string, label?: string) => label ?? target)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__|~~|\*|`)/g, '')
    .replace(/(^|\s)_+|_+(?=\s|$)/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A document's first heading (ATX, outside front matter and code blocks), as words; null when it has none. */
function documentTitle(text: string): string | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let index = 0;
  if (/^---[ \t]*$/.test(lines[0] ?? '')) {
    const close = lines.findIndex((line, at) => at > 0 && /^(---|\.\.\.)[ \t]*$/.test(line));
    if (close > 0) index = close + 1;
  }
  let fence: string | null = null;
  for (; index < lines.length; index++) {
    const line = lines[index];
    const fenceMark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (fenceMark && fenceMark[0] === fence[0] && fenceMark.length >= fence.length) fence = null;
      continue;
    }
    if (fenceMark) {
      fence = fenceMark;
      continue;
    }
    const heading = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading) return plainWords(heading[1]) || null;
  }
  return null;
}

/**
 * A deck's title: its title slide's; in a deck of block slides (`deck: 2`, which New → Deck writes once the deck is
 * edited), its first slide's title (`blockTitleOf`). Null when it has none, or while it is still the words a new deck
 * starts with.
 */
function deckTitle(text: string): string | null {
  const slides = parseDeck(text).slides;
  const titleSlide = slides.find(candidate => candidate.kind === 'title');
  let title: unknown;
  if (titleSlide) title = slideDataOf(titleSlide.kind, titleSlide.body).title;
  else if (slides[0] && isBlockSlide(slides[0].kind)) title = blockTitleOf(splitBlockSlide(slides[0].body).markdown);
  const words = typeof title === 'string' ? plainWords(title) : '';
  return words && words !== EMPTY_DECK_TITLE ? words : null;
}

/** The title a file of this ending carries: a deck's title slide, a document's first heading. */
export function titleOf(text: string, ending: string): string | null {
  return ending === '.md' ? documentTitle(text) : deckTitle(text);
}

/** The longest name a title gives, so a long first heading still makes a name every disk takes. */
const MAX_NAME_LENGTH = 80;

/** Names Windows keeps for itself, whatever the ending. */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)$/i;

/**
 * The name a title gives a file, without its ending: `nameSafeForFile`, with control characters as spaces, cut at a
 * word past 80 characters, and no leading dot or trailing dot or space (neither disk keeps those as written). Null
 * when nothing is left, or the name is one Windows keeps.
 */
export function nameFromTitle(title: string): string | null {
  // eslint-disable-next-line no-control-regex
  let name = nameSafeForFile(title.replace(/[\u0000-\u001f\u007f]+/g, ' ')).replace(/\s+/g, ' ');
  if (name.length > MAX_NAME_LENGTH) {
    const cut = name.slice(0, MAX_NAME_LENGTH + 1);
    const space = cut.lastIndexOf(' ');
    name = space > MAX_NAME_LENGTH / 2 ? cut.slice(0, space) : name.slice(0, MAX_NAME_LENGTH);
  }
  name = name.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  if (!name || name === 'Untitled' || WINDOWS_RESERVED.test(name)) return null;
  return name;
}

/** What the rename needs from the disk and the project, passed in so the test runs the host's own steps. */
export interface TitleNameSteps {
  /** Is there a file or folder of this name beside the document. */
  taken(fileName: string): Promise<boolean>;
  /** Does any other file in the project name this one (a link, a picture, a wiki link); true when that can't be known. */
  linked(fileName: string): Promise<boolean>;
  /** Rename the file to this name beside it, as Documents does; false when that was refused. */
  rename(fileName: string): Promise<boolean>;
}

/** Is this name the file itself: on a Mac or Windows disk a name that differs only in case is the same file. */
function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * The free name a title gives: "<name><ending>", then "<name> 2<ending>" and on. A deck's name is taken when a deck of
 * either ending has it, or its own folder's name is (as a new deck's, decks/newDeck.ts).
 */
export async function freeTitleName(name: string, ending: string, current: string, taken: (fileName: string) => Promise<boolean>): Promise<string | null> {
  const isDeck = ending !== '.md';
  for (let index = 1; index < 1000; index++) {
    const stem = index === 1 ? name : `${name} ${index}`;
    const fileName = `${stem}${ending}`;
    if (sameName(fileName, current)) return null;
    const names = isDeck ? [fileName, `${stem}.rtms`, `${stem}${LEGACY_DECK_EXTENSION}`, deckPictureFolderName(fileName)] : [fileName];
    let free = true;
    for (const other of new Set(names)) {
      if (sameName(other, current) || await taken(other)) {
        free = false;
        break;
      }
    }
    if (free) return fileName;
  }
  return null;
}

/**
 * After a save: the file's new name, renamed after its title, or null when it keeps its name (a name the person
 * chose, no title yet, a file that names it, a rename refused).
 */
export async function renameAfterTitle(fileName: string, text: string, steps: TitleNameSteps): Promise<string | null> {
  const ending = untitledEnding(fileName);
  if (!ending) return null;
  const title = titleOf(text, ending);
  const name = title === null ? null : nameFromTitle(title);
  if (!name) return null;
  const target = await freeTitleName(name, ending, fileName, steps.taken);
  if (!target) return null;
  if (await steps.linked(fileName)) return null;
  return (await steps.rename(target)) ? target : null;
}

/**
 * Does this text name the file: its name as written or as a link writes it (`%20` for a space), or a wiki link to
 * it (`[[Untitled]]`, `[[Untitled 2|…]]`). A loose test on purpose: a name that is only maybe a link keeps the file's.
 */
export function namesFile(text: string, fileName: string): boolean {
  if (text.includes(fileName) || text.includes(encodeURI(fileName)) || text.includes(fileName.replace(/ /g, '%20'))) return true;
  const ending = untitledEnding(fileName) ?? '';
  const stem = fileName.slice(0, fileName.length - ending.length);
  const literal = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\[\\[(?:[^\\]|#]*/)?${literal(stem)}(?:${literal(ending)})?(?:[|#][^\\]]*)?\\]\\]`).test(text);
}
