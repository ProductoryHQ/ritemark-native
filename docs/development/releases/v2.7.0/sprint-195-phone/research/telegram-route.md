# Sprint 195, "Write to your role from your phone": Telegram route check

Research only, 16 December 2026. It checks the route in ritemark-dev `product/design/experience/experiences/phone/README.md` (ea4d22b), section "For the Development manager": QR log-in, then BotFather driven by the app, then log out, then the app polls `getUpdates` itself.

## Recommendation: go with conditions

No Telegram term forbids the route. Driving BotFather from a user session is neither named nor banned anywhere, and people have done it before. The route does bind Ritemark to the API Terms of Service, which bring several duties (listed under (a)). It also has two technical weak spots:

1. It works by reading BotFather's chat replies, and BotFather can change its wording or move features into its Mini App, as it already has for some settings.
2. A person with a Telegram cloud password (2FA) has to type that password into Ritemark during the QR log-in.

The conditions:

1. **Build the paste-a-token path anyway, as the base.** It is the fallback when the automatic route fails, the path for people with 2FA who won't type their password, and the recovery path if BotFather changes. The QR route sits on top of it.
2. **Register Ritemark's own api_id** at my.telegram.org. The terms allow one per phone number, so it belongs to the account Jarmo chooses.
3. **Show a consent screen before the session acts.** It names exactly what will happen ("Ritemark will message @BotFather for you to make @name_bot, then sign out"). The API terms forbid actions taken for the user without their knowledge and consent.
4. **Say plainly that Ritemark uses the Telegram API**, in the in-app intro and in store and site copy. Never put "Telegram" in the app name and never use its logo.
5. **Restrict the bot in the app itself.** An ordinary bot cannot be limited to one user, so the app drops every update whose `from.id` is not the owner's. It also turns groups off with `setMySettings(can_join_groups=false)`.
6. **Have a privacy policy for the bot.** Either set one in BotFather or accept Telegram's Standard Policy, and tell the person how their messages are used (they go to their own AI agent).
7. **Log out with `auth.logOut`** and write the session to no file.

## (a) Terms

**API Terms of Service** (core.telegram.org/api/terms). They apply to every app that uses an api_id. They don't define "third-party client", but any app that logs a user in over MTProto is bound by them; the api_id page says "all third-party client apps must comply with the API Terms of Service". The duties:

- 1.1: guard user privacy and follow the Security Guidelines.
- 1.4: no actions for the user without their knowledge and consent: "making actions on behalf of the user without the user's knowledge and consent". Sending `/newbot` is such an action, hence condition 3.
- 1.5: no using Telegram data to train or deploy AI. Our MTProto session reads only BotFather's reply and passes nothing to an AI, so it stays clear. The text the person sends to the bot falls under the Bot Platform terms (below), which allow data the user submits on purpose.
- 2.1: "You must obtain your own api_id for your application."
- 2.2: say prominently, in the store description and any in-app intro, that the app uses the Telegram API.
- 2.3: no "Telegram" in the app's name.
- 2.4: no Telegram logo.
- 3.x: list every way the app makes money. Ritemark is free, so there is nothing to list.
- 4.2: a reported violation must be fixed within 10 days, or Telegram cuts API access.

**Obtaining an api_id** (core.telegram.org/api/obtaining_api_id):

- One api_id per phone number.
- Accounts that log in through unofficial clients are "automatically put under observation". Flooding or spamming means a permanent ban.
- The sample api_id is rate-limited for real users (`API_ID_PUBLISHED_FLOOD`), so we need our own.
- The api_hash will sit in a public repo. Open-source clients ship it the same way, and no rule on the page forbids it.

**Bot Platform terms** (telegram.org/tos/bot-developers):

- 4: the bot needs an easily reachable privacy policy. If it doesn't set one in @BotFather, the Standard Policy applies.
- 4.2: delete user data when it is no longer needed.
- 4.3: data the user submits directly to the bot may be used once they have been told how and have given "individual, explicit, active and revocable consent". Building datasets or AI products from Telegram data is always prohibited.
- 4.4: encrypt data at rest, with the key stored separately. The bot token should therefore live in the Keychain or Windows DPAPI, not in plain settings.
- 4.5: credentials are confidential.
- 5.2(f) bans running a bot "by proxy" on Bot API credentials supplied by other users, but only "in an attempt to circumvent bans or content moderation". It does not stop a person's own bot running on their own Mac with their own token.
- 6.3: each bot is tied to the account that owns it, which here is the person's.

**Automating BotFather:** no rule bans it and none explicitly allows it. The Bot FAQ only says bots are created via @BotFather. There is precedent: botfather-cli (github.com/JosXa/botfather-cli) and Telethon proofs of concept that send `/newbot` and read the token from the reply.

**Creating bots through a user session:** Telegram itself added an official MTProto method for it, `bots.createBot`, which "Only users can use". So a user session creating a bot is a sanctioned pattern, though that method needs a manager bot (see (b)).

## (b) An official route with no server

There isn't one that hands the token back to the person's own client.

- `bots.createBot` (MTProto, Bot API 9.6, 3 April 2026) takes `manager_id` as a required, unconditional parameter. It returns a `User`, not a token.
- `bots.exportBotToken` "can only be called by the manager bot". If the owning user calls it, they get `USER_BOT_REQUIRED`.
- The Bot API equivalents also send everything to the manager:
  - `getManagedBotToken` and `replaceManagedBotToken` (9.6).
  - `getManagedBotAccessSettings` and `setManagedBotAccessSettings` (10.0, 8 May 2026).
  - The deep link `t.me/newbot/{manager}/{username}?name=` (9.6) creates the bot, but the token goes to the manager.
