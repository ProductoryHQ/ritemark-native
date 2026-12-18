# 2.6.0 — what was published

- **Source commit:** e6399b7dcd00d584fc0df959f213d92914998b48 (main, frozen from RC3 to publish). RC1 and RC2 were not published; RC3 added the role sheet fixes Jarmo asked for after testing RC2 (#1319, PR #1324).
- **Gates:** Jarmo gave Gate 1 and Gate 2 in the Development manager's session on 15 December 2026 ("Gate 1 passed", "Gate 2 passed"). Before that he had moved the 10-second dictation goal to 2.7: "nõus, 10 sekundit 2.7-sse ja siis Gate 2 passed!" (relayed by the Chief of Staff; issue #1328).
- **Notarization:** both Mac DMGs were notarized, stapled and checked by Gatekeeper with `notarize-dmg.sh` (exit 0). That was more than 60 minutes after each DMG was built (arm64 10:07 and x64 11:56, 15 December).
- **CI:** macOS x64 run 49493228254, Windows run 49493233962, both on e6399b7dc. The x64 app was signed (51/0) with `RITEMARK_RELEASE_COMMIT` set to the source commit.
- **Release:** `ProductoryHQ/ritemark-native` v2.6.0, Latest, targeting e6399b7dc. The draft was checked against `dist/` (release skill 8.5: both diffs were empty), then published. The live `releases/latest/download/update-feed.json` is byte-identical to ours, with 32 entries (31 older, seeded from v2.5.0's feed).

| Asset | Size | SHA-256 |
|---|---|---|
| Ritemark-arm64.dmg | 963404452 | 516e54e59b24c4424a7d0937f468bed9036769bf56c6c5797d356db4729c598b |
| Ritemark-x64.dmg | 947439405 | 7bf22a18a4b16c5879057b3c4e80f0fa02b00d9ef66fe41ef993ca0dffb65474 |
| Ritemark-Setup.exe | 629910232 | 3dd4e2727342f1919ed77ff3559a9dca15738d8a158efd40aaf99ab795ebf36b |
| update-feed.json | 43512 | 40144674adc623c143eac1b3741c257e03fd43568716252e0888a98fecd5d6eb |

- **Gate checks on RC3:** the window frame matched its baseline (0/34 differ, all joins ok, geometry 34 pass); all 532 control states matched RC2. On Windows, the Windows session checked every row; all passed except prompt-box dictation speed (23 s, 47 s for the first question), which the notes list as a Known issue.
- **Notes:** the release body is `release-notes.md` in this folder. Unlike the earlier draft, the Windows dictation Known issue gives the measured times.
