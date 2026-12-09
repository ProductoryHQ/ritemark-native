# 2.5 blocker #1227: Gemini waits forever after Approve

Small plan (lightweight track). Agents team. Issue: https://github.com/ProductoryHQ/ritemark-native/issues/1227

## What happens

Gemini asks before a command or a file read. After Approve the chat shows "Working" forever, with no result and no error. Stop is the only way out.

## Why

The answer on the approval card never reached Gemini. Gemini and OpenCode both run on ACP, so their requests share ids that start with "acp-". The sidebar sent every "acp-" answer with the agentId `opencode` (`webview/src/components/ai-sidebar/store.ts`, `handleCodexApproval`). The host looks the session up by that agentId (`UnifiedViewProvider` `agent-approve` → `_findRuntimeSession`). A Gemini chat has no OpenCode session, so the answer was dropped, and Gemini kept waiting for it. Reject was dropped the same way.

## The fix

The sidebar sends the answer with the agentId of the turn that asked: `gemini` for a Gemini turn, `opencode` for OpenCode as before. If that turn is no longer in the list (after a reload), the chat's own runtime decides. ChatGPT and Claude are unchanged.

## Why the Gemini checks missed it (Jarmo: "kas te ise testisite üldse?")

- The runtime tests answer the card by calling the Gemini session directly, so they never went through the sidebar's message, where the wrong name was.
- The live runs with agy (Sprint 180, E3 and the confinement run) answered agy's asks from the test harness, not from the app's Approve button.
- In the app, Gemini was checked for the card's look and for Auto, never for a press on Approve. Scenario "after Approve the file changes" was written in Sprint 180 but needed a Gemini sign-in, and it wasn't run in the app or put on the RC list by name.

What changes: the new test goes through the sidebar's own Approve and checks that the message names Gemini. The RC list gets "Gemini in Asks first: Approve a command, and the answer comes".

## Tests

`webview/src/components/ai-sidebar/acpApprovalRoute.test.ts` (new, in `npm test`): Approve and Reject on a Gemini turn go to `gemini`; OpenCode and ChatGPT are unchanged. It fails without the fix.

## Proof

The test above. The live check is Jarmo's at the RC, since Gemini needs his Google sign-in.

## Release

Webview code only; it rides in the next 2.5 RC with #1225. Branch `issue-1227-gemini-approve` from main.

## Approvals

- Development manager: OK, 6 December 2026 (nit taken: the fallback is the chat's own runtime)
- Experience lead: OK, 6 December 2026 (nothing for design: no words or looks change)
