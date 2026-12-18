# shellcheck shell=bash
# =============================================================================
# google-oauth-release-env.sh — Google OAuth client for release compiles
# (Sprint 119, Google Docs publishing). Sourced by the local release build
# scripts; the CI workflows pass the same variables from repository secrets.
#
#   source "$ROOT/scripts/google-oauth-release-env.sh"
#   ritemark_load_google_oauth_env
#
# Sprint 195: also loads Ritemark's Telegram app identity for release compiles.
# Order: values already in the environment win (CI secrets); otherwise the
# keys are read from $RITEMARK_RELEASE_ENV, default ~/.config/ritemark/release.env
# (outside every repo, mode 600). Only RITEMARK_GOOGLE_CLIENT_ID and
# RITEMARK_GOOGLE_CLIENT_SECRET, RITEMARK_TELEGRAM_API_ID and
# RITEMARK_TELEGRAM_API_HASH are read — the file is never executed — and no
# value is ever printed. Sets both release require flags.
# =============================================================================

ritemark_load_google_oauth_env() {
  local file="${RITEMARK_RELEASE_ENV:-$HOME/.config/ritemark/release.env}"
  local line key value

  if [ -z "${RITEMARK_GOOGLE_CLIENT_ID:-}" ] || [ -z "${RITEMARK_GOOGLE_CLIENT_SECRET:-}" ] ||
     [ -z "${RITEMARK_TELEGRAM_API_ID:-}" ] || [ -z "${RITEMARK_TELEGRAM_API_HASH:-}" ]; then
    if [ -f "$file" ]; then
      while IFS= read -r line || [ -n "$line" ]; do
        line="${line%$'\r'}"
        case "$line" in
          RITEMARK_GOOGLE_CLIENT_ID=*|RITEMARK_GOOGLE_CLIENT_SECRET=*|RITEMARK_TELEGRAM_API_ID=*|RITEMARK_TELEGRAM_API_HASH=*)
            key="${line%%=*}"
            value="${line#*=}"
            # Trim surrounding whitespace and one pair of optional quotes.
            value="${value#"${value%%[![:space:]]*}"}"
            value="${value%"${value##*[![:space:]]}"}"
            case "$value" in
              \"*\") value="${value#\"}"; value="${value%\"}" ;;
              \'*\') value="${value#\'}"; value="${value%\'}" ;;
            esac
            if [ -z "${!key:-}" ]; then
              export "$key=$value"
            fi
            ;;
        esac
      done < "$file"
    fi
  fi

  export RITEMARK_REQUIRE_GOOGLE_OAUTH=1
  export RITEMARK_REQUIRE_TELEGRAM_APP=1

  if [ -n "${RITEMARK_GOOGLE_CLIENT_ID:-}" ] && [ -n "${RITEMARK_GOOGLE_CLIENT_SECRET:-}" ]; then
    echo "Google OAuth client: provided (values not shown)"
  else
    echo "Google OAuth client: MISSING — set it in $file (see docs/development/RELEASING.md)" >&2
  fi

  # Missing values don't stop a build (an RC may be cut before they're set): the QR choice is off in
  # that build, and notarize-dmg.sh / the Windows publish step refuse to ship it. Malformed values stop it.
  if [ -z "${RITEMARK_TELEGRAM_API_ID:-}" ] && [ -z "${RITEMARK_TELEGRAM_API_HASH:-}" ]; then
    echo "WARNING: Telegram identity missing: QR setup is off in this build (set it with scripts/set-telegram-app-identity.sh)" >&2
  else
    ritemark_check_telegram_identity "${RITEMARK_TELEGRAM_API_ID:-}" "${RITEMARK_TELEGRAM_API_HASH:-}" || return 1
    echo "Telegram app identity: provided (values not shown)"
  fi
}

ritemark_check_telegram_identity() {
  local LC_ALL=C
  if [[ ! "$1" =~ ^[0-9]+$ ]]; then
    echo "RITEMARK_TELEGRAM_API_ID must contain only digits." >&2
    return 1
  fi
  if [[ ! "$2" =~ ^[0-9a-f]{32}$ ]]; then
    echo "RITEMARK_TELEGRAM_API_HASH must contain 32 lowercase hexadecimal characters." >&2
    return 1
  fi
}
