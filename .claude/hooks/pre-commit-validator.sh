#!/bin/bash
# =============================================================================
# RiteMark Native - Pre-Commit Validation Hook
# =============================================================================
# This hook runs automatically before git commit via Claude Code hooks.
# It validates critical invariants to prevent broken commits.
# =============================================================================

set -e

# Get project directory from environment or derive from script location
PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
cd "$PROJECT_DIR"

# Output validation results in a format Claude can understand
echo "Running pre-commit validation..."

ERRORS=0

# Cross-platform file size: BSD `stat -f%z` (macOS) vs GNU `stat -c%s` (linux)
file_size() {
  stat -f%z "$1" 2>/dev/null || stat -c%s "$1" 2>/dev/null || echo 0
}

# Check 1: Symlink integrity
# Skip when the VS Code submodule isn't present (e.g. Claude Code on the web,
# fresh clone before `git submodule update`) — there's nothing to symlink into.
if [[ -d "vscode" ]] && find vscode -mindepth 1 -maxdepth 1 -print -quit | grep -q .; then
  if [[ ! -L "vscode/extensions/ritemark" ]]; then
    echo "ERROR: vscode/extensions/ritemark symlink is broken"
    ERRORS=$((ERRORS + 1))
  fi
fi

# Check 2: Webview bundle size
WEBVIEW_SIZE=$(file_size "extensions/ritemark/media/webview.js")
if [[ $WEBVIEW_SIZE -lt 500000 ]]; then
  echo "ERROR: webview.js too small (${WEBVIEW_SIZE} bytes, need >500KB)"
  ERRORS=$((ERRORS + 1))
fi
# Sprint 124: the Office preview (Word) has its own bundle.
OFFICE_PREVIEW_SIZE=$(file_size "extensions/ritemark/media/office-preview.js")
if [[ $OFFICE_PREVIEW_SIZE -lt 200000 ]]; then
  echo "ERROR: office-preview.js too small (${OFFICE_PREVIEW_SIZE} bytes, need >200KB)"
  ERRORS=$((ERRORS + 1))
fi

# Check 3: Config files not empty
if [[ ! -s "extensions/ritemark/webview/postcss.config.js" ]]; then
  echo "ERROR: postcss.config.js is empty"
  ERRORS=$((ERRORS + 1))
fi

# Check 3b: each bundle ships its third-party notices (Sprint 186, review of #1264)
for notices in webview.NOTICES.txt office-preview.NOTICES.txt; do
  if [[ ! -s "extensions/ritemark/media/$notices" ]]; then
    echo "ERROR: media/$notices missing or empty (run npm run build in extensions/ritemark/webview)"
    ERRORS=$((ERRORS + 1))
  fi
done

# Check 4: CSS processed (no raw @tailwind)
for bundle in webview.js office-preview.js; do
  if grep -q "@tailwind base" "extensions/ritemark/media/$bundle" 2>/dev/null; then
    echo "ERROR: $bundle contains raw @tailwind (CSS not processed)"
    ERRORS=$((ERRORS + 1))
  fi
done

