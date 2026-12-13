/**
 * The decks README, small details 13 and 14. The Agenda: its list from the deck's section slides (renamed, skipped, none),
 * drawn by the one renderer, with Present's passed and next marks from the slide's own place, and on the page as a
 * static list. The page's print rules: the controls left out, the slide above its part and kept with it, a part kept off
 * two pages where it fits, A4 and Letter alike, the slide alone printing its colours exactly, the address in the footer.
 *
 * Run: npx tsx src/decks/blocks/agenda.test.ts
 */
import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse } from 'node-html-parser';
import { AGENDA_HINT, agendaHtml, agendaMarks, type AgendaEntry } from './agenda';
import { agendaOf, blockCanvasMarkup, blockHasAgenda, blockPicturePaths, blockSlideHtml, blockStepsLabelOf, isSectionSlide } from './slideRenderer';
import { parseDeck, slideDataOf } from '../deckFormat';
import { BUILT_IN_THEME } from '../deckTheme';
import { presentSlidesOf } from '../present/presentSession';
import { wallSlideOf } from '../present/presentProtocol';
import { deckDigest, publicDeck } from '../page/publicDeck';
import { PAGE_CSS, PRINT_CSS, pageHtml, printOrderCss, type PageAssets } from '../page/pageHtml';
import { PAGE_SCRIPT } from '../page/pageScript';
import { deckPreview, PREVIEW_SLIDES } from '../themePreview';
import { agendaEntriesFrom } from '../../../webview/src/components/decks/slide/agendaContext';

const slide = (body: string, kind = '') => ['```slide' + (kind ? ` ${kind}` : ''), body, '```', ''].join('\n');
const DECK = [
  '---', 'deck: 2', '---', '',
  slide('# Welcome'),
  slide('# Today\n\n::: agenda\n:::'),
  slide('---\nsection: true\n---\n1\n\n# Getting started'),
  slide('# Inside the first section'),
  slide('id: v1\nnumber: "2"\ntitle: Writing with an assistant', 'section'),
  slide('---\nsection: true\nskip: true\n---\n3\n\n# Skipped today'),
  slide('2.1\n\n# Numbered, no header'),
  slide('# Back to the agenda\n\n::: {.agenda}\n:::'),
  slide('---\nsection: true\n---\n# Wrap-up'),
].join('\n');

const deckSlides = (text: string) => parseDeck(text).slides.map((block, index) => ({ kind: block.kind, data: slideDataOf(block.kind, block.body), number: index + 1 }));

// ---- The list: the section slides in order, by title, each with its place; a skipped section is left out.
{
  const entries = agendaOf(deckSlides(DECK));
  assert.deepEqual(entries, [
    { title: 'Getting started', number: 3 },
    { title: 'Writing with an assistant', number: 5 },
    { title: 'Numbered, no header', number: 7 },
    { title: 'Wrap-up', number: 9 },
  ]);
  assert.equal(isSectionSlide('points', { title: 'x' }), false);
  assert.equal(isSectionSlide('', { markdown: '# Just a title' }), false, 'a title slide is no section');
  // A section renamed: the agenda follows, with no edit to the agenda's slide.
  const renamed = DECK.replace('# Getting started', '# First steps');
  assert.equal(agendaOf(deckSlides(renamed))[0].title, 'First steps');
  // A section with no title is named by its number.
  assert.deepEqual(agendaOf([{ kind: 'section', data: { number: '4' } }, { kind: '', data: { section: true, markdown: '' } }]), [{ title: 'Section 4', number: 1 }, { title: 'Section', number: 2 }]);
  // A deck with no section slides: an empty list.
  assert.deepEqual(agendaOf(deckSlides(['---', 'deck: 2', '---', '', slide('# Today\n\n::: agenda\n:::'), slide('# More')].join('\n'))), []);
}