- Later releases add nothing that changes this:
  - 10.4 (9 November): secondary usernames for bots.
  - 10.5 (22 November): `setMySettings`, `getMe` returning `BotFullInfo`, and `t.me/botinvite/<bot>`.
- A Ritemark manager bot polled from the desktop would put one manager token into every copy of the app. Anyone could pull it out and fetch every user's bot token, so that is ruled out. It also needs a server to stay reachable.
- What Managed Bots offers that the planned route lacks is real access restriction ("only the owner ... can access" when restricted). That restriction exists only for managed bots.

## (c) Libraries

No Telegram call can be checked without an api_id, so nothing below was tested against Telegram.

**GramJS** (npm `telegram`) 2.26.22, MIT, 2.6 MB unpacked, last published 14 July 2026.

- QR log-in: `client.signInUserWithQrCode(apiCredentials, { qrCode, password, onError })`. It handles the `SESSION_PASSWORD_NEEDED` and 2FA SRP step through a `password` callback.
- Its TL layer is 198, which is stale: it has no `bots.createBot`, but `/newbot` messaging, QR log-in and `auth.logOut` don't need it.
- Its dependency `websocket` pulls in `bufferutil` and `utf-8-validate`, which are native addons with prebuilt binaries. Mark them external, or check that esbuild inlines the JS fallbacks.
- `node-localstorage` writes to disk. Use `StringSession`/`MemorySession` and never call `.save()`.

**mtcute** (`@mtcute/core` 0.32.9, MIT, published 5 December 2026, layer 223–236, includes `createBot` and QR log-in).

- `@mtcute/node` pulls in `better-sqlite3`, a native addon. Avoid it: use `@mtcute/core` with memory storage.
- `@mtcute/wasm` (136 kB) supplies the crypto. Its .wasm file is a runtime asset, which per rule 2 must be external or embedded.
- `@mtcute/core` is 15 MB unpacked because it ships ESM and CJS builds plus the TL schema. The bundled size is smaller; measure it.

**TDLib** (`tdl` + `prebuilt-tdlib`) is native and heavy. Not recommended.

**The Bot API side** needs no library: plain `fetch` long-polling is enough. grammY (MIT, 1.48.0) is optional.

**Bundle rules** in `.claude/skills/vscode-development/SKILL.md`, "Extension host build":

- Pure-JS dependencies are inlined.
- Anything with a `.node` binary or runtime data files goes on the `external` list in `esbuild.config.mjs`.
- No `__dirname` path math.
- Any separately spawned process needs its own entry point.

My pick is mtcute core with memory storage (current layer, maintained). GramJS is the simpler second choice. Whichever we choose, run a size and bundle test before committing to it.

## (d) Bot API facts

- **Retention:** updates "will not be kept longer than 24 hours" (Bot API, "Getting updates"). "Messages wait up to a day" holds. Nothing guarantees longer.
- `getUpdates` and webhooks are mutually exclusive, and one token has only one poller. A second Mac polling the same token gets 409 Conflict. Design for one Mac per bot, or a clear message when another one is polling.
- **Downloads:** "The maximum file size to download is 20 MB", and a `getFile` link is valid "for at least 1 hour". A voice note (Opus, roughly 0.1–0.2 MB a minute; estimate, not measured) stays far under 20 MB for any realistic length. Larger files need a local Bot API server, and that is a server.
- **One user:** an ordinary bot cannot be limited to one user. `is_access_restricted` exists only for managed bots, set by the manager. So:
  - filter `from.id` in the app;
  - set `can_join_groups=false` through `setMySettings` (10.5);
  - treat the bot's username as public, since strangers can message it and their messages are dropped.
- **Rate:** about 1 message per second per chat, which is no problem here.

## (e) Risks to name to Jarmo

- **2FA:** a person with a cloud password must type it into Ritemark for the QR log-in. That weakens the "keeps nothing" story, so offer the paste-token path for them.
- **The person sees Telegram's "new login" service message** and a session in Settings › Devices until logout. Tell them this in advance.
- **BotFather changes:** its wording, rate limits ("too many attempts") and the 20-bots-per-account limit can break the automatic route. Fall back to pasting the token.
- **Account observation:** accounts are "put under observation" when they log in through an unofficial client. I found no documented case of a ban for one BotFather exchange, and none was searched for beyond the general sources, so this is unproven either way.

## Sources

- https://core.telegram.org/api/terms
- https://core.telegram.org/api/obtaining_api_id
- https://telegram.org/tos/bot-developers
- https://core.telegram.org/bots/faq
- https://core.telegram.org/bots/api-changelog
- https://core.telegram.org/bots/api
- https://core.telegram.org/bots/features (Managed Bots)
- https://core.telegram.org/api/bots/managed-bots
- https://core.telegram.org/method/bots.createBot
- https://core.telegram.org/method/bots.exportBotToken
- https://core.telegram.org/method/bots.editAccessSettings
- https://core.telegram.org/api/qr-login
- https://github.com/JosXa/botfather-cli
- npm registry: telegram, @mtcute/core, @mtcute/node, tdl, grammy (versions and dependencies read on 16 December 2026)
