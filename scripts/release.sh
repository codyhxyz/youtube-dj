#!/usr/bin/env bash
# Build, sign with Developer ID, notarize, staple, verify, test, and publish a GitHub release.
#   npm run release            # version from package.json → tag v<version>
# Needs: Xcode signed in to the team's Account Holder (signing uses Apple's cloud-managed Developer ID
# certificate, so there is none in the keychain), and an App Store Connect API key for notarytool
# (APPLE_API_KEY / APPLE_API_KEY_ID / APPLE_API_ISSUER, or the defaults read from ~/.asc/config.json).
set -euo pipefail
cd "$(dirname "$0")/.."

TEAM=DV6HKHC773
BUNDLE_ID=xyz.codyh.youtubedj
VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"
BUILT="dist/mac-arm64/YouTube DJ.app"
ARCHIVE="dist/YouTube DJ.xcarchive"
APP="dist/signed/YouTube DJ.app"
DMG="dist/YouTube-DJ-arm64.dmg"

if [[ -z "${APPLE_API_KEY:-}" ]]; then
  eval "$(python3 -c "
import json, os
c = json.load(open(os.path.expanduser('~/.asc/config.json')))
print(f\"export APPLE_API_KEY='{c['private_key_path']}' APPLE_API_KEY_ID='{c['key_id']}' APPLE_API_ISSUER='{c['issuer_id']}'\")")"
fi

[[ -z "$(git status --porcelain)" ]] || { echo "Working tree is dirty; commit first" >&2; exit 1; }
# GitHub's email privacy setting rejects the tag push (GH007) if this commit carries a private address.
# Check now, not after the notarization wait.
if git log -1 --format='%ae%n%ce' | grep -qv '@users\.noreply\.github\.com$'; then
  echo "HEAD must use your GitHub no-reply email, or GitHub will reject the release tag" >&2; exit 1
fi

# notarytool exits 0 even when Apple rejects the upload, so check the status it reports.
notarize() {
  local out
  out=$(xcrun notarytool submit "$1" --key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait 2>&1)
  echo "$out"
  if ! grep -q "status: Accepted" <<<"$out"; then
    xcrun notarytool log "$(sed -n 's/^ *id: //p' <<<"$out" | head -1)" \
      --key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" >&2
    return 1
  fi
}

echo "==> Building $TAG"
rm -rf dist
npm run build
# Ad-hoc signed with the hardened runtime and entitlements; the export below re-signs and keeps both.
npx electron-builder --mac dir --arm64 -c.mac.hardenedRuntime=true

echo "==> Signing with the team's Developer ID through Xcode"
mkdir -p "$ARCHIVE/Products/Applications"
ditto "$BUILT" "$ARCHIVE/Products/Applications/YouTube DJ.app"
cat > "$ARCHIVE/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>ApplicationProperties</key><dict>
    <key>ApplicationPath</key><string>Applications/YouTube DJ.app</string>
    <key>Architectures</key><array><string>arm64</string></array>
    <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
    <key>CFBundleShortVersionString</key><string>$VERSION</string>
    <key>CFBundleVersion</key><string>$VERSION</string>
    <key>Team</key><string>$TEAM</string>
  </dict>
  <key>ArchiveVersion</key><integer>2</integer>
  <key>CreationDate</key><date>$(date -u +%Y-%m-%dT%H:%M:%SZ)</date>
  <key>Name</key><string>YouTube DJ</string>
  <key>SchemeName</key><string>YouTube DJ</string>
</dict></plist>
PLIST
cat > dist/export.plist <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>developer-id</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$TEAM</string>
</dict></plist>
PLIST
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath dist/signed \
  -exportOptionsPlist dist/export.plist -allowProvisioningUpdates
codesign --verify --deep --strict --verbose=2 "$APP"

echo "==> Notarizing and stapling the app"
ditto -c -k --keepParent "$APP" dist/app.zip
notarize dist/app.zip
xcrun stapler staple "$APP"
spctl --assess --type execute --verbose=4 "$APP"

echo "==> Building the DMG"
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
git tag -f "$TAG"
git push -f origin "$TAG"
awk -v v="$VERSION" '$0 ~ "^## " v {f=1; next} /^## / && f {exit} f' CHANGELOG.md > dist/notes.md
if gh release view "$TAG" >/dev/null 2>&1; then
  gh release upload "$TAG" "$DMG" --clobber
  gh release edit "$TAG" --notes-file dist/notes.md
else
  gh release create "$TAG" "$DMG" --title "YouTube DJ $VERSION" --notes-file dist/notes.md --latest
fi
echo "==> Done: https://github.com/codyhxyz/youtube-dj/releases/tag/$TAG"
