# Sprint 179 · Your themes, across every project

**Planned 29 November 2026 by the Development manager** · Standard track (extension-tier paths; it writes outside the project, so each PR's review notes the security side) · Branch `sprint-179-theme-library`.

Parent release: v2.4.0. On 29 November Jarmo stopped RC3 to add this: "idee meeldib, las 2.4 ootab ja teeme selle ära" (issue #1154). The library is hidden in `~/.ritemark/themes/` ("Theme ei peaks olema kuskil suvalt Documents kaustas. Ikka pigem peidetult."). The sprint plan is the manager's (Jarmo, 24 November). Release scope is Jarmo's, and he has set it.

## The spec

The spec is the Decks README section "Your themes, across every project (29 November)" in `ritemark-dev` (`product/design/experience/experiences/decks/README.md`, commit e3b7429), with its drawing `theme-library.png`. In short:

- **R1 · Where it shows.** It shows only in the Theme menu: a "Your themes" group under THEME, and one row under Edit. The bar's own line speaks when a copy is older or a theme is missing. There is no new place, folder or settings page. On screen it is always "Your themes", never a library, an id or a path.
- **R2 · In and out.** The Edit row's words depend on the theme's state:
  - "Add to your themes": the theme is only in this project.
  - "Remove from your themes": it is in both.
  - "Use the newer version": this project's copy is older.

  Add copies the theme and its logo. A theme of the same name already there asks "Replace Productory in your themes?". Remove sends the theme to the Trash, offers Undo and changes no deck. New themes start in their project, and Evening gets no row.
- **R3 · Changes ask.** Saving a theme that is in your themes saves both copies: "Saved here and in your themes. N decks have the new look.", with Undo. When a deck opens in another project with an older copy, the bar asks once "Productory has a newer look in your themes." with Use it and Keep this look. Use it updates every deck in that project and has Undo. Keep this look isn't asked again until the theme changes again.
- **R4 · The menu.** The project's themes come first, with counts and a tick, as today. Then come a quiet "Your themes" label and the themes this project doesn't have yet, with no count. A theme in both shows once, in the project's list. Picking one from your themes copies it into `Slide library/Themes`: "This deck uses Productory now.", with Undo, which removes the copy if nothing uses it. With nothing in your themes, the label is not shown.
- **R5 · Found nowhere.** The slides draw Evening, but nothing says Evening.
  - The Theme button shows a dashed empty swatch and the deck's own name for the theme, with the tooltip "Productory isn't on this computer. Shown in Evening until it is."
  - When the deck opens, the bar says once "Productory isn't on this computer. Shown in Evening.", with Choose a theme and ×.
  - `theme:` is never rewritten.
  - Present and the PDF draw what the editor draws.
  - Publish's sheet adds "Shown in Evening: Productory isn't on this computer."
- **R6 · Ids.**
  - A theme file gets `id:` when it is made, from its name (`fernhollow-bank`), and keeps it on rename. An id is unique in a project and in your themes, and a clash gets `-2`. Evening's id is `evening`.
  - A deck that picks a theme writes `theme: <id>`. The path form keeps working and is never rewritten on open.
  - The project's copy carries the stamp of the version it came from, like a library slide's `from:`. "Newer" means your themes' stamp is later.
  - The lookup order is the project's copy, found by walking up from the deck as #1153 does, then your themes, then Evening.
- **R7 · The AI.** Tools list, add and remove your themes. The DECKS instructions say a deck names its theme by id, and that `~/.ritemark/themes/` is written only when the person asks.

## What the code does today

The audit of 29 November on main 3e909973 is in `.dev-manager/evidence/theme-library-audit.md`.

- A theme is known only by its project path. A `ThemeEntry` is `{path, text, decks}`, a pick sends `deck/use-theme {path, name}`, and the theme file has no `id`.
- Readers: `deckThemeFor` serves the view and Present, `deckThemeAndLogo` serves Publish, and `themeRootOf` finds the root. The Slide library's `looksOf`, `themeAi`, `quickLookJobs` and `DeckLibrary.deckThemes` also read themes.
- Writers: `themePages.writeNew` (called by make and saveAs), `themeAi.setDeckTheme`, `DeckLibrary.builtInTheme`, and `frontMatter.ts` `THEME_LINE`.
- A logo is relative to its theme file, and `takeLogo` copies it beside the theme. Fonts are bundled, not files.
- Tests pin paths: `themeMenu.test.ts` (source-greps for `themePathOf(`), `themeLogo.test.ts` (the watcher glob), and many path fixtures.

## The Development manager's technical answers

1. **One store module**, `src/decks/yourThemes.ts`, owns `~/.ritemark/themes/`. It can list, read, add (copying the theme and its logo), replace, and remove (to the Trash with `useTrash`). It keeps a stamp per theme. Every write goes through it.
   - Names are checked with the existing `themeNameProblem` rule, paths never leave the folder, and the size caps are the ones `readProjectThemeBytes` uses.
   - The folder is made only on the first Add, never on start.
2. **Ids** are written by `themeFile.ts`, and `parseTheme` reads `id:`. A theme without an id gets one the first time Ritemark writes the file (make, save, Add), never just by opening it.
3. **The lookup** is one function, used by every reader above. A `theme:` value that is a path keeps today's reading. A value that is an id is looked up first in the project's `Slide library/Themes`, then in your themes, then falls back to Evening, together with a `missing` mark that carries the name.
4. **Protocol.**
   - `deck/themes` adds `yours: ThemeEntry[]` (each with its id, and no count).
   - `deck/theme` adds `missing?: {name}` and `newer?: {name}`.
   - New requests: `deck/your-theme-add`, `deck/your-theme-remove`, `deck/your-theme-use-newer` and `deck/your-theme-pick`.
   - Undo reuses the existing theme-change undo paths (`themeChange.ts`).
5. **No new UI component.** The group, the Edit row, the bar lines and the empty swatch reuse the Theme menu's rows, the bar's notice line and its swatch.

## PRs (one builder at a time)

- **PR 1 · Ids, the store and the lookup (host).** R6, the store module, the lookup used by every reader, the protocol fields, and picking from your themes copying into the project with its stamp. Tests: id making and clashes, the lookup order, a path form still working, a missing theme, store writes staying inside the folder, and Add/Remove/Replace with the Trash.
- **PR 2 · The menu and the bar (webview and host).**
  - R1 to R5 on screen: the group, the Edit row's three wordings, the replace question, save-both, the newer-look line, the missing-theme swatch, line and tooltip, and the Publish sheet's line.
  - The Experience lead sees the screenshots before merge.
- **PR 3 · The AI.** R7: list, add and remove your themes in the one tool registry (`src/runtime/ritemarkTools.ts`), and the DECKS instructions (`ai/capabilityContext.ts`). The approval gate decides as for other writes outside the project.

## Done means

- Every R row above holds on Mac. On Windows, the checks are `~/.ritemark/themes` under `%USERPROFILE%` and the Trash.
- The full test set is green on GitHub (1+5).
- The TEST-CHECKLIST for v2.4.0 gets the rows for R2 to R5.
- The release notes get one line in plain words.
