#!/bin/bash
# Runs inside the Xcode build: builds the Electron app and puts it where Xcode expects its own.
# Xcode then signs the outer app; the Developer ID export re-signs everything inside it.
set -euo pipefail
cd "$SRCROOT"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

rm -rf out dist
npm run build
# Ad-hoc signed with the hardened runtime and entitlements, which the Developer ID export keeps.
npx electron-builder --mac dir --arm64 -c.mac.hardenedRuntime=true

APP="$TARGET_BUILD_DIR/$WRAPPER_NAME"
rm -rf "$APP"
ditto "dist/mac-arm64/$WRAPPER_NAME" "$APP"
