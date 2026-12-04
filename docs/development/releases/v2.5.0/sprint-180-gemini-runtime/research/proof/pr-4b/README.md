# Sprint 180 PR 4b: Gemini's row, notice and Details sheet, in a dev build

Run on 4 December 2026, from about 17:35 Tallinn time, on Jarmo's Mac mini, inside the test-window time he okayed that day. It used this clone's dev build of the pinned VS Code with PR 4b's extension, through `scripts/qa/dev-launch-isolated.sh`:
- a fresh profile and throwaway AI homes;
- the test channel, with `RITEMARK_QA_SHOW_GEMINI=1`, so the row shows before PR 6 places Gemini;
- 1440 × 900.

**Reached for real** (the host's own status, from the real agy):
- `1-not-installed-light.png`: no agy anywhere, so "Needs Google's agent." with Get Google's agent.
- `2-getting-light.png`: Get Google's agent pressed. Google's release list, the download (agy 1.5.24) into this profile's global storage, then Ritemark's checks: hash, Google's signature, handshake.
- `3-ready-light.png`: once installed, the sign-in Jarmo made for E1 reads Ready. This agy advertises logout, so Sign out shows; it was not pressed.
- `4-details-ritemark-copy-light.png`: the Details sheet on Ritemark's own copy, Technical details open (the path is this test profile's temp folder).
- `5-notice-read-light.png`: the sheet's Read the notice: the same words, with one Close.
- `13-details-path-set-light.png`: `ritemark.gemini.agentPath` pointed at an agy of the person's own, then Check again: "Your own, from Settings". Cropped above the path line, which named this Mac's private folders; this repository is public.

**Posted into the page as the host's `gemini:status`**, for states not reached here without signing Jarmo out or failing a download on purpose. The page draws exactly what the host sends, so these are the page's real rendering of those messages; the paths shown are placeholders.
- `6-not-signed-in-light.png`: Not signed in, with Sign in.
- `7-notice-before-sign-in-light.png`: Sign in pressed with the notice not yet accepted. The notice is the gate: "Not now" closed it and nothing reached Google.
- `8-waiting-light.png`: Finish signing in in your browser, with Cancel.
- `9-failed-light.png`: "Sign-in didn't finish." and the host's fixed sentence.
- `10-check-failed-light.png`: Google's agent didn't pass Ritemark's check.
- `11-ready-dark.png` and `12-failed-dark.png`: Ready and Failed in Ritemark Dark.

**Not shown:**
- "Your Google plan doesn't include Gemini here." No real agy text for it is recorded yet (E5), so that case reads as Failed.
- The Update button. agy 1.5.24 is Google's newest, so no update was offered.

**One slip during the run.** A script click meant for Gemini's Sign in hit the first "Sign in" on the page, which is Claude's. It opened Claude's sign-in page in the Mac's browser, and was cancelled in Ritemark within seconds. Nothing was signed in. Later clicks were scoped to Gemini's row.
