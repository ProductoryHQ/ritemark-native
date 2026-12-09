# Sprint 185: send a comment at once, proof

The Experience lead's check for "Send at once". The window was a dev build of this branch, in a new throwaway profile, with no AI signed in. Presses are real mouse clicks. The comment starts from the selection's Comment button. Dark is the `ritemark-dark` theme. Taken 6 December 2026.

| Step | Light | Dark |
| --- | --- | --- |
| "@claude" typed: the line shows, ticked by default | `light-ticked` | `dark-ticked` |
| The box unticked by a click | `light-unticked` | `dark-unticked` |
| Comment pressed unticked: the note saved, nothing sent; then a new comment opens still unticked | `light-new-after-untick` | `dark-new-after-untick` |
| Ticked again, Comment pressed: the card stays open and shows the host's answer | `light-after-send` | `dark-after-send` |

**Sending right after Comment.** No AI is signed in, so the host refuses the task at acceptance in milliseconds, too fast to catch in a screenshot. Instead, a watch on the card recorded each state it showed after the press (Dark run):

1. The composer: "Comment / Claude / Cancel / Comment / Send to Claude now"
2. "Sending task…"
3. "@claude add a break after the exercises / Sending task… / Sending…"
4. "Claude is signed out. Sign in and try again. / → New conversation / Sign in / Send to Claude"

The press reached Send: the same request, the same live status and the same failure card with its recovery. The Experience lead accepted a sign-in refusal as the proof.

**Remembered.** The new comment after an untick opened unticked in both runs. Each run started in a new profile, where the box starts ticked.
