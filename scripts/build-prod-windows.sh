#!/bin/bash
#
# build-prod-windows.sh - Build RiteMark for Windows x64
#
# This script builds a production version of RiteMark for Windows.
# Prerequisites:
#   - Node.js matching vscode/.nvmrc
#   - Python 3.11
#   - Visual Studio 2022/2026 with C++ build tools
#   - Yarn
#
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
VSCODE_DIR="$ROOT_DIR/vscode"
EXTENSION_DIR="$ROOT_DIR/extensions/ritemark"
BUILD_OUTPUT="$ROOT_DIR/VSCode-win32-x64"
REQUIRED_NODE_VERSION="$(tr -d '[:space:]' < "$VSCODE_DIR/.nvmrc" 2>/dev/null || true)"

use_repo_node() {
    local nvm_sh="${NVM_DIR:-$HOME/.nvm}/nvm.sh"

    if [[ -z "$REQUIRED_NODE_VERSION" || ! -s "$nvm_sh" ]]; then
        return
    fi

    local current_version
    current_version=$(node -v 2>/dev/null || true)
    if [[ "$current_version" == "v$REQUIRED_NODE_VERSION" ]]; then
        return
    fi

    export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
    # shellcheck disable=SC1090
    source "$nvm_sh"
    nvm use "$REQUIRED_NODE_VERSION" >/dev/null
}

use_repo_node

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}========================================"
echo "RiteMark Windows Build Script"
echo "========================================${NC}"
echo ""

# The local Windows production path follows the same clean-source contract as
# macOS. CI performs this check immediately after checkout as well.
"$ROOT_DIR/scripts/verify-release-source.sh" \
    --repo "$ROOT_DIR" --target win32-x64 --phase pristine

# Step 1: Check prerequisites
echo -e "${YELLOW}Step 1: Checking prerequisites...${NC}"

# Check Node version
NODE_VERSION=$(node -v)
echo "  Node.js: $NODE_VERSION"
if [[ -n "$REQUIRED_NODE_VERSION" && "$NODE_VERSION" != "v$REQUIRED_NODE_VERSION" ]]; then
    echo -e "${YELLOW}  Warning: Node.js $REQUIRED_NODE_VERSION from vscode/.nvmrc is recommended${NC}"
fi

# Check yarn
if command -v yarn &> /dev/null; then
    echo "  Yarn: $(yarn -v)"
else
    echo -e "${RED}  Error: Yarn not found. Install with: npm install -g yarn${NC}"
    exit 1
fi

# Check Python
if command -v python &> /dev/null; then
    echo "  Python: $(python --version)"
else
    echo -e "${RED}  Error: Python not found${NC}"
    exit 1
fi

echo ""

# Sprint 64 Phase D: fetch bundled agent runtimes before any extension copy
# so binaries propagate into vscode/extensions/ritemark via the cp in Step 3.
echo -e "${YELLOW}Step 1.5: Fetching bundled agent runtimes (win32-x64)...${NC}"
cd "$ROOT_DIR"
if ! ./scripts/fetch-agent-runtimes.sh --platform win32 --arch x64; then
    echo -e "${RED}  ERROR: fetch-agent-runtimes failed${NC}"
    exit 1
fi
echo ""

# Step 2: Apply patches
echo -e "${YELLOW}Step 2: Applying patches...${NC}"
cd "$ROOT_DIR"
if [ -f "./scripts/apply-patches.sh" ]; then
    ./scripts/apply-patches.sh
fi
"$ROOT_DIR/scripts/verify-release-source.sh" \
    --repo "$ROOT_DIR" --target win32-x64 --phase patched
echo ""

# Step 3: Copy extension (not symlink) for Windows build
echo -e "${YELLOW}Step 3: Copying RiteMark extension...${NC}"
cd "$VSCODE_DIR"

# Remove existing extension (symlink or directory)
if [ -L "extensions/ritemark" ] || [ -d "extensions/ritemark" ]; then
    rm -rf "extensions/ritemark"
    echo "  Removed existing extension"
fi

