#!/bin/bash
# Set the local release identity, optionally also the repository secrets.
# Run it yourself, on the build Mac. It works in any terminal, also over SSH from the MacBook to the
# Mac mini through Tailscale; use `ssh -t` so the hidden prompts get a terminal. No window opens. The
# GitHub step uses `gh`, whose token lives in the login Keychain: if this script says "Could not set
# RITEMARK_TELEGRAM_API_ID in GitHub." over SSH, run `security unlock-keychain
# ~/Library/Keychains/login.keychain-db` (it asks for the Mac's password in the terminal) and run this
# again. Values are never printed or passed as arguments.
set +x
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/google-oauth-release-env.sh"

printf 'Telegram api_id: '
if [ ! -t 0 ] && [ "${RITEMARK_TEST_PIPED_INPUT:-}" != 1 ]; then  # tests pipe their input
  echo "Run this in a terminal (over SSH: ssh -t), so the values can be typed without being shown." >&2
  exit 1
fi
IFS= read -rs api_id
printf '\nTelegram api_hash: '
IFS= read -rs api_hash
printf '\n'
ritemark_check_telegram_identity "$api_id" "$api_hash"

file="${RITEMARK_RELEASE_ENV:-$HOME/.config/ritemark/release.env}"
umask 077
mkdir -p "$(dirname "$file")"
temp="$(mktemp "${file}.XXXXXX")"
trap 'rm -f "$temp"' EXIT

# Preserve every other line without executing the file or printing its contents.
if [ -f "$file" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      RITEMARK_TELEGRAM_API_ID=*|RITEMARK_TELEGRAM_API_HASH=*) ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < "$file" > "$temp"
fi
printf 'RITEMARK_TELEGRAM_API_ID=%s\nRITEMARK_TELEGRAM_API_HASH=%s\n' "$api_id" "$api_hash" >> "$temp"
chmod 600 "$temp"
mv -f "$temp" "$file"
echo "Telegram app identity saved for local builds."

printf 'Update the Telegram secrets for ProductoryHQ/ritemark-native too? [y/N] '
IFS= read -r confirm || confirm=''
case "$confirm" in
  y|Y|yes|YES)
    # A command run through ssh gets no login profile, so Homebrew's folders are not on PATH and gh is not
    # found (21 Dec 2026: the GitHub step failed this way twice). Look there before giving up.
    if ! command -v gh >/dev/null 2>&1; then
      for dir in ${RITEMARK_GH_SEARCH_DIRS:-/opt/homebrew/bin /usr/local/bin}; do  # tests pass their own folders
        if [ -x "$dir/gh" ]; then PATH="$dir:$PATH"; break; fi
      done
    fi
    if ! command -v gh >/dev/null 2>&1; then
      echo "GitHub's gh tool isn't on this Mac's PATH, so the repository secrets were not set. Install it (brew install gh) and run this again." >&2
      exit 1
    fi
    if ! printf '%s' "$api_id" | gh secret set RITEMARK_TELEGRAM_API_ID --repo ProductoryHQ/ritemark-native >/dev/null 2>&1; then
      echo "Could not set RITEMARK_TELEGRAM_API_ID in GitHub. Check that gh auth status works here; over SSH, unlock the keychain first (see the top of this script)." >&2
      exit 1
    fi
    if ! printf '%s' "$api_hash" | gh secret set RITEMARK_TELEGRAM_API_HASH --repo ProductoryHQ/ritemark-native >/dev/null 2>&1; then
      echo "Could not set RITEMARK_TELEGRAM_API_HASH in GitHub." >&2
      exit 1
    fi
    echo "Telegram repository secrets updated."
    ;;
esac
