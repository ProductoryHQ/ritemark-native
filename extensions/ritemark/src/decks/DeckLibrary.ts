/**
 * The Slide library and the project's decks (Sprint 157, README frames 3 and 4). No `vscode`: the files come in
 * through `DeckFiles`, so the tests drive the same code with a map, and the editor writes through an open document
 * (the user's unsaved changes kept) where there is one.
 *
 * The library is the folder `Slide library` at the project's top, one deck (`.rtms`, or an older `.deck.md`) per topic. A slide taken from it, or
 * from any other deck, is a copy carrying `from: <path>#<id> @<stamp>`. The UI and the AI's tools call the same
 * operations here (README decision 9, dual use).
 */
import { insideDeckFolder, listedDeckFolders } from './deckFolderListing';
import { deckVersionOf, exerciseTagOf, frontMatterField, isBlockSlide, isReadableDeckVersion, newId, parseFrom, slideDataOf, withPartHeading, withTextHandoutMark, withWrittenHandout, writeFrom, writeSlideData, type SlideData } from './deckFormat';
import {
  appendPart, folderOf, insertPartsText, newTopicText, normalizePath, pairedStamp, partText, replaceSlidePart, slideStamp, slideStamps, stampBaselines,
  slidesOfText, type DeckSlideText,
} from './deckLibraryFormat';
import { transferSlide, type DeckPictureFiles } from './deckPictureCopy';
import { BUILT_IN_THEME_PATH, BUILT_IN_THEME_TEXT, pathKey } from './deckTheme';
import { convertedPart, saysBlockDeck, withDeckVersion } from './blocks/convertDeck';
import { agendaOf } from './blocks/slideRenderer';
import type { AgendaEntry } from './blocks/agenda';
import { deckFileName, deckNameOf, isDeckPath, LEGACY_DECK_EXTENSION, nameSafeForFile } from './deckFileName';

export const LIBRARY_FOLDER = 'Slide library';

/** The project's deck files, by project-relative path (`/` separated). */
export interface DeckFiles {
  pictures?: DeckPictureFiles;
  /** Every deck in the project (`.rtms`, and older `.deck.md`). */
  list(options?: { complete?: boolean }): Promise<Array<{ path: string; modified: number; cloudOnly?: boolean }>>;
  /** A file's text (an open document's, unsaved changes included), or null. */
  read(path: string, background?: boolean): Promise<string | null>;
  /** Write a file's text; `create` only when it doesn't exist yet. */
  write(path: string, text: string, options?: { create?: boolean }): Promise<void>;
  /**
   * Sprint 165 PR 4: take away a file a library write made, for its Undo (to the Trash on disk). Without it, a topic a
   * write made has no Undo.
   */
  remove?(path: string): Promise<void>;
  /** Sprint 165 PR 4: is there a folder here; and take away a folder a write made, only while it is empty. */
  folderExists?(path: string): Promise<boolean>;
  removeEmptyFolder?(path: string): Promise<void>;
}

/** A topic is a deck directly in the Slide library folder. */
export function isTopicPath(path: string): boolean {
  return path.startsWith(`${LIBRARY_FOLDER}/`) && !path.slice(LIBRARY_FOLDER.length + 1).includes('/') && isDeckPath(path);
}

/** A deck's name: its file name without `.rtms` (or an older deck's `.deck.md`). */
export function deckName(path: string): string {
  return deckNameOf(path);
}

/**
 * Sprint 172: the topic a name means. A new topic is `Slide library/<name>.rtms`; a topic made before, named so but
 * ending `.deck.md`, keeps its own file (nothing is renamed), so a second one is never made beside it.
 */
async function topicPathFor(files: DeckFiles, topic: string): Promise<string> {
  const name = nameSafeForFile(topic);
  const path = `${LIBRARY_FOLDER}/${deckFileName(name)}`;
  // No name is no topic (a file named only `.rtms` would be a dotfile): the callers say "A topic needs a name."
  if (!name) return `${LIBRARY_FOLDER}/`;
  const legacy = `${LIBRARY_FOLDER}/${name}${LEGACY_DECK_EXTENSION}`;
  if ((await files.read(path)) === null && (await files.read(legacy)) !== null) return legacy;
  return path;
}

