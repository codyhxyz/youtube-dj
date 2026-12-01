#!/usr/bin/env bash
# Build, sign with Developer ID, notarize, staple, verify, test, and publish a GitHub release.
#   npm run release            # version from package.json → tag v<version>
# Needs: a "Developer ID Application" identity in the keychain, and an App Store Connect API key
# (APPLE_API_KEY / APPLE_API_KEY_ID / APPLE_API_ISSUER, or the defaults read from ~/.asc/config.json).
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
APP="dist/mac-arm64/YouTube DJ.app"
DMG="dist/YouTube-DJ-arm64.dmg"

IDENTITY=$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)
[[ -n "$IDENTITY" ]] || { echo "No 'Developer ID Application' identity in the keychain" >&2; exit 1; }

if [[ -z "${APPLE_API_KEY:-}" ]]; then
  eval "$(python3 -c "
import json, os
c = json.load(open(os.path.expanduser('~/.asc/config.json')))
print(f\"export APPLE_API_KEY='{c['private_key_path']}' APPLE_API_KEY_ID='{c['key_id']}' APPLE_API_ISSUER='{c['issuer_id']}'\")")"
fi

git diff --quiet && git diff --cached --quiet || { echo "Working tree is dirty; commit first" >&2; exit 1; }

echo "==> $TAG, signing as: $IDENTITY"
rm -rf dist
npm run build
# electron-builder wants the identity without the "Developer ID Application: " prefix.
npx electron-builder --mac --arm64 \
  -c.mac.identity="${IDENTITY#Developer ID Application: }" \
  -c.mac.hardenedRuntime=true \
  -c.mac.notarize=true

echo "==> Notarizing and stapling the DMG"
codesign --sign "$IDENTITY" --timestamp "$DMG"
xcrun notarytool submit "$DMG" --key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait
xcrun stapler staple "$DMG"

echo "==> Verifying"
codesign --verify --deep --strict --verbose=2 "$APP"
xcrun stapler validate "$APP"
xcrun stapler validate "$DMG"
spctl --assess --type execute --verbose=4 "$APP"
spctl --assess --type open --context context:primary-signature --verbose=4 "$DMG"

echo "==> Testing the notarized app on a clean PATH"
YTDJ_PACKAGED_APP="$APP" npx playwright test

echo "==> Publishing $TAG"
git tag -f "$TAG"
git push -f origin "$TAG"
NOTES_FILE=$(mktemp)
awk -v v="$VERSION" '$0 ~ "^## " v {f=1; next} /^## / && f {exit} f' CHANGELOG.md > "$NOTES_FILE"
if gh release view "$TAG" >/dev/null 2>&1; then
  gh release upload "$TAG" "$DMG" --clobber
  gh release edit "$TAG" --notes-file "$NOTES_FILE"
else
  gh release create "$TAG" "$DMG" --title "YouTube DJ $VERSION" --notes-file "$NOTES_FILE" --latest
fi
echo "==> Done: https://github.com/codyhxyz/youtube-dj/releases/tag/$TAG"
