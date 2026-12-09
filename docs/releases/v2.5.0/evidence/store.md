# 2.5.0 in the Microsoft Store

Done by the Development manager with the `store-update` skill, in the built-in browser. Jarmo approved the Partner Center sign-in in Authenticator; nothing else waited on him.

## Installer upload

- `https://getritemark.com/windows/v2.5.0/Ritemark-Setup.exe`, uploaded with `scripts/publish-store-installer-interactive.sh` from a detached worktree of `origin/main` (values from the Keychain). Nothing under `windows/` was overwritten.
- The script's read-back: SHA-256 `f33bbc76d636e32bc7288bd78e378ad3fe5cbf661f4f1eb08e750c7210ca5bbf`, the same as the GitHub release's `Ritemark-Setup.exe`.
- The first run stopped on `ERR_MODULE_NOT_FOUND @aws-sdk/client-s3`, because the temp worktree had no `node_modules`. `npm ci` there, then the same run passed.

## Partner Center

- Package 23647104 (x64): the package URL above, the silent parameters unchanged (`/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /CURRENTUSER`).
- Certification notes updated for 2.5 (1,962 characters; the first draft at 2,038 was over the limit). What's new updated from the release notes.
- Price, markets, age ratings, visibility, category and name unchanged.

## Validation

- First run started 8 Dec 2026, 19:17. Its malware and code-sign checks were still spinning about ten hours later, though the skill says minutes.
- 9 Dec, about 05:10: **Run again** (skill step 3.4). It completed within 20 minutes.
- Report: "The package is found to be clean." and "Your app has a valid code sign." The three "could not identify" lines (silent install, add or remove programs, bundleware) are the usual ones for this installer.

Lesson: if validation still spins after an hour, press **Run again** at once rather than wait.

## Submitted

- 9 Dec 2026, 05:35 EET. Partner Center: "Update in review", "Yay! Your app submission is complete." Review SLA 3 business days.
- Still to do after certification (skill Step 4): read the public catalog and check that `SourceUri` is the URL above and `Hash` is `f33bbc76…`.