// ---- Drawn: numbered, escaped; the editor's quiet line for none; nothing in Present or on the page for none.
{
  const entries = agendaOf(deckSlides(DECK));
  const html = blockSlideHtml('# Today\n\n::: agenda\n:::', { agenda: { entries, hint: false } });
  const list = parse(html).querySelector('.blk-agenda ol')!;
  assert.deepEqual(list.querySelectorAll('li').map(li => li.text), ['1Getting started', '2Writing with an assistant', '3Numbered, no header', '4Wrap-up']);
  assert.ok(agendaHtml({ entries: [{ title: 'Tags <img src=x onerror=1> & "quotes"', number: 2 }], hint: false }).includes('Tags &lt;img src=x onerror=1&gt; &amp; &quot;quotes&quot;'), 'a title is escaped');
  assert.ok(!/is-(passed|next)/.test(html), 'no progress outside Present');
  assert.equal(blockSlideHtml('::: agenda\n:::', { agenda: { entries: [], hint: false } }), '', 'Present and the page: nothing for no sections');
  assert.ok(blockSlideHtml('::: agenda\n:::', { agenda: { entries: [], hint: true } }).includes(AGENDA_HINT), 'the editor: the quiet line');
  assert.equal(AGENDA_HINT, 'Add a section slide to fill the agenda');
  // Words written inside the block (by hand, by an AI) are kept in the file and never drawn.
  assert.ok(!blockSlideHtml('::: agenda\nSECRET\n:::', { agenda: { entries, hint: false } }).includes('SECRET'));
  // Nor is anything in it read: a picture is never asked for or published, a Steps block makes no exercise (review).
  assert.deepEqual(blockPicturePaths('# Today\n\n::: agenda\n![Logo](images/logo.png)\n:::'), []);
  assert.equal(blockStepsLabelOf('# Today\n\n::: agenda\n::: steps\n1. One\n:::\n:::'), null);
  assert.equal(blockHasAgenda('# Today\n\n::: agenda\n:::'), true);
  assert.equal(blockHasAgenda('# Today\n\n```\n::: agenda\n:::\n```'), false, 'in code it is words');
  assert.equal(blockHasAgenda('::: steps\n1. a\n:::'), false);
}

// ---- Present: the sections before the agenda's own slide are passed, the first one from it on is next.
{
  const entries: AgendaEntry[] = [{ title: 'A', number: 3 }, { title: 'B', number: 5 }, { title: 'C', number: 9 }];
  assert.deepEqual(agendaMarks(entries, 2), ['next', null, null], 'the opening agenda: the first section is next');
  assert.deepEqual(agendaMarks(entries, 8), ['passed', 'passed', 'next'], 'between sections: two passed, the third next');
  assert.deepEqual(agendaMarks(entries, 10), ['passed', 'passed', 'passed'], 'after the last: all passed, none next');
  assert.deepEqual(agendaMarks(entries, null), [null, null, null]);
  // On the wall, from the slides it is sent (skipped ones left out), at the agenda slide's own number.
  const shown = presentSlidesOf(DECK).filter(entry => !entry.skip).map(wallSlideOf);
  const wallEntries = agendaOf(shown);
  assert.deepEqual(wallEntries.map(entry => entry.title), ['Getting started', 'Writing with an assistant', 'Numbered, no header', 'Wrap-up']);
  const back = shown.find(entry => entry.title === 'Back to the agenda')!;
  const drawn = parse(blockCanvasMarkup(back.data, { agenda: { entries: wallEntries, hint: false }, at: back.number }));
  assert.deepEqual(drawn.querySelectorAll('.blk-agenda li').map(li => li.getAttribute('class') ?? ''), ['is-passed', 'is-passed', 'is-passed', 'is-next']);
  const today = shown.find(entry => entry.title === 'Today')!;
  const opening = parse(blockCanvasMarkup(today.data, { agenda: { entries: wallEntries, hint: false }, at: today.number }));
  assert.deepEqual(opening.querySelectorAll('.blk-agenda li').map(li => li.getAttribute('class') ?? ''), ['is-next', '', '', '']);
}

