# 2.5 blocker #1225: in Auto, Gemini works without asking

Small plan (lightweight track). Agents team. Issue: https://github.com/ProductoryHQ/ritemark-native/issues/1225

## Why

With Gemini set to Auto, Gemini still stops for approval before every command, such as `ls -la "CONTENT/articles"`, and the card says "Shell command · Manual mode". Jarmo, 6 December 2026: "2.5 ja Auto tähendab, et ei pea approveima - ehk siis All in project". This replaces his 4 December "commands always ask" for Gemini. It goes into 2.5 as a blocker (one more RC).

## What changes

1. **Auto lets Gemini work without asking.** In Auto, every call the project gate doesn't refuse is allowed, commands included, the same as Claude and ChatGPT in Auto. Today `geminiPermissionRule` (`src/gemini/geminiPermission.ts`) answers `ask` for every command, and `AcpRuntime` (`src/acp/AcpRuntime.ts:911`) lets that win over Auto. After the change the rule is told the chat's mode, and in Auto it answers `ask` for nothing. Calls the gate can't vouch for (a change that names no path, or a kind agy adds later) are allowed too, since Jarmo's word is that Auto never asks.
2. **Paths outside the project are still refused** wherever the gate can see them, in every mode. That check runs first and does not change.
3. **Asks first and Plans first keep asking** exactly as today, commands included.
4. **The approval card shows the chat's real mode.** Today it says "Manual mode" whatever the mode (`webview/src/components/ai-sidebar/CodexView.tsx:449`). New words (the Experience lead, 6 December): "Command · Asks first" and "File change · Asks first". "Shell command" becomes "Command", and "Manual" never shows. The card applies to every AI.
5. **Gemini's Auto line stays** "Gemini works without asking. You review what it did.": with this change it is true.

## Outside Asks first (the Experience lead's answer, 6 December)

A card can still show outside Asks first: ChatGPT's own approval setting can ask in Auto, and a card can show in Plans first. There the line is only "Command" or "File change". The mode shows only when it is the reason for asking, as "· Asks first": "Command · Auto" on a card that is asking reads as a contradiction.

## Risk (Jarmo accepted it)

A command's own paths can't be checked, so in Auto a Gemini command can reach outside the project until the OS sandbox comes, the same as the other AIs today. Reading outside the project with Gemini's own read tool is still refused.

## Not in this fix

The OS sandbox for all three AIs, and parsing commands (easy to fool, `ls; rm …`).

## Tests (affected only)

- `geminiPermission.test.ts`: in Auto a command is allowed; an outside path is still refused in Auto; in Asks first a command still gets the card with its command line and folder; a no-path change asks in Asks first and passes in Auto.
- The ACP runtime's permission test: the rule gets the chat's mode; Auto with a command gives no card.
- The card's words: one test for each mode, and "Manual" never shows.
- `GeminiRuntime.live.ts` passes the mode too; it runs only by hand with a signed-in Gemini.

## Proof

A Light shot of the card in Asks first, and one in Auto showing "Command" alone, in a test window (throwaway profile, no AI signed in, the approval from a stand-in agent). Auto letting a command through is shown by the runtime tests. A live Gemini run needs Jarmo's Google sign-in, so it is his RC check: in Auto, ask Gemini to list a folder, and no card appears.

## Release

Extension code only, but it rides in the next 2.5 RC. The branch is `issue-1225-gemini-auto` from main (`4d4eca9a`). The Development manager opens main for it, as for #1217 and #1218.

## Approvals

- Development manager: OK, 6 December 2026 (an unknown kind passes in Auto too: with commands running freely it adds no risk)
- Experience lead: OK, 6 December 2026, with the answer above
