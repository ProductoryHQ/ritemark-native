# #1190: a starting point wraps, never cut with "…"

The Experience lead's rule (4 December 2026): a starting point wraps to a second line and never ends in a "…" it didn't write. Seen in #1188's shots at about 220 px: "Plan a first document with …".

The window was a dev build of this branch in the test channel, on an empty project, so the points are the ready request's "This project is for…" (its own "…") and "Plan a first document with me". The AI sheet's width was set by dragging its edge.

| Width (webview) | Light | Dark | Read from the page |
| --- | --- | --- | --- |
| 299 px | `light-299` | `dark-299` | both points on one line |
| 220 px | `light-220` | `dark-220` | "Plan a first document with me" on two lines, nothing cut |

At 392 and 240 px: one line at 392; two lines for "Plan a first document with me" at 240. No point was cut at any width (its text no wider than its box).
