# 2.5.0 — what was published

- **Source commit:** 7498d830035331c50d4856c25d6b5ce28069056d (main, frozen from the candidate to publish).
- **Gates:** Gate 1 and Gate 2 were given by Jarmo in the Development manager's session on 8 December 2026 ("Gate 1 ja Gate 2 passed"). His decision, relayed by the Chief of Staff (ritemark-dev 53ffa26): there is no 2.5.1, and #1238 and #1240 go to 2.6.
- **Notarization:** both Mac DMGs were notarized, stapled and checked by Gatekeeper with `notarize-dmg.sh` (exit 0). That was more than 60 minutes after each DMG was built (arm64 17:05 and x64 17:53, 6 December).
- **Release:** `ProductoryHQ/ritemark-native` v2.5.0, Latest, targeting 7498d830, the repository that 2.4+ apps and ritemark.app read. The draft was verified against `dist/` (release skill 8.5: the diff was empty), then published. The live `releases/latest/download/update-feed.json` is byte-identical to ours, with 31 entries (30 older, identical to ritemark-native's 2.4.0 feed), and all three download URLs return 200.
- **The first publish went to the wrong repository.** A stale copy of the release skill, in a main checkout 377 commits behind, published to `jarmo-productory/ritemark-public` first. For about an hour 2.4 users were not offered 2.5, ritemark.app served 2.4, and the ritemark-public feed's download links (to ritemark-native) returned 404. Fixed by publishing the same verified files on ritemark-native. ritemark-public's v2.5.0 stays (Jarmo: "las jääb alles"), so pre-2.4 installs go straight to 2.5. Step 0 now stops in a checkout that is behind (#1244).

| Asset | Size | SHA-256 |
|---|---|---|
| Ritemark-arm64.dmg | 963145488 | 9be5a957a97796421f721a6579b0213a4c34938b40ef4bfef85040c7bad3c2dd |
| Ritemark-x64.dmg | 947138562 | 305fcb389605b8b5d300238f38dfa64dd93dcde9617eb69fe885500c91777f88 |
| Ritemark-Setup.exe | 629710656 | f33bbc76d636e32bc7288bd78e378ad3fe5cbf661f4f1eb08e750c7210ca5bbf |
| update-feed.json | 42186 | 666f380f658a9d2bc9fdacf542166cacb12cdf1bd09ea128da8d121ddcdc9a79 |

- **Windows installer:** CI run 47662167255, `source_commit` 7498d830. Uploaded to `https://getritemark.com/windows/v2.5.0/Ritemark-Setup.exe`, which an anonymous download confirmed: status 200, the same size and SHA-256.
- **Notes:** the release body and the feed carry two Known issues that are not on main's notes: slow dictation in the prompt box on Windows (#1240) and Esc/Enter after a mouse-started recording (#1238). This PR adds them to main's copy.
