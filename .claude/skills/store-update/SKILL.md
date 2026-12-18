---
name: store-update
description: Put a published Ritemark release into the Microsoft Store, end to end and without waiting for Jarmo — upload the Windows installer to getritemark.com (R2, values from the Keychain), update the package URL, certification notes and What's new in Partner Center through the built-in browser, run package validation, Submit, and check the live Store catalog after certification. Use after every release whose GitHub release is published (release skill Step 8.6), before the release worktree is cleared, and whenever someone asks "what happened with the Store submission".
metadata:
  version: 1.0.0
---

# Store update: the published release goes to the Microsoft Store

## Why this skill exists

Every new Windows user comes through the Microsoft Store, so a release is not shipped on Windows until the Store installs it. Until 2.4 the Development manager drafted the Store update and then waited for Jarmo twice: to upload the installer to getritemark.com, and to say "submit". On 2 December 2026 Jarmo ended both waits. He had already put the R2 upload values in the Keychain ("kuule ma ju panin neid võtmeid keychaini!"), and he asked for this skill: "Kuule ja tee endale vajalik skill, et oskaksid seda edaspidi ise teha ja ei ootaks minu taga mitte kunagi."

So the manager does every step below itself, including the upload and **Submit**, once the release is published. Jarmo's role is only what a person must do: sign in to Partner Center when Microsoft asks, and keep the Keychain values current.

## What stays with Jarmo

- **Signing in.** Partner Center is signed in in the desktop app's built-in browser. Never sign out. If it asks for a password or a code, stop and ask Jarmo to sign in on that page.
- **The upload values.** They live in the Keychain, service `ritemark-release`, accounts `r2-account-id`, `r2-access-key-id` and `r2-secret-access-key`. Only the upload script reads them. Never read, print or type one yourself, never run `security find-generic-password -w` or `-g`, and never put one in a file, a log or a command line. If the script asks for a value, the Keychain does not have it: stop and tell Jarmo which account is missing.
- **Business decisions.** Price, markets, age ratings, visibility, category, the product name and any legal declaration change only on his word. A release never needs them.
- **A different installer.** The Store gets the exact `Ritemark-Setup.exe` that the GitHub release published. Never upload another build, and never reuse a version's key for different bytes.

## Fixed facts

| What | Value |
| --- | --- |
| Partner Center app | `https://partner.microsoft.com/en-us/dashboard/win32apps/3a2a9010-fbe3-47cf-ae87-4d338f587830/` |
| Draft pages | `submissions/draftsubmission/packages`, `…/properties`, `…/listings` under the app URL |
| Store ID | `XP9K8SP24TRNK4` |
| Package | ID `23647104`, EXE, x64 |
| Installer parameters | `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /CURRENTUSER` (never change) |
| Installer URL | `https://getritemark.com/windows/vX.Y.Z/Ritemark-Setup.exe` |
| R2 bucket | `ritemark-downloads-prod`; every `windows/` key is locked and can never be overwritten or deleted |
| Listing language | English (United Kingdom) |
| Limits | What's new 1,500 characters; certification notes 2,000 characters |

Background: `docs/microsoft-store-submission/HOSTING-AND-DOWNLOADS.md` (the hosting contract) and `PARTNER-CENTER-RUNBOOK.md` (the first submission).

## Step 1 — The installer and its numbers

Use the release worktree's `dist/Ritemark-Setup.exe` while it still exists: release Step 8.5 already proved it equals the published asset, and the digest check below proves it again against the published release. If the worktree is gone, download the asset from the published release into a new empty folder in the scratchpad.

```bash
V=X.Y.Z
EXE=<absolute path of Ritemark-Setup.exe>
SIZE=$(stat -f%z "$EXE"); SHA=$(shasum -a 256 "$EXE" | awk '{print $1}')
gh release view "v$V" --repo ProductoryHQ/ritemark-native --json assets \
  --jq '.assets[] | select(.name=="Ritemark-Setup.exe") | .digest'     # must be sha256:$SHA
```

The SHA-256 must also equal the `win32` entry of the published `update-feed.json`. Any difference: stop, nothing is uploaded.

## Step 2 — Upload to getritemark.com

The upload script on `origin/main` reads the Keychain; an older checkout may not. It needs `@aws-sdk/client-s3` from the root `package.json`, so a light worktree with no submodule is enough after a root `npm ci` (seconds; 27 packages). Without it the plan step dies with `ERR_MODULE_NOT_FOUND` before anything uploads (2.6.0, 15 December 2026):

```bash
git fetch origin
U="$TMPDIR/rm-store-upload-$V"
git worktree add --detach "$U" origin/main
(cd "$U" && npm ci --no-audit --no-fund)
LOG=<scratchpad>/store-upload-$V.log
(cd "$U" && printf 'windows/v%s/Ritemark-Setup.exe\n' "$V" | \
  bash scripts/publish-store-installer-interactive.sh "$V" "$EXE" "$SIZE" "$SHA" > "$LOG" 2>&1)
```

