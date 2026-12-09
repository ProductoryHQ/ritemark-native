# Sprint 185 · Send a comment at once

**Planned 6 December 2026 by the Agents team.** Lightweight track: one PR.<br>
**Release:** v2.6.0, unless Jarmo places it otherwise (asked 6 December).<br>
**Request:** Jarmo, 6 December 2026, on the comment composer while the "Claude" pill shows: "lisa nupurea alla veel üks pisike checkbox -> Send to Claude/Chatgpt immediately jne siis ei pea ma nö uuesti avama ja send vajutama. Vajadusel saab uncheckida (siis ka uue kommentaari lisamisel on unchecked)".<br>
**Spec:** the Experience lead's "Send at once", ritemark-dev `product/design/experience/experiences/comments/README.md` (0a82ac7).<br>
**Approval:** a small sprint plan, by the Development manager and the Experience lead together (`ritemark-dev/governance/dev-manager.md` §4 rule 2). **Approved 6 December 2026** by the Experience lead ("ok on the Sprint 185 plan … with your reading") and the Development manager ("approved from my side"; review tier Standard).<br>
**Branch:** `sprint-185-send-at-once`. The PR stays open until 2.5.0 publishes.

## Goal

Writing a comment to an AI and sending it is one press. Under Cancel / Comment, a ticked "Send to Claude now" makes Comment save the note and send it, so the person doesn't open the note again to press Send.

## Why it is small

- Extension-tier: `webview/src/` and `src/ritemarkEditor.ts`, no patch, no shell path.
- It removes nothing and changes no feature flag. Send on a saved note and the menu's "Send assigned comments to AI" stay as they are.
- Nothing new leaves the device: the note goes where Send already sends it, and only when the person presses Comment with the box ticked. No new count.
- It serves comments to AIs, an existing area. It builds what Jarmo asked for, and the Experience lead's spec covers every new thing on screen.

## What the person sees (the spec)

- While the comment names an AI, a checkbox line under Cancel / Comment, at its left edge: "Send to Claude now". The name follows the @; with two AIs the first one counts, as the pill does. 12 px, muted.
- Ticked by default. Comment saves and sends in one press, with Send's own live status, failure card and Retry.
- The button stays "Comment".
- The choice is remembered: one for every AI, on this computer, across windows and projects. After an untick, the next comment opens unticked.
- The same in slide comments.

## What changes

**The composer** (`MarginCommentRail.tsx`, `ComposeBubble`): the checkbox line, shown only while `detectAgentAlias` finds an AI, labelled from `ALIAS_LABEL`. `onSave` carries whether to send.

**One press** (the rail and `SlideComments.tsx`): after the note is applied, the same `sendCommentTask` that Send uses runs for that comment, so the status, the failure card and Retry are Send's own. The send waits until the host has the saved note. The host refuses a comment it can't find yet ("The document is still saving"), and an immediate send must not show that. The build picks the way: the editor's own save acknowledgement, or a short bounded retry of `document-not-synced` only. Tests cover it.

**The remembered choice** (host): `ritemark.comments.sendAtOnce` in the extension's `globalState`, true until the person unticks. The editor's `load` message carries it. An untick or tick sends one message to the host, which stores it and tells the other open editors in the same window. A second window keeps its own editors and re-reads the choice when one of its tabs' view state changes, such as when the tab is shown (`ritemarkEditor.ts:875`).

**Editing a saved note** (the Experience lead, 6 December 2026). The box also shows when editing a note that was never sent. When editing a note whose task has already run, the box doesn't show at all, so it never promises a send that won't happen; Send stays the way to run it again.

## The Development manager's build notes

1. The wait for the saved note uses the editor's own save acknowledgement, not a retry where it can. A retry stays bounded and retries only `document-not-synced`; when it runs out, Send's failure card with Retry shows, never a silent drop. A test covers running out.
2. One press sends exactly once: a double Comment press, or a comment that already has a running task, never sends twice. A test presses twice fast.
3. The checkbox is the shadcn checkbox if the webview has one, otherwise the existing pattern; one line, with a tooltip saying what it does.

## Tests

- The composer: the line shows only with an AI named and never on a note whose task has run, names the first AI, and follows a changed @. Ticked by default; an untick reaches the host.
- One press: Comment with the box ticked saves, then sends once; unticked, it only saves. A save not yet on the host never shows "still saving" for an immediate send.
- The host: the choice defaults to true, is stored on change, rides in `load`, and reaches the other open editors.
- Slide comments: the same box and the same one press.
- The full test set on GitHub.

## Done means

- The Experience lead's check, Light and Dark: "@claude" typed with the box ticked and unticked; the note showing Sending right after Comment; a new comment after an untick, still unticked.
- The send in the check goes to a test window's placeholder AI. No real message is sent, and a refusal ("needs you to sign in") is enough to show the one press reached Send.
- Every finding of the PR's review answered, with a Review record on the PR.
- A line for 2.6's release notes: "When a comment names an AI, Comment can send it at once: leave "Send to Claude now" ticked. Untick it, and Ritemark remembers."
