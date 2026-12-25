#!/bin/zsh
# Builds build/Luma.app (arm64). Signed with the stable identity when run through
# scripts/setup-signing.sh release, otherwise ad-hoc. Needs Node and the Xcode Command Line Tools.
set -e
cd "${0:A:h}/.."

# Decided before anything is built or removed: once the stable identity exists, build/Luma.app
# must not silently become ad-hoc again (macOS would treat it as another app).
app=${LUMA_APP_OUT:-build/Luma.app}
identity=- signopts=()
if [ -n "$LUMA_SIGNING_KEYCHAIN" ]; then
  identity=$(security find-identity -p codesigning "$LUMA_SIGNING_KEYCHAIN" | awk '/"Luma Release Signing"/ { print $2; exit }')
  [ -n "$identity" ] || { echo "İmza kimliği bulunamadı."; exit 1; }
  signopts=(--keychain "$LUMA_SIGNING_KEYCHAIN")
elif [[ $app == build/Luma.app && -f $HOME/Library/Keychains/luma-signing.keychain-db && $LUMA_SIGN != adhoc ]]; then
  echo "Sabit imza için: ./scripts/setup-signing.sh release   (bilerek ad-hoc istiyorsan LUMA_SIGN=adhoc)"
  exit 1
fi

(cd ui && { [ -d node_modules ] || npm ci; } && npm run build)
swift build -c release

[[ $app == */Luma.app ]] || { echo "LUMA_APP_OUT .../Luma.app olmalı"; exit 1; }
rm -rf $app
mkdir -p $app/Contents/MacOS $app/Contents/Resources $app/Contents/Frameworks
cp .build/release/Luma $app/Contents/MacOS/Luma
strip -S $app/Contents/MacOS/Luma 2>/dev/null
# The compiler adds the build machine's toolchain folder; macOS 14 has the Swift runtime itself.
for p in $(otool -l $app/Contents/MacOS/Luma | awk '/LC_RPATH/ { getline; getline; print $2 }' | grep -E '^/(Library/Developer|Applications/Xcode)' || true); do
  install_name_tool -delete_rpath $p $app/Contents/MacOS/Luma 2>/dev/null
done
sparkle=$app/Contents/Frameworks/Sparkle.framework
ditto .build/artifacts/sparkle/Sparkle/Sparkle.xcframework/macos-arm64_x86_64/Sparkle.framework $sparkle
# Sparkle's XPC services are for sandboxed apps; headers are for compiling.
rm -rf $sparkle/XPCServices $sparkle/Versions/B/XPCServices $sparkle/{Headers,PrivateHeaders,Modules} $sparkle/Versions/B/{Headers,PrivateHeaders,Modules}
cp -R Resources/licenses $app/Contents/Resources/licenses
cp Resources/Info.plist $app/Contents/Info.plist
cp Resources/luma-intro-4k-full.mp4 $app/Contents/Resources/
cp -R ui/dist $app/Contents/Resources/ui
[ -d vendor/vlc ] || ./scripts/vendor-vlc.sh
cp -R vendor/vlc $app/Contents/Resources/vlc

set_dir=$(mktemp -d)/Luma.iconset
mkdir $set_dir
for s in 16 32 128 256 512; do
  sips -z $s $s Resources/icon-source.png --out $set_dir/icon_${s}x${s}.png >/dev/null
  sips -z $((s*2)) $((s*2)) Resources/icon-source.png --out $set_dir/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns $set_dir -o $app/Contents/Resources/Luma.icns

# Inside out: Sparkle's helpers, the framework, then the app.
# Hardened runtime blocks code injection through DYLD_* and debugger attach, which is what would
# otherwise let another program borrow Luma's access to its Keychain item.
for part in $sparkle/Versions/B/Autoupdate $sparkle/Versions/B/Updater.app $sparkle; do
  codesign --force --options runtime $signopts --sign $identity $part
done
codesign --force --options runtime --entitlements Resources/Luma.entitlements $signopts --sign $identity $app
codesign --verify --deep --strict $app
echo "$app ready ($([ $identity != - ] && echo "Luma Release Signing" || echo "ad-hoc"))"