export interface SlideSummary {
  index: number;
  id?: string;
  kind: string;
  data: SlideData;
  /** The first words of its handout, for search and the AI. */
  handout: string;
  hasNotes: boolean;
}

export interface DeckSummary {
  path: string;
  name: string;
  topic: boolean;
  theme: string | null;
  /** The deck's look: its slides drawn as cards, or borderless. */
  borderless: boolean;
  modified: number;
  slides: SlideSummary[];
  /** Small details 14: the deck's sections, from all its slides (a search lists only some), for an Agenda's tile; only
   *  when `listDecks` is asked for it (the Slide library view). */
  agenda?: AgendaEntry[];
}

/** What a copy shows under it: where it came from, and whether it or the source changed since. */
export interface SourceState {
  id: string;
  /** The source is a topic of the library (else another deck). */
  library: boolean;
  sourceName: string;
  sourcePath: string;
  /** The copy differs from what it was copied as. */
  changed: boolean;
  /** The source differs from what the copy was copied from. */
  newer: boolean;
  /** The source deck or its slide is gone. */
  missing: boolean;
}

/** A part to put into a deck: its block's kind and body (with its `from:` line and new id), and its handout. */
export interface CopiedPart {
  kind: string;
  body: string;
  handout: string;
}

/** A library write and what the file held before it, so the person's Undo can put it back. */
export interface LibraryWrite {
  /** The copy's new `from:` line. */
  from: string;
  path: string;
  previous: string | null;
  written: string;
}

/**
 * Sprint 165 PR 4: slides copied into a topic in one write (the offer's Add all and Choose…), and what it changed, so one
 * Undo takes it all back: the topic's text before it (null when the write made the topic), and the files it made.
 */
export interface TopicWrite {
  path: string;
  previous: string | null;
  written: string;
  /** How many slides went in. */
  count: number;
  /** Files the write made besides the topic (the built-in theme's, when the project had none), with their text. */
  made: Array<{ path: string; text: string }>;
  /** Folders the write made (`Slide library/Themes`, `Slide library`), the deepest first. */
  madeFolders: string[];
}

/**
 * Where a copy came from, when its `from:` names a deck inside the project. A deck from someone else can carry any
 * `from:`, so a source that isn't a deck (`.rtms` or `.deck.md`) is no source: nothing reads or writes it.
 */
function sourceOf(from: string | undefined): { path: string; id: string; stamp: string | null } | null {
  const source = parseFrom(from);
  if (!source || !isDeckPath(source.path) || normalizePath(source.path) !== source.path) return null;
  return source;
}

function withCopyStamp(part: CopiedPart, folder: string, stamp: string): CopiedPart {
  const data = slideDataOf(part.kind, part.body);
  const source = parseFrom(data.from);
  if (!source) return part;
  const copy = slideStamp(part.kind, data, part.handout, folder);
  if (stamp === copy) return part;
  return { ...part, body: writeSlideData(part.kind, part.body, { ...data, from: writeFrom({ ...source, stamp: pairedStamp(stamp, copy) }) }) };
}

/** What search looks through on a slide: its words and its handout, lower case (the place's search and the AI's). */
export const slideSearchText = (slide: DeckSlideText) => [
  slide.data.title, slide.data.subtitle, slide.kind === 'exercise' ? exerciseTagOf(slide.data) : undefined, ...(slide.data.items ?? []).flatMap(item => [item.heading, item.text]),
  ...(slide.data.rows ?? []).flat(), slide.data.markdown, slide.handout,
].filter(Boolean).join(' ').toLowerCase();

/** The words typed, each of which a slide must have, in any order (the place's search and the AI's `list_decks`). */
export function searchTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * A deck's summary from its text: its look, the slides `shown` (all when left out) and, when asked, its Agenda from all
 * its slides. The listing and the place's index (Sprint 165 PR 3, `librarySearch.ts`) share it.
 */