# Check 5: Webview bundle freshness (production inputs vs bundle)
# Colocated tests are not Vite inputs. If production source, dependency locks,
# or dependency patches are staged, the generated bundle must also be staged.
STAGED_WEBVIEW_INPUTS=$(
  {
    git diff --cached --name-only -- "extensions/ritemark/webview/src" 2>/dev/null \
      | grep -Ev '(\.test|\.spec)\.[cm]?[jt]sx?$' || true
    git diff --cached --name-only -- \
      "extensions/ritemark/webview/package.json" \
      "extensions/ritemark/webview/package-lock.json" \
      "extensions/ritemark/webview/patches" \
      "extensions/ritemark/webview/vite.config.ts" \
      "extensions/ritemark/media/fonts/OFL.txt" 2>/dev/null || true
  } | sort -u
)
if [[ -n "$STAGED_WEBVIEW_INPUTS" ]]; then
  # One `npm run build` writes both bundles (Sprint 124), webview.js and office-preview.js, and their third-party
  # notices (Sprint 186). What is checked is the INDEX, the version that is committed, never the working tree
  # (review of #1264: a rebuilt but unstaged file used to read as "current").
  index_hash() { git show ":$1" 2>/dev/null | { shasum -a 256 2>/dev/null || sha256sum; } | cut -d" " -f1; }
  file_hash() { { shasum -a 256 "$1" 2>/dev/null || sha256sum "$1" 2>/dev/null; } | cut -d" " -f1; }
  OUTPUTS="webview.js office-preview.js webview.NOTICES.txt office-preview.NOTICES.txt"

  # Notices that differ between the working tree and the index were rebuilt and not staged.
  for notices in webview.NOTICES.txt office-preview.NOTICES.txt; do
    path="extensions/ritemark/media/$notices"
    if [[ -f "$path" && "$(file_hash "$path")" != "$(index_hash "$path")" ]]; then
      echo "ERROR: $notices was rebuilt but not staged - stage $path and retry."
      ERRORS=$((ERRORS + 1))
    fi
  done

  # The old skip rule: rebuild only when a bundle is not staged (an input change may provably not reach it).
  UNSTAGED_BUNDLES=""
  for bundle in webview.js office-preview.js; do
    if [[ -z "$(git diff --cached --name-only -- "extensions/ritemark/media/$bundle" 2>/dev/null || true)" ]]; then
      UNSTAGED_BUNDLES="$UNSTAGED_BUNDLES $bundle"
    fi
  done
  if [[ -n "$UNSTAGED_BUNDLES" ]]; then
    echo "Webview inputs changed without a bundle change ($UNSTAGED_BUNDLES ) - rebuilding to confirm..."
    if ! (cd extensions/ritemark/webview && npm run build >/dev/null 2>&1); then
      echo "ERROR: Webview inputs changed and the verification rebuild failed"
      ERRORS=$((ERRORS + 1))
    else
      # Whenever the rebuild runs, all four outputs must equal what is staged.
      for output in $OUTPUTS; do
        path="extensions/ritemark/media/$output"
        if [[ "$(file_hash "$path")" == "$(index_hash "$path")" ]]; then
          echo "OK: $output is current (the rebuild reproduced the staged file byte-for-byte)"
        else
          echo "ERROR: Webview production inputs changed but the staged $output is stale!"
          echo "  It has been rebuilt - stage $path and retry."
          ERRORS=$((ERRORS + 1))
        fi
      done
    fi
  fi
fi

# Check 6: Webview bundle contains key components
# Sentinel: 'ai-sidebar' is a stable routing key for the AI sidebar / Agent Library
# (introduced Sprint 53, anchored Sprint 54). If this string is missing, the bundle
# is either stale, stubbed, or has lost the AI panel — block the commit.
# The previous sentinel ('document-header') was retired in Sprint 54's toolbar redesign.
if [[ -f "extensions/ritemark/media/webview.js" ]]; then
  if ! grep -q "ai-sidebar" "extensions/ritemark/media/webview.js"; then
    echo "ERROR: webview.js missing ai-sidebar routing key (bundle stale or AI panel removed)"
    ERRORS=$((ERRORS + 1))
  fi
fi

# Check 6b: the Office preview bundle (Sprint 124) carries the Word viewer, and
# the shared bundle does not. 'ritemark-docx' is the Word viewer's root class;
# 'lastRenderedPageBreak' is docx-preview's own vocabulary.
if [[ -f "extensions/ritemark/media/office-preview.js" ]]; then
  if ! grep -q "ritemark-docx" "extensions/ritemark/media/office-preview.js"; then
    echo "ERROR: office-preview.js missing the Word viewer (ritemark-docx) - bundle stale or stubbed"
    ERRORS=$((ERRORS + 1))
  fi
fi
if grep -q "lastRenderedPageBreak" "extensions/ritemark/media/webview.js" 2>/dev/null; then
  echo "ERROR: webview.js contains the Word renderer; it belongs in office-preview.js only"
  ERRORS=$((ERRORS + 1))
fi
# Sprint 125: the same for PowerPoint. 'ritemark-pptx' is the PowerPoint viewer's root
# class; 'data-pptx-background-image' is the renderer's own attribute.
if [[ -f "extensions/ritemark/media/office-preview.js" ]]; then
  if ! grep -q "ritemark-pptx" "extensions/ritemark/media/office-preview.js"; then
    echo "ERROR: office-preview.js missing the PowerPoint viewer (ritemark-pptx) - bundle stale or stubbed"
    ERRORS=$((ERRORS + 1))
  fi
fi
if grep -q "data-pptx-background-image" "extensions/ritemark/media/webview.js" 2>/dev/null; then
  echo "ERROR: webview.js contains the PowerPoint renderer; it belongs in office-preview.js only"
  ERRORS=$((ERRORS + 1))
fi