Run it in the background. A 590 MB installer takes over ten minutes: the script uploads it, then downloads it again anonymously and hashes it. The piped line answers its "Type the exact key" question. With stdin piped, the script's prompts are not printed, so a missing Keychain value shows only as a missing line: the log must contain `R2 values: from the Keychain (service ritemark-release).` If it does not, a value is missing, the piped line was taken as that value, and the script stopped with exit 1 before uploading anything.

**Done when** the script exits 0 and its last JSON block shows `status: 200`, `contentLength` equal to `$SIZE` and `sha256` equal to `$SHA`. Read the log with `grep -v -i "secret\|access key"`.

**Stop and tell Jarmo** if the plan step finds the URL already answering 200 (the key exists: never overwrite it and never pick another key on your own), if the log lacks the Keychain line, or if the final check differs.

Afterwards, from the main checkout: `git worktree remove "$U"`.

## Step 3 — Partner Center, in the built-in browser

Set the viewport first: `resize_window` 1400×1000. In the narrow pane the side navigation lies over the page and swallows clicks. Pages load slowly: wait 3–4 seconds after each navigation, then read with `get_page_text`. Fill fields with `find` then `form_input`, not with JavaScript. Refs go stale after a navigation, so run `find` again.

### 3.1 Package URL

1. Open `…/draftsubmission/packages` and click the package ID `23647104`.
2. Set the field "Package URL" (`packageUrl`) to the new URL. Leave everything else as it is.
3. **Save draft** in the panel, then **Save all** on the page. It shows "Package uploading…".
4. Reopen the package and read the field back: it must show the new URL.

### 3.2 Certification notes

1. Open `…/draftsubmission/properties` and find the "Notes for certification" text box (`certificationNotes`).
2. Change only two things: the version in the first line, and the one paragraph that says what is new. Keep the install, uninstall, offline and sign-in instructions word for word.
3. Stay under 2,000 characters, **Save**, and wait for "Successfully saved."

### 3.3 What's new

1. Open `…/draftsubmission/listings`, then **English (United Kingdom)**.
2. Replace "What's new in this version?" with the release's text. Take it from the release's `materials.md` in ritemark-dev `releases/vX.Y.Z/` when Growth drafted it there (Jarmo decides that package at Gate 2). Only when it is missing, write it from the release notes, following the `release-notes` skill: the headline and two or three sentences, then "Also new in X.Y:" with one plain line per item (the bold leads without bold, no bullets), then "Your projects, chats and settings stay." The Store shows plain text, so use no Markdown.
3. Stay under 1,500 characters, **Save draft**, and wait for "Successfully saved."
4. Leave the description, features, screenshots and logos alone unless the release changed what they show.

### 3.4 Package validation

1. Back on `…/draftsubmission/packages`, click **Run again**. Validation does not always restart by itself after **Save all**.
2. Wait until the row says "Completed" (several minutes; it downloads the installer), then **View report**.
3. Go on only if the malware scan is clean and code signing is valid. Lines saying a check "could not identify" a behaviour are normal for this installer. Any failed check: stop, and do not submit.

### 3.5 Submit

1. Open the app overview (`…/draftsubmission` or the **Submit** button at the top of a draft page) and check every section is "Complete".
2. Press **Submit**. This is the public step: after certification Microsoft publishes the update by itself.
3. Write down the time and what Partner Center shows (submission status), and tell Jarmo in one line that it was submitted.

## Step 4 — After certification

Certification passing does not prove the new installer is live. In 2.1.0 the Store published the new What's new and kept installing 2.0.1 for two weeks. So after Partner Center shows the submission as published, read the public catalog:

```bash
curl -s 'https://storeedgefd.dsx.mp.microsoft.com/v9.0/products/XP9K8SP24TRNK4?market=EE&locale=en-gb&deviceFamily=Windows.Desktop' \
  | jq '.Payload.Installer.Architectures.x64 | {Version, SourceUri, Hash}'
```

**Done when** `SourceUri` is the new URL and `Hash` is the release's SHA-256 (compare without regard to letter case). If it still shows the previous version a day after publishing, open the live submission in Partner Center, find which field kept the old value, and report it to Jarmo.

## Step 5 — Record it

Add `store.md` to `docs/releases/vX.Y.Z/evidence/` (or to the closeout PR, if it is still open): the URL, size and SHA-256, the upload check's JSON, the submission time, the certification notes and What's new as submitted, and the catalog result from Step 4. No account email, no key, no personal path.

## Never

- Overwrite or delete anything under `windows/` in the bucket, or upload with keys typed by hand.
- Sign out of Partner Center, or type a password or code into it.
- Submit before validation is clean, or with an installer whose SHA-256 differs from the published release.
- Change price, markets, age ratings, visibility, category or the product name.
