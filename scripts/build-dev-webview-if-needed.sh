#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <extension-dir>" >&2
  exit 2
fi

bundle="$1/media/webview.js"
webview="$1/webview"
if [[ -s "$bundle" && -s "$1/media/office-preview.js" &&
      -s "$1/media/office-preview.NOTICES.txt" && -s "$1/media/webview.NOTICES.txt" ]]; then
  # The source tree plus the build's own inputs (review of #1350): a changed vite config or lockfile also needs a rebuild.
  newer_source=$(find "$webview/src" "$webview/vite.config.ts" "$webview/package-lock.json" "$webview/tailwind.config.ts" "$webview/postcss.config.js" \
    -type f -newer "$bundle" -print -quit 2>/dev/null || true)
  if [[ -z "$newer_source" ]]; then
    exit 0
  fi
fi

echo "Building webview bundles in $webview..."
cd "$webview"
npm run build
