# Sprint 185: one press of Comment sends, before and after

The High-tier proof asked for in review round 1 of PR #1219: the fault first, then the fix, measured. Taken 9 December 2026 on the Mac mini, in dev windows started by `scripts/qa/dev-launch-isolated.sh` (a new profile, throwaway AI homes, so no AI is signed in). The document was a three-line `plan.md`. Each comment was made the way a person makes one: a double-click on a word, the selection's Comment button, "@claude …" typed into the composer, then one mouse press on the composer's Comment button, all sent as real input through CDP.

**Before** is `origin/main` at `790452ea1`, its webview and extension bundles rebuilt in the same worktree. **After** is the branch at `33f3d7863` (the round 1 nit fixes), rebuilt the same way.

## Screenshots

| File | What it shows |
| --- | --- |
| `before-main-after-one-press.png` | Main, after one press of Comment: the note is saved and its marker shows, and nothing is sent. |
| `before-main-second-press-needed.png` | Main, the same note opened: the card still offers "Send to Claude", the second press the person has to make. |
| `after-branch-composer-ticked.png` | The branch, before the press: "Send to Claude now" shows under the composer, ticked by default. |
| `after-branch-one-press-sent.png` | The branch, 3 s after that one press: the card shows the host's answer to the send, "Claude is signed out. Sign in and try again.", with Sign in and Send to Claude (Retry). Only the host gives that answer, so the request reached it. |

## Measurements

A watch installed in the editor webview recorded the Comment press (a capture-phase click listener) and the first time after it that the card showed "Sending" (the send started) and the host's "signed out" answer (the request went to the host and came back). Times are from the press, in milliseconds. Each run was read 3 s after the press.

| Run | Before: Sending | Before: host answer | After: Sending | After: host answer |
| --- | --- | --- | --- | --- |
| 1 | not watched; the screenshots show none | not watched; the screenshots show none | 14.7 | 23.7 |
| 2 | none in 3 s | none in 3 s | 3.6 | 23.9 |
| 3 | none in 3 s | none in 3 s | 3.5 | 19.0 |
| 4 | none in 3 s | none in 3 s | 3.3 | 21.7 |
| 5 | | | 3.3 | 21.5 |

Before (main, 4 comments, the last 3 watched): one press of Comment never sent; each note waited for a second press on Send. After (the branch, 5 comments): every single press sent, the send started within 15 ms (3–4 ms after the first), and the host's answer was on the card in 19–24 ms, median 21.7 ms. That time includes the wait for the host to have the note's edit (`documentSettled.ts`), which in these runs never came near its 8 s limit.

The first run in the window was slower to show "Sending" (14.7 ms); its cause was not looked into. Its host answer came within the same range as the others.

## What this does not show

A signed-in AI running the task: the isolated homes have no sign-in, the refusal the Experience lead accepted as proof of a send in this sprint's earlier check (`README.md`). The typing-after-Comment case of nit 2 is proved by the unit test in `webview/src/components/comment/sendAtOnce.test.ts` ("the starting sequence accepted while typing goes on"), not in a window.