# Check 7: Extension compiles (npm run compile = tsc --noEmit, then the esbuild bundle)
# Runs in a subshell, like 7b. From Sprint 08 until 2026-10 this read
# `if ! cd extensions/ritemark && npm run compile`, which bash parses as
# `(! cd ...) && npm run compile`: the compile never ran and the check always passed.
# Without node_modules (a light worktree, a fresh clone) the compile cannot run. That
# blocks the commit when extension sources differ from HEAD, and is reported as
# not proven otherwise -- never a silent pass.
if [[ -d "extensions/ritemark/node_modules" ]]; then
  EXT_COMPILE_LOG=$(mktemp)
  if ! (cd extensions/ritemark && npm run compile --silent > "$EXT_COMPILE_LOG" 2>&1); then
    echo "ERROR: Extension compile failed (tsc --noEmit + esbuild)"
    head -20 "$EXT_COMPILE_LOG"
    echo "  Reproduce with: cd extensions/ritemark && npm run compile"
    ERRORS=$((ERRORS + 1))
  fi
  rm -f "$EXT_COMPILE_LOG"
else
  CHANGED_EXT_SOURCES=$(git diff --name-only HEAD -- \
    "extensions/ritemark/src" \
    "extensions/ritemark/npm-stubs" \
    "extensions/ritemark/package.json" \
    "extensions/ritemark/package-lock.json" \
    "extensions/ritemark/tsconfig.json" \
    "extensions/ritemark/esbuild.config.mjs" 2>/dev/null || true)
  if [[ -n "$CHANGED_EXT_SOURCES" ]]; then
    echo "ERROR: Extension sources changed but extensions/ritemark/node_modules is missing, so the compile cannot run"
    echo "$CHANGED_EXT_SOURCES" | head -5 | sed 's/^/  /'
    echo "  Install with: (cd extensions/ritemark && npm ci --legacy-peer-deps), then retry."
    ERRORS=$((ERRORS + 1))
  else
    echo "NOT PROVEN: extension compile skipped (no extensions/ritemark/node_modules; no extension sources changed vs HEAD)"
  fi
fi

# Check 7b: Webview TypeScript typecheck
# vite build does NOT type-check (it only transpiles) — tsc --noEmit is the only type gate.
# Added 2026-06-02 after 6 type errors shipped invisibly in sprint-77 webview code.
# Runs whenever any webview file is staged (src, tsconfig, package.json).
STAGED_WEBVIEW_ANY=$(git diff --cached --name-only -- "extensions/ritemark/webview" 2>/dev/null || true)
if [[ -n "$STAGED_WEBVIEW_ANY" ]]; then
  WEBVIEW_TC_LOG=$(mktemp)
  if ! (cd extensions/ritemark/webview && npx tsc --noEmit > "$WEBVIEW_TC_LOG" 2>&1); then
    echo "ERROR: Webview TypeScript typecheck failed (vite build does not catch type errors)"
    grep "error TS" "$WEBVIEW_TC_LOG" | head -10
    echo "  Fix errors, verify with: cd extensions/ritemark/webview && npm run typecheck"
    ERRORS=$((ERRORS + 1))
  fi
  rm -f "$WEBVIEW_TC_LOG"
fi

# Check 8: VS Code patches applied cleanly
# All patches in patches/vscode/ must be applied (or already applied) — never partially.
# Reverse-applies and re-applies as a dry-run; "Already applied" means OK.
if [[ -x "./scripts/apply-patches.sh" ]]; then
  if ! ./scripts/apply-patches.sh --dry-run 2>&1 | grep -qE "Already applied|Would apply"; then
    PATCH_OUTPUT=$(./scripts/apply-patches.sh --dry-run 2>&1 || true)
    echo "ERROR: VS Code patches not cleanly applied"
    echo "$PATCH_OUTPUT" | tail -5
    ERRORS=$((ERRORS + 1))
  fi
fi

# Check 9: Settings page is the full implementation (NOT a stub)
# v1.3.0 regression: Settings was replaced with a placeholder, breaking ALL AI features.
# Real implementation is 400+ lines. Anything smaller is a stub or accidental gut.
SETTINGS_FILE="extensions/ritemark/webview/src/components/settings/RitemarkSettings.tsx"
if [[ -f "$SETTINGS_FILE" ]]; then
  SETTINGS_LINES=$(wc -l < "$SETTINGS_FILE" | tr -d ' ')
  if [[ $SETTINGS_LINES -lt 400 ]]; then
    echo "ERROR: $SETTINGS_FILE shrunk to $SETTINGS_LINES lines (need ≥400 — full implementation)"
    echo "  Likely regressed to a stub. Restore from git history."
    ERRORS=$((ERRORS + 1))
  fi