export function deckSummaryOf(
  file: { path: string; modified: number },
  text: string,
  slides: readonly DeckSlideText[],
  options: { shown?: readonly DeckSlideText[]; agenda?: boolean } = {},
): DeckSummary {
  const frontMatter = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  // Read as the deck view and the Theme menu read it (Sprint 162): its quotes taken off, so the path is the file's.
  const theme = frontMatterField(text.replace(/^\uFEFF/, ''), 'theme')?.trim() || null;
  const borderless = /^look:\s*borderless\s*$/m.test(frontMatter);
  return {
    path: file.path,
    name: deckName(file.path),
    topic: isTopicPath(file.path),
    theme,
    borderless,
    modified: file.modified,
    slides: (options.shown ?? slides).map(slide => ({
      index: slide.index,
      id: slide.data.id,
      kind: slide.kind,
      data: slide.data,
      handout: slide.handout.slice(0, 400),
      hasNotes: slide.notes !== null,
    })),
    ...(options.agenda ? { agenda: agendaOf(slides.map(slide => ({ kind: slide.kind, data: slide.data, number: slide.index + 1 }))) } : {}),
  };
}

/** The listing's order: the library's topics first, by name, then the other decks, newest first. */
export function compareDecks(a: { topic: boolean; name: string; modified: number }, b: { topic: boolean; name: string; modified: number }): number {
  return a.topic === b.topic ? (a.topic ? a.name.localeCompare(b.name) : b.modified - a.modified) : a.topic ? -1 : 1;
}

/**
 * Sprint 159 (PR 2): a deck file this build may change. A deck whose front matter names a later `deck:` version (a
 * newer Ritemark wrote it) opens as a document and is never rewritten in this build's format: the library, the AI's
 * tools and the buttons refuse to write it, as the editor does.
 */
function writableDeckText(path: string, text: string): string {
  if (!isReadableDeckVersion(deckVersionOf(text))) {
    throw new Error(`${deckName(path)} is written in a newer deck format than this Ritemark reads, so it isn't changed.`);
  }
  return text;
}

/**
 * Sprint 161: a deck the host writes a block slide into says `deck: 2` (an older Ritemark then opens it as a document
 * and never rewrites it). Since PR 2 the host's writes convert the parts they write (`convertedPart`), so a deck written
 * before gets the line with its first block slide; its other slides stay as they are, which is legal (a mixed deck).
 */
function asBlockDeck(text: string, kinds: string[]): string {
  if (!kinds.some(isBlockSlide) || saysBlockDeck(deckVersionOf(text))) return text;
  return withDeckVersion(text, 2);
}

export class DeckLibrary {
  /** The project's files (Sprint 165 PR 4: the offer reads the decks and keeps its Not now beside the library). */
  constructor(readonly files: DeckFiles) {}

  /** The project's decks: the library's topics first, then the other decks, newest first; filtered by `query`. */
  async listDecks(options: { where?: 'library' | 'other' | 'all'; query?: string; agenda?: boolean } = {}): Promise<DeckSummary[]> {
    const where = options.where ?? 'all';
    const query = (options.query ?? '').trim().toLowerCase();
    const terms = searchTerms(query);
    const found: DeckSummary[] = [];
    const files = await this.files.list();
    const owned = listedDeckFolders(files.map(file => file.path));
    for (const file of files) {
      if (!isDeckPath(file.path) || insideDeckFolder(file.path, owned)) continue;
      const topic = isTopicPath(file.path);
      if (where === 'library' && !topic) continue;
      if (where === 'other' && topic) continue;
      // Each word typed, as the place's search (Sprint 165 PR 3); the AI's listing also finds a deck by its name.
      const named = query !== '' && deckName(file.path).toLowerCase().includes(query);
      const text = await this.files.read(file.path, true);
      if (text === null) {
        if (file.cloudOnly && (!query || named)) found.push(deckSummaryOf(file, '', [], { agenda: options.agenda }));
        continue;
      }
      const slides = slidesOfText(text);
      const hits = query && !named ? slides.filter(slide => { const text = slideSearchText(slide); return terms.every(term => text.includes(term)); }) : slides;
      if (query && hits.length === 0) continue;
      found.push(deckSummaryOf(file, text, slides, { shown: hits, agenda: options.agenda }));
    }
    return found.sort(compareDecks);
  }

