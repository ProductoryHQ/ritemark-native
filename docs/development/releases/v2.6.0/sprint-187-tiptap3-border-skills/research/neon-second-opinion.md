# Neon's second opinion on PR 1 (TipTap 3)

Asked by the Development manager on 11 December 2026 (`agy --model gemini-4-neon-high`), with PR 1's section of the sprint plan at b73b96f0b. Neon read the worktree. Its full answer is kept below. The Development manager checked the main claims in the code before taking them: `Editor.tsx:637` calls `setContent(processedContent, false)`; `SlideEditor.tsx:396` configures StarterKit with `history: false`; `SlashCommands.tsx` and `FileLinkSuggestions.tsx` import `tippy.js` directly; `controlsPolish.test.ts:94` records `DragHandleWithMenu.tsx` as rendered by nothing.

## What the plan took

- **A PR 0 on TipTap 2**: the auto-joiner inlined as a local extension, and the drag handle with Editor.tsx's + button moved off `tiptap-extension-global-drag-handle` to a local handle, before the version change, so a regression is attributable.
- **StarterKit 3's new members switched off**: `trailingNode`, `underline`, `listKeymap`, as well as `link`, so the schema and saved Markdown stay the same.
- **`history` → `undoRedo`** wherever StarterKit is configured, the slide editor first.
- **`setContent`'s new signature and default**: every call passes `{ emitUpdate }` explicitly, with 2.x's value.
- **The bubble menu's tippy instance code** (hide, popper classes, popper options, update on resize) and `slideBubblePlacement.ts`'s Popper modifiers and `.tippy-box` CSS are rewritten for Floating UI; the slash and file-link popups move off `tippy.js` too, so the bundle carries one positioning library.
- **Link's `validate`** moves to `isAllowedUri`/`shouldAutoLink`, with tests for relative paths and anchors.
- **Test schemas** that add `Link` beside StarterKit switch StarterKit's link off.
- **The slide editor's `onBeforeCreate` content** is checked on 3.x.
- **The gate gets a real-editor test**: a TipTap `Editor` built with the document's and the slide editor's extension lists, asserting no trailing paragraph after a table, picture or code block, no history plugin in the slide editor, initial slide content loaded, and `emitUpdate: false` firing no update.
- **The by-hand pass names the earlier bubble regressions**: #687, #846, #822, #513, and scrolling inside a slide column or tab pane; plus paste of rich HTML, find and replace all, and the structural-apply fallback.

## What it confirmed

One PR for the version change (two ProseMirror trees cannot coexist, so no flag). Per-change commits help review but not bisect.

## Neon's answer

### 1. Missed TipTap 2→3 breaking changes that affect saved docs, schema, undo, or editor behaviour

