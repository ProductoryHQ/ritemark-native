#!/bin/bash
# Check existing local outputs. A clean checkout builds and validates them in CI.
set -e

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
exec "$PROJECT_DIR/scripts/check-webview-bundles.sh" "$PROJECT_DIR/extensions/ritemark/media" --if-built