  /**
   * Sprint 162: each of the project's decks' `theme:` value (null for a deck without one), read from its front matter
   * only, for the Theme menu's "N decks". An open deck's unsaved text counts, as everywhere in the library.
   */
  async deckThemes(): Promise<Array<string | null>> {
    return (await this.deckThemeList()).map(deck => deck.theme);
  }

  /**
   * Sprint 162 PR 2: each of the project's decks, by path, with its `theme:` value (null for none): which decks a theme's
   * tab says use it, and which deck it previews. Each deck's text with it (an open deck's unsaved text).
   */
  async deckThemeList(background = true): Promise<Array<{ path: string; theme: string | null; text: string; modified: number }>> {
    return (await this.readDeckThemes(background)).flatMap(deck => deck.text === null ? [] : [{ ...deck, text: deck.text }]);
  }

  private async readDeckThemes(background: boolean, complete = false) {
    const files = await this.files.list({ complete });
    return Promise.all(files.map(async file => {
      const text = await this.files.read(file.path, background);
      return { path: file.path, theme: text === null ? null : frontMatterField(text.replace(/^\uFEFF/, ''), 'theme'), text, modified: file.modified };
    }));
  }

  /** Count both id and path references, including closed decks. A partial count must never authorize deleting a copy. */
  async themeUsers(id: string, themePath: string, except?: string): Promise<number> {
    const files = await this.files.list({ complete: true });
    const key = pathKey(themePath);
    let count = 0;
    for (const file of files) {
      if (file.path === except) continue;
      const text = await this.files.read(file.path);
      if (text === null) throw new Error('The decks using this theme could not all be checked.');
      const named = frontMatterField(text.replace(/^\uFEFF/, ''), 'theme');
      if (named === id || (named && pathKey(named) === key)) count++;
    }
    return count;
  }

  /** Sprint 162 PR 2: a deck's text (an open deck's unsaved text), or null. */
  readDeckText(path: string, background = false): Promise<string | null> {
    return this.files.read(path, background);
  }

  /** A deck's slides as written. */
  async readDeck(path: string): Promise<DeckSlideText[] | null> {
    const text = await this.files.read(path);
    return text === null ? null : slidesOfText(text);
  }

  /**
   * Copies of slides `ids` of `sourcePath`, for the deck at `targetPath` (whose ids are `taken`): each with a new id
   * and the `from:` line, its handout, picture and links rebased into the target's folder, and never its notes.
   */
  async copies(sourcePath: string, ids: string[], targetPath: string, taken: string[]): Promise<CopiedPart[]> {
    const slides = await this.readDeck(sourcePath);
    if (!slides) throw new Error(`No deck at ${sourcePath}.`);
    const used = new Set(taken);
    const sourceFolder = folderOf(sourcePath);
    const targetFolder = folderOf(targetPath);
    const parts: CopiedPart[] = [];
    const selected = ids.map(id => {
      const slide = slides.find(entry => entry.data.id === id);
      if (!slide) throw new Error(`${deckName(sourcePath)} has no slide ${id}.`);
      return { id, slide };
    });
    for (const { id, slide } of selected) {
      const stamp = slideStamp(slide.kind, slide.data, slide.handout, sourceFolder);
      const copyId = newId(used);
      used.add(copyId);
      const data: SlideData = { ...slide.data, id: copyId, from: writeFrom({ path: sourcePath, id, stamp }), kept: undefined };
      const rebased = await transferSlide(writeSlideData(slide.kind, slide.body, data), slide.handout, slide.kind, sourcePath, targetPath, this.files.pictures);
      // Sprint 161 (PR 2): a copy goes in as a block slide; the words its old layout hid are a comment in its handout.
      const part = convertedPart({ kind: slide.kind, body: rebased.body, handout: rebased.handout }, targetFolder);
      parts.push(withCopyStamp(part, targetFolder, stamp));
    }
    return parts;
  }

