# Sprint 186: Roles, first slice: give a card to a role that reads its notes first

Track: SDD (auto-detected: more than three user-facing requirements; a flow across the rail webview, the task board, the extension host, four AI runtimes and the project folder; edge cases around role names as folder names and who reads what). Override with: "use plain full track".
Release: v2.6.0 (delivery 2 of the agents roadmap, first slice)
Release tier: extension (see "What would break the extension tier" below)
Owner: Agents team
Branch: sprint-186-roles (plan documents only; no code before Jarmo's yes)
Status: DRAFT. Development manager OK on 9 December 2026 (answers under Open questions); Experience lead OK on 9 December 2026 with four additions (in spec R6 and R7). Awaiting Jarmo's yes (sprint start is his). Number 186 assigned by the Development manager. No v2.6.0 release plan exists in this clone yet; a tracker row goes in when the Development manager writes it.

## SDD Artifacts

- [spec.md](spec.md): behaviour contract (source of truth)
- [scenarios.md](scenarios.md): BDD examples, which become the manual QA matrix
- [technical-plan.md](technical-plan.md): architecture and the PR slicing
- [tasks.md](tasks.md): implementation tracker
- [sprint-plan.md](sprint-plan.md): this file, intent and status

Inputs (ritemark-dev, read only): `product/design/experience/experiences/rail/README.md` (Jarmo picked option B, 9 December), `.../roles/README.md`, `.../reach/README.md`, `agents-team/roadmap.md` (delivery 2), issue #1241 (Jarmo, 8 December: "Kõik 4, .agents/skills"). Sprint 180's plan is the format model.

## Goal

A person makes a role from a starter, gives it a card or an @ in chat, and the role reads its own notes first, on the AI it runs on, with its face in the right rail so they always know who they are talking to.

## Linked Issues

- #1241 (what each AI can use): this sprint does its steps 1 and 3 for the cheap part; project connectors (step 4) and the switch note (step 2) are 2.7.

## MVP Scope

One slice, in six PRs (detail in technical-plan.md):

1. `.agents/skills` reaches Claude (the open question, with a live check first), and Documents hides `.agents/`.
2. Role files: read, write, starters, and a role turn that puts `role.md` and the notes first.
3. The rail's Team section, the conversation head, the role's card, the + menu, the bundled faces.
4. Give to on the task card and @Writer in chat.
5. The / list and the Reach table under Settings › AI (the cheap part).
6. The left place's new shape, architecture doc, release docs.

## Out (2.7)

"Writes first" messages and their switch (no switch shown in 186); a red badge for a question without a card; own picture as a face (unless there is room); Scheduled; the switch-AI note; project connectors; reading Codex's and agy's own config files; notes proposals after signing; booked steps; roles in the comment @ (in only if 2.6's comment @gemini path is in main when 186 starts, else 2.7).

## What would break the extension tier

The sprint is extension-tier as planned: only `out/**/*.js`, `media/webview.js` and `package.json`. It stops being extension-tier, and Jarmo is told before it goes on, if any of these turns out true:

- Passing `.agents/skills` to Claude needs a newer Claude Agent SDK. The SDK is an esbuild external in `node_modules`, so a new version ships only with a shell release (PR 1 finds out first).
- The faces are loose SVG files under `extensions/ritemark/` (media, icons). An extension release does not deliver them. The plan inlines them into the webview bundle.
- The left place's rename or the rail frame needs a change in `patches/` (patches 002, 018, 019 own the frame; the AI sidebar itself is a webview, so none is planned).
- A new npm dependency that must be an esbuild external (a front matter parser is written small, in-house, or bundled).
- Any file outside `out/**/*.js`, `media/webview.js`, `package.json` that users need (for example a starter pack on disk): starters are code constants, not files.

## Success Criteria

- [ ] A person makes Writer from the starter, and `.agents/roles/writer/role.md` exists with the agreed fields (R1, R2).
- [ ] A role turn on any of the four AIs reads `role.md` and `notes.md` first, on the role's Runs on AI, and the steps show "read its notes" and the skill used (R3).
- [ ] The same project skill works on Claude, ChatGPT, OpenCode and Gemini, shown by a live probe-skill run in each, before the build (R5).
- [ ] The rail has the Team section with faces, status dot, approval badge and ring; no face appears without its name nearby (R6).
- [ ] The conversation head shows face, name and "AI · model · serves whom"; a new role conversation opens with the card (R7).
- [ ] A card given to a role, and @Writer in chat, run that role (R8).
- [ ] The / list and the Reach table show where each thing comes from; Codex and agy say "Manage in ...", with no list (R9).
- [ ] Faces are bundled, never fetched at run time (R10).
- [ ] Documents hides `.agents/` (R11).
- [ ] Nothing is stubbed, nothing existing is removed; "Never" is described as an instruction, not a lock (R4).
- [ ] `docs/development/architecture.md` is updated.

## Product Decisions

- **2026-12-08, Jarmo (issue 1241):** all four reach steps; the project's skills folder is `.agents/skills`.
- **2026-12-09, Jarmo:** option B for the rail, the team on top of the right rail; faces are line drawings (Notionists by Zoish, CC0); a role writes first in a reasonable amount (pending Jarmo's call, proposed for 2.7).
- **2026-12-08/09, Agents team with the Experience lead:** the agreed scope for 186 (sprint-plan "MVP Scope" and "Out").
- **For Jarmo, one call:** the left place's name once roles leave it. The Experience lead recommends "Toolbox" (holding Skills, Connectors and later Scheduled; "Skills" would read twice); the Development manager agrees "Team" no longer fits there.

## Approval

- [ ] The Development manager's OK
- [ ] The Experience lead's OK
- [ ] Jarmo's yes (sprint start is his)
