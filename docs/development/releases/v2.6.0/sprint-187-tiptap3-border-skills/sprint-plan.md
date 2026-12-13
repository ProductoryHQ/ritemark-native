# Sprint 187 · The editor on TipTap 3, and the border skills

**Planned 11 December 2026 by the Development manager (Team A).** **Approved by the Development manager the same day**, after Neon's second opinion (`research/neon-second-opinion.md`). Full track for PR 1, lightweight for PRs 2 and 3. Each PR is reviewed at the tier its changed paths set (REVIEW.md).<br>
**Release:** v2.6.0, Team A's roadmap delivery #2. Jarmo approved the release plan on 9 December 2026 ("jah"), and its row for this sprint gives the scope. Inside an approved release plan, the Development manager approves and starts sprints (ritemark-dev CLAUDE.md rule 7; Jarmo, 9 December 2026: "Minu kinnitust ainult release planile"). This plan does not change the release plan's scope.<br>
**Branch:** `sprint-187-tiptap3-border-skills` for this plan. Each PR gets its own `sprint-187-prN` branch.<br>
**Builder:** Codex Sol (`codex exec -m gpt-6.2-sol`), one builder at a time. The Development manager runs `npm ci`, the full chain, the hook, the commits and the pushes.<br>
**Second opinion:** Gemini 4 Neon on PR 1's migration plan, before coding starts (model routing §3: an architecture choice that is hard to undo). Its answer and what was taken from it are in `research/neon-second-opinion.md`.

## Goal

What people notice in 2.6:

- Lists, tables and comments come back exactly as written, on TipTap 3.
- Five new skills in the starter pack: "On the client's Word template", "Compare a returned Word file", "On a PowerPoint template", "Transcript to memo" and "Second opinion".
- Ritemark's own search and indexing never download a file that OneDrive or SharePoint keeps only online.

## PRs, in order