  /**
   * Insert copies of slides `ids` of `sourcePath` into the deck at `targetPath`, after its slide `after` (a number from
   * 1; 0 is before the first; left out, at the end). When the deck is open, `intoView` puts them in through its view, as
   * one undo step there; otherwise the file is written. Returns the new slides' numbers.
   */
  async insertCopies(
    sourcePath: string,
    ids: string[],
    targetPath: string,
    after: number | undefined,
    intoView?: (parts: CopiedPart[], afterIndex: number) => Promise<boolean>,
  ): Promise<{ first: number; count: number }> {
    if (!isDeckPath(targetPath) || normalizePath(targetPath) !== targetPath) throw new Error(`${targetPath} is no deck in this project.`);
    const read = await this.files.read(targetPath);
    if (read === null) throw new Error(`No deck at ${targetPath}.`);
    const text = writableDeckText(targetPath, read);
    const slides = slidesOfText(text);
    const taken = slides.map(slide => slide.data.id).filter((id): id is string => !!id);
    const parts = await this.copies(sourcePath, ids, targetPath, taken);
    const at = Math.max(0, Math.min(slides.length, after ?? slides.length));
    if (intoView) {
      // An open deck takes them only through its view: its file is never written under the person's typing.
      if (!(await intoView(parts, at - 1))) throw new Error(`${deckName(targetPath)} is open but didn't take the slides. Nothing was inserted; try again.`);
    } else {
      // Making a part writes its heading (16 November), as the deck view does: the copy's handout opens with its heading.
      // A deck written before that gets its other parts' headings and its `handout: text` mark with it, as the view's
      // first edit writes them, so none of its parts goes without the heading it showed.
      const written = parts.map(part => partText(part.kind, part.body, withPartHeading(part.kind, slideDataOf(part.kind, part.body), part.handout)));
      await this.files.write(targetPath, insertPartsText(asBlockDeck(withWrittenHandout(text), parts.map(part => part.kind)), at, written));
    }
    return { first: at + 1, count: parts.length };
  }

  /** What each copy of the deck at `deckPath` shows under it. */
  async sourceStates(deckPath: string, copies: Array<{ id: string; from: string; kind: string; body: string; handout: string }>): Promise<SourceState[]> {
    const folder = folderOf(deckPath);
    const cache = new Map<string, DeckSlideText[] | null>();
    const states: SourceState[] = [];
    for (const copy of copies) {
      const source = sourceOf(copy.from);
      if (!source) continue;
      if (!cache.has(source.path)) cache.set(source.path, await this.readDeck(source.path));
      const slide = cache.get(source.path)?.find(entry => entry.data.id === source.id);
      // A from: line written before 16 November counted the part's heading: either stamp is the slide as it was.
      const copyStamps = slideStamps(copy.kind, slideDataOf(copy.kind, copy.body), copy.handout, folder);
      const sourceStamps = slide ? slideStamps(slide.kind, slide.data, slide.handout, folderOf(source.path)) : null;
      const { sourceStamp, copyStamp } = stampBaselines(source.stamp);
      states.push({
        id: copy.id,
        library: isTopicPath(source.path),
        sourceName: deckName(source.path),
        sourcePath: source.path,
        // A copy that reads as its source, heading aside, is neither changed nor behind (Codex on #750: a heading-only
        // edit under a from: stamp that counted the old heading matched neither stamp).
        changed: copyStamp !== null && !copyStamps.includes(copyStamp) && copyStamps[0] !== sourceStamps?.[0],
        newer: sourceStamps !== null && sourceStamp !== null && !sourceStamps.includes(sourceStamp) && sourceStamps[0] !== copyStamps[0],
        missing: !slide,
      });
    }
    return states;
  }

