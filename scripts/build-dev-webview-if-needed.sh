#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <extension-dir>" >&2
  exit 2
fi

bundle="$1/media/webview.js"
webview="$1/webview"
if [[ -f "$bundle" ]]; then
  newer_source=$(find "$webview/src" -type f -newer "$bundle" -print -quit)
  if [[ -z "$newer_source" ]]; then
    exit 0
  fi
fi

echo "Building webview bundles in $webview..."
cd "$webview"
npm run build
