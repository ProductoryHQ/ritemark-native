# ACP SDK 1.4.0 → 2.x: what the move would take

Sprint 198 PR 1 (#1384, for issue #1308), 18 December 2026. Assessment only: no code changed. Ritemark pins `@agentclientprotocol/sdk` 1.4.0; npm `latest` is 2.15.0 (11 December). Sources: the SDK's GitHub release notes v1.5.0–v2.15.0 and its `MIGRATION_STABLE_UNSTABLE.md` (agentclientprotocol/typescript-sdk), read against `extensions/ritemark/src/acp/` and `src/gemini/` on `origin/main` 29541c52e.

## The breaking changes in 2.x

2.0.0 (19 October) removes the legacy API: `ClientSideConnection`, `AgentSideConnection`, the `Client` and `Agent` interfaces, and the named outbound methods such as `newSession()`, `prompt()` and `cancel()`. A client is now built as `client().onRequest(...).onNotification(...).connect(...)`, and it calls the agent with `request(methods.agent.session.new, params)` on the peer context. This applies to every integration, stable-only or not.

2.0.0 also splits stable from unstable features. The default import carries only the stable schema; unstable v1 features need `@agentclientprotocol/sdk/unstable`. The guide warns that the split reaches fields on stable types, and that the stable parser can strip unstable fields from a message. Among the unstable ones it lists `configOptions` on `session/new` and `session/resume`, `session/options`, and turn `usage` on prompt responses. The unversioned JSON schema export is gone, and the SDK now enforces a Zod floor (Ritemark has `zod` ^4).

The wire protocol does not change: SDK 2.0 keeps ACP v1 as the default, and the method names on the wire are the same. Later 2.x releases are additive for a v1 client (`RequestError.sessionNotFound` in 2.1.0, MCP-over-ACP under `/unstable`, v2-draft fixes). Nothing in 2.1–2.15 is marked breaking.

## What it hits in Ritemark

`src/acp/acpClient.ts` is built on the removed API. It constructs `new acp.ClientSideConnection(() => this.buildClientHandler(), stream)`, returns a `Client` object from `buildClientHandler()`, and calls `connection.newSession`, `resumeSession`, `prompt`, `setSessionConfigOption` and `cancel`. All of it moves to the app API: the file's connection layer is a rewrite, not a rename.

`session/request_permission`, the only gate before an OpenCode or Gemini write, is bound in `buildClientHandler()` today. Under 2.x it becomes an `onRequest` handler for `methods.client.session.request_permission`. The logic behind it (`acpManager.withApproval`, `geminiPermission.ts`, the board-tool fast-allow in `AcpRuntime.ts` that #1378 added) need not change, but the binding of the security gate does, so the move needs the High-tier security review and `AcpRuntime.test.ts` Test 6e again. The fs handlers' refusal (`RequestError.methodNotFound`) carries over.

Session handling depends on `configOptions`. `acpManager.ts` reads them from `session/new` and `session/resume` to pin the required mode (`pinRequiredMode`), to list OpenCode's models and to read the thought level. Under the stable entrypoint those fields are unstable and could be stripped, so Ritemark would have to import from `/unstable` everywhere, as the guide asks, and check what it advertises in `initialize`. A TypeScript build passing would not prove this; the guide says so itself.

Types: `src/gemini/agyBinary.ts`, `geminiAuth.ts` and `geminiPermission.ts`, and `src/acp/acpProfile.ts`, `acpFsProxy.ts`, `acpManager.ts` and `AcpRuntime.ts` import SDK types (`InitializeResponse`, `NewSessionResponse`, `RequestPermissionRequest` and others). They would all move to the chosen entrypoint together.

Gemini (agy) and OpenCode over ACP: both agents keep speaking ACP v1 over stdio, so nothing changes on their side. The risk is all in Ritemark's client, and it is shared: one rewrite of `acpClient.ts` changes both runtimes at once. Both then need a live turn, approval allow and deny, cancel and resume checked again. OpenCode's live gate runs keyless with a free model; Gemini needs a signed-in account, so Jarmo would check it in the RC.

The SDK is an esbuild external (`esbuild.config.mjs`), so the bump is shell-tier: it reaches users only with a shell release.

## Recommendation

Not contained: the bump rewrites the ACP connection layer, rebinds the permission gate and needs the `/unstable` entrypoint for `configOptions`, across both Gemini and OpenCode. Move it to the 2.8 roadmap row as its own sprint, with the High-tier security review and the live allow/deny/cancel/resume checks for both agents, rather than into 2.7's small-things sprint. 1.4.0 keeps working: the agents' wire protocol is unchanged.
