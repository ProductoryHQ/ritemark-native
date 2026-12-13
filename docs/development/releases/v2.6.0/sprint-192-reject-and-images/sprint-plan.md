# Sprint 192 · A "no" reads as a no, and Gemini sees pictures

**Planned 13 December 2026 by the Agents team.** Lightweight track: two PRs, one per issue group, so neither holds the other.<br>
**Release:** v2.6.0. The 2.6 RC is cut on Fri 18 Dec, so both PRs land on `main` by Thu 17 Dec. If #1233's live check (PR 2) isn't done by the evening of Wed 16 Dec, PR 2 moves to 2.7 whole, never half landed, and the Agents team tells the Chief of Staff that evening.<br>
**Issues:** #1230, with #1229 closed as its duplicate (PR 1), and #1233 (PR 2). All three are in the v2.6.0 milestone. The Development manager gave #1230 to the Agents team on 13 Dec, and Team A drops it from Sprint 190.<br>
**Approval:** a small sprint plan, approved by the Development manager (`ritemark-dev/governance/dev-manager.md` §4), with the Experience lead on the two wordings below. Not yet approved.<br>
**Branch:** `sprint-192-reject-and-images` for this plan. PR 1 is built on `sprint-192-pr1`, and PR 2 on `sprint-192-pr2`.

## Goal

1. When the person presses Reject, the action row says they said no. It doesn't say the folder or file is missing, and it doesn't suggest a fix.
2. A screenshot pasted or attached in the composer reaches Gemini as a picture, and reaches OpenCode as a picture wherever its model takes pictures.

## Why it is small

- Extension-tier only: `src/runtime/`, `src/acp/`, `src/agent/`, `src/codex/`, `webview/src/components/ai-sidebar/`. No patch, no shell path, no new dependency.
- Nothing is removed, and no feature flag changes.
- Nothing new leaves the computer. PR 2 sends a picture the person pasted to the AI they chose for that turn, the same way it already goes to Claude and ChatGPT.

## PR 1 · Reject reads as declined (#1230, #1229)

**What happens today.** With Gemini in Asks first, the person rejects `ls -la "CONTENT/articles"`. The row then says "Couldn't look in articles · check that the folder exists and you can open it" (proof: #1227's run, `2-reject-ended.png` at 2a45287d). A step knows only `completed` or `failed` (`src/runtime/toolStep.ts:10`). The rejected call comes back from the agent as a failed tool, so `stepLabel.ts:70–71` shows a failure and a fix to try.

**The change.**
- `ToolStep.status` gains `'declined'`. The approval gate already knows which tool call the person said no to. Each runtime marks that call's step declined when its result arrives, whatever error text the agent returns:
  - ACP (Gemini, OpenCode): `toolCall.toolCallId` in the permission request; a reject comes out as `reject_once`/`reject_always`, or `cancelled` (`AcpRuntime.ts:1009–1022`).
  - Claude Code: the tool-use id that `canUseTool` denied (`AgentRunner.ts`).
  - Codex: the approval item's call id (`codexApproval.ts`).
  - A file write the person rejects through the ACP file proxy (`acpFsProxy.ts:128`) is declined too.
- `stepLabel.ts`: a declined step has a neutral label, no warning mark, no fix note, and no "Try the request again". A failure that follows a declined step stays as it is today.
- **Wording, for the Experience lead to pick:** the two issues suggest "You said no" (#1229) and "You declined: look in articles" (#1230). The Agents team proposes "You said no · look in articles", with the same verb phrase for a command ("You said no · run a command") and a file ("You said no · change notes.md"). If the Experience lead writes another line, the build uses it unchanged.
- The row is the same for all four AIs, because the gate is one (CLAUDE.md, Unified approval gate).

**Tests.** For each of the four runtimes, a rejected call becomes a declined step, and an approved call that then fails stays failed. `stepLabel`: declined has no warning and no note. A declined step followed by a successful retry of the same call reads as done.

## PR 2 · Pictures for Gemini and OpenCode (#1233)

**What happens today.** The composer's paste returns at once for every AI except Claude and ChatGPT (`ChatInput.tsx:1004`). An attached image never reaches an ACP agent as a picture: `buildAcpPromptText` turns every attachment into a text block (`AcpRuntime.ts:122–143`), and the turn says "converted to text" (`:293–294`).

**The change.**
- **Runtime.** An ACP agent's `initialize` answer says whether it takes pictures (`agentCapabilities.promptCapabilities.image`). When it does, each image attachment goes into the prompt as an ACP `image` content block (`data`, `mimeType`) next to the text, and only text attachments stay text. When it doesn't, today's path and note stay.
- **Host to composer.** That flag joins the AI's entry the composer already gets (`agent:bootstrap`, `src/views/agentSidebarProtocol.ts`), as `takesImages`.
- **Composer.** Paste and attach work for any AI whose `takesImages` is true. The image limits are the ones Claude and ChatGPT already use.
- **Before the agent has started once,** the flag isn't known yet. The composer then accepts the picture. If the agent turns out not to take pictures, the turn shows today's note, so nothing is lost silently.
- **Question for the Experience lead:** that note today reads "Note: 1 image attachment(s) converted to text (… does not take pictures in Ritemark in this version)". After this PR it is true only for a model that can't see pictures. The Agents team proposes "Gemini can't see pictures with this model, so the picture went as its file name". Keep or rewrite.

**Tests.** `buildAcpPromptText` with and without the capability (an image block versus today's text). The composer gate with `takesImages` true, false and unknown. The protocol carries the flag.

**Live check.** Gemini through `agy` in a test window on Jarmo's own sign-in, as in #1227's run (there are no Gemini test keys). Paste a screenshot of a short line of text, ask what it says, and the answer quotes the line. OpenCode: run the same check with a model that takes pictures and needs no key, if OpenCode offers one; otherwise the unit tests cover it, and the PR says so.

## Review

Standard tier for both PRs, under `REVIEW.md`. Every finding is answered, and each PR gets a Review record.

## Done means

- PR 1: the #1227 scene again, Gemini in Asks first, Reject on a folder listing: the row reads declined with no fix note. A shot, Light and Dark.
- PR 2: the live Gemini check above, with a shot of the answer that quotes the picture. Usernames and temp paths are covered in shots, because the repo is public.
- `#1229` is closed as a duplicate of `#1230`, and both issues close when PR 1 merges. `#1233` closes when PR 2 merges.
- Lines for 2.6's release notes: "When you say no to something an AI asks to do, Ritemark now says you said no, not that something went wrong." "You can paste a screenshot for Gemini, and for OpenCode when its model sees pictures."