  /**
   * Update the library: the copy's slide and handout written over its source slide, by id, every other byte of the
   * topic as it was (README decision 3: only this button changes the library). Returns the copy's new `from:`.
   */
  async updateLibrarySlide(deckPath: string, written: CopiedPart): Promise<LibraryWrite> {
    // Sprint 161 (PR 2): the library gets the copy as a block slide, as every write does from now on.
    const copy = convertedPart(written, folderOf(deckPath));
    const data = slideDataOf(copy.kind, copy.body);
    const source = sourceOf(data.from);
    if (!source) throw new Error('This slide is no copy of a deck in this project.');
    const previous = await this.files.read(source.path);
    if (previous === null) throw new Error(`${deckName(source.path)} is no longer there.`);
    writableDeckText(source.path, previous);
    const { body, handout } = await this.asSourcePart(copy, source.id, deckPath, source.path);
    const text = replaceSlidePart(asBlockDeck(previous, [copy.kind]), source.id, partText(copy.kind, body, handout));
    if (text === null) throw new Error(`${deckName(source.path)} no longer has that slide.`);
    await this.files.write(source.path, text);
    const stamp = slideStamp(copy.kind, slideDataOf(copy.kind, body), handout, folderOf(source.path));
    const copyStamp = slideStamp(copy.kind, data, copy.handout, folderOf(deckPath));
    return { from: writeFrom({ ...source, stamp: pairedStamp(stamp, copyStamp) }), path: source.path, previous, written: text };
  }

  /** Use it: the source's slide and handout as a part for the copy (its id kept), with a fresh `from:` stamp. */
  async useSource(deckPath: string, copyBody: string, copyKind: string): Promise<CopiedPart> {
    const data = slideDataOf(copyKind, copyBody);
    const source = sourceOf(data.from);
    if (!source || !data.id) throw new Error('This slide is no copy of a deck in this project.');
    const slides = await this.readDeck(source.path);
    const slide = slides?.find(entry => entry.data.id === source.id);
    if (!slide) throw new Error(`${deckName(source.path)} no longer has that slide.`);
    const stamp = slideStamp(slide.kind, slide.data, slide.handout, folderOf(source.path));
    const next: SlideData = { ...slide.data, id: data.id, from: writeFrom({ path: source.path, id: source.id, stamp }), kept: undefined, skip: data.skip };
    const rebased = await transferSlide(writeSlideData(slide.kind, slide.body, next), slide.handout, slide.kind, source.path, deckPath, this.files.pictures);
    // As a block slide (Sprint 161, PR 2): the deck view takes it in one step, which converts the deck too.
    const part = convertedPart({ kind: slide.kind, body: rebased.body, handout: rebased.handout }, folderOf(deckPath));
    return withCopyStamp(part, folderOf(deckPath), stamp);
  }

  /**
   * Add to library: the slide appended to a topic (made when `topic` names a new one), with a new id there; the
   * built-in theme's file is written first when the project has none. Returns the copy's new `from:`.
   */
  async addToLibrary(deckPath: string, topic: string, given: CopiedPart): Promise<LibraryWrite> {
    // Sprint 161 (PR 2): the library gets the slide as a block slide.
    const copy = convertedPart(given, folderOf(deckPath));
    const path = isTopicPath(topic) ? topic : await topicPathFor(this.files, topic);
    if (!isTopicPath(path)) throw new Error('A topic needs a name.');
    const previous = await this.files.read(path);
    if (previous !== null) writableDeckText(path, previous);
    const taken = previous ? slidesOfText(previous).map(slide => slide.data.id).filter((id): id is string => !!id) : [];
    const id = newId(taken);
    const { body, handout } = await this.asSourcePart(copy, id, deckPath, path);
    const part = partText(copy.kind, body, handout);
    await this.builtInTheme();
    const written = previous === null ? newTopicText(BUILT_IN_THEME_PATH, part, isBlockSlide(copy.kind)) : appendPart(asBlockDeck(previous, [copy.kind]), part);
    await this.files.write(path, written, { create: previous === null });
    const stamp = slideStamp(copy.kind, slideDataOf(copy.kind, body), handout, folderOf(path));
    const copyStamp = slideStamp(copy.kind, slideDataOf(copy.kind, copy.body), copy.handout, folderOf(deckPath));
    return { from: writeFrom({ path, id, stamp: pairedStamp(stamp, copyStamp) }), path, previous, written };
  }

