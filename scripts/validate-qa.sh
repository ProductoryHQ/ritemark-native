#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

cd "$PROJECT_ROOT"

echo "Running Codex QA validation..."
node "$PROJECT_ROOT/scripts/validate-agent-runtime-manifest.mjs"
node --test "$PROJECT_ROOT/scripts/list-agent-runtime-files.test.mjs"
node --test "$PROJECT_ROOT/scripts/copy-extension-for-target.test.mjs"
node --test "$PROJECT_ROOT/scripts/extract-runtime-artifact.test.mjs"
node --test "$PROJECT_ROOT/scripts/validate-agent-runtime-manifest.test.mjs"
node --test "$PROJECT_ROOT/scripts/verify-codex-methods.test.mjs"
bash "$PROJECT_ROOT/scripts/test-agent-runtime-manifest-path.sh"
node --test "$PROJECT_ROOT/scripts/windows-extension-staging.test.mjs"
node --test "$PROJECT_ROOT/scripts/tree-sha256.test.mjs"
node --test "$PROJECT_ROOT/scripts/release-tier-paths.test.mjs"
node --test "$PROJECT_ROOT/scripts/list-unshipped-extension-changes.test.mjs"
bash "$PROJECT_ROOT/scripts/build-dev-webview-if-needed.sh" "$PROJECT_ROOT/extensions/ritemark"
node --test "$PROJECT_ROOT/scripts/third-party-notices.test.mjs"
node --test "$PROJECT_ROOT/scripts/macos-extension-provenance.test.mjs"
node --test "$PROJECT_ROOT/scripts/build-provenance.test.mjs"
node --test "$PROJECT_ROOT/scripts/qa/first-frame-moves.test.mjs"
node --test "$PROJECT_ROOT/scripts/qa/frame-places.test.mjs"
node --test "$PROJECT_ROOT/scripts/qa/with-test-keys.test.mjs"
node --test "$PROJECT_ROOT/scripts/check-frame-manifest.test.mjs"
node --test "$PROJECT_ROOT/scripts/generate-update-feed.test.mjs" "$PROJECT_ROOT/scripts/publish-legacy-2.4-release.test.mjs"
bash "$PROJECT_ROOT/scripts/test-stage-extension-for-shell-build.sh"
"$PROJECT_ROOT/scripts/test-dev-extension-link.sh"
"$PROJECT_ROOT/scripts/test-release-source-integrity.sh"
"$PROJECT_ROOT/scripts/test-worktree-hygiene.sh"
"$PROJECT_ROOT/scripts/test-stamp-deck-document-type.sh"
"$PROJECT_ROOT/.claude/hooks/pre-commit-validator.sh"
"$PROJECT_ROOT/scripts/validate-chrome-fast.sh"

CHANGED_FILES="$(
  {
    git diff --name-only --cached 2>/dev/null || true
    git diff --name-only 2>/dev/null || true
  } | sort -u
)"

if printf '%s\n' "$CHANGED_FILES" | grep -Eq '^(extensions/ritemark/src/flows/|extensions/ritemark/webview/src/components/flows/|\.ritemark/flows/)'; then
  echo "Flow-related changes detected; running targeted flow tests..."
  (
    cd "$PROJECT_ROOT/extensions/ritemark"
    npx tsx src/flows/flowTypes.test.ts
    npx tsx src/flows/FlowExecutor.test.ts
    npx tsx src/flows/nodes/ClaudeCodeNodeExecutor.test.ts
    npx tsx src/flows/FlowIntegration.test.ts
  )
fi

if printf '%s\n' "$CHANGED_FILES" | grep -Eq '^(extensions/ritemark/src/(agent/|codex/|acp/|runtime/(RitemarkToolsInjector|ritemarkTools|RitemarkIpcServer))|extensions/ritemark/src/views/UnifiedViewProvider\.ts|extensions/ritemark/webview/src/components/ai-sidebar/)'; then
  echo "Agent lifecycle changes detected; running targeted lifecycle tests..."
  (
    cd "$PROJECT_ROOT/extensions/ritemark"
    npx tsx src/runtime/runtimeErrorPresentation.test.ts
    npx tsx src/agent/AgentRunner.test.ts
    npx tsx src/agent/ClaudeCodeRuntime.test.ts
    npx tsx src/codex/CodexRuntime.test.ts
    npx tsx src/acp/acpManager.test.ts
    npx tsx src/acp/AcpRuntime.test.ts
    npx tsx src/runtime/ritemarkTools.test.ts
    npx tsx src/browser/browserActionTools.test.ts
    npx tsx src/conversations/types.test.ts
    npx tsx src/codex/codexApproval.test.ts
    npx tsx webview/src/components/ai-sidebar/lifecycle.test.ts
    npx tsx webview/src/components/ai-sidebar/conversationReset.test.ts
    npx tsx webview/src/components/ai-sidebar/conversationModel.test.ts
    npx tsx webview/src/components/ai-sidebar/runtimeSwitching.test.ts
    npx tsx webview/src/components/ai-sidebar/bootstrapStorageIsolation.test.ts
    npx tsx webview/src/components/ai-sidebar/modelPresentation.test.ts
    npx tsx webview/src/components/ai-sidebar/chatHistoryStorageQuota.test.ts
    npx tsx webview/src/components/ai-sidebar/conversationProjection.test.ts
  )
fi

if printf '%s\n' "$CHANGED_FILES" | grep -Eq '^extensions/ritemark/src/ai/(modelConfig|modelCatalog/)'; then
  echo "Model catalog changes detected; running targeted model tests..."
  (
    cd "$PROJECT_ROOT/extensions/ritemark"
    npx tsx src/ai/modelConfig.test.ts
    npx tsx src/ai/modelCatalog/providerDiscovery.test.ts
    npx tsx src/ai/modelCatalog/modelCatalog.test.ts
    npx tsx webview/src/config/modelConfig.test.ts
  )
fi

if printf '%s\n' "$CHANGED_FILES" | grep -Eq '^(extensions/ritemark/src/editorSync/|extensions/ritemark/webview/src/(components/Editor\.tsx|documentSyncReducer|editorValueReconciliation))'; then
  echo "Editor synchronization changes detected; running targeted editor tests..."
  (
    cd "$PROJECT_ROOT/extensions/ritemark"
    npm run test:editor-sync
  )
fi

if printf '%s\n' "$CHANGED_FILES" | grep -Eq '^(extensions/ritemark/webview/patches/|extensions/ritemark/webview/src/utils/securityBackports\.test\.ts|extensions/ritemark/(package|webview/package)(-lock)?\.json)$'; then
  echo "Security backport inputs detected; running targeted security regression..."
  (
    cd "$PROJECT_ROOT/extensions/ritemark"
    npm run test:security-backports
  )
fi

echo "Codex QA validation passed"
