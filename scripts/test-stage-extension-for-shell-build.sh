#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STAGER="$SCRIPT_DIR/stage-extension-for-shell-build.sh"
TREE_HASHER="$SCRIPT_DIR/tree-sha256.mjs"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/ritemark-stage-extension.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT

make_complete_extension() {
  local target="$1"
  mkdir -p "$target/out" "$target/media" "$target/runtime data"
  printf '{"name":"ritemark"}\n' > "$target/package.json"
  printf 'compiled extension\n' > "$target/out/extension.js"
  printf 'compiled webview\n' > "$target/media/webview.js"
  printf 'compiled office preview\n' > "$target/media/office-preview.js"
  printf 'main notices\n' > "$target/media/webview.NOTICES.txt"
  printf 'office notices\n' > "$target/media/office-preview.NOTICES.txt"
  printf 'preserve me\n' > "$target/runtime data/sentinel.txt"
}

SOURCE="$TEST_ROOT/source with spaces/ritemark"
DESTINATION="$TEST_ROOT/staging with spaces/ritemark"
make_complete_extension "$SOURCE"

bash "$STAGER" "$SOURCE" "$DESTINATION"

test ! -e "$SOURCE"
test -s "$DESTINATION/package.json"
test -s "$DESTINATION/out/extension.js"
test -s "$DESTINATION/media/webview.js"
test -s "$DESTINATION/media/office-preview.js"
test -s "$DESTINATION/media/webview.NOTICES.txt"
test -s "$DESTINATION/media/office-preview.NOTICES.txt"
test "$(cat "$DESTINATION/runtime data/sentinel.txt")" = "preserve me"

DESTINATION_SHA="$(node "$TREE_HASHER" "$DESTINATION")"
ROUNDTRIP="$TEST_ROOT/roundtrip/ritemark"
mkdir -p "$(dirname "$ROUNDTRIP")"
cp -R "$DESTINATION" "$ROUNDTRIP"
test "$(node "$TREE_HASHER" "$ROUNDTRIP")" = "$DESTINATION_SHA"
printf 'mutated\n' >>"$ROUNDTRIP/media/office-preview.js"
test "$(node "$TREE_HASHER" "$ROUNDTRIP")" != "$DESTINATION_SHA"

COLLISION_SOURCE="$TEST_ROOT/collision/source"
COLLISION_DESTINATION="$TEST_ROOT/collision/destination"
make_complete_extension "$COLLISION_SOURCE"
make_complete_extension "$COLLISION_DESTINATION"

if bash "$STAGER" "$COLLISION_SOURCE" "$COLLISION_DESTINATION" >/dev/null 2>&1; then
  echo "ERROR: Existing staging destination was accepted" >&2
  exit 1
fi

test -d "$COLLISION_SOURCE"
test -s "$COLLISION_DESTINATION/runtime data/sentinel.txt"

INCOMPLETE_SOURCE="$TEST_ROOT/incomplete/ritemark"
INCOMPLETE_DESTINATION="$TEST_ROOT/incomplete-stage/ritemark"
mkdir -p "$INCOMPLETE_SOURCE/out" "$INCOMPLETE_SOURCE/media"
printf '{"name":"ritemark"}\n' > "$INCOMPLETE_SOURCE/package.json"
printf 'compiled extension\n' > "$INCOMPLETE_SOURCE/out/extension.js"

if bash "$STAGER" "$INCOMPLETE_SOURCE" "$INCOMPLETE_DESTINATION" >/dev/null 2>&1; then
  echo "ERROR: Incomplete extension was staged" >&2
  exit 1
fi

test -d "$INCOMPLETE_SOURCE"
test ! -e "$INCOMPLETE_DESTINATION"

# Sprint 124: an extension without the Office preview bundle is incomplete too.
NO_OFFICE_SOURCE="$TEST_ROOT/no-office/ritemark"
NO_OFFICE_DESTINATION="$TEST_ROOT/no-office-stage/ritemark"
make_complete_extension "$NO_OFFICE_SOURCE"
rm "$NO_OFFICE_SOURCE/media/office-preview.js"

if bash "$STAGER" "$NO_OFFICE_SOURCE" "$NO_OFFICE_DESTINATION" >/dev/null 2>&1; then
  echo "ERROR: Extension without office-preview.js was staged" >&2
  exit 1
fi

test -d "$NO_OFFICE_SOURCE"
test ! -e "$NO_OFFICE_DESTINATION"

make_complete_extension "$NO_OFFICE_SOURCE"
rm "$NO_OFFICE_SOURCE/media/office-preview.NOTICES.txt"

if bash "$STAGER" "$NO_OFFICE_SOURCE" "$NO_OFFICE_DESTINATION" >/dev/null 2>&1; then
  echo "ERROR: Extension without Office preview notices was staged" >&2
  exit 1
fi

test -d "$NO_OFFICE_SOURCE"
test ! -e "$NO_OFFICE_DESTINATION"

echo "Extension shell-build staging tests passed"