  /**
   * Sprint 165 PR 4 (the offer's Add all and Choose…): copies of `slides` (each a deck's slide, by id) at the end of the
   * topic named `topic`, made when it isn't there, in one write. Each is a copy the way the library's insert makes one
   * (`copies`: a new id, its `from:` line, its handout and prompts, paths rebased, as a block slide), and its part opens
   * with its heading, as a part the library writes into a closed deck does. The decks are never written.
   */
  async addCopiesToTopic(slides: ReadonlyArray<{ path: string; id: string }>, topic: string): Promise<TopicWrite> {
    if (!slides.length) throw new Error('No slide to add.');
    const path = await topicPathFor(this.files, topic);
    if (!isTopicPath(path)) throw new Error('A topic needs a name.');
    const previous = await this.files.read(path);
    if (previous !== null) writableDeckText(path, previous);
    const taken = previous ? slidesOfText(previous).map(slide => slide.data.id).filter((id): id is string => !!id) : [];
    const parts: CopiedPart[] = [];
    // A slide named twice goes in once, and one the topic already has a copy of (its `from:` names it: a second press
    // that crossed the first) not again.
    const named = new Set<string>(previous ? slidesOfText(previous).flatMap(slide => {
      const source = parseFrom(slide.data.from);
      return source ? [`${source.path}#${source.id}`] : [];
    }) : []);
    for (const slide of slides) {
      if (named.has(`${slide.path}#${slide.id}`)) continue;
      named.add(`${slide.path}#${slide.id}`);
      const source = normalizePath(slide.path);
      if (!source || source !== slide.path || !isDeckPath(source)) throw new Error(`${slide.path} is no deck in this project.`);
      if (isTopicPath(source)) throw new Error(`${deckName(source)} is already in the library.`);
      const [part] = await this.copies(source, [slide.id], path, taken);
      const id = slideDataOf(part.kind, part.body).id;
      if (id) taken.push(id);
      parts.push(part);
    }
    if (!parts.length) throw new Error(`${deckName(path)} already has ${slides.length === 1 ? 'this slide' : 'these slides'}.`);
    const written = parts.map(part => partText(part.kind, part.body, withPartHeading(part.kind, slideDataOf(part.kind, part.body), part.handout)));
    const kinds = parts.map(part => part.kind);
    // A topic made here names the built-in theme, whose file is made with it when the project has none; it says
    // `handout: text`, as every deck the library writes a heading into. The folders made for them are noted for Undo.
    const folders = previous === null ? [BUILT_IN_THEME_PATH.slice(0, BUILT_IN_THEME_PATH.lastIndexOf('/')), LIBRARY_FOLDER] : [];
    const missing = this.files.folderExists ? (await Promise.all(folders.map(async folder => ((await this.files.folderExists!(folder)) ? null : folder)))).filter((folder): folder is string => !!folder) : [];
    const made = previous === null ? await this.builtInTheme() : [];
    const text = previous === null
      ? withTextHandoutMark(newTopicText(BUILT_IN_THEME_PATH, written.join('\n\n'), kinds.some(isBlockSlide)))
      : insertPartsText(asBlockDeck(withWrittenHandout(previous), kinds), Number.MAX_SAFE_INTEGER, written);
    try {
      await this.files.write(path, text, { create: previous === null });
    } catch (error) {
      // Nothing went in: the theme file made for it goes again.
      await this.removeMade(made, missing);
      throw error;
    }
    return { path, previous, written: text, count: parts.length, made, madeFolders: missing };
  }

  /**
   * Undo of `addCopiesToTopic`, while nothing changed the topic since: its text before, or no topic when the write made
   * it; a file the write made goes too while it is as written. False when it can't, and then nothing is changed.
   */
  async undoTopicWrite(write: TopicWrite): Promise<boolean> {
    // An open topic holds the text in its own line endings (a Windows file's CRLF): the same text either way.
    const lines = (text: string | null) => text?.replace(/\r\n/g, '\n');
    if (lines(await this.files.read(write.path)) !== lines(write.written)) return false;
    if (write.previous !== null) await this.files.write(write.path, write.previous);
    else if (this.files.remove) await this.files.remove(write.path);
    else return false;
    await this.removeMade(write.made, write.madeFolders);
    return true;
  }

