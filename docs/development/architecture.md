# Ritemark Extension Architecture

**Status:** Living document — updated at the end of each sprint that changes extension architecture.
**Last updated:** 2026-12-04 (Sprint 181, PR 1: one readiness answer for every AI, `AgentRuntime.readiness()`, `onDidChangeReadiness` and the `ReadinessHub`). Before: 2026-11-27 (2.4: update feeds and the model catalog move into `ProductoryHQ/ritemark-native`; Sprint 176, PR 3b: Publish and Office failure feedback, PR 4: open-source guidance and Help links, PR 3: answer feedback eligibility and sheet acknowledgments, PRs 2a and 2b: contextual feedback drafts and the window picture). Before: 2026-11-26 (Sprint 177: Quick Look for decks; Sprint 173: starting points by AI and platform). Before: 2026-11-25 (Sprint 174: Excel charts and colour rules; Sprint 173: document readers, source navigation and Word equation conversion). Before: 2026-11-24 (Sprint 175: live deck publishing, picture cleaning, the timetable and the AI step; Sprint 173, PR 5: source hover card and fallback navigation). Before: 2026-11-21 (Sprint 172, PRs 1–3: one rule names new decks `<name>.rtms` and keeps older `.deck.md` names working, macOS release builds stamp the Ritemark Deck file type and Finder badge, and the Windows installer registers the file type and Explorer icon). Before: 2026-11-20, Sprint 169 closed out: a box's icon is any Phosphor regular icon, drawn the same on every surface, found with the icon menu's Search icons, and an unknown name opens that search with its name (see *Decks*). Before: 2026-11-17, Sprint 161: block slides, the slide editor on the stage, and comments on the slide for Claude, in the handout's own notation (see *Decks*). Before: Sprints 159 and 160 closed out. Sprint 159: Decks on main behind `ritemark.features.decks` — a frame place's `setting` (patch 002), New → Deck, Present with the presenter view and the shell's `_ritemark.present.*` (patches 004, 018, 019), the handout page and Publish on the deck's bar; Sprint 160: Claude's readiness has one source per state (one sign-in decision in `agent/setup.ts`, the saved key read on every check, `claudeLogin.ts` the only writer of signing-in), the AI's sheet follows a running sign-in, and a usage limit says so; Sprint 158: the Excel editor saves only the edited cells (`src/excel/`, the `cellEdit` message), behind the kill switch `excel-editing`, and draws a workbook as Excel does (`webview/src/components/excel/`); Sprint 156: with no AI ready, Home's first card signs in, and the AI last seen ready in its own key, with its three counts; Sprint 155: test keys in the test channel, `ai/providerKeys.ts`; Sprint 152: the shell's startup contract, the frame drawn from one description and one loading look in every slot; Sprint 137: the editor's Markdown pipeline, files as written, a refused save goes to Ritemark first; Sprint 139: the AI you chose keeps working — one failure classifier and card, a chat's model kept, the turn counts; Sprint 140: the first day's guidance and the feedback door; Sprint 138: equations, typeset, edited in place and exported)
**Owner:** Jarmo (decisions) · Claude (maintenance)

---

## Purpose

This document is the single source of truth for Ritemark extension architecture — system layers, subsystem structure, data flows, and invariants that must hold across sprints. It covers the extension host and its integration with VS Code OSS; VS Code patch specifics are in `CLAUDE.md`; webview component internals are in `extensions/ritemark/webview/`.

Sprint planning must consult this document. Any sprint that changes the structure of a subsystem listed here must update this document as part of its definition of done (see [Sprint Architecture Gate](#sprint-architecture-gate)).

---

## System Architecture Overview

Ritemark Native is a **VS Code OSS fork — as a git submodule, not a hard fork** — with the Ritemark markdown editor built in natively. `.md` files open in a TipTap WYSIWYG webview via a Custom Editor Provider. The submodule choice is the keystone structural decision: all VS Code customizations live in **patch files** (`patches/vscode/`), never in the submodule tree, keeping upstream VS Code sync cheap.

```
┌─────────────────────────────────────────────────────────┐
│  Ritemark.app                                           │
│                                                         │
│  Layer 4: Webview        /webview/src                   │
│           React + TipTap + Vite (IIFE, ~7.6 MB)         │
│                    ↕ bridge.ts (postMessage)             │
│  Layer 3: Extension host /extensions/ritemark/src       │
│           TypeScript → Node.js                          │
│                    ↕ VS Code Extension API              │
│  Layer 2: VS Code patches /patches/vscode               │
│           001–010.patch (applied at build time)         │
│                    ↕                                    │
│  Layer 1: VS Code OSS    /vscode  (git submodule)       │
└─────────────────────────────────────────────────────────┘
```

**Layer boundaries are isolation boundaries.** Patches never touch the extension source; the webview never touches Node APIs directly. Every cross-boundary interaction is explicit and documented. This is what makes the system maintainable across VS Code upstream bumps.

---

## Webview ↔ Extension Protocol

The load-bearing boundary. The TipTap editor cannot read files, make AI calls, or do any I/O. It requests everything through `bridge.ts`. This keeps the editor sandboxed and independently testable; the webview bundle (`media/webview.js`) is a self-contained artifact that ships separately from the host.

`bridge.ts` exposes four channels:

| Function | Direction | Use |
|---|---|---|
| `sendToExtension(type, data)` | webview → host | request file ops, AI calls, navigation |
| `onMessage(cb)` | host → webview | document content, AI streams, state pushes |
| `sendDocumentMessage(message)` | webview → host | typed Markdown/CSV edit, visible-apply ACK, and conflict actions |
| `getDocumentSyncBootstrap()` | host bootstrap → webview | URI, document session, and per-view epoch for the typed document channel |
| `emitInternalEvent` / `onInternalEvent` | webview ↔ webview | UI-only events, no host round-trip |
| `openExternalUrl` / `openInternalLink` | webview → host | external and cross-document links |

`saveState` / `getState` (VS Code webview API) persist webview UI state across panel hide/show without a host round-trip.

### Core file editing flow

```text
.md/.csv file opened
  → host creates/joins one URI coordinator record
  → webview sends document:ready with its view epoch
  → host sends document:update(revision, complete payload, payloadHash)
  → TipTap/table applies the payload and sends document:applied

user edits
  → webview sends document:edit(basedOnRevision, clientSequence, full editable payload)
  → coordinator applies one version-sensitive WorkspaceEdit to TextDocument
  → every visible view receives and acknowledges the new authoritative revision

watcher / TextDocument / save / 3 s poll invalidates a URI
  → coordinator compares disk, model, and retained base
  → a save-scoped shell receipt identifies the exact snapshot VS Code wrote
  → clean external: converge TextDocument first, then publish a revision
  → local-only: keep quiet
  → two-sided divergence: preserve both snapshots and require explicit resolution
```

**Protocol type safety (current boundary):** most legacy `sendToExtension(type, data)` traffic remains stringly typed; issue #106 tracks the broader migration. Sprint 115 deliberately types only the load-bearing editable-document slice in `src/editorSync/protocol.ts`. Both directions use discriminated unions plus exact-field runtime validation, while unrelated bridge messages remain compatible.

### Editor–disk synchronization (Sprint 115)

`src/editorSync/DocumentSyncCoordinator.ts` is the sole owner of Markdown/CSV synchronization state. `RitemarkEditorProvider` adapts VS Code lifecycle and payload serialization; it no longer infers visibility from `postMessage`, watcher timing, a time-bounded self-write heuristic, or a destructive reload timer. The webview owns rendering only and proves it with an exact receipt.

Each URI record owns one `TextDocument`, one watcher, one three-second level-triggered fallback poll, one serialized transition queue, one document-session UUID, and zero or more independent view leases. Each view lease owns its epoch UUID, last client sequence, last acknowledged server revision, and one bounded delivery schedule. Hiding or closing one view never destroys another view's URI resources.

The coordinator keeps three content identities separate:

| Identity | Meaning |
|---|---|
| Exact disk SHA-256 | Lost-update validator for explicit conflict actions, including BOM/EOL byte differences. |
| Logical text SHA-256 | Three-way disk/model/base classification after one UTF-8 BOM and CRLF/CR normalization. |
| Canonical render-payload SHA-256 | Proof that body, properties/front matter, mappings, features, and CSV metadata belong to one applied revision. |

The derived states are intentionally asymmetric. A model ahead of an unchanged disk is ordinary local-only/autosave state and has no header action. A disk-only change is imported into the `TextDocument` under version/hash preconditions and sent to focused views. A true two-sided change freezes local and disk evidence and shows **Review changes**. There is no background choice between versions.

Save lag is classified by identity and ordering, not time. Patch `014-ritemark-save-receipts.patch` captures the Ritemark logical SHA-256 input and the write snapshot in the same synchronous turn after save participants, finishes that hash before handing the snapshot to the file service, and emits it only after the write succeeds. This ordering prevents either the file watcher or the save event from observing a completed local write before its receipt exists. The main-thread/ext-host bridge exposes the hash through `Symbol.for('ritemark.savedLogicalHash')` only for the synchronous `onDidSaveTextDocument` delivery. The extension never infers a receipt from the newer live model or by rereading a path that an external writer may already have replaced; a missing or malformed shell receipt remains conservative and cannot suppress a conflict. This also captures format-on-save and code-action output exactly, while a canceled or failed save creates no receipt.

Each confirmed receipt gets a monotonic sequence, and each disk read records the latest sequence that existed when the read began. A matching disk snapshot is accepted only when no later save was already confirmed at read start; it then consumes through the newest valid match and can advance the common ancestor while newer model text remains local-only. An unmatched or superseded match retires only receipts old enough for that observation to invalidate; receipts created while the read was in flight survive. This prevents stale successful receipts or old matching content from masking a later external write, without letting older reads erase newer saves. A disk hash that matches no ordered confirmed local receipt still follows the normal three-way path and can produce a true conflict.

`document:update` is idempotently sent immediately and retried at 750 ms and 2.5 s. Five seconds without the exact session + epoch + revision + payload-hash `document:applied` receipt produces **Retry document update**; a newer revision cancels the old budget. Hidden/disposed leases are dormant and receive the newest snapshot when visible/ready again.

Markdown applies the smallest valid ProseMirror structural transaction, maps selection through it, restores focus/scroll, and uses a clamped whole-document fallback only when structural application cannot reproduce the target. CSV acknowledges only after parsing and a committed render frame. Host-applied updates suppress normal edit feedback.

The React-to-TipTap value reconciler uses explicit causes (initial mount, a genuinely external value, or image-mapping refresh). It never infers initial mount from an empty Markdown projection: an empty H1 created by the `# ` input rule is valid editor structure even though Turndown serializes it as an empty string until the first title character arrives.

Conflicts expose memory-only `ritemark-sync:` local/disk `.txt` snapshots through VS Code's read-only diff editor. The non-custom suffix prevents recursive Ritemark editor activation. **Use disk version** is one undoable `WorkspaceEdit`. **Keep my version** rechecks the exact disk validator, writes through the public VS Code filesystem API, and performs a same-content revert solely to refresh the text model's etag/clean marker; the no-op model resolve preserves the existing undo stack. Conflict evidence is cleared only after every currently visible view acknowledges the resolution revision. A hidden view does not block resolution and receives current state when it returns.

The strong validator is an immediate precondition and post-write verification identity, not an atomic filesystem CAS claim: public portable local-filesystem APIs cannot combine “SHA still matches” and write as one operation. A non-cooperating writer inside that final interval follows unavoidable last-writer semantics. The user must explicitly choose **Keep my version**, and release QA retains a race-injection row; stronger guarantees would require a cooperating broker/lock or platform-specific primitive.

The original Sprint 115 implementation added no provider, feature flag, dependency, direct webview filesystem access, or CRDT/OT layer. The RC audit subsequently proved that public `onDidSaveTextDocument` cannot identify the completed snapshot when the live model advances or another writer replaces the path before a reread. Patch 014 is the narrow shell-tier exception: one private, save-scoped hash receipt, with no new public VS Code API and conservative behavior when absent.

**A refused save goes to Ritemark first (Sprint 137, #454).** When VS Code refuses a save as "newer" (`FILE_MODIFIED_SINCE`) for a document that Ritemark's editor holds (`editorService.findEditors(resource)` includes an editor whose `editorId` is `ritemark.editor`), patch 014's hunk at the top of `TextFileSaveErrorHandler.onSaveError` calls the internal command `_ritemark.editorSync.answerSaveConflict` (registered by the coordinator, never in `package.json`) instead of showing its own notification. The coordinator reads the disk on the record's queue and decides with `classifyRefusedSave` (`state.ts`), by logical text hash:

| Disk vs. the person's text and the base | Answer | What happens |
|---|---|---|
| The disk already holds the person's text | `overwrite` | The shell saves over it with `ignoreModifiedSince` and `SaveReason.EXPLICIT`, as its own Overwrite does (an auto save is ignored for a model in conflict). No question (R11, S49). |
| The disk's text is the base (only its date, size or line endings moved: a sync client, a CRLF rewrite) and no conflict is open | `overwrite` | The same save; no question (R11, S47). |
| Someone else changed the text | `handled` | `reconcile(record, 'refused-save')` opens the usual two-sided conflict, and Ritemark's **Review changes** is the one question (R10, S40). When no Ritemark view of the document is visible (the tab is behind another, or the save came from a text editor of the same file), one Ritemark notification names the document; its **Review changes** reveals the view and sends `document:conflict` with `openReview: true`, which opens the review at once (S43, S44). `notifiedConflictRevision` keeps it to one notification per conflict. |
| Anything else, the command missing (Ritemark not running) or failing, or no answer within 3 s (`RITEMARK_ANSWER_TIMEOUT_MS`; the coordinator gives up at 2.5 s and answers `false`, so the two never both ask) | `false` / rejection / timeout | `onSaveError(error, model, options, true)` shows VS Code's notification as before, so a conflict is never left without a question. A document open only in VS Code's text editor never reaches Ritemark (S45). A save from VS Code's own conflict editor never does either. |

**A writer's copy is merged with the person's text (Sprint 145, #588, revised 1 November).** A writer (an AI or another app) that saves a copy made from an older version of a document the person is writing in no longer replaces the person's newer words: both changes stay, merged by block. **Where:** VS Code reloads a clean document from disk by itself, often before the coordinator looks, so the decision is made in the shell first. Patch 014 adds a reload participant beside its save-conflict route: `ITextFileEditorModelManager.ritemarkReloadParticipant`, which `TextFileEditorModel.resolveFromFile` asks after the read and the version check, only on a reload of a resolved model (never a first resolve or a revert) of a type Ritemark edits; the save-error handler's contribution registers it for a resource `ritemark.editor` holds and calls `_ritemark.editorSync.answerReload(resource, diskText)` under `raceTimeout(…, 3000)`. A text that differs from the file resolves the model dirty with it on the read's stat (an existing path), so VS Code's auto-save writes the merge, and no undo makes the model clean again (`bufferSavedVersionId = -1`: the file holds the writer's copy, which no model version has); the file's text is made only when the participant asks for it (Ritemark's editor holds the model); the answer is dropped when the document changed while Ritemark answered; no answer reloads as before. **What:** `src/editorSync/merge.ts` (pure) cuts Markdown into blocks by blank lines (a fenced code block and the front matter whole; `---` followed by a blank line is a thematic break, not front matter) and CSV into records (a quoted field may hold newlines: a record runs on until its quotes balance); `findBase` picks, among the remembered saves (10 minutes, up to 40 and about 8,000,000 characters, `BASE_MEMORY_MS`), the text before the oldest, the writer's copies Ritemark took in (`recentCopies`, up to 10: a writer's next copy is often made from its own last one) and the text last read or imported, in time order, the one the copy shares the most blocks with in order, at least a third (`MIN_BASE_LIKENESS`), the older on a tie (a newer base would make the person's later words look deleted by the writer) unless the copy carries more than half of the words the newer one added; `mergeBlocks` merges three ways: a block only the writer changed takes the writer's text, one only the person changed keeps theirs, inserts and deletes from either side are kept, and a block both changed (or two different inserts at one place; the same insert is taken once) keeps the person's text and becomes a paragraph conflict (`BlockConflict`). The coordinator's `decideForCopy` returns `merge`, `import` (the person changed nothing the copy doesn't have: taken as written, its blank lines too), `hold` or `no-base` (a clean document takes it as 2.1 did; unsaved text gets #454's question); a copy exactly equal to a candidate (a Discard, a checkout) has no edit of its own and takes the fallback. **Paths:** the shell's question (`answerReload` on the record's queue; a pending-merge note `{ diskHash, mergedHash, conflicts }` makes the change event that brings the merge Ritemark's own, and its conflicts join Review changes only then; a copy whose hash is already the record's base was taken in by Ritemark's own sighting meanwhile and is answered with the document's text); the coordinator's own sightings (`external-only`, or `converged` with a text that changed without Ritemark: VS Code reloaded without asking) through `applyMerge`; and unsaved text (the dirty branch of `reconcile`, Jarmo's 1 November decision), merged with the last save as the base, after which the refused save is answered `overwrite` because the disk holds the copy that was merged (`settleMerge` makes the writer's copy the base, so the merge is local-only). **The fallback**, only without a base: #605's held import within 30 s of a save the copy leaves out (`droppedRecentSave`, `STALE_WRITE_WINDOW_MS`): the person's text stays, `document:conflict` with `reason: 'held-import'` asks the whole-document question in the Experience lead's words; Use disk version writes the writer's bytes back (`diskBytes`), Keep my version keeps the person's. After 30 s a copy with no base replaces the words, as in 2.1. **The views:** a merge reaches every view as one update with `reason: 'merge'`, which the editor takes as one undo step (`addToHistory: true`, `closeHistory` on it and an empty `closeHistory` transaction after it); every other host update stays out of the history. The page keeps its place by the caret's block, and no highlight marks the writer's change. Each place both changed keeps its block position and is followed by block through later changes (`trackRange`: never growing over a changed neighbour or a block added beside it; a removed place stays empty and settles when the writer's blocks are typed in its gap); Use the writer's replaces only its blocks (`replaceBlocks`); a whole-document answer clears the list; a text the document held while dirty (a local edit) is never merged as a writer's copy. Paragraph conflicts travel in `document:paragraphs` (`items`, optional `writer`, `openReview`) and are answered one at a time with `document:paragraph-action` (`keep-mine` | `use-theirs`; Use the writer's is one `applyText` of that block); the document bar's Review changes (ink with a hairline and `arrows-split` for every conflict) opens `ParagraphConflictDialog`; behind a hidden tab one information notification names the document. A keystroke from a view still showing the text before a writer's change (a merge, an import, Use the writer's: `lastWriterRevision`) is merged on top of it (`ViewLease.ownText` as the base), never refused; any other stale edit, or one while the whole-document question is open, keeps 2.1's handling. When the reconcile of a refused save merges the unsaved text, the answer is `overwrite` (no VS Code notification). The writer's name is "another app" until a runtime event names the AI (A10). Logged as `merge from=<shell|watcher|poll|model-change> taken=<blocks> held=<blocks>`, never the words. Behind the flag `editor-sync-merge` (`stable`, on; a code-level kill switch, not in Settings): off, `answerReload` answers nothing (VS Code reloads as before), no merge, held import or rebase runs, and the sync is 2.1's (a dirty document gets #454's question).

VS Code's own check (`FileService.validateWriteFile`) refuses a save only when the size differs as well as the date, so a date-only touch never reaches the handler; the CRLF rewrite is the disk-unchanged case that does. The overwrite keeps the model's line endings. The answer is computed on the coordinator's queue (`enqueueResult`), so it sees the same disk state the watcher's transitions do; a write landing between the answer and the shell's overwrite follows the last-writer semantics described above.

**Comment callouts (Sprint 94, #81; assignment rebuilt in Sprint 117).** Editor-only comments live in the editor webview (TipTap `CommentMark` for anchored highlights, an atom `CommentNode` for `///` notes, and a DOM-scanning `MarginCommentRail`); they round-trip through a scoped `marked` tokenizer + Turndown rules and are stripped at the shared export chokepoint (`export/v2/htmlPipeline.ts`). Since Sprint 117 **both** comment kinds carry a stable `data-comment-id`, the standalone Markdown carrier is `<!-- {id:<id>} body -->`, and `webview …/extensions/comment/commentIndex.ts` is the single capture authority behind every surface. Handing a comment to an agent is no longer an editor→sidebar relay — the old `comment:send-to-ai` / `comment:submit` / `comment:task-status` messages and the webview status map are gone. It is now a host-owned task; see [Comment tasks (Sprint 117)](#comment-tasks-sprint-117). Gated by the `comment-callouts` experimental flag (default on). The comment webview.js bundle is cache-busted via `?v=<mtime>` (was silently serving stale bundles across reloads).

### The editor's Markdown pipeline (Sprint 137, #270, #539)

`webview/src/utils/editorMarkdown.ts` is the one place the editor turns Markdown into its document and back. `Editor.tsx` (open, external update, image-mapping refresh, save), `App.tsx` (Copy as Markdown and the export paths, through `editorTurndownService` and `preprocessTableHTML`) and the tests use it; the corpus test drives the same module, not a copy of its settings. It holds `editorMarked` (the editor's own `Marked` instance, with the lazy comment tokenizer), `markdownToEditorHTML`, `createEditorSchemaExtensions(slots)` (the schema; the editor's UI pieces, such as the image's node view and the code block's view, go in its slots), `editorHTMLToMarkdown` and `createEditorTurndownService`. `marked` stays the parser (`breaks: true`, GFM) and Turndown stays the serializer; there is no second serializer.

**The parse remembers how a block was written, and the save writes it that way** (`webview/src/utils/markdownAsWritten.ts`):

```text
source ─ protectFenceTabs ─ editorMarked.lexer ─ annotateAsWritten ─ walkTokens ─ parser
         (tabs in fences)                         (rmTight, rmTabs)               │ renderer extensions write data-md-* on the HTML
                                                                                  ▼
TipTap ─ MarkdownAsWritten (addGlobalAttributes: data-only, never rendered by a stylesheet; keepOnSplit false
         for breaks, rules, fences and tightness, so a new block is new writing)
                                                                                  ▼
save ─ editorHTMLToMarkdown ─ Turndown + addAsWrittenTurndownRules ─ escapeTextRun ─ Markdown
```

The attributes: a list's `data-md-marker`, `-delim`, `-pad`, `-indent`, `-tabs` and `-inner` (one bit per item boundary: a blank line inside the item); every block's `data-md-tight` (written directly under the block before it) and `data-md-gap`; a break's `data-md-break` (`soft`, `backslash`, `spaces-N`); a rule's `data-md-hr`; a fence's `data-md-info` (`none` or the info string as written); a table's `data-md-delims` (the delimiter row), `data-md-spacing` and `data-md-widths` (its dashes are column widths, experience 48); a link's `data-md-link` (`bare` or `angle`). A node without them is new writing (R8): `- item`, tight, `---` (`***` as a document's first block, since a file starting with `---` reads as front matter), a backslash for Shift+Enter, `[text](url)`. A break inside a heading or a table cell is always `<br>` (#923): `\` and a newline would end an ATX heading, which reopened as a literal `\` and a paragraph; the slide renderer and the page's handout draw an inline `<br>` as a break (every other tag still draws nothing), and a slide's name joins its lines with a space. A heading saved the old way opens as every Markdown reader shows it, never rejoined.

**Tables you can change (experience 48).** One table UI for the Text editor and the slide editor, on prosemirror-tables. `webview/src/extensions/tables/TableHandles.ts` gives the table a node view (the `<table>`, a `<colgroup>` for column widths, and a non-editable layer beside it) and its keys (Tab, Shift+Tab, Shift+F10, right-click in the Text editor); `components/tables/TableHandlesLayer.tsx` draws the grips, the + bars, the column lines and the menus into that layer through React portals, in the table's own coordinates (every rect and drag position divided by the slide's scale), so on a scaled slide a click lands where a handle is drawn. What they do is `tableOps.ts`: pure functions from a state to one transaction (`TABLE_COMMAND`, `closeHistory`), which keep the header row first, the delimiter row as written for untouched columns, and a column's alignment on its cells. Column widths are the delimiter row's dashes, read the way Pandoc reads them (`src/markdown/tableWidths.ts`, shared with the slide renderer), only for tables that aren't lined up by eye. The slide puts the cell's items in its own right-click menu; Settings' Add a row / Add a column are replaced by the + bars.

Escaping writes a backslash only where the character would change what the line means (`escapeTextRun`, `escapeLineStart`): an intraword `_` and a `[` that opens no link stay bare, judged on the block's text as a whole, since a mark can split a link or a definition across runs (`[**x**]: y`): `neutraliseBrackets` marks the brackets to escape before Turndown runs, and inside a link's text every bracket is escaped; a line-start marker is escaped only at the start of a line; `*`, backticks and `~~~` stay escaped; `<` before a letter, `/`, `!` or `?` is escaped, since the next open would read it as HTML. The front matter is joined by `src/editorSync/frontMatter.ts`: the head is written back byte for byte when the properties' canonical JSON (after a JSON round trip, which turns dates into strings) is unchanged.

Three adjacent rules come with it (R6): `isAllowedLinkUri` keeps every address TipTap accepts plus Ritemark's safe relative paths (`javascript:`, `vbscript:`, `data:` and `file:` stay refused); the `code` mark is the innermost mark (`Code.extend({ excludes: 'code' })`, registered last), so a link or bold around code survives; a block image keeps its own paragraph. The corpus lives in `webview/src/utils/fidelity-corpus/` (`kept/`, `known/` with pinned `*.expected.md` and `losses.json`, `cleanup/`, and `look-baseline.json`, the editor's document on `main` before the sprint), checked in byte for byte (`.gitattributes`: `-text`). `scripts/qa/markdown-fidelity-measure.mjs` measures any folder with the same harness, counts only.

`webview/src/lib/documentUpdate.ts` gives a host update its smallest replacement. ProseMirror's `findDiffStart` and `findDiffEnd` can overlap when a removed block ends like its neighbour; the end is moved past the start, as prosemirror-view's own `findDiff` does. Before Sprint 137 the overlap froze the editor. `document:applied` is sent from a microtask after the transaction, not from an animation frame, so a window whose frames do not run (behind other windows, minimized) still acknowledges an update (#512); scroll and focus stay in the frame.

---

### Conversation scoping (Sprint 99)

Every message that concerns a conversation carries `conversationId` at the top level — inbound
(`agent-execute`, `agent-cancel`, `agent-approve`, `agent-answer-question`, `codex-answer-question`,
`conversation:reset`) and outbound (`agent-progress`, `agent-result`, `agent-question`,
`agent-approval-request`, `codex-streaming`, `codex-progress`, `codex-result`, `codex-question`,
`codex-plan-text-delta`, `codex-plan-update`, `codex-rpc-progress`).

**An inbound message with an unknown `conversationId` is dropped with a warning, never delivered to
the active conversation.** Falling back to "whatever is on screen" is the bug class parallel chats
exist to remove.

`UnifiedApprovalRequest` gained `conversationId`; adapters do not set it, the view provider stamps
it where the callback already closes over the conversation.

## Subsystem Map (current, post-Sprint 78)

```
extensions/ritemark/src/
├── agent/           Claude Code runtime — SDK-based, in-process + bundled binary
├── codex/           Codex runtime — JSON-RPC 2.0 / stdio binary, custom protocol
├── acp/             ACP runtime — JSON-RPC 2.0 / stdio, @agentclientprotocol/sdk
├── runtime/         AgentRuntime interface, registry, approval gate, availability; Ritemark tool registry + injector + IPC server; one-shot turns
├── browser/         Integrated browser — CDP panel, action functions behind the browser tools, Recent
├── taskBoard/       Task board (Sprint 130) — card files, store, controller, handoff ledger, card pages, idea review, surfaces
├── flows/           Flow engine — scheduler, executor, storage, test runner
├── features/        Feature flags — flags.ts registry, featureGate.ts
├── conversations/   Durable project-scoped agent conversations, migration, typed protocol/controller
├── commentTasks/    Comment→agent tasks — durable store, typed protocol, controller, prompt builder
├── googleDocs/      Publish to Google Docs — OAuth, account, link store, Docs API mapper, publisher, controller
├── editorSync/      Markdown/CSV disk-model-view coordinator, typed protocol, retry and three-way state
├── ai/              Shared AI utilities — modelConfig.ts (model IDs), modelCatalog/ (model lists), connectivity
├── projects/        The project at the centre (Sprint 134) — the project list, the project file, what waits, switching, About this project
├── views/           View providers — UnifiedViewProvider (AI sidebar), AgentLibraryViewProvider, TasksViewProvider; HomePanel, ProjectsViewProvider, permanentTabs (Sprint 134)
├── settings/        Settings page bridge; Advanced settings opens VS Code's settings (Sprint 134)
├── utils/           Binary resolution, platform utils, bundledAgentRuntime, runProcess (child processes without blocking the host)
├── voiceDictation/  On-device dictation (Whisper): engine resolver + readiness, model download, controller (macOS and Windows)
├── speech/          Transcription subsystem (Sprint 108) — engines, jobs, sessions; recording/ (Sprint 118)
├── export/          PDF/DOCX export
├── update/          Seamless updates — feed, resolver, installer, integrity, status bar
├── welcome/         The welcome (Sprint 133) — profile kind, provider states, protocol, landing, new project, sample project
├── analytics/       PostHog through one consent gate (consent.ts, Sprint 133), events, reactions
├── pictures/        Pictures with ChatGPT (experience 49): the picture bar's Make a new picture… / Change this picture…, one Codex one-shot with its image tool, the picture saved into images/
└── [editors]        ritemarkEditor.ts, docxEditorProvider.ts, pdfEditorProvider.ts, excelEditorProvider.ts, drawioEditorProvider.ts, transcriptWorkbenchProvider.ts
```

Editor provider contracts: `ritemarkEditor.ts` is a `CustomTextEditorProvider` (Markdown + CSV, editable) with multiple views per `TextDocument`; `src/editorSync/` owns their shared URI state and per-view delivery. `excelEditorProvider.ts` is a full `CustomEditorProvider<ExcelDocument>` since Sprint 81 — .xlsx is editable (dirty tracking via `CustomDocumentContentChangeEvent`, save/save-as/revert/hot-exit backup; no undo-redo stack), .xls stays read-only. Since Sprint 158 (#711) the webview sends each cell edit (`cellEdit`: `{sheet, ref, value}`, `src/excel/cellEdit.ts`, shared with the webview) and `ExcelDocument` keeps the original bytes plus the list of edits; save, Save As and backup write the original with only those cells changed (`src/excel/applyCellEdits.ts`: the cells' XML, appended shared strings, `fullCalcOnLoad`, the calculation chain dropped when a formula is overwritten), copy every other part's ZIP bytes as they are (`src/excel/xlsxPackage.ts`), and read the result back before writing anything. An edit that can't be written safely (inside an array formula, a table's header or totals row, a chart sheet) is refused at once and the webview puts the cell back. Editing is behind the flag `excel-editing` (`stable`, on; a code-level kill switch, not in Settings): off, the host's `isEditable` (`canEditWorkbook` in `src/excel/cellEdit.ts`) answers no, the `load` message says `editable: false`, the sheet grid opens read-only as for an `.xls`, and the host refuses every `cellEdit`. Read-only is the off-state because the save before Sprint 158 stripped a workbook's formatting. The webview reads an .xlsx with its own reader (`webview/src/components/excel/readWorkbook.ts`, numfmt for number formats; SheetJS stays for .xls and as the fallback) and draws it in `SheetGrid.tsx`, a virtualized grid of four regions beside `DataTable`, which stays for CSV. Column widths follow the Excel of the computer it runs on (`columnWidth.ts`: Excel for Mac counts points and rounds the widest digit up), and Calibri and Cambria, where missing, are drawn by renamed Latin subsets of Carlito and Caladea inlined in the bundle (`sheetGrid.css`). `docxEditorProvider.ts` and `pdfEditorProvider.ts` are read-only (`CustomReadonlyEditorProvider`), as is `transcriptWorkbenchProvider.ts` — whose document is the AUDIO file, with the transcript held as session state beside it (Sprint 108).

**Excel charts and colour rules (Sprint 174).** Under `webview/src/components/excel/`, `readChart.ts` parses chart parts and the drawing reader attaches the models to their workbook anchors. `chartSeries.ts` resolves references against the current sheet model with a fallback to saved chart values for unresolved sources. `chartLayout.ts` computes plot geometry, secondary scales and thinning for large series. `DrawingView.tsx` places each drawing in the grid and `ChartView.tsx` draws supported charts on white, with a card fallback. Chart sheets use the same drawing at sheet size.

`chartSelection.ts` handles the keyboard shortcut and composes the chart's formula-bar text. The viewer tracks the selected chart and the grid shows its selection ring. `chartCopy.ts` uses a temporary blob URL to rasterise the chosen chart as a 2× PNG for the clipboard, then revokes the URL. The Excel webview's CSP in `excelEditorProvider.ts` allows `img-src blob:` for that local image.

`readRules.ts` reads sheet rules and differential styles, including extended data bars. `ruleFormula.ts` evaluates the supported formula subset. `ruleEngine.ts` compiles rule priority, range facts and dependencies from the sheet model. `cellRules.ts` combines rule results with base cell styles for the visible grid and invalidates affected facts after edits. `SpreadsheetViewer.tsx` uses `keptNotice.ts` for the quiet line below the formula bar. It lists undrawn chart kinds where known, pictures, shapes, icon sets and unreadable rules, and disappears when the list is empty.

Charts and rules are drawn from the file, never written. R21 covers viewing, selection and sheet changes without dirtying the document or writing the file. `readWorkbook.test.ts` guards input bytes through reading, series resolution and rule evaluation. For R22, `src/excel/chartsKeep.test.ts` compares saved chart and drawing parts, relationships, styles and themes byte for byte, along with worksheet bytes outside the edited cell, including `conditionalFormatting`, drawing references and `extLst`. It also checks that a save from a sorted view preserves those bytes. The cell-save exceptions are described in the editor provider contract above.

**Office previews (Sprint 124, #284; Sprint 125, #285).** One provider, `src/officePreview/officePreviewProvider.ts` (`OfficePreviewProvider`, configured per format by `WORD_FORMAT` and `POWERPOINT_FORMAT`: view type, part folder, wording, external apps, flag), serves `ritemark.docxViewer` and `ritemark.pptxViewer` and loads their own bundle, `media/office-preview.js` (`webview/src/office/`, built by `vite build --mode office`), not the shared `webview.js`. Before sending a file the host runs `src/officePreview/officePackageCheck.ts` — size cap (50 MB, the file is not read whole above it), CFB container (password-protected / legacy), ZIP central directory (damaged, entry count, unpacked size and ratio), then every part inflated in the host capped at its declared size + 1 byte, so a part that misstates its size is refused (Sprint 125) — and sends `loadError` with a plain title and detail instead of `load`. File-read errors additionally send `feedback: true`. The preview replies with `office:openFailureFeedback` on request, and the host checks the requested quote against the current error and opens the feedback sheet without a quote if that check fails. The deck bar uses `deck/open-failure-feedback` for its Publish failure notice with the same host check. In the webview, `components/viewers/docx/prepareDocx.ts` rewrites the package's XML before docx-preview 0.4.1 renders it (`docxXml.ts`: Word's page markers honoured only where present, the marker after a manual break dropped, PAGE / NUMPAGES marked for per-page numbers, empty embedded font faces dropped, unsupported content scanned); `officeFonts.ts` aliases missing Office fonts at 88 %. The Word and PDF viewers share `viewers/ViewerToolbar.tsx` and the pure `viewerLayout.ts`; Word zoom is a transform on a stage inside a sizer (CSS `zoom` gave inconsistent geometry), search uses the CSS Custom Highlight API over `documentSearch.ts` matches, driven from `components/FindBarShell.tsx` — the floating find bar the Markdown editor's `FindBar.tsx` also renders, so the app has one search UX. The PDF viewer (in `webview.js`) searches the same way (#344): `viewers/pdfSearchIndex.ts` indexes every page's text through pdf.js up front, and `viewers/pdfSearchDom.ts` maps a match to the rendered text layer's spans. The highlight colours live in `viewers/documentSearch.css`, which all three viewers import, because a rule in one bundle's stylesheet is absent from the other. Case-folded search helpers are shared with the transcript in `webview/src/utils/textSearch.ts`. The pre-commit hook, `build-prod.sh`, the extension-update file list and the bundle checks all know both bundles.

**PowerPoint (Sprint 125, #285).** `webview/src/components/viewers/PPTXViewer.tsx` draws each slide with `@aiden0z/pptx-renderer` 1.3.0's standalone `renderSlide` into its own list: slides stack in a scroller > sizer > stage transform like the Word viewer, and an IntersectionObserver draws only slides within 1.5 viewports (disposing the rest, which frees their chart canvases). `pptx/loadDeck.ts` parses with the renderer's ZIP limits, rewrites chart XML (`pptx/pptxXml.ts`: `varyColors` off on multi-series bar/line/area, the series name into an empty auto title), reads speaker notes from the notes slides (the renderer does not), aliases fonts installed nowhere (`officeFonts.installFontFallbacks`) and turns chart animation off via ECharts' `registerPreprocessor`. Search counts matches in the model's text per slide (own shapes only, not master/layout) plus the notes (`pptx/deckSearch.ts`), and highlights the words in drawn slides, whose own shapes are the last `slide.nodes.length` children (`pptx/renderedDeck.ts`). Links route through the host (`openLink` → `vscode.env.openExternal`, http(s) only). The bundle writes its third-party notices to `media/office-preview.NOTICES.txt` at build time. The `powerpoint-preview` flag is a kill switch: the editor stays registered and says the preview is off.

Entry point `extension.ts` registers all providers, commands, and views.

### Durable Agent Conversations (Sprint 109)

`src/conversations/` is the canonical owner of non-empty agent conversations. `ConversationStore` writes versioned records atomically under extension global storage, maintains a rebuildable index, isolates corrupt records, and protects deletion with tombstones plus one ephemeral process-lifetime Undo token per actionable native notification. Dismissing a notification releases its token and reserved record. The extension host owns this transient feedback through native VS Code information notifications and executes each Undo action even when the Conversations webview is closed; the webview owns only contextual persistent notices such as degraded storage state. `projectScope.ts` derives a stable project identity for single-root, multi-root, workspace-file, no-folder, and unassigned legacy records.

The sandbox boundary uses the exact-field `conversation/*` request/result/event union in `protocol.ts`. `ConversationController` alone enforces scope, canonical UUIDs, binding generations, persist-before-dispatch ordering, delete/Undo, migration, and runtime lifecycle checkpoints. User events carry a display-only prompt separately from the runtime prompt so hidden context never leaks into restored transcripts; one webview turn ID is preserved across runtime continuations. `UnifiedViewProvider` composes this controller, forwards typed messages, and owns only the bounded live-session pool, never durable storage rules.

Conversation naming is host-owned. `ConversationTitlePolicy` creates the immediate, deterministic first-prompt fallback and validates both 3–6-word generated titles and manual titles. After the first successful assistant response, `ConversationTitleGenerator` builds a fresh one-shot runtime through the shared `createRuntime(runtimeId)` factory, with tools disabled and Codex-style execution read-only, and disposes it after classification. Since Sprint 143 (#514) the session loads none of the person's own Claude settings, skills, `CLAUDE.md` or plugins and has no built-in tools (`settingSources: []`, `availableTools: []`), as idea review and the transcript insights do: the title comes from the conversation alone, in its language. It never borrows the interactive session or adds a classifier turn to the transcript. The controller applies the AI result only while the record still carries the exact fallback; `conversation/rename` checkpoints an explicit user title through the same exact-field protocol and therefore always wins a race with generation.

The webview is a projection. It may persist the selected canonical ID, up to five workspace-scoped Pin IDs, and harmless UI preferences through `vscode.setState`, but it must not persist a second transcript, writable history, or an "open thread" set. The permanent 56px conversation rail derives Pinned + current + Working/Needs you + three recent idle shortcuts from host summaries and remains present even when `parallelChats` limits live runtime capacity to one. The host-backed Conversations panel is the only durable list. Switching or closing the panel never deletes a record or disposes unrelated runtime work.

Each record owns a persisted project-scoped `identityColorSlot`. Allocation uses eight base rainbow families before deeper and softer rounds, never reuses a slot until all 24 are occupied, preserves the slot through Rename/Delete+Undo, and deterministically backfills pre-release Sprint 109 records. When all slots are occupied the least-recently-active slot is reused; title remains canonical identity while color is a recognition aid.

Live runtime context is separately bounded by `runtimeAttachmentPolicy.ts`: five conversation attachments when parallel work is enabled, one otherwise. Working, Needs-you, and current attachments are protected; starting work releases the least-recently-used non-current idle attachment and tells the webview that the next turn starts with a new context. If every attachment is protected, only Send is blocked with user-facing work-state copy. Extension deactivation checkpoints every attached Working/Needs-you record as Interrupted before runtimes are disposed. New/read/select/save operations remain unlimited.

**A chat keeps its model (Sprint 139, #417).** `composerPreferences.modelByRuntime` keeps, for each AI a chat has used, the model it last ran or the person last picked in it: saved at each accepted turn from the model the host resolved (`acceptRuntimeTurn`'s `modelId`), and by `conversation/set-composer-preference`'s optional `modelId` (a draft control: it doesn't move `lastActivityAt`, and the same pick writes nothing). It is read leniently (`decodeModelByRuntime`): 2.0.x ignores it, and an odd entry is dropped, never a quarantine. A reopened chat fills its own model first (`projectionToConversation`), then the open chat's pick and the catalog's default as before; `reconcileRestoredModels` falls back to the default for a model the catalog no longer offers, and the host names that once, before the turn, for all three AIs (`runtime/modelSubstitution.ts`; a chat with no saved model keeps Sprint 127 R6's check against Claude's app-wide pick). The app-wide Claude pick stays the starting model for a new chat. The same model means a compatible native continuation after a restart.

**What a chat changed (Sprint 155).** Every runtime reports the files its turn changed, never the ones it read, through the shared `RuntimeTurnResult.filesModified` (Claude Code) and `onCodexComplete`'s `filesModified` (Codex, OpenCode): Claude Code from its Write, Edit, MultiEdit and NotebookEdit tool calls (`AgentRunner.processAssistantMessage` via `runtime/turnFiles.ts`'s `claudeChangedFile`), Codex from completed `fileChange` items (`codexProtocol.ts`'s `changedFilesOfCodexItem`, the app-server v2 `ThreadItem::FileChange` shape `{ changes: [{ path, kind, diff }], status }`, a move counted at its new path; a `commandExecution` never counts), OpenCode from completed ACP tool calls of kind `edit` (`acp/acpTurnChanges.ts`, merging `tool_call` and `tool_call_update`'s `locations` and `diff` content). All three keep only workspace files (`workspaceFilesOnly`, the Sprint 103 rule). `completeRuntimeTurn` stores them on the turn's terminal event (`filesModified` on the assistant message or the failed/cancelled boundary), and `summarizeConversationRecord` folds them into the summary's `changedFiles` (newest change first, one entry per file, at most 50; each turn's event keeps at most 50 too, `MAX_TURN_CHANGED_FILES`), so the index answers "which chat last changed this file, and when" without opening a record (`ConversationController.changedFilesByChat` / `lastChatToChange`). Both fields are optional and read leniently: an older record or index entry has none and reads as a chat that changed nothing; an older build ignores them. A downgrade to an older build drops them: it rewrites the index (and any record it writes) without the fields, so after coming back those chats count as having changed nothing until they change a file again. Nothing rebuilds the index from the records. Claude Code counts a Write or Edit only on its matching `tool_result` that is not `is_error` (`processToolResultMessage`): a permission declined in ask mode and a failed edit both come back that way, so neither counts. `ActivityEventV1.fileReferences` is still never written.

**A chat's document on the sheet (Sprint 155, PR 2).** `views/chatDocuments.ts` (no `vscode` import) turns the index's `changedFiles` into each chat's document: the newest changed file that still exists (real paths; a gone file is skipped and never counted in "and N more"), with its icon from Ritemark's own file icon theme (`fileicons/ritemark-icon-theme.json`: fileNames, then fileExtensions longest first, then languageIds, then the default file icon; `light` associations first in a light theme). `UnifiedViewProvider` sends `chat-documents` (`{ documents: { [conversationId]: { path, name, more, iconUri } }, front }`, the icon as a webview URI under the extension's `localResourceRoots`, `front` the real path of the active tab's file), debounced, on a conversation change, a tab change, a file deleted, renamed or created, and a theme change; an unchanged message is not sent again. The webview draws the icon as a CSS mask in the text colour (`ChatDocumentIcon.tsx`) and orders All chats by `front` (`chatDocument.ts`'s `orderByFrontDocument`). The icon's click sends `chat-document:bring-forward` with the chat's id only; the host looks the document up again and runs `bringDocumentForward`: the open tab is revealed in its own group with its own editor (`vscode.openWith` with the tab's view type), or the file opens (`vscode.open`, editor associations) and moves to the row's end (`moveActiveEditor` `{ to: 'last', by: 'tab' }`) when it isn't already there. Nothing else brings a tab forward or changes the chat.

Legacy localStorage is read-only after monotonic host cutover. `LegacyConversationMigrator` imports known single-root records into that project, sends ambiguous/global records to the explicit unassigned bucket, fingerprints content for idempotent dedupe, and preserves source conflicts rather than overwriting them. `durableAgentConversations` is an experimental default-on kill switch; after host authority exists, flag-off uses host compatibility presentation and never returns to dual writes.

### Runtime continuation (Sprint 110)

Durable transcript and provider memory are separate authorities. Each conversation may hold a host-only `continuations[runtimeId]` descriptor containing an opaque native reference, exact project/runtime/version/model/policy/auth compatibility binding, and `coveredThroughEventId`. The descriptor map is never projected to the webview. `runtime/continuation.ts` owns compatibility, HMAC fingerprinting, redacted diagnostics, and the shared `RuntimeContinuationRequest`/state contract; `conversations/contextPack.ts` owns one deterministic 32,000-byte transcript fallback for all runtimes.

Continuation remains lazy: selecting or reading a conversation performs no runtime/auth/network work. On an accepted Send, `UnifiedViewProvider` excludes the new user event from context, tries only that runtime's exact-compatible native descriptor, and otherwise opens a fresh session with canonical user prompts plus completed assistant text. Tool/progress/approval/plan state, hidden prompts, partial responses, provider history, and attachment binaries are never replayed. Claude uses SDK `resume`, Codex uses `thread/resume`, and OpenCode uses capability-gated ACP `session/resume`; ACP `session/load` is forbidden because it replays provider history into the canonical transcript boundary.

Dispatch certainty is append-only host state: the store atomically saves user text plus `not-sent`, writes `ambiguous` before transport, and appends `accepted` only after runtime-specific provider evidence. Coverage advances atomically with a completed assistant final. Any ambiguous/accepted turn without a saved final invalidates only that runtime's descriptor and uses fresh fallback next time. A per-conversation execution token plus controller lifecycle checks reject callbacks from an agent superseded by a handoff. The webview receives only truthful continuation status and durable transcript boundaries.

### Comment tasks (Sprint 117)

#### AS IS (Sprint 117)

`src/commentTasks/` is the canonical owner of *"this comment was handed to an agent"*. Before this sprint that fact lived in three places that could disagree — an optimistic editor flash, a module-global map in the editor webview, and a `commentTasks` slice in the AI sidebar store — and none of them survived a reload. Now there is one host ledger and everything else is a projection of it.

| Module | Owns |
|---|---|
| `commentTasks/types.ts` | `CommentTaskRecordV1`, its codecs, the per-document `CommentTaskProjectionV1`, and the lifecycle transition table |
| `commentTasks/protocol.ts` | The exact-field request/result/event union, `decodeCommentTaskRequest`, `commentTaskError`; the only place webview JSON becomes a task request |
| `commentTasks/CommentTaskStore.ts` | Durable records, index, quarantine, per-document query, transitions, retry/cancel, rename rewrite, retention |
| `commentTasks/CommentTaskController.ts` | Task identity and lifecycle. No `vscode` import — every dependency is injected, so acceptance and lifecycle run in Node tests |
| `commentTasks/commentTaskPrompt.ts` | The one prompt builder for one or many comments (the webview's `buildAgentTaskPrompt` and the rail's prose prompt are both deleted) |

Records live under `<globalStorage>/comment-tasks/v1/` with `records/`, `quarantine/`, and `index.json`, reusing the `ConversationStore` file pattern exactly: injected filesystem, one serialized mutation tail, `tmp-<id>`-then-rename writes, quarantine instead of deletion for anything unreadable, and a rebuildable index. A record holds the frozen task inputs and the current lifecycle — never transcript content, tool payloads, approval capabilities, or attachments. Terminal records expire after 30 days, and the store keeps at most 500 (oldest terminal first).

Composition: `extension.ts` constructs the store and controller once at activation beside `ConversationController`, exports both, and calls `sweepOnActivation()`: `recoverUnfinished()` first, so work abandoned by a crash or a quit becomes an honest `interrupted` instead of a task that looks queued forever, then the store's retention `prune()`. Both run in the background and log failures instead of throwing. Retention runs once per activation; the 24-hour repeat in D4 is not implemented, so a window left open for weeks prunes on its next launch. `RitemarkEditorProvider` indexes editor webviews by canonical document URI, forwards every `comment-task/*` message to the controller with a URI + `scopeId` document identity, republishes the ledger on editor `ready`, and follows `workspace.onDidRenameFiles`. `UnifiedViewProvider` owns the sidebar half: it remembers which conversation is open, resolves the destination (revealing the sidebar and waiting up to 5 s for its first report), gates on shared runtime availability, waits for a real enqueue verdict (10 s), reveals a bound conversation on demand, cancels a task's turn, and feeds turn-started / attention / terminal events back into the controller.

```text
editor webview                    extension host                         AI sidebar webview
──────────────                    ──────────────                         ──────────────────
comment-task/destination-preview →  the document's chat (Sprint 155 rules), title
                                 ←  caption only, no picker
[Send]
comment-task/accept  ──────────→   validate ids in the TextDocument
  requestId, surface, alias,        canonical URI + scopeId
  comments[]                        runtime availability (shared policy)
                                    destination = the document's chat (3 rules)
                                    persist `accepting`
                                                       comment-task/enqueue ───→ queue of THAT
                                                                                 conversation
                                                       ←── comment-task/enqueue-result
                                                            queued | full | no-conversation
                                    persist `queued`
                 ←── comment-task/result { ok, taskId, destination }
                                                                          agent-execute
                                                                          (taskId, host turn id,
                                                                           source path)
                                    conversation turn events
                                    → transition by (taskId, generation)
                                                     × (conversationId, turnId)
                 ←── comment-task/projection (full snapshot, one document)
```

`comment-task/result` correlates by `requestId`; `comment-task/projection` is a full snapshot for one document, posted only to that document's editor webviews. Two further messages complete the loop: the sidebar posts `comment-task/dequeued` when a user removes a queued item (the host records `cancelled`), and the editor posts `comment:recover` — deliberately outside the `comment-task/` prefix so the protocol decoder never sees it — which the editor provider maps to `ritemark.claudeLogin` / `ritemark.codexLogin` / `ritemark.aiSettings`.

**Invariants.**

- **The host owns identity and lifecycle.** Webviews capture intent and render a projection. They mint no task IDs, keep no status map, and never decide a destination.
- **A transition follows the table in `types.ts`,** per binding generation; anything else is rejected and logged. A retry bumps `bindingGeneration`, mints a new turn ID, and appends the previous outcome to `history`, so a late callback from the old attempt cannot move the new one.
- **Every event names its binding.** Lifecycle is derived from the conversation record for the exact `(conversationId, conversationTurnId)`. A terminal event can no longer finish every running task in a conversation (audit F22), and events for another turn, another generation, or an unknown task are ignored.
- **The destination is the document's own chat** (Sprint 155, experience 45; replaces D5's "the conversation open in the AI sidebar"). `commentTaskDestination.ts`'s `pickCommentTaskDestination` applies three rules: (1) the chat that last changed that document; (2) otherwise the open chat, but only if it hasn't changed another document; (3) otherwise a new chat, named from the comment's words (`chatNameFromComment`: no @mention, up to six words) and given that name when its first turn starts. A waiting or working comment task counts as its chat's newest change, so two comments in a row or a batch make one chat (a new chat's id is chosen by the host and passed in `newConversation.conversationId`). Only files that still exist count; chats from before Sprint 155 have no record and count as having changed nothing. Preview and send ask the same function (`CommentTaskController.resolveDestination`), so the caption and the send agree; retry keeps the task's own chat and asks the rules again only when that chat is gone. A task for a chat that isn't open queues there through the card's path (`_enqueueCardTask`: the sheet is shown without focus and its open chat never changes; a chat only in history is loaded in the background), after the card's room check (`_canAttachRuntime`). With no room it does what a card's task does (`BoardController.tryStart`: the card waits, "Starts when the AI sidebar has room", and starts when a turn ends): the task is recorded as `accepting` with `waitFor: 'capacity'`, the comment says "Starts when the AI sidebar has room", and it is handed over oldest first when any turn ends and there is room (`startWaitingTasks`); a restart turns it into `interrupted` with Retry, as any unfinished task. A chat that already holds a handed-over task needs no room of its own. Routing and hand-over run one comment at a time per document (`serializeDocument`), so comments sent at once share one chat; only this project's tasks count (`scopeId`); and when the store mints a new chat's permanent id, every unfinished task naming the client id follows it (`applyConversationCanonicalId` → `CommentTaskStore.rebindConversation`). Retry tells a gone chat from an unreachable sheet: `_enqueueCardTask` answers `unreachable` for a timeout, a sheet that isn't ready or a message not delivered, and only a real "Conversation no longer available" for a chat with no record makes the rules pick again. The Send surface asks for its caption again on every projection and every turn's end (`comment-task/destination-stale`), so caption and send agree. A toast says where it went (`_ritemark.briefToast`: "Sent to “<chat>”" / "Sent to a new chat, “<name>”"). No picker, no confirmation dialog; the task keeps its canonical `conversationId` whatever the person opens next.
- **Source binding is canonical URI + project `scopeId`,** never the display-only relative path. Only `file:` documents can be dispatched; `untitled:` is rejected with a "save the document first" recovery. In-app renames follow; external moves are not guessed at.
- **No success before acceptance.** The editor reports `queued` only after the record is durable *and* the sidebar has reported a real enqueue outcome. A full queue answers `queue-full` and leaves no record behind.
- **The agent's answer is a projection.** The bounded completion summary lives in the record and the comment bubble; the user's note, the anchored text, the Markdown carriers, and exports are untouched.
- **Comment identity is stable for both kinds.** Anchored marks and standalone notes both carry `data-comment-id`; legacy comments are upgraded in one undoable transaction at dispatch, and duplicate IDs are re-minted.
- **One availability derivation.** `src/runtime/availability.ts` holds `deriveRuntimeAvailabilities`; the host imports it for the acceptance gate and the sidebar re-exports it, so a signed-out runtime says the same thing in both places.
- **`comment-callouts` stays the only flag** and stays default-on. Flag-off answers `feature-disabled` and sends no projection; comment tasks additionally require the durable conversation store (`rolloutMode !== 'legacy'`), because without host-canonical turns there is no turn identity to bind to.

**Deleted by this sprint** (do not reintroduce): `comment:send-to-ai`, `comment:submit`, `comment:task-status` and `broadcastCommentTaskStatus`, the editor's module-global comment-status map, the sidebar store's `commentTasks` slice with `setCommentTaskStatus` / `clearCommentTask` / `finalizeCommentTasks`, the sidebar's silent destination picking, the webview prompt builder, the rail's "Sent" flash, and the menu's "Queued N tasks" banner.

**Ergonomics (R10).** Two reusable webview primitives landed with the same sprint: `components/comment/ResizableComposer.tsx` (native `resize: vertical`, minimum two rows, maximum `min(8 rows, 40vh)`, footer outside the scrolling area) and `components/comment/AgentMentionPicker.tsx` (a `role="listbox"` opened by `@` at a word boundary, offering exactly `COMMENT_AGENT_ALIASES` with labels from the shared `ALIAS_LABEL`). `components/comment/commentTaskCopy.ts` is the single pure state→text mapping; every state has a glyph and a sentence, so nothing is signalled by colour alone. v1.12.0 Sprint 122 reuses the composer primitive for the agent composer rather than writing a second one.

#### TO BE — deliberate gaps carried out of Sprint 117

| Gap | Where it bites |
|---|---|
| `comment-task/cancel` is decoded and handled, but no webview surface sends it | The protocol branch is unreached; `design.md` gives no state a Cancel action (Stop in the sidebar produces `cancelled`). Confirm with Jarmo whether the editor should expose one. |
| D3's bounded 1 s re-check before `document-not-synced` | The controller does a single containment check, so a Send immediately after an edit can answer `document-not-synced`. It is retryable, so the user is told the truth, but the bounded wait is absent. |
| D6's persistent ready-queue for enqueues | A sidebar that hydrates later than the 10 s window fails the task as `destination-not-found` instead of delivering late. |
| A deleted destination conversation | `interrupted(conversation-deleted)` exists in the record, the projection, and the comment copy, but nothing detects the deletion and transitions the tasks bound to it. |
| `runtime.approvalMode` frozen to `auto` | The per-conversation Ask/Auto toggle is webview state the host cannot read. Honouring it requires the sidebar to report autonomy — a contract change, so it goes back to Jarmo. |
| Cancel normalisation (F24) has no automated test | The decision lives inside `UnifiedViewProvider`'s `agent-execute` closure with no pure-function seam. Needs the three-runtime manual cancel matrix and a `debugTrace` of what Claude's `session.cancel()` delivers to `onComplete`. |
| No live end-to-end pass | Verification is compile plus unit tests. The narrow-width marker geometry is arithmetic against the current `.ProseMirror` layout, not measured on RunDev, and no React rendering harness exists for the picker/composer keyboard matrix. |

Sprint 130 (task board) built Give to agent on this path and closed four audit gaps for comment tasks too: an answered approval or question reports `running` again (G3); Codex and OpenCode results come from the turn's last message, not everything streamed (G4); a queued task can only be removed, not edited (G5); a dispatch exception records `failed` (G6). Turn events now go to a list of task listeners (G1) and `comment-task/enqueue` can open a new conversation without activating it (G2). The gaps in the table above are unchanged.

### AI output reporting (Sprint 126)

*Since Sprint 140 both entry points open the feedback sheet as an AI issue (see *The feedback door*); `reportStatusBar.ts` keeps only the command id, and the modules below are the sheet's e-mail route.*

Microsoft Store policy 11.16 requires a working way for a user to report inappropriate generated output. Two entry points — a status bar item at right/priority 99 (between the AI status at 100 and scheduled tasks at 98) and an entry in the AI Information dialog — open one webview dialog. Both route through the host: the AI Information entry sends `report/request-open` rather than opening locally, because the host is the only side that knows the app version.

| Module | Role |
|---|---|
| `src/reporting/composeReport.ts` | Pure builder. Its **signature is the privacy contract** — see below. |
| `src/reporting/reportCopy.ts` | Every user-visible string, so the honesty rule is assertable in one test. |
| `src/reporting/reportTransport.ts` | `mailto:` construction and the encoded-length bound. Imports no `vscode`; takes `openExternal` as a string function, so it runs under `tsx` in a plain Node test. |
| `src/reporting/protocol.ts` | Typed `report/open-mail` message and result, validated field by field. |
| `src/reporting/reportStatusBar.ts` | The status bar item and its command. |
| `webview/.../reporting/ReportDialog.tsx` | The window, reached both ways. |

Two properties are worth keeping when this code is touched.

**The payload bound is a signature, not a filter.** Neither entry point has a model output in hand, so `composeReport` is never *given* a conversation, a document, a path, a workspace name, a runtime or a credential. It carries a timestamp, the app version and platform, and what the user typed. Widening `ReportContextV1` turns a construction guarantee back into a filtering problem; the negative tests exist to make that decision visible rather than silent.

**Ritemark never claims delivery.** It hands the report to a mail client and learns nothing more — `openExternal` resolving true means the OS accepted the URI, not that a compose window appeared. So no string may say sent/delivered/received, the report text and a Copy control stay on screen in *every* outcome, and the support address is permanently visible. The copy fallback is a first-class state with its own test, because a reviewer on a clean Windows machine with no mail account will land there.

Over `MAILTO_MAX_URL_CHARS` (1800 encoded) the transport returns `too-long` **before** opening anything: handlers truncate long URLs silently, which would drop exactly the content being reported.

### Modal layering (Sprint 126)

`DialogContent` and `DialogOverlay` sit at **z-80**. Before this they were z-50, below `ThreadRail` and `DocumentHeader` (z-60) and the Comments menu (z-70), so app chrome painted over modals; `ConversationsPanel` had a private workaround that shifted and shrank its dialog to dodge the 56px rail. z-80 stays *below* the z-90/z-100 popovers, which must remain visible when they open from inside a dialog — that ceiling is deliberate.

Below 640px a dialog goes full bleed: no inset, no rounded corners, no border. The AI sidebar is typically 280–500px, where a centred card spends its width on margins and then clips its own prose.

### Focus rings and the control catalogue (Sprint 146)

**One input mode decides every ring.** `webview/src/components/ui/input-mode.ts` (`watchInputMode`, started once in `main.tsx` and in `office/main.tsx`) marks each webview `keyboard` or `pointer` on `<html>` (`data-input-mode`), from the capture phase, before any control handles the input: pointer after a press of a mouse, pen or finger; keyboard after a key that isn't a modifier alone or a shortcut, a click no press made, or the focus coming back into the page from outside it with no press of the page's own (a workbench key the page never heard may have brought it; Codex on #621). Before any input the page is in keyboard mode. The rings read it:
- Tailwind's `focus-visible:` variant matches only outside pointer mode (a plugin in `tailwind.config.ts`), so every `focus-visible:` utility is the keyboard's;
- the hand-written `:focus-visible` rings (`index.css`, `home.css`, `welcome.css`) carry the same `:where(:root:not([data-input-mode="pointer"]))` prefix (`:where()`, so no rule's rank changes);
- in pointer mode no element but a field draws even Chromium's own outline (`index.css`);
- a field (Input, Textarea, the composer, the editor, Settings' fields) keeps its focus look in both modes, whether written with `focus:` or `focus-visible:` (the variant matches fields in both);
- `inputMode.test.ts` fails on any hand-written `:focus-visible` rule without the prefix;
- a tooltip opens on focus only in keyboard mode (`ui/tooltip.tsx`, `focusOpensTooltip`).

So menus and Select give the focus back to their trigger after every close, as Radix does (decision 1): after a mouse pick the trigger has the focus with no ring and no tooltip, and Tab carries on from it. 2.1 RC3's ring after a mouse pick came from Chromium's `:focus-visible` guess on that script focus. Sprint 146's PR 1 (#585) withheld the focus instead (`close-focus.ts`); PR 2 grew it into the tracker. A screen gets no focus logic of its own: Share's menu only points the focus at the real Share button (`header/ExportMenu.tsx`).

**The control catalogue.** `webview/src/components/catalogue/` draws every control `components/ui/` exports in every state, one copy per cell (`catalogueRows.tsx`; `catalogueCoverage.test.ts` fails on an exported control with no row). It is a page type of its own in the one bundle (`data-editor-type="control-catalogue"`), opened by `src/views/ControlCataloguePanel.ts` at activation only when Ritemark starts with `RITEMARK_CONTROL_CATALOGUE=1` and its flag, `control-catalogue`, is on (`stable`: ON, a code-level kill switch, not in Settings): no command, menu, palette entry or serializer (decision 5). It needs no AI, folder or network and sends the host only its ready note. `scripts/qa/control-states.mjs` reaches each state with real CDP input, captures it at device pixels in both themes and compares it with `docs/development/control-baseline/` (the Experience lead's approved images); the PR template asks for its result on a PR that touches a control, and Gate 1 runs it on the candidate.

### Google Docs publishing (Sprint 119)

A Markdown file can be published as a Google Doc and later synced to the same Doc. The design is one-way: Ritemark writes and Google Docs receives. Nothing is read back into the Markdown. The decisions and their evidence are in `docs/development/releases/v1.12.0/sprint-119-google-docs-publishing/research/integration-decisions.md`.

| Module | Role |
|---|---|
| `googleDocs/config.ts` | OAuth client id and secret, compiled in by esbuild `define` from `RITEMARK_GOOGLE_CLIENT_ID` / `RITEMARK_GOOGLE_CLIENT_SECRET` (a runtime env var of the same name overrides them for RunDev). Neither is committed or treated as a secret: a desktop client cannot keep one. A build without them shows "unavailable in this build". |
| `googleDocs/oauth.ts` | Installed-app flow: system browser, loopback on `127.0.0.1` with an OS-assigned port, S256 PKCE, one-time `state`, a 5-minute attempt timeout. The desktop Picker is the same flow with `trigger_onepick`. Also `fetchWithDeadline`: every Google request, body included, has a 60 s deadline. |
| `googleDocs/GoogleApiClient.ts` | The only Drive/Docs calls, all scoped to `drive.file`. One refresh-and-retry on 401. `mapHttpError` turns HTTP results into `GoogleDocsError` codes. There is no listing or search beyond finding Ritemark's own tagged file. |
| `googleDocs/GoogleAccountService.ts` | Tokens and identity in `SecretStorage` (`ritemark.googleDocs.account.v1`). Serialized refresh; `reauthorize` state on `invalid_grant`; disconnect revokes at Google first. The template choice is in `globalState`. |
| `googleDocs/GoogleDocsBindingStore.ts` | File URI → Doc link records in `<globalStorage>/google-docs/v1/bindings.json`: temp-then-rename writes, a last-good copy, corrupt files set aside and never guessed around, and rename with collision refusal. |
| `googleDocs/mapper.ts` | Editor export HTML → Docs API requests in four passes: text with placeholders, styles and one bullet run per list, tables and images at placeholders, then table cells. |
| `googleDocs/imageStaging.ts` | A local image is uploaded to the user's Drive and shared by link only while Docs copies it, then unshared and deleted. `insertInlineImage` caps a data URI at 2 KB, so there is no inline route. |
| `googleDocs/GoogleDocsPublisher.ts` | Create and Sync. Create tags the file with `appProperties` so a lost response is recovered rather than duplicated. A template copy keeps only its first tab, renamed after the new Doc, because Docs writes and Sync address only that tab. Sync checks account, trash and `revisionId`, writes with `requiredRevisionId`, and skips an unchanged source (sha256 of the normalized HTML). |
| `googleDocs/GoogleDocsController.ts` | Owns every decision and all user-facing copy. It has no `vscode` import: UI, transport and flag are injected, and `vscodeGoogleDocs.ts` composes it. Confirmations, progress and results use native modals and notifications. |
| `googleDocs/protocol.ts` | Exact-key decoding. The editor sends `google-docs/publish {html, title}`, `open`, `unlink`, `open-settings` and `request-projection`; Settings sends `connect`, `cancel`, `disconnect`, `choose-template` and `clear-template`. **A webview can never name a destination file**: the host takes it from its own link record. |

Webviews see only projections: `GoogleDocsDocumentProjection` (state, Doc URL, title, last sync time, bound account email, stage) for the editor's Export menu, and `GoogleDocsSettingsProjection` for the Settings card. No token, account id, file id or revision leaves the host. `ritemark.aiSettings` accepts an optional section (`'google-docs'`), so an action can open Settings at the card. The flag is `google-docs-publishing`: experimental with a default-on setting when it merged, `stable` since 2026-09-22, when Jarmo decided it ships fully in v1.12.0.

Publishing reuses the Word and PDF export HTML (`preprocessTableHTML` → Mermaid and SVG inlining) and passes it through `export/v2/htmlPipeline.ts`, so comments are stripped at the same chokepoint.

#### TO BE — known limits carried out of Sprint 119

| Limit | Why |
|---|---|
| A checked task item arrives unchecked | The Docs API creates checkbox bullets but cannot tick one. |
| A mixed list takes one bullet style | A Docs list has one preset, so bullets nested under a numbered item show `a.`/`b.` glyphs. |
| Sync writes only the first tab | Tabs a user adds in Google Docs later are left alone, and are not overwritten. |
| Equations are pictures; math in a table cell goes as its source (Sprint 138) | The Docs API cannot create equations, and table cells are filled with text only. |

### Agent Chat links and conversation actions (Sprint 122)

**Links in a reply.** Chat content is model-authored, so a link in it is a request, never an instruction. The trust boundary:

| Side | Module | Knows |
|---|---|---|
| Webview | `components/ai-sidebar/chatLinks.ts` | Syntax only: web (`http`/`https`), local path, `unsupported` (any other scheme, named), or none. `chatLinkMenu()` is the per-destination menu table. No filesystem access. |
| Host | `src/views/chatLinkTargets.ts` (no `vscode` import) | Resolves a local path with `realpath` against the workspace root: project file / project folder / outside file / outside folder / missing / inaccessible / needs a folder. A symlink that leads out of the project is *outside*. `isChatLinkActionAllowed()` is the only gate: only a project file is opened; anything outside is at most located in Finder or copied. |

`UnifiedViewProvider` handles `chat:open-file` (a click: open, reveal in the project tree, locate in Finder, or a message), `chat:link/resolve` → `chat:link/resolved` (the menu asks what a path is), `chat:link-action` (menu items; re-resolved and re-checked before acting — what the menu showed is not a permission), and `chat:link-unsupported` (a notification with **Copy link**). `openExternal` still accepts http/https only. The menu is `ChatLinkMenu.tsx`, opened by right-click, Shift+F10 or the Menu key.

**Conversation actions.** `conversationActionsModel.ts` holds the five-pin limit, the pin labels and the "Stop and delete" rule; `ConversationDialogs.tsx` holds History's rename and delete dialogs and the hook that owns them. History (`ConversationsPanel`), the thread rail and the new `ConversationHeader` all use these, and the store takes its limit from the same constant. The header's actions sit behind a ⋮ `ui/dropdown-menu`.

**Composer.** Until the person sizes it, `ChatInput` fits its text up to Sprint 117's `composerBounds` ceiling (8 lines or 40vh). `ComposerResizeHandle` on the card's top edge is an ARIA window splitter: drag or arrow keys set an exact height (arithmetic in the pure `composerResize.ts`), double-click returns to fitting the text, and the chosen height is kept per surface for the session. Every height is also capped by the room left in the sidebar column, less a strip of conversation, so the controls row can never be pushed out of view.

`ui/button.tsx` forwards its ref (so a Button can be a Radix trigger), and `index.css` has one zero-specificity rule giving every clickable element the pointer cursor.

---

### Browser Recent (Sprint 131, #195)

The Browser container's **Recent** list (`browser/BrowserPanelProvider.ts`, store `browser/BrowserHistoryStore.ts` in `globalState`, MRU 25) is fed by the browser bridge's only **push from the workbench into the extension**. Every other bridge command, in patches 009 and 010, is a pull: the extension calls a `workbench.action.browser.*` command.

```
patch 009  RitemarkBrowserHistoryContribution (a BrowserEditorContribution, one per editor pane)
  onDidNavigate / onDidChangeTitle of the shown tab, plus once when a tab is first shown
  → ICommandService.executeCommand('ritemark.browser.didNavigate', { kind, pageId, url, title, failed, ephemeral })
extension  browser/browserNavigationRecorder.ts (no vscode import; every rule unit-tested)
  validate → drop private sessions, failed loads, non-http/https/file, > 8,192 chars
  → same document in that tab (reload, tab switch, #anchor) = title update only
  → otherwise wait 1 s (a redirect hop or a page left at once is dropped) → store.record(url, title)
  → titles taken for 10 s after the navigation; Chromium's fallback titles ignored
```

- **Since VS Code 1.142 (Sprint 135),** a share is an agent *audience* on the browser view (`setAudience`), not Playwright page tracking. Upstream's `sharingState` reads Unavailable whenever VS Code's own chat is off, so 009 reads the audiences itself (`ritemarkSharedWithAgent`) and the AI's page context never depends on Copilot Chat. Reading and acting go through one Playwright session, `RITEMARK_PLAYWRIGHT_SESSION = 'ritemark'`, so a summary's `aria-ref`s match the actions that follow; a page the person shares has a wildcard agent audience, visible to that session. Upstream's own browser chat tools stay VS Code's; Ritemark's commands and payloads did not change.
- **Rules live in the extension, the patch is a pipe.** The patch sends only what the workbench alone knows (`failed` from `model.error`, `ephemeral` from `model.storageScope`). Filtering can change in an extension release.
- **Version skew.** A missing listener is a caught `executeCommand` rejection, logged at trace level. The extension never runs without the bridge: extension updates require their own app version (`minimumAppVersion`), and the extension preflight refuses any diff that touches `patches/`.
- **One entry per page.** `historyKey` = normalized address without its `#fragment`; entries saved by earlier versions merge on the next visit. `openInIntegratedBrowser()` no longer writes to the store; the page is recorded when it loads, at the address it ends on.
- **Pages loading in hidden tabs** are recorded when the tab is first shown, not while hidden. Deleted `file:` entries are pruned when Recent is shown (only `FileNotFound` removes one).

### Which page the AI acts in (#658)

A turn's browser actions go to the page the turn was given, found by its id, never to whichever tab is in front when the action runs. Before #658 the context was taken once per turn but every action looked up the active tab again, so a popup or another desk brought forward during the turn took the AI's clicks and keys, and navigate loaded an address into the first browser tab when a document was in front.

```text
UnifiedViewProvider (turn start)  browserTurnPageFor(conversationId).startTurn(page)
    page = the page the turn's browser context came from, else BrowserContextStore.activePageId() (none with a document in front)
ritemarkTools.ts  every browser tool: optional page_id; onPage() sends { pageId, requireShared?, knownPageIds? }, or { newTab } for navigate with no page
    Claude: claudeMcpServers(groups, page)   Codex: codexToolCall(..., page)   OpenCode: handleIpc(..., page of the session mid-turn)
patch 010  resolveRitemarkPageTarget (common/ritemarkBrowserPageTarget.ts): by id, or the page-gone error; never the active tab instead
    no action brings a tab forward: an input action on a page whose tab is not the front tab of a group is refused at once
    (judged from editorService.visibleEditorPanes, not model.visible); refusals carry the page id alone; results carry pageIds and newPages
patch 009  getActiveSummary / captureActiveViewport take { pageId }, so the context's summary is the page its metadata named
```

- **One holder per conversation** (`BrowserTurnPage`, `browser/BrowserActionTools.ts`). Claude keeps its session's first MCP server, so the tools read the holder when they run.
- **A page the AI was not given** (a sign-in popup its click opened) is named in the next result: its id alone while it is not shared, title and address once it is. The AI acts in it only with `page_id`, and only once it is shared (`requireShared`); no action shares it. A popup does not inherit its opener's share (upstream: child views "do not implicitly inherit agent access"; seen live, 5 Nov).
- **No page:** click, fill, type, scroll, snapshot, back, forward and reload return an error without reaching the browser; navigate with an address opens a new tab, which becomes the turn's page.
- **A declined page** (Not now in the share wait) is dropped on purpose (`pageAfterShareWait`): the turn has no page and never falls back to it as the page in front.
- **OpenCode** gets no browser context, so its turn's page is the page in front when the turn starts. Its adapter's requests name no conversation: the page is that of the session mid-turn (taken around the prompt only, after setModel); two sessions mid-turn with different pages are refused the browser, and when one ends the other keeps its own page (one shared browser, D2).

### The share question (Sprint 134, #455)

Whether to share a web page with the AI is asked on the AI's sheet, above the message box, not in a dialog. Upstream's "Share with Agent?" dialog was modal: it blocked the tab row until it was answered (#455). When and whether Ritemark asks did not change. Only where it asks did.

```text
UnifiedViewProvider  polls the browser tab in front every 1.5 s, only while the sheet is shown
  → BrowserContextStore.ensureSharedForActiveTab() → ShareQuestionChange
      calls 009's workbench.action.browser.ensureActiveBrowserShared with no argument
        shared already, or the person shares pages without asking → shared, nothing asked
        otherwise → needsAnswer: true, no dialog
      → show {pageId, title}  → posts browser:share-question to the sheet
      → clear                 → posts browser:share-question-clear (another page in front, or none)
      → unchanged
sheet  ShareQuestionCard.tsx: Share this page / Not now, and the box "Share pages I open in Ritemark without asking"
  → browser:share-answer {pageId, answer: 'share' | 'notNow', withoutAsking}
host  BrowserContextStore.answerShareQuestion(pageId, answer, withoutAsking)
  → ensureActiveBrowserShared({ pageId, answer, withoutAsking })
      share   → the model's shareWithAgentAnswered(withoutAsking): what upstream's Allow does
      notNow  → nothing shared
      a pageId no longer in front → stale: true, nothing shared
```

- **The three messages are typed** in `views/agentSidebarProtocol.ts` (`BrowserShareQuestionMessage`, `BrowserShareQuestionClearMessage`, `BrowserShareAnswerMessage`), and `decodeBrowserShareAnswer` checks every answer field.
- **Only an answer marks a page as asked** for the session. A page left unanswered when another comes in front stays unshared and is asked about again when it comes back. Share and Not now both mark it; Not now is today's Deny.
- **Patch 009 takes the answer.** `shareWithAgentAnswered` sits beside upstream's `setSharedWithAgent` in `contrib/browserView/common/browserView.ts`. It mirrors Allow's path: the network policy's check and notice first, the stored choice (`browserView.shareWithAgent.dontAskAgain`) only with the box, then sharing. The model's `ritemarkSharesWithoutAsking` reads that stored choice.
- **The consent boundary stays** (Sprint 67 D5). `buildTurnContext` sends nothing about a page that is not shared, so a message sent while the question waits goes without the page.
- **Three paths keep upstream's dialog:** annotation mode on an unshared page, the control question (010's `ensureControlConsent`, then the share it needs) and upstream's own "Share with Agent" toggle. Each answers a click of the person's own, so it blocks nothing they did not start. Known limit: on a page not yet shared, Allow Control is followed by upstream's share dialog, so the person is asked twice. That was so before this sprint, and it stays.
- **A hidden sheet asks nothing.** The poll runs only while the sheet is shown, so the question never waits where nobody sees it; nothing is shared meanwhile.
- **A reloaded sheet** (`sheetReloaded()`) gets a waiting question again on the next poll.

### Task board (Sprint 130, #119)

Each project folder has one task board. Its cards are Markdown files in the folder, `.ritemark/tasks/<slug>.md`, so the board travels with the folder (git, sync tools, a copy on another computer). What happens on this computer (which conversation a card runs in, the state of its turn) is a separate, machine-local ledger. Two surfaces show the board: the Tasks side bar (`views/TasksViewProvider.ts`) and the Task board tab (`taskBoard/TaskBoardPanel.ts`). A third, the card page, is the Ritemark editor in card mode.

| Module | Owns |
|---|---|
| `taskBoard/cardTypes.ts` | The card model and limits, with no imports, so the webview can share it |
| `taskBoard/cardFile.ts` | Parse and serialize (`ritemark: task/1` front matter + the Markdown body byte for byte), unknown keys kept, `rankBetween`, ids, `cardFileName(title)`, `splitCardText` / `spliceCardBody` |
| `taskBoard/BoardStore.ts` | The folder: injected file system, cache, one serialized mutation tail, atomic write, exclusive create, trash, echo suppression. Reads and writes a card that is open as a page through its `TextDocument` (`CardDocuments`). A re-read (the watcher, Try again) reads outside the tail, one at a time per file and at most two at once across files, and is applied under it only if the store hasn't changed that file meanwhile; otherwise the file is read again (Sprint 145, #597) |
| `taskBoard/BoardController.ts` | The rules, with no `vscode` import: who moves next (derived, never stored), Your calls, the badge, the Doing limit, the conflict guard, waits that start by themselves, archive and the Done window, idea review, and the operations behind the agents' board tools. Agents cannot mark a card done or delete it |
| `taskBoard/CardTaskStore.ts` + `CardHandoffLedger.ts` | Give to agent: one record per card under `<globalStorage>/task-board/v1/<project key>/`, the turn's lifecycle from the AI sidebar's task events, the result written back onto the card |
| `taskBoard/boardPrompt.ts` | The one card prompt: `displayText` (the user's request) and `prompt` (adds the card line when the runtime has the board tools) |
| `taskBoard/ideaReview.ts` | Review with {Agent}: one tool-free call through `runtime/oneShotTurn.ts` (shared with conversation titles), strict JSON parsing |
| `pictures/chatgptPicture.ts` + `chatgptPictureHost.ts` | Pictures with ChatGPT (2026-11-18): the picture bar's `picture/check`, `picture/make` and `picture/cancel`, for a document and a deck. ChatGPT's readiness first (not signed in: the AI's sheet opens on ChatGPT's own sign-in card, nothing sent), then one read-only, approval-refusing Codex turn through `runOneShotTurnResult` (it takes `attachments` and an abort `signal`, and returns `picturesMade`: Codex's `imageGeneration` items, reported by `CodexRuntime` through `onCodexComplete`). The saved file is read only from a `generated_images` folder and only when it is a picture, then written into `images/` beside the file under a free name; the editor that asked places it in the place it followed (one undo step, the caret left where the person works), never through the shared paste channel. A development build's stand-in (`RITEMARK_PICTURE_STANDIN`, `VSCODE_DEV=1` only) answers with a fixture. No runtime-specific approval type, no model ID: the turn runs on the catalog's Codex default |
| `taskBoard/protocol.ts` + `boardSurface.ts` | The exact-field `board/*` request union and decoder, snapshots, and the routing shared by all three surfaces |
| `taskBoard/cardPages.ts` | Card pages: one reused tab, `cardModeFor`, the active page for the side bar's highlight, pages of deleted cards closed |
| `taskBoard/taskBoardHost.ts` | Composition: store, ledger, controller, reviewer, watcher, badge, commands, surfaces; sets the board-tool controller |

**Handoff** (Give to agent on a card with no conversation yet):

```text
board / side bar / card page        BoardController + CardHandoffLedger           UnifiedViewProvider → AI sidebar
board/give ───────────────────→     shared availability gate, conflict guard,
                                    Doing limit, sidebar capacity (else `waiting`)
                                    record `accepting`; card → Doing + history
                                    ── comment-task/enqueue {taskId, prompt,
                                       newConversation: {title}, sourceKind: card} ──→ new conversation, not activated;
                                                                                        turn queued
                                    ←── enqueue result {queued, conversationId}
                                    record `queued`; snapshot to every surface
                                    ←── task events (started, needs you, terminal), matched by host turn id
                                    result onto the card: report_result's words, else the last
                                    message; seconds; changed files (Claude only)
```

**Invariants.**

- **The folder holds what the user owns, the machine holds the rest.** Card files carry title, stage, rank, Done when, files, result, decision, review, history and the body. Conversation ids, turn state and waits live only in the ledger, so a card copied to another computer has no running agent.
- **Who moves next is derived.** From the card and its handoff, every time a snapshot is built; it is never written to a file.
- **A card page never loses typing.** While the page has unsaved edits, the board writes only the front matter through a `WorkspaceEdit` on the document; when it is clean, it edits and saves. The body is spliced under the untouched front matter on every save from the page.
- **One tool definition, three runtimes.** The agents' board tools come from the same registry as the browser tools (see *Ritemark Tool Injection*). None asks for approval: each change is a history line, and no tool can finish, delete or archive a card.
- **Card turns reuse the Sprint 117 queue.** `comment-task/enqueue` carries cards too (`newConversation`, `sourceKind: 'card'`); the message keeps its name, which is naming debt. Turn events reach every task listener (`attachTaskListener`); each ignores turns it does not own.
- **A host task is the user's "run this now".** A stopped or failed turn pauses its conversation's queue; a comment or card task that heads that queue runs as Resume would, while prompts the user queued earlier keep waiting for Resume.
- **Capacity counts a turn that just ended as finished.** Task listeners hear a turn end before its conversation record is checkpointed, so `_canAttachRuntime` treats a record still showing that conversation's last ended turn as idle, and a card waiting for room starts at once.
- **A named file's presence is live.** The board re-checks the files cards name when a project file is created or deleted.
- **A file the board can't use is listed, with a way out** (Sprint 145, #596). The store lists it as unreadable with a reason (`read`, `format`, `newer`) and one plain sentence; the error itself goes to the log. Its row offers Try again (`read`), Open to fix it (`format`) and Remove (all). Try again (`board/retry-file`) reads the file at once, outside the store's tail, and answers within 15 s; Remove (`board/remove-file`), after the board's question and one last look at the file (a read of its own that waits for no other read, 2 s: a file that reads now keeps its card), trashes only a bare file name that is an unreadable entry of this board. A re-read that hangs (the watcher's, Try again's) holds no move, add or edit of another card. A change to a card whose own file hangs still reads that file on the tail, so it, and what comes after it, waits for that read (TO BE: a lock per file).
- **A move is drawn at once on the surface that made it** (Sprint 145, #597). `boardClient` keeps the move as pending and gives the components the host's snapshot with it applied, so a dropped card (and Move to…, Mark done, Reopen) is in its new place in the same frame. A refusal drops it and the card goes back with the host's notice. Snapshots carry the store's change count (`revision`, with the store's `boardId`) and a move's answer the count after its write: the first snapshot at or after it, or one that shows the card where it was put, ends the move, and a snapshot older than one already shown is ignored, so one built before the write can't put the card back. A move still pending after a second shows a quiet turning mark in the card's ⋯ slot. Other surfaces show the move when the host has saved it. A change that couldn't be saved says why in plain words and names the card (this computer refused; not in time; anything else); the error code and the path go to the log.
- **Archived cards are off the board** (`archived: <time>` in the file): out of the columns, Your calls, Doing and Next up, refused for moves and agent work until restored. Done shows the last 28 days.
- **The `task-board` flag** is default on. Off, the surfaces say so, no board tools are injected and no file is written.
- **Calls have one rule** (Sprint 134). `callsOf(cards, handoffs)` in `BoardController.ts` turns cards into Your calls, for the board's snapshot and for `projects/waiting.ts`. Another project's hand-off records are read with the decoder alone (`decodeCardHandoffRecord`), never through `CardTaskStore.load()`, which renames a record it can't read.
- **The board's tab is second and pinned** (Sprint 134): `views/permanentTabs.ts` opens it after Home, and patch 019 draws the Tasks place's badge on it, so the tab and the place show one count. The Tasks side bar lists the tasks in the order work moves (`webview …/tasks/taskList.ts`): Ideas, To do, Doing, then Done with Archived inside. A task that waits for the person is first in its stage, wherever it is.

#### TO BE — known limits carried out of Sprint 130

| Gap | Where it bites |
|---|---|
| Changed files are known only for Claude | Codex and OpenCode results list no changed files |
| A card's conversation runs with `approvalMode: 'auto'` | As for comment tasks (G7): the per-conversation Ask/Auto toggle is webview state the host cannot read |
| One user per board | A shared folder shows everyone as "You" |
| Idea review state is in memory | "Reviewing · {Agent}" and a failed review do not survive a reload; the stored review does |
| One tail for every change (Sprint 145, #597) | A move, edit or Mark done of a card whose own file hangs (a cloud placeholder) waits on that read, and every change after it waits too; so does the first read of the folder (as since v1.14.0). Re-reads already run outside the tail. A lock per file, and a first read that lists a slow file as unreadable and goes on, would free the rest |

### The 2.0 frame (Sprint 132)

Ritemark 2.0's window is the workbench redrawn, not a new shell: three patches change VS Code, and the extension
supplies defaults, words and colours.

- **Placement (002).** The places row sits on top of the left column (`workbench.activityBar.location: top`) in
  Ritemark's order, applied once per profile; Copilot Chat is always in More and opens as a tab (007); the AI column
  holds only Ritemark's AI.
- **The frame (018).** No title row in the main window on the Mac and Windows; a 44 strip tops each column and the
  desk, with every control on the line at 26 and the traffic lights or window buttons placed on it; the desks and
  the AI's sheet are raised sheets on the ground, 8 apart; the strips keep their size at any zoom. Ritemark's menus
  (`ritemarkMenu.ts`: More, You, the left column head's menus) replace VS Code's context menus where Ritemark draws
  one. The left column's head on Documents (`ritemarkProjectHead.ts`) takes its menus' entries and words from the
  extension through `ritemark/projectHead` and `ritemark/projectHead/new`.
- **The tab row (019).** Tabs 120–200 wide that fold into "N ⌄"; a + that asks what kind of tab; pinned Home and
  Task board tabs that only the extension removes; terminals as tabs on the desk, named "Terminal", "Terminal 2",
  with their own bar (Running, Stop, Split, Clear, Close).
- **Extension.** 2.0 defaults in `package.json` (`configurationDefaults`), the head's commands
  (`src/views/projectHeadCommands.ts`), the seven `ritemark.*` surface colours, the themes and the icon themes.

- **Merge 2 (#447).**
  - **The window sizes:** `ritemarkWindowSizes.ts`, loaded by `desktop.contribution.ts`, 018. Below 1400 the AI's column narrows to 336; below 1200 the left column hides; below 960 the AI hides. A column the person opened is left alone until the window crosses that width again.
  - **The theme pass on the remaining surfaces:** dialogs, the palette, notifications, Transcribe, Flows and the Agent Library.
  - **You,** an icon button like the AI's toggle.
  - **Every tab** keeps its close button's room on the right.
- **After merge 2:**
  - **#450:** a debounced watcher on `.claude/{agents,commands,skills}` in `UnifiedViewProvider` sends @ and / their list again.
  - **#451:** new Text and Table go in the project, in the folder chosen in the tree. 018's hidden `_ritemark.files.chosenFolder` (`fileCommands.ts`) gives the folder, and `src/newDocumentLocation.ts` names the file.
  - **The closeout:** 007's Copilot Chat entries (More, the View menu, Ctrl+Alt+I) count only a Copilot Chat that is installed and not disabled. Ctrl+Alt+I is always Ritemark's, so VS Code's own Chat never opens in its place.
- **Sprint 134** (see *The project at the centre*): the head on Tasks, Browser and Transcribe, each place's rows from extension commands; on Home, no head and no title row; Switch project's flyout; File ▸ New tab, Switch project and Share from `ritemark/fileMenu`; ⌘T and Ctrl+T run 019's `ritemark.newTab`; the Task board tab's count.

#### The startup contract (Sprint 152)

The shell knows Ritemark's frame up front and draws its final geometry from the first frame; the extension only fills
it in. Before, the frame took its shape from the extension's contributions, which exist only once VS Code has read the
extensions (+0.2 s on a Mac) or Ritemark has started (12 s on a slow first start), so places came, the left column
moved to Home's place, tabs arrived and the welcome took the window late.

- **The manifest.** `branding/product.json`'s `ritemarkFrame` block, read at the first frame by 002's
  `ritemarkFrame.ts` through `product`: the places (ids, order, placeholder titles and icons, each place's head rows
  with their command and menu ids and the label over the content), Home's place, the AI column's container, the
  permanent tabs (view type, title, icons, the flag setting that turns one off), the desk's front in a project window,
  the welcome's view type and the extension's id. Unknown keys are ignored; no block reads as no frame and draws as VS
  Code does, logged once. The settings that shape the frame are in product.json's `configurationDefaults` with the
  extension's values. Every patch reads it from `ritemarkFrame.ts` (002 places, 018 the head, the desk's front, the
  welcome, 019 the permanent tabs); 018 and 019 may import 002, never the other way.
- **The slot.** A box drawn at its final size before its content exists, filled by the extension, or released once and
  logged (`[ritemark] slot released: <name>`): a contribution's slot when the extensions are read (a place the window
  restores, a head row, the AI column), a content slot when Ritemark isn't there or hasn't started after 60 s (a failed start shows so), VS Code's own limit
  for the extension host (the welcome alone, a first desk's tabs, restored terminals' wait). The AI column the shell
  closed as a release comes back with the layout at the next start; only the person's toggle closes it for good.
  The slots live in `ritemarkFrame.ts` with the manifest, not in a module of 018's as planned: 002's AI column releases
  one, and 002 can't import 018.
- **What it draws from the first frame.** The places row with all six places (a new profile's too: VS Code's own stored placeholders, seeded from the manifest), the place the window restores checked and its head drawn (a project with none stored opens on Home's place), Home's and the Task board's tabs on a project's first desk (saved webview tabs of the built-in extension, revived when its serializers register), the welcome alone in the welcome's window, the AI column in a project window, and a restored terminal's tab with its name and its icon's room. A place behind a feature flag (the manifest's `setting`, Sprint 159) is seeded with its views' `when: config.<setting>`, so it is there only while the flag is on, and a window closed on it opens on Documents once the flag is off.
- **Version skew.** An extension release runs in an older shell, so `release-extension-preflight.sh` compares every identifier the manifest at its `--ref` names with the extension's own (`package.json`, and `src/frameIdentifiers.ts` for those that live in code) and refuses a release that adds, removes or renames one (`scripts/check-frame-manifest.mjs`), except a place off by default that an older manifest doesn't name (Sprint 159, decision 2: in that shell it shows only once its flag is on, after the first frame and in More, since the row gives a spot only to the manifest's places); `frameIdentifiers.test.ts` keeps the frame-shaping defaults equal; `validate-build-output.sh` fails a build without the block. `scripts/qa/project-check.mjs --first-frame` fails when the frame moves after its first frame, in five starts.
- **The loading look** (PR 3). What a slot shows while its content isn't there yet, the same in every slot: its own
  material for a second, then the kit's turning mark alone at its centre (words for screen readers only), and at a start
  in each window's main slot (the desk, or the welcome's window) one line after ten seconds; the content replaces it in
  one change, the look waiting above a tab's page until it is drawn (Home, the Task board and a document post
  `ritemark/pageDrawing` and then `ritemark/pageDrawn`, `src/shellPageSignals.ts`; other pages until their first
  message). 002's `ritemarkLoadingLook.ts` draws it
  (018's stylesheet); 007's `webviewEditor.ts` (every webview tab), 018's `ritemarkWelcomeAlone.ts` and
  `webviewViewPane.ts` (the AI column) use it, and the AI's view takes the column's moment from the shell
  (`_ritemark.loadingLook.since`, W5) so its own mark doesn't start its second again. No VS Code progress sign shows
  beside it: Ritemark's views run under no `withProgress`, places show no progress badge, a waiting tab's desk no
  progress line, and VS Code's own views' lines are ink (the themes' `progressBar.background`).

### The welcome and usage data (Sprint 133)

A window with no folder opens on the welcome, an extension page in the shared bundle (`webview/src/components/welcome/`,
`data-editor-type="welcome"`), not VS Code's Getting Started page, which retired with patch 017 and 001's rewrite.

| Module | Owns |
|---|---|
| `welcome/updateDetection.ts` | Someone new or someone updating from Ritemark 1, decided once per profile on its first start of this build (`ritemark.welcome.kind`) from `ritemark.activation.lastConfirmedVersion` read before it is confirmed; finished once a project is opened from the welcome (`ritemark.welcome.finished`) |
| `welcome/welcomeState.ts`, `words.ts` | Each provider's card or row from `UnifiedViewProvider.runtimeAvailability()` (the host's one definition), a 20 s check timeout, the steps, the words |
| `welcome/protocol.ts` | The exact-field `welcome/*` request union and the state the page draws |
| `welcome/landing.ts` | The landing record (`ritemark.welcome.landing.v1`) written before `vscode.openFolder` reloads the window, read once after: Documents, a new chat with the AI the person set up ("Ask Claude about this project"), `project_opened`; dropped for another folder or after 10 minutes. Sprint 143 (#551): the AI chosen on this welcome is also saved as `ritemark.ai.selectedAgent` before the reload (`welcomeState.selectedAgentOnLeave`), so a chat that opens without the landing is on it anyway; the sheet waits for ChatGPT's and Claude's model lists without a timer (only OpenCode's landing gives up after 20 s, posting `landing/dropped`); a landing that doesn't happen says why in the extension host's log (`whyNoLanding`), never as a count |
| `welcome/newProject.ts`, `sampleProject.ts`, `recentProjects.ts` | An empty folder in `<Documents>/Ritemark/` (Windows' Documents read from the registry); the sample (`sample-project/`, shipped with the app) copied under the next free name with its cards' dates set to the copy's time; the update sheet's recent folders |
| `welcome/welcomeHost.ts`, `welcomePanel.ts` | Composition: the panel, the context key `ritemark.welcomeAlone`, sign-ins through `beginClaudeLogin` and the AI sheet's own Codex runtime (`UnifiedViewProvider.startCodexSignIn`), keys stored as Settings stores them |

**Invariants.**

- **Nothing is counted before yes.** `analytics/consent.ts` is the one gate: `ritemark.analytics.enabled` defaults to false, no PostHog client and no anonymous id exist before a yes, the `analytics` flag and `ritemark.features.analytics` can only turn it off. Usage data is on by default from the welcome (19 October): its switch shows on, and leaving step 2 or the update sheet for a project with it on is the yes (`welcomeState.usageAnswerOnLeave`); off answers no at once. The welcome's `welcome_shown`, `ai_signed_in` and (Sprint 156) `welcome_ai_skipped` wait in memory until the answer and are dropped at a no or when the welcome closes; the gate holds no other event (`HELD_EVENT_NAMES`: any other name given to `trackWelcome` is dropped). Every event carries `build_channel` (`dev` for a run from source) and `$geoip_disable`, and the client has `disableGeoip`. A run from source sends only to `RITEMARK_POSTHOG_PROJECT_KEY`, never to `product.json`'s key. Ritemark 1's notice is retired; an OK on it (any notice closed without Opt Out) carries over as a yes, written once (`ritemark.analytics.answeredV2`, `from: '1.x'`).
- **The welcome alone is a class, not a layout.** The extension closes both columns in the empty window's own layout and sets `ritemark.welcomeAlone`; patch 018's `ritemarkWelcomeAlone.ts` hides the strips' controls, the tab row, the desk's paint and the status bar while the welcome is in front. Nothing is written, and opening a folder loads that folder's layout.
- **A document wins over the welcome.** A first window opened with a file or folder opens it and shows no welcome; a document opened while the welcome shows in a window with no folder closes the welcome.
- **The sign-ins are today's.** The welcome never re-implements a provider: Claude's CLI sign-in, the AI sheet's Codex polling, OpenCode's keys in SecretStorage.
- **A sign-in says only what happened.** ChatGPT's card shows Checking… until `vscode.env.openExternal` reports the page open (the sign-in hosts are trusted link domains in `product.json`); Cancel stops Codex's login listener (`CodexRuntime.stopLoginServer`: the bundled Codex has no login cancel, so an app-server no conversation uses is stopped). A ChatGPT check that says ready is tried once as a turn would use it (`CodexRuntime.verifySignIn`), without forcing a token refresh.
- **AI turns and voice captures are counted with no text (Sprint 139, #479, #473).** `analytics/turnCounts.ts` (`TurnCounter`): `first_message_sent` once the profile's first message is saved (before Sprint 139 it was counted before the save); `agent_used` (`agent` = `claude`/`chatgpt`/`opencode`, `source` = `chat`/`flow`, `outcome`) once per turn when it ends, a continuation being the same turn; `first_reply` (`provider`, `outcome`) when the turn `first_message_sent` counted ends. The outcome is the one classifier's kind (`turnOutcome`: `arrived`, `sign_in`, `limit`, `model`, `network`, `provider_error`, `stopped`, `other`; `plan` waits for the refusal card). Comment tasks, task cards and Home's ready request run as chat turns; a Flow's Claude and ChatGPT steps are `source: flow`, its LLM step `feature_used: flow_llm_step`. `analytics/voiceNotes.ts`: `voice_captured` (`source`, and `input` for Transcribe) for a dictation that put text in a document and a Transcribe job from the panel that became text; `voice_note_edited` (`source`, `days_since_capture`) once per captured document changed and saved on a later local day within 30. The list of watched documents (`ritemark.analytics.voiceNotes.v1`) holds salted SHA-256 hashes of their URIs, the capture's day and source, at most 200, each forgotten after 30 days or once its event is sent; it is written only while the gate may send and cleared, salt and all, when usage data turns off. Everything goes through `ConsentGate`. ritemark.app's privacy page lists these counts before 2.1 publishes (a release checklist row).
- **The no-AI card's three counts (Sprint 156, PR B, #690).** Every field is a fixed choice or a yes/no. `events.ts`'s `SignInCountsAreClosed` is an allow-list: the compile fails unless each field's type is `boolean`, `WelcomeProvider`, `SignInFrom` or `WelcomeSkipHow`, so a string, number, array, object or template literal can't be added. `welcome_ai_skipped` (`how` = `button` for Skip for now on the fresh welcome's step 1, `new_project` for Start a new project while the welcome shows step 1; from a window where the welcome isn't open it opens on the project form and nothing is counted; `ai_ready`), once per skip, held like the welcome's other events. `ai_ready` is the welcome's own answer (`welcomeState.aiFoundReady`, an AI whose check answered ready): a skip made while a check still runs waits for it, a recheck of an AI that had answered too (`checksRunning`, by token; #697), each answering within 20 s (`CHECK_TIMEOUT_MS`), leaving for a project counts it at once before the yes, and the welcome closing drops it. `ai_signin_started` and `ai_signin_finished` (`provider` = `claude`/`chatgpt`/`opencode`, `from` = `home_card`/`home_menu`, `SIGN_IN_FROM`) are Home's, sent through `track` after a yes: started when Claude's login starts (or Home joins one running), ChatGPT's page opened (`openExternal` true; a declined "open the website?" isn't a start), or OpenCode's keys are saved from Home's key sheet; finished once, when that sign-in settles ready (its login's callback, ChatGPT's poll or a status event reading usable), only for a sign-in that sent its start, whatever a later read says; OpenCode, with no login to settle, finishes when it reads ready after the save. A failure, a timeout or a Cancel sends no finished, so failures are started minus finished; an AI found ready before anything started sends neither; a sign-in made on the AI's sheet or in Settings isn't counted. `home/save-keys` carries `from`, where the key sheet was opened. ritemark.app's privacy page lists these counts before 2.2 publishes (Jarmo's publish gate).
- **Home's ready card's count (#926, 2.3).** `ready_card_shown` (`kind` = `files`/`empty`/`sample`, `READY_CARD_KIND`; `ai_ready`; `provider` = the AI the card names, `WelcomeProvider`), nothing else; `events.ts`'s `ReadyCardCountIsClosed` is the same allow-list as `SignInCountsAreClosed`. Sent through `track` like Home's sign-in counts: only after a yes, never with usage data off or the kill switch on, never held, no location. `HomePanel.push` calls `GuidanceHost.readyCardShown` after it posts a state whose guidance is the ready-request card while Home's panel is visible and no not-found box replaces it; it sends once per project: the folder's normalized URI joins `ritemark.guidance.readyCardCounted`, a key of its own (so a window's whole rewrite of `ritemark.guidance.v1` can't drop it), after the gate sent it, so a later show, a Reload Window or a relaunch sends nothing more, and an in-memory set keeps two quick redraws to one send. A show the gate refused isn't remembered, so the first show that may be counted is the one counted. While an AI's check still runs, the count waits 4 s for its answer (Home reads the AIs again); a settled show in the wait counts at once, and the wait's end counts the latest show even if Home was left meanwhile. ritemark.app's privacy page lists it before 2.3 publishes (Jarmo's publish gate).
- **Feedback is the person's own send.** `ConsentGate.sendFeedback` sends Send Feedback's reaction and text even with usage data off, from a client made for that one send: a one-off id never stored, no location, no shared properties, no session start, none of the held welcome events. The answer is unchanged; the kill switch still stops it.
- **The first window is Ritemark's size.** Patch 018's `windowsStateHandler.ts` (`ritemarkFirstWindowSize`) opens a fresh profile's first window at 1440 × 900, or 90% of a smaller work area, centred; a saved window state wins. The welcome's page takes a compact rhythm below 822 tall (`welcome.css`).

### The project at the centre (Sprint 134)

A project is a folder. Every project window has Home, the project's own page, as its first tab and the Task board as its second, both pinned. On the Home place the left column lists the person's projects, with what waits in each. A click on one switches to it in the same window. The welcome's lists (Sprint 133) read the same list.

| Module | Owns |
|---|---|
| `projects/ProjectList.ts` | Ritemark's own list of projects on this computer, `<globalStorage>/projects/v1/list.json`. Each entry (`ProjectEntryV1`) holds the folder URI, when it was added and last opened, how it was found (`opened`, `recent`, `chats`) and `missingSince`. A folder joins when a window opens it (`opened`); `remove` and `relocate` (Find it…) change the list only. A folder that is not found is marked and kept, never dropped. Every change re-reads the file and writes it by temporary file and rename, so one window never writes back another's older copy. No `vscode` import |
| `projects/firstFill.ts` | The list's first fill, once per profile (`ritemark.projects.filledV1`, written after the list). Sources: VS Code's recent folders (`_workbench.getRecentlyOpened`, its only use), then the folders of the chat store's scopes, read raw from `index.json` (never through `ConversationStore`, whose methods rewrite the index). Only single local or network folders that exist now are added (2 s per check); no workspace files, remote folders or the sample inside the app. VS Code's spelling of a folder wins; on Windows a folder known only from chats is spelled by `realpathSync.native`. Last-open times come from `workspaceStorage`, for the order only. Boards add no folder: their records name none |
| `projects/projectWindows.ts` | Which project each running window holds: `<globalStorage>/projects/v1/windows/<pid>.json`, written at activation and removed at dispose, in the shape of `conversations/turnOwners.ts`. A file whose process is gone holds nothing |
| `projects/projectFile.ts` | `.ritemark/project.json` in the folder (`ritemark: "project/1"`): the line (200 characters) and a cover copied into `.ritemark/cover.<ext>`. Written only when the person changes something. A file it can't read is never written over, unknown keys are kept, and `mkdir` is never recursive. The name and the mark are the folder's in this sprint: a `name` or `mark` in the file is kept, not drawn. No `vscode` import |
| `projects/waiting.ts` | `WaitingReader`: what waits in a project, read without opening it. A card's call goes through `callsOf` over the card files and this computer's hand-off records; a hand-off still in flight in a project no live window holds reads as interrupted, as that project's next start would record it. A chat's question or approval comes from `index.json` while a live window holds the chat (`TurnOwners`). A chat's unread reply comes from the index's `readAt` and `lastReplyAt`. A card's chat counts only through its card. An unreadable tasks folder or chat index gives no count, never 0. Other projects are read when Home or the switcher shows, cached 30 s. No `vscode` import |
| `projects/homeState.ts` | Home's state from what the host read, pure: Last changed (the five newest files of the kinds Ritemark opens, About this project by that name, the pointer `CLAUDE.md` left out), the waiting items with the AI's name, the other projects' line |
| `projects/protocol.ts` | The exact-field `home/*` and `projects/*` unions and their decoders. Names, titles and paths travel as text. The page never sees or sends a path: rows and items carry opaque ids |
| `projects/switchProject.ts` | `ProjectSwitcher`: the one path for every Ritemark switch (below), the "Switched to…" note and the landing note (`<globalStorage>/projects/v1/switched-from.json` and `land-on-home.json`, shown once and only within 2 minutes), and `beforeReload`, the answer to patch 018's veto. The notes are written only as the window goes (`writePendingNotes`, first in `deactivate`), so a reload another participant stopped leaves none; a window reads a note first and takes it only when it is for this window, leaving one for another window to expire; a landing note with no target is taken by the first window that reads it, as before (#623) |
| `projects/aboutFile.ts` | About this project: the root's `AGENTS.md`, matched without regard to case, and a `CLAUDE.md` holding only `@AGENTS.md`. Create writes each by exclusive create, never over a file that is there. `addPointerLine` (the note's Add the line) puts `@AGENTS.md` first and keeps every other byte. `isPointerOnly` ignores surrounding whitespace, CRLF and a byte-order mark. No `vscode` import |
| `projects/projectFolderGuard.ts` | `ensureProjectSubfolder`: every folder Ritemark makes under a project (a saved flow, the board's first card, the editor's images and diagrams, recordings, the flow nodes that save files) is made only after the project's folder itself is `stat`ed. A folder that has gone stays gone (R13). `FlowStorage.listFlows()` creates nothing |
| `projects/projectsHost.ts` | Composition, one per window: the list and its first fill, this window's claim, the `WaitingReader`, the switcher, Home, the projects list, the permanent tabs, the place clicks, and the commands `ritemark.openHome`, `ritemark.projects.switch`, `.switchTo`, `.switcherItems`, `.openInNewWindow`, `ritemark.aboutProject` and `_ritemark.projects.beforeReload` |
| `views/HomePanel.ts` | Home's tab: a webview panel of view type `ritemark.home` (the type 019 keeps permanent), in the shared bundle (`data-editor-type="home"`, `webview/src/components/home/`), restored by its serializer. It redraws on the board's changes, on the chat index's changes, on file changes in the project (1.5 s debounce, at most 5,000 files scanned) and when shown. The default cover is the welcome's picture, served as a file |
| `views/ProjectsViewProvider.ts` | The projects list, in 1.x's launcher's slot (`ritemark.homeView` in `ritemark-home`), in the shared bundle (`data-editor-type="projects"`): Search all projects, a row per project with its mark, name and count, and Add a project…. ⌥ click (Alt click on Windows) opens a new window. Folders are checked when the list shows and when the window gains focus |
| `views/permanentTabs.ts` | Home first and the board second, pinned in the first group: after the window restores its tabs (800 ms), and again when one is closed or unpinned (400 ms). The person is returned to their tab; a fresh project window opens on Home. The order is the pure `planPermanentTabs`. It also answers `ritemark.placeClickedAgain`: the Home place brings Home's tab forward, as the Tasks place brings the board |

**Where things live.** The folder holds what the person owns: `.ritemark/project.json` and its cover, `AGENTS.md` and the pointer `CLAUDE.md`. This computer holds the rest under global storage: the list, the window markers and the chats' read marker. Nothing in the list leaves the computer.

**What waits** is one number for one thing everywhere: the projects list, the switcher, Home's Waiting for you, the Tasks tab and the Tasks place. The board's part is `snapshot.attention.count`, which the Tasks place's badge already shows; 019 draws that badge on the Task board tab.

**The read marker** (R3). A chat's record gains `readAt`. Its index summary carries `readAt` and `lastReplyAt`, the newest completed or failed reply. A reply is unread when both are there and the reply is newer. A reply that finishes while its chat is in front on a shown sheet is read at once. Selecting a chat, or showing the sheet with it in front, marks it read (`ConversationStore.markRead`, which writes only when there is an unread reply). A record without `readAt` counts as read, so chats from before this build show no backlog. The AI sheet's rail marks an unread chat with the amber dot.

**Switching** (R9). A switch reloads the window: VS Code's API has no other way to change the folder.

```text
Ritemark's routes: Home's list, the head's Switch project ▸ and Open a folder…, File ▸ Switch project, Go back, Find it…
  → ProjectSwitcher.switchTo(folder)
      a chat in this window works (UnifiedViewProvider.workingChats(): a running turn, or one waiting on the person)
        → "Claude is still working in <project>": Cancel / Switch and stop / Open in a new window (the default)
      Switch and stop → stopWorkingChats() (as Stop does; up to 3 s) → switch
      → the notes held → vscode.openFolder(folder, { forceReuseWindow: true }) → written as the window goes
VS Code's routes: Open Recent, Open Folder…, a folder dropped on the Dock icon, Close Folder
  → 018's ritemarkSwitchGuard.ts vetoes the ShutdownReason.LOAD unload with the answer of
    _ritemark.projects.beforeReload(target?); the host service's doOpenWindow notes the target (Open Recent only)
  → the same question; with no target only Cancel and Switch and stop, Cancel the default
```

- **The guard never traps the window.** It answers at once when nothing works, and lets Ritemark's own reload through for 10 s after Ritemark asked. With no command, an error, or no answer within 10 s while no question shows, the reload goes on. Reload Window (`RELOAD`) and quitting never ask.
- **The splash shows the ground.** 018's hunk in `partsSplash.ts` saves `ritemark.ground` as the splash's background, so a reloading window shows the ground's colour, not the desk's. 001's auto-detect defaults are the two grounds, `#16132F` and `#F1F5F9`. The page can't read the extension's colour before the workbench loads, so a change to `ritemark.ground` changes them too.

**About this project** (R8). The root's `AGENTS.md` is shown as "About this project" wherever a person names the file:
- the tab, the folded list, Quick Open and the window title: the `configurationDefaults` value `workbench.editor.customLabels.patterns: { "*/AGENTS.md": "About this project" }`;
- Documents' row, its tooltip ("AGENTS.md, read by Claude and ChatGPT") and its accessible name: 018's `labels.ts` and `explorerViewer.ts`;
- the icon: `agents.md` in the file icon theme (README's book), `book` in the product icon theme;
- Home's Last changed and the AI sheet's chips: the extension and the webview name it themselves.

018's `FilesFilter` hides the root's `CLAUDE.md` while its whole text is `@AGENTS.md` and the root has an `AGENTS.md`; it reads at most 1 KB, as it reads `.gitignore`. Search, Quick Open and Source Control show the file as it is. When the folder has its own `CLAUDE.md` without the line, the Ritemark editor shows a note at the top of About this project (`webview …/AboutProjectNote.tsx`) with Add the line and Not now.

**Home replaces the 1.x launcher.** `HomeViewProvider.ts` and its test were deleted after every row of spec R14's table was checked: New document and New table are Home's Start something and the +; New AI conversation is the AI sheet's New chat; Recent work is Last changed; the board is the Tasks tab; recent folders are the projects list. The `home-launcher` flag gates nothing and stays as a tombstone (`status: 'disabled'`). The view id `ritemark.homeView` and the container `ritemark-home` stay, so a profile's saved places still find them.

**Invariants.**

- **The rules have no `vscode` import.** The list, the first fill, the project file, what waits, About this project and Home's state are tested with injected file systems. `projectsHost.ts`, `HomePanel.ts` and `ProjectsViewProvider.ts` only compose them.
- **Nothing opens another project to read it.** Its counts come from its card files, this computer's hand-off records and the chat index, read raw; nothing is written on the way.
- **The list never drops a project by itself.** A folder that is not found shows as Not found, with Find it… and Remove from the list. Remove leaves its folder, chats and board alone.
- **Every Ritemark switch goes through `ProjectSwitcher`.** ⌥ click and Open in a new window never touch this window.

#### TO BE — known limits carried out of Sprint 134

| Limit | Where it bites |
|---|---|
| VS Code's Open Folder…, a folder dropped on the Dock icon, the CLI and Close Folder have no known target | The question has no Open in a new window there, only Cancel and Switch and stop |
| The reload guard waits at most 10 s while no question shows | A slow or stuck extension host lets the reload go on, and a working chat ends as interrupted, as it did before |
| A switch reloads the window | Switching without a reload would mean rebuilding how VS Code runs extensions (spec, Non-Requirements) |
| The first fill finds no board by itself | A board in a folder that neither the recent list nor the chats know joins the list when it is next opened |
| A project's name and mark are the folder's | Nothing lets a person change them yet; a `name` or `mark` in `project.json` is kept, not drawn |
| Other projects' counts are read on show and cached 30 s | Home and the switcher can show another project's count up to 30 s old; the open project's count is live |
| An older Ritemark rewrites a chat record without `readAt` | A downgrade loses read state, nothing else |
| A fresh profile's very first window | Its splash stays white for a moment; the ground shows from the first saved splash on |

### Test keys in the test channel (Sprint 155, #681)

`src/ai/providerKeys.ts` (no `vscode` import) is the one place a provider key is read: `readProviderKey` and `readByokKeys` return the key saved in SecretStorage first. Only when `RITEMARK_BUILD_CHANNEL=test` and nothing is saved do they fall back to a test key. `scripts/qa/with-test-keys.sh` loads those keys from the Mac vault into one launch, under Ritemark-only names (`RITEMARK_TEST_KEY_GOOGLE`, `_OPENAI`, `_ANTHROPIC`, `_OPENROUTER`, `_ELEVENLABS`).

- **Lifecycle:** `snapshotTestKeys()` is `activate`'s first statement. In the test channel it copies the variables into a module-private map and deletes them from the extension host's `process.env`, so nothing the host starts afterwards inherits them. Outside the test channel they are neither read nor removed.
- **Where a key goes:** only into a provider request, or into an agent's environment under the name it expects (OpenCode through `buildByokEnv`; Claude Code's `ANTHROPIC_API_KEY` only when it runs on an API key, `claudeApiKey`; Codex none). Error text from Settings' Test buttons and Flow steps goes through `redactTestKey`. Transcribe Insights keeps main's rule for a saved key (`insightsAnthropicKey`).
- **Settings contract:** the host adds `testEnvironmentKeys` to the Settings payload, booleans per key only, so a row can read **From the test environment** with Test and no eye. "Saved", the reveal eye and the masked key stay saved-only. Welcome's and Guidance's "Saved" marks are saved-only too.

### Settings' foot: Advanced settings (Sprint 134)

⌘, (Ctrl+, on Windows) opens Ritemark Settings (`ritemark.aiSettings`) since Sprint 132. Some settings live only on VS Code's own settings page: the feature switches, the update mode and channel, the excluded folders and the transcription export folder. So the foot of Ritemark Settings has one link, Advanced settings (`webview …/settings/AdvancedSettingsLink.tsx`). It posts `settings:openAdvanced`, and `RitemarkSettingsProvider` runs `workbench.action.openSettings`. Nothing else on the page moved. The palette's "Preferences: Open Settings" stays (R21 keeps it).

### The first day's guidance (Sprint 140, #498)

Home shows at most one guidance card under Waiting for you. The order is What moved on the first landing after a 1.x update, the ready request, the Quick Look note, then the open-source card. Home chooses when opened or when a card ends and keeps the current decision on background redraws. The open-source card waits until the next day if the ready request showed today. The AI's empty chat shows starting points chosen by what is in front. The guidance uses profile-global keys `ritemark.guidance.v1`, `ritemark.guidance.lastReadyAi` (the ID of the AI last seen ready, kept apart so one window's rewrite of the record can't undo another's), `ritemark.quickLook.deckSaved` and `ritemark.quickLook.guidanceRetired`. These records live outside project folders.

| Module | Owns |
|---|---|
| `guidance/guidanceState.ts` | Pure: the one card due (`guidanceCard`) and the priority order; `withSavedDay` limits the saved-day list |
| `guidance/readyRequest.ts` | Pure: the kind (`files`, `empty`, `sample` by card `m4d7r2`), whether it is due (`foundBy: 'opened'` only, not gone), its words with the AI's name, which AI the card offers (`cardAi`). The first look's note promises the five newest documents only for an AI #497's spike passed (`FIRST_LOOK_READS_DOCUMENTS`); the sample's hand-over words while the board starts it (`busy`). Sprint 156: with no AI ready, the AI the card signs in to (`leadAi`, from `canSignInHere` and the AI last seen ready), and the words' `ready` flag: only the button (`signInWords`) and the note (`PLAN_LINES`, the host's copy of the welcome's, kept equal by a test) change |
| `guidance/folderCounts.ts` | The counts line from names alone (`readdir` with types, no `stat`, so online-only files are never fetched; dot names, `node_modules` and `.ritemark` skipped; 10,000 names at most) |
| `guidance/guidanceStore.ts` | `ritemark.guidance.v1`: per project the ready request's record (`gone: answered \| chat \| hidden`, its chat id, the chosen AI); the cross-release saved days, positive-reaction marker, and the last day the ready request showed. The old week-question record is read for migration. Decoded defensively. Sprint 156: `ritemark.guidance.lastReadyAi` (`readLastReadyAi`, `noteLastReadyAi`, `clearLastReadyAi` only for the AI signed out), and the test channel's seed `RITEMARK_TEST_LAST_READY_AI` (`seedLastReadyAiForTest`) |
| `guidance/startingPlace.ts` | What is in front → a place (`project`, `empty_project`, `sample`, `short_text`, `long_text`, `table`, `word_or_pdf`); `READ_KINDS_PASSED` gates Word and PDF by runtime and platform (macOS and Windows, Linux off). The host sends one resolved place per AI in `starting-place` and the AI column selects the active chat’s AI, falling back to project points for Word and PDF until that AI passes on the host platform |
| `guidance/madeSomething.ts` | `made_something` once per way per window session (a new document's first save, an export, a publish, a file written during an AI turn), with whether a ready request came first |
| `guidance/GuidanceHost.ts` | The `vscode` side: Home's card for each push, the press, Ask with's sign-ins, the open-source card’s actions, and the ready request’s counts. Sprint 156: the card's press signs in when no AI is ready; one sign-in per AI (`starting`, then `waiting`), the card's Cancel and "Open the page again" acting on the AI the card names; ChatGPT's end through `waitForCodexSignIn`, shared with the welcome; redraws on Claude's and ChatGPT's status events and on the AI keys' changes |

**With no AI ready, the card signs in (Sprint 156, #690).** The card's AI is `leadAi`'s: ChatGPT; the AI last seen ready when its sign-in has lapsed; Claude when ChatGPT can't be signed in to here (`canSignInHere`: its flag off, a build without it, `ritemark.agentRuntime.preference` `system`); else Set up OpenCode, whose press opens the key sheet on the page. The press (`home/ready-request`) runs `GuidanceHost.signIn`, the welcome's flows (`beginClaudeLogin`, `UnifiedViewProvider.startCodexSignIn`), after a readiness check for ChatGPT; one sign-in per AI. With no AI ready, `HomeGuidance.signingIn` (`starting` until the page is open, `waiting` after) draws the welcome's frame 2 in the card's parts, in the welcome's words (`welcomeCopy.ts`); with one ready the ready request stays as it is. `home/cancel-sign-in` and `home/reopen-sign-in` take the welcome's cancel and re-open paths; a re-open with no page says so. A sign-in settles from the login's callbacks, from Claude's and ChatGPT's status events when the AI reads usable (as the welcome's recheck does), or, for ChatGPT, from `waitForCodexSignIn` (`codexStatusEvents.ts`), which the welcome shares: the poll's ready, the poll's end (`LoginPollEnd`: `failed` when Codex reports the login failed, says "didn't finish" at once; `gave-up`; `stopped` by Cancel or a sign-out) or the waiter's own give-up after `CODEX_LOGIN_TIMEOUT_MS`. **The shared ChatGPT login poll:** `CodexRuntime.startLoginPolling(onStatus)` keeps one callback, which the AI sheet's `login-started` listener replaces; a caller that must hear the end registers with `listenToLoginPoll(onStatus, onEnd)`, kept until the poll stops, and `stopLoginPolling(end)` tells each how it ended. `claudeLogin.ts` keeps a login's page address and gives it to a surface that joins later and asks (`replayUrl`: Home's card only). The welcome's and Home's "Open the page again" with no page, or a page that didn't open, say so ("…sign-in page didn't open…"). A failure's reason (`welcome/words.ts`, `signInProblem`) stays on the problem line until the next press, only while the card names that AI and asks it to sign in; a card naming a ready AI drops it. The sample's hand-over line shows only on the ready request. On success `readyFromHome` chooses the AI on the card, notes it as last ready and saves it as the AI for new chats with the welcome's `saveAiForNewChats`. PR B counts it: `signIn(folderUri, ai, from)` takes where it was pressed (`home_card` from `pressReadyRequest`, `home_menu` from Ask with's `home/sign-in`); `countStarted` sends `ai_signin_started` and marks the sign-in started (`SignInCount`, which `HomeSignIn` extends), and its `ready` settle calls `countFinished`, which sends `ai_signin_finished` only for a started sign-in; `saveKeys` counts OpenCode through the same two (see *The welcome and usage data*). **The AI last seen ready** is noted where an AI is seen usable: the status bar's AI item (`aiStatusItem.ts` `derive`, the AI in question only), Home's sign-in and the welcome's `providerReadyFromWelcome`; it is cleared only after a successful sign-out pressed in Ritemark, for that AI: Settings' Claude and ChatGPT sign-outs (`RitemarkSettingsProvider`) and the AI sheet's ChatGPT sign-out (`UnifiedViewProvider`, which takes the profile's global state as its fifth argument).

**A visible chat from the host.** `UnifiedViewProvider.startChat({ runtimeId, text, send, origin })` posts `chat/start` (held until `sidebar/ready`): the store reuses a blank chat or makes one, puts it in front with that AI, and either sends `text` through the runtime's own send or puts it in the box with the cursor at its end. The webview answers a filled or sent request with `guidance/origin` (`readyRequest` or `startingPoint {place, text}`), and the host ties the chat id to the project's record. Sprint 139 reuses this path. A fill can say where the cursor waits (`cursor`): the empty project's two lines put it after "This project is for ". The sample's request is the board's Give of `m4d7r2` (`BoardController.give`), not a chat; its card goes when the card leaves To do, and the sample's starting points follow the same front matter.

**The card goes by the record, not a timer.** Each Home push reads the chat index by the project's scope: the ready request's chat answered (a completed `assistant-message` in its record), or any other chat of the person's own in the project, takes it away for good; × hides it per project. The sample's goes when the hand-off ledger says `m4d7r2` finished.

**Starting points fill, never send.** `ai-sidebar/StartingPoints.tsx` (with `startingPointWords.ts`) replaces 2.0's examples that sent at once; at most three, hidden (keeping their room) while the box holds the person's words. `starting-place` carries the place from the host on tab, text and file changes.

**Word and PDF reading** stayed with each AI (#497's spike: ChatGPT passed both on the Mac; Claude, OpenCode and Windows were not run). Every AI's capability context gained an honesty line (name the files it could not open) and Ritemark's name for `AGENTS.md`, "About this project" (version 4), so the empty project's request and the starting point land where Home shows it. The counts line is listed once per folder and listed again only after the folder's watcher sees a file created or deleted.

**Open-source invitation (Sprint 176).** Home claims a release marker in profile-global storage when posting the card to a visible panel. The claim counts once per release. Reloading or switching projects in the same app run restores an unanswered presentation without spending another display. `home/open-source-action` carries only `star`, `discussions`, or `dismiss`. Home uses the same fixed-target extension commands as Help. An accepted Star handoff writes the permanent marker. Opening Discussions leaves the card available. Not now dismisses it for the release. The card sends no usage events.

### The feedback door (Sprint 140, #466)

One door and one sheet replace Send Feedback's four reactions and the Report AI issue window's entry points.

| Module | Owns |
|---|---|
| `feedback/feedbackCopy.ts` | Every word of the door, the sheet, the hand-off and the thank-you; `emailRouteStrings()` for the honesty test |
| `feedback/feedbackRoute.ts` | Pure: the AI issue, answer or picture box selects the person's own e-mail app. Otherwise feedback goes straight from Ritemark. The shown answer can be shortened at a sentence end to fit the 1,800-character link and is marked `[shortened]` |
| `feedback/feedbackSheet.ts` | `ritemark.feedback.open` takes the source and kind, with optional prefill, removable card quote or selected turn. The general entrance can offer the open chat's last answer. Contextual entrances use the chosen turn when supplied. `_ritemark.feedback.submit` handles the sheet's reviewed content: the straight route through `ConsentGate.sendFeedback`, the e-mail route through Sprint 126's `composeReport` and `openReportMail` |
| `feedback/feedbackStatusBar.ts` | "Send feedback" at right, priority 97; `ritemark.reportAIOutput` and `ritemark.reactions` ("Send feedback" in All commands) open the sheet |
| Patch 018 `ritemarkFeedbackSheet.ts` | The sheet over the window (`_ritemark.feedbackSheet`): VS Code's dialog cannot change its buttons as boxes change or stay open after a press, so the sheet is its own DOM on the dialog's dimmed block, in experience 31's style, named for screen readers, focus kept inside, its keys kept from the workbench, and Escape and outside click closing it. Drafts are kept separately for the general entrance, each card context and each selected turn. Every word comes from the extension. It resolves `sent`, `mailed` or `cancelled`. `_ritemark.briefToast` shows the thank-you as 2.0's notification toast and closes it after 4 s |
| Patch 015 `helpActions.ts` | Support, Getting started, Send feedback, Ritemark on GitHub, and Discussions in the Help allowlist. The two community actions delegate to `ritemark.help.github` and `ritemark.help.discussions` |

Patch 018 captures the originating main window before showing the sheet. Capture has a 1.5-second deadline. Detached windows and unavailable captures omit the picture checkbox. The preview stays in memory. Opening e-mail with the picture selected writes a PNG to the native clipboard for the person to paste. The mail link carries text. Copy words and Copy picture let the person switch clipboard content when the mail handoff needs a copy fallback.

The AI sidebar renders answer feedback for turn IDs in the host's `agent:answerReactions` snapshot. The same completed-answer lookup guards reactions, inline sends, and sheet quotes. ChatGPT plan execution saves its own turn ID in the existing chat. A correlated `agent:openFeedbackResult` carries `sent`, `mailed`, `cancelled`, or `failed`. The sidebar clears the inline words on sent or mailed, closes the line with its words on cancellation, and leaves the line open on failure. Local marks survive chat deletion and Undo, with the newest 500 kept across chats.

**"Sent" only when the service accepted it.** posthog-node's `captureImmediate` does not reject on a failed request; it emits `'error'`. `analytics/posthog.ts` wraps the client so a send that emitted an error throws, and `sendFeedback` returns false. Then the sheet stays with the message, one line and Open in e-mail (D5). The e-mail route never says sent. With usage data off, the send still goes as the person's own, from a one-off id; `feedback_opened` does not.

**The report's privacy contract holds.** `composeReport(context, body, lastAnswer?)` gains only the answer the person ticked and saw quoted in the sheet; Copy carries the whole answer. `ReportDialog` and the `report/*` messages stay for a shell without the sheet, which falls back to them (R16).

### Equations (Sprint 138, #481)

LaTeX math between dollar signs is read from the file, typeset with KaTeX, edited in place and written back byte for byte. The source of truth is always the LaTeX and its delimiters as written; nothing typeset is ever saved. The decisions and audits are in `docs/development/releases/v2.1.0/sprint-138-equations/`.

| Module (`webview/src/extensions/math/` unless named) | Role |
|---|---|
| `mathSyntax.ts` | The one reading of math, shared by load, paste and the input rule: `$…$`, `$$…$$`, `\(…\)` and `\[…\]` by Pandoc's `tex_math_dollars` rules (the first `$` after an opener closes it or the opener is a dollar; a closing `$` not followed by a digit, no space inside the delimiters), so prices stay text. `\[…\]` counts only on lines of its own, because 2.0.1 saved literal brackets as `\[` and `\]`. `escapeLiteralDollars` escapes, at save, only the dollars that would pair: each pair at its closer, until nothing pairs |
| `mathMarkedExtension.ts` | `marked` tokenizers on the editor's scoped instance (`utils/editorMarkdown.ts`, Sprint 137's pipeline module, added to without changing it): `mathBlock` (never as a list item's first block, which must be a paragraph), `mathInline`, `literalDollar` (a `\$`) |
| `mathNodes.ts` | Three atom nodes: `mathInline` and `mathBlock` keep the LaTeX and its exact delimiters as attributes (the block keeps its own line breaks); `literalDollar` keeps an escaped dollar. `renderText` gives the source with delimiters, so copy, `textBetween`, the AI's selection and comments carry LaTeX. `parseHTML` also takes KaTeX's own HTML and MathML with a TeX annotation, so rendered math pasted from ChatGPT's and Claude's pages becomes equations |
| `mathTurndownRules.ts` | Turndown rules (in `utils/turndownService.ts`'s `createTurndownService`) that write each equation from its attributes, never from text Turndown has already escaped, and the paragraph-wide pass that keeps a pairing literal dollar escaped |
| `mathRender.ts` | Loads KaTeX on demand (the copy Mermaid already ships, one version) and its stylesheet by `<link>` from `media/katex/` beside `webview.js` (`lib/webviewAssets.ts`); a status for loading, ready and unavailable. Typesetting failures become a plain sentence (`mathErrors.ts`) |
| `MathViews.tsx`, `mathEditing.ts`, `math.css` | React node views as experience 38 draws them: inline equations open in place with a result bubble, blocks open a field with the result under it; Escape, Tab, arrows, a click away or ⌘S finish; one undo step per edit; an empty equation deletes itself. The `$…$` input rule, `$$` and Enter, Enter on a selected equation, and the slash and block menus' Equation (`blockItems.ts`) |
| `mathCount.ts` | The equation count on the status bar's word count (`ritemarkEditor.ts`) |

**Export.** `webview/src/lib/mathExport.ts` rewrites each equation in the export HTML, as the last pass after Mermaid and SVG inlining, into one form: its source and delimiters, a status (`ok` or `error`), a 4× PNG drawn from KaTeX's own HTML with only the faces it uses embedded, its width, height and depth in CSS px, and KaTeX's MathML. The host then:

- **PDF** (`src/export/v2/pdfInlineLayout.ts`): paragraphs, headings, list items, quotes and table cells are laid out as runs (text in a face, equations as pictures on the baseline, breaks) on pdfkit, so bold, italic, code and equations share a line. A display equation is centred and scaled to the page width. A typo goes as its source in Courier.
- **Word** (`src/export/v2/mathToWord.ts`): KaTeX's MathML through `mathml2omml` 0.5.0 (LGPL-3.0-or-later), shipped unmodified as an esbuild external in `node_modules` and loaded only when a copy has math. Our wrapper fixes what the converter gets wrong (stretchy fences as `m:d`, large-operator operands, upright function names, double-struck letters, text spaces, `m:argPr` and run-property order). An equation it still can't take becomes its picture; a typo becomes its source.
- **Google Docs** (`src/googleDocs/mapper.ts`): equations as inline and centred pictures through `insertInlineImage` with `objectSize`; math in a table cell as its source, said in the result. The change hash ignores picture bytes.

After a PDF or Word copy, the message counts the equations that went as their source (`mathExportMessage.ts`).

**Assets.** `media/katex/` (a woff2-only `katex.min.css`, 20 faces, `LICENSE`, `VERSION`) is written by a Vite plugin in `webview/vite.config.ts`, which fails the build on a second KaTeX copy or a version mismatch. Neither `media/katex/` nor `mathml2omml` is in an extension release's file list, so equations ship with a shell release. `scripts/validate-build-output.sh` checks both in the built app.

#### TO BE — known limits carried out of Sprint 138

| Limit | Why |
|---|---|
| Math in the AI's sheet shows as source | Decision 7: a later issue |
| A lone equation in a Word table cell is centred | Word centres an equation alone in its paragraph; a cell's single equation is one |
| Ritemark's own Word preview draws equations roughly | #538 |
| Equations in Google Docs are pictures | The Docs API cannot create Docs equations; an inline picture's bottom sits on the baseline, so an equation with depth sits slightly high |
| Math in a Mermaid label shows its source | Mermaid is drawn with `htmlLabels: false`, and Mermaid typesets label math only in HTML labels |

### Decks (Sprint 157, on main from Sprint 159 behind `ritemark.features.decks`, on by default from 2.3)

A deck is a Markdown file, `<name>.rtms` (Sprint 172; one made before may be `<name>.deck.md`), that opens as a slide deck: numbered thumbnails on the left, one slide large in the middle, and the handout (the text of every slide, a part per slide) on the right. Experience 46 (`ritemark-dev/product/design/experience/experiences/decks/`) draws it; the plans are in `docs/development/sprints/sprint-157-decks/` and `docs/development/releases/v2.3.0/sprint-159-decks-training/`. Decks is on by default from 2.3 (#916). The flag remains `status: 'experimental'`, and `ritemark.features.decks` defaults to `true` in `package.json`. With the setting off, newly opened `.rtms` and older `.deck.md` files open as ordinary documents. The OS file association still opens `.rtms` files in Ritemark, and views already open keep their mode.

**The deck's file name (Sprint 172, #940).** `src/decks/deckFileName.ts`, with no imports so the host, the search worker and the webview share it, is the only place that knows a deck's name: `DECK_EXTENSION` (`.rtms`, every deck Ritemark makes), `LEGACY_DECK_EXTENSION` (`.deck.md`, read, never written), `isDeckPath` (both, any case), `deckNameOf`, `deckFileName(name)`, `DECK_GLOB` for `findFiles` and watchers, and `splitFileName` (`.rtms` by its last dot, an old `.deck.md` whole, as patch 018's `ritemarkSplitExtension` splits Documents and the tabs). New → Deck, a copy (`<name> (copy).rtms`, of an old deck too) and a new library topic write `.rtms`; a topic or deck made before keeps its `.deck.md` name, and nothing is ever renamed. Outside the deck code, every check that a file is a document a person writes takes `.rtms` too: the editor's sync (`DocumentSyncCoordinator.isEditablePath`, without which a `.rtms` would open with no sync record), the editor's selector and the `markdown` language (`package.json`), the icon theme, search's formats, links (`internalLinkResolver`), the chat's links and its file picker (`workspaceFileLinks`, `ChatInput`), the sticky-tab healer, Home's Last changed and the folder counts, and a Flow's text input. Agent files, task cards, sample files and transcripts stay `.md` only. The Mac's and Windows' file type is the shell's (Sprint 172 PRs 2 and 3).

**Quick Look for saved decks (Sprint 177, #953).** The default-on macOS `deck-quick-look` flag in `src/features/flags.ts` gates `src/decks/quickLookService.ts` at activation, alongside Decks, the shell print command and both installed Quick Look bundles. `quickLookEvents.ts` owns save and filesystem events, project sweeps and ownership changes. `quickLookJobs.ts` draws saved inputs through the Slides-as-PDF path and checks the dependency fingerprint before publishing. `quickLookCache.ts` is the sole writer and pruner. It serializes writes and pruning across windows, caps individual PDFs at 50 MB and the total cache at 500 MB, and removes entries when their source goes away or their owning project is no longer listed.

`src/decks/quickLook/` uses the same availability gate as the cache service, checked for guidance after synchronous extension activation returns. Its read-only `pluginkit` query checks the thumbnail provider for an explicit off election before Home offers the one-time note after a deck save. `confirmedSettingsVersions.json` gates the Settings path and Open button by macOS major version. The Quick Look proof workflow compares the checked-in list with runner evidence to catch drift. The macOS Help entry “Show decks' first slides in Finder…” calls `_ritemark.deckQuickLook.showHelp`. On unconfirmed versions, Help uses general Mac settings wording.

`macos/quicklook/Shared/DeckCache.swift` validates the read-only handoff in the real home's `Library/Caches/<app bundle ID>/quicklook/v1/`. The key is the hash of the NFC-normalized real source path. The reader checks the source and PDF hashes against the manifest before serving slides. `RitemarkDeckThumbnail.appex` draws PDF page 1, with a bundled deck icon for small sizes or a cache miss. `RitemarkDeckPreview.appex` supplies the slides as a PDF or falls back to the current source text. Both match `ai.productory.ritemark.deck`, use sandboxed read-only access and have no network entitlement.

`scripts/build-quicklook.sh --install` puts both universal bundles in `Contents/PlugIns/` for the arm64 production build and Intel CI. The release records native source and pre-sign bundle digests and validates bundle IDs, host ID, versions, slices, deployment target, content type and resources. `scripts/codesign-app.sh` signs the bundles before the app with their own entitlements, hardened runtime and secure timestamps, then verifies each slice against the Team ID and entitlement allowlist. The full app release covers deep signature verification, notarization and Finder acceptance.

**The file.** Front matter with `deck: 1` and the deck's theme; each slide one fenced block, ```` ```slide <kind> ````, whose body is a strict subset of YAML (`id`, `title`, the kind's words and items, `look`, `picture`, `image`, `skip`, `kept`, `from`), so any AI can read and write it; its speaker notes a ```` ```notes ```` block right after it; the handout the Markdown between slides. `src/decks/deckFormat.ts` reads and writes it, and a later `deck:` version opens as a document rather than be rewritten (`deckMode.ts`).

**Block slides (Sprint 161, PR 1: read and drawn, nothing written).** A fence whose info string is a bare `slide` is a block slide (`deckFormat.isBlockSlide`): an optional header between `---` lines (only `HEADER_KEYS`: id, from, skip, picture, image, kept; read only when every line between is a key, so a first paragraph is never keys) and then Markdown, with Pandoc's `:::` blocks for Columns, Boxes and Steps (`src/decks/blocks/fencedDiv.ts`). `deck: 2` is readable, and a deck may mix both. `slideDataOf(kind, body)` reads either kind (a block slide's `markdown`, and in memory its title from its first heading) and `writeSlideData` writes only a block slide's header lines, so every consumer that knows a slide's kind (the library, the strip, the guard, the AI's `read_deck`) goes through those two. One renderer draws a block slide everywhere (`blocks/slideRenderer.ts`: a scoped `marked` v9 with no raw HTML, no link and no web picture; `slide.css`'s `.is-blocks` rules; the fit as one `--fit` stepped 100 to 60 %): `SlideCanvas` for the strip, the stage (read-only in PR 1), the wall, the presenter view and the library, and `pageHtml` for the page. `legacyToBlocks` draws a v1 slide as blocks in memory: today it gives the library's block stamp (`slideStamp`; `slideStamps` still accepts every older stamp) and the presenter view's comment for a slide's old notes and hidden words; v1 slides are still drawn and edited by their layouts until the slide editor lands (PR 2). The wall and the page take a slide through one function, `publicDeck.publicSlide`, so a layout's hidden words and a block slide's comments never reach either. The presenter view shows the part's comments ("Your comments", `present/partComments.ts`), never the wall. The slide editor's own scoped pipeline (`webview/…/decks/blocks/slideEditorMarkdown.ts`) is never registered on the document editor, so a Text document's `:::` lines stay text; the parity test holds the renderer and that pipeline to the same outline.

**Block slides, PR 2 (the slide editor and the first-edit conversion).** The stage edits a slide as text: `webview/…/decks/blocks/SlideEditor.tsx`, a lean TipTap editor on the slide editor's scoped pipeline, the `:::` blocks drawn as the renderer draws them (`slideDivView.ts`), scaled with `transform: scale` and its bubble menu in `document.body`. The editing model is the spike's "atom plus string body" (`blocks/slideSync.ts`): each change writes the slide's Markdown to its `deckSlide` node with `setNodeMarkup`; an unchanged slide writes back its Markdown as written; a change of the node from elsewhere (undo, an AI's revision) comes in as its smallest replacement (`documentReplacement`); while an input method composes nothing is written and a waiting change is laid over the composed word when it ends; undo is the handout editor's (the slide editor has no history). The fit is `blocks/slideFit.ts` (100 to 60 %, up only with 3 % to spare). A v1 slide of the nine kinds is drawn as blocks everywhere (`convertDeck.blockDataOf` in `SlideCanvas`, `publicSlide` for the wall and the page), so what the person sees is what the conversion writes. Opening writes nothing; the first real edit converts the whole deck in one transaction with it (`handout/deckConvert.ts`, the `DeckConvert` plugin, or the stage's own write): every v1 slide of the nine kinds becomes a bare `slide` with the header and Markdown `src/decks/blocks/convertDeck.ts` writes, its notes and hidden words one comment node at the end of its part (`-->` neutralised; without the comment node they stay in its notes block), the drawn headings written, and the deck view puts `deck: 2` and `handout: text` in the front matter in the same change, taking `deck:` back on an undo. Unknown kinds stay. The host's writes (`DeckLibrary`: copies, `insert_slides`, Update the library, Add to library, Use it, a `from:` line) convert the parts they write (`convertedPart`) and give the deck `deck: 2` (`withDeckVersion`); its other slides stay (a mixed deck). New slides (the strip, a line) are bare block slides. The Speaker notes fold and `PresenterState.notes` are gone (Jarmo, 17 November): anything private is a comment, counted in Publish's "What stays". The AI's `read_deck` shows every slide as block Markdown and the DECKS instructions describe block slides (`ritemarkTools.ts`, `capabilityContext.ts`). Settings hides the layout grid for every slide drawn as blocks; it kept the Steps pill's Label row (`withStepsTag`) until Sprint 164 took both out. Not yet: the / menu's blocks, the icon picker, New slide below and Split (PR 3).

**Block slides, PR 3 (the blocks on the slide; frames 22, 24 and 26).** The slide editor has its own / menu: the shared `SlashCommands` takes an editor's own items, run and suggestion key, and `CommandsList` draws groups and Markdown shortcuts (`BlockItemDef.group`, `.shortcut`; the Text editor's items have neither, so its menu is unchanged). `webview/…/decks/blocks/slideCommands.ts` holds the slide's items (Text: Title, Heading, Bullet list, Numbered list; Blocks: Columns, Boxes, Steps, Table; Media: Picture, Web page; Slides: New slide below, Split slide here `***`) and what they do as ProseMirror steps: a block goes where the / was (in place of the empty line, else after the block the caret is in) with the lines the conversion writes; Picture opens the file picker, the host saves it as a pasted one is (`deck/save-image`) and the stage puts it where the / was; Web page asks for an http(s) address (`SlideBlockTools.WebPageDialog`) and puts it as a link (no live page). While the menu is open, the words after the / are its query and the stage writes nothing (a change of the node waits, as for a composition), so a block is one undo step that leaves the file as it was before the /; a block, an icon, a row or a column is written with `closeHistory`, and so is the first typing after one. Split slide here (the menu, `***` with Space or Enter on an empty line, or the deck bar's "Split at the cursor") cuts the slide editor's document at the caret (`splitSlideHalves`: out of every level the caret ends or starts, a table never cut, a comment going with its block) and `blocks/slideSplit.ts` writes both halves in one `DECK_OPERATION` (the deck converted first), the second half a new slide after the part. New slide below is the strip's insert after the current part; the strip's + menu offers New slide (an empty block slide) and the library's two items, no layouts. A box's icon is chosen from the grid (`slideDivView`'s `pickIcon`, `SlideBlockTools.SlideIconPicker`, the grid shared with the old picker as `slide/IconGrid.tsx`), and a box with none shows a place for one; the change rewrites that box's opening line only (`fencedDiv.withFenceValue`). The Steps pill is typed in a field drawn over it (`PillField`; an editable host nested in ProseMirror's DOM lost the focus at the editor's next redraw), each key written through #752's rule (`setStepsTag`); emptied, the pill hides, and the default word shows faint as the field's placeholder; Settings' Label row brings it back. Enter in a table cell goes to the cell below (a new row under the last), as Tab goes on; Settings' Add a row and Add a column act on a block slide's table through the slide editor (`addToTable`). The slide's save keeps an empty `:::` block and the empty list inside one (Turndown's blank rule replaced in the slide's own service), so a new Boxes slide's empty boxes and a new Steps block's first step stay. "This slide is full" (`slideFit.isFullAt`: the floor and still overflowing) shows in the deck's bar while that slide is current, with Split at the cursor (README, "Nothing around the slide but the slide"); the fit is measured again when a picture loads. A v1 Section slide converts with `section: true` in its header (a new `HEADER_KEYS` boolean), with or without a number: `partHeadingLevel(kind, data)` gives it the handout's H1, `publicSlide` carries the mark and `pageHtml` draws its band, with no numeral when it has no number; it is title-only and drawn big and low (`isCoverSlide`). After the lead's look (#769): a new Columns block's columns are an empty heading over an empty line ("Heading" over "Text" faint, `slidePlaceholderOf`; an empty column reopens the same, `withColumnPlaces`), never written; a new Steps block carries the deck's last pill label as its own `tag` (`lastPillLabel`); the slide never scrolls its words (the title stays whole at the floor); and a `handout: text` deck's empty part gets its empty line back as it opens (`derivedHeadings`), so it has a height. A split, a new slide and a row Enter adds are undo steps of their own (`closeHistory`).

**Comments on the slide, for Claude (Sprint 161; experience 46, frames 27 and 28).** A slide's comments are the handout's own comment notation inside the slide block, and the slide editor's own comment extension (the comment mark, and `commentNode` extended as `SlideComments.SlideCommentNode`: storage of its own per slide editor, so a slide has its one open box, and no ⌘/ of the handout's). What a comment is on is where it is written: the words (`<mark data-comment … data-comment-id>`), a block (a standalone note `<!-- {id:…} … -->` right before a top-level block: the title, a line, a list, a table, a picture, a Columns, Boxes or Steps block whole), or the whole slide (a note with no block after it, at the slide's end). `src/decks/blocks/slideComments.ts` reads that from the Markdown (and words it: "On the four boxes, slide 6"), `webview/…/decks/blocks/slideCommentPlace.ts` from the slide editor's document; a test holds the two to one reading. Every new comment comes through the handout's one door (`CommentNode.startComment`, with a `placeNote` for a block or the slide), so #687's one-box rule holds; the handout's open box gives way first (`yieldOpenBox`). The stage's layer (`SlideComments.tsx`) draws amber markers at the top right of what each comment is on, a thin amber ring while a card is open, and the margin rail's own cards (`ComposeBubble`, `CommentBubble`, exported from `MarginCommentRail.tsx` with the comment operations `removeComment`, `applyCommentNote`, `sendCommentTask`) anchored under it in `document.body`. Ritemark's own right-click menu on the slide (Radix context menu: Cut, Copy, Paste, Comment ⌘/) and ⌘/ start one. The strip counts a slide's comments in an amber dot and the deck's bar has the comments button with Previous and Next across slides (`DeckComments.tsx`). A request (`@claude`, `@chatgpt`, `@opencode`) goes through the comment-task ledger unchanged; the host names the slide in the prompt (`commentTaskPrompt`'s place lines, `slideCommentPlaces`) and in the queued message's chip (`CommentTaskEnqueueMessage.slideAtSend`, read from the live deck at hand-over by the controller's `slideAtSend` dependency, checked by the sheet with `slideAtSendOf`). Privacy is unchanged by construction: the renderer draws no raw HTML, `publicMarkdown`/`publicSlide` take both carriers out, the presenter view reads only the handout part's comments, and a comment never changes how a slide is drawn (`isCoverSlide` and the section rule skip comment blocks; on the stage the notes are `display: none` and the neighbour rules skip them). Not built: See what changed and Undo on the answer (the card is the rail's: its status, Open conversation and Mark as done).

**The Tabs block (Sprint 163, PR 2; decks README "Tabs in the editor", "Tabs are a block of their own", "A tab's pane is ordinary Markdown").** One block on a slide, in a column, in the handout and in any Text document. The file keeps Quarto's tabset, `::: {.panel-tabset}` with a heading per tab (`##` as written for a new block), read and written by `src/decks/blocks/tabset.ts` (`tabsetOf`: the tabs are the ATX headings at the first heading's level, outside code and outside a `:::` block inside; a div with words before its first heading is not tabs and stays as written; `tabsetMarkdown` writes each heading line, its blank line and the blank line between tabs as read, so an untouched block is byte for byte). A tab's heading is never a slide's title (`blockTitleOf` skips the block with `tabsetDepthTracker`), a part's heading, a section or a Contents entry. The renderer draws `blk-tabs` (the band, every pane stacked in one grid cell so the block is as tall as its tallest tab, the chosen one `data-active`; each pane carries its name for print), with Present's choice (`BlockDrawingContext.tabs`); a list's reveal inside a pane never reveals (the block is one item). On a slide the flow is a flex column when it holds Tabs or Columns, and only those give way: a pane or a top-level column that holds more than its room scrolls, with a fade at its foot drawn by a scroll-driven animation (none where unsupported), and words are never made smaller for it (`slide.css`). The editors read it through one `marked` extension (`webview/…/extensions/tabs/tabsMarkdown.ts`, `tabsetStart` so no other `:::` line ever cuts a paragraph: a Text document's other `:::` lines stay text) into `tabsBlock` and `tabPane` nodes, written back by their Turndown rules; a heading at the tabs' level typed in a pane is kept one level down. `TabsView.tsx` is the node view on both editors: the band in a React root of its own (shadcn context and dropdown menus, `ui/tooltip.tsx`): a click opens a tab, a double-click renames, a drag moves it, right-click or the ⌄ opens Rename, Duplicate, Move left, Move right and Delete tab, + adds one, the arrows move along the tablist; the caret going into a pane opens its tab. `tabsCommands.ts` holds the steps (`addTab`, `renameTab`, `duplicateTab`, `moveTab`, `deleteTab`, which dissolves the block into its last tab's blocks, `columnsToTabs`, `tabsToColumns`, `canHoldTabs`, `flattenTabs` for a paste where no Tabs may go). The slide's bar has the Tabs kind (`blockBar.typeMenuKinds`: Tabs ⇄ Columns), Add and Delete; the ⋮ only for a block on the slide itself. The / menus offer Tabs (hidden words tab, tabs, tabset, sakid, sakk, vahelehed), never in a pane, a box, Steps or a table cell. Present: a tab clicked on the presenter view's Now (`present/tab`, presenter only) shows on the wall (`WallState.tabs`, `src/decks/present/wallTabs.ts`), and a move starts every block at its first tab. The page draws a Tabs slide with its first tab, and its handout shows every tab under its name (`publicDeck.HandoutTabsToken`); print shows every tab of a slide under its name (`PRINT_CSS`). Clickable tabs on the page come with the player (PR 4).

**The Label block (Sprint 164, PR 3; decks README "Label, a block of its own").** A short line in the theme's accent, drawn as a pill (the old Exercise pill's look), a block of its own on a slide only: over a title, in a column, in a box or in a tab's pane. The file: a paragraph that is one line `[words]{.label}` (Pandoc's bracketed span, the attribute form of Button's `{.button}`), read and written by the pure `src/decks/blocks/labelBlock.ts` (`labelParagraphOf`, `labelLine`: a bracket, a backslash and the emphasis marks escaped; a span inside other words, a link or another class stays words). The renderer draws `blk-label`, and nothing for an empty one, so the strip, the wall and the page never show it. The slide editor only reads it (`webview/…/decks/blocks/slideLabel.ts`: the `slideLabel` node, `text*` with no marks; its marked extension and Turndown rule keep the line as written while its words are, its blank rule keeps an empty one; Backspace in an empty one removes it; "Label" faint while the caret is in it, `slidePlaceholderOf`); the Text editor and the handout never register it, so there the line stays its words. / → Label in the Blocks group (hidden words tag, badge, pill, eyebrow, silt, märgis). Spacing: the block space under it, 8 px over a heading (`slide.css`). **The pill moved into it:** the Steps block has no pill of its own, and a new Steps block comes without a Label. `labelBlock.withStepsLabels` writes a Steps block's old `tag` as a Label in the same place (before the heading right over the steps, or before the steps; an emptied pill as nothing), and every reader draws a slide through it (`lexBlockSlide`, `blockSlideHtml`, the stage's `stageMarkdownOf`, `fitKeyOf`), so an untouched deck opens and saves byte for byte and looks as it will be written; the deck view writes it with the first real edit, in the conversion's transaction (`convertDeckInto`, `convertDeck.labelledSlideBody`, one Undo), as it converts a v1 slide; `legacyToBlocks` writes a v1 Exercise slide's pill as a Label over its title. A library copy's stamp reads a Label in the pill's place back as the pill (`labelBlock.labelsAsPills`, `deckLibraryFormat.canonicalStepsLines`), so stamps written before stand; an emptied pill's copy gets its stamp renewed with the edit. The page's Contents and Present's timer read the slide's exercise Label from the tokens it is drawn with (`blockStepsLabelOf`: the Label in the place of its first Steps block, or of the nearest block holding it). The migration's line reader skips code, comments and an Agenda block, and a heading right inside a Tabs block at its tabs' level is a tab's name, never a heading over the steps. Removed with Jarmo's yes by name (19 November): Settings' Label row, the rule that a new Steps block took the deck's last label (`lastPillLabel`), the pill's field on the stage, and the column padding-top rule. The code those removals left unused (`withStepsTag`, the `blockStepsTagOf` alias, `SlideSettings`' `stepsTag`/`onUndo` props, DeckView's `stepsTagSetting` and `deckDocument.updateSlideMarkdown`) went in Sprint 164's PR 4, once #819 had merged. The DECKS instructions teach the Label.

**A quote's look and its attribution (Sprint 168 PR 1; decks README "Quotes, prompts and heading levels on a slide", item 1).** `slide.css` draws a quote on a slide as a voice: no fill, a 3 px bar in the full accent, the words in the heading colour at 1.08 em, 6 px between paragraphs. Its attribution is its last paragraph when that opens with "— " or "– " and something is drawn above it in the same quote (a quote of that one line is its words). CSS can't match a paragraph by its words, so the class `blk-by` is written in two places that agree: the renderer's `blockquote` rule (`slideRenderer.quoteHtml`, each block drawn once and in order, for the strip, the wall, the presenter view, the library and the page) and the stage's decoration (`webview/…/decks/blocks/slideQuote.ts`, `quoteByDecorations`, live as words are typed). Both use `isQuoteByWords`; the parity test compares them. Nothing is written to the file. A last line after a line break in the quote's last paragraph ("> Words" then "> — X") is the attribution too (the Experience lead): `slideRenderer.splitQuoteByLine`, a `walkTokens` registered on the renderer's `marked` and on the slide editor's (`slideEditorMarkdown`), splits it off as a paragraph of its own before either draws it, so the stage opens it so; an untouched slide writes back as written (`SlideSync`), and the first real edit writes the blank `>` line.

**Removing a slide from the handout (experience 46, "Removing a slide from the handout"; Jarmo, 16 November, joined for block slides on 17 November).** `handout/deckRemove.ts`, the `DeckRemove` extension (priority 1000, before the editor's own Backspace), takes a plain Backspace in two places. In an empty part (its handout only empty lines and empty headings, and its slide nothing of its own: no Markdown, notes or header key but its id, `joinSlides.slideHasNothing`) it removes that slide and its line (`removeEmptyPart`), never the deck's last slide. At the very start of a part's first line (`partStartOf`) it marks a join on the first press (plugin state only: the line between the parts turns the accent with the note "Backspace again joins slide 14 into slide 13. Nothing is lost." as a node decoration, and the strip lights the lower thumbnail, `SlideStrip`'s `joinAt`); any other key (Esc only that), a click, a blur or a change of the caret or the document takes the mark away and writes nothing. The second press joins the part into the one above (`joinPartUp`): the deck is converted first in the same transaction (`convertDeckInto`, #765), the upper slide's Markdown takes the lower slide's after its own (`src/decks/blocks/joinSlides.joinedSlideMarkdown`: the lower title an H3, its slide-wide picture a Picture block at the end of what moved, its whole-slide comments onto that H3, the upper slide's whole-slide comments kept last), the upper header (picture place, Skip slide, section mark, library line) as it was, and the lower slide node goes, so its handout text follows on in the part above; drawn headings are written with it. Both are one `DECK_OPERATION` transaction with `closeHistory` before it and an empty `closeHistory` after it, so one Undo gives the file back byte for byte and the typing after it is a step of its own. The transaction carries `DECK_REMOVED`; the deck view says "Slide 14 is deleted." or "Slide 14 is joined to slide 13." in the bar with Undo (the deck's own undo, offered only while the undo depth is the one the removal left; a join's line keeps the full slide's line beside it). Each part head has a slot for a ⋯ (`SlidePartHead.partMenuSlots`), where the deck view draws the strip's own menu (`slideMenuItems.ts`, `SlideStrip.SlideMenuItems`, one list for both). Comments ride in the slide's Markdown, so the page's privacy rules (`publicSlide`) are unchanged.

**Slide settings in the slide's own menu (Jarmo, 17 November: "slaidi settings peaks olema siin: mitte kuskil ülal tööriistaribas"; README, "Nothing around the slide").** The gear left the deck's bar, whose left side is the strip button and "Slide N of M". The slide's menu (`slideMenuItems.ts`: Duplicate, Skip slide, Add to library…, Slide settings…, a line, Delete slide), on the thumbnail's ⋯ and right-click and on the part number's ⋯, and the end of the slide editor's right-click menu (`SlideEditor`'s `onSlideSettings`, after Comment, under a line) open one Radix Popover in `DeckView`, anchored with `PopoverAnchor`'s `virtualRef` beside the thumbnail (right), the part number (left) or the right-click point, top-aligned; the slide is made current first (`openSettings`), another current slide closes it, and its close gives the focus back to where the menu was opened (the strip, the part's ⋯, the slide's words). The popover (`SlideSettings`) reads: the library section, Picture, then a Steps label; Skip slide is only in the menu. Since Sprint 162 it holds only the slide's own settings: its "This deck" section (Card | Borderless) and the strip's Deck look… for a deck with no slides moved to the Theme menu on the bar (below).

**The Theme button (Sprint 162 PR 1; step-3-themes.md, frame 12).** `webview/…/decks/ThemeMenu.tsx` on the deck's bar, right before Saved: the drawn theme's swatch and name, and a Radix popover with LOOK (Card | Borderless, the same `setLook`) and THEME. The host lists the project's themes each time it opens (`deck/themes` → `deckPages.themesFor`: the `.theme.md` files in `Slide library/Themes` of the folder the deck reads its theme from, each read by `readProjectTheme`'s rule, and the decks' `theme:` lines from `DeckLibrary.deckThemes`); `deckTheme.themeEntries` adds the built-in Evening when the project has no file at its path and counts each deck for the theme it draws (`themeKeyOf`: the file named when the project has it, compared without regard to slashes or case, else Evening). A project's own `Evening.theme.md` is Evening there: every reader asks for `themePathOf(named)` (Evening's path for none) and `deckPages.readThemeOrEvening` falls back to that file, then to the built-in theme, for the view, the wall, the page and the library's thumbnails. The wall has no bands (step-3-themes.md, Jarmo 17 November): `themeVars.wallGround` is the slide's own ground (`--s-bg`, its soft light anchored to the screen's corner) on the whole screen, white for Borderless; the slide's canvas on the wall has none of its own, and a picture Behind, Left or Right runs past the 16:9 area to the screen's edges (`wallKeys.wallBleed`, `wall.css`). The words, boxes and logo stay in the 16:9 area, centred. On a short bar, flex weights in `decks.css` make the Theme button's name give way first, then Publish's word, the notice's words, and Present's word last. A pick writes `theme: <path>` as one history step of the handout editor that leaves the document unchanged (`theme/themePick.ts`, `DeckPropertyStep`, marked `preventUpdate` so the deck's plugins never take it for the first edit); Card | Borderless goes through the same step; the deck view writes whatever value such a step carries to the front matter, unless the line was changed since by someone else (`applicableChanges`: the newer value stays, and the bar says so), so Undo, Redo and the bar notice's Undo all go the same way, and `frontMatter.headWithPlainKeyChanges` changes only that line, in its own quotes, so an undone pick gives the file back byte for byte. A capture-phase window keydown in `DeckView` (the webview's own script marks an undo outside a text field handled first) makes Cmd+Z on the bar (the focus returns to the Theme button after a pick) the deck's Undo. `useDeckTheme` keeps the drawn theme while a newly picked one is read.

**The theme's own tab (Sprint 162 PR 2; README "Saving a theme", frames 11, 14, 18, 19).** A `Slide library/Themes/<Name>.theme.md` in the project opens as a third path-based mode of the one Markdown editor, beside decks and card pages (`deckMode.themeModeOf`: the flag, a file on disk, directly in that folder of its project; the payload says `themeMode: true`, and `App` draws `theme/ThemeTab.tsx` instead of the editor). It is a mode, not a second editor, for the reason a deck is: VS Code's save, dirty dot, close question, hot exit and the save-conflict and reload hand-off (patch 014) come with the TextDocument. So the draft is the theme document's unsaved text: every change in the tab goes to the host (`theme/set`), which writes only the changed fields' lines in their own quotes (`themeFile.themeTextWith`; a colour change also takes out the hand-picked `card:`/`borderless:` shades, as the prototype's `setThemeField` does) as one minimal `WorkspaceEdit`, and pushes the document back (`theme/state`); a draft changed back to the file's text is reverted (no dot). Auto-save would write the draft at once, so the `ritemark-theme` language (`filenamePatterns: **/Slide library/Themes/*.theme.md`) has `files.autoSave: off` in `configurationDefaults`. The decks read their theme from disk (`readProjectTheme`), so they keep their look until Save; a watcher on `**/Slide library/Themes/*.theme.md` then has every open deck view read its theme again (`DeckPages.themeFilesChanged`). The host side is `src/decks/themePages.ts` (`ThemePages`, composed in `decksHost.ts`): the tab's requests (`themeProtocol.decodeThemeRequest`, exact fields) for Save, Discard (VS Code's Revert on the active tab), the Save notice's Undo (the file's text before that Save written back, the draft kept), Save as a new theme… and opening a deck from "Used by N decks"; the decks that draw it (`DeckLibrary.deckThemeList` with `themeKeyOf`); and the six preview slides (`themePreview.ts`: the deck the tab was opened from, else the first that uses it, else any deck, else a sample, through `wallSlideOf` so only what the room sees is drawn). The Theme menu's Edit <Name> (only for a theme the project has a file for) and New theme… (`theme/NewThemeSheet.tsx`, frame 14: a copy of the deck's theme, Paper or Ember from `themeFile`) go through `deck/edit-theme` and `deck/new-theme`; a new file is written only by the name rule (`newThemeNameProblem`: no name or file the project's themes have, nothing a file name or a deck's plain `theme:` line can't hold) and never over a file, and "Use it in this deck" reaches the deck view as `deck/use-theme`, a pick with its one Undo. Closing a tab with a draft asks with VS Code's own question; it can't list the decks without a patch.

**The AI and themes (Sprint 162 PR 5; step-3-themes.md, frame 13).** The DECKS instructions teach themes from the reader's own constants (`THEMES_FOLDER`, `DECK_FONT_LIST`, the ratios in `themeChange.ts`), the same text for every runtime. The AI writes themes only through four tools in the one registry (`DECK_TOOL_GROUP`): `read_pptx_theme` (the `.pptx`'s `ppt/theme/theme1.xml` through `checkOfficePackage`/`readZipEntry`, colours and fonts as JSON), `set_deck_theme` (a theme file in `Slide library/Themes`, made with `wx` or changed field by field through `themeTextWith`, then each deck's `theme:` line alone, `themeChange.withThemeLine`), `check_theme_colours` (the five pairs: text, headings and accent-as-words on the card, text and accent on white, from `themeVars`) and `set_theme_draft_colours` (the open theme tab's draft through `ThemePages.draftChange`, never saved). A tool knows its chat from the conversation's turn holder (`BrowserTurnPage.conversationId`), which every runtime already passes to Ritemark's tools; `ThemeAi` records the change under it (`ThemeChangeLedger`, in memory: a window reload forgets it) and the sidebar puts See what changed, Undo and Open the theme under that chat's newest reply (`theme-change/add`; Claude's turn or the Codex/OpenCode transcript's). See what changed is a sheet over the deck's stage (`deck/theme-change`, delivered once the deck's view says which slide it shows) or the theme tab's preview (`theme/change`): the first slide and the first with Boxes, Steps or Columns, each drawn by `SlideCanvas` with the old theme and the new. Undo (`undoPlan`) puts back each deck's line that is still the change's, removes a theme the change made only if no deck uses it and its file is as written, and restores a rewritten theme while it holds the change's text; what it did goes back to the chat (`theme-change/undone`). The theme tab's contrast line is Ritemark's own (the Experience lead, 17 November): Check all colours measures, Fix the colours (`theme/check-colours` with `fix`) moves each failing colour's HSL lightness by the least amount that passes, its hue kept (`themeChange.colourFixes`), into the draft, and opens the sheet naming each moved pair. In Ask mode `set_deck_theme` asks first on the unified approval card (`BrowserTurnPage.fileWriteApproval`, set at each turn's start; its request id starts `ritemark-tool-` and is never forwarded to a runtime); the draft-only `set_theme_draft_colours` never asks. A plan-first turn asks too, so nothing is written before its plan is approved; after the card the theme and decks are read again (the person's words typed meanwhile stay; a theme changed meanwhile stops the write). With two OpenCode chats mid-turn the two writing theme tools are refused (`AcpRuntime.chatsContested`), as the browser is. A theme tab is a starting place of its own (`theme`: "Check that the colours are easy to read").

**The handout is a Text document (16 November; decision 12 as Jarmo changed it).** Each part opens with its own heading, written in the Markdown: `#` for a section slide, `##` for every other kind. It is the handout's, not the slide's (except that a slide with no title takes the first heading written in its part as its title, once the caret has left it, once: `deckLines.firstHeadingTitlePlugin`): a heading edit never changes the slide block's bytes (so it never marks a library copy changed: `slideStamp` leaves the part's heading out), and a `title:` edit never changes the handout. Making a part writes its heading (`deckFormat.withPartHeading`: the deck view's `partsFragment` and `DeckLibrary.insertCopies` writing a closed deck; a part made with the strip's + gets a drawn one that follows the title typed on the slide). A part that doesn't open with an H1 or H2 of its own (every part of a deck written before this) shows one drawn from its slide's title (`deckDocument.derivedHeadings`, out of the history and never an update; none for New → Deck's "The deck's title"). A drawn heading is the editor's heading marked `deckDrawn` (`handout/drawnHeadings.ts`): the save leaves it out (`addDeckTurndownRules`), so opening a deck writes nothing whatever the editor does meanwhile; a slide-only change (a title on the stage, a layout) saves without them while each follows its slide's title; the person's first edit of the handout writes them all in that same undo step, as ordinary text from then on, with the front matter's `handout: text` in the same document edit (`DeckView` sends it with the Markdown, and takes it out again if Undo brings the drawn headings back). A deck with that mark never draws a heading, so a heading deleted stays deleted; `insert_slides` into a closed deck without it writes the deck's headings and the mark together (`deckFormat.withWrittenHandout`), and the handout page leaves a marked deck's heading-less parts without one (`PublicDeck.textHandout`; the front matter itself stays private). The editor diffs a host revision against the view's document with its drawn headings (`Editor`'s `viewOfIncoming`, `withDrawnHeadings`), so a revision changes only what it changed. A `from:` stamp written before this counted the heading, so `slideStamps` accepts that stamp too. The handout page shows the same (`pageHtml.opensWithHeading`): a part's own opening heading is its h2, a part without one shows its slide's title, and Contents lists the slides' titles either way. `publicDeck` is unchanged, so the privacy rules and the digest are too. A slide starts only at a slide block: a line the person puts in the handout at the top level of a part (`***`, `---`, Divider from /) becomes a Statement slide there in the same undo step, taking the heading after the line as its title once (`handout/deckLines.ts`); a line before the first slide, in a list, a quote, a paste, a tool's insert or the file stays a line.

**One editor, a mode of it.** A deck is a path-based mode of `ritemark.editor`, as card pages and agent files are, not a second custom editor: patch 014's save-conflict and reload-merge hand-off covers only `ritemark.editor`, so saving, conflicts, the writer's-copy merge and undo stay a document's. The host decides the mode (`deckPages.deckModeFor`: the flag, a file on disk, the name, a readable version) and sends `deckMode` in the editor's payload; `App.tsx` then renders `DeckView` instead of the document view. Each panel keeps the flag it opened with (recorded by `ritemarkEditor.ts` as the panel opens, in a `ModeFixedPerView`): a deck keeps its mode until it is opened again, whatever the flag does meanwhile, and the flag never turns a document view into a deck view. The file itself is read at every payload, so a deck that another program rewrites to a later `deck:` version shows as a document rather than be rewritten in this build's format, and as a deck again once it reads; the library and the AI's tools refuse to write such a file too (`DeckLibrary`). The handout is the document editor holding the whole deck file, each slide an atom node (`handout/deckSchema.ts`, the equation block's pattern: data in attributes, written from them on save by `addDeckTurndownRules`, which is in every save path but matches only `div[data-deck-slide]`); the strip and the stage are drawn from the editor's own document (`deckDocument.ts`), and `handout/deckGuard.ts` keeps typing from breaking a slide node (typing never removes a slide: a slide goes only through the strip's Delete, the part number's ⋯, and the handout's Backspace in an empty part or its two-press join, `handout/deckRemove.ts`). Each slide node draws only where its part starts (`handout/SlidePartHead.ts`: the full-width line and the slide's number); the type, headings, code blocks and / menu are the Text editor's own (in a deck, Divider reads "Divider · a new slide").

| Module | Role |
|---|---|
| `src/decks/deckPages.ts` | The host's side of the mode: which documents open as decks, the open deck views (the Slide library and the AI's tools insert through the one in front, as one undo step there), and the view's `deck/*` requests, decoded with exact fields (`deckProtocol.ts`) and answered to that one webview. `ritemarkEditor.ts` connects a `.deck.md`'s panel and routes `deck/*` to it only when the panel opened with the flag on; the deck pages answer it while its file reads as a deck this build writes, and the Slide library's requests only while the flag is on now (Sprint 159) |
| `src/decks/DeckLibrary.ts`, `deckLibraryFormat.ts`, `deckDocuments.ts` | The Slide library (the folder `Slide library` at the project's top, one `.deck.md` per topic) and the project's decks: copying slides between them with a `from:` line and its stamp, never speaker notes; an open deck read from and written through its document |
| `src/decks/newDeck.ts`, `startCard.ts`, `decksHost.ts` (`ritemark.decks.new`); `webview/src/components/decks/StartCard.tsx` | New → Deck (Sprint 159, PR 7; since 16 November, frame 20), in the project head's New menu while the flag is on: no pick, it makes "Untitled.rtms" ("Untitled N"; Sprint 172) in the folder New was opened from, never over a file, a title slide reading "The deck's title" in the built-in theme, and opens it as a deck with that title selected (`deck/select-title`). Under the handout's first part the start card: Ask the AI to draft it (the words go through the AI's sheet's `startChat`, Home's ready-request path, as the person's first message with the deck in front attached; the AI by Home's `cardAi` rule; hidden with no AI signed in) and Or copy an earlier deck (the project's decks newest first, the Slide library's topics left out; the deck becomes that deck as written, relative paths rebased by `copiedDeckText`, and is renamed "<deck name> (copy)" by a `WorkspaceEdit` so its tab follows; `deck/notice` says so in the renamed tab). A deck is the card's while it is "fresh": a mark in the window's workspace state (`ritemark.decks.freshDecks`, never in the file), dropped once the deck has a second slide or handout text, × is pressed or a row is used (`deck/start-card`, `deck/start-card-gone`, `deck/start-draft`, `deck/start-copy`). Home's Start something has a Deck card that runs the same command (`homeState.startCommand`), while the flag is on: `HomeState.decksEnabled` crosses to Home, `home/start` takes `kind: 'deck'`, and Home redraws when the setting changes |
| `src/decks/SlideLibraryViewProvider.ts`, `decksHost.ts` | The Slide library place (`ritemark-slide-library`, after Tasks) and the composition at activation; the place's view is shown on `config.ritemark.features.decks` |
| `src/decks/sameSlide.ts`, `librarySearch.ts` | "The same slide" (Sprint 165 PR 3, the Experience lead's rule G: a shared id or `from:` line while 30% of the words are still shared, or the same words exactly), pure; and the place's index of the project's decks (`DeckIndex`: each deck read once, then again only when the watcher or its file time says it changed; the grouping redone only after a change) with its search (each slide once, at its newest copy, library slides first) and the tick (`inOpenDeck`). The place's view keeps one index while it watches the decks; the AI's `list_decks` still reads the files itself |
| `src/decks/librarySearchRow.ts` | The place's Search row as the shell's field (#887; patch 018 draws it): what the row's command `ritemark.slideLibrary.search` was sent (the field's `{ text }`, its ↓ and Enter, or nothing: ⌘F and an older shell's row), pure; the names the shell reads (`_ritemark.projectHead.field`, the context key `ritemark.slideLibrary.search.field`). `SlideLibraryViewProvider.searchRow` sends the words to the page (`library/query`, again when the page loads), ↓ and Enter to its first result (`library/focus-results`), and the caret to the shell's field, or to the page's own field when the shell has none; the page's ⌘F asks for that (`library/find`) and its search says "Searching…" after half a second |
| `src/decks/libraryOffer.ts` | The library's offer (Sprint 165 PR 4, the Experience lead's rule F4): on rule G's grouping, decks at least half the same slides (Jaccard) are one family, and the slides in a third of the families and in at least three are offered, six at most, the most families first, each at its newest copy; a slide the library has, or Not now hid, is left out. Pure, no AI call. Not now is kept in `Slide library/.not-now.json` (each slide's places and a hash of its words), never in a deck. Add all and Choose… go through `DeckLibrary.addCopiesToTopic` (one write into Every training, the library insert's copies) and `undoTopicWrite` (its one Undo, a topic it made to the Trash). The place shows it from its own index; the AI's `list_repeated_slides` and `add_repeated_slides` call the same functions (`projectOffer`) |
| `src/decks/deckTheme.ts`, `webview/src/components/decks/theme/`, `ThemeMenu.tsx` | A deck's theme (`.theme.md`): the built-in Evening and the project's files in `Slide library/Themes`, drawn as Card or Borderless through `--s-*` properties; the Theme button and menu, and a pick as one Undo step (`themePick.ts`) |
| `src/decks/themePages.ts`, `themeFile.ts`, `themeProtocol.ts`, `themePreview.ts`; `webview/…/decks/theme/ThemeTab.tsx`, `NewThemeSheet.tsx`, `themeContrast.ts` | The theme's own tab (Sprint 162 PR 2): a theme file as a mode of the Markdown editor, its draft the document's unsaved text, written field by field; Save as a new theme…, New theme… (Paper, Ember), and the open decks following a saved theme |
| `src/decks/themeAi.ts`, `themeChange.ts`, `pptxTheme.ts`; `webview/…/decks/theme/ThemeChangeSheet.tsx`, `webview/…/ai-sidebar/ThemeChangeActions.tsx` | The AI and themes (Sprint 162 PR 5): the theme tools' host (`ThemeAi`), the pure rules (a deck's `theme:` line, a theme from the AI's fields, the five colour pairs, See what changed's two slides, the change record and Undo's plan) and the `.pptx` theme reader. Each change is recorded under the chat it came from (`ThemeChangeLedger`, in memory) and shown under the reply with See what changed, Undo and Open the theme |
| `webview/src/components/decks/slide/` | `layoutSlide.ts` (pure: a slide on a fixed 960 × 540 canvas, every kind fitting itself), `SlideCanvas.tsx` (draws it, with a measuring pass for real font metrics), `convertKind.ts` (a change of layout keeps the words), `slideEdits.ts`, `iconSet.ts` (a box's icon: any Phosphor regular name, always Phosphor's icon, Sprint 169; the grid's 24 names and aliases only for names Phosphor doesn't have; `boxIconOf`'s dashed circle for any other), `pageIcons.ts` and `iconIndex.ts` (generated by `scripts/generate-page-icons.mjs` from `@phosphor-icons/core`: every regular icon's drawing, for the webview and the host; its tags, read only by the icon menu's search, `iconSearch.ts`), `SlideIconGlyph.tsx` (Sprint 169 PR 2: a slide's icon in React, `iconSvg`'s element for element; the old layout and the icon menu draw with it, so no slide icon goes through the chrome's `ui/Icon.tsx`; block slides draw `boxIconBadge`'s same drawing on every surface), `IconGrid.tsx` and `iconSearch.ts` (Sprint 169 PR 3: the icon menu's Search icons field, the caret kept in it; before typing the deck's icons in use, then the 24, then results by name, Phosphor tag and alias (`iconMenuChoices`), "No icons match", No icon at the foot; the icons in use come from `deckIconsInUse` through `DeckIconsContext`, a getter the deck view provides, so the deck is read only as a menu opens; PR 4: a box's unknown name opens the menu with that name in the search (`iconMenuStartQuery`, from the tooltip's Choose an icon or a click on the dashed circle), and a query that finds nothing is read by its words and then by near names, typos within `nearLimit` edits (`nearIcons`, `editsBetween`): "trukc" offers the trucks) |
| `webview/src/components/decks/DeckView.tsx`, `SlideStrip.tsx`, `Stage.tsx`, `SlideSettings.tsx`, `scrollRule.ts` | The deck's bar, the strip (+ between thumbnails, Duplicate, Skip, Delete with Undo), the stage (words typed on the slide; speaker notes folded under it, never sent anywhere), Settings beside the slide, and which slide is current as the handout scrolls |
| `src/runtime/ritemarkTools.ts` (`DECK_TOOL_GROUP`), `src/ai/capabilityContext.ts` | The AI's deck tools (`list_decks`, `read_deck`, `insert_slides`, `update_library_slide`, `add_to_library`; Sprint 162 PR 5: `read_pptx_theme`, `set_deck_theme`, `check_theme_colours`, `set_theme_draft_colours`) and the DECKS section of its instructions, both only while `deckToolsAvailable()`: the flag on and a project folder on disk. With the flag off the tool list, the instructions and `toolSetKey` are main's as before Decks |
| `src/decks/page/` (`publicDeck.ts`, `pageHtml.ts`, `pageScript.ts`, `pageFile.ts`, `pageAssets.ts`, `sheetRows.ts`), `webview/src/components/decks/slide/slideMarkup.ts`, `slide.css`, `pageIcons.ts` | The handout page (Sprint 159, PR 3): `publicDeck` is the one place that decides what of a deck is public (the page shows what the handout shows, minus notes, skipped slides, comments, the front matter, ids and `from` lines, and words a layout keeps for others); `pageHtml` makes one self-contained HTML file from it (the slides drawn by `slideMarkup`, element for element `SlideCanvas`, with the same `slide.css` through esbuild's `.css` text loader; the handout through `marked` with raw HTML shown as words; a CSP that allows only its own script by its hash; every prompt's Copy followed by "Open in Claude" and "Open in ChatGPT", plain links to `claude.ai/new?q=` and `chatgpt.com/?q=` in a new tab, left out over 8,000 characters of address or for a deck with `open-in: none`, `pageHtml.openInAddresses`); `pageScript` is its one script, the reader's seat of Present's player (Sprint 163 PR 4: one slide at a time, the wall's motion and reveal, the quiet line, More, the ticks); `pageFile` writes the local page in `<deck file>.files/` on manual Publish and leaves a file without the Ritemark mark untouched |
| `src/decks/deckPublish.ts`, `webview/src/components/decks/DeckPublish.tsx` | Publish on the deck's bar (Sprint 159, PR 4): the page is written from the view's text (`deckFormat.publishText`: the document's front matter with the view's newest body, where the editor read that front matter as `parseDeck` does, else the document as saved) and each slide's fit, measured on the slides drawn once out of sight, then 2.2's own `ritemark.page.publish` runs on it, waited to its end (`PublishFeature.publishPage`, which says how the flow ended: the gather, the key scan, the sheet, the upload and the records unchanged). One manual Publish per deck at a time; the page is held while its file is written (`PublishController.holdPage`), so no sheet gathers bytes about to change. A first Publish that ends with nothing sent and no failure takes its page back. The chip reads `_ritemark.publish.pageState` and the deck's digest (typing asks only the digest again). The sheet's What goes and What stays rows come from `sheetRows.ts` through `PublishFeature.setPageRows`, only while the page's digest is the one written with them or the deck's own now |
| `src/decks/deckPdf.ts`, `src/decks/deckPdfKinds.ts`, `page/pageFile.buildPrintPage`; shell: patch 021 (`platform/ritemarkPrint/`, `_ritemark.printHtmlToPdf`) | Save as PDF (Sprint 170, #881): Publish is a split button whose ▾ holds Publish… and one item naming the kind of PDF the view saves (with Publish off or not ready, a plain Save as PDF button in its place) (`pdfKindFor` among the kinds the host makes, `DeckPageState.pdf`, empty in a shell without patch 021). The host asks for the file first (the system save dialog in the deck's folder, `pdfFileName`), builds the page as Publish does with each picture copied to the print's own temporary folder (`buildPrintPage`, so no address leads out of it), and patch 021 prints it in the main process: a hidden, sandboxed window on an in-memory session that loads only `file:` addresses inside that folder (plus `data:` and `blob:`), refuses permissions, downloads, navigation and new windows, and writes the PDF beside the page; the page must be a plain `.html` file in the system's temporary folder. The host checks the answer is in that folder, writes the chosen file under a hidden name and renames it into place, removes the folder, and the bar says "Saved as <name>" with Show in folder (`deck/pdf-saved`, `deck/pdf-show`, the last saved PDF per deck). PR 1 makes Slides and handout (the page's `PRINT_CSS`, A4). PR 2 (#885) makes Slides: the same page built with `print: 'slides'`, whose `SLIDES_PRINT_CSS` replaces the A4 rules with one 960 × 540 page a slide on the theme's ground (`--ground`, the wall's `wallGround`), every reveal shown and each tab as the slide holds it; PR 3 (#886) makes Handout: the page built with `print: 'handout'`, its A4 print with `HANDOUT_PRINT_CSS` after it (no slide drawn, each part's number in the margin, `handoutNumbersCss`) and only the text's pictures copied, so each view's item saves its own kind (`pdfKindFor` returns the view's kind or none). The bar's "Saved as <name>" fits its words to the room the bar gives (`noticeCut.ts`, `NoticeWords` in `DeckView.tsx`): a name too long is cut in its middle, its end and extension kept, with Show in folder as an icon right after it; the note gives way before any bar control folds, and the deck's Saved steps aside while it shows (#931) |
| `src/decks/present/` (`presentSession.ts`, `presentProtocol.ts`, `DeckPresenter.ts`), `webview/src/components/decks/present/` | Present (Sprint 159): the session (pure, held by slide id, re-read from the document at every move, skipped slides passed and not counted), the wall's messages (decoded with exact fields; the wall's state is a whitelist and never carries notes), the `ritemark.deckWall` panel, and the deck bar's Present button (`PresentButton.tsx`) with the wall itself (`DeckWall.tsx`, `wallKeys.ts`: its keys, B/"."/W to blank it, the spotlight's keys and click rule; `spotlight.ts`: a slide's items, the hit test and the dimming); `revealSteps.ts`, items one by one (README item 18: the step rules the host holds); `slideArrival.ts` and `rowArrival.ts`, the content arriving in a row (README item 20: how a slide arrived, `WallState.arrival`, decides row or whole; the one drawing, which the published page's script carries as its source); `systemClock.ts`, the system's 12- or 24-hour clock for the presenter view's time of day |
| `webview/src/components/decks/present/DeckPresenterView.tsx`, `presenter.css`; shell: patch 018's `electron-browser/parts/ritemarkPresent.ts` | The presenter view (Sprint 159, PR 6): the `ritemark.deckPresenter` panel in Ritemark Dark (now and next, the notes with A− and A+, the row, the clock against `ritemark-length`, Next, Swap displays). The shell's `_ritemark.present.displays` (the displays, by `getScreenDetails`; patch 004 lets the workbench's own frames ask for `window-management`) and `_ritemark.present.place` (a panel into a window of its own on a display, full screen or windowed, marked as a presentation window) |

**The flag and the frame.** From 2.3 (#916) `ritemark.features.decks` defaults to true. The Slide library place pairs that `setting` with `settingDefault: true` in the frame manifest (#924). The shell seeds the row from the manifest and uses the user's setting, falling back to the manifest default while the extension's configuration registers. A fresh profile sees the library from the first frame. With Decks off it stays hidden from the first frame, including when a saved window last showed the library. Its view's `when: config.ritemark.features.decks` still follows changes live. `scripts/check-frame-manifest.mjs` checks the boolean default against the extension's package.json and continues to refuse an extension release to a shell whose manifest lacks a default-on place.

**Present (Sprint 159, PR 5).** ⌘↩ presents from the current slide and ⇧⌘↩ from the start; the deck view catches both before the handout, so ⇧↩ stays a line break. `deck/present` reaches `DeckPresenter` through `deckPages` after the connected-view check. The host holds one `PresentSession` and opens the wall, a `ritemark.deckWall` webview panel (the `deck-wall` route in `main.tsx`) that draws the slide with `SlideCanvas`: its words, boxes and logo in the 16:9 area, centred, and its ground to the screen's edges (see the Theme button above). The wall's keys, its bar (fading after 2 s), the go-to box and the grid are the webview's; every move goes to the host, which re-reads the document, so an edit made during the talk shows at the next move. Esc closes the wall and returns the deck view to the slide the presenter ended on. The wall's own window comes from the shell's placement (PR 6). Without it, Present stays enabled, and pressing it (or ⌘↩, ⇧⌘↩) is answered before anything opens with a notice in the deck's bar, words only: "Presenting needs a newer Ritemark. Update it, then present again." (`PRESENT_NEEDS_UPDATE`). A dev build without the commands (a `vscode/` copied before patch 018's Present part) answers the same way, with what to run (`PRESENT_NEEDS_PATCHES`); until 17 November it placed the wall with VS Code's own window commands, whose window kept Ritemark's tab row and the desk's edge on the wall, so that path is gone. `RITEMARK_PRESENT_WINDOWED=1` keeps the wall windowed, in a dev build only. Ritemark's extension posts no OS notifications, so Present holds none; VS Code's own come only from its chat sessions and from long task runs.

**The presenter view and the second display (Sprint 159, PR 6).** With the shell's `_ritemark.present.*` commands, `DeckPresenter` places the wall full screen on the display that isn't built in (`chooseDisplays`: not built in and not the primary, then not built in, then not the primary) and, with two displays, the presenter view on the laptop's; the presenter view comes on by itself and the Present menu's Presenter view turns it off (remembered in `ritemark.present.presenterView`), naming the display ("Slides on <name>, notes here"). Only the presenter view's panel gets the notes. Swap displays moves both windows. The shell marks each window it opens (`markRitemarkPresentingWindow`), and only those draw nothing of Ritemark's frame (see layout-invariants); the main window and every other floating window are unchanged. Whether the shell has the commands is asked once (`getCommands(false)`: the names start with an underscore). On a shell without them, outside a dev build, Present stays enabled and answers with the PR 5 notice; nothing opens.

**Live deck publishing (Sprint 175, PRs 1, 5–8).** The publish record holds the per-page live preference and pause. `DeckPublisher.requestLive` reads the latest saved deck for an attached deck view, reuses the manual page build and fit, and calls `PublishController.updateLive`. `deckLive.ts` serializes sends per page, keeps only the latest waiting save, and retries offline while the deck is open. A pause holds until the deck view requests Go on or starts a new live session. Opening a deck projects its state without sending. `LiveSaveReceipt` links a save to its settled result. Superseded saves settle without credit for the update.

**Deck publish files (Sprint 178 PR 3).** The deck renderer writes the local handout and its support files into `<deck file>.files/` and renders a second copy in memory using the beside-the-deck location for hosted references. Gather checks the physical asset paths, keeps the hosted layout and scans the same HTML bytes the host verifies. Manual Publish holds both deploy leases and atomically rekeys the records only after deploy. Legacy live saves use the old key until that move. For a 2.3 record, a Ritemark-marked page or a missing page at the expected beside-deck path preserves the deck’s record. After migration, the old page is eligible for Trash when its mark and published hash match. Verified legacy fonts and logos stay if any neighboring HTML page references them, a sibling page cannot be read, or a save holds them. The record stores the hosted render’s fit for browser rebuilds and live saves before fit is measured.

**Deck folder following (Sprint 178 PR 4).** On rename or move, the host reads the deck at its new path and resolves its links from its old directory. On delete, it captures the open document's text or reads the file before deletion. The folder name appends `.files` to the full deck filename, including `.rtms` or `.deck.md`. Both actions require a link into that adjacent folder or a Ritemark-marked HTML page at its top level, and a scan of up to 500 entries. Inside an owned deck folder, Search, Home’s Last changed list and Home’s folder count omit pictures, top-level `.html` files and everything under top-level `fonts/` or `logos/`, while the Slide library omits all nested decks. The scan accepts pictures linked by the deck, top-level Ritemark-marked HTML pages regardless of filename, pictures and fonts those pages reference (fonts under `fonts/`), subfolders containing only allowed entries, and standard OS clutter. Symlinks and unreadable entries leave the folder in place. Moves rebase the deck's links even when the folder stays. Delete also checks sibling decks for shared use and shows a notice when the folder goes to the Trash. Slide transfers copy project-local pictures from the slide and its handout into the receiving deck’s adjacent folder, reusing identical bytes and keeping the rebased original link if a copy fails (#1118).

**Published pictures and the page follower.** `src/publish/pictureClean.ts` strips picture metadata before upload and preserves JPEG orientation. Publish records hash the sent bytes. Manual publishing discloses pictures left out when cleaning fails, and live publishing pauses. Each published deck version carries a no-store `version.json` with a forward-only version and ordered public slide keys and titles. The page's follower (`pageFollower.ts`) checks while visible and on return to the tab, waits for idle and no text selection, and hands off to the newer page by slide key. It keeps a removed slide visible until the reader uses Go on to. `PAGE_CSP` allows same-origin requests and the follower's script hash.

**The AI's live deck step.** `src/views/liveDeckTurn.ts` matches live-save receipts to files the turn changed and waits up to 30 seconds for a result. Ritemark writes the update or pause step to `liveDeckSteps` on the conversation record so it survives reopening the chat. **No AI tool can publish or switch live.** The deck view owns those actions, including Go on, and `ritemarkTools.test.ts` guards the shared tool registry and the deck-view-only route.

**The timed slide list (Sprint 175, PR 4).** The slide strip keeps its mode in the deck webview's state. Both views read `timetable.ts`; the list's minutes use the deck editor's `updateSlide` transaction. The host decodes `deck/session-time` and writes or clears `ritemark-start` and `ritemark-length` through the deck's edit path. An end edit needs a start and writes the positive difference to `ritemark-length`, which the presenter also reads. The public projection and its digest leave out slide `time:`, `ritemark-start` and `ritemark-length`, so timing-only saves leave the published version as it was.

**The bundle.** `App.tsx` imports `DeckView`, so `media/webview.js` carries Decks for everyone (about 258 KB, 2.9%); a lazy split is later work if load time shows it. Sprint 169 PR 1 added every Phosphor regular icon's drawing (`pageIcons.ts`, +644 KB raw, +185 KB gzip, against a +1 MB budget Jarmo set); PR 2 added 393 bytes raw (+605 gzip); PR 3 brought the search index (`iconIndex.ts`) into the bundle with the icon menu's search (+97,018 bytes raw); PR 4 added 1,724. Sprint 169 in all: +742,731 bytes raw, 71% of the 1 MiB budget (measured from git, `media/webview.js` at each merge and its parent).

#### TO BE — Sprint 159 and later

| Item | Where |
|---|---|
| Themes and theme editing | Roadmap step 3 |
| The place without its setting, the flag gone | Roadmap step 5 |

## Project document reading (Sprint 173)

The shared `documents` group in `runtime/ritemarkTools.ts` exposes the read-only
`read_document` tool through `RitemarkToolsInjector` to Claude, Codex and OpenCode
when a project folder is open. `SearchHost` and `SearchWorkerClient` send a `read`
request with the project roots. The worker calls `documents/readProjectDocument.ts`
without loading the search index. `resolveProjectDocument` checks containment
after canonicalizing the path. The reader checks cloud placeholders and package
limits before extracting text.

`documents/readAsMarkdown.ts` returns Markdown with a header for the document
kind, unit count, selected range and any truncation. `wordMarkdown.ts` keeps
headings, lists and tables. PDF page ranges use the worker's PDF.js reader.
`powerpointMarkdown.ts` reads slides in presentation order and resolves each
slide's own notes relationship. Usage tracking records `feature_used` with
`feature: read_document` and the document kind as `source`.

Both `wordMarkdown.ts` and the Office webview's `docx/docxToMarkdown.ts` use
`documents/ommlToLatex.ts`. The webview carries the equations through Mammoth as
markers and restores them as math before Turndown. Inline math uses `$…$` and
display math uses `$$…$$`, with inline math in table cells. Unsupported equations
keep their text inside the delimiters, and the reader header counts approximations.

## Chat source previews

The shared source instructions in `ai/capabilityContext.ts` ask all three runtimes
to name sources in prose and link the quoted words. `classifyChatHref` decodes
the `#p=…&q=…` fragment into a page or slide and quote. `UnifiedViewProvider`
routes previews and opens through `views/openSourcePassage.ts`, which validates
the project path and uses the worker's `read` request in passage mode.
`documents/locateSourcePassage.ts` returns the literal match for the existing
find navigation. PDF lookup tries the cited page first and searches the other
pages if needed. A PowerPoint link opens the cited slide. A direct Word or PDF
link with an unmatched quote opens at the top.

`chat:source/previewed` returns an error or a preview with the extensionless name, lowercase extension, optional page or slide number, literal quote when found, and a missing flag. The webview reads the requested words and location from the original link when the quote is missing. The card's fallback sends `chat:open-file` with `openLinkLocation: true` so the host validates the same project path and opens the cited page, slide, or document directly.

## Agent Runtime Architecture

### Bundled runtime baseline (Sprint 111, RC-corrected 2026-09-03; Windows sandbox helpers added 2026-09-07)

The v1.10.0 host↔binary baseline is exact and reproducible: Codex `0.153.0`, Claude Code `2.1.239` paired with Agent SDK `0.3.239`, and OpenCode `1.18.21` paired with ACP SDK `1.4.0`. `extensions/ritemark/binaries/agents/manifest.json` remains the single binary supply-chain contract with one row per required component × the targets that component actually supports. Most components cover all three targets (`darwin-arm64`, `darwin-x64`, `win32-x64`); a component may legitimately be platform-scoped when the vendor ships no build for a target. Codex has four mandatory, version-matched components. Two are cross-platform: `app-server` and the sibling `code-mode-host` that serves Code Mode file tools. Two are **win32-x64 only**: `windows-sandbox-setup` and `command-runner`, which Codex spawns on its Windows sandbox path. They have no darwin build by construction — on macOS the sandbox is the OS seatbelt rather than a spawned helper process. Omitting either one leaves every Codex file/exec tool failing at runtime with `orchestrator_helper_launch_failed: ... program not found`, which is exactly the defect shipped in the v1.10.0 Windows installer and fixed in v1.10.1. Claude and OpenCode each have one `runtime` component. Codex retains direct GitHub release assets; Claude and OpenCode retain official npm optional-package artifacts. This changes no `AgentRuntime` interface and adds no runtime kind.

`scripts/validate-agent-runtime-manifest.mjs` is the hard pre-fetch/build gate. Schema 2 requires fourteen component rows and rejects an incomplete component/platform matrix — per-component target sets are declared in the validator's `COMPONENT_TARGETS` map, so a platform-scoped component must match its declared targets exactly and a stray darwin row is rejected — duplicate or noncanonical per-target install names, a snapshot outside the approved pins, malformed checksums/source URLs, stale vendor identity, package-lock drift, or a missing/mismatched Claude optional package. It runs from fetch, runtime verification, and the repository QA gate. The canonical install name is part of the runtime contract: Codex discovers `codex-code-mode-host[.exe]` by its exact sibling filename. The manifest fetcher verifies archive SHA-256 before extraction, validates the recorded path/architecture, and runs each component's supported native smoke (`--version` for primary runtimes, `--help` for the code-mode host). The two Windows sandbox helpers are IPC endpoints rather than CLIs — the command runner wants a pipe handle and the sandbox setup wants a base64 payload, so both exit non-zero on `--version` and `--help`. Their rows carry no `validationArgs`, the fetcher skips the smoke test when that field is empty, and the validator **rejects** `validationArgs` on them rather than requiring it; presence beside `codex-app-server` is the check. Build-output validation and the Windows installer preflight both enumerate the manifest, while macOS signing re-signs every executable component under the agent directory. `.github/workflows/agent-runtime-matrix.yml` reruns the exact SDK compile, native fetch, and component smoke on Intel macOS and Windows x64 when supply-chain inputs change. Full installer/signing and a real packaged Codex file-tool canary remain release gates; a macOS cross-fetch alone proves bytes/layout, not native behavior.

The measured protocol delta is deliberately narrow: generated app-server types from Codex `0.149.0` through `0.153.0` keep every request, notification, and response field consumed by Ritemark compatible; later fields are optional/additive. Ritemark tolerates optional `request_user_input.isBlocking` so older explicitly selected system runtimes still work, while `0.153.0` accepts the current GPT-5.6 model catalog and effort vocabulary. ACP 1.4.0 retains the client API used by `src/acp/`; OpenCode effort discovery stays semantic (`configOptions.category === "thought_level"`) and model-dependent. Composer effort UI belongs to Sprint 112, not this supply-chain baseline.

### Per-turn thinking effort (Sprint 112)

`runtime/thinkingEffort.ts` is the canonical vocabulary and validation boundary for Composer effort: `auto | low | medium | high | xhigh | max | ultra`. `RuntimeSessionConfig` reports model-catalog or live-session capability and optional applied-value evidence; `RuntimeTurnConfig` carries the immutable accepted-turn snapshot. The webview never imports vendor SDK types or hardcodes model IDs. `agent-execute` and the exact-field conversation protocol validate the same union, and the experimental/default-on `composer-thinking-effort` flag gates both UI and host application without deleting stored metadata.

Effort draft state is durable per conversation and runtime. The Composer may change while work is running, but accepted and queued turns retain their own snapshot; requested and provider-evidenced applied values are metadata, never transcript prompt text. Claude maps explicit values to SDK `Options.effort` and changes warm sessions through awaited `applyFlagSettings`; Codex maps execute and plan turns to the same app-server effort and restores its captured default when warm Auto follows a manual override; OpenCode discovers only semantic ACP `thought_level` options after the existing lazy session starts and awaits the full config response before prompting. Unsupported or rejected values fail closed to Auto without neighboring-level coercion or automatic duplicate dispatch.

### Sessions (Sprint 99)

`AgentRuntime` is an adapter — **one instance per runtime KIND**, held by `RuntimeRegistry`. It
mints **one `RuntimeSession` per conversation**:

```ts
interface AgentRuntime {
  createSession(conversationId: string, config: RuntimeSessionConfig): Promise<RuntimeSession>;
  disposeSession(conversationId: string): void; // exactly one provider attachment
  getStatus(): Promise<RuntimeStatus>;   // adapter-level: binary + auth, NOT per-conversation
  dispose(): void;                        // every session
}
interface RuntimeSession {
  readonly conversationId: string;
  prompt(turn); cancel(); respondToApproval(...); dispose();   // this conversation only
}
```

Before Sprint 99, `start()`/`prompt()`/`cancel()` lived on the adapter and `start()` ran on EVERY
turn against the shared instance — so a second conversation overwrote the first one's callbacks. A
session OBJECT rather than an id parameter, because `RuntimeSessionConfig` already carries the
per-turn callbacks: letting them close over the conversation means a callback *cannot* fire against
another one, instead of merely being told not to.

`getStatus()` stays adapter-level deliberately — per-conversation status would imply a
per-conversation binary.

Per-runtime session mapping, and the shared thing each keeps:

| Runtime | Session is | Shared across sessions |
|---|---|---|
| Claude Code | one `AgentSession` (`AgentRunner.ts`) | nothing — the SDK is per-session |
| Codex | one app-server **thread** | ONE `codex-app-server` process, one listener registration; events route by `params.threadId` |
| OpenCode / ACP | one ACP **session** | ONE subprocess (measured: 339 MB for 5 sessions vs 1291 MB for 5 processes) |

### Background work and runtime-initiated turns (Sprint 128)

Claude Code runs subagents (and Bash) as **tasks**, by default in the background. A background task
outlives the turn that started it; when it finishes, Claude opens a **new turn itself** to report
(the SDK closes that turn's `result` with `origin.kind: 'task-notification'`). Per-turn callbacks
cannot carry either — they are cleared at the human turn's `result` and gated by the host's per-turn
token — so this sprint adds a conversation-scoped channel.

```ts
interface RuntimeSessionConfig { …; live?: AgentLiveHooks }          // Claude Code only
interface RuntimeSession { …; stopBackgroundTask?(taskId): Promise<void>; backgroundTaskCount?(): number }
interface AgentLiveHooks {                                            // src/agent/types.ts
  onTaskProgress(p); onBackgroundTasks(tasks); onTasksEndedWithSession(n);
  onRuntimeTurnStart(); onRuntimeTurnProgress(p); onRuntimeTurnComplete(result);
  onToolApproval?(req); onQuestion?(q);                               // outside a human turn
}
```

- **`src/agent/backgroundTasks.ts`** (pure) reduces `task_started` / `task_updated` /
  `task_progress` / `task_notification` / `background_tasks_changed` into card events and the live set
  (replace semantics, ambient tasks dropped). A card's id is the Agent **tool_use id**; the SDK's
  `task_id` is only a fallback. A subagent's own Bash (`owned_by_subagent`) is never a card but counts
  in the live set.
- **`AgentSession`** sends prompts with `origin: { kind: 'human' }`, declares
  `perTaskStopAffordance: true` (Stop ends the turn only; tasks are stopped one by one through
  `Query.stopTask`), and tracks a runtime-initiated turn: a fresh `system:init` or a top-level assistant
  message after a `result`, with no turn open. Results are matched by `origin`. A human prompt sent
  during that turn waits for its result. The inactivity timer runs only while a turn is open.
  An `'ask'`-mode approval or a question outside a human turn goes through `live` to the same gate
  (it used to fail open).
- **Host** (`UnifiedViewProvider._claudeLiveHooks`): hooks close over the conversation, not a turn
  token. A runtime-initiated turn is recorded by `ConversationController.beginRuntimeInitiatedTurn`
  as a `user-message` with a host-written header and the additive field `origin: 'background-task'`
  (older clients ignore it), completed through `completeRuntimeTurn` (no title generation). Context
  packs never send that header; the follow-up answer continues the user turn before it.
- **Webview messages:** `agent-task-progress` (card update in any turn), `agent-background-tasks`
  (live set; `endedCount` when the session ended with work running), `agent-turn-started`
  (`origin: 'background-task'`); webview→host `agent-stop-task`. Activity states gain
  `done-background` / `stopped-background` ("Done — 1 task still running in the background").
  A model or runtime switch that would end live tasks asks first.
- **`runtime/capabilities.ts`** gains `backgroundWork` (Claude Code only). Codex and ACP define none
  of the new members and are unchanged.
- **SDK facts** (Phase 0, Claude Code 2.1.289 / SDK 0.3.289): `session_state_changed` is not emitted
  unless the CLI gets `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS`, so "all finished" is a `result` with an
  empty live set; `task_started` (`is_backgrounded`) precedes the launch tool_result; a task can start
  again under the same id. Evidence: `docs/development/releases/v1.13.0/sprint-128-background-agent-turns/research/`.

### Recoverable runtime failures (v1.10.0 RC correction)

**A wait to try again is shown (Sprint 143, #544).** When ChatGPT answers 429, Codex waits as long as ChatGPT says (minutes) and tries again. Codex starts as the person set it up (their configuration and MCP servers; nothing in `~/.codex` changes), with one addition for Ritemark's own process: `RUST_LOG=error,codex_core::responses_retry=warn` when the environment has none (`codex/codexRetry.ts`, `codexAppServerEnv`), so Codex's log line naming the wait ("retrying sampling request (1/5 in 418.99s)") reaches stderr. `codexAppServer.ts` reads stderr by whole lines (`LineBuffer`), parses that line with its `turn_id`, and re-emits Codex's `error` notification as `codex/error` (an EventEmitter treats an unheard `'error'` as a crash, which the JSON loop used to swallow). `CodexRuntime` pairs the two per turn (`CodexRetryPairing`, keyed by the turn id both carry), in either order, so two chats waiting at once keep their own waits, and calls `onRuntimeRetry`; the host posts `codex-retry` to the sheet, and the status line reads "ChatGPT is busy. Trying again in 7 minutes." (counting down in whole minutes, "in a minute" at the end, "soon" without the length), with Continue with <AI> while more than a minute is left and another AI is ready (it stops the turn, switches the chat and puts the message back in the box; the busy card's own Continue says "Send your message to <AI> instead."). When the retries end on a 429 (`rateLimitExceeded`, or `responseTooManyFailedAttempts`/`responseStreamDisconnected` with status 429), the classifier gives `limit` with `limit: 'busy'` and, when the service named one, `retryAt`; the busy card says "ChatGPT is busy right now" and the status line "Failed". `usageLimitExceeded` keeps the plan-limit card.

Provider error text is diagnostic data, not user-interface copy. The runtime
boundary classifies known recoverable failures into stable `failureKind`
values; Claude distinguishes OAuth from API-key authentication before the
result leaves its runtime session. `agent-result` carries that category
alongside the user-facing error for the live turn, and the same category plus
friendly copy are checkpointed on the canonical terminal conversation event.
Conversation projection restores both after reload or navigation, so recovery
does not depend on transient webview state. The webview renders the action from
the category and never has to parse a vendor sentence. OAuth failures therefore
offer **Sign in to Claude**, while API-key failures offer **Update API key** via
the existing AI Settings path; the raw SDK error remains inside the collapsed
activity trace. That active-turn recovery card takes
precedence over the full-sidebar setup/onboarding gate, so the ensuing
`needs-auth` status refresh cannot hide the action the user was just shown;
empty or newly started conversations continue to use the normal setup wizard.

Claude terminal state is derived from the complete SDK event sequence, not
from `result.subtype` alone. Claude Code 2.1.239 / Agent SDK 0.3.239 explicitly
defines that a `subtype: success` result can still be a failure when its
`is_error` bit is true; the stream also carries a synthetic assistant event
with the provider `error` category. `AgentRunner`
captures that structured failure before rendering assistant content and
normalizes the terminal envelope before any `done` event or assistant text can
escape. A narrow fallback recognizes a short standalone authentication
diagnostic only when no regular assistant event existed; explanatory model
prose is therefore never inferred to be an error. Canonical record decoding
also repairs the exact OAuth-expiry shape written by affected 1.10.0 release
candidates, so projection and model-context construction cannot revive it as a
successful answer after restart.

Claude OAuth and its macOS Keychain credential are app-global even though
conversation sessions are independent. A proven Claude authentication failure
releases every warm Claude session, invalidates setup status, and does not run a
model-discovery probe while authentication is unavailable. Starting or
finishing sign-in also releases stale Claude sessions so a process holding the
old token cannot survive the browser flow and race the new credential. Settings,
commands, onboarding, and the chat recovery card use one app-global login
coordinator (`agent/claudeLogin.ts`); a second surface joins the already-open flow
instead of spawning a competing login process. The coordinator fans completion,
failure, timeout, and cancellation back to every joined surface so none can retain
a stale busy state. It is also the only writer of Claude's signing-in state
(`setClaudeLoginInProgress`, Sprint 160, #696; `claudeLogin.test.ts` checks): the
AI sheet's and Settings' 2-minute polls and status handlers refresh the status but
never end a sign-in that is still running, so a Re-check, a saved key or Settings
can't bring a second Sign in back early; a poll calls the sign-in finished only when
Claude reads signed in with Claude.ai, not ready on a saved key. No credential or
token crosses into the webview.

**The AI's sheet follows a running sign-in (Sprint 160, PR B, #696).** The sheet's cards (`OnboardingWizard.tsx`, `AuthenticateStep`) read `deriveRuntimeAvailabilities`, the same availability the composer reads, so a sign-in started on Home, the welcome or Settings shows there as waiting and Sign in isn't offered twice. What only the host knows reaches the sheet as `onboarding:sign-in {ai, page, line}`: whether the sign-in page is known (never its address) and the card's line. For Claude the host follows the running login without ever starting one (`followClaudeLogin`, with `claudeLoginPage` for its page); for ChatGPT it hears the end from the login's poll (`listenToLoginPoll`) and takes the page from `CodexRuntime.signInPage`. The sheet's Cancel (`onboarding:cancel-sign-in`) runs Home's: `cancelClaudeLogin` or `stopCodexSignIn`, settling quietly; `onboarding:reopen-sign-in` opens the running sign-in's page again or says it didn't open. `CodexRuntime.beginLogin` keeps the pending login and its page on the app-server that started it, and gives that page to every later caller until the login ends, so a second ChatGPT sign-in joins the first instead of asking Codex for another.

Runtime availability is normalized separately from probe lifecycle. The
webview's `runtimeHydration` records only whether each independent status probe
is checking, complete, or failed; `runtimeAvailability.ts` combines that probe
with Claude setup, Codex account, and OpenCode provider/model state into one
canonical `checking | ready | needs-auth | auth-in-progress |
needs-configuration | not-installed | broken | disabled | error` union. Only
`ready` can accept a turn. The sidebar gate, recovery surface, Composer Send
guard, and fallback actions consume this same result rather than implementing
provider-specific readiness tests. Selection is a consumer of an already
hydrated availability snapshot, never a status-probe trigger: bootstrap,
explicit recheck, and account/runtime invalidation own probes. This prevents a
stalled background `account/read` from replacing a known-ready fallback with a
blocking `Checking ...` Composer immediately after the user selects it.

**One readiness answer for every AI (Sprint 181, PR 1).** Each runtime answers "signed in?" and "ready?" for itself: `AgentRuntime.readiness()` returns a `Readiness` (`runtime/readiness.ts`), the availability state above plus `how` the AI is connected (`plan` for a Claude.ai or ChatGPT sign-in, `api-key` for a key saved in Ritemark), and never rejects (a failed read is `error`). The three per-runtime rules (`readinessOfClaude`, `readinessOfCodex`, `readinessOfOpenCode`) live in that file; `availability.ts`'s `deriveRuntimeAvailabilities` reads the webview's probe phases and then calls them, so the host and the sheet share one rule. `AgentRuntime.onDidChangeReadiness` is heard when the runtime's answer changes and never for one that stayed the same (`ReadinessTracker`, `sameReadiness`: state, how and the detail shown), whoever's read found it: Claude's runtime hears every finished, current check through `setup.ts`'s `onSetupStatusRead`, a refreshed one included (#747), and reads again 250 ms after `onSetupStatusDropped`; ChatGPT's notes every `getCodexSidebarStatus()` answer and reads again after `onCodexStatusInvalidated`; OpenCode's reads its provider keys through `acp/acpReadiness.ts` (one reader `extension.ts` registers, booleans only) and reads again when a key or the model lists change. These hooks are joined with a runtime's first listener, so a scheduled run's own instance holds none, and they are not `claudeStatusEvents` reasons, so sign-in polls are left alone. `runtime/readinessHub.ts`'s `ReadinessHub` reads any runtime's answer (`read`, `last`) and gathers their changes into one `onDidChange({ai, readiness})`, branching on no runtime; `UnifiedViewProvider` builds it over its registry, and its `runtimeAvailability` (the welcome, Home, the status bar, the board, decks, pictures) and the comment-task gate read it. Sprint 181's PR 2 moves the places that listen to the separate signals onto the hub's one event.

**Claude's input to it (Sprint 160, #703, #541).** `agent/setup.ts` decides
Claude's sign-in method with one pure function, `detectClaudeAuthMethod`, from
evidence the probe gathers (`probeClaudeAuth`): the CLI's own `claude auth status
--json` answer, whether an Anthropic key is saved in Ritemark, the macOS Keychain
item, and `ANTHROPIC_API_KEY`. The order: the CLI says signed in → its method (a
Claude.ai sign-in still wins over a saved key); the CLI says signed out → a saved
key makes it `api-key`, else signed out; the CLI gave no usable answer → on macOS
the Keychain item (`claude-oauth`, logged when used), ahead of a saved key so a
person with a plan isn't billed on their key unawares, on Windows nothing (cmdkey's
listing repeats its filter in the header, so it read as signed in on every PC), then
a saved key (`api-key`), then `ANTHROPIC_API_KEY`, else signed out. An unusable
answer is recorded as `timeout`, `too-much-output`, `spawn-error:<code>` or `no-json` with its exit
status, time and output sizes, never the output, in a `[ritemark]` warning and in
`SetupStatus.diagnostics`. The saved key comes from one reader `extension.ts`
registers at activation (`readProviderKey`), asked on every probe
(`registerAnthropicKeyReader`); only true or false leaves `setup.ts`. A change to the
key, in this window or another, by any writer (`context.secrets.onDidChange` →
`anthropicKeyChanged`), drops the cached status, and a probe still running caches
nothing; it emits no event, so it can't end a sign-in still running on Home or the
welcome (Ritemark's own key saves emit `settings-updated` themselves). A Claude on the saved key gets it wherever it
runs: chats through `claudeApiKey`, and the Flow's Claude step, which gets the same
reader (`setClaudeCodeNodeKeyReader`), through `AgentExecutionOptions.anthropicApiKey`,
which `runAgent` passes to `claudeRuntimeOptions` (`ANTHROPIC_API_KEY` in the CLI's
environment).

Account failures are provider-scoped, not application-scoped. If the selected
runtime is unavailable while another is ready, the transcript, Composer, and
model selector remain visible; recovery offers both the affected account
action and an explicit switch to a ready runtime. A non-empty conversation is
never silently rebound to a different provider, and later app-global bootstrap
or status refreshes cannot overwrite its pending runtime. Runtime plus model
selection is one atomic conversation action; the first subsequent Send keeps
using the durable cross-runtime boundary contract. If no runtime is ready,
onboarding/setup may take over only an empty conversation. Provider logout or
auth replacement checkpoints active turns for that provider and releases only
that provider's sessions, leaving other runtimes and their work untouched.

**One classifier for all three runtimes (Sprint 139, #376).** `runtime/runtimeErrorPresentation.ts` `classifyRuntimeError(agentId, raw, hints)` turns every turn's terminal error into a kind (`sign-in`, `limit`, `model`, `network`, `provider`) and one sentence. Structured codes come first: Claude's SDK error category (`AgentRunner` carries it as `errorCode`), Codex's `codexErrorInfo` (`codexTurnErrorCode`), OpenCode's ACP error name or −32000 (`acpTurnErrorCode`). Then the provider's envelope is unwrapped (`unwrapProviderMessage`, which `safeFailureMessage` now uses too, so comments and task cards say the same sentence), then anchored matchers from errors seen or read in the bundled runtimes (`research/error-corpus-audit.md`), else the provider's own sentence, never JSON. Only a terminal error is classified, never an answer. The host classifies `onComplete`, `onCodexComplete`, `onExit` and Claude's own turns alike; `agent-result` and `codex-result` carry `errorKind` and `errorDetail` beside the sentence, and both are checkpointed on the terminal event. They are optional and read leniently (`isRuntimeErrorKind`, `decodeRuntimeErrorDetail`); `failureKind` stays as it was, strictly decoded by every 2.x build, so no new value can quarantine a chat in 2.0.x. ChatGPT's and OpenCode's raw text goes to the turn's activity details. The sheet draws one `TurnFailureCard` per failed turn from the kind and its data, live and after a restart (`runtime/turnFailureCopy.ts`, shared with the host; the Experience lead's words): ChatGPT's ended sign-in, OpenCode's refused key, a refused model (Use <catalog default>, which switches and never resends, then "Now using <model>"), a limit with the provider named and where to go (a billing button only for a trusted link domain, audit A3; a plan's limit offers Continue with <AI> through `useReadyAlternative`, the signed-out card's own mechanism), no connection, anything else ("<AI> couldn't finish this request", the provider's sentence once), and an AI that stopped mid-turn (`errorDetail.exited`). The record keeps the card's heading and body as one sentence. A turn with no kind (a chat saved by 2.0) stays one line. The status line says only "Failed", for Claude too, and nothing under a card with a way on (`failureSilencesStatusLine`: sign-in, model, limit). The activity row with the raw text is "What <AI> said". The chat's header shows a state only while it is live (`headerStatusLabel`: Working, Needs you); a turn that ended leaves just the title, while the chats list and the rail keep their marks (`conversationStatusLabel`). Codex's text deltas carry their item id (`AgentProgress.messageId`), and `appendStreamedText` starts a new paragraph for a new message, in the sheet and the record (#552). There is no plan-refusal kind yet: it waits for the Claude Free audit (#496).

**A usage limit says so (Sprint 160, #686).** OpenCode passes on a Gemini 429 as an ACP internal error carrying Google's message text only ("… Please retry in 41.1s."). The classifier reads that time, or `RetryInfo`'s `retryDelay` when a body comes whole (`googleRetryDelaySeconds`), and a Google quota error with a time is the model's usage limit: `limit: 'plan'` with the turn's `model` and `retryAt`, not the quota card. "limit: 0" (no quota for the model) stays the quota card, a daily quota (`PerDay`) gets no time, and "prepayment credits are depleted" stays billing. OpenCode's limit card names the model ("You've used <model>'s limit for now", or "this model's"), says when it can answer again in the person's own time format ("in a minute" under two minutes), and offers the model card's Use <model>: another model with a key, the same provider's first, never one the chat found at its limit that still is (`anotherOpenCodeModel`, `stillLimitedOpenCodeModels` in the webview's `runtimeAvailability.ts`), else Continue with a ready AI. The record keeps the heading with "Try again later, or use another model.", no time, so a saved sentence never goes stale. The summary carries `lastFailure` (`{ runtimeId, kind, limit, model }`, `lastFailureOf`) while the chat is interrupted by a failed turn, built and decoded leniently as `changedFiles` is; an older build drops it. The chats list and the rail say "Limit reached" for a `limit` that isn't ChatGPT's `busy` (`usageLimitRuntime`, `railEntryLabels` in `conversationActionsModel.ts`), the rail's tooltip "Stopped at <AI>'s usage limit" for Claude and ChatGPT (the plan's limit) and "Stopped at <model>'s usage limit" for OpenCode, the model named as the card's title names it (`openCodeLabel`), or "Stopped at a usage limit" when its label is unknown; every other failure keeps "Interrupted". The next message's "The previous agent did not return a saved answer." now needs an earlier request with no recorded end: `buildNormalizedContextPack` returns `hasUnendedRequest` beside `hasUnansweredRequest`, and `transcriptRestoredState` reads it, so a turn that failed or was stopped (an assistant message or boundary `failed`/`cancelled`) adds no line, while one a restart ended still does. The model's context still marks the failed request unanswered. OpenCode's own silent retries before the error (five, about 72 s) are measured in the sprint's `research/2026-11-16-opencode-silent-retries.md`.

Sprint 99 fixed three concurrency defects that the single-conversation shape had hidden:
`CodexRuntime` held `_threadApprovalKey`/`_browserToolsEnabledForThread` as scalars whose mismatch
nulled `_threadId`, so one conversation switching Auto↔Ask would have silently destroyed another's
thread context; `AcpRuntime._recentlyPermissionedWrites` was a process-wide `Set<filePath>`, a
cross-chat approval bypass; and `AgentSession` held single-slot pending-approval fields that
overwrote each other when the model emitted two `tool_use` blocks in one message — a live bug on one
conversation, not just a concurrency risk.

**Browser tools are serialized across conversations** (`BrowserActionTools.callBrowserAction`). There
is one integrated browser and one active tab, so tool calls are commands against shared state.
Per-chat browsers would need per-chat tab ownership in the workbench — shell-tier, out of scope.

### Capability Context (Sprint 101, #154)

The standing "what Ritemark is and how you act inside it" guidance every runtime receives lives in
**exactly one module**, `src/ai/capabilityContext.ts` (`renderCapabilityContext(descriptor)`). It
describes the real capability surface: an agent's only way to change a document is its file-editing
tool writing the markdown file on disk; comments are `<!-- … -->` / `<mark data-comment>` (not
footnotes, not `///`); internal links are relative Markdown links; slash-menu / `/image` / `/diagram`
/ export / voice are USER-ONLY; prefer the integrated browser over `open`/`xdg-open`. Adding a
Ritemark capability = editing this one module.

Sprint 117 gave standalone notes a durable identity carried in the Markdown as a leading `{id:…}`
token, so the comments section also names that token in its preservation rule and forbids agents
from minting or copying one. A capability the agent is told about must be kept true here whenever
the on-disk form changes — the sprint that changes a carrier owns this text.

Each runtime delivers the same context through its own native mechanism — `UnifiedViewProvider` is
the single injection point, rendering `capabilityDescriptorFor(runtime, { browser, board })` into
`RuntimeSessionConfig.extraSystemPrompt`:

| Runtime | Mechanism | Notes |
|---|---|---|
| Claude Code | `systemPrompt.append` (after the safety prefix) | `extraSystemPrompt` → `extraSystemPromptAppend` (`ClaudeCodeRuntime.ts`) |
| Codex | `baseInstructions` (`buildCodexBaseInstructions`) | context IS the base; the legacy `CODEX_BASE_INSTRUCTIONS` survives only as a defensive fallback |
| OpenCode / ACP | per-turn prompt prefix, **once per session** | ACP has no system-prompt concept; `buildAcpPromptText` prepends the context on the first turn only. Each `AcpSession` sends it once, so a conversation sends it again after a turn that did not complete (the sidebar disposes that session) and after a resume |

This replaced a documented asymmetry where `extraSystemPrompt` was APPENDED by Claude but REPLACED
Codex's base — so only Claude received the browser hint. Browser guidance now follows the browser
tools for every runtime: `capabilityDescriptorFor` sets `hasBrowserTools` from the same
`browser-agent-control` flag that injects them (Claude: in-process MCP server; Codex: dynamic tools;
OpenCode: the `ritemark_browser` stdio MCP adapter on `session/new` and `session/resume`, whose tools
the model sees as `ritemark_browser_browser_*`). OpenCode has had the tools since Sprint 79, but its
descriptor said it had none until 2026-09 — Sprint 101's inventory missed the ACP adapter.

Sprint 130 adds `hasBoardTools` and a TASK BOARD section, on whenever the window has a task board:
read and change the board only with the `ritemark_board` tools (never by editing `.ritemark/tasks/`
files), finish a card's turn with `report_result` (up to three things for the user to check), work
toward the card's Done when, put decisions that would change the result to the user with `ask_user`
before long work, and leave marking done to the user. How to report is in this context, not in the
card's message, so the conversation shows the user's own request.

### AS IS (Sprints 1–78) — Three Parallel Worlds

Each runtime was integrated independently. The result is three structurally similar but incompatible stacks:

| Dimension | Claude Code (`src/agent/`) | Codex (`src/codex/`) | ACP/OpenCode (`src/acp/`) |
|---|---|---|---|
| **Interface** | In-process TS SDK (`@anthropic-ai/claude-agent-sdk`) + bundled `claude` binary | Bundled `codex-app-server` binary, hand-written JSON-RPC 2.0/stdio (`codexProtocol.ts` 463 LOC) | `@agentclientprotocol/sdk` over stdio |
| **Session manager** | `AgentRunner.ts` (1235 LOC) | `CodexManager.ts` (906 LOC) | `AcpManager.ts` (286 LOC) |
| **Auth** | Claude OAuth / Anthropic API key | ChatGPT OAuth built into binary | BYOK — env-var injection from Settings |
| **Approval** | `agent-answer-plan` webview message → PlanApprovalCard | `codex-approve` → CodexApprovalCard | `acp-approval-response` → CodexApprovalCard (shared shape, different message type) |
| **Browser tools** | `BrowserToolsInjector` → in-process MCP server | `BrowserToolsInjector` → Codex dynamic-tool projection | `BrowserToolsInjector` → ACP stdio MCP adapter |
| **File attachments** | Full `FileAttachment` (image/pdf/text) | Images converted to data URLs; PDF/text not supported | No attachment support |
| **Model config** | `modelCatalog.getModels('anthropic')` — live `/v1/models` → catalog | `modelCatalog.getModels('codex')` — `~/.codex` cache → catalog | `modelCatalog.getModels('opencode')` — curated BYOK — all via `src/ai/modelCatalog` (Sprint 89) |
| **Webview execute message** | `ai-execute-agent` | `codex-execute` | `acp-execute` |
| **Webview cancel message** | `ai-cancel-agent` | `codex-cancel` | `acp-cancel` |

Sprint 130 replaced the browser-tools row with one registry for all Ritemark tools (see *Ritemark Tool Injection*).

**Dispatch (post-Sprint 79 AS IS):** `UnifiedViewProvider.ts` is 1097 LOC. Three unified switch cases replace the previous 9 runtime-specific variants. Adding a fourth runtime requires only a new adapter class + a registry entry.

### AS IS (Sprint 79) — Runtime Adapter Pattern

```
src/runtime/                          ← added Sprint 79
├── AgentRuntime.ts                   interface + shared types
├── RuntimeRegistry.ts                holds the shared interactive instances (lookup, lifecycle)
├── runtimeFactory.ts                 createRuntime(id) — single runtime construction source (Sprint 80)
├── registry.ts                       RUNTIME_ORDER + isAgentId — the one list of runtimes (Sprint 180 PR 3a)
├── UnifiedApprovalGate.ts            single approval path for all runtimes
└── BrowserToolsInjector.ts           browser MCP injection config (Sprint 130: replaced by ritemarkTools.ts +
                                      RitemarkToolsInjector.ts + RitemarkIpcServer.ts, see Ritemark Tool Injection)

src/agent/ClaudeCodeRuntime.ts   → implements AgentRuntime, wraps AgentRunner/AgentSession
src/codex/CodexRuntime.ts        → implements AgentRuntime, wraps CodexAppServer+CodexAuth
src/acp/AcpRuntime.ts            → implements AgentRuntime, wraps AcpManager
```

**One runtime registry (Sprint 180 PR 3a).** `src/runtime/registry.ts` holds `RUNTIME_ORDER`, the ordered list of runtimes, checked at compile time against `AgentId`, and `isAgentId`. Every list of runtimes in the extension host derives from it: availability, the task board (`BOARD_AGENTS`, the hand-off ledger), the ready request (`AI_ORDER`), the guidance memory and the sheet's AI, Home (`HomeAiId`), conversations (stored, failure, dispatchable and saved-model runtime ids, the legacy migrator), comment tasks, the welcome, the AI status item and the sidebar (its `RuntimeRegistry` map and the messages naming a runtime). Arrays read `RUNTIME_ORDER`, membership checks `isAgentId`, unions `AgentId`, and runtime-to-something mappings are `Record<AgentId, …>` tables (labels, capabilities, probe cost, catalog provider, welcome provider). A new runtime is one row in `AgentId` and `RUNTIME_ORDER`, and the compiler then asks for its row in each table. `registry.test.ts` pins every derived list and refuses any other array of the three ids, union of exactly them, or line comparing a value against all three, anywhere in `src/`. The one deliberate exception is the usage events' allow-list (`analytics/events.ts` `ai_answer_reacted.ai`, `analytics/turnCounts.ts` `agentFamily`): a new runtime is not counted until the sprint adding it puts it there, which is High tier. Since Sprint 180 PR 6a the webview reads the same registry: its `AgentId` is the host's, its labels are the host's `RUNTIME_LABELS`, membership checks use `isAgentId`, and the guard scans `webview/src` too. Card actors map to runtimes through one table, `ACTOR_OF_RUNTIME` and `runtimeOfActor` in `taskBoard/cardTypes.ts`, used by the board host and the board webview. Two empty and per-view labels stay with their views until PR 3 decides where Gemini's turns render: the Claude/OpenCode view's starting-points name and the Codex/OpenCode turn view's `runtime` type.

**Who may run unattended.** `RUNTIME_CAPABILITIES[id].unattendedRun` says whether a runtime may run with no person watching; `capabilitiesFor` answers false for an unknown id. It is read in exactly two places: `countedAgentStep` (`flows/flowTurnCounts.ts`), which refuses a Flow agent step on a runtime without it before the step starts or is counted, and the `AgentTaskHandler` constructor, which refuses a scheduled agent on one. The conversations, the chat sheet and the task board are interactive and do not read it. Claude Code, Codex and OpenCode are true; Gemini will be false in 2.5 (Sprint 180, the Development manager's decision of 2 December).

### Bundled runtime package contract (Sprint 116)

`extensions/ritemark/binaries/agents/manifest.json` schema v3 describes complete downloadable sources rather than assuming one archive equals one runnable component. The v1.11 baseline has 12 source rows and 25 installed files across `darwin-arm64`, `darwin-x64`, and `win32-x64`.

- Codex installs the official package unchanged under `<target>/codex/`. `codex-app-server` runs from `codex/bin/` and resolves its version-matched code-mode-host, ripgrep, zsh, and Windows sandbox helpers from that preserved tree.
- Claude Code remains a flat target runtime and shares its patch number with the exact Claude Agent SDK. The validator requires all eight SDK optional packages at that exact version.
- OpenCode remains a flat target runtime. Its own ripgrep is installed under `<target>/opencode-path/`; `AcpRuntime` prepends only that directory to the OpenCode subprocess `PATH`, avoiding both first-use download and dependence on Codex resources.
- `fetch-agent-runtimes.mjs` verifies archive and installed hashes, rejects unsafe archive entries, enforces the exact Codex member set, then promotes the staged package. Native smoke tests run only on the matching host; Intel macOS and Windows execution stay in the runtime matrix workflow.
- `list-agent-runtime-files.mjs` expands source rows into the exact installed target tree used by staging, installer, and build-output validation, including checksums and generated sidecars.

**`AgentRuntime` interface:**

```typescript
interface AgentRuntime {
  readonly id: AgentId;

  start(config: RuntimeSessionConfig): Promise<void>;
  prompt(turn: RuntimeTurnConfig): Promise<void>;
  cancel(): Promise<void>;
  dispose(): void;

  respondToApproval(requestId: string, approved: boolean, alwaysAllow: boolean): void;
  getStatus(): Promise<RuntimeStatus>;
}
```

**Unified dispatch in `UnifiedViewProvider`:**

```typescript
// 3 cases total (was 9 runtime-specific)
case 'agent-execute': {
  const runtime = this._runtimeRegistry.get(message.agentId);
  await runtime.start(sessionConfig);
  await runtime.prompt({ prompt, attachments });
  break;
}
case 'agent-cancel': {
  this._runtimeRegistry.get(message.agentId)?.cancel();
  break;
}
// agent-approve → _approvalGate.respond(requestId, approved, alwaysAllow)
```

---

## Unified Approval Gate

One webview message contract, one approval card component, all runtimes:

```typescript
// Extension → Webview (all runtimes):
{
  type: 'agent-approval-request',
  agentId: AgentId,
  requestId: string,
  kind: 'file-write' | 'shell-command' | 'permission' | 'plan',
  // kind-specific payload (file path, diff, command, plan text, etc.)
}

// Webview → Extension (all runtimes):
{
  type: 'agent-approve',
  agentId: AgentId,
  requestId: string,
  approved: boolean,
  alwaysAllow: boolean,
}
```

Each runtime adapter translates its native approval format (Codex JSON-RPC, ACP `session/request_permission`, Claude plan approval) into this shape before forwarding to the webview.

### Two-axis turn policy (Sprint 103, supersedes the Sprint 79 three-mode strip)

Two independent per-conversation axes govern agent behavior (Sprint 103, #132):

- **Autonomy** — `approvalMode: 'auto' | 'ask'` (UI labels **Auto** / **Manual**). Legacy `'plan'` in messages/storage normalizes to auto + planFirst.
- **Plan-first** — `planFirst: boolean` (UI: the **Plan** chip; session state, auto-resets when a plan is approved — cancel leaves it on).

Sent as `approvalMode` + `planFirst` on `agent-execute`; the webview derives both from `PendingRuntimeSelection` via `policyOf()` (lossless migration of stored `mode: 'plan'` threads).

| Axis value | Claude Code | Codex | OpenCode (ACP) |
|---|---|---|---|
| **Auto** | SDK `acceptEdits` + canUseTool auto-allow (NEVER `bypassPermissions` — its mere availability disables native plan enforcement) | `approvalPolicy: never`, `workspace-write` | auto-allow `request_permission` |
| **Manual (ask)** | SDK `default` + mutating tools gated via `canUseTool` | `approvalPolicy: untrusted` + `sandbox: read-only` | native `request_permission` prompt |
| **Plan on** | SDK native `permissionMode: 'plan'` (enforced read-only) + `planModeInstructions`; `ExitPlanMode` → plan card; approve → `updatedPermissions setMode` to the autonomy mode, same turn continues | `collaborationMode: plan` on a **read-only sandbox** thread; approval sends the continuation turn on a write-sandbox thread | **not offered** — no enforceable plan contract (capability-gated) |

Capability gating: `src/runtime/capabilities.ts` is the single registry of per-runtime capabilities (`planFirst`, `liveModeSwitch`, `structuredPlanSteps`, `thinkingEffortSource`, `browserContext`, `backgroundWork`, `unattendedRun`), delivered to the webview on `agent:bootstrap`; no component hardcodes runtime ids for capability checks. `browserContext` gates both the host's per-turn browser-context injection and the Composer's browser chip; the chip also requires the page to be shared (since Sprint 134 the share question is asked on the AI's sheet, see *The share question*), so it shows exactly what the host sends.

Mechanics & constraints:
- `allowedTools` in the Claude SDK means *auto-allowed without prompting* and auto-allowed tools NEVER reach `canUseTool` — mutating tools **and `ExitPlanMode`** must be excluded from it (audit F7; only `AskUserQuestion` is documented as always prompting).
- Claude autonomy changes use the SDK's live `setPermissionMode` — no session rebuild, conversation memory survives (Sprint 103, audit F8). A genuine rebuild (model change) emits a `session_reset` progress event rendered as a transcript divider.
- Codex `approvalPolicy`/`sandbox` remain fixed at `thread/start`; the plan boundary (read-only ↔ write sandbox) reuses the thread-reset machinery, and the approved-plan continuation prompt re-carries the task context.
- Prompt-text mode sniffing (`"plan mode"` phrase detection) is removed on both Claude and Codex paths (D4); model-initiated planning is surfaced via the `plan_autonomous` progress event, never silently.
- Activity truth (#161): `webview …/activityState.ts` (`deriveActivityState`) is the single status source for both the conversation status line (`ActivityStatusLine`) and the Sprint 99 thread-rail attention state; a turn with a terminal result cannot be "waiting". Metrics carry `waitedMs` (human-wait time) and `filesModified` is workspace-filtered host-side.
- "Always allow" was removed from the approval card (it was OpenCode-only and did not actually persist); cards offer Approve / Reject only.

---

## Ritemark Tool Injection (Sprint 130)

Ritemark's own agent tools are defined **once**, in `src/runtime/ritemarkTools.ts`: a tool is a name, a description, a zod input shape and a `run`, in a named group. Three groups exist (the third, `ritemark_decks`, is in *Decks*): `ritemark_browser` (navigate, click, fill, type, scroll, snapshot; with the `browser-agent-control` flag, macOS) and `ritemark_board` (list_cards, read_card, add_card, update_card, move_card, report_result, ask_user; whenever the window has a task board). `toolGroupsFor({ browser })` picks a turn's groups; `RitemarkToolsInjector` turns them into each runtime's wiring:

```
ritemarkTools.ts (one definition per tool, zod)
  → Claude:   claudeMcpServers(groups) — a new in-process SDK MCP server per group per session
              (a server serves one connection at a time); allowed names mcp__<server>__<tool>
  → Codex:    codexDynamicTools(groups) — dynamic tools with JSON Schema from zod; calls come back
              through onDynamicToolCall; toolSetKey (sha256 of the tool set) resets the thread when the
              tools change and is part of Codex's continuation fingerprint
  → OpenCode: acpMcpServers(groups) — the generic stdio adapter (out/browser/browserMcpAdapter.js, its
              own esbuild entry) per group; it asks RitemarkIpcServer {op: 'list' | 'call', group} for
              the tools and forwards calls; OpenCode names them <server>_<tool>
```

- **Names are a contract.** The browser tools keep their v1.13.0 names and schemas (tested against the old adapter's copy); #658 added `page_id` to each and reworded the descriptions to say which page they act in. Before Sprint 130 they existed three times (Claude zod, Codex JSON, adapter JSON) and the copies had drifted; `browserMcpServer.ts`, `codexBrowserTools.ts` and `BrowserToolsInjector.ts` are gone.
- **Approval.** Browser and board tools never ask, in any autonomy mode. Sprint 162 PR 5: `set_deck_theme` writes documents, so in Ask mode it asks on the unified approval card first, as the runtime's own file writes do. OpenCode's `session/request_permission` for `ritemark_board_*` (and its `doom_loop` on a board tool) is allowed by `AcpRuntime`; documents still change only through each runtime's own gated file tools.
- **Adding a tool** is a definition in the registry and a test; no runtime file changes.

## Flows Architecture

Flows are JSON-serialized, node-based automation workflows. The engine resolves node dependencies and executes nodes through pluggable executors.

A Flow's agent steps are node types of their own (`claude-code`, `codex`), and `countedAgentStep` refuses any runtime without `unattendedRun` (see *One runtime registry*), so a runtime that is interactive only never runs in a Flow.

Engine files: `FlowExecutor.ts` (run), `FlowScheduler.ts` (timed triggers), `FlowStorage.ts` (load/save/enumerate), `FlowEditorProvider.ts` (custom editor for `.flow.json` files).

Node executors (`src/flows/nodes/`): `LLMNodeExecutor`, `ImageNodeExecutor`, `SaveFileNodeExecutor`, `ClaudeCodeNodeExecutor`, `CodexNodeExecutor`. Template interpolation (`{{variables}}`) handled by `interpolate.ts`.

UI: `webview/src/components/flows/` — canvas editor, node config panels, execution monitor.

**Key invariant:** flow nodes call model APIs directly through their own executors, not through the `AgentRuntime` interface. `ClaudeCodeNodeExecutor` and `CodexNodeExecutor` call their respective managers for single-shot turns within a flow. The distinction — autonomous agent runtime vs. single-shot flow node — is a deliberate design decision (see Locked Decisions).

**Models in Flows (Sprint 141).**
- An LLM step's default is the catalog's `flow-llm` default, in the editor (`flowModelDefaults.ts`, sent in `flow:modelConfig` and again on a catalog update) and in the run (`LLMNodeExecutor`). The bundled defaults are `DEFAULT_MODELS.flowLLM` and `flowLLMGemini`, Gemini 3.5 Flash Lite since 2.1.
- Every Gemini API request sends the key in the `x-goog-api-key` header and never in the URL (`src/ai/geminiRequest.ts`, #558). `geminiRequest.test.ts` scans the source for a Gemini URL with `key=`.
- `listGeminiModels` reads `models.list` page by page.
- A Gemini step's failure goes through `flows/nodes/geminiStep.ts`:
  - a 404 `NOT_FOUND` that names the step's model reads "Google doesn't offer <model> to this API key…" (`isGoogleModelRefusal`);
  - an answer cut off at `MAX_TOKENS` with no text says so;
  - anything else shows Google's own sentence once.

---

## File Attachments

### AS IS

| Runtime | Images | PDFs | Text files |
|---|---|---|---|
| Claude Code | ✅ via `FileAttachment` | ✅ | ✅ |
| Codex | ⚠️ converted to data URLs; no `kind` check | ❌ silently dropped | ❌ silently dropped |
| ACP/OpenCode | ❌ not implemented | ❌ | ❌ |

### TO BE (Sprint 79)

Single `UnifiedAttachment` type in `src/runtime/AgentRuntime.ts`. Each adapter converts to its native format:

```typescript
interface UnifiedAttachment {
  id: string;
  kind: 'image' | 'pdf' | 'text';
  name: string;
  data: string;       // base64 for image/pdf, raw text for text
  mediaType: string;
}
```

- `ClaudeCodeRuntime`: passes through unchanged (already compatible).
- `CodexRuntime`: images → data URLs; PDF/text → inlined as fenced block in prompt preamble with notice.
- `AcpRuntime`: images → inline base64 if provider supports multimodal (check `BYOK_PROVIDER_MODELS`); text/PDF → inlined fenced block with downgrade notice.

---

## Build Pipeline

```
tsc --noEmit + esbuild  extension host: 2 bundles (out/extension.js + out/browser/browserMcpAdapter.js)  [Sprint 92 #105]
Vite → media/webview.js      editors and panels: ~8.3 MB IIFE
                        + media/katex/ (KaTeX stylesheet + 20 woff2 faces, loaded only for math)  [Sprint 138]
Vite --mode office → media/office-preview.js   Word + PowerPoint previews: ~2.5 MB IIFE  [Sprint 124, 125]
                        + office-preview.NOTICES.txt (third-party notices)  [Sprint 125]
apply-patches.sh        applies patches/vscode/001–014.patch to /vscode submodule
gulp darwin-arm64-min   VS Code full build against submodule
codesign                Apple Developer ID + Hardened Runtime + agent binary re-signing (JKBSC3ZDT5)
xcrun notarytool        Apple notarization (pull log with --id before assuming outage)
create-dmg              Sparkle-compatible .dmg
update-feed.json        Stable and canary update feeds → ProductoryHQ/ritemark-native
```

Build prerequisites (not enforceable at commit time): arm64 Node at the exact `vscode/.nvmrc` pin for production, the repo-root `.nvmrc` pin for development, and the `arch -arm64` shell wrapper. Full commands and gotchas in `.claude/skills/vscode-development/SKILL.md`.

**RESOLVED ([#105](https://github.com/ProductoryHQ/ritemark-native/issues/105), Sprint 92):** The host was ~130 loose `.js` files plus the full `node_modules` tree (~180 packages) — root cause of Windows EMFILE, the 0-byte tsc trap (v1.7.1), and DMG bloat. Now esbuild-bundled into **two files** (`out/extension.js` + the standalone `out/browser/browserMcpAdapter.js` subprocess). Pure-JS deps are inlined; `node_modules` is retained ONLY for what esbuild can't/shouldn't bundle: the two ESM agent SDKs loaded via `new Function('return import(...)')` (`@anthropic-ai/claude-agent-sdk`, `@agentclientprotocol/sdk`), `pdfkit` (runtime font-data loader), and `fsevents` (native, macOS-only). Type-checking preserved via `tsc --noEmit`. **Future extension code must follow the bundle-safe rules** (no `__dirname`-depth path math; native/dynamic deps → esbuild `external`; separate-process code → its own entry point) — see `.claude/skills/vscode-development/SKILL.md`. #107 (webview bundle size) and #108 (build-integrity gate) are now unblocked but not built here.

**Known architectural issue ([#107](https://github.com/ProductoryHQ/ritemark-native/issues/107)):** The webview bundle is documented in several places as "~900 KB" but is actually **~7.6 MB** (~8× undocumented growth). All surfaces in one IIFE loaded on every `.md` open. No CI bundle-size budget exists.

---

## Scheduled Tasks (Daemon)

### Per-workspace consent gate (Sprint 107 R2)

Schedule-triggered runs fire without a user gesture, so arming is gated on a
per-workspace opt-in (`src/daemon/workspaceConsent.ts`, stored in
`workspaceState`). D1 = Option A (one-shot non-blocking toast when a workspace
first presents schedule-eligible agents; reversible via the Agent Library's
Scheduled-section Allow/Pause toggle). D2 = grandfather: existing
`DaemonResultStore` run history counts as granted. Without consent the
`Scheduler` still parses and registers entries UNARMED (visible in the Agent
Library, `timerId: undefined`), and `fire()`/`tick()` re-check consent as
defense in depth. The `scheduled-tasks-daemon` flag is unchanged — this is a
layer under it, not a new kill-switch.

### Vision

A daemon is a **scheduler** — "a clock that fires registered tasks." What it fires is deliberately *not* the daemon's concern. Running an AI agent on a schedule is the first and primary use case, but it is one **task handler** among potentially many (git sync, file backup, future deterministic jobs). The scheduler knows only how to fire a task on schedule and record its result; each handler knows what to actually do.

This generality is a structural decision, not speculative scope. Coupling the scheduler to `AgentRuntime` would repeat the mistake the Sprint 79 runtime-adapter work exists to fix: a parallel world per use case. The scheduler-with-pluggable-handlers shape mirrors the runtime-adapter and flow-node-executor patterns already established in this codebase.

### Architecture (TO BE — Sprint 79 foundation, Sprint 80 activation)

```
src/daemon/                          ← NEW in Sprint 80
├── Scheduler.ts                     cron watcher, registration, lifecycle (handler-agnostic)
├── ScheduledTask.ts                 ScheduledTask interface + shared types
├── cron.ts                          minimal pure 5-field cron engine (unit-tested)
├── scheduleParser.ts                schedule frontmatter parser + cron validation
├── handlers/
│   ├── AgentTaskHandler.ts          runs a headless AgentRuntime session (Sprint 80)
│   ├── GitSyncHandler.ts            git pull/commit/push        (stub — interface only)
│   └── ScriptHandler.ts             arbitrary deterministic Node job (stub — interface only)
├── DaemonResultStore.ts             persists run history (workspaceState, 10/run cap per task)
└── DaemonStatusEvents.ts            VS Code status bar + Agent Library notifications
```

The scheduler scans and watches agent files under **both** `.claude/agents/` and `.agents/` in the workspace; a frontmatter `schedule:` block makes a file eligible.

**`ScheduledTask` interface (the load-bearing abstraction):**

```typescript
interface ScheduledTask {
  readonly id: string;
  readonly schedule: string;              // cron expression (future: event triggers e.g. "on-save")
  run(ctx: TaskContext): Promise<TaskResult>;
  readonly autoApprovalPolicy?: AutoApprovalPolicy;
}
```

`Scheduler` depends only on `ScheduledTask`. It never imports `AgentRuntime`. `AgentTaskHandler` is the adapter that bridges the two: it implements `ScheduledTask.run()` by calling `runtime.prompt()` on a headless session. Each run constructs its **own fresh** runtime via the `createRuntime()` factory (`src/runtime/runtimeFactory.ts`) — the single construction source that `UnifiedViewProvider` also uses for the shared interactive registry — so a headless run is fully isolated from the user's live conversation (Jarmo decision #2) and is runtime-agnostic *by construction* (claude-code is the verified default; pointing a task at another runtime is a constructor argument, not a rewrite, and since Sprint 180 PR 3a the constructor refuses a runtime without `unattendedRun`). A future `GitSyncHandler` implements the same interface by calling `simpleGit` — the scheduler is unchanged.

**Key design decisions:**

1. **Scheduler is handler-agnostic.** The clock fires `ScheduledTask.run()` and stores the result. It has no knowledge of agents, git, or any specific job type. New scheduled capability = new handler, not a change to the scheduler. (Same shape as "new automation = new flow node executor.")

2. **Agent runs go through the same `AgentRuntime` interface.** `AgentTaskHandler` calls `runtime.prompt()` like an interactive session, but with a headless session that routes approvals to auto-block-or-skip logic instead of the UI. This is why the `AgentRuntime` abstraction must exist first (Sprint 79 is a hard prerequisite for the agent handler specifically).

3. **No daemon-specific runtime.** The agent handler is a client of the existing runtime layer, not a fourth runtime. It builds its instance through the shared `createRuntime()` factory rather than constructing a concrete runtime class directly — keeping runtime construction in one place.

4. **Auto-approval policy for headless runs:** carried by `autoApprovalPolicy` on the task. For agent tasks: file-reads auto-approved; file-writes blocked and surfaced as a notification; shell commands blocked. The agent's `allowedTools` frontmatter narrows this further. Deterministic handlers (git sync) define their own policy — they are not bound to the agent policy.

5. **Runs only while Ritemark is open (Phase 1, Sprint 80).** Any open window drives the scheduler. True background execution (process survives app close) requires OS-level service integration (launchd/systemd, menu-bar agent) and is **out of scope** until there is user demand. Deferred as a Phase 2 GitHub issue.

6. **Cross-runtime context (Sprint 80 pre-flight, agent handler only):** When an agent-task result is surfaced in the Agent Library alongside interactive history, what context (if any) carries between them? Design decision required before wiring `AgentTaskHandler` — see [#97](https://github.com/ProductoryHQ/ritemark-native/issues/97). Does not block the scheduler or non-agent handlers.

**Sprint 80 scope:** ship `Scheduler`, `ScheduledTask`, `DaemonResultStore`, `DaemonStatusEvents`, and exactly one concrete handler (`AgentTaskHandler`). `GitSyncHandler` / `ScriptHandler` ship as interface-only stubs (`run()` throws `not implemented`) to prove the interface generalizes without committing to their behaviour.

---

## Transcription (Sprint 108)

`src/speech/` turns a recording into a document. It is shaped like `src/runtime/`
rather than folded into `ai/modelConfig.ts`, because an STT engine is a **runtime**
— a child process or an HTTP client, with its own readiness, platform support and
failure modes — not an LLM model id. `ai/modelConfig.ts` remains the single
registry for LLM models, including the one the insights rail uses.

```
src/speech/
├── TranscriptionEngine.ts   the interface (capabilities, readiness, cost, transcribe)
├── engineRegistry.ts        registration + platform filtering + local-first preference
├── engines/
│   ├── whisperLocalEngine.ts   bundled whisper.cpp (darwin-arm64, darwin-x64, win32-x64)
│   └── elevenLabsEngine.ts     Scribe v2, diarized, one request per file
├── JobManager.ts            single-flight queue, progress, cancel, restart recovery
├── SessionStore.ts          file-backed sessions in globalStorage (D5)
├── audioPrep.ts             format gate, afconvert for m4a/aac, waveform peaks
├── durationProbe.ts         afinfo / WAV header — returns null rather than guessing
├── silence.ts               a file with no sound is never sent to an engine (#656)
├── segmentFolding.ts        word stream → segments (majority-vote speaker)
├── insights.ts              one-shot extraction on the existing agent runtime
├── insightsParsing.ts       prompt + citation resolution (pure, unit-tested)
├── insightsLanguage.ts      Auto/known/custom language contract + search + legacy provenance
├── insightsMarkdown.ts      Insights snapshots + exclusive new-file writes
├── speakerNames.ts          full-name whitespace normalization
├── workbenchProtocol.ts     typed/validated webview → host requests
├── transcriptMarkdown.ts    session → document
├── exportTranscript.ts      where the document lands
├── activeTranscript.ts      resolver so the AI sidebar gets the transcript, not the .m4a
└── recording/               direct recording (Sprint 118), see below
```

**Two facts shape every surface** and are not implementation details:

1. **On-device Whisper cannot separate speakers.** whisper.cpp offers only
   English-only turn markers (`-tdrz`) or a stereo split. Real diarization means
   ElevenLabs. So "private" and "knows who spoke" are mutually exclusive, and the
   UI states the trade at the point of choice rather than hiding it.
2. **On-device Whisper runs where Ritemark ships an engine:** darwin-arm64,
   darwin-x64 and win32-x64 since Sprint 129 (#133, #203). The registry still
   reports a computer without one (or one whose engine cannot start, see below),
   so the UI can explain it rather than the feature silently shrinking. m4a/aac
   need `afconvert`, so on Windows those files say to use ElevenLabs.

**Insights output contract (Sprint 113).** The sandboxed workbench sends a
validated discriminated choice: Auto, a known catalog code, or an explicitly
committed normalized custom language name. Search text never crosses the bridge.
The host resolves Auto, passes the resolved language as quoted data to the prompt,
and persists selected/resolved metadata only with a successful result.
Pre-Sprint-113 Insights retain English provenance because their prompt was
implicitly English. The separate
`workbench:createInsightsDocument` request never enters the primary transcript
save path: the host validates filename/path aliases and uses exclusive creation
for an Insights-only Markdown snapshot. It never changes transcript bytes, the
workbench link, or `session.exportPath`. Speaker labels remain ordinary Unicode
strings; normalization preserves word boundaries while the webview alone
ellipsizes long display labels.

Insights generation is a focused, self-contained runtime session rather than an
interactive coding conversation. `RuntimeSessionConfig.availableTools` controls
which built-in tools exist (`[]` removes them), while `allowedTools` continues to
mean only which exposed tools are auto-approved. `settingSources: []` prevents
the extraction from importing user/project/local Claude coding settings, and the
turn requests low thinking effort explicitly. These policies keep authentication
and cancellation on the existing Claude adapter without sharing AI-chat context
or adding another provider stack.

**Engine facts worth not rediscovering** (measured in the Phase 0 audits, see
`docs/development/sprints/sprint-108-transcription-workbench/research/`):

- whisper-cli reads mp3/wav/flac/ogg natively; only m4a/aac need `afconvert`
  (1.2 s for a 60-minute file). Nothing decodes in the webview.
- whisper-cli **exits 0 when audio exists but cannot be decoded**. Success requires
  a parseable JSON sidecar with ≥1 segment, never the exit code alone.
- 60 minutes transcribes in ~154 s (23.5× realtime) at ~2.5 GB peak RSS.
- ElevenLabs `speaker_id` is assigned **per request**, so a diarized file is never
  windowed — windowing renumbers speakers and breaks global rename.
- Webview `<audio>` + `asWebviewUri` serves range requests (seek to 45:00 in a
  42 MB file: 223 ms). The first `play()` must ride a real user gesture.

### Transcript search (Sprint 123)

Search in the Transcript Workbench is webview-only and read-only: nothing is sent
to the host and the session is never changed. `workbench/transcriptSearch.ts` holds
the pure logic — `segmentRuns` mirrors how `SegmentText` renders a segment (its
plain text, or word by word when a word was uncertain), matches are found in that
shown text with per-character case folding so offsets stay aligned, and
`splitRunsAtMatches` cuts the shown runs into plain / match / current pieces
without losing the uncertain-word marking. `TranscriptSearchBar` sits in its own
row above the scrolling transcript (`transcriptColumn` / `transcriptSearch` in
`layout.ts`, the Insights rail's shape). A new query starts at the first match at
or after the playing line; going to a match pauses Follow playback, and **Back to
playing line** resumes it whenever following is paused during playback.

The extension also defaults `workbench.editor.tabSizing` to `shrink` through its
`configurationDefaults`, so a crowded tab row fits instead of scrolling. Browser
tabs already use the page title (VS Code's own `BrowserEditorInput.getName()`); no
VS Code patch was needed.

### Direct recording (Sprint 118)

Record in the Transcribe panel is **capture, not transcription**: it produces one
ordinary 16 kHz mono PCM16 WAV and hands it to the provider's existing
`_stageImport`, so the engine/privacy/cost choice stays exactly where Add recording
puts it. `SessionStore`, `JobManager` and the workbench have no recording branch.

```
src/speech/recording/
├── types.ts               frozen Phase 0 constants, error codes, RecordingProjection
├── protocol.ts            exact-field decoder for transcribe:record/* (ids, never paths)
├── recordingPaths.ts      destination rules, names, (n) collisions, canonical WAV header
├── WavRecordingSink.ts    exclusive .wav.part, serialized append, validate, promote, rebuild
└── RecordingController.ts one session per host; no vscode import (deps injected)

webview/src/components/transcribe/recording/
├── capture.ts             resampler, PCM16 chunker, ack ledger, error naming (pure)
├── captureSession.ts      mic + audio graph lifecycle against an injected AudioEnv
├── useTranscribeRecording.ts   browser AudioEnv + React binding
└── RecordingCards.tsx     permission, live, saving, problem, interrupted-recovery UI
```

**Split of ownership.** The webview owns the microphone and the audio graph; the
host owns every path and the file. The webview never names a file: partials are
addressed by an opaque host id. `TranscribeViewProvider` routes every
`transcribe:record/*` message through the decoder; a malformed one stops an
active recording honestly (it is finalized, never dropped).

**Capture (webview).** A `ScriptProcessor(4096)` in an `AudioContext` created
**inside the Record click** — Chromium only lets a context run when created in a
user gesture, and the host may show a folder picker before it answers, so the
host replies `begin` or `notStarted` and the webview releases the context on
the latter. A 16 kHz context is tried first (browser resampling); the fallback is
the device rate plus a streaming box-filter resampler. Input is unprocessed
(no echo cancellation or noise suppression). 1 s PCM16 chunks carry
`sessionId` + `sequence`; the host acks each one, at most 4 may be unacked, and a
fifth stops with `too-slow` rather than buffering. Elapsed time and size come from
**acked samples**, never the wall clock. A suspended context gets one `resume()`,
then an honest `suspended` stop; a track `ended` stops with `device-lost`.
The card names the input from the track's `label` ("From …" on a muted line under
the status, nothing when there is no label), and `SilenceWatch` turns on a "No
sound from the microphone" line after 3 s with no sample at -80 dBFS (dictation's
rule, `hooks/dictationLevel.ts`); the recording goes on (#656). The settings' name
in it ("System Settings ▸ Sound") comes from the host (`TranscribeState.soundSettings`,
`soundSettingsName` in `speech/silence.ts`); the webview keeps no copy.

**No sound, no engine (#656).** `speech/silence.ts` reads a PCM or float WAV to
its first audible sample. A file silent from start to end is said so on the
pending card, with no engine offered and Record again as its main button, and
`JobManager` refuses it with `silent-audio` before any engine runs (a WAV itself,
another format through the Mac's peaks WAV). The answer is kept per path, size and
modification time, so a silent file is read to its end once, not by the panel and
the job each. Other formats on Windows go on as before.

**File (host).** `WavRecordingSink` creates `<name>.wav.part` exclusively with a
placeholder header and appends in accepted order through one serialized queue.
Stop = checkpoint (header patched, fsync, close), read-back validation, then a
never-overwrite rename to `.wav` (` (n)` if the name was taken meanwhile). A
duplicate chunk is re-acked and changes nothing; a gap or a length mismatch stops
and saves; chunks for another or finished session are ignored. The 4-hour limit
(`MAX_DATA_BYTES`) is enforced by the host, not trusted to the webview.

**Interruption.** Each session is registered in `globalState`
(`speech:recording:partials:v1`) before any audio exists. A reloaded panel
(`transcribe:ready`) or a disposed view detaches the session and checkpoints the
file; `deactivate()` checkpoints through `TranscribeViewProvider.prepareForShutdown`.
The projection lists registered partials with audio; empty or vanished ones are
forgotten. Save rebuilds the header from the size (dropping a torn trailing byte),
validates, promotes and stages; Discard and Cancel move the file to the OS trash,
falling back to delete.

**Destination.** One workspace folder → `<folder>/recordings/`; several → the
active tab's folder (`tabGroups` input, since Markdown opens in a custom editor),
otherwise a quick pick; none → a folder picker before the first recording, the
choice remembered in `globalState` (`speech:recording:noFolderLocation:v1`) and
shown with Change.

**Flag.** `transcribe-direct-recording` (experimental, default-true setting, all
platforms) gates new starts only; a session in progress always finishes. No CSP,
patch or shell change: patch 004 already grants webview microphone access.

**UI primitives added.** `webview/src/components/ui/tooltip.tsx` — the shared
Radix tooltip. Its trigger is a wrapping span because `Button` does not forward
refs (React 18) and a disabled button gets no pointer events; every Transcribe
panel button uses it instead of a native `title`.

**Open debt (partly paid, Sprint 129):** dictation and Transcribe share one engine
resolver (`getWhisperBinaryPath`), one readiness check (`probeWhisper`), one model
table and path (`AVAILABLE_MODELS`, `getModelPath`) and one failure mapping, all in
`voiceDictation/whisperCpp.ts`. The two call paths remain: dictation runs
`--no-timestamps` calls of up to 28 s (`transcribeWav`), and Transcribe runs whole
files with JSON output (`whisperLocalEngine`).

### On-device Whisper engine (Sprint 129)

- **Provenance.** `.github/workflows/build-whisper.yml` builds whisper.cpp v1.8.3
  (pinned commit) per target and runs `scripts/qa/whisper-contract-test.mjs` with the
  app's own argument builders. The output is committed to
  `extensions/ritemark/binaries/<target>/` (shell-tier) and recorded with SHA-256 in
  `binaries/whisper-manifest.json`. `validate-build-output.sh` Check 5b fails a release
  build when an engine is missing, changed (until signing), the wrong architecture, or
  from another platform.
  - win32-x64 is config V: CPU variants chosen at run time (`GGML_BACKEND_DL`), an
    app-local VC++ runtime, and a UTF-8 code-page manifest.
  - macOS builds are one static binary for macOS 12+, with Metal on arm64.
  - Config VK (Vulkan) builds only on request and does not ship.
- **Readiness before download.** `probeWhisper` runs `whisper-cli --help` once.
  - Ready is cached; a failure is remembered for 60 s.
  - The result maps to `missing`, `blocked` (EACCES/EPERM, e.g. Smart App Control),
    `cpu-unsupported` (SIGILL / 0xC000001D) or `failed`.
  - Dictation checks it before offering the model, and the webview's problem dialog
    explains each case per platform (`webview/src/components/dictationProblems.ts`).
- **Two dictation modes** (`dictationModeFor`).
  - `live` on Apple silicon: text is inserted while the user speaks.
  - `deferred` ("speak, then text") on win32-x64 and darwin-x64, where one CPU call
    takes ~20 s whatever its length (Whisper pads every call to a 30 s window).
  - `DictationController` joins audio that waits while a call runs, up to 28 s per
    call (R8). In deferred mode it transcribes full 28 s pieces in the background
    and posts all text once after Stop.
  - Stop always gets `finishing` (when work remains) and then `idle`. Deferred
    `finishing` carries a wait estimate from the last call's duration (globalState).
- **Model per platform** (`defaultModelFile`): `ggml-large-v3-turbo.bin` on Apple
  silicon, `…-q8_0.bin` on win32-x64/darwin-x64. q8_0 has the same Estonian accuracy
  and half the download. The pinned Hugging Face revision is checked by exact size
  and SHA-256.
- **The dictation note is a decoration** (`webview/src/extensions/DictationPlaceholder.ts`),
  not document text, so autosave (1 s) never writes it into the file.

---

## Model Configuration (Single Source of Truth)

### AS IS — Model Catalog resolver (post-Sprint 89, GH #109)

*Amended by Sprint 127 (next section). The live list no longer wins outright: the static layers merge per row, and feed rows can be declared to Claude Code. The layers and the public API below still hold.*

The authority is the **`src/ai/modelCatalog/`** subsystem — a provenance-tracked waterfall
resolving model lists + per-surface defaults for every runtime and view:

**live provider probe → remote catalog → on-disk cache → bundled baseline** (highest-trust-that-succeeds wins).

| Layer | Source |
|---|---|
| Live | Anthropic `GET /v1/models` (primary, API-key); OpenAI `models.list()`; Gemini `/v1/models`; Codex `~/.codex/models_cache.json`; OpenCode: its own list, the `model` option of ACP `session/new` (Sprint 141, below) |
| Remote | `feeds/model-catalog.json` in `ProductoryHQ/ritemark-native` — edit to add a model with **no app release** (HTTPS + strict schema v1 + 512 KB cap + origin allowlist) |
| Cache | last good remote fetch in `globalState` (offline survival) |
| Bundled | `bundledCatalog.ts` typed baseline shipped in the VSIX (offline floor) |

Public API: `getModels(provider)`, `getModel(provider, id)`, `getDefault(provider, surface)`, `onUpdate(cb)`, `refresh()`.
Gated by the `remote-model-catalog` flag (off → bundled/cache floor only). Default Claude model: `claude-sonnet-5`.

An empty remote/cache provider or a provider whose rows are all gated to a newer
app version is not a successful authority: resolution falls through to the
bundled provider floor. Thus every enabled selector has at least one row even
when a structurally valid higher-priority catalog is unusable.

Live runtimes may expose several request aliases for one actual model. The catalog
preserves the provider's `resolvedModel`, groups only exact equal resolved identities,
and exposes one selectable representative plus retained aliases and provider-default
metadata. Persisted aliases reconcile at this boundary; the webview never deduplicates
by label. Claude sessions receive the request id and expected resolved identity
separately, so init diagnostics compare like with like while genuine model drift still
surfaces. A provider-default row uses one accessible trailing `*` in the picker.

### AS IS — Existence, runnability and presentation (post-Sprint 127, #343)

Before Sprint 127, a subscription user saw only the models that the bundled CLI was compiled with ("live wins"), and a stale feed was ignored as a whole. So a new Anthropic model waited for a CLI bump in a shell release. Sprint 127 splits the one authority into three (Jarmo, 2026-09-24).

Decision D4, the same day, adds one fact that shapes all three: **Anthropic ties each new model to a minimum Claude Code version** (`min_claude_code_version` in its Claude Code model catalog). So new Claude models reach users mainly through a *current bundled Claude Code*, which every release checks (below).

| Question | Authority | Mechanism |
|---|---|---|
| Does the model exist? | Anthropic | `GET /v1/models` with the credential the runtime uses: API-key sign-in only (R2). For subscription users it is the runtime's own list plus the declared feed rows. |
| Can the runtime run it? | The runtime | Claude Code's `supportedModels()`, extended by **declarations**. Feed rows with `claudeCode.inject` go to the SDK as `settings.modelPicker` (the flag-settings layer, honored with `settingSources: []`), and the output budget goes in as `CLAUDE_CODE_MAX_OUTPUT_TOKENS`. |
| How is it presented? | Ritemark | A per-row merge of the bundled catalog with the remote/cache feed. |

**Static merge** (`resolver.ts` `mergeStatic()`):
- A row in both documents takes the fresher document's row.
- A bundled-only row is kept.
- A feed-only row is kept when it is automated (`provenance: 'auto'`) or when its `addedAt` is after the bundled `updatedAt`.
- A fresher `retired: true` row is a tombstone. It hides the model everywhere, live lists included.
- A live alias row, such as `opus` → `claude-opus-5-5`, takes the curated label, description and order of the model it resolves to, and keeps its own id so that a saved alias still resolves (PR #347 review).
- Automated rows never become defaults.
- `minAppVersion` keeps automated rows (`1.12.0`) away from older clients.

**Declarations** (`runtimeDeclarations.ts`, pure):
- Discovery declares every declared row, so the probe lists them.
- A session declares only the model it runs, and the session is rebuilt when that declaration changes (`ClaudeCodeRuntime`).
- `behavesAs` is honored only on curated rows.
- A declaration is dropped once the runtime knows the id natively (compared modulo `[1m]`).
- Retired or malformed ids are never declared. The CLI accepts any id verbatim, so the client validates ids against `CLAUDE_MODEL_ID_PATTERN`.
- With the `remote-model-catalog` flag off, there is no fetch, no injection and no declaration.

**Pickup:**
- The feed is polled every 10 minutes with `If-None-Match`, so an unchanged feed is a 304. It is also polled when a stale sidebar becomes visible.
- Discovery is probed again only when the declaration signature changes, or every 6 hours.
- A saved model that is no longer available is replaced visibly: an init line says `X isn't available right now — using Y.` The host compares every Claude turn against the saved `ritemark.ai.selectedModel`, because the sidebar usually sends the replacement itself. It names the substitution once per conversation, keyed by the accepted conversation id: the first turn of a new conversation replaces the sidebar's client id. The setting's contributed default is empty, which means no choice: the turn runs the catalog default and there is no notice.
- Model menus offer Claude 5 and newer (v1.14.0). The resolver marks an older Claude model from any source `hidden` and sorts it last (`CLAUDE_MENU_MIN_GENERATION` in `resolver.ts`). The row stays resolvable, so a saved selection runs without a substitution notice. The composer's Claude and OpenCode groups skip hidden rows. The catalog keeps Opus 4.8 and Haiku 4.5 as deprecated rows, so a subscription whose live list no longer names them can still run a saved pick.
- Model-unavailable CLI and API errors name the model and point to the model menu. They add no new `failureKind`.

**Claude Code currency (D4).**
- v1.12.0 bundles Claude Code 2.1.281 with SDK 0.3.281, and it lists Opus 5.5 natively.
- Before each release, `npm run check:anthropic-models` reads Anthropic's catalog (`downloads.claude.ai/model-catalog/v1/catalog.json`, undocumented) through `anthropicCatalogCheck.ts`. That module is pure and not bundled.
- The check raises an alert when the catalog cannot be read, has changed shape or has expired, or when a model needs a newer Claude Code than the runtime manifest bundles. It warns when a `main` model is missing from the bundled lineup.
- The app itself never reads this catalog.
- The feed in `ProductoryHQ/ritemark-native` is edited by hand when needed. There is no publisher: the automatic one was withdrawn with D4.
- A feed row may declare a model only when the bundled Claude Code meets Anthropic's minimum for that model.
- Release steps are in `.claude/skills/release/SKILL.md` ## Claude Code and model currency.

**The feed's readers and its refresh (Sprint 141, #530).**

**Who reads it.** Every release from 1.8.1 reads the same feed, with two resolvers:
- 1.8.1–1.11.0 take it whole:
  - 1.8.1–1.10.1 whatever its date, 1.11.0 when it is at least as new as their bundled catalog;
  - their `getDefault` returns the configured default as written (1.8.1–1.9.0), or the first row when it isn't listed (1.10.0–1.11.0);
  - they don't know `provenance`, `addedAt` or `retired`.
- 1.12.0 and later merge it row by row, as above.

**The refresh at each shell release.**
- `scripts/export-bundled-model-catalog.ts --merge` makes the candidate. `feedExport.ts` carries a curated feed row's `claudeCode` and `minAppVersion` onto a bundled row that has none (1.12.0's Sonnet 5.5 declaration), and adds the gates in `feedGates.ts`.
- **No bundled row carries `minAppVersion`.** The catalog resolves as app version 0.0.0 before activation, so a bundled gate would hide the row from the build itself.
- `npm run check:model-feed` (`scripts/check-model-feed.ts`) resolves the current and the candidate feed with each release's own `schema.ts`, `resolver.ts`, `bundledCatalog.ts` and `runtimeDeclarations.ts`, taken with `git archive`. It reports rows, defaults and declarations, and fails on a rejected candidate, an empty provider, or a default that newly falls back.
- The publish is a release step in `ProductoryHQ/ritemark-native` (`.claude/skills/release/SKILL.md`, *The model feed*).

**Declarations for bundled models.** A Claude model this build bundles is declared as its bundled row says, whatever a feed row of the same id carries (`withBundledDeclarations`, `computeDeclarations`). The build knows what its own Claude Code knows natively, so a declaration an older release needs can't cap a newer one's sessions.

**OpenCode's live list (Sprint 141, #529).**
- **The source.** OpenCode answers every `session/new` with a `model` option listing every model it can run with the providers in its environment, and it refuses an id it doesn't list. `AcpManager` hands that list to `modelCatalog.noteOpenCodeModels()`, which keeps it in globalState (`modelCatalog_opencodeModels_v1`) and re-resolves.
- **The rows.** `opencodeLiveList.ts` turns it into `opencode` rows:
  - only Google, OpenAI, Anthropic and OpenRouter routes, and no non-chat routes;
  - a model the catalog curates as listed; a new one only when it is at least as new as the newest curated model of its family, else `hidden` (resolvable for a saved pick);
  - Google's and OpenAI's lists for the person's key narrow new models.
- **The merge.** `resolver.ts` merges per vendor (`mergeOpenCodeVendors`): a vendor with live rows takes them, enriched from its static rows; every other vendor keeps its static rows. So a key without a live list still has a group, and OpenCode stays ready.
- **The flags.** Gated by `remote-model-catalog` and `opencode-integration`, as the other probes.

Open items:
- A per-model `contextWindow` declaration waits for audit A3 (Sprint 127 Q5).
- The signed feed is still deferred (Sprint 89).
- Anthropic's server-served CLI catalog (`tengu_delegated_quail`) is welcome but not relied on. Anthropic keeps it off by default.
- Delivering new models between app releases needs a Claude Code update channel outside full releases. That is a separate decision (D4).
- A system CLI older than the flag-settings `modelPicker` cannot take declarations (S4).

### Agent Chat bootstrap boundary (v1.10.0 RC correction)

`UnifiedViewProvider` delivers model/agent selection through one typed,
generation-scoped `agent:bootstrap` message before starting runtime hydration.
The bootstrap is atomic and may depend only on synchronous local authorities:
feature flags, VS Code configuration, the static agent registry, the synchronous
model-catalog API, bundled BYOK model metadata, capability metadata, workspace
identity, and the bundled Claude SDK version. SecretStorage, CLI/app-server
status, process spawn, filesystem discovery, and network work are forbidden in
this path.

Claude, Codex, OpenCode credential checks, and `.claude` discovery hydrate as
independent domains after bootstrap delivery. Every result carries the concrete
webview generation and a domain revision; the host and webview both reject old
view results and older same-view completions. One failed domain disables Send
and exposes retry/status feedback but cannot clear either model catalog or hide
the selected model. `ai-key-status` is credential data only and never marks the
sidebar configured. The legacy `agent:config` receiver remains temporarily for
older bundles. A host emits that compatibility shape only when it receives the
old bundle's `ready` request, and derives it from the same pure bootstrap data;
the removed monolithic runtime/credential probe is never revived. Filesystem
discovery still runs after that core response; a legacy view receives its later
agent/command result as a second `agent:config`, while a current view receives
the typed `agent:discovery` domain message.

The Agent Chat HTML versions `media/webview.js` with the bundle mtime, matching
the editor provider. A host update must never reuse an unversioned cached
webview script from an earlier release, because that would silently split the
two halves of the protocol across versions.

Conversation persistence is a post-bootstrap hydration domain. Applying
`agent:bootstrap` commits catalogs, selection, and readiness before requesting
`conversation/initialize`; no legacy transcript read or write is reachable from
that atomic commit. `setWorkspaceContext()` changes only in-memory key context.
After the host response, host-canonical/host-compat modes make legacy storage
monotonically read-only and inventory the original records without copying
them. Pre-cutover legacy mode selects an already-scoped archive when present,
otherwise reads the existing global archive in place; a brand-new archive uses
workspace scope. This avoids the temporary double-storage peak of the removed
global-to-workspace copy migration. Quota, corrupt JSON, or unavailable webview
storage may degrade History but can neither throw out of bootstrap nor hide the
model selector, and original legacy records remain untouched for rollback.

`src/ai/modelConfig.ts` is the model-ID registry: every canonical model ID lives in its
per-provider `*_MODEL_IDS` constants, which `bundledCatalog.ts` imports. It also keeps the
OpenAI/Gemini LLM `ModelConfig` arrays (the Flow LLM executor reads API type and reasoning effort
from the OpenAI one), the image-model arrays, `DEFAULT_MODELS` (Flow and assistant defaults) and
the `ModelConfig` types. LLM model lists for pickers and runtimes come from `modelCatalog`; the
Flow editor's image pickers read the image arrays here. Sprint 89 deleted `CLAUDE_MODELS`,
`DEFAULT_MODEL`, `BYOK_PROVIDER_MODELS`, `ClaudeModelOption`, `ByokProvider`/`ByokModelOption`/
`toOpenCodeModelValue`, and the files `src/agent/claudeModels.ts` + `src/codex/codexModels.ts`.

---

## Open Architectural Debt

**Resolved in Sprint 79:**

| Item | Resolution |
|---|---|
| `@agentclientprotocol/sdk` esbuild compatibility audit | Phase 0 audit complete → `research/arch-1-esbuild-audit.md`; no bundler blocker found |
| Unified approval gate (3 incompatible message types) | Done — `UnifiedApprovalGate` + `agent-approve` unified message type |
| `document-search` zombie flag (RAG removed Sprint 74) | Done — flag status set to `'disabled'` with tombstone description |
| `CODEX_MODELS` deprecated constant | Done — deleted; `CLAUDE_MODELS` + `DEFAULT_MODEL` moved to `modelConfig.ts` |
| Codex browser tools: dynamic injection vs MCP server (two patterns) | Done — Phase B: dynamic injection moved inside `CodexRuntime`; `_codexBrowserToolsEnabledForThread` now internal |
| File attachments broken for Codex (partial) and ACP (missing) | Done — `UnifiedAttachment` type; ACP fenced-block fallback with notice |
| `UnifiedViewProvider` at 2480 LOC | Done in Sprint 79 — 2480 → 1097 LOC (target ≤ 1100). **Reopened as tracked debt by Sprint 89**: catalog wiring pushed it to 1223 LOC, back over target — see Version History 2026-07-01 entry; no dedicated extraction sprint yet |

**Resolved in Sprint 134:**

| Item | Resolution |
|---|---|
| `home-launcher` zombie flag (1.x Home launcher replaced by 2.0's Home) | Done — `HomeViewProvider.ts` and its test deleted after spec R14's table was checked; flag status set to `'disabled'` with a tombstone description, as `document-search` was in Sprint 79 |

Post-Sprint 79 items tracked as GitHub Issues:

| Issue | Item | Prerequisite |
|---|---|---|
| ~~[#105](https://github.com/ProductoryHQ/ritemark-native/issues/105)~~ ✅ | **RESOLVED Sprint 92** — extension host esbuild-bundled (2 files); node_modules retained only for the ESM SDKs + pdfkit + fsevents. Unblocks #107/#108. | Sprint 92 |
| [#106](https://github.com/ProductoryHQ/ritemark-native/issues/106) | Typed webview ↔ host protocol — `bridge.ts` is stringly-typed; renames fail silently at runtime | Sprint 79 (reduces message count 9→3 first) |
| [#107](https://github.com/ProductoryHQ/ritemark-native/issues/107) | Webview bundle ~7.6 MB IIFE (documented as ~900 KB); no CI size budget; all surfaces loaded on every `.md` open | #105 esbuild first |
| [#108](https://github.com/ProductoryHQ/ritemark-native/issues/108) | Build-integrity gate — Gate 1 has passed 0-byte builds (v1.7.1); checks presence not integrity | #105 esbuild first |
| [#109](https://github.com/ProductoryHQ/ritemark-native/issues/109) | Model gateway — **model-resolution unified in Sprint 89** (`src/ai/modelCatalog/` resolver + publishable catalog); shared **retry + telemetry** unification still deferred | Sprint 89 (partial) |
| [#97](https://github.com/ProductoryHQ/ritemark-native/issues/97) | Cross-runtime conversation context — switching agents drops prior context; open design decision | **Decide before Sprint 80 daemon wiring** |

---

## Locked Decisions

The decisions that define the system. Changing any of these is an architecture-level change requiring Jarmo's approval and an architecture.md update.

- **VS Code as submodule, not fork** — customise via patches; keep upstream sync cheap. The brittleness of patch files is the accepted price.
- **Release builds are clean-room builds** — an RC starts in a new detached exact-`origin/main` worktree with a physical pristine VS Code submodule at the recorded gitlink. Dependencies come from lockfiles, patches come from Git, output starts empty, and the app carries verified provenance. A development worktree is never promoted into an RC. Full contract: `docs/development/release-process/BUILD-AND-WORKTREE-HYGIENE.md`.
- **Extension source has one authority** — `extensions/ritemark/` is canonical. Development and local macOS builds symlink it into the same worktree's `vscode/extensions/ritemark`; CI and Windows packaging may create a same-worktree physical copy for platform/tooling constraints. A copy is derived build state, never an editable source or a cross-worktree dependency.
- **Webview is sandboxed** — no filesystem/Node access; everything through `bridge.ts`. Never give the webview direct FS access to "simplify" things. ARCH-9 hardens this boundary; it must not dissolve it.
- **Model IDs and catalog resolution have separate authorities** — canonical IDs and stable defaults live in `src/ai/modelConfig.ts`; `src/ai/modelCatalog/` projects them into provider/runtime lists and resolves availability through live probe → eligible remote → eligible cache → bundled floor. A remote/cache snapshot older than the bundled `updatedAt` cannot hide a newer app baseline. Never hardcode model IDs in runtimes, views, or Flow executors. *Sprint 127:* the static layers merge per row, not first-wins. Existence (Anthropic), runnability (the runtime, extended by feed declarations) and presentation (Ritemark) are separate authorities. Automated feed rows never become defaults.
- **Flows are JSON + pluggable executors** — new automation capability = new node executor, not a new engine.
- **Features ON by default, gated by flags** — never delete code to disable (broke Settings in v1.3.0). Disable only via `src/features/flags.ts` and only on explicit instruction.
- **Layout invariants owned by patches 002 (placement), 018 (the frame's sizes and drawing) and 019 (the tab row)** (Sprint 132) — where the parts and places live, the frame's geometry and the tab row are contractual (`.claude/skills/vscode-development/references/layout-invariants.md`). Each kind of change goes in the patch that owns it; `scripts/check-patch-stacking.mjs` (pre-commit Check 14) blocks a hunk that builds on another patch's lines, and `scripts/qa/frame-geometry.mjs` measures the frame on a running instance.
- **darwin-arm64 is the primary target** — Apple Silicon first; x64/Windows follow.
- **Ritemark's agent tools are defined once** (Sprint 130) — `src/runtime/ritemarkTools.ts` holds every Ritemark tool (browser, task board), and `RitemarkToolsInjector` projects it into Claude, Codex and OpenCode. No runtime-specific tool implementation or hand copy of a tool.
- **Three distinct AI execution shapes** — autonomous agent runtimes (Claude Code, Codex, ACP) vs. single-shot flow nodes are genuinely different and must stay so. Sprint 79 unifies the plumbing, not the behavior. The distinction is why `AgentRuntime.prompt()` is separate from `FlowExecutor` node execution.

---

## Sprint Architecture Gate

**Rule:** Any sprint whose implementation changes the structure of a subsystem listed in this document must update this document before the sprint is closed.

"Changes structure" means:
- Adding, removing, or renaming a module at the `src/<subsystem>/` level
- Adding a new webview↔extension message type that crosses a subsystem boundary
- Changing an interface that other subsystems depend on
- Adding or removing a feature flag that gates a named architectural feature
- Changing the binary bundling manifest or `AgentRuntimeKind` enum

**Enforcement:** The sprint-manager skill checks for this requirement. The `qa-validator` blocks merge if the sprint's technical-plan says "changes architecture" but this document's `Last updated` date is older than the sprint branch creation date.

---

## Version History

| Date | Sprint | Changes |
|---|---|---|
| 2026-12-04 | Sprint 181, PR 1 (#747) | **One readiness answer for every AI.** New `runtime/readiness.ts` (`Readiness` with `how`, `readinessOfClaude`/`Codex`/`OpenCode`, `readinessOfFailedRead`, `sameReadiness`, `availabilityOf`), `runtime/readinessTracker.ts` (`ReadinessTracker`, `ReadinessRecheck`), `runtime/readinessHub.ts` (`ReadinessHub`), `acp/acpReadiness.ts` (`registerByokFlagsReader`, `byokKeyChanged`). `AgentRuntime.readiness()` and `onDidChangeReadiness`, on the three runtimes. `agent/setup.ts`: `onSetupStatusRead`, `onSetupStatusDropped`. `availability.ts`'s per-runtime rules call `readiness.ts`. `UnifiedViewProvider`: the hub, `readinessHub`; `runtimeAvailability` and the comment-task gate read it; `_probeRuntimeAvailability` removed. `extension.ts` registers OpenCode's key reader. Tests `readiness.test.ts`, `readinessTracker.test.ts`, and #747's in `setup.test.ts`. Extension tier, High review; no flag, no patch. See *Recoverable runtime failures*. |
| 2026-11-21 | Sprint 172, PR 2: the Mac knows a deck (#940) | **The release build stamps the deck's file type.** No extension change and no patch. `scripts/stamp-deck-document-type.sh` (shell-tier) adds to a release app's `Info.plist` the exported type `ai.productory.ritemark.deck` ("Ritemark Deck", `.rtms`, conforms to plain text, `UTTypeIcons` badge `deck-badge` + DECK) and a document type with Ritemark as its owner, and copies the badge's asset catalog `branding/icons/deck-badge.car` in as `Contents/Resources/Assets.car` (macOS finds a badge only in a catalog). `build-prod.sh` and `build-macos-x64.yml` run it after the version stamp, before provenance and signing; `--check` is Gate 1 (`validate-build-output.sh` Check 5g, the Intel Validate build). A dev build never declares the type. `branding/product.json`: `*.rtms` → `ritemark.editor`. Proven on a GitHub runner by `deck-type-proof.yml`. |
| 2026-11-21 | Sprint 172, PR 3: Windows knows a deck (#940, #952) | **The Windows installer registers the deck's file type.** `installer/windows/ritemark.iss` registers `.rtms` as `Ritemark.rtms` ("Ritemark Deck") on every install, with Ritemark as the opener, and removes its entries on uninstall. Explorer uses `branding/win32/deck.ico`, installed as `resources/deck.ico`, and `ChangesAssociations=yes` tells Explorer to refresh associations. The Windows CI round trip probes the association after install and uninstall. |
| 2026-11-21 | Sprint 172, PR 1: decks get their own extension, `.rtms` (#940) | **One rule names decks.** `src/decks/deckFileName.ts` gains `LEGACY_DECK_EXTENSION`, `deckNameOf`, `deckFileName`, `DECK_GLOB`; `DECK_EXTENSION` is `.rtms`. Every scattered `/\.deck\.md$/i` in `src/decks/`, `ritemarkTools.ts` and the webview calls it; `newDeck.deckFileName` became `deckNameOf`; `DeckLibrary.topicPathFor` keeps an existing `.deck.md` topic. `DocumentSyncCoordinator.isEditablePath` (exported, tested in the stale-write harness), `package.json` (`*.rtms` in `ritemark.editor`'s selector, `.rtms` in the `markdown` language), the icon theme, search, links, the chat, the sticky-tab healer, Home's `KINDS`, the folder counts and Flows take `.rtms`. The demo project's decks are `.rtms` but for `Copilot at work.deck.md`. No patch, no file-format change. See *Decks*, "The deck's file name". |
| 2026-11-21 | #926: Home's ready card's count | **`ready_card_shown`, once per project.** `analytics/events.ts`: the event, `READY_CARD_KIND`, `ReadyCardCountIsClosed`. `guidance/guidanceStore.ts`: `READY_CARD_COUNTED_KEY`, `readyCardCounted`, `noteReadyCardCounted`. `GuidanceHost.readyCardShown`/`countReadyCard`, called from `HomePanel.push` while Home is visible. `ReadyKind` and `HomeGuidance.kind` are `ReadyCardKind`. Extension tier, High review; no flag, no patch. |
| 2026-11-21 | #930: a link in a slide's words | **Word links are real links** (decks README, Save as PDF, "In every kind"). `buttonBlock.isWordLinkAddress` is the one rule: http/https with a host and no credentials, or `mailto:`; `isButtonAddress` is it plus https only. `slideRenderer` draws a live word link as `<a>` on the page (`buttonLinks`; so in every PDF kind) and as `role="link" data-href` elsewhere; a refused one as its words alone; `wordLinkHref` reads an autolink's backslash escapes. **`present/open-link` now carries a button's https address or a word link's http(s)/mailto one**; the host opens a button's only if a button of the deck holds it (`deckButtonAddresses`) and a word link's only if the deck's words hold it (`deckWordLinkAddresses`; v1 slides drawn as blocks included). `codeToolsClick` takes both; thumbnails' links are inert. The slide editor's live `a.tiptap-link` shares the wall's underline rule; its ⌘-click stays CustomLink's. Extension tier, High review. |
| 2026-11-20 | #887: the library's one search field | **The Slide library's Search row is the search field in its own place** (the Experience lead's review of #877). Patch 018: a manifest `field` row on another place than Documents turns into its field (`ritemarkProjectHead.ts`, `_ritemark.projectHead.field`, drawn while the extension sets `<command>.field`); `branding/product.json` marks the library's row. New `src/decks/librarySearchRow.ts`; `SlideLibraryViewProvider.searchRow`; new messages `library/query`, `library/focus-results` (to the page) and `library/find` (from it, `deckProtocol.ts`); the page draws no field of its own while the shell's sends words, and says "Searching…" when a search waits over half a second. Shell-tier |
| 2026-11-20 | 2.3: Decks on by default (#916) | **Decks is on.** `package.json`: `ritemark.features.decks` defaults to true and stays as the off switch. `branding/product.json`: the Slide library's place loses its `setting`, since a place with a setting is seeded from the person's settings.json only and an on-by-default one would miss a fresh profile's first frame (`check-frame-manifest.mjs`: a place that is on has no setting). The *Decks* section's "The flag and the frame" says what this changes for a person who turns Decks off. |
| 2026-11-20 | Sprint 170, PR 1: Save as PDF (#881) | **Publish becomes a split button with Save slides and handout as PDF.** New `src/decks/deckPdf.ts` (`DeckPdfSaver`: kinds, the dialog, the print folder, `writeOver`), `deckPdfKinds.ts` (pure: `pdfKindFor`, `pdfItemLabel`, `pdfFileName`), `pageFile.buildPrintPage`; `deckProtocol.ts`: `deck/save-pdf`, `deck/pdf-show`, `deck/pdf-saved`, `DeckPageState.pdf`; `DeckPublisher.pageInput` (one reading of the page's input for Publish and the PDF) and `pdfKinds`; `DeckPublish.tsx` draws the split (`ui/split-button.tsx`, its hover the whole button's, the ▾ its own click and focus), and a plain Save as PDF button in Publish's place while Publish is off or not ready (`DeckPageState.pdf` is filled then too). Shell: **patch 021** (`platform/ritemarkPrint/`, `contrib/ritemarkPrint/`, one channel in `app.ts`, one import in `workbench.desktop.main.ts`), so the PDF reaches people with a shell release. `ui/button.tsx`: `roomChanged()`, so Publish and Present take their words back when the bar's notice goes. See the *Decks* row. |
| 2026-11-20 | Sprint 170, PR 3: Save handout as PDF (#886) and the Saved as note (#931) | **Each view's PDF item saves its own kind.** `pageHtml.ts`: `print: 'handout'`, `HANDOUT_PRINT_CSS`, `handoutNumbersCss`, `handoutHasText`; `pageFile.ts`: a print copies only the pictures it draws; `deckPdf.ts`: `SAVED_KINDS` holds all three, `PDF_NO_HANDOUT`; `deckPdfKinds.pdfKindFor` loses PR 2's stand-in. Webview: `noticeCut.ts` (pure middle cut) and `NoticeWords` in `DeckView.tsx`; a notice may carry the file `name` its words end with. See the *Decks* row. |
| 2026-11-20 | Sprint 169, PR 4: an unknown icon's Choose an icon | **The unknown name opens the search with itself in it** (decks README, "Every Phosphor icon, found by searching"; #869). `iconSearch.ts`: `iconMenuStartQuery` (the name as written, for a box whose icon Ritemark doesn't know), `searchIcons` reading a query that finds nothing by its words, then `nearIcons` (a whole name, a word of one or a tag word within `nearLimit` edits, `editsBetween` with swaps; a whole name first among equals). `SlideEditor.tsx` and `SlideBlockTools.tsx` open the box's icon menu with it from #850's tooltip and the dashed circle. No file format change. |
| 2026-11-20 | Sprint 169, PR 3: Search icons | **The icon menu searches every Phosphor icon** (decks README; #868). `IconGrid.tsx`: the Search icons field (a combobox, the caret kept in it while ↑↓←→ move the highlight and Enter chooses), five rows' height kept, "No icons match", No icon at the foot. `iconSearch.ts`: `searchIcons` over names, Phosphor tags and the grid's aliases, `iconMenuChoices` (in use, then the 24, then results), `deckIconsInUse`; `DeckIconsContext` from `DeckView.tsx`. The search index (`iconIndex.ts`) joins `media/webview.js` here (+97 KB raw). |
| 2026-11-19 | Sprint 165, PR 4: the offer of the slides in most decks | **The Slide library offers the slides that are in most of the decks (decks README, "The library place, from first principles", item 6).** New pure `src/decks/libraryOffer.ts` (rule F4 on rule G's grouping: `familiesOf`, `offerOf`, Not now's `parseNotNow`/`notNowSlides`/`hideFromOffer` in `Slide library/.not-now.json`, `projectOffer`). `DeckLibrary.ts`: `addCopiesToTopic` (copies by `copies()`, one write, the topic made with `handout: text` and the built-in theme's file when missing) and `undoTopicWrite`; `DeckFiles.remove` (to the Trash) for that Undo; `files` public for the offer. `deckProtocol.ts`: `library/offer-add`, `library/offer-not-now`, `library/undo`. `SlideLibraryViewProvider.ts` sends `offer` with the state and keeps the writes for the notice's Undo. The panel draws the offer above the topics with Add all, Choose… (ticks) and Not now. The AI's `list_repeated_slides` and `add_repeated_slides` share the functions |
| 2026-11-19 | Sprint 164, PR 4: the Label row's leftovers | Dead code only, no behaviour change: `convertDeck.withStepsTag`, the `blockStepsTagOf` alias, `SlideSettings`' `stepsTag`/`onUndo` props, DeckView's `stepsTagSetting` and `deckDocument.updateSlideMarkdown` are gone, now that #819 has merged. See *Decks*, "The Label block". |
| 2026-11-20 | Sprint 167 follow-up: a picture behind on a phone's page | **On the one-column page, a picture behind covers the slide as drawn** (#905, #912). `pageHtml.ts`'s narrow CSS: the picture and its veil cover the same box (`inset: -16px -16px var(--behind-foot, -16px); height: auto`), cover-cropped round its focus, and end at the view's foot when the slide's text is open below it. `slide.css` and the other surfaces unchanged |
| 2026-11-19 | Sprint 167, PRs 1 and 2: the logo in any corner; Mark for Boxes | **PR 1 (#844):** `deckTheme.ts`'s `LogoPlace` gains `bottom-left` (`logo-place: bottom-left`, the only new file value; top right still writes nothing); the theme tab's Where is two segments, Top · Bottom and Left · Right (`LogoRow.tsx`); the one renderer's `logoCanvasMarks` and `slide.css` (`.logo-bl`, as `.logo-br`) keep words clear of the logo on every surface, and the page's reading flow undoes it as for the others. **PR 2 (#878):** a Boxes block's Mark (Icon · Number · Dot · Arrow) maps to the existing looks: `boxesMarkOf`, `BOXES_MARKS` and `MARK_LOOK` in `src/decks/blocks/fencedDiv.ts` (Icon writes nothing; Number, Dot and Arrow write `look="steps"`, `"line"`, `"arrows"`, `OWN_MARK_LOOKS`); `setBoxesMark` in `blocks/blockBar.ts`; the menu in `SlideBlockBar.tsx`. Number is `slide.css`'s counter, never a number in the file |
| 2026-11-20 | Sprint 167, PR 4: a picture behind, from the corner chip | **The empty place Behind has no prompt in its middle; a corner chip does its job** (decks README item D, #838). New `blocks/BehindChip.tsx` (a round handle at rest, "Picture behind · Choose… · ChatGPT" on the slide's hover; with a picture, nothing at rest and "Picture behind · Choose") and pure `blocks/behindChipPlace.ts` (`behindChipCorner`: bottom right beside a top-right logo drawn on the slide, else top right; `behindChipPlace`: full size where no block of words nor the logo is, else made smaller inside the band between the slide's edge and the words' box). `SlideEditor`: measures the words for it, a press on the words' box itself chooses a picture Behind, a paste while the side picture is chosen replaces it, a drop on the slide's edges goes into its place; the frame's ring (`.is-behind-chosen`). An adjacent fix, a defect on main: the bubble menu sits in a box of its own (`blocks/BubbleMenuBox.tsx`): TipTap moves its element out of the frame, and anything React then inserted before it (a missing picture's Replace picture…, the chip) threw and blanked the deck view. `SidePicture`: no centred hint for Behind, its bar under the slide, Focus first in the bar (`PictureBar.onFocusPoint`) and the dot moved by the arrow keys. `SlideSettings`: Behind with no picture opens the file picker (`DeckView.choosePictureForSlide`), Replace… and Remove under it (`behindRemoved`). The file format is unchanged. Tests: `behindChip.test.ts`, `bubbleMenuBox.test.ts`, `deckConvert.test.ts`. High tier. |
| 2026-11-20 | Sprint 167, PR 5: one box's, column's or item's own handle | **Each item of the chosen block has its own handle** (decks README item B, #839). New pure `webview/…/decks/blocks/itemHandle.ts`: a block's items (`blockItems`: boxes, columns, steps, list items, a revealed list's too; a note right before a box or column goes with it), `duplicateItem` (the copy without comments; a column's copy evens the split; none at four columns), `moveItem` (Move left / right / up / down and the drag, the caret with it), `deleteItem` (comments kept; the only item takes the block; a column of two leaves the other's words where the block stood); the handle's place (`itemGripSpot`: the table grips' shapes, a box's in its top padding, a column's on the ring's top line, a row's 4 px left of the block, the first one left of the block's ⋮), the pointer's item (`itemAtPoint`) and the drop line (`itemDropLine`, rows that wrap). New `SlideItemHandle.tsx` (the grip, its menu, the drag) drawn by `SlideBlockBar` in its handles' layer, so it never sits in or takes a click from the words; `SlideBlockBar` measures the items, tracks the pointer's item on the frame and hides every handle while one drags. `blockBar.ts` exports `notesIn` and `withoutWidths`. Each change is `SLIDE_COMMAND`, one undo step. New test `itemHandle.test.ts` in `test:decks`. High tier. |
| 2026-11-19 | Sprint 167, PR 3: the slide's content Top, Middle or Bottom | **A slide setting, `valign:`** (decks README item A, #837). `deckFormat.ts`: `valign` in `SlideData`, `SCALAR_KEYS` and `HEADER_KEYS`; `CONTENT_PLACES`, `contentPlaceValue`; `splitBlockSlide` counts `valign:` as a header key only with a place it names. `slideRenderer.ts`: `contentPlaceDefault` (a title or section slide Bottom, a picture alone Middle, the rest Top: where it is drawn today), `contentPlaceOf`, `contentPlaceClass` (`va-top`/`va-middle`/`va-bottom` on the canvas only when the written place isn't the default, so an untouched slide draws as before); `logoCanvasMarks(logo, cover, place)` keeps a top-right logo's room on a title slide moved up. `slide.css`: the place moves the whole flow inside the same room (`align-content` for a block flow, `justify-content` for a flex one, `safe`), never its edges or padding, so the fit and a full slide are the same in all three; a lone picture's auto margins and the last block's trailing margin give way at a chosen place. Settings' Content row (`SlideSettings.contentPlaceChange`: the default writes nothing). `publicSlide`/`drawnData` carry the place as one of its three words; `wallDataOf` keeps it, and the side picture's `focus` it used to drop; `fitKeyOf` takes the place class; the library's block stamp counts a written place; the page's one-column title slide at Top starts at the top; the DECKS instructions name `valign:`. Tests: `contentPlace.test.ts`, `slideContentPlace.test.ts`. High tier. |
| 2026-11-20 | Sprint 168, PRs 2 and 3: a prompt out of a quote; heading levels on a slide | **Code block lifts words out of a quote** (decks README, "Quotes, prompts and heading levels on a slide", item 2; #872). `webview/src/extensions/blockPlacement.ts`: new `codeOutOfQuote` (pure ProseMirror, beside `placeBlock`): on a slide, the quote's blocks the selection is in become one code block in their place, the quote split around it, a part left with no words removed (so an emptied quote goes), an attribution kept with the quote's words; one `SLIDE_COMMAND` transaction, one Undo; it declines (false) for a selection outside one quote, all code already, part of a list, or a block a code block can't hold. `CodeBlockWithCopyExtension.ts`: the slide's `SlideCodeBlock` runs `setCodeBlock` and `toggleCodeBlock` (the bubble, the / menu, ⌘⌥C) through it first, falling back to TipTap's own; the Text editor's code block is unchanged (Code block there still nests in a quote). **H1 > H2 > H3 on a slide** (item 3; #889). `slide.css`: H2 `700 1.3em` in the heading colour, H3 `1.15em`; `h1 + h2` keeps the title's own line (weight 500, `--s-sub`), with `decks.css` letting comment notes sit between them on the stage; a box's and a tab pane's H3 unchanged. The slide's / menu (`webview/…/decks/blocks/slideCommands.ts`): Heading 1, 2 and 3 with the Text editor's names, icons and hidden words ("Title" and "Heading" renamed, none removed); in a tab's pane it leaves out Heading 1 and the tabs' own level. No file format change. Tests: `slideCommands.test.ts`, `slideHeadings.test.ts`, `blockItems.test.ts`. High tier. See *Decks*, "A quote's look and its attribution". |
| 2026-11-19 | Sprint 168, PR 1: the quote's own look | **A quote is a voice, not a box** (decks README). `slide.css`: the quote's bar, words and attribution (`.blk-by`), on Card and Borderless. The renderer marks the attribution (`slideRenderer.quoteHtml`, `QUOTE_BY_CLASS`, `isQuoteByWords`); new `webview/…/decks/blocks/slideQuote.ts` marks the same paragraph on the stage with a decoration. A dash line after a line break is split off as the attribution on both readers (`splitQuoteByLine`). An untouched file writes back byte for byte. See *Decks*, "A quote's look and its attribution". |
| 2026-11-19 | Sprint 165, PRs 1 and 2: other decks by folder; sections and Take section | **The Slide library's other decks and an open deck's sections** (decks README, "The library place, from first principles"). PR 1 (#843): `SlideLibraryViewProvider.ts` sends each deck's folder, last-modified day and slide count; the webview's pure `library/libraryGroups.ts` groups the other decks under folder headings (the project's name for the top level), newest deck first, every deck closed at first, drawn by `SlideLibraryPanel.tsx`. PR 2 (#861): `libraryGroups.ts` `sectionsOf` splits an open deck at its section slides (the Agenda's `isSectionSlide`); a section's **Take section** sends the new validated `library/insert-section { path, ids }` (`deckProtocol.ts`), which the host runs through the single insert's path (`DeckLibrary.copies`, then `insertIntoActive`), so the deck view applies it as one `deck/insert` and one undo step. `DeckView.tsx` unchanged |
| 2026-11-19 | Sprint 165, PR 3: search shows each slide once | **The Slide library's search lists each slide once (decks README, "The library place, from first principles").** New `src/decks/sameSlide.ts` (rule G from PR 0's research, pure: `slideWords`, `sameSlides`, `WORDS_GUARD` 0.3) and `librarySearch.ts` (`DeckIndex`, `searchLibrary`, `hitDecks`, `inOpenDeck`); `DeckLibrary.ts` shares `deckSummaryOf`, `slideSearchText` and `compareDecks` with it. `SlideLibraryViewProvider` lists and searches through the index, invalidated per deck by the file watcher and open-deck edits and closes, and sends `here` (the ticks) and `search` (hits with `also`) in `library/state`; another open deck refreshes it. The panel draws a search as one grid under "Best match first", each tile with "Folder › Deck · date" and "also in N older decks". No new message types, no file format change |
| 2026-11-19 | Sprint 164, PR 3: the Label block | **Label, a block of its own** (decks README). New pure `src/decks/blocks/labelBlock.ts` (`[words]{.label}` read and written; `withStepsLabels`, a Steps pill as a Label in the same place; `labelsAsPills` for the library stamp) and `webview/…/decks/blocks/slideLabel.ts` (the slide editor's `slideLabel` node, its load, save and Backspace). The renderer draws `blk-label` and reads every slide through `withStepsLabels`; the Steps block draws no pill; the deck's first edit writes the pills as Labels (`convertDeckInto`, `labelledSlideBody`); `legacyToBlocks` writes an Exercise slide's pill as a Label. / → Label (Blocks). Removed with Jarmo's yes by name: Settings' Label row, `lastPillLabel`, the stage's pill field, the pill's column padding rule. `blockStepsTagOf` becomes `blockStepsLabelOf` (the old name kept for `DeckView.tsx` until #819 merges). See *Decks*, "The Label block". |
| 2026-11-19 | Sprint 163: item 20 in the one player | **The content arrives in a row on the wall too, from one implementation (decks README item 20, "The page and Present are one player").** `src/decks/present/slideArrival.ts`: `SlideArrival` (`next`, `home`, `back`, `jump`, `start`), `arrivalOfMove`, `opensOnward` (also how a One by one slide opens) and `rowPlays` (a press going on, Home or the start, with motion, a deck transition that moves and an uncovered wall). The host sends it as `WallState.arrival` (null for the same slide drawn again: blank, the QR code, the spotlight, a filled picture, a tab, a reload); the presenter view's state has none and never animates. `webview/…/present/rowArrival.ts`'s `rowPlayer` is the one drawing (the slide before leaves as one, the pieces in reading order with the row's timing, the side or Behind picture); `playMotion.playStep(…, row)` uses it for Fade, Push and Zoom and behind a smooth move's gliding elements, and the Theme menu's preview plays it going on. The page's script carries `String(rowPlayer)`, `String(rowPlays)` and `String(opensOnward)` called with `ROW_NUMBERS`, so it holds no row of its own; their bodies name no inner function, so no build step (esbuild's `keepNames`) wraps anything inside them. The page's Home now opens as → does, like the wall's; the slide going keeps its end until it is taken away (`fill: forwards`). Tests: `slideArrival.test.ts`, `pageScript.test.ts` (the page's animations are exactly the wall player's on the same slides), `wallMotion.test.ts`, `DeckPresenter.reveal.test.ts`. High tier. |
| 2026-11-19 | Sprint 163, PR 4: one player | **The published page plays as Present's player (decks README, "The page and Present are one player").** `pageHtml.ts`'s page template goes: one slide at a time in a 16:9 frame over the theme's ground to the window's edges (`.ground`, the wall's `wallGround`), the quiet line (`.line`: client, session, More, ‹ n / N ›, Contents, the 2 px progress), More's side panel (`.side`, the part's text; under the slide in one column), one column below 860 px (`@media screen`), Contents upward, print as the handout (`PRINT_CSS`, `printOrderCss` by `#s<n>` slides and `#t<n>` parts). `pageScript.ts` is the reader's seat: `PAGE_MOTION_RULE` with the wall's numbers (`wallMotion.ts`) and item 18's steps (`revealSteps.ts`), item 20's row, keys, swipe, `#N`, the remembered place, More's choice, the ticks, Copy and ↗, the full-size picture, the tabs (role `tab`, the arrow keys). `slideRenderer`: `ticks` (a Steps block's numbers become `role="checkbox"` buttons, `data-step="block.step"`, the page only) and `readable` (no `aria-hidden` on the page's canvas). `publicDeck`: the session's title is the front matter's `title:` or the title slide's, never the file's name (`sessionTitleOf`, `sessionLineOf`); `transition` goes public. The wall: `WallState.line` (`presentProtocol.lineOf`), `DeckWall`'s `WallQuietLine` and the frame above it (`WALL_LINE_HEIGHT`). The page's scroll rule (`PAGE_SCROLL_RULE`) is gone with the text column it served; the editor's `scrollRule.ts` stays. Tests: `pageScript.test.ts` runs the script over a real page in domino. High tier. |
| 2026-11-19 | Sprint 163, PR 3 | **The Button block** (decks README, "The Button block"). The file: a paragraph ending with `[words](https://…){.button}` (Pandoc's and Quarto's class), the words beside it before the link. New pure `src/decks/blocks/buttonBlock.ts`: the one reading (`buttonParagraphOf`), `isButtonAddress` (full https only), `buttonIconOf` (a page for a file, an arrow out), `buttonHtml`; `slideRenderer` draws it (`buttonLinks` on the page only: a real `<a target="_blank">`; elsewhere `data-href` for the host), `blockButtonAddresses`; `pageHtml` draws it in the text too; new `src/decks/deckButtons.ts` (the deck's addresses). Host routes: `openButtonLink` (`openInLink.ts`, opened as the string it is), `ritemarkEditor`'s `openButtonLink` message (the editors' Open), Present's `present/open-link` (only an address a button of the deck carries). Webview: `extensions/buttonBlock/` (the `buttonBlock`, `buttonWords`, `buttonLabel` nodes in the shared schema, its `marked` paragraph renderer on both editors' instances, its Turndown rules, its keys and look, `ButtonBlockTools` with the bar and the address sheet); `markdownAsWritten.blockKind` reads it as a paragraph; both / menus list Button after Tabs; it goes in a Tabs pane too; the wall's clicks (`codeToolsClick`) take a button. Extension tier, High review; behind `decks` on slides, always in a Text document. |
| 2026-11-18 | Sprint 163, PR 2: the Tabs block | **Tabs, one block everywhere.** `src/decks/blocks/tabset.ts` (Quarto's tabset read and written byte for byte), `deckFormat.blockTitleOf` skips it, `slideRenderer` draws it (`blk-tabs`, Present's `tabs`), `slide.css` (the Tabs look, the flex flow where Tabs and Columns give way, panes and columns that scroll with a fade), `webview/…/extensions/tabs/` (`tabsMarkdown.ts`, `tabsCommands.ts`, `TabsView.tsx`), both editors' pipelines and / menus, the slide's bar (`typeMenuKinds`), Present's `present/tab` (`wallTabs.ts`), the page's handout and print. Tests: `tabset.test.ts`, `webview/…/extensions/tabs/tabs.test.ts`. |
| 2026-11-18 | Sprint 163, PR 1: the code block on the slide | **A prompt is a code block, and Copy is the code block's** (decks README). / → Code block joins the slide's / menu (the Text editor's hidden words, one shared list). New pure `src/decks/blocks/codeTools.ts`: the one drawing of a code block's controls (Copy, and ↗ Open in Claude / Open in ChatGPT) for the strip, the wall, the presenter view and the page from the one slide renderer; `openInAddresses` and the 8,000-character cap moved here from `pageHtml.ts` (re-exported there); `open-in: none` hides ↗ everywhere. `[places to fill in]` are marked only in a code block whose language is words (none, `text`, `markdown`, `prompt`). The editors share `CodeBlockWithCopy` (a slide and a Text document). Host routes: `deck/open-in` and `present/open-in` open only an address `openInAddresses` made, through `src/decks/openInLink.ts` (`openExternal` with the exact string); `present/copy` copies on the wall. A slide's code block is an ordinary fence inside the slide's longer fence (`fenceFor`), so an untouched deck saves byte for byte. Tests: `slideCodeBlock.test.ts`, `slideCommands.test.ts`, the parity test. High tier (the page's script and its CSP hash). |
| 2026-11-18 | Decks: items arrive one by one in Present | **Decks README item 18.** The block bar's Reveal toggle ("One by one", pressed when on; it folds right after the alignment, `FOLD_AT`; `blockBar.setReveal`, one undo step): Boxes, Steps and Columns write `reveal="one"` on their own line; a List or Numbered list is wrapped in Pandoc's `::: incremental` (`::: {reveal="one"}` is read too), its own lines unchanged, and the bar, Turn into, Add, Delete and the drag see through the wrapper (`revealWrappedList`). `fencedDiv.ts`: `revealsOne`, `isRevealWrapperAttrs`. `slideRenderer.ts` numbers the items of One by one blocks (`data-reveal-item`), draws those past `reveal` hidden in their places (`data-reveal-hidden`, Present only), and counts them (`blockRevealCount`); the wrapper draws as a plain block of the list's size (`slide.css`). New `src/decks/present/revealSteps.ts` (pure step rules); `DeckPresenter.ts` holds the step, → / ← step before they move, a move opens the slide it reaches with its first item (→, Home) or whole (←, End, a number); `reveal`, `nextReveal`, `nextIsItem` on the wall's and the presenter view's state. Webview: `SlideCanvas`'s `reveal`, the rise (`wallMotion.revealArrivals`, `revealRises`: none with reduced motion or the None transition; `playMotion.playReveal`, run by `MotionRun` so a press jumps it), "Shown n of m" and the Next preview's next item; `spotItems` leaves out hidden items. New test `DeckPresenter.reveal.test.ts` in `test:decks`. Standard tier. |
| 2026-11-18 | Decks: Open in Claude and ChatGPT | **The page's prompts open in an AI (decks README item 10).** `pageHtml.ts`: `openInAddresses` (the two addresses, `encodeURIComponent`, none over `OPEN_IN_MAX_ADDRESS`), each prompt's links after Copy (`.prompt.ai`); `deckFormat.isOpenInOff` reads `open-in: none` into `PublicDeck.openInOff`. Links only: no CSP change, nothing loaded. |
| 2026-11-18 | Decks: a spotlight, and a picture that fills the wall | **Decks README items 11 and 16.** `presentProtocol.ts`: `WallFocus` (`spot`, `fill`: an item's place among the slide's items), the `present/spot` and `present/fill` requests (exact fields), `spot`/`fill` on the wall's and the presenter view's state. `DeckPresenter.ts` holds the focus; a move clears it; `showBlank` is now `showSameSlide` (blank, spotlight and fill are not moves). Webview: `wallKeys.ts` gains `spotKeyOf` (F, Tab/Shift+Tab while one is on, Esc), `fillKeyOf` (any key returns) and `spotClickOf` (the one click rule of the wall and Now); `blankNow`/`settleAsked` are generic. New `present/spotlight.ts`: `spotItems` (boxes, steps, list items, columns, pictures, tables; a picture behind the words is ground), `itemAt` (the smallest rect holding the point), `spotDimmed` (siblings on the way up, never the title) and `useSpotlight` (re-applied after the canvas draws again). `.is-spot-dim` in `decks.css` under `.deck-spot` (the wall's frame and Now only), `.wall-fill` in `wall.css`. New test `spotlight.test.ts` in `test:decks`. Standard tier. |
| 2026-11-18 | Sprint 162 PR 5 | **The AI and themes.** New `src/decks/themeAi.ts` (the theme tools' host and the change record), `themeChange.ts` (pure rules), `pptxTheme.ts`; four tools in `DECK_TOOL_GROUP`; `BrowserTurnPage` carries its `conversationId` so a tool knows its chat; `capabilityContext.ts` v5 (themes in DECKS); See what changed's sheet (`ThemeChangeSheet.tsx`) in the deck view and the theme tab; the sidebar's `ThemeChangeActions.tsx`; the `theme` starting place. No patch change. |
| 2026-11-17 | Decks: a clicker, a blank wall and the time of day | **Small details 1 and 2 (decks README).** `wallKeys.ts`: `blankKeyOf` (B or "." blanks the wall to the theme's ground, W to white; while blank, any key shows the slide and does nothing else) and `timeOfDayText`. `presentProtocol.ts`: `WallBlank`, `ClockLocale`, the `present/blank` request, `blank` on the wall's and the presenter view's state, `clock` on the presenter view's. `DeckPresenter.ts` holds the blank (a move clears it) and reads the system's clock once per presentation through new `src/decks/present/systemClock.ts` (macOS `defaults`: `AppleLocale`, `AppleICUForce24HourTime`/`12HourTime`; elsewhere the host's locale). Webview: the wall's `.wall-blank` (fades as a move does, none with reduced motion); the presenter view's blank notice over Now and the time of day beside the elapsed time. Page Down/Up and the pointer hiding with the bar were already there. Standard tier. |
| 2026-11-17 | Sprint 161, PR 3 | **The blocks on the slide.** Webview: `decks/blocks/slideCommands.ts` (the slide's / items and their steps, Split's halves, icon and pill values, table rows and columns), `slideSplit.ts`, `SlideBlockTools.tsx` (icon picker, pill field, Web page dialog), `slide/IconGrid.tsx`; `SlideEditor` (the / menu, writes held while it is open, own undo steps, `onFull`, the bar's and Settings' requests, the picture at the /), `slideDivView` (icon place and picker, the pill's press), `slideEditorMarkdown` (empty blocks and lists kept), `slideFit.isFullAt`; `SlashCommands` takes items, run and key; `CommandsList` groups and shortcuts; the strip's + is New slide; `DeckView` (the bar's "This slide is full" with Split at the cursor, New slide below, Split, a block table's rows and columns, the picture at the /); three icons. Host: `deckFormat` `section` header key and `partHeadingLevel(kind, data)`; `legacyToBlocks` writes `section: true`; `publicSlide`/`pageHtml` keep the band; `fencedDiv.withFenceValue`; `slideRenderer.blockHasTable`; the DECKS instructions name `section: true`. Extension tier, High review; behind `decks`. See *Decks*. |
| 2026-11-17 | Sprint 161, slide comments | **Comments on the slide, for Claude.** New `src/decks/blocks/slideComments.ts` (what a slide's comment is on, read from its Markdown; the card's head line; `commentOnSlide`, `slideCommentPlaces`, `slideAtSendForComments`) and `src/decks/writtenComments.ts` (the two carriers read from raw text, shared with `present/partComments.ts`). `slideRenderer`: `isCommentBlock`; the cover and section rules skip comments. `commentTaskPrompt`: place lines for comments on a slide; `CommentTaskEnqueueMessage.slideAtSend` and the controller's `slideAtSend` dependency (wired in `extension.ts`). Webview: `decks/SlideComments.tsx` (the layer, the door `startSlideComment`, `SlideCommentNode`), `decks/blocks/slideCommentPlace.ts`, `decks/DeckComments.tsx` (the bar's count, Previous and Next); `SlideEditor`'s right-click menu and ⌘/; the strip's count dot; `CommentNode.startComment(editor, placeNote?)`; `MarginCommentRail` exports `ComposeBubble`, `CommentBubble` and the comment operations; the sheet's queue row shows a slide chip. Extension tier, High review; behind `decks`. See *Decks*. |
| 2026-11-17 | Sprint 161, PR 1 | **Block slides read and drawn, nothing written.** `deckFormat.ts`: `isBlockSlide`, `HEADER_KEYS`, `splitBlockSlide`, `blockTitleOf`, `slideDataOf`, `writeSlideData`, `SlideData.markdown`; `isReadableDeckVersion` ≤ 2. New `src/decks/blocks/`: `fencedDiv.ts` (the `:::` scanner), `slideRenderer.ts` (the one renderer, `blockSlideMarkup`, the fit), `legacyToBlocks.ts` (v1 → blocks in memory, the hidden-words comment). `publicDeck.publicSlide` for the wall and the page; `present/partComments.ts` and `PresenterState.comments`. The library's block stamp (`slideStamp`), the older stamps kept (`slideStamps`); kind-aware reads and writes in `DeckLibrary`, `deckLibraryFormat`, `newDeck`, `sheetRows`, `deckDocument`, `deckGuard`, `deckLines`, `SlidePartHead`, `DeckView`. Webview: `SlideCanvas`'s `BlockSlideCanvas`, Settings without the layout grid for a block slide, the presenter view's "Your comments", `decks/blocks/slideEditorMarkdown.ts` (the slide editor's scoped pipeline); `markdownAsWritten.ts` walks a `slideDiv`'s blocks and treats its fence lines as tight. The host's `marked` 4 → 9.1.6 (Vite dedupes it). Extension tier, High review; behind `decks`. See *Decks*. |
| 2026-11-17 | Sprint 161, PR 2 | **The slide editor on the stage and the first-edit conversion.** Webview: `decks/blocks/SlideEditor.tsx`, `slideSync.ts`, `slideFit.ts`, `slideDivView.ts`; `handout/deckConvert.ts` (the `DeckConvert` plugin); `Stage` routes a slide drawn as blocks to the editor; the Speaker notes fold removed; `SlideCanvas` draws v1 slides as blocks; Settings without the layout grid for them, a Label row for a Steps pill; `FormattingBubbleMenu` `appendToBody`; `deckDocument.insertSlide` and `deckLines` make bare block slides. Host: `src/decks/blocks/convertDeck.ts` (`convertSlide`, `convertDeckText`, `convertedPart`, `withDeckVersion`, `renewedFrom`, `blockDataOf`, `withStepsTag`); `deckFormat.withBlockMarkdown`; `publicSlide` draws v1 slides as blocks (the page's section band and title kept); `DeckLibrary`'s writes convert their parts; `PresenterState.notes` removed; `sheetRows` counts comments; `read_deck`, `insert_slides` and the DECKS instructions speak blocks. Extension tier, High review; behind `decks`. See *Decks*. |
| 2026-11-16 | Sprint 159: Home's Deck card (#762) | **Start something gets Deck, third, while `decks` is on.** `protocol.ts`: `HomeState.decksEnabled`, `StartKind` gains `'deck'` (decoded). `homeState.ts`: `startCommand(kind, decksEnabled)` (Deck runs `ritemark.decks.new`, nothing with the flag off). `HomePanel.ts`: the `decksEnabled` dependency (`isEnabled('decks')` from `projectsHost.ts`) and a redraw on `ritemark.features.decks`. Webview: `homeWords.startCards`, the `.rh-start` row container, four cards four across from a row of 636 (each 150, so in one row on the 640 column), else two by two, one across under 312. Extension tier, Standard review. See *Decks*. |
| 2026-11-16 | Sprint 159: New → Deck opens the deck | **No pick: New → Deck opens "Untitled.deck.md" at once, with the handout's start card (frame 20).** `newDeck.ts`: `makeEmptyDeck`, `earlierDecks` (in place of the quick pick's `newDeckChoices`), `copyEarlierDeck`, `copiedNotice`. New `startCard.ts` (pure: `startCardRows`, `deckStarted`, `sendDraft`, `freshDeckMarks`). `deckProtocol.ts`: four requests and `deck/start-card`, `deck/notice`. `deckPages.ts`: `startCard` and `noticeWhenShown`. `decksHost.ts`: the fresh marks in workspace state, `draftingAi`, the copy's replace-and-rename. `extension.ts` passes `startChat` and `runtimeAvailability`. Webview: `StartCard.tsx`, its place in `DeckView`'s handout, `handoutHasText`. Tests in `newDeck.test.ts`, `startCard.test.ts`, `deckDocument.test.ts`. Extension tier, Standard review; behind `decks`. See *Decks*. |
| 2026-11-16 | Sprint 160 close-out: PRs B and C (#730, #734) | **The AI's sheet follows a running sign-in (#696), and a usage limit says so (#686).** PR B: `AuthenticateStep` reads `deriveRuntimeAvailabilities`; `onboarding:sign-in` (host → sheet), and `onboarding:cancel-sign-in` and `onboarding:reopen-sign-in` (sheet → host, decoded by `decodeSheetSignInRequest` in `agentSidebarProtocol.ts`); `claudeLogin.ts` gains `followClaudeLogin` and `claudeLoginPage`; `CodexRuntime.beginLogin` keeps the pending login and `signInPage` gives its page; `COPY.signingIn` in `welcomeCopy.ts`, `signInNeedsConnection` in `src/welcome/words.ts`. PR C: `runtimeErrorPresentation.ts` reads Google's retry time (`googleRetryDelaySeconds`) as the model's usage limit; `turnFailureCopy.ts`'s limit card for OpenCode; `ConversationSummaryV1.lastFailure` (`lastFailureOf`), decoded leniently; `contextPack`'s `hasUnendedRequest`, read by `transcriptRestoredState`; `conversationActionsModel.ts`'s `LIMIT_REACHED`, `usageLimitRuntime` and `railEntryLabels`; the webview's `anotherOpenCodeModel` and `stillLimitedOpenCodeModels`. Extension tier, Standard review; no flag, no patch. See *Agent Runtime Architecture*. |
| 2026-11-16 | Sprint 159 close-out: PRs 1, 2 and 7 (#733, #735, #738) | **Decks on main behind its flag, and New → Deck.** PR 1, in patch 002's own `ritemarkFrame.ts`: `IRitemarkFramePlace.setting`; `ritemarkSeedPlaces` seeds a place with a setting as `isBuiltin: false` with its views' `when: config.<setting>`; `ritemarkPlaceShown` and one statement in 002's `layout.ts` hunk open a window closed on a flagged place, with the flag off since, on Documents. `scripts/check-frame-manifest.mjs` (`placesMissing`): a place's setting must be one of the extension's booleans, false by default, with its views shown on exactly `config.<setting>`; a setting on Documents is refused; a place off by default that an older shell's manifest doesn't name is accepted (decision 2); `release-extension-preflight.sh` Check 5b prints every note. PR 2: `sprint-157-decks` merged with a merge commit; `branding/product.json`'s Slide library place gains `"setting": "ritemark.features.decks"`; `ritemarkEditor.ts` records each panel's flag as it opens and connects a `.deck.md`'s panel on it (`deckPages.deckModeFor(document, panelFlag)`, one `viewFor` lookup); the Slide library's requests need the flag on; `viewOf` skips a file that doesn't read as a deck, and `DeckLibrary` refuses to write a later `deck:` format; `SlideLibraryViewProvider` watches only while its view exists; `npm test` runs `test:decks`. PR 7: `src/decks/newDeck.ts` (pure) and `decksHost.ts`'s `ritemark.decks.new`; `ritemark.projectHead.newDeck` in New under `config.ritemark.features.decks`; `deck/select-title`; `Stage.tsx`'s `selectOnFocus` and `SlideCanvas.tsx`'s `focusSelect`. PRs 1 and 2 shell tier, High review; PR 7 extension tier, Standard. See *Decks*. |
| 2026-11-16 | Sprint 159, PRs 3 and 4 (#729, #737) | **The handout page, and Publish on the deck's bar.** New `src/decks/page/`: `publicDeck.ts` (the one place that decides what of a deck is public; `lexHandout`, `deckDigest`), `pageHtml.ts` (the self-contained page, its CSP by the script's hash), `pageScript.ts` (its one script, the editor's scroll rule kept equal by a test), `pageFile.ts` (writes `<deck name>.html` beside the deck, never over a file Ritemark didn't write; `pageDigest`), `pageAssets.ts`, `sheetRows.ts`; `webview/…/slide/slideMarkup.ts` and `slide/slide.css` (the slide as static HTML, and its rules shared by the view and the page through esbuild's `.css` text loader). `src/decks/deckPublish.ts` (`DeckPublisher`) and `DeckPublish.tsx`; `deck/publish {text, steps}`, `deck/page-state`, `deck/page-action`, `deck/page-notice`; `deckFormat.publishText`. 2.2's Publish: `publishFromBar` returns a `PublishOutcome`; `PublishController.holdPage`/`isBusy`, `WORKERS_DEV_ADDRESS`, `PAGE_BEING_PUBLISHED`; `PublishFeature.publishPage`, `isReady`/`onDidChangeReady`, `onDidChangePageState`, `setPageRows`; `pageCommands.publishPageToEnd`; the sheet's `deck` rows. |
| 2026-11-16 | Sprint 159, PR 6 (#736) | **The presenter view and the second display.** `DeckPresenter.ts`: the screens (wall and presenter view), placement through the shell's commands, Swap, the presenter view's state and its edits, `setLength` (asks `ritemark-length` once, `frontMatterEdit`), the notice first on a shell without the commands. `presentProtocol.ts`: `PresenterState`, `presenterStateOf`, `DeckPresentOptions`, `decodeDeckPresentMenuRequest`, `lengthMinutesOf`, `frontMatterEdit`, `chooseDisplays`. `deckPages.ts`: `presenter` (start, options, setPresenter) and the menu's `deck/present-options` and `deck/present-presenter`. Webview: `DeckPresenterView.tsx`, `presenter.css`, the `deck-presenter` route, the menu's Presenter view, the wall's presenter button; `Icon` gains pause, monitor, arrows-left-right, bell-slash. **Shell:** patch 018 gains `electron-browser/parts/ritemarkPresent.ts` and its import, and per-window gating in `layoutService.ts`, `editorPart.ts` and `ritemarkSurfaces.css`; 019's `editorGroupView.ts` gap; 004 adds `window-management` to the core permissions. Shell tier, High review. See *Decks*. |
| 2026-11-16 | Sprint 159, PR 5 (#731) | **Present, the wall.** New `src/decks/present/`: `presentSession.ts` (pure: `presentSlidesOf`, `PresentSession` held by slide id and re-read at every move, `PresentStartError`, `frontMatterValue`, `deckLookOf`, `presentTitleOf`), `presentProtocol.ts` (`DECK_WALL_VIEW_TYPE`, `WallState` built by a whitelist that carries no notes, `decodeWallRequest`, `decodeDeckPresentRequest`), `DeckPresenter.ts` (the wall's panel and its placement; VS Code's window commands only in a dev build, otherwise the notice `PRESENT_NEEDS_UPDATE` before anything opens; `RITEMARK_PRESENT_WINDOWED` only with `VSCODE_DEV`). `deckPages.ts` routes `deck/present` after the connected-view check; `decksHost.ts` composes the presenter. Webview: `decks/present/` (`DeckWall.tsx`, `PresentButton.tsx`, `wallKeys.ts`, `wall.css`), the `deck-wall` route in `main.tsx`, the Present split button in `DeckView`'s bar, ⌘↩ and ⇧⌘↩ caught before the handout. New tests `presentSession.test.ts`, `presentProtocol.test.ts`, `DeckPresenter.test.ts` (the notice, nothing opened) and `wallKeys.test.ts` in `test:decks`. Extension tier, Standard review; behind `decks`, no patch. See *Decks*. |
| 2026-11-16 | Sprint 160, PR A (#703, #541, #696) | **Claude's readiness has one source per state.** `agent/setup.ts`: `detectClaudeAuthMethod` is the pure decision of the technical plan's §2 over `ClaudeAuthEvidence` (`probeClaudeAuth` gathers it), with the macOS Keychain item ahead of a saved key when the CLI gives no usable answer (the Development manager, after review); `checkClaudeAuthStatus` returns `ClaudeAuthCheck`, an unusable answer as `timeout`, `too-much-output`, `spawn-error:<code>` or `no-json` with its measurements, logged and in `SetupStatus.diagnostics`; `checkWindowsAuth` (cmdkey) and the uncalled `hasCliOAuth` deleted; `registerAnthropicKeyReader` replaces the `hasAnthropicKeyInSecrets` flag and `setAnthropicKeyAvailable` (deleted with its callers' key reads in the sheet, Settings and the welcome); `anthropicKeyChanged` (follows `secrets.onDidChange`) drops the cached status without an event; the Flow step counts an unreadable key as none, as readiness does; `__testOnly` injects the Keychain check and the check's time limit. `extension.ts` registers one key reader for setup and the Flow step (`setClaudeCodeNodeKeyReader`). The sheet's and Settings' sign-in polls call a sign-in finished only on a Claude.ai sign-in. `AgentExecutionOptions.anthropicApiKey`, passed by `runAgent` and by the Flow's Claude step (`claudeApiKey`). Only `claudeLogin.ts` calls `setClaudeLoginInProgress`: its calls in `UnifiedViewProvider` and `RitemarkSettingsProvider` are gone, and `agent/index.ts` no longer exports it. Extension tier, High review; no flag, no patch. |
| 2026-11-08 | Sprint 156, PR B (#690) | **The no-AI card's three counts.** `analytics/events.ts`: `welcome_ai_skipped`, `ai_signin_started`, `ai_signin_finished`; `SIGN_IN_FROM`, `WELCOME_SKIP_HOW`; the compile-time `SignInCountsAreClosed`. `analytics/consent.ts`: `HELD_EVENT_NAMES` (the skip joins the held events; the gate holds no other). `welcomeHost`: `countSkip`/`countPendingSkip` (Skip for now, Start a new project while the welcome shows step 1), with `welcomeState.aiFoundReady`. `GuidanceHost`: `signIn`'s and `saveKeys`' `from`, `SignInCount`, `countStarted` (ChatGPT once its page opened), `countFinished` on the sign-in's `ready` settle; `readyFromHome` says whether the AI read ready. `home/save-keys` gains `from`; `GuidanceCards` remembers where OpenCode's key sheet opened. New test `welcome/welcomeSkip.test.ts`. Extension tier, High review; no flag, no patch. |
| 2026-11-08 | Sprint 156, PR A (#690) | **With no AI ready, Home's first card signs in.** `guidance/readyRequest.ts`: `leadAi`, `canSignInHere`, `signInWords`, `PLAN_LINES`; `cardAi` takes `lastReady` and `canSignIn`; `readyRequestWords` a `ready` flag. `guidance/guidanceStore.ts`: `ritemark.guidance.lastReadyAi` and its helpers, the test-channel seed. `GuidanceHost`: the press signs in, `cancelSignIn`, `reopenSignIn`, `readyFromHome`, status and key listeners. `HomeGuidance` gains `aiName` and `signingIn`; new `home/cancel-sign-in`, `home/reopen-sign-in`. `welcomeHost.saveAiForNewChats` (the welcome's save of `ritemark.ai.selectedAgent`, shared); `welcomeCopy.ts` shares `stopWaitingTip`, `reopenTip`, `OPENCODE_SET_UP_TIP`. `aiStatusItem` notes a usable AI; Settings' and the sheet's sign-outs clear it; `UnifiedViewProvider` takes `globalState`. Review round 1: `CodexRuntime.listenToLoginPoll` (a sign-in's poll listeners survive the sheet's restart; the welcome's ChatGPT timeout line comes back), `CODEX_LOGIN_POLL_MS`/`_ATTEMPTS`/`TIMEOUT_MS` in `codexStatusEvents.ts`, `claudeLogin.ts` replays the page's address to a joining surface, `GuidanceDependencies.claudeSignIn` (a test seam), `ui/button.tsx` size `compact` (28 px) with its catalogue row, Home's local button restyles removed. Extension tier, High review; no flag, no patch. |
| 2026-11-07 | Sprint 155, #681 | **Test keys in the test channel.** New `ai/providerKeys.ts` routes every provider-key reader (sidebar BYOK, model discovery, Flows, Transcribe, Settings' Test buttons): saved key first, then, in the test channel only, a key from `RITEMARK_TEST_KEY_*`, snapshotted and removed from the extension host's environment at activation. Settings payload gains `testEnvironmentKeys` (booleans). `scripts/qa/test-profile-guard.sh` shared by `with-test-keys.sh` and `dev-launch-isolated.sh` (`--user-data-dir`). No flag, no patch, no change outside the test channel. |
| 2026-11-01 | Sprint 146, PRs 1 and 2 | **Every control's states (R1–R4).** New `webview/src/components/ui/input-mode.ts` (from PR 1's `close-focus.ts`): one input mode per webview, `data-input-mode` on `<html>`, started in `main.tsx` and `office/main.tsx`; `tailwind.config.ts` redefines the `focus-visible` variant behind it; hand-written rings carry its prefix; `ui/tooltip.tsx` reads it; `ui/dropdown-menu.tsx` and `ui/select.tsx` keep Radix's focus return (decision 1); Select's and the composer's triggers' frames are `focus-visible:`. New page type `control-catalogue` (`webview/src/components/catalogue/`) and host `src/views/ControlCataloguePanel.ts`, opened only by `RITEMARK_CONTROL_CATALOGUE=1`; `scripts/qa/control-states.mjs` and `docs/development/control-baseline/`. Extension tier. |
| 2026-11-01 | Sprint 145, PR 1 (revised) | **Both changes stay (#588).** New `editorSync/merge.ts` (blocks, `findBase`, `mergeBlocks`) and `merge.test.ts`. `DocumentSyncCoordinator`: `_ritemark.editorSync.answerReload`, `decideForCopy`, `applyMerge`, `settleMerge`, the pending-merge note, paragraph conflicts and their answers, the dirty path merged, `ViewLease.ownText` (typing during a merge), the 10-minute base memory; #605's racing put-back (`keepHeldWords`, `wasLocalEdit`) removed, its held import kept as the fallback. `protocol.ts`: update reason `merge`, `document:paragraphs`, `document:paragraph-action`. Webview: `ParagraphConflictDialog` and `paragraphReviewWords.ts`, the conflict button's restyle (`arrows-split`), the merge as one undo step, the page kept in place. **Shell:** patch 014 gains the reload participant (`textfiles.ts`, `textFileEditorModelManager.ts`, `textFileEditorModel.ts`, `textFileSaveErrorHandler.ts`, their tests; 9 → 10 files). See *Editor–disk synchronization*. |
| 2026-10-31 | Sprint 145, PR 1 | **A writer's older copy is held (#588).** `editorSync/state.ts`: `droppedRecentSave`, `STALE_WRITE_WINDOW_MS`, `RecentSave`. `DocumentSyncCoordinator`: the memory of recent texts and saves, the guard before `external-only` and `converged`, `holdStaleWrite`, `keepHeldWords`, a held conflict's answers (Use disk version writes the writer's copy back), `convergedBeforeReceipt`. `protocol.ts`: `document:conflict`'s optional `reason: 'held-import'`; the webview's reducer and `DocumentConflictDialog` carry it to the Experience lead's words. New test `DocumentSyncCoordinator.staleWrite.test.ts`; new check `scripts/qa/stale-write-check.mjs`. No patch change. See *Editor–disk synchronization*. |
| 2026-10-27 | Sprint 142 | **2.1 polish, merge 1 (#557, #503, #504, #505, #516, #517, #535).** New shared UI primitive `webview/src/components/ui/split-button.tsx` with the `.rm-split` contract in `index.css` (framework §3: one button, one tone; tones `primary`, `outline`, `quiet`; hover, press, disabled and busy on the wrapper, focus on the part), used by Home's ready request, the board's `AgentSplitButton`, the viewers' `SplitButton` and the spreadsheet toolbar; dictation draws the same states in its own CSS. `ui/tooltip.tsx` opens on focus only when it is `:focus-visible` (`focusOpensTooltip`). `index.css` overrides VS Code's webview scrollbar track (`html { scrollbar-color: … transparent }`); `html.rm-ground` (Home's projects, Tasks' list, Transcribe) gets thin, hover/scroll-shown sliders, with `lib/scrollingMark.ts`. `ChatStartRequest` gains `conversationId` and `fill: 'if-empty'`; `guidance/readyRequest.ts` gains `readyPressAction`; `GuidanceHost` gets `openConversation`. `HomeHost` ends the switch note on Home hidden or an accepted turn (`homeState.switchNoteEndsOnHost`). `TranscribeViewProvider._start` opens the Transcript Workbench (`workbenchProtocol.workbenchOpensBehind`). `ritemarkEditor.applyCardTab` leaves a restored tab's name until the board is up. `ritemark.sheetShadow` is ink in Light, transparent in Dark. Extension tier; merge 2 carries the patches (the SCM title, the desk's edge, the restored card tab). |
| 2026-10-27 | Sprint 141 | **2.1's model lineup (merge 1: #532, #531, #530, #558; merge 2: #529).** Merge 2: `opencodeLiveList.ts`, `AcpManager.onModelOptions` → `modelCatalog.noteOpenCodeModels`, the resolver's per-vendor merge for `opencode`. Lineup: `GEMINI_MODEL_IDS.ARGON_4`, `OPENAI_MODEL_IDS.SOL_6_1`, OpenRouter's own ids in `OPENROUTER_MODEL_IDS`; the bundled catalog lists Gemini 4 Argon in Flows and OpenCode (Google, OpenRouter), OpenCode's Claude 5.5s and GPT-6.1 Sol, the Gemini 2.5 rows retained for saved selections, and its `flow-llm` defaults from `DEFAULT_MODELS` (Gemini 3.5 Flash Lite). Feed: `feedGates.ts`, the export's carry-over (`claudeCode`, `minAppVersion`), `withBundledDeclarations`, `scripts/check-model-feed.ts` (`npm run check:model-feed`). Flows: `flowModelDefaults.ts`, `geminiStep.ts`; `src/ai/geminiRequest.ts` puts the Gemini key in `x-goog-api-key` at every call site and reads `models.list` in full. Runtimes: Claude Code 2.1.310 / Agent SDK 0.3.310, Codex 0.164.0, OpenCode 1.19.4 (shell tier). |
| 2026-10-26 | Sprint 138 | **Equations (#481) and Google Docs quotes (#408).** New `webview/src/extensions/math/` (see *Equations*): `mathSyntax.ts`, `mathMarkedExtension.ts` on `editorMarkdown.ts`'s scoped `marked`, the atom nodes `mathInline`, `mathBlock` and `literalDollar` (`mathNodes.ts`), `mathTurndownRules.ts` in `createTurndownService`, `mathRender.ts` (KaTeX on demand, `media/katex/` by `<link>` from `lib/webviewAssets.ts`), React views (`MathViews.tsx`, `mathEditing.ts`, `math.css`), `mathErrors.ts`, `mathCount.ts`. Equation in the slash and block menus (`blockItems.ts`, the `function` icon). Export: `lib/mathExport.ts` (pictures, metrics, MathML) as the last pass in `App.tsx`'s three exports; `export/v2/pdfInlineLayout.ts` lays PDF paragraphs, headings, lists, quotes and table cells out as runs; `export/v2/mathToWord.ts` wraps `mathml2omml` 0.5.0 (an esbuild external); `wordHtmlExporter.ts` and `pdfHtmlExporter.ts` take equations and count typos (`mathExportMessage.ts`); `googleDocs/mapper.ts` publishes equations as pictures and quotes with `indentFirstLine` and a 0.5 pt bar (#408); the change hash ignores picture bytes. `katex` 0.16.47 pinned exactly in the webview (one copy, Mermaid's); the Vite plugin writes `media/katex/`; `validate-build-output.sh` checks it and `mathml2omml`. `branding/ATTRIBUTION.md`: KaTeX (MIT), `mathml2omml` (LGPL-3.0-or-later, GPL text in `licenses/`). `media/webview.js` 8,675,522 → 8,712,915 bytes (+37,393). |
| 2026-10-27 | Sprint 143 | **2.1 fixes (#556, #551, #544, #514, #513, #511, #509, #510; #507 no code).** `HomeHost` disposes each subscription on its own, the project list's as a Disposable (#556). The welcome saves the chosen AI before the reload; the sheet's landing waits without a timer for ChatGPT and Claude; `whyNoLanding` and `landing/dropped` log why (#551). Codex's retry wait shown: `codex/codexRetry.ts`, `codex/error` and `codex/retry-wait` events, `onRuntimeRetry`, `codex-retry`, the status line's waiting state, `LimitKind` `busy` with `retryAt`, `continueWithAlternative` in the sheet's store (#544). The title session loads nothing of the person's Claude setup (#514). The formatting toolbar shows only with the editor's or its own focus (`formattingToolbar.ts`, #513). A person's message keeps its line breaks (#511). Transcribe: `cannotTakeOnDevice` refuses before it starts, `JobManager.dismiss` and Dismiss on every failed card (#509). `utils/dialogDefaults.ts`: every Ritemark open dialog starts in a folder that exists (#510's Ritemark half). Extension tier only. |
| 2026-10-26 | Sprint 137 | **Files come back as written (#270, #539, #454, #502, #512).** Webview: `utils/editorMarkdown.ts` (the pipeline in one module), `utils/markdownAsWritten.ts` (the `data-md-*` attributes, the Turndown rules, `escapeTextRun`), `utils/markdownFidelity.ts` and the corpus in `utils/fidelity-corpus/`, `lib/linkEdit.ts` (the link dialog edits the link, #502), `lib/documentUpdate.ts` (no freeze on an overlapping diff), `document:applied` from a microtask (#512); `StarterKit` without its `code` mark, `Code.extend({ excludes: 'code' })` last, `isAllowedLinkUri`. Extension: `editorSync/frontMatter.ts` (the head byte for byte), `state.encodeDocumentText`, `classifyRefusedSave`, the coordinator's `_ritemark.editorSync.answerSaveConflict`, `document:conflict`'s `openReview`. Shell: patch 014 gains `textFileSaveErrorHandler.ts` and its test (7 files, 16 hunks → 9 files, 22 hunks). See *The editor's Markdown pipeline* and *Editor–disk synchronization*. |
| 2026-10-26 | Sprint 139 | **The AI you chose keeps working (2.1, merge 1: #376, #417, #479, #473, #496's plan lines).** New: `runtime/turnFailureCopy.ts` (kinds, sentences, cards, `turnOutcome`, billing pages), `runtime/modelSubstitution.ts`, `analytics/turnCounts.ts`, `analytics/voiceNotes.ts`, the webview's `TurnFailureCard.tsx`. `runtimeErrorPresentation.ts` gains `classifyRuntimeError`, `unwrapProviderMessage`, `codexTurnErrorCode`, `acpTurnErrorCode`; `AgentRunner`, `CodexRuntime` and `AcpRuntime` pass their structured codes. Records: `errorKind`/`errorDetail` on failed assistant and boundary events, `composerPreferences.modelByRuntime`, all optional and lenient (`research/record-skew-audit.md`); `conversation/set-composer-preference` gains `modelId`; `acceptRuntimeTurn` takes the turn's model; `ConversationController.savedComposerModel`. The bootstrap carries `defaultClaudeModel`. Events: `agent_used` now `{ agent, source, outcome }` from chats and Flows, `first_reply`, `voice_captured`, `voice_note_edited`; `first_message_sent` after the save; Flow LLM step → `feature_used: flow_llm_step`. Plan lines: `welcomeCopy.PLAN_LINES`, used by the welcome, Add another, Settings and the AI sheet's sign-in cards. `RuntimeNotice` buttons get tooltips. A stop is Stopped, live and restored, for all three AIs (`stopped` on Claude's result, a restored `cancelled` status for ChatGPT and OpenCode), and a 2.0 record's raw envelope is unwrapped when restored. Extension tier only. |
| 2026-10-26 | Sprint 140 | **The first day and the feedback door (#497, #498, #466).** New `src/guidance/` and `src/feedback/` (see *The first day's guidance* and *The feedback door*). `HomeState.guidance` replaces `whatMoved`, with the sample's `busy` words; new `home/*` requests (ready request, Ask with, hide, sign-in, keys, the feedback card's send, mail and Not now). The AI's sheet: `chat/start` (with `cursor`, where a fill's cursor waits), `starting-place` (host → webview), `guidance/origin` (webview → host, its `place` checked against `STARTING_PLACES`), `StartingPoints.tsx` in place of `EmptyState.tsx`. `chatLinks.rewriteCodexCitations` draws ChatGPT's file citations as links. Capability context version 4 (the honesty line; About this project is the root's `AGENTS.md`). Events `ready_request_used`, `starting_point_used`, `made_something`, `feedback_opened`; `feedback_sent.asked`. `analytics/posthog.ts` makes an immediate send that emitted an error throw, and a feedback send has a client of its own; `reaction_submitted` retired. Patch 018: `ritemarkFeedbackSheet.ts` (`_ritemark.feedbackSheet`, `_ritemark.briefToast`) and its CSS and unit test; patch 015: Help ▸ Send feedback. No R1a, no R7 (#497's spike). |
| 2026-10-23 | Sprint 136 | **2.0.0 released (#490, #491, #492, #494, #495, #500).** Extension:
- a task card's tab carries its title and the task mark (`ritemarkEditor.ts` `applyCardTab`, `cardFile.cardTitleOf`);
- the AI's chip follows the active tab only, with a delete-only watcher (`UnifiedViewProvider`);
- a turn's working time is saved (`activeDurationMs`, `turnActiveDurationMs`);
- dictation starts in the OS language (`systemLanguage` from `VSCODE_NLS_CONFIG.osLocale`, in the editor's load payload);
- `build_channel: test` (`RITEMARK_BUILD_CHANNEL`);
- the agent-file watchers narrowed to `~/.claude/{agents,commands,skills}` (#491);
- a send waits for the browser's share question (`BrowserContextStore.waitForAnswer`/`onQuestionSettled`, `skipsBrowserContext`);
- the update welcome keeps the front from a restored terminal (`welcomeHost.ts`);
- What moved's Copilot Chat line follows `HomeState.copilotChat` (#495).

Shell: patch 002's Refresh Explorer takes `{ reveal: false }` (#487). `build-prod.sh` builds with the extension's link out of `vscode/extensions/` and checks the extension tree's digest (#471). `ritemark.iss` gets `[InstallDelete]` (VS Code's list plus `node-compile-cache`) and `[UninstallDelete]`, and Windows CI installs v1.14.0 first, then the build over it, then starts the app (`verify-windows-installer-roundtrip.ps1`, new `verify-windows-app-starts.ps1`; #494). Runtimes: Claude Code 2.1.304 / Agent SDK 0.3.304, Codex 0.163.0, OpenCode 1.19.3. |
| 2026-10-19 | Sprint 135 | **VS Code 1.117.0 → 1.142.0 (Electron 39 → 43, Node 22 → 24).** The pin moves to `d956e8a6`, and every patch is rebased hunk by hunk (`releases/v2.0.0/sprint-135-vscode-update/notes/rebase.md`); no patch is renamed, split or merged. The extension builds on Node 24; its one change is the PDF viewer's worker, which now starts from its script (`pdfEditorProvider.ts` sends it, the webview's `pdfWorker.ts` starts it), because 1.142's webview service worker no longer answers requests made by a page's own workers. 007 takes upstream's later fix for a custom editor opened with no options (`webviewEditor.ts`). The browser bridge (009, 010) now reads the page's agent audiences (`ritemarkSharedWithAgent`), because upstream's sharing state reads Unavailable whenever VS Code's own chat is off, and drives Playwright in one session, `ritemark`; every command and payload the extension uses is unchanged. Upstream's Modern UI (default on), its new first-launch onboarding and All commands' Ask in Chat are pinned off in `branding/product.json`, which gains `sharedDataFolderName` and Copilot Chat's new API proposals. Patch 003 closes VS Code's new Agents window; patch 010 keeps VS Code's Add Element to Chat off the browser bar and puts Developer tools in its ⋯ menu (the Experience lead's decision). `validate-build-output.sh` checks that Ritemark's fonts are in the built app (Check 5d). The frame (018, 019) carries: a part's relayout starts from the full size again (`getRelayoutDimension`), the desk webview's corners move to `setAnchorElement`, the empty desk's tiles sit in the new watermark wrapper. Harness: `check-vscode-drift.sh` counts hunks; `update-vscode.sh` takes an explicit tag; the native-module checks derive their list from the `.node` files present, in dev and in the built app; Windows CI drops its three node-gyp workarounds. |
| 2026-10-19 | After Sprint 134 | **Usage data on by default (Jarmo, 19 October).** `welcomeState.usageSwitchOn` and `usageAnswerOnLeave`; `WelcomeController` keeps the switch in memory until the person leaves for a project. `ConsentGate` adds `$geoip_disable` to every event and feedback; `posthog.ts` sets `disableGeoip` and uses `product.json`'s key only for a prod build. |
| 2026-10-19 | Sprint 134 | **The project at the centre merged (#467, `3c8a7c30`).** After review and QA: every switch in place lands on the next project's Home, Go back and VS Code's Open Recent included (`switchProject.ts` writes `ritemark.projects.landOnHome`, the permanent-tabs check takes it once); with the board off a restored Task board tab goes (`planPermanentTabs` plans its removal); the conversation index carries `titleIsFirstMessage`, so Home quotes a chat titled by its first message; Documents hides `.claude` (`files.exclude`); the rows Home, the projects list and the Tasks list add are the shadcn Button; 003 drops the walkthrough pickers from All commands; 018 opens one Switch project flyout, centres the tab's ×, and makes the project's head as wide as the column. |
| 2026-10-19 | Sprint 134 | **The project at the centre (2.0, step 3).** New `src/projects/` (see *The project at the centre*): `ProjectList.ts` (`<globalStorage>/projects/v1/list.json`), `firstFill.ts` (once per profile, from VS Code's recent folders and the chat store read raw), `projectWindows.ts` (window markers in `projects/v1/windows/`), `projectFile.ts` (`.ritemark/project.json`, `project/1`), `waiting.ts` (`WaitingReader` over card files, hand-off records and the chat index), `switchProject.ts` (`ProjectSwitcher` and the reload guard `_ritemark.projects.beforeReload`), `aboutFile.ts` (`AGENTS.md` as About this project, the pointer `CLAUDE.md`), `projectFolderGuard.ts` (`ensureProjectSubfolder`; listing flows creates nothing), `homeState.ts`, `protocol.ts` and `projectsHost.ts`. Views: `HomePanel.ts` (`ritemark.home`, pinned first) and `ProjectsViewProvider.ts` (`ritemark.homeView`) replace the 1.x `HomeViewProvider.ts`, which is deleted; the `home-launcher` flag is a tombstone. `permanentTabs.ts` keeps Home and Tasks first. The chat store gains `readAt`, and its index `lastReplyAt`, for unread replies (R3); `BoardController.callsOf` is the one rule for calls. The browser's share question moves to the AI's sheet (R20, #455): `ensureSharedForActiveTab` returns a show, clear or unchanged change, `answerShareQuestion` takes the answer, and `browser:share-question`, `browser:share-question-clear` and `browser:share-answer` are typed in `agentSidebarProtocol.ts`. Settings gains Advanced settings (`settings:openAdvanced` → `workbench.action.openSettings`, R23). The heads (R16–R18): Tasks' New task and Search, its list in the order work moves; Transcribe's Record and Transcribe a file…, with "Recordings" and its gear; Browser's New page row under the head, Clear history at the Recent label's right, and "No pages yet". The document's bar says Saved and Export becomes Share (R12). On the PDF and Word bars, Save as Markdown becomes Make an editable copy and Share is added (R19); `utils/openExternal.ts` opens files with `execFile` and an argument list, not a shell string. A project folder that has gone stays gone (R13). ChatGPT, never Codex, in every visible string (R22); setting keys, command IDs and the `@codex` comment handle stay. An agent's chosen colour on its row, through eight `ritemark.agentColor.*` theme colours at 3:1 (R24). Patches: 001 (the splash's defaults are the grounds); 003 (All commands drops 62 debugging and 88 developer command IDs, R21, #456); 009 (`ensureActiveBrowserShared` takes the answer, `shareWithAgentAnswered`); 018 (the heads' rows, Switch project's flyout, `ritemark/fileMenu`, About this project in `labels.ts` and `explorerViewer.ts`, `ritemarkSwitchGuard.ts` with `nativeHostService.ts`, `partsSplash.ts` saves `ritemark.ground`); 019 (the Task board tab's count, `ritemark.newTab` for ⌘T and Ctrl+T). `media/webview.js` 8,540,208 → 8,603,102 bytes. |
| 2026-10-19 | Sprint 133 | **The welcome merged (#453, `eae1dedd`).** After review: the consent gate's `sendFeedback` (the v1.14 parity list's G3); ChatGPT's sign-in waits for the page to open, Cancel stops Codex's listener (`CodexRuntime.stopLoginServer`), and its check tries the sign-in (`verifySignIn`); `product.json` trusts the ChatGPT and Claude sign-in hosts; patch 015 adds Help's Getting started (G1); Settings shows Git whichever Claude runs (G2); patch 018 opens a fresh profile's first window at 1440 × 900 (`windowsStateHandler.ts`); the welcome's compact rhythm for short windows; main's #452 merged in, with 018's CSS rebuilt by a three-way merge. |
| 2026-10-18 | Sprint 133 | **The welcome (2.0, step 2).** New `src/welcome/` (see *The welcome and usage data*) and `analytics/consent.ts` (one gate, off until yes, held welcome events, `build_channel`, the 1.x answer carried over); four events (`welcome_shown`, `ai_signed_in`, `project_opened`, `first_message_sent`). `UnifiedViewProvider` gains `openLandingChat`, `startCodexSignIn`/`stopCodexSignIn` and the first-message event. Settings gains Usage data and the Git and Node.js rows. The sticky-tab healer replaces the text tab (#429). Patches: 001 loses the Getting Started rewrite and reroutes Help: Welcome and walkthroughs to `ritemark.welcome.open`; 016 keeps only Source Control; 017 retired; 018 gains `ritemarkWelcomeAlone.ts` and the muted extension (`iconLabel.ts` `splitExtension`); 019 gains `ritemarkEmptyDesk.ts`. `product.json`: `workbench.startupEditor: none`. `copy-welcome-assets.sh` and its build steps retired. |
| 2026-10-18 | Sprint 132 | **The 2.0 frame, merge 2 and closeout (#447, #450, #451, the closeout PR).** 018:
- `ritemarkWindowSizes.ts`, the window sizes;
- dialogs, palette and notifications styles (`quickInputList.ts`, `notificationsViewer.ts`);
- You as an icon button and the frame toggles' muted ink;
- every tab's close slot on the right;
- `_ritemark.files.chosenFolder`.

019: the terminal tab's menu and the move commands' empty-desk fix. 007: Copilot Chat counts only when installed and not disabled; Ctrl+Alt+I always Ritemark's. 003: the View menu's Run and Chat leftovers.

Extension:
- `newDocumentLocation.ts`, with Text and Table writing with `wx`;
- the agent-file watcher in `UnifiedViewProvider`;
- `ritemark.transcribe.openSettings`;
- `DocumentSyncCoordinator`'s use-disk revert;
- `sheetSort.ts`.

Drift on VS Code 1.142.0: 15 of 19 patches fail, in 60 file patches. |
| 2026-10-17 | Sprint 132 | **The 2.0 frame, merge 1 (#443).** Patch 002 shrinks to placement (places row on top in Ritemark's order once per profile, Copilot Chat behind More, the 1.x terminal guards removed); new 018 (no title row, 44 strips on the line at 26, sheets and gaps, zoom, Ritemark's menus, the left column head) and 019 (tab row, +, folded tabs, permanent Home/Task board tabs, terminals as tabs with their bar). Extension: 2.0 defaults, `projectHeadCommands.ts`, seven surface colours, themes and icon themes. New checks: `check-patch-stacking.mjs` (pre-commit Check 14), `qa/frame-geometry.mjs`, `check-vscode-drift.sh`. |
| 2026-10-13 | Sprint 130 | **Task board (v1.14.0, #119).** New `src/taskBoard/`: card files in `.ritemark/tasks/` (`cardFile.ts`, `BoardStore.ts`, reads and writes an open card page through its document), `BoardController.ts` (derived who-moves-next, Your calls, Doing limit, conflict guard, auto-start, archive + 28-day Done window, idea review), `CardTaskStore.ts` + `CardHandoffLedger.ts` (Give to agent through the Sprint 117 queue: `newConversation`, `sourceKind: 'card'`, `attachTaskListener`; G1–G6), `cardPages.ts` (the Ritemark editor's card mode: `cardMode` in `editorSync/protocol.ts`, body spliced under the front matter), `ideaReview.ts` on the new shared `runtime/oneShotTurn.ts` (conversation titles moved onto it), surfaces `TasksViewProvider.ts` + `TaskBoardPanel.ts`. **Ritemark tool registry:** `runtime/ritemarkTools.ts` + `RitemarkToolsInjector.ts` + `RitemarkIpcServer.ts` replace `BrowserToolsInjector.ts`, `browserMcpServer.ts`, `codexBrowserTools.ts` and `browser/BrowserIpcServer.ts`; the OpenCode adapter is generic; Codex gets `codexDynamicTools` / `onDynamicToolCall` and a `toolSet` key in its continuation fingerprint; Claude gets a new MCP server per session (fixes browser tools reaching only the first open Claude conversation). `capabilityContext.ts` v2: `hasBoardTools` + TASK BOARD section. Flag `task-board` (default on). No patch change. |
| 2026-10-12 | Sprint 131 | **Browser Recent records in-panel browsing (v1.14.0, #195).** Patch 009 gains `RitemarkBrowserHistoryContribution`, the browser bridge's first workbench→extension push (`ritemark.browser.didNavigate`), with no new hunk in upstream VS Code files. New `browser/browserNavigationRecorder.ts` owns every rule (validation, private sessions, failed loads, schemes, 1 s settle for client redirects, 10 s title window, fallback titles). `BrowserHistoryStore` gains titles, `historyKey` dedupe (case, slash, default port, fragment), `setTitle` and `pruneMissingFiles`. `openInIntegratedBrowser()` stops writing to the store. See *Browser Recent* under the subsystem map. |
| 2026-10-05 | Sprint 128 | **Claude background work (v1.13.0, #393).** New conversation-scoped `AgentLiveHooks` on `RuntimeSessionConfig.live` (Claude only) and optional `RuntimeSession.stopBackgroundTask` / `backgroundTaskCount`; new pure `agent/backgroundTasks.ts`; `AgentSession` declares `perTaskStopAffordance`, tags prompts `origin: human`, tracks the turn Claude opens itself after background work and matches results by origin; the inactivity timer no longer runs with no turn open; Ask-mode approvals outside a human turn reach the gate instead of failing open. `ConversationController.beginRuntimeInitiatedTurn` + optional `UserMessageEventV1.origin`; context packs skip it. Webview: `agent-task-progress`, `agent-background-tasks`, `agent-turn-started`, `agent-stop-task`; cards keyed by tool_use id and updated across turns; `done-background` / `stopped-background` states; switch confirmation. Capability `backgroundWork`. No patch, flag or shell-tier change. |
| 2026-09-28 | v1.12.0 RC3 | **Probes off the extension host's thread; a browser-context capability (#366, #367, #358).** New `utils/runProcess.ts`, the async stand-in for `spawnSync`, runs the Claude (`agent/setup.ts`) and Codex (`codex/codexManager.ts`) setup probes and the Welcome page's Node and Git checks; a timed-out or runaway child is stopped (SIGTERM, then SIGKILL; on Windows the whole tree) before the caller gets its answer, and output is capped at 1 MiB. `runtime/capabilities.ts` gains `browserContext`: the composer chip, the AI information dialog and the per-turn page context follow it instead of runtime ids, and per-turn page context no longer needs the macOS-only `browser-agent-control` flag (that flag still gates the browser tools). |
| 2026-09-26 | Bugfix | **OpenCode is told about its browser tools.** OpenCode has received the six browser tools (the `ritemark_browser` stdio MCP adapter, on `session/new` and `session/resume`) since Sprint 79, but Sprint 101 gave `ACP_DESCRIPTOR` `hasBrowserTools: false` and the sidebar passed it without the `browser-agent-control` override Claude and Codex get, so its capability context never mentioned them. New pure `capabilityDescriptorFor(runtime, browserToolsAvailable)` in `capabilityContext.ts` is now the one descriptor choice for all three runtimes. Tests cover every runtime with the flag on and off, and the text `AcpSession.prompt()` actually sends OpenCode on its first and second turns. No flag, patch, protocol or shell-tier change. |
| 2026-09-25 | Sprint 125 | **PowerPoint preview (v1.12.0, #285).** `docxEditorProvider.ts` and `docxDocument.ts` become `officePreview/officePreviewProvider.ts` and `officeDocument.ts`: one provider for Word and PowerPoint, configured per format. New `PPTXViewer` and `viewers/pptx/` (renderer 1.3.0, chart XML fixes, notes, deck search, windowed drawing). `officePackageCheck` now inflates every part with a cap, closing a declared-size bypass that also affected Word. `office-preview.js` 1.3 → 2.5 MB (ECharts); `webview.js` unchanged. New flag `powerpoint-preview`; a notices file ships with the Office bundle. |
| 2026-09-24 | Sprint 124 | **Word preview fidelity and an Office preview bundle (v1.12.0, #284).** New `media/office-preview.js` (second Vite build, `webview/src/office/`); Word code and Mammoth leave `webview.js` (8.93 → 8.35 MB). docx-preview 0.3.7 → 0.4.1 behind a pre-render XML pass (`viewers/docx/`) and a host package check (`src/officePreview/officePackageCheck.ts`, `loadError` message). Shared `ViewerToolbar` for Word and PDF. Release tooling (hook, build-prod both platforms, staging, extension-update list, preflights, notarization check) knows the new bundle — shell-tier. `getWordProcessorAppName` replaced by the provider's Word → Pages → default resolution. |
| 2026-09-23 | Sprint 123 | **Transcript search and a fitting tab row (v1.12.0, #283).** New webview-only `workbench/transcriptSearch.ts` (pure matching and highlight splitting, tested) and `TranscriptSearchBar`; the transcript pane became a column with the search row above the scroller (`transcriptColumn` / `transcriptSearch` layout classes). Follow playback gains a visible resume. The extension defaults `workbench.editor.tabSizing` to `shrink`. No host, protocol, flag, patch or shell-tier change. |
| 2026-09-23 | Sprint 122 | **Agent conversation clarity (v1.12.0, #282).** New `ConversationHeader` (title, ⋮ menu) over a shared `conversationActionsModel` + `ConversationDialogs` now used by History, the rail and the header. Chat link policy split at the trust boundary: webview `chatLinks.ts` classifies by syntax, host `src/views/chatLinkTargets.ts` resolves with `realpath` and gates every action; new sidebar messages `chat:link/resolve` / `chat:link/resolved`, `chat:link-action`, `chat:link-unsupported`; folders and unsupported schemes no longer fail silently; out-of-project targets are located, never opened. `ChatInput` fits its text up to Sprint 117's `composerBounds` and is resized from a top-edge handle (`ComposerResizeHandle`, `composerResize.ts`), capped by the room left in the column. New `ui/dropdown-menu.tsx`; `ui/button.tsx` forwards refs; global pointer-cursor rule. No flag, patch or shell-tier change. |
| 2026-09-22 | Sprint 118 | **Direct recording in Transcribe (v1.12.0, #328).** New `src/speech/recording/` (exact-field `transcribe:record/*` protocol, destination/naming rules, crash-safe `WavRecordingSink`, vscode-free `RecordingController`) and webview `components/transcribe/recording/` (click-time `AudioContext`, 16 kHz capture with a streaming resampler fallback, ack-bounded 1 s PCM16 chunks, injected `AudioEnv`). The recording is handed to the unchanged `_stageImport`. Partials are registered before audio exists, checkpointed on detach and deactivate, and recovered by header rebuild. New flag `transcribe-direct-recording` (experimental, default on, gates starts only). New shared `ui/tooltip.tsx`. No CSP, patch or shell-tier change. |
| 2026-09-21 | Sprint 119 | **Publish to Google Docs (v1.12.0).** New `src/googleDocs/` subsystem: installed-app OAuth with PKCE and loopback plus the desktop Picker for templates, `SecretStorage` account, `<globalStorage>/google-docs/v1/` link store, native Docs API mapper, Drive-staged images, the Create/Sync publisher, a `vscode`-free controller, and an exact-key protocol (`google-docs/*`). Export menu and Settings card render host projections only. New flag `google-docs-publishing` (experimental, default on). OAuth client configuration comes in through the esbuild `define`. `ritemark.aiSettings` takes an optional section. Privacy and terms links moved to ritemark.app (R11). Editor fix found on RunDev: new `src/utils/imagePaths.ts` is shared by host and webview, so bare relative image paths (`img/a.png`) display, and `../` images no longer save as their `vscode-resource` display URI. |
| 2026-09-14 | Sprint 117 | **Host-owned comment tasks (v1.11.0, #156/#281).** New `src/commentTasks/` subsystem — `types.ts` (record, codecs, projection, transition table), exact-field `protocol.ts`, `CommentTaskStore` under `<globalStorage>/comment-tasks/v1/` on the `ConversationStore` file pattern, a `vscode`-free `CommentTaskController`, and one `commentTaskPrompt.ts` builder. Assignment is now a typed request/result/projection contract (`comment-task/accept` · `destination-preview` · `open-conversation` · `retry` · `cancel` → `comment-task/result`, plus per-document `comment-task/projection`, host↔sidebar `comment-task/enqueue` / `enqueue-result` / `dequeued`, `sidebar/ready`, `conversation/active`, `conversation/select`, and editor→host `comment:recover`). Deleted: `comment:send-to-ai`, `comment:submit`, `comment:task-status` + `broadcastCommentTaskStatus`, the editor's module-global status map, the sidebar's `commentTasks` slice and `finalizeCommentTasks`, its silent destination choice, and the webview prompt builder. Destination is the conversation open in the AI sidebar (Jarmo, D5). Both comment kinds carry `data-comment-id` (`<!-- {id:…} body -->` carrier for standalone notes) with legacy IDs minted in one undoable transaction at dispatch. `deriveRuntimeAvailabilities` moved to shared `src/runtime/availability.ts`; cancelled turns normalise to `cancelled` instead of `completed`/`failed` (F24). R10 adds the `ResizableComposer` and `AgentMentionPicker` primitives and a width-aware collapsed marker. No new flag, runtime kind, or `AgentRuntime` change. |
| 2026-09-13 | Sprint 116 | **Complete runtime and model baseline.** Manifest schema v3 installs complete vendor packages: Codex 0.154.0 preserves its official package tree, Claude Code 2.1.270 pairs with Agent SDK 0.3.270, and OpenCode 1.18.30 owns ripgrep 15.1.0 through a scoped PATH entry; ACP stays 1.4.0. Codex cache effort parsing supports current and legacy schemas, explicit unknown thread events are dropped, and immediate Stop handles the measured pre-active-turn race. Canonical model IDs/defaults are refreshed in `modelConfig.ts`; catalog resolution rejects stale static snapshots below the bundled floor. |
| 2026-09-03 | v1.10.0 RC bugfix | **Codex service-compatibility correction.** The bundled `0.149.0` app-server was invalidated after a real GPT-5.6 turn returned a newer-runtime requirement and failed to decode the service's current `max` effort value. The exact cross-platform app-server + code-mode-host manifest now pins official Codex `0.153.0`; the generated protocol subset remains backward compatible, manifest mutation gates pass, and a fresh-profile RUNDEV canary proves `Bundled with app · Ready · v0.153.0` plus a real GPT-5.6 response. Native Intel/Windows and packaged-app canaries remain release gates. |
| 2026-09-03 | v1.10.0 RC bugfix | **Provider-scoped runtime availability.** Probe completion is no longer confused with authenticated usability: one normalized availability union now drives the gate, recovery cards, Composer Send guard, and explicit ready-runtime fallback. Signing out of Claude cannot hide or disable connected Codex/OpenCode; transcripts remain visible, runtime+model changes are atomic, status refreshes cannot rebind non-empty conversations, and logout interrupts/releases only the affected provider's sessions. |
| 2026-09-01 | v1.10.0 RC bugfix | **Storage-isolated Agent Chat bootstrap.** A packaged upgraded profile exposed that the pre-Sprint-109 global→workspace localStorage copier still ran synchronously inside `agent:bootstrap`; quota exhaustion aborted the handler before catalogs committed. Workspace selection is now side-effect-free, host rollout selects storage authority after bootstrap, host modes inventory legacy data read-only, and legacy rollback reads existing global data in place without duplicating it. Quota-full regressions are mandatory bootstrap/conversation QA. |
| 2026-09-01 | v1.10.0 RC bugfix | **Atomic Agent Chat bootstrap.** The model/agent selector now hydrates from synchronous local authorities before any SecretStorage, runtime, process, network, or filesystem-discovery probe. Per-domain generation/revision guards reject stale window and out-of-order results; operational failures remain recoverable without erasing or hiding the bundled model floor. |
| 2026-08-24 | Sprint 113 | **Typed Transcribe Insights output boundary.** The sandboxed workbench sends a validated Auto/known/custom language selection through one protocol; autocomplete search remains local UI state and any explicitly committed normalized language or dialect can be used. The host records selected/resolved provenance, passes the language as quoted prompt data, preserves legacy English provenance, validates primary-path aliases and cross-platform filenames, and exclusively creates separate Insights-only Markdown snapshots. Full Unicode speaker labels remain intact through storage, prompts, and exports while webview layout alone truncates their display. |
| 2026-08-24 | Sprint 113 R7 | **Focused Insights runtime policy.** An authenticated 48-minute run exposed 3m43s latency, ~82k coding-context input/cache tokens, and 15,836 output tokens for a ~3k-character memo. The existing Claude adapter now accepts explicit available-tool and setting-source policies; Insights supplies empty lists for both, keeps `allowedTools: []` as defense in depth, and requests low turn effort. AI chat sessions and other runtime defaults remain unchanged. |
| 2026-08-24 | Sprint 112 | **Capability-driven Composer thinking effort.** One canonical Auto–Ultra contract crosses the durable conversation draft, accepted/queued turn snapshot, typed host bridge, and all three existing `AgentRuntime` adapters. Claude uses SDK effort plus warm flag updates; Codex keeps execute/plan values aligned and restores captured defaults; OpenCode remains lazy and exposes only live ACP `thought_level` choices. Requested/applied evidence stays metadata, model/UI capability is truthful, and the default-on experimental flag provides rollback without data loss. |
| 2026-08-24 | Sprint 111 | **Exact agent-runtime supply-chain baseline.** Bundled pins move atomically to Codex app-server 0.149.0, Claude Code 2.1.239 + Agent SDK 0.3.239, and OpenCode 1.18.21 + ACP SDK 1.4.0 across nine platform rows. New `validate-agent-runtime-manifest.mjs` makes platform completeness, approved exact pins, SHA/source shape, package-lock/optional-package parity, and vendor identity hard pre-fetch/QA failures; `agent-runtime-matrix.yml` adds native Intel macOS and Windows x64 PR evidence. Codex’s additive `request_user_input.isBlocking` is tolerated for bundled 0.149 and older system runtimes. No new runtime, shared interface, message contract, or feature flag. |
| 2026-08-23 | Sprint 110 | **Truthful agent conversation continuation.** `runtime/continuation.ts` adds one host-owned descriptor/compatibility/state contract across Claude SDK resume, Codex `thread/resume`, and capability-gated ACP `session/resume` (never `session/load`). `conversations/contextPack.ts` adds the shared deterministic 32 KB user/final-text fallback. Runtime-keyed opaque descriptors and append-only `not-sent → ambiguous → accepted` receipts stay out of webview projections; coverage advances only with an atomically saved assistant final. Explicit cross-runtime confirmation preserves drafts and unanswered user intent, while per-conversation execution tokens and lifecycle checks reject late old-runtime events. |
| 2026-08-23 | Sprint 109 | **Durable conversation lifecycle completed.** Records persist a stable 24-slot project color identity; hidden runtime context is separated from display prompts; UI and host share turn IDs; same-turn assistant continuations project as one response; Project unknown records can be explicitly moved/deleted/undone; running Delete+Undo and extension shutdown restore as honest Interrupted boundaries. The old webview open-thread cap/storage path is removed. A host-side five-or-one live attachment pool protects Working/Needs-you/current contexts, releases LRU non-current idle sessions, and never limits durable conversations. |
| 2026-08-23 | Sprint 109 | **Host-owned conversation titles.** New `conversations/ConversationTitlePolicy.ts` is the single fallback/generated/manual normalization authority for Claude, Codex, and OpenCode conversations. `ConversationTitleGenerator.ts` runs once after the first successful response through a fresh tool-free/read-only runtime made by `createRuntime(runtimeId)`; it never touches the live session. New exact-field `conversation/rename` lets the Conversations row dialog checkpoint a manual title, with controller-side fallback comparison ensuring a late AI result cannot overwrite user intent. Codex/ACP streamed assistant text is now included in the terminal durable checkpoint so those runtimes have the same first-response title input and restart transcript fidelity. |
| 2026-08-05 | Sprint 107 | **Clean Start (v1.8.6, #— Clean Start).** R1: patch 013 wires `branding/product.json` `configurationDefaults` into DESKTOP (`IProductConfiguration.configurationDefaults` + static `product` read in `DefaultConfiguration`; the block was previously web-only dead config) — first open of a loose `.md` lands in the Ritemark editor with trust off, no dialogs; `build-prod.sh` copies the block from branding; `apply-patches.sh` already syncs `vscode/product.json` from branding. R2: per-workspace daemon consent (see subsection above). R3: one-shot sticky-tab healer (`src/utils/stickyTabHealer.ts` pure selection + `extension.ts` globalState-guarded `vscode.openWith` reopen; named tradeoff: a deliberate per-tab Reopen-With→Text choice is lost once). R4 (welcome-card removal) shipped early on 2026-08-04. |
| 2026-08-04 | Sprint 106 | **Home launcher (v1.8.6, #74).** New Activity Bar container `ritemark-home` + `ritemark.homeView` webview (`src/views/HomeViewProvider.ts`, self-contained HTML — no webview-bundle dependency). Reuses existing commands only (`ritemark.newDocument`/`newChat`/`newTable`, workbench open file/folder) behind a fixed allow-list; recents = workspace .md mtimes (no new persistence). Flag `home-launcher` (experimental; ON via `ritemark.features.home-launcher` default). Two gotchas codified: a when-clause cannot reference hyphenated config keys (sole-view containers then vanish via `hideIfEmpty`), and experimental flags are OFF unless package.json contributes a config default. First-position pinning added to patch 002 on Jarmo's explicit order (2026-08-04): `ritemark-home` gets `effectiveOrder` −1 in `viewsExtensionPoint.ts`, placing it before the built-in Explorer — shell-tier, rides the Sprint 107 shell release. Design pass replaced placeholder unicode glyphs with inline Phosphor-style SVG icons. Folderless parity (2026-08-05): the no-folder state renders the same launcher; recents come from `_workbench.getRecentlyOpened` (recent FOLDERS) and a new `open-recent-folder` webview→host message opens one via `vscode.openFolder`; "New AI task" stays folder-gated. |
| 2026-08-04 | Sprint 105 | **Comments Command Center (v1.8.6, #164/#165).** New shared `webview …/extensions/comment/commentIndex.ts` — the single ID-deduplicated document comment index (badge, overview, dispatch payloads; rail identity rules preserved). Toolbar `CommentsMenuButton` (DocumentHeader `commentsSlot`, gated by `comment-callouts`) with overview + per-agent confirmation; bulk dispatch = one ordered task per agent via `comment:send-to-ai` → Sprint 104 queue. Message contract additions: `comment:send-to-ai` gains `commentIds`, host attaches `documentPath` (editor URI, workspace-relative); `comment:submit` passes both onto the QueueItem; NEW sidebar→host `comment:task-status` relayed via `RitemarkEditorProvider.broadcastCommentTaskStatus` to all editor webviews; editor-side `commentTaskStatus.ts` registry feeds margin-marker status dots (queued/running/done/failed, `cleared` on user removal). Status reflects queue/turn facts only. **Superseded by Sprint 117** — every message and store named in this row is deleted; see Comment tasks (Sprint 117). |
| 2026-08-04 | Sprint 104 | **Bounded multi-prompt queue (v1.8.6, #162).** `composerQueues` one-string slots replaced by `promptQueues: Record<conversationId, QueueItem[]>` (cap 10; new `webview …/promptQueue.ts` pure model). Items freeze target conversation/runtime/policy/prompt/attachments at enqueue. Dispatch moved from a ChatInput render effect to store-level `maybeDrainQueue` triggered on turn results and card resolutions, gated on `deriveActivityState` (`idle`/`done` only; failed/cancelled pause for explicit Resume) — background threads now drain. `comment:submit` no longer retargets the active thread or calls send directly: it resolves a stable conversation for the assigned runtime (idle match → busy match → new background thread) and enqueues. New `QueuePanel` UI (edit/remove/reorder/retry, full + paused states). No host-protocol change — `agent-execute` already carried the payload. **Sprint 117 note:** the queue itself stands, but its comment entry point does not — `comment:submit` and the sidebar-side destination choice are deleted; the host now names the conversation and the sidebar reports the queue's real verdict. |
| 2026-08-04 | Sprint 103 | **Truthful agent plans + activity state (v1.8.6, #132/#161).** Three-mode `Auto·Ask·Plan` strip replaced by two axes: autonomy (`auto`/`ask`, UI Manual/Auto) + `planFirst` chip. Claude: `bypassPermissions`/`allowDangerouslySkipPermissions` removed from every session (bypass availability disabled native plan enforcement); Auto → `acceptEdits`+canUseTool auto-allow, Plan → native `permissionMode:'plan'` + `planModeInstructions`; `ExitPlanMode` excluded from `allowedTools` (bare allow-names never reach `canUseTool`); plan approval returns `updatedPermissions setMode`; autonomy switches via live `setPermissionMode` (no session rebuild; rebuilds announced via `session_reset`). Codex: plan turns on read-only sandbox threads, continuation on write sandbox. Prompt-text mode sniffing deleted (D4); model-initiated planning surfaced via `plan_autonomous`. New `runtime/capabilities.ts` registry gates the Plan chip (hidden for OpenCode). New `activityState.ts` + `ActivityStatusLine` = single status source shared with the thread rail; metrics gain `waitedMs`; `filesModified` workspace-filtered. Evidence: `docs/development/releases/v1.8.6/sprint-103-agent-truth/research/` (live audit + SDK spike + CDP matrix `scripts/qa/plan-truth-matrix.sh`). |
| 2026-07-22 | Sprint 99 | **Parallel agent chats, v1.8.5.** `AgentRuntime.start()/prompt()/cancel()` replaced by `createSession(conversationId, config)` → `RuntimeSession`; one adapter per runtime KIND minting one session per conversation. `getStatus()` stays adapter-level. All three adapters hold session maps: Codex keeps one shared app-server process and one listener registration, routing by `params.threadId`; OpenCode runs N ACP sessions in ONE subprocess (spike-measured 339 MB for 5 sessions vs 1291 MB for 5 processes); Claude holds one `AgentSession` each — the audit found `AgentRunner` has no module-level singleton, so it was already a clean per-conversation unit. Webview store keyed by conversation with routing by `conversationId` and unknown ids DROPPED rather than misrouted. New thread rail (right edge, "+"/History pinned, one shared Phosphor `robot` tinted per runtime, one status slot where amber attention overrides the running spinner). Browser tools serialized across conversations — one browser, one active tab; per-chat browsers are shell-tier and out of scope. Three latent defects fixed: Codex scalar `_threadApprovalKey`/`_browserToolsEnabledForThread` silently destroying a sibling's thread context, `AcpRuntime._recentlyPermissionedWrites` as a cross-chat approval bypass, and `AgentSession`'s single-slot pending approvals overwriting each other (a live bug on ONE conversation). Also fixed in dev-validation: New Chat disposed every conversation's session, leaving a visible transcript whose agent had forgotten it. Touches #95/#97/#140 without resolving them. |
| 2026-07-21 | Sprint 98 | **Safe extension-update lane (GH #142), v1.8.5.** Two structural changes after the 1.8.3-ext.1 incident, where an update shipped a delta-only package and the extension died at module load (`require('pdfkit')`) before `activate()` — taking every extension-side recovery path down with it. (1) **Patch 012 (shell watchdog)** hooks `mainThreadExtensionService.$onExtensionActivationError` — verified to receive module-load throws — and renames the failing USER-dir copy of `ritemark.ritemark` so the scanner marks it invalid and filters it out, then prompts a reload onto the bundled built-in. Scoped by extension id + `extensionLocation` matching an `ExtensionType.User` install; gating on `isBuiltin` would be wrong because `dedupExtensions` rewrites it to `true` on a winning user copy. Inserted before the `isDev` early-return, which would otherwise skip it in production. (2) **`applyUpdate` is now clone-then-overlay**: it clones the bundled built-in extension (resolved from `vscode.env.appRoot`, never `getExtension().extensionPath` — that returns the user copy and would perpetuate corruption) and overlays the manifest delta, so an incomplete manifest degrades to stale files instead of an unloadable extension. Adds installer-layer `minimumAppVersion` enforcement, manifest path containment at both validation and write time, `UpdateFile.op: 'write' \| 'delete'` (deletions only became expressible once absent started meaning "inherited"), a validity probe so a broken install no longer short-circuits a corrected re-release, and `applyUpdate.test.ts` closing that function's previous zero coverage. Also: publish-side completeness + install-and-activate guards, and a `ritemark.updates.channel` canary ring. **Lane stays CLOSED until the watchdog ships and one trivial ext update passes end-to-end.** |
| 2026-07-12 | Sprint 93 | `src/update/` gains two modules: `updateStatusBar.ts` ("Relaunch to update" status-bar affordance) and `activationIntegrity.ts` (N-1 rollback + activation-crash quarantine). New `ritemark.updates.mode` setting (`auto`/`prompt`) governs silent vs. prompted extension-tier updates; full-app updates unaffected. `release-extension.sh` (renamed from `create-extension-release.sh`) + new `release-extension-preflight.sh` are the one-command extension-release path, gated by the new shell/extension release-tier rule (`CLAUDE.md` "Release Tiers"). |
| 2026-06-06 | Baseline | Initial document (agent runtime scope). Captures AS IS post-Sprint 78: 3 runtimes, 2 browser integration patterns, 3 model config locations. Defines TO BE for Sprint 79 (runtime adapter unification). |
| 2026-06-06 | Pre-Sprint 79 | Expanded to full system scope. Added: system layers overview, webview↔host protocol, flows architecture, build pipeline (with ARCH-8 and ARCH-10 observations), broader TO BE roadmap (ARCH-8 through ARCH-13), locked decisions. Reconciled with `docs-internal/architecture/` (high-level-architecture.md + to-be-proposal.md). |
| 2026-06-08 | Sprint 79 | Runtime unification: `src/runtime/` added (AgentRuntime, RuntimeRegistry, UnifiedApprovalGate, BrowserToolsInjector); ClaudeCodeRuntime/CodexRuntime/AcpRuntime adapters; `UnifiedViewProvider` 2480→1097 LOC; unified `agent-execute`/`agent-cancel`/`agent-approve` webview messages; browser IPC server + `browserMcpAdapter.ts` for ACP browser injection via Unix socket; `AgentDaemon` foundation (inactive); `CLAUDE_MODELS`/`DEFAULT_MODEL` moved to `modelConfig.ts`; `CODEX_MODELS` deleted; `document-search` flag disabled; ARCH-2/3/4/5 resolved. |
| 2026-06-08 | Sprint 79 (close) | Integration-test hardening: unified approval **policy** (Auto/Ask/Plan `approvalMode`) across all 3 runtimes; restored per-turn context dropped in the dispatch migration (active file, browser context, @mentions, Codex approval-policy/sandbox + plan toggle, Claude api-key/excludedFolders/timeout, `onExit`, Codex base-instruction clobber); fixed Claude warm-session reuse (was recreated every turn → lost memory); "Always allow" removed from the approval card; OpenCode model picker auto-default + BYOK env wiring. |
| 2026-06-08 | Pre-Sprint 80 | Generalized the daemon from agent-specific (`AgentDaemon`/`DaemonSession`) to a handler-agnostic `Scheduler` + `ScheduledTask` interface with pluggable handlers (`AgentTaskHandler` in Sprint 80; `GitSyncHandler`/`ScriptHandler` interface-only). Scheduler no longer depends on `AgentRuntime`; the agent handler is the adapter that bridges them. |
| 2026-06-10 | Sprint 82 | Draw.io diagram embedding (GH#111): `drawioEditorProvider.ts` added to [editors] — `CustomTextEditorProvider` for `*.drawio.svg` hosting the vendored draw.io v30.0.4 webapp subset (`media/drawio/`, 36 MB, Apache 2.0 incl. LICENSE/NOTICE, committed to git); clean-room bridge over the draw.io embed JSON protocol. `/diagram` slash command creates `images/diagram[-N].drawio.svg` and reuses the `imageSaved` insertion flow; `.drawio.svg` images in TipTap are double-click-to-edit. New `drawio-diagrams` flag (stable, kill-switch). `scripts/vendor-drawio.sh` re-vendors the bundle. The drawio bundle is NOT part of `media/webview.js` (no impact on GH#107). |
| 2026-06-12 | Sprint 82 (QA close) | Draw.io hosting rearchitected after manual QA found the editor blank: the app runs DIRECTLY in the webview document (patched `index.html` + `<base>` + CSP), NOT in an iframe — desktop VS Code serves vscode-resource requests only for the webview document itself (iframe navigations unserved; srcdoc clients 404 — the SW authorizes by client URL). draw.io's embed-protocol partner is a hidden same-origin relay iframe (`window.opener` → relay; its `initializeEmbedMode` rejects a self-window partner). Diagrams AUTOSAVE (debounced `autosave` event → export→save chain) matching markdown UX; markdown embeds live-refresh via an image watcher + `imageRefreshed` (cache-busted, surgical node-src swap); `/diagram` insert waits for the webview's `imageInserted` ack before opening the editor (focus-steal + externalChange reload wiped the insert). |
| 2026-07-01 | Sprint 89 | **Model Gateway (GH #109, model-resolution part).** New `src/ai/modelCatalog/` subsystem: provenance-tracked waterfall (live provider probe → remote `ritemark-public` catalog → `globalState` cache → bundled `bundledCatalog.ts` floor). Anthropic `GET /v1/models` is the primary live Claude source (supersedes the bundled SDK `supportedModels()`, which is capped at the CLI version). Publishable `feeds/model-catalog.json` adds a model with **no app release** (HTTPS + schema v1 + 512 KB cap + origin allowlist; pinned-key signature deferred). Deleted zombies `CLAUDE_MODELS`/`DEFAULT_MODEL`/`BYOK_PROVIDER_MODELS` + files `claudeModels.ts`/`codexModels.ts`. Consumers (UnifiedViewProvider, FlowEditorProvider, LLMNodeExecutor, extension.ts, webview store) rewired to `modelCatalog.*`; persisted-stale selection reconciled against the resolved list. New `remote-model-catalog` flag (stable). Default Claude model `claude-sonnet-5`. UnifiedViewProvider 1267→1223 LOC (pre-existing >1100 debt, reduced not increased). Retry/telemetry unification (rest of #109) deferred. |
| 2026-07-08 | Sprint 92 | **Extension host esbuild bundling (GH #105), v1.8.2.** `tsc -p ./` (emit) replaced by `tsc --noEmit` (typecheck) + `esbuild.config.mjs` (emit). The ~130 loose `out/*.js` files collapse to two self-contained bundles: `out/extension.js` (~5 MB, first-party + inlined pure-JS deps) and the standalone `out/browser/browserMcpAdapter.js` subprocess. `external`: `vscode`, `fsevents`, `pdfkit`, and (invisibly, via `new Function` import) the two ESM agent SDKs — so `node_modules` is retained but massively reduced in relevance. Fixed two `__dirname`-depth path landmines (`bundledAgentRuntime.ts`, `BrowserToolsInjector.ts`) that assumed the old multi-level `out/` tree. Closes the Windows EMFILE class + the 0-byte tsc trap. New "bundle-safe extension code" rule added to the `vscode-development` skill. Unblocks #107/#108. |
| 2026-07-08 | Sprint 90 | **Export Integrity (GH #127, #76), shipped in v1.8.1.** Fail-safe image export: the single chokepoint `export/v2/imageSource.ts` now returns `null` (skip) for SVG bytes and encoder-undecodable data-URLs (GIF/BMP/TIFF for pdfkit), and the IMG case in `pdfHtmlExporter.ts`/`wordHtmlExporter.ts` is wrapped in per-node try/catch — one bad image can no longer abort a whole export. SVG/draw.io rendering: new webview `lib/svgRasterExport.ts` (`inlineSvgImagesForExport` + shared `rasterizeSvgToPngDataUrl`, extracted from the mermaid path) rasterizes inline + file-referenced `.svg`/`.drawio.svg` to PNG via `<canvas>` before the HTML is posted to the host — **no new native dependency**. Atomic `saveAsMarkdown`: tracks only newly-created image paths and unlinks exactly those on failure. Shared `parseImageDataUrl` in `imageWriter.ts` accepts the compound `svg+xml` subtype (fixes `/image` SVG insert). Planned `export-svg-rasterization` flag dropped (webview flags not plumbed; graceful-skip already provides the safety). |

| 2026-09-24 | Sprint 127 | **Day-zero Anthropic models (#343), v1.12.0.** Model visibility no longer depends on the bundled CLI version or an app update. Existence, runnability and presentation became separate authorities (see Model Configuration → post-Sprint 127). New in `src/ai/modelCatalog/`: `runtimeDeclarations.ts`, which turns feed rows into SDK `settings.modelPicker` and output-budget env for discovery and per session, and `feedExport.ts`, which builds the published feed from the bundled lineup and is not bundled. `resolver.ts`: `mergeStatic()` per-row merge with tombstones, and `resolveRequestedModelIn()` for honest substitution. `remoteSource.ts`: ETag, 304. `index.ts`: 10-minute feed poll and single-flight discovery refresh. Schema: `provenance`, `addedAt`, `retired`, `claudeCode`, and a Claude id pattern. `RuntimeSessionConfig.claudeModelDeclaration` flows through `ClaudeCodeRuntime` → `AgentRunner.claudeRuntimeOptions()`. `/v1/models` runs only for API-key sign-in. UnifiedViewProvider grew by 27 LOC (existing >1100 debt); the logic lives in `modelCatalog`.

**D4 (same day):**
- Claude Code 2.1.270 → 2.1.281 and SDK 0.3.270 → 0.3.281. This is shell-tier, so the change ships in v1.12.0.
- Opus 5.5 joins the bundled lineup.
- New `anthropicCatalogCheck.ts` plus the `check:anthropic-models` release gate.
- The planned `ritemark-public` publisher was withdrawn before it was applied. |

**Sprint 89 architecture-gate decision memo (2026-07-01, approved by Jarmo):** the Sprint 79 locked decision "Model IDs centralised in `modelConfig.ts`" is evolved — the single authority is now `src/ai/modelCatalog/` (resolver + remote catalog), not a static array. The single-place-to-look spirit is preserved; the mechanism is now dynamic and remotely updatable. Remote-catalog host: `jarmo-productory/ritemark-public`. Trust model v1: HTTPS + strict schema v1 + 512 KB cap + origin allowlist; pinned-key signature deferred to a follow-up issue.

**Sprint 127 addendum to the Sprint 89 memo (2026-09-24, approved by Jarmo):** "live wins" is retired for the static layers. It assumed that the live probe was the existence authority, but for subscription users that probe is the list compiled into the bundled CLI. There are now three separate authorities. Existence is Anthropic's `/v1/models` for the credential in use; for subscription users it is the runtime list plus declared feed rows. Runnability is the runtime, which may run a model before it knows it natively through a canaried `settings.modelPicker` declaration. Presentation is Ritemark's per-row merge of bundled and feed rows. Defaults, curation and tombstones stay human, and the trust model gains client-side id validation; signing stays deferred.

*D4 (2026-09-24, Jarmo):* Anthropic ties new models to a minimum Claude Code version. The existence authority for subscription users is therefore, in practice, the bundled Claude Code, and each release checks it against Anthropic's catalog. The planned automatic feed publisher was withdrawn. Declarations remain for hand-edited feed rows that the bundled Claude Code supports.
