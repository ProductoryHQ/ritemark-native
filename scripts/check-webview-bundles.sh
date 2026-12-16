#!/bin/bash
# Check the on-disk outputs from the two webview builds.
# The hook runs groups at their original positions and adds their error counts.

MEDIA_DIR="${1:-}"
CHECKS="${2:-all}"
if [[ -z "$MEDIA_DIR" || $# -gt 2 ]]; then
  echo "Usage: $0 <media-dir>" >&2
  exit 1
fi
case "$CHECKS" in
  all|size|notices-and-css|routing-and-office) ;;
  *) echo "Unknown bundle check group: $CHECKS" >&2; exit 1 ;;
esac

ERRORS=0

# Cross-platform file size: BSD `stat -f%z` (macOS) vs GNU `stat -c%s` (linux)
file_size() {
  stat -f%z "$1" 2>/dev/null || stat -c%s "$1" 2>/dev/null || echo 0
}

if [[ $CHECKS == all || $CHECKS == size ]]; then
  # Check 2: Webview bundle size
  WEBVIEW_SIZE=$(file_size "$MEDIA_DIR/webview.js")
  if [[ $WEBVIEW_SIZE -lt 500000 ]]; then
    echo "ERROR: webview.js too small (${WEBVIEW_SIZE} bytes, need >500KB)"
    ERRORS=$((ERRORS + 1))
  fi
  # Sprint 124: the Office preview (Word) has its own bundle.
  OFFICE_PREVIEW_SIZE=$(file_size "$MEDIA_DIR/office-preview.js")
  if [[ $OFFICE_PREVIEW_SIZE -lt 200000 ]]; then
    echo "ERROR: office-preview.js too small (${OFFICE_PREVIEW_SIZE} bytes, need >200KB)"
    ERRORS=$((ERRORS + 1))
  fi
fi

if [[ $CHECKS == all || $CHECKS == notices-and-css ]]; then
  # Check 3b: each bundle ships its third-party notices (Sprint 186, review of #1264)
  for notices in webview.NOTICES.txt office-preview.NOTICES.txt; do
    if [[ ! -s "$MEDIA_DIR/$notices" ]]; then
      echo "ERROR: media/$notices missing or empty (run npm run build in extensions/ritemark/webview)"
      ERRORS=$((ERRORS + 1))
    fi
  done

  # Check 4: CSS processed (no raw @tailwind)
  for bundle in webview.js office-preview.js; do
    if grep -q "@tailwind base" "$MEDIA_DIR/$bundle" 2>/dev/null; then
      echo "ERROR: $bundle contains raw @tailwind (CSS not processed)"
      ERRORS=$((ERRORS + 1))
    fi
  done
fi

if [[ $CHECKS == all || $CHECKS == routing-and-office ]]; then
  # Check 6: Webview bundle contains key components
  # Sentinel: 'ai-sidebar' is a stable routing key for the AI sidebar / Agent Library
  # (introduced Sprint 53, anchored Sprint 54). If this string is missing, the bundle
  # is either stale, stubbed, or has lost the AI panel — block the commit.
  # The previous sentinel ('document-header') was retired in Sprint 54's toolbar redesign.
  if [[ -f "$MEDIA_DIR/webview.js" ]]; then
    if ! grep -q "ai-sidebar" "$MEDIA_DIR/webview.js"; then
      echo "ERROR: webview.js missing ai-sidebar routing key (bundle stale or AI panel removed)"
      ERRORS=$((ERRORS + 1))
    fi
  fi

  # Check 6b: the Office preview bundle (Sprint 124) carries the Word viewer, and
  # the shared bundle does not. 'ritemark-docx' is the Word viewer's root class;
  # 'lastRenderedPageBreak' is docx-preview's own vocabulary.
  if [[ -f "$MEDIA_DIR/office-preview.js" ]]; then
    if ! grep -q "ritemark-docx" "$MEDIA_DIR/office-preview.js"; then
      echo "ERROR: office-preview.js missing the Word viewer (ritemark-docx) - bundle stale or stubbed"
      ERRORS=$((ERRORS + 1))
    fi
  fi
  if grep -q "lastRenderedPageBreak" "$MEDIA_DIR/webview.js" 2>/dev/null; then
    echo "ERROR: webview.js contains the Word renderer; it belongs in office-preview.js only"
    ERRORS=$((ERRORS + 1))
  fi
  # Sprint 125: the same for PowerPoint. 'ritemark-pptx' is the PowerPoint viewer's root
  # class; 'data-pptx-background-image' is the renderer's own attribute.
  if [[ -f "$MEDIA_DIR/office-preview.js" ]]; then
    if ! grep -q "ritemark-pptx" "$MEDIA_DIR/office-preview.js"; then
      echo "ERROR: office-preview.js missing the PowerPoint viewer (ritemark-pptx) - bundle stale or stubbed"
      ERRORS=$((ERRORS + 1))
    fi
  fi
  if grep -q "data-pptx-background-image" "$MEDIA_DIR/webview.js" 2>/dev/null; then
    echo "ERROR: webview.js contains the PowerPoint renderer; it belongs in office-preview.js only"
    ERRORS=$((ERRORS + 1))
  fi
fi

exit "$ERRORS"