// ---- The page: the list as it is (no progress, no hint), and its print rules.
const extension = path.resolve(__dirname, '..', '..', '..');
const assets: PageAssets = {
  slideCss: fs.readFileSync(path.join(extension, 'webview', 'src', 'components', 'decks', 'slide', 'slide.css'), 'utf8'),
  fonts: [],
};
{
  const deck = publicDeck(DECK, { folderName: 'Demo client', deckName: 'Demo day', theme: BUILT_IN_THEME });
  const html = pageHtml(deck, assets, { digest: deckDigest(deck), pictureUrl: () => null });
  const root = parse(html);
  assert.match(html, /--ground:radial-gradient\(120% 95% at 88% 8%, /, 'Evening supplies the wall glow');
  const agendas = root.querySelectorAll('.layer .blk-agenda');
  assert.equal(agendas.length, 2, 'both agenda slides draw the list');
  assert.deepEqual(agendas[0].querySelectorAll('.blk-agenda-t').map(title => title.text), ['Getting started', 'Writing with an assistant', 'Numbered, no header', 'Wrap-up']);
  assert.ok(!/class="is-(passed|next)"/.test(html), 'static on the page');
  assert.ok(!html.includes('Skipped today'), 'a skipped section is not on the page');
  const none = publicDeck(['---', 'deck: 2', '---', '', slide('# Today\n\n::: agenda\n:::')].join('\n'), { folderName: 'Demo', deckName: 'Demo', theme: BUILT_IN_THEME });
  const noneHtml = pageHtml(none, assets, { digest: deckDigest(none), pictureUrl: () => null });
  assert.ok(!noneHtml.includes(AGENDA_HINT) && !parse(noneHtml).querySelector('.blk-agenda'), 'no sections: nothing on the page');

  // The print rules come after the page's and the slide's own, so they win.
  const style = root.querySelector('style')!.text;
  assert.ok(style.indexOf(PRINT_CSS.trim()) > style.indexOf('.deck-sl.is-blocks .blk-flow'), 'print after the slide CSS');
  // The page's sections (slides 3, 5, 7 and 9 of the deck's ten; the skipped one is not on the page) print as bands.
  const sectionPlaces = new Set([2, 4, 5, 7]);
  assert.ok(style.includes(printOrderCss(deck.slides.length, sectionPlaces)), 'the page prints its sections as bands');
  assert.equal(root.querySelector('#t3')!.getAttribute('class'), 'part sect', 'the band the section prints as is the page\'s own');
  assert.equal(root.querySelector('#t3 .eyebrow')!.text, 'Section 1');
  // The address in the handout's footer: an element the script fills as text, never shown on screen.
  const foot = root.querySelector('.foot')!;
  assert.ok(foot.querySelector('#paddr'), 'the address sits in the footer');
  assert.equal(root.querySelector('#paddr')!.text, '', 'written by the script, not by the page');
  assert.match(PAGE_SCRIPT, /addr\.textContent = window\.location\.origin \+ window\.location\.pathname/);
  assert.match(PAGE_SCRIPT, /\/\^https\?:\$\/\.test\(window\.location\.protocol\)/, 'only a page on the web gives its address');
}
{
  const print = PRINT_CSS.slice(PRINT_CSS.indexOf('@media print'));
  const rule = (selector: string) => {
    const at = print.indexOf(`\n  ${selector} {`);
    assert.ok(at >= 0, `a print rule for ${selector}`);
    return print.slice(at, print.indexOf('}', at));
  };
  assert.match(PRINT_CSS, /^\s*\.paddr, \.foot\.addr-only \{ display: none; \}/, 'the address never on screen');
  assert.ok(print.includes('.foot.addr-only:has(> .paddr:empty) { display: none; }'), 'no empty footer in print (a page opened from disk, with no client or title)');
  // No bar, no Contents, no arrows, no Copy, no Open in links.
  for (const control of ['.line', '.toc', '.prog', '.copy', '.prompt .open', '.cb-tools']) assert.ok(rule('.ground, .line, .prog, .toc, .toast, .zoom, .restart, .sclose, .copy, .prompt .open, .cb-tools, .empty').includes('display: none !important') && print.includes(control), control);
  // Each slide stays with its part; a part is kept off two pages where it fits.
  assert.match(rule('.layer'), /break-inside: avoid; break-after: avoid;/);
  assert.match(rule('.part'), /break-inside: avoid/);
  assert.match(rule('.prompt, .prompt.ai'), /break-inside: avoid/);
  assert.match(rule('.prompt pre, .prompt.ai pre'), /border: 1px solid/, 'a prompt keeps its box as a line');
  assert.match(rule('.tw, .tw.is-scrollable-left, .tw.is-scrollable-right'), /overflow: visible; -webkit-mask: none; mask: none;/, 'a table prints whole, without its edge fade');
  // The slide alone prints its colours exactly.
  assert.equal(PRINT_CSS.match(/print-color-adjust: exact/g)?.length, 2, 'once, with its -webkit- twin');
  assert.match(rule('.layer'), /-webkit-print-color-adjust: exact; print-color-adjust: exact;/);
  assert.ok(!/print-color-adjust/.test(PAGE_CSS));
  assert.match(rule('.layer'), /background: var\(--ground\);/, 'the wall ground includes the theme glow');
  assert.ok(!/@page[^}]*size:/.test(PRINT_CSS), 'the reader\'s own paper');
  assert.match(rule('.wrap'), /padding: 0 1px;/, 'equal gutters');
  assert.match(rule('.layer'), /width: 576px; height: 324px; margin: 0 auto 4mm;/, 'the fixed-size fallback is centred');
  assert.match(rule('.layer > .deck-slide'), /width: 576px; height: 324px;/);
  assert.match(rule('.layer .deck-sl'), /zoom: 0\.6; width: 960px; height: 540px;/);
  const fullWidth = /@supports \(zoom: calc\(1px \/ 1px\)\) \{([\s\S]*?)\n  \}/.exec(print);
  assert.ok(fullWidth, 'full-width sizing requires CSS length division');
  assert.doesNotMatch(print.replace(fullWidth[0], ''), /zoom:\s*calc\([^;{}]*\//, 'zoom outside the feature query uses no division');
  assert.match(fullWidth[1], /\.layer \{ width: 100%; height: auto; aspect-ratio: 16 \/ 9; \}/);
  assert.match(fullWidth[1], /\.layer > \.deck-slide \{ width: 100%; height: 100%; container-type: inline-size; \}/);
  assert.match(fullWidth[1], /\.layer \.deck-sl \{ zoom: calc\(100cqw \/ 960px\); \}/);
  // The order: slide n, then part n.
  assert.equal(printOrderCss(2), '@media print{.pre{order:0}#s1{order:1}#t1{order:2}#s2{order:3}#t2{order:4}}');
  assert.equal(printOrderCss(0), '');
  // A section (18 November): its slide is left out and its part starts a page, as its band; the next part follows it.
  assert.equal(printOrderCss(3, new Set([1])), '@media print{.pre{order:0}#s1{order:1}#t1{order:2}#s2{display:none!important}#t2{order:4;break-before:page;page-break-before:always}#s3{order:5}#t3{order:6}}');
  assert.match(rule('.sect'), /break-after: avoid;/, 'no page holds a section alone');
  assert.match(rule('.sect'), /background: none;/, 'its band in the page\'s section style, printable');
}

// ---- 18 November (the smoke run): a theme's preview draws its Agenda slide with the deck's list, not its title alone.
// The six slides are some of the deck's, so the list comes with them from every section slide the room sees.
{
  const preview = deckPreview('Training.deck.md', DECK);
  assert.ok(preview.slides.length <= PREVIEW_SLIDES);
  const shownAgenda = preview.slides.find(entry => blockHasAgenda(entry.data.markdown ?? ''));
  assert.ok(shownAgenda, 'the Agenda slide is among the six');
  assert.deepEqual(preview.agenda.map(entry => entry.title), ['Getting started', 'Writing with an assistant', 'Numbered, no header', 'Wrap-up'], 'the whole deck\'s sections, not only the six\'s; the skipped one left out');
  const six = new Set(preview.slides.map(entry => entry.number));
  assert.ok(preview.agenda.some(entry => !six.has(entry.number)), 'a section outside the six is listed too');
  assert.deepEqual(preview.agenda, agendaOf(presentSlidesOf(DECK).filter(entry => !entry.skip).map(wallSlideOf)), 'the wall\'s list');
  const html = parse(blockCanvasMarkup(shownAgenda!.data, { width: 480, agenda: { entries: preview.agenda, hint: false } }));
  assert.equal(html.querySelectorAll('.blk-agenda li').length, 4, 'the preview\'s Agenda lists the four sections');
  // What the webview takes from the host: the list as sent, anything malformed dropped.
  assert.deepEqual(agendaEntriesFrom(JSON.parse(JSON.stringify(preview.agenda))), preview.agenda);
  assert.deepEqual(agendaEntriesFrom([{ title: 'A', number: 2 }, { title: 3, number: 1 }, { title: 'B', number: 0 }, null, { title: 'C', number: 1.5 }]), [{ title: 'A', number: 2 }]);
  assert.deepEqual(agendaEntriesFrom('nope'), []);
}

// ---- Every view that draws a deck's slides gives the Agenda its list: each file that renders `<SlideCanvas` provides
// the AgendaContext itself, or is drawn only inside the deck view's provider (named here, each checked by its parent).
{
  const web = path.join(__dirname, '../../../webview/src/components/decks');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) files.push(full);
    }
  };
  walk(web);
  const insideDeckView = new Set(['Stage.tsx', 'SlideStrip.tsx', 'DeckPublish.tsx', 'TransitionPreview.tsx', 'NewThemeSheet.tsx']);
  const drawing = files.filter(file => /<SlideCanvas\b/.test(fs.readFileSync(file, 'utf8')) && !file.endsWith(`${path.sep}SlideCanvas.tsx`));
  assert.ok(drawing.length >= 10, `found the slide drawers (${drawing.length})`);
  for (const file of drawing) {
    const name = path.basename(file);
    if (insideDeckView.has(name)) continue;
    // Each <SlideCanvas sits inside one of the file's providers, between its opening and its closing tag.
    const text = fs.readFileSync(file, 'utf8');
    const spans = [...text.matchAll(/<AgendaContext\.Provider\b/g)].map(open => [open.index!, text.indexOf('</AgendaContext.Provider>', open.index)] as const);
    assert.ok(spans.length > 0, `${name} gives its Agenda slides the deck's list`);
    const inside = (at: number) => spans.some(([from, to]) => from < at && at < to);
    for (const canvas of text.matchAll(/<SlideCanvas\b/g)) {
      if (inside(canvas.index!)) continue;
      // Drawn by a local helper (the wall's `layer`, the presenter view's `canvas`): every call of it is inside.
      const helper = [...text.slice(0, canvas.index).matchAll(/const (\w+) = \(/g)].pop()?.[1];
      assert.ok(helper, `${name}: the SlideCanvas at ${canvas.index} is inside the provider`);
      const calls = [...text.matchAll(new RegExp(`\\b${helper}\\(`, 'g'))].filter(call => text.slice(call.index! - 6, call.index!) !== 'const ');
      assert.ok(calls.length > 0 && calls.every(call => inside(call.index!)), `${name}: ${helper}() draws its SlideCanvas only inside the provider`);
    }
  }
  // The named ones are drawn by the deck view (or its Theme menu), under its provider.
  const deckView = fs.readFileSync(path.join(web, 'DeckView.tsx'), 'utf8');
  assert.match(deckView, /<AgendaContext\.Provider value=\{agendaDrawing\}>/);
  for (const name of ['Stage', 'SlideStrip', 'DeckPublish', 'TransitionPreview', 'ThemeMenu']) assert.match(deckView, new RegExp(`<${name}\\b`), `${name} is drawn in the deck view`);
  assert.match(fs.readFileSync(path.join(web, 'ThemeMenu.tsx'), 'utf8'), /<NewThemeSheet\b/);
  const library = fs.readFileSync(path.join(web, 'library', 'SlideLibraryPanel.tsx'), 'utf8');
  assert.match(library, /<LibraryThumbnail[^>]*agenda=\{agendaOfDeck\.get\(deck\.path\) \?\? null\}/);
}

console.log('agenda and print: passed');
