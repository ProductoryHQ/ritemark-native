# #1233 live check: a picture reaches Gemini as a picture (13 December 2026)

Jarmo's yes, through the Chief of Staff: "jah, mõlemale". It covers one run on his existing Gemini (agy) sign-in. No sign-in or sign-out was done, and no token was read.

Code at PR #1282's head `711ce09c`. Google's agent 1.5.27, the signed binary (Team ID `EQHXZ8M8AV`), found and checked the way Ritemark does it: Google's signature, then `initialize`. `agy-image-live.ts` drives the PR's own `AcpManager`, Gemini's profile, `picturesAccepted` and `buildAcpPromptText`, with the picture `picture-sent.png`. Run from `extensions/ritemark`: `npx tsx <this folder>/agy-image-live.ts <agy> <png>`.

```
agy accepted 1.5.27
agy says it takes pictures: true | Ritemark sends them to Gemini: true
image blocks: 1 | name-only: 0 | base64 in text: false
answer in 3654 ms: "Northwind replied on Friday"
```

**Not covered by this run: pasting in the window.** A test window on the same build didn't get past the first-run screen, which showed Gemini as "Not installed" even with `ritemark.gemini.agentPath` set to the same signed binary and Re-check pressed. Homebrew's `agy` on PATH is a bash wrapper with no Google signature, so Ritemark rightly refuses it. Why the setting didn't count in the window is not known yet. Paste itself is the same code path as the picker and drop, which already gave every AI pictures before this PR.
