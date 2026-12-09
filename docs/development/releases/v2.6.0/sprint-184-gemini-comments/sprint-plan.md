# Sprint 184 · Gemini takes comments

**Planned 6 December 2026 by the Agents team.** Lightweight track: one issue, one PR.<br>
**Release:** v2.6.0. Issue #1213 (major), owner the Agents team, target 2.6.<br>
**Approval:** a small sprint plan, by the Development manager and the Experience lead together (`ritemark-dev/governance/dev-manager.md` §4 rule 2). The spec it builds is the Experience lead's words on #1213 (6 December 2026). **Approved 6 December 2026** by the Experience lead ("ok on the Sprint 184 plan … with no icon on any row in the @ list") and the Development manager ("approved from my side"; review tier Standard).<br>
**Branch:** `sprint-184-gemini-comments`. The PR stays open until 2.5.0 publishes (main is frozen at 5730feac).

## Goal

Gemini is a comment agent like Claude, ChatGPT and OpenCode. Typing @ in a comment offers Gemini, `@gemini` gives the comment to Gemini, and the hints name it.

## Why it is small

- Extension-tier: `webview/src/` and `src/` only, no patch, no shell path.
- It removes nothing and changes no feature flag.
- Nothing new leaves the device. A comment given to Gemini goes the way a task card given to Gemini already goes (`taskBoard/cardTypes.ts` has `gemini` since Sprint 180): the same queue, the same chat and the same readiness check.
- It finishes Gemini's 2.5 support; it opens no new feature area.
- It changes nothing Jarmo decided, and everything on screen has the Experience lead's words.

## What changes

**The webview** (`webview/src/extensions/comment/commentModel.ts`):
- `COMMENT_AGENT_ALIASES` gets `gemini`, in the app's order: `claude`, `codex`, `gemini`, `opencode`. The picker and the Comments menu's groups read this order.
- `ALIAS_TO_AGENT_ID.gemini = 'gemini'`, `ALIAS_LABEL.gemini = 'Gemini'`, `ALIAS_MENTION.gemini = 'gemini'`. The collector's pattern is built from these, so `@gemini` assigns and `@geminix` does not.

**The host** (`src/commentTasks/types.ts`):
- `COMMENT_TASK_ALIASES` and `ALIAS_TO_RUNTIME_ID` get `gemini`. The protocol check and the stored record's decoder are built from that list. `types.test.ts` already fails if the two sides drift.
- Nothing else is runtime-specific on this path. `_checkRuntimeAvailability` reads the one readiness hub, so a signed-out Gemini fails at acceptance with Gemini's own message and recovery. `_commentTaskRuntimeSettings` gives Gemini no model id, as with OpenCode, so Gemini starts on its own default. Task cards already run this way.

**The Experience lead's words** (#1213):
1. `MarginCommentRail.tsx`: "Type @ and choose an AI before sending."
2. `CommentsMenuButton.tsx`, when empty: "No comments are given to an AI yet. Type @ in a comment and choose one: @claude, @chatgpt, @gemini or @opencode."
3. The @ list: Gemini third.
4. `capabilityContext.ts` (the agents' guide) and the code comment in `SlideComments.tsx`: `@gemini` after `@chatgpt`.

## The icon question, answered

No row in the @ list gets an icon, so Gemini's row looks like the other three (the Experience lead, 6 December 2026: point 3 was wrong about the model menu, which shows no runtime logos).

## Tests

- `commentModel` tests: `@gemini` assigns, with a colon, a comma or nothing after it; `@geminix` does not; the picker lists four, Gemini third.
- `types.test.ts`: the host and webview lists match, with Gemini.
- `protocol.test.ts`: a request for `gemini` passes; an unknown alias is still refused.
- `CommentTaskController.routing.test.ts`: a Gemini comment routes to the `gemini` runtime with no model id; a Gemini that isn't ready is refused at acceptance with its own recovery.
- The full test set on GitHub.

## Done means

- Two Light shots, as the Experience lead asked: the @ list with Gemini third, and the empty Comments menu with the new line.
- A real run in a test window: a comment with `@gemini` goes to a Gemini chat. The chat runs in Auto, as every comment task does since #1225. Gemini writes the file without asking. The Development manager: Jarmo's Google sign-in on this Mac (4 December, check E2) is in his home folder, shared with Antigravity, so the window keeps its own profile, extensions and shared-data folders but not an isolated AI home for Gemini. Never sign out in the run. If Gemini can't be reached (quota, region), the PR says so and the routing tests stand in.
- Every finding of the PR's review answered, with a Review record on the PR.
- A line for 2.6's release notes: "You can give a comment to Gemini: type @gemini, as with Claude, ChatGPT and OpenCode."