else
  echo "ERROR: $SETTINGS_FILE missing"
  ERRORS=$((ERRORS + 1))
fi

# Check 11: a bundled-runtime version bump must come with a re-verified matrix
#
# Sprint 100. Bumping an agent binary changes behaviour our code depends on in
# ways one successful chat does not exercise — the OpenCode permission gate and
# session/cancel are the two that bite. The matrix is only worth having if it is
# re-measured, so a version change in the manifest without a matching matrix
# update is blocked here.
#
# Evidence comes from ./scripts/verify-agent-runtimes.sh, not from prose.
MANIFEST="extensions/ritemark/binaries/agents/manifest.json"
MATRIX="docs/development/agent-runtime-compatibility.md"
if git diff --cached --name-only | grep -qx "$MANIFEST"; then
  # Only care about version changes, not sha/url churn or formatting.
  OLD_VERSIONS=$(git show HEAD:"$MANIFEST" 2>/dev/null \
    | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const m=JSON.parse(d);console.log(m.runtimes.map(r=>r.agent+'@'+r.version).sort().join(','))}catch{console.log('')}})" 2>/dev/null)
  NEW_VERSIONS=$(git show :"$MANIFEST" 2>/dev/null \
    | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const m=JSON.parse(d);console.log(m.runtimes.map(r=>r.agent+'@'+r.version).sort().join(','))}catch{console.log('')}})" 2>/dev/null)
  if [[ -n "$NEW_VERSIONS" && "$OLD_VERSIONS" != "$NEW_VERSIONS" ]]; then
    if git diff --cached --name-only | grep -qx "$MATRIX"; then
      echo "OK: runtime version change accompanied by a matrix update"
    else
      echo "ERROR: bundled runtime versions changed but $MATRIX was not updated"
      echo "  was: ${OLD_VERSIONS:-<none>}"
      echo "  now: $NEW_VERSIONS"
      echo "  Run ./scripts/verify-agent-runtimes.sh and record the results (including"
      echo "  anything it SKIPS — a skip is 'not proven', not a pass)."
      ERRORS=$((ERRORS + 1))
    fi
  fi
fi

# Check 12: build/worktree governance changes must prove both acceptance and
# rejection paths in real disposable Git repositories before commit.
STAGED_BUILD_GUARDS=$(git diff --cached --name-only | grep -E '^((scripts/(verify-release-source|create-release-worktree|test-release-source-integrity|test-worktree-hygiene)\.sh|scripts/(build-provenance|worktree-hygiene|vscode-derived-state)\.mjs|scripts/(build-prod|build-prod-windows|release-preflight|validate-build-output)\.sh)|\.github/workflows/build-)' || true)
if [[ -n "$STAGED_BUILD_GUARDS" ]]; then
  if ! ./scripts/test-release-source-integrity.sh; then
    echo "ERROR: Release source/provenance guard tests failed"
    ERRORS=$((ERRORS + 1))
  fi
  if ! ./scripts/test-worktree-hygiene.sh; then
    echo "ERROR: Worktree hygiene tests failed"
    ERRORS=$((ERRORS + 1))
  fi
fi

# Check 13: notarize-dmg.sh must exit non-zero on every Apple refusal or failed
# verification. Stubbed Apple tools — no submission is made.
if git diff --cached --name-only | grep -qE '^scripts/(notarize-dmg|test-notarize-dmg)\.sh$'; then
  if ! ./scripts/test-notarize-dmg.sh; then
    echo "ERROR: notarize-dmg.sh exit-status tests failed"
    ERRORS=$((ERRORS + 1))
  fi
fi

# Check 14: no VS Code patch builds on another patch's lines (Sprint 132, E1).
# Text only, so it runs without the vscode/ submodule.
if ! node ./scripts/check-patch-stacking.mjs; then
  echo "ERROR: a patch in patches/vscode/ builds on another patch's lines"
  ERRORS=$((ERRORS + 1))
fi

# Summary
if [[ $ERRORS -gt 0 ]]; then
  echo ""
  echo "PRE-COMMIT VALIDATION FAILED: $ERRORS error(s)"
  echo "Fix issues before committing."
  exit 2  # Exit 2 = block the operation in Claude Code hooks
fi

echo "Pre-commit validation passed"
exit 0
