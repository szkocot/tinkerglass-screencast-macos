#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -m)" == arm64 ]] || { echo "Build on an Apple Silicon Mac." >&2; exit 1; }
sandbox=()
[[ "${SWIFT_DISABLE_NESTED_SANDBOX:-0}" == 0 ]] || sandbox+=(--disable-sandbox)
if ((${#sandbox[@]})); then
  swift build "${sandbox[@]}" -c release --arch arm64
  bin="$(swift build "${sandbox[@]}" -c release --arch arm64 --show-bin-path)"
else
  swift build -c release --arch arm64
  bin="$(swift build -c release --arch arm64 --show-bin-path)"
fi
mkdir -p dist
stage="$(mktemp -d "dist/.app.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
app="$stage/TinkerGlass Screen Cast.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp Resources/AppIcon.icns "$app/Contents/Resources/AppIcon.icns"
cp "$bin/ScreenCast" "$app/Contents/MacOS/ScreenCast"
cp Resources/Info.plist "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist"
[[ "$(lipo -archs "$app/Contents/MacOS/ScreenCast")" == arm64 ]]
codesign --force --sign - "$app"
codesign --verify --strict "$app"
ditto -c -k --norsrc --noextattr --keepParent "$app" "$stage/tinkerglass-screencast-macos-arm64.zip"
rm -rf -- "dist/TinkerGlass Screen Cast.app"
mv "$app" "dist/TinkerGlass Screen Cast.app"
mv "$stage/tinkerglass-screencast-macos-arm64.zip" dist/
ls -lh dist/tinkerglass-screencast-macos-arm64.zip
