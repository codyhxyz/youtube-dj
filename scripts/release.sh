#!/usr/bin/env bash
# Publish a release: Xcode Cloud builds the pushed commit, then this Mac signs, notarizes, tests and uploads it.
#   npm run release            # version from package.json → tag v<version>
# Needs: the mac-ship tool, Xcode signed in to the team's Account Holder (signing uses Apple's cloud-managed
# Developer ID certificate, so there is none in the keychain), and the App Store Connect API key in ~/.asc/config.json.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
APP="$HOME/Library/Caches/mac-ship/youtube-dj/YouTube DJ.app"
DMG="dist/YouTube-DJ-arm64.dmg"

eval "$(python3 -c "
import json, os
c = json.load(open(os.path.expanduser('~/.asc/config.json')))
print(f\"KEY='{c['private_key_path']}' KEY_ID='{c['key_id']}' ISSUER='{c['issuer_id']}'\")")"

[[ -z "$(git status --porcelain)" ]] || { echo "Working tree is dirty; commit first" >&2; exit 1; }
git fetch --quiet --tags origin
SHA=$(git rev-parse HEAD)
[[ "$SHA" == "$(git rev-parse origin/main)" ]] || { echo "HEAD is not origin/main; push first" >&2; exit 1; }
[[ -z "$(git tag -l "$TAG")" ]] || { echo "$TAG is already released; bump the version" >&2; exit 1; }
NOTES=$(awk -v v="$VERSION" '$0 ~ "^## " v {f=1; next} /^## / && f {exit} f' CHANGELOG.md)
[[ -n "$NOTES" ]] || { echo "CHANGELOG.md has no '## $VERSION' section" >&2; exit 1; }

# notarytool exits 0 even when Apple rejects the upload, so check the status it reports.
notarize() {
  local out
  out=$(xcrun notarytool submit "$1" --key "$KEY" --key-id "$KEY_ID" --issuer "$ISSUER" --wait 2>&1)
  echo "$out"
  if ! grep -q "status: Accepted" <<<"$out"; then
    xcrun notarytool log "$(sed -n 's/^ *id: //p' <<<"$out" | head -1)" \
      --key "$KEY" --key-id "$KEY_ID" --issuer "$ISSUER" >&2
    return 1
  fi
}

echo "==> Building $TAG on Xcode Cloud and signing it with Developer ID"
rm -rf dist && mkdir dist
~/.claude/skills/mac-ship/mac-ship build
BUILT=$(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")
[[ "$BUILT" == "$VERSION" ]] || { echo "The cloud built $BUILT, not $VERSION" >&2; exit 1; }

echo "==> Notarizing and stapling the app"
ditto -c -k --keepParent "$APP" dist/app.zip
notarize dist/app.zip
xcrun stapler staple "$APP"
spctl --assess --type execute --verbose=4 "$APP"

echo "==> Packing the DMG"
npx electron-builder --mac dmg --arm64 --prepackaged "$APP"

echo "==> Notarizing the DMG while testing the notarized app on a clean PATH"
notarize "$DMG" > dist/notarize-dmg.log 2>&1 &
NOTARIZE_PID=$!
YTDJ_PACKAGED_APP="$APP" npx playwright test
wait "$NOTARIZE_PID" || { cat dist/notarize-dmg.log >&2; exit 1; }
xcrun stapler staple "$DMG"

echo "==> Verifying the app inside the DMG"
MOUNT=$(mktemp -d)
hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MOUNT" >/dev/null
trap 'hdiutil detach "$MOUNT" >/dev/null 2>&1 || true' EXIT
codesign --verify --deep --strict "$MOUNT/YouTube DJ.app"
xcrun stapler validate "$MOUNT/YouTube DJ.app"
spctl --assess --type execute --verbose=4 "$MOUNT/YouTube DJ.app"

echo "==> Publishing $TAG"
gh release create "$TAG" "$DMG" --target "$SHA" --title "YouTube DJ $VERSION" --notes "$NOTES" --latest