# Copy a target-only extension without mutating or importing foreign native
# payloads from the canonical source tree.
node "$ROOT_DIR/scripts/copy-extension-for-target.mjs" \
    --source "$EXTENSION_DIR" \
    --destination "$VSCODE_DIR/extensions/ritemark" \
    --target win32-x64

# Floor the BUNDLED extension's version to X.Y.Z-0 so over-the-air X.Y.Z-ext.N
# patches win VS Code's extension scanner (GH #142). gulp bundles this copy into
# the app. Shared with the CI workflows via scripts/floor-bundled-extension.sh.
FLOOR_BASE=$(grep '"ritemarkVersion"' "$ROOT_DIR/branding/product.json" | sed 's/.*"ritemarkVersion"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/')
if [ -z "$FLOOR_BASE" ]; then
    echo -e "${RED}ERROR: could not read ritemarkVersion from branding/product.json to floor bundled extension${NC}"
    exit 1
fi
"$ROOT_DIR/scripts/floor-bundled-extension.sh" "extensions/ritemark" "$FLOOR_BASE"
echo ""

# Step 4: Compile extension
echo -e "${YELLOW}Step 4: Compiling RiteMark extension...${NC}"
cd "$VSCODE_DIR/extensions/ritemark"
npm ci --legacy-peer-deps
(
    cd webview
    npm ci
    rm -f ../media/{webview,office-preview}.{js,NOTICES.txt}
    npm run build
)
"$ROOT_DIR/scripts/check-webview-bundles.sh" media
rm -rf webview/node_modules
# Sprints 119/195: a release compile must carry Google OAuth and Telegram identity (from the
# environment or ~/.config/ritemark/release.env); esbuild refuses without it.
# shellcheck source=scripts/google-oauth-release-env.sh
source "$ROOT_DIR/scripts/google-oauth-release-env.sh"
ritemark_load_google_oauth_env
npm run compile
node "$ROOT_DIR/scripts/check-google-oauth-build.mjs" out/extension.js
node "$ROOT_DIR/scripts/check-telegram-app-build.mjs" --warn-if-missing out/phone/phoneHost.js
echo -e "${GREEN}  Extension compiled${NC}"
echo ""

# Step 5: Copy branding (product.json + Windows icons)
echo -e "${YELLOW}Step 5: Copying branding...${NC}"
cd "$ROOT_DIR"
if [ -f "branding/product.json" ]; then
    cp "branding/product.json" "$VSCODE_DIR/product.json"
    echo "  Copied product.json"
fi

# Copy Windows icon resources (taskbar, Start menu tiles)
if [ -f "branding/icons/icon.ico" ]; then
    cp "branding/icons/icon.ico" "$VSCODE_DIR/resources/win32/code.ico"
    echo "  Copied icon.ico → resources/win32/code.ico (taskbar icon)"
fi
if [ -f "branding/win32/tile_70x70.png" ]; then
    cp "branding/win32/tile_70x70.png" "$VSCODE_DIR/resources/win32/code_70x70.png"
    echo "  Copied tile_70x70.png → resources/win32/code_70x70.png"
fi
if [ -f "branding/win32/tile_150x150.png" ]; then
    cp "branding/win32/tile_150x150.png" "$VSCODE_DIR/resources/win32/code_150x150.png"
    echo "  Copied tile_150x150.png → resources/win32/code_150x150.png"
fi
echo ""

# Step 6: Install VS Code dependencies
echo -e "${YELLOW}Step 6: Installing frozen VS Code dependencies...${NC}"
cd "$VSCODE_DIR"
npm ci
echo ""

# Step 7: Build VS Code for Windows x64
echo -e "${YELLOW}Step 7: Building VS Code for Windows x64...${NC}"
echo "  This may take 20-30 minutes..."
# product.json's commit is Ritemark's source commit, as in the build provenance (Sprint 135 E5, patch 004's
# getVersion.ts). Since VS Code 1.142 an app without a commit looks for its node modules outside node_modules.asar,
# and the terminal and code highlighting break; validate-build-output.sh Check 5e fails such a build.
RITEMARK_SOURCE_COMMIT="$(git -C "$ROOT_DIR" rev-parse HEAD)"
export RITEMARK_SOURCE_COMMIT
yarn gulp vscode-win32-x64-min
echo ""