  /** The built-in theme's file, written when the project has none; what was made, for an Undo. */
  private async builtInTheme(): Promise<Array<{ path: string; text: string }>> {
    if ((await this.files.read(BUILT_IN_THEME_PATH)) !== null) return [];
    try {
      await this.files.write(BUILT_IN_THEME_PATH, BUILT_IN_THEME_TEXT, { create: true });
      return [{ path: BUILT_IN_THEME_PATH, text: BUILT_IN_THEME_TEXT }];
    } catch {
      // Made meanwhile: it is there, which is all that is needed (and it isn't this write's to take away).
      return [];
    }
  }

  /**
   * Files a write made, taken away again while each is as it was written and no deck names it in its `theme:` line (a
   * topic made meanwhile may), then the folders it made, while they are empty.
   */
  private async removeMade(made: ReadonlyArray<{ path: string; text: string }>, folders: readonly string[] = []): Promise<void> {
    const decks = made.length ? await this.readDeckThemes(true, true).catch(() => null) : [];
    // With an unchecked deck, any of these themes could still be in use.
    if (!decks || decks.some(deck => deck.text === null)) return;
    const named = new Set(decks.flatMap(deck => deck.theme ? [pathKey(deck.theme)] : []));
    for (const file of made) {
      if (!this.files.remove || named.has(pathKey(file.path)) || (file.path === BUILT_IN_THEME_PATH && named.has('evening'))) continue;
      if ((await this.files.read(file.path)) === file.text) await this.files.remove(file.path).catch(() => undefined);
    }
    for (const folder of folders) await this.files.removeEmptyFolder?.(folder).catch(() => undefined);
  }

  /** The deck's slide `id` as written, for the AI's library tools (they name a slide, the buttons send its text). */
  async slideOf(deckPath: string, id: string): Promise<CopiedPart & { from?: string }> {
    const slide = (await this.readDeck(deckPath))?.find(entry => entry.data.id === id);
    if (!slide) throw new Error(`${deckName(deckPath)} has no slide ${id}. Use read_deck to see its slides' ids.`);
    return { kind: slide.kind, body: slide.body, handout: slide.handout, from: slide.data.from };
  }

  /**
   * The copy's `from:` line in its deck, after a library write (the deck view does this itself for the buttons). An
   * open deck gets it through its view (`viaView`), never as a whole-file write.
   */
  async setFrom(deckPath: string, id: string, from: string, viaView?: (id: string, from: string) => Promise<boolean>): Promise<void> {
    if (viaView) {
      if (!(await viaView(id, from))) throw new Error(`The library is written, but ${deckName(deckPath)} is open and didn't take the slide's new from: line.`);
      return;
    }
    const text = await this.files.read(deckPath);
    const slide = text === null ? undefined : slidesOfText(writableDeckText(deckPath, text)).find(entry => entry.data.id === id);
    if (text === null || !slide) throw new Error(`${deckName(deckPath)} has no slide ${id}.`);
    const body = writeSlideData(slide.kind, slide.body, { ...slide.data, from, kept: undefined });
    // Sprint 161 (PR 2): the part is written as a block slide, its notes and hidden words a comment in its handout.
    const part = convertedPart({ kind: slide.kind, body, handout: slide.handout }, folderOf(deckPath), slide.notes);
    const notes = part.kind === slide.kind ? slide.notes : null;
    const written = replaceSlidePart(asBlockDeck(text, [part.kind]), id, partText(part.kind, part.body, part.handout, notes));
    if (written !== null && written !== text) await this.files.write(deckPath, written);
  }

  /** Restore the previous text when it still matches the write. Create-only pictures stay available. */
  async undoWrite(write: LibraryWrite): Promise<boolean> {
    const now = await this.files.read(write.path);
    if (now !== write.written || write.previous === null) return false;
    await this.files.write(write.path, write.previous);
    return true;
  }

  /** A copy's slide as the library keeps it: the given id, no `from:`, `kept` or `skip`, paths in its folder. */
  private async asSourcePart(copy: CopiedPart, id: string, deckPath: string, sourcePath: string): Promise<{ body: string; handout: string }> {
    const data = slideDataOf(copy.kind, copy.body);
    const body = writeSlideData(copy.kind, copy.body, { ...data, id, from: undefined, kept: undefined, skip: undefined });
    return transferSlide(body, copy.handout, copy.kind, deckPath, sourcePath, this.files.pictures);
  }
}
