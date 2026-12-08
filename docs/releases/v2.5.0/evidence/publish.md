# 2.5.0 — what was published

- **Source commit:** 7498d830035331c50d4856c25d6b5ce28069056d (main, frozen from the candidate to publish).
- **Gates:** Gate 1 and Gate 2 were given by Jarmo in the Development manager's session on 8 December 2026 ("Gate 1 ja Gate 2 passed"). His decision, relayed by the Chief of Staff (ritemark-dev 53ffa26): there is no 2.5.1, and #1238 and #1240 go to 2.6.
- **Notarization:** both Mac DMGs were notarized, stapled and checked by Gatekeeper with `notarize-dmg.sh` (exit 0). That was more than 60 minutes after each DMG was built (arm64 17:05 and x64 17:53, 6 December).
- **Release:** `jarmo-productory/ritemark-public` v2.5.0. The draft was verified against `dist/` (release skill 8.5: both diffs empty), then published. `releases/latest` is v2.5.0, and the live `update-feed.json` is byte-identical to ours, with 31 entries (the previous 30 kept).

| Asset | Size | SHA-256 |
|---|---|---|
| Ritemark-arm64.dmg | 963145488 | 9be5a957a97796421f721a6579b0213a4c34938b40ef4bfef85040c7bad3c2dd |
| Ritemark-x64.dmg | 947138562 | 305fcb389605b8b5d300238f38dfa64dd93dcde9617eb69fe885500c91777f88 |
| Ritemark-Setup.exe | 629710656 | f33bbc76d636e32bc7288bd78e378ad3fe5cbf661f4f1eb08e750c7210ca5bbf |
| update-feed.json | 42186 | 666f380f658a9d2bc9fdacf542166cacb12cdf1bd09ea128da8d121ddcdc9a79 |

- **Windows installer:** CI run 47662167255, `source_commit` 7498d830. Uploaded to `https://getritemark.com/windows/v2.5.0/Ritemark-Setup.exe`, which an anonymous download confirmed: status 200, the same size and SHA-256.
- **Notes:** the release body and the feed carry two Known issues that are not on main's notes: slow dictation in the prompt box on Windows (#1240) and Esc/Enter after a mouse-started recording (#1238). This PR adds them to main's copy.