# Step 8 (the Getting Started page's logo fix) retired with the page in Sprint 133.

# Step 9: Verify build
echo -e "${YELLOW}Step 9: Verifying build...${NC}"
cd "$ROOT_DIR"

if [ -d "$BUILD_OUTPUT" ]; then
    echo -e "${GREEN}  Build directory exists: $BUILD_OUTPUT${NC}"
else
    echo -e "${RED}  Error: Build directory not found${NC}"
    exit 1
fi

# Bind the finished app to the exact source, VS Code submodule, patch stack,
# lockfiles, runtime manifest, and branding inputs used for this build.
node "$ROOT_DIR/scripts/build-provenance.mjs" \
    --write --repo "$ROOT_DIR" --target win32-x64 --app "$BUILD_OUTPUT"
node "$ROOT_DIR/scripts/build-provenance.mjs" \
    --verify --repo "$ROOT_DIR" --target win32-x64 --app "$BUILD_OUTPUT"

# Check for RiteMark.exe or Code - OSS.exe
if [ -f "$BUILD_OUTPUT/RiteMark.exe" ]; then
    echo -e "${GREEN}  Found: RiteMark.exe${NC}"
elif [ -f "$BUILD_OUTPUT/Code - OSS.exe" ]; then
    echo -e "${YELLOW}  Found: Code - OSS.exe (not RiteMark branded)${NC}"
else
    echo -e "${RED}  Error: No executable found${NC}"
    exit 1
fi

# Check extension in build output
if [ -d "$BUILD_OUTPUT/resources/app/extensions/ritemark" ]; then
    echo -e "${GREEN}  Extension folder exists in build${NC}"

    # Check for extension.js
    if [ -f "$BUILD_OUTPUT/resources/app/extensions/ritemark/out/extension.js" ]; then
        echo -e "${GREEN}  extension.js found${NC}"
    else
        echo -e "${RED}  extension.js missing!${NC}"
    fi

    # Check for webview bundle
    if [ -f "$BUILD_OUTPUT/resources/app/extensions/ritemark/media/webview.js" ]; then
        SIZE=$(stat -c%s "$BUILD_OUTPUT/resources/app/extensions/ritemark/media/webview.js" 2>/dev/null || stat -f%z "$BUILD_OUTPUT/resources/app/extensions/ritemark/media/webview.js" 2>/dev/null)
        if [ "$SIZE" -gt 500000 ]; then
            echo -e "${GREEN}  webview.js: ${SIZE} bytes (OK)${NC}"
        else
            echo -e "${RED}  webview.js: ${SIZE} bytes (TOO SMALL!)${NC}"
        fi
    else
        echo -e "${RED}  webview.js missing!${NC}"
    fi

    # Sprint 124: the Office preview (Word) bundle
    if [ -s "$BUILD_OUTPUT/resources/app/extensions/ritemark/media/office-preview.js" ]; then
        echo -e "${GREEN}  office-preview.js found${NC}"
    else
        echo -e "${RED}  office-preview.js missing!${NC}"
    fi
else
    echo -e "${RED}  Extension folder missing in build!${NC}"
fi

if [ -f "$BUILD_OUTPUT/resources/app/extensions/ritemark/media/welcome/welcome-hero.jpg" ] && [ -f "$BUILD_OUTPUT/resources/app/extensions/ritemark/sample-project/Leadership programme/Brief.md" ]; then
    echo -e "${GREEN}  Welcome assets and sample project present${NC}"
else
    echo -e "${RED}  Welcome assets or sample project missing in build!${NC}"
fi

echo ""
echo -e "${BLUE}========================================"
echo "Build Complete!"
echo "========================================${NC}"
echo ""
echo "To run: $BUILD_OUTPUT/RiteMark.exe"
echo ""