1. **`StarterKit` 3 adds three extensions Ritemark does *not* currently have — the plan only switches off duplicates (`CustomLink`, lists).**
   - **`trailingNode: false` must be set** in [editorMarkdown.ts](/extensions/ritemark/webview/src/utils/editorMarkdown.ts#L458-L477). Otherwise `TrailingNode`'s `appendTransaction` appends an empty `<p>` whenever a document ends in a table, image, code block, math block, tabs, button, or comment node — mutating saved Markdown, tripping the `!transaction.doc.eq(nextDoc)` fallback in [Editor.tsx](/extensions/ritemark/webview/src/components/Editor.tsx#L629), and altering slide fit.
   - **`underline: false` must be set** to keep the schema identical; otherwise `Mod-u` and pasted `<u>` HTML create an `underline` mark Ritemark's Turndown pipeline has no rule for.
   - **`listKeymap: false` should be set** in PR 1; its Backspace/Delete handlers interact with [SelectionBoundaryKeys.ts](/extensions/ritemark/webview/src/extensions/SelectionBoundaryKeys.ts) and [SlideEditor.tsx](/extensions/ritemark/webview/src/components/decks/blocks/SlideEditor.tsx#L309-L364).
2. **`SlideEditor` disables history with the removed `history` key.** [SlideEditor.tsx](/extensions/ritemark/webview/src/components/decks/blocks/SlideEditor.tsx#L396) calls `extension.configure({ history: false })`. In StarterKit 3 this is `undoRedo: false`; leaving `history: false` silently keeps ProseMirror's own history plugin active inside the slide editor alongside `OuterHistory`.
3. **`setContent` signature and default `emitUpdate` changed.**
   - [Editor.tsx](/extensions/ritemark/webview/src/components/Editor.tsx#L637) calls `.setContent(processedContent, false)` (removed v2 positional boolean). It must become `.setContent(processedContent, { emitUpdate: false })`.
   - [App.tsx](/extensions/ritemark/webview/src/App.tsx#L504) calls `editor.commands.setContent(newHtml)` with no options. In v2 `emitUpdate` defaulted to `false`; in v3 it defaults to `true`, so `findAndReplaceAll` will now trigger `onUpdate`.
4. **`FormattingBubbleMenu` depends on Tippy instance methods and `.tippy-box` DOM, not just `tippyOptions`.**
   - [FormattingBubbleMenu.tsx](/extensions/ritemark/webview/src/components/FormattingBubbleMenu.tsx#L69-L109) and [FormattingBubbleMenu.tsx](/extensions/ritemark/webview/src/components/FormattingBubbleMenu.tsx#L323-L399) call `toolbarTippy.current.hide()`, `instance.popper.classList.add('slide-formatting-bubble')`, `instance.popper.style.setProperty('--slide-bubble-width', ...)`, `instance.setProps({ popperOptions })`, and `instance.popperInstance?.update()` on stage resize/scroll (plus the `#687` focus-hide check in `onClick` and `storage.hideToolbar`). In v3, hiding programmatically goes through plugin meta / state (`setMeta`), and there is no `TippyInstance` or `.tippy-box`.
   - [slideBubblePlacement.ts](/extensions/ritemark/webview/src/components/decks/blocks/slideBubblePlacement.ts#L1-L45) writes Popper v2 modifiers and `data-popper-reference-hidden`, matched by `.slide-formatting-bubble > .tippy-box[data-reference-hidden]` in [decks.css](/extensions/ritemark/webview/src/components/decks/decks.css#L78-L81). Both must be rewritten for Floating UI (`@floating-ui/dom` middleware + `getReferencedVirtualElement` / `appendTo`).
   - **Bundle-size note:** [SlashCommands.tsx](/extensions/ritemark/webview/src/extensions/SlashCommands.tsx#L5) and [FileLinkSuggestions.tsx](/extensions/ritemark/webview/src/extensions/FileLinkSuggestions.tsx#L5) still import `tippy.js` directly, so the Risks table's "Floating UI replaces tippy" won't hold unless those two migrate too; otherwise the bundle carries both.
5. **`CustomLink` passes deprecated `validate`.** [editorMarkdown.ts](/extensions/ritemark/webview/src/utils/editorMarkdown.ts#L509-L517) configures `validate: validateLinkTarget` alongside `isAllowedUri`. In v3 `validate` is deprecated in favor of `shouldAutoLink`/`isAllowedUri` and `defaultProtocol` handling tightened; verify pasting/autolinking relative paths (`notes/report.md`) and anchors (`#section`) does not get rejected or prefixed with `http://`.
6. **Table `<col>` / `renderHTML` updates.** Verify [tableExtensions.ts](/extensions/ritemark/webview/src/extensions/tableExtensions.ts#L16-L93) (`TableWithHeader` with `resizable: false`) produces identical `<table class="tiptap-table-node">` output without extra `style`/`<colgroup>` mutations that affect `preprocessTableHTML` in [editorMarkdown.ts](/extensions/ritemark/webview/src/utils/editorMarkdown.ts#L559-L581) or `look-baseline.json`.
7. **Two test schemas will register `link` twice.** [commentIds.test.ts](/extensions/ritemark/webview/src/extensions/comment/commentIds.test.ts#L22) and [commentBox.test.ts](/extensions/ritemark/webview/src/extensions/comment/commentBox.test.ts#L39) pass `[StarterKit, Link, CommentMark, CommentNode]` without `{ link: false }`.
8. **`SlideEditor` `onBeforeCreate` content injection.** [SlideEditor.tsx](/extensions/ritemark/webview/src/components/decks/blocks/SlideEditor.tsx#L403-L405) injects initial content via `editor.setOptions({ content: loadSlideDoc(...).toJSON() })` inside `onBeforeCreate`. Confirm v3.35.x still executes `onBeforeCreate` before `createDocument` reads `options.content` (otherwise slides mount empty).

---

### 2. Staging: one PR vs. flag / split

1. **One PR for the TipTap 2→3 dependency + API + BubbleMenu cutover is right.** A feature flag or dual-run requires two `@tiptap/*` + `@tiptap/pm` trees; ProseMirror fails when two `prosemirror-state`/`prosemirror-model` instances interact, and bundle size doubles.
2. **One pre-split is worth doing *before* PR 1 (still on TipTap 2.27.2):** replace/inline `tiptap-extension-auto-joiner` and decouple/replace `tiptap-extension-global-drag-handle` if you plan to move off it (see #3). Separating drag-handle/+ button DOM changes from the 131-file v3 cutover keeps regressions attributable.
3. **Commit caveat:** per-change commits inside PR 1 are useful for review, not for `git bisect`, because the lockfile bump, moved imports, `setContent`, and `BubbleMenu` Floating UI rewrite cannot each compile independently.

---

### 3. Risks in `tiptap-extension-global-drag-handle` 0.1.18 and `tiptap-extension-auto-joiner` 0.1.3 on 3.x

1. **`tiptap-extension-global-drag-handle@0.1.18` — high risk (plan on replacing it, not keeping it).**
   - It imports the removed internal `__serializeForClipboard` from `@tiptap/pm/view` (`prosemirror-view`), which breaks on newer `@tiptap/pm` versions pulled in by TipTap 3, and targets v2 typings/DOM internals.
   - **Plan mismatch:** the plan names `DragHandleWithMenu.tsx`, but [controlsPolish.test.ts](/extensions/ritemark/webview/src/components/ui/controlsPolish.test.ts#L94) confirms `DragHandleWithMenu.tsx` is unused dead code. The real `+` button lives in [Editor.tsx](/extensions/ritemark/webview/src/components/Editor.tsx#L710-L805), which appends a button to `document.body` and polls `document.querySelector('.drag-handle')` via `requestAnimationFrame` for `opacity` and `getBoundingClientRect()`, with deck hiding in [decks.css](/extensions/ritemark/webview/src/components/decks/decks.css#L147-L148) and styling in [Editor.tsx](/extensions/ritemark/webview/src/components/Editor.tsx#L1696-L1760). Switching to `@tiptap/extension-drag-handle-react` replaces that `.drag-handle` DOM/opacity contract, so the `+` button should either move inside the React drag-handle component or its DOM sync + CSS selectors must be rewritten together.
2. **`tiptap-extension-auto-joiner@0.1.3` — low runtime risk, unmaintained v2 package; inline it.**
   - It declares zero dependencies/peerDependencies in `package-lock.json` and only wraps ProseMirror's `autoJoin`/`appendTransaction`. Inlining it as a ~40-line local extension removes ESM/TS/v3-typing drift risk cleanly.

---

### 4. Holes in the gate that would let a regression through

1. **No automated test mounts a real TipTap `Editor`.** Every test in `markdownFidelity.test.ts`, `test:editor-sync`, and `test:decks` calls `getSchema(...)` + `EditorState.create(...)` + `PMDOMParser` + `DOMSerializer` directly — and [markdownFidelity.ts](/extensions/ritemark/webview/src/utils/markdownFidelity.ts#L75-L114) uses a hand-copied `elementFromString()`. It never executes TipTap 3's `Editor` constructor, `onBeforeCreate`, `setContent`, `ExtensionManager` plugin ordering, or **any `appendTransaction` plugin** (`TrailingNode`, `TableWithHeader`, `AutoJoiner`, `CommentNode`). A live-editor save bug like `TrailingNode` appending `<p>` at EOF passes the entire corpus green.
2. **`buttonBlock` undo tests bypass TipTap's `UndoRedo`.** [buttonBlock.test.ts](/extensions/ritemark/webview/src/extensions/buttonBlock/buttonBlock.test.ts#L19) imports `history` and `undo` directly from `@tiptap/pm/history`, not StarterKit's `UndoRedo`. A broken `StarterKit.configure({ history: false })` in `SlideEditor.tsx` passes `test:decks` silently.
3. **Bubble menu focus/hide/scaled-slide regressions aren't tested by the unit suite.** [slideBubblePlacement.test.ts](/extensions/ritemark/webview/src/components/decks/blocks/slideBubblePlacement.test.ts#L2) invokes Popper v2 directly (`createPopper`), not TipTap's `BubbleMenu`. The manual checklist should explicitly include the four prior regressions: `#687` (clicking Comment on selected text hides the bubble), `#846` (opening Link dialog on a slide hides the bubble), `#822` (clicking B/I/Link on a scaled slide mutates text and stays inside `#root`), and `#513` (moving focus into the comment rail hides the bubble), plus scrolling inside a slide column/tab pane.
4. **Paste, `findAndReplaceAll`, and the structural-apply fallback are untested by the corpus.** The corpus only tests open→save and appending text to the last paragraph; it does not cover rich HTML paste (`<u>`, `<a>` relative paths, `stripPastedMarkdownAttributes`), `Editor.tsx:637` fallback `setContent`, or `App.tsx:504` `setContent`.
5. **Minimum fix to close #1 and #2 before merge:** add one automated test that instantiates a real TipTap `Editor` with both `Editor`'s and `SlideEditor`'s extension arrays (with a domino/DOM shim or CDP run) asserting: (a) open→save of a doc ending in a table/image/code block emits no extra trailing `<p>`, (b) `SlideEditor` registers no ProseMirror `history$` plugin and loads initial content via `onBeforeCreate`, and (c) `setContent(..., { emitUpdate: false })` suppresses `onUpdate`.