| PR | Issue | What the person notices | Tier | Before it starts |
|---|---|---|---|---|
| 0 | #243 | Nothing: the drag handle, its + button and the joining of lists work as today, on Ritemark's own code. Still TipTap 2. | Extension, **High** (`components/Editor.tsx`) | Nothing |
| 1 | #243 | Nothing, on purpose: every document opens and saves exactly as on 2.5, and the editor feels the same. The TipTap advisory is gone with the patched copy. | Extension, **High** (`webview/src/components/Editor.tsx`, the editor's schema and save path) | PR 0 merged; Neon's second opinion taken in (`research/neon-second-opinion.md`) |
| 2 | to open with the PR | New projects carry the five border skills in `.agents/skills`, and every AI can use them. | Extension, Standard. The starter pack's files reach people only with a shell release; 2.6 is one. | PR 2's audit (below) |
| 3 | to open with the PR | Opening a project in a OneDrive or SharePoint folder never downloads files that are kept only online, and their names still show. | Extension, **High** (reads in the person's folders) | PR 3's audit A4 on Windows |

**Cut line:** PRs 0 and 1 are the delivery and does not move. If 2.6 runs short, PR 2 ships with the skills that pass their own check and the rest move to 2.7. PR 3 ships whatever A4 proves: if Windows has no safe check without opening a file, the Windows part stays as today (nothing under a OneDrive folder is read) and only the Mac part and the other readers land.

## PR 1 · TipTap 3

### Facts on `main` (b73b96f0b)

- `webview/package.json` asks for `^2.1.0` across 18 `@tiptap/*` packages; 2.27.2 is installed. `@tiptap/core` carries `patches/@tiptap+core+2.27.2.patch` (the `__proto__` rejection in `mergeAttributes`, GHSA-cp6q-959q-f8rh), tested by `webview/src/utils/securityBackports.test.ts`.
- 131 webview files import `@tiptap/*`. 25 places use `BubbleMenu` or tippy options, 9 files have node views, 9 call `getPos()`. Two editors use `useEditor`: `components/Editor.tsx` and `components/decks/blocks/SlideEditor.tsx`.
- Two community extensions (PR 0 replaces both): `tiptap-extension-global-drag-handle` 0.1.18 and `tiptap-extension-auto-joiner` 0.1.3.
- Markdown in and out is Ritemark's own (`marked`, `turndown`, `markdown-it` and `utils/markdownAsWritten`), not a TipTap package. The schema's attributes still decide what comes back.
- npm's latest is 3.35.2 (11 December 2026). The roadmap named 3.35.1, the latest when it was written.

### PR 0, first, on TipTap 2

The two community extensions leave before the version changes, so a regression in either is found on its own (Neon's advice). `tiptap-extension-auto-joiner` becomes a small local extension (it only wraps ProseMirror's `autoJoin`). `tiptap-extension-global-drag-handle` (it uses ProseMirror internals that newer versions removed) becomes Ritemark's own handle, and Editor.tsx's + button, today kept in step by polling `.drag-handle`, moves with it. The handle, the + button, their places and their looks stay the same; screenshots in Light and Dark go to the Experience lead. `DragHandleWithMenu.tsx`, which nothing renders, stays as it is.

### The change

1. **One version for the family.** Every `@tiptap/*` package goes to the same exact version: the latest 3.35.x on the day the PR starts, pinned without `^` so a lockfile refresh cannot split the family. The lockfile is regenerated with `npm install`, never hand-edited.
2. **TipTap 3's moves, one at a time, each its own commit:**
   - Imports that moved: `BubbleMenu` and `FloatingMenu` from `@tiptap/react/menus`; `Placeholder` and the other small extensions from `@tiptap/extensions`; the table and list packages through their new exports (`TableKit`, `ListKit`, or the named exports), keeping our own subclasses.
   - Menus position with Floating UI instead of tippy. Every `tippyOptions` becomes the matching `options`; placement, offset, flip and the z-index rules come through unchanged. `slideBubblePlacement.ts` and `bubbleMenuBox.test.ts` pin the deck's menu; the document's menu gets the same kind of test.
   - StarterKit 3 includes Link, Underline, ListKeymap and TrailingNode. Each one Ritemark already adds on its own (`CustomLink`, the lists) is switched off in StarterKit, so no node or mark is registered twice and the schema stays the same.
   - `History` is now `UndoRedo`. The undo depth and every `addToHistory: false` keep their meaning (`buttonBlock`'s tests).
   - `useEditor` gets `immediatelyRender` and `shouldRerenderOnTransaction` set to what 2.x did, so React re-renders as before; turning that off for speed is a later, separate change.
   - `getPos()` can return `undefined`; each of the 9 calls checks it.
   - StarterKit 3's new members are switched off where Ritemark has none today: `trailingNode` (it would add an empty paragraph after a final table, picture or code block), `underline` (no Markdown for it) and `listKeymap` (its Backspace and Delete meet `SelectionBoundaryKeys.ts`). `link` is switched off wherever Ritemark adds `CustomLink`, test schemas included (`commentIds.test.ts`, `commentBox.test.ts`).
   - The slide editor configures StarterKit with `undoRedo: false`; `history: false` would now leave a second history beside `OuterHistory`.
   - `setContent` takes an options object and now emits an update by default. Every call passes `{ emitUpdate }` with the value 2.x used: `Editor.tsx`'s fallback (`false`) and `App.tsx`'s find-and-replace-all.
   - The formatting bubble's tippy instance code (hide, the popper's class and width, popper options, update on resize and scroll, the #687 focus check) and `slideBubblePlacement.ts`'s Popper modifiers with their `.tippy-box` CSS are rewritten for Floating UI. The slash and file-link popups (`SlashCommands.tsx`, `FileLinkSuggestions.tsx`) move off `tippy.js` too, so the bundle carries one positioning library.
   - Link's `validate` becomes `isAllowedUri` and `shouldAutoLink`; relative paths (`notes/report.md`) and anchors (`#section`) keep working and get no `http://`.
   - The slide editor's `onBeforeCreate` still sets the slide's content before the document is made; a test holds it.
3. **The backport goes.** `patches/@tiptap+core+2.27.2.patch` is removed after the lock shows a 3.x `@tiptap/core` with the upstream fix (3.30.4 or later). `securityBackports.test.ts` stays as a permanent check, now against upstream's `mergeAttributes`.
4. **No change of meaning.** No new node, mark or attribute; no setting; nothing on screen.

### The gate

The fidelity corpus (Sprint 137, R9) is the bar, unchanged:

- `npx tsx webview/src/utils/markdownFidelity.test.ts` passes with **no** rewrite of `known/*.expected.md`, `cleanup/*.expected.md` or `look-baseline.json`. `UPDATE_FIDELITY_EXPECTED=1` is not used in this PR. A file that comes back different is a failure to fix, not an expectation to update.
- `npm run test:editor-sync` (task lists, as-written Markdown, tables, links, paragraph review, front matter, undo keybindings), `npm run test:decks` (the slide editor, tables, buttons, comments on slides) and the full test set on GitHub.
- **A real-editor test** (new): a TipTap `Editor` built with the document's and the slide editor's extension lists. A document ending in a table, a picture or a code block saves with no extra paragraph; the slide editor has no history plugin of its own and loads its slide's content; `setContent` with `emitUpdate: false` fires no update. The corpus alone builds schemas, not an editor, so it would not see these.
- Comments: the comment marks and their task status (`extensions/comment/`) round-trip in the corpus and in `test:sprint155`.
- `npm audit --omit=dev` shows no TipTap advisory; the webview typecheck, both Vite builds and the extension compile pass; the pre-commit hook passes, with the bundle size check.
- By hand on the Mac, with `ritemark-visual-regression`: typing, lists (tight, loose, nested, task), tables (add, delete, widths), comments, slash commands, the bubble menu, the drag handle and + menu, links and file links, pictures, math, undo and redo, paste of rich HTML (underline, relative links), find and replace all, save, close and reopen, an AI's change while the document is open, and a deck's slide editor, with the bubble's earlier regressions by number: #687 (Comment on a selection hides the bubble), #846 (the link dialog on a slide), #822 (B, I and Link on a scaled slide), #513 (focus into the comment rail), and scrolling inside a slide column or tab pane. Light and Dark. Screenshots of the menus to the Experience lead before the merge, because Floating UI places them.
- Windows: the same editor checks through the 2.6 RC's Windows build; PR 1 changes no Windows-only path.

### Risks and what holds them

| Risk | What holds it |
|---|---|
| A schema difference changes what is saved | The corpus with no expectation rewrites; one save and a second save byte for byte |
| A menu sits in the wrong place or behind something | The menu placement tests; screenshots to the Experience lead |
| Undo steps change | `buttonBlock`'s undo tests; the by-hand undo pass |
| React renders less often and a toolbar state goes stale | `shouldRerenderOnTransaction` kept as 2.x |
| The bundle grows | The hook's size check; Floating UI replaces tippy everywhere |
| A plugin that only runs in a live editor changes the saved document | The real-editor test |

## TipTap follow-up · Drag handle and formatting menus

The Experience lead set five fixes on 13 December 2026 for branch `sprint-187-handle`. The document's **+** menu closes the formatting bubble, the gutter controls share a column across block types, and the **+** fades with the handle while staying visible when pressed. The document and slide bubbles share readable active colours and the **Add link** title. The Development manager measures the gutter in the dev window and reviews the Light and Dark states before committing.

## PR 2 · The border skills

Five skills in `extensions/ritemark/starter-pack/skills/`, each a `SKILL.md` with a one-line description in the person's words, as the release plan names them:

| Skill | Description, one line | Leans on |
|---|---|---|
| On the client's Word template | Puts this document into the client's own Word template, with its styles. | 2.4's Word reader and Ritemark's Word export |
| Compare a returned Word file | Shows what the client changed in the Word file you sent, paragraph by paragraph. | The Word reader, then the paragraph review AI edits already use (#588) |
| On a PowerPoint template | Puts a deck onto the client's PowerPoint template. | The deck's PowerPoint export and its theme reader (`pptxTheme`) |
| Transcript to memo | Turns a meeting transcript in this folder into a short memo with decisions and next steps. | Transcribe's files |
| Second opinion | Asks another maker's AI to check this document's claims and lists what it doubts. | The AIs the person has signed in to |

**The audit first.** Before writing the skills, the builder lists for each one what an agent can already do in a Ritemark project without new code, on each AI (Claude Code, Codex, OpenCode, Gemini). A skill that needs a Ritemark tool that does not exist (for example reading a `.docx` into Markdown with 2.4's reader) gets it in the one tool registry, `src/runtime/ritemarkTools.ts`, never as a runtime-specific copy (locked decision). The audit's table goes into this folder as `research/skills-audit.md`, and the Development manager decides from it.

**Where they go.** New projects (the new-project flow and the sample project) get the five in `.agents/skills/`, which every AI reads (Sprint 186 passes it to Claude). A project that already exists is never written to without the person asking. A skill with the same folder name that the person already has is never overwritten.

**Words.** Each description is checked by the Experience lead before the merge.

## PR 3 · No downloads from a cloud-only folder

### Facts on `main`

- `src/search/worker/cloudFiles.ts` (Sprint 148, R1): on the Mac a dataless file (a size and no blocks) is found by name and not read; on Windows nothing under a OneDrive folder is read, until audit A4 proves a check that tells an online-only file without opening it.
- `newDocumentTitleRenames.ts` has its own rule for a cloud placeholder.
- Other readers that walk a project folder and read files do not use either rule: among them `src/guidance/folderCounts.ts`, `src/projects/firstFill.ts`, `src/projects/aboutFile.ts`, the decks library and Quick Look cache, `src/decks/workspaceDeckPictures.ts`, `src/agent/discovery.ts` and `src/daemon/Scheduler.ts`.

### The change

1. **One rule, one place.** `cloudState` moves from the search worker to a shared module (`src/utils/cloudFiles.ts`), and the search worker imports it from there.
2. **Audit A4 on Windows.** The builder finds a check that tells an online-only OneDrive file without opening it (the file's attributes: `RECALL_ON_DATA_ACCESS`, `RECALL_ON_OPEN`, `OFFLINE`). It must work without a new native binary, or else name the binary and its tier (a binary is shell-tier). The proof is a OneDrive folder on the Windows test machine with one file kept online only: its bytes stay online after Ritemark opens the project, searches and counts. If no safe check exists, the Windows rule stays as today.
3. Ritemark leaves online-only files in the cloud while it scans your project. They still show by name in lists. When you open, copy, or publish a file, your system can fetch it as usual.

### Done means

- A unit test for each reader with an online-only file (stat shapes for the Mac and the Windows attributes).
- The Mac proof: an iCloud Drive folder with one evicted file; after Ritemark opens the project, searches and counts, `ls -ls` still shows 0 blocks.
- The Windows proof as in step 2, or the note that the Windows rule is unchanged.

## Done means, for the sprint

- Each PR's issue is closed by its merge, with its Review record on the PR at its head.
- The full test set is green on GitHub for every PR and every merge to `main`.
- PR 1's gate above, all of it.
- Each PR adds its line to `release-notes-lines.md` in this folder, in plain words (the `release-notes` skill).
- `docs/development/architecture.md` is updated for TipTap 3 (PR 1) and for the shared cloud rule (PR 3).
- `qa-validator` runs at the sprint's end.
