#!/bin/zsh
# Builds everything a release needs into build/release/<version>/:
#   Luma-<version>-arm64.dmg   for a first install
#   Luma-<version>-arm64.zip   for Sparkle, signed with the EdDSA key
#   appcast.xml                signed feed pointing at the zip
# The private key stays in the login Keychain (account "luma-macos"). Nothing is uploaded.
# usage: scripts/release.sh            (version and build number come from Resources/Info.plist)
set -e
cd "${0:A:h}/.."
plist() { /usr/libexec/PlistBuddy -c "Print :$1" Resources/Info.plist }
version=$(plist CFBundleShortVersionString)
repo=https://github.com/neolitikadam/luma-releases
bin=.build/artifacts/sparkle/Sparkle/bin
notes=Resources/release-notes/$version.txt
[ -f $notes ] || { echo "Sürüm notları yok: $notes"; exit 1; }
grep -q "APP_VERSION = '$version'" ui/src/core/config.ts || { echo "ui/src/core/config.ts içindeki APP_VERSION $version değil"; exit 1; }

./scripts/build-app.sh
if [ "$($bin/generate_keys --account luma-macos -p)" != "$(plist SUPublicEDKey)" ]; then
  echo "Anahtar Zinciri'ndeki güncelleme anahtarı Info.plist'teki açık anahtarla eşleşmiyor. Bu anahtarla yayınlanan paketi kurulu Luma'lar reddeder."
  exit 1
fi

out=build/release/$version
rm -rf $out
mkdir -p $out
work=$(mktemp -d -t luma-release)
name=Luma-$version-arm64

mkdir $work/feed
ditto -c -k --sequesterRsrc --keepParent build/Luma.app $work/feed/$name.zip
cp $notes $work/feed/$name.txt
$bin/generate_appcast --account luma-macos --maximum-deltas 0 --embed-release-notes \
  --download-url-prefix $repo/releases/download/v$version/ $work/feed
cp $work/feed/$name.zip $work/feed/appcast.xml $out/

mkdir -p $work/dmg/.background
ditto build/Luma.app $work/dmg/Luma.app
ln -s /Applications $work/dmg/Applications
swift scripts/dmg-background.swift $work/bg.png 1
swift scripts/dmg-background.swift $work/bg@2x.png 2
tiffutil -cathidpicheck $work/bg.png $work/bg@2x.png -out $work/dmg/.background/background.tiff 2>/dev/null
cp build/Luma.app/Contents/Resources/Luma.icns $work/dmg/.VolumeIcon.icns
hdiutil create -quiet -srcfolder $work/dmg -volname Luma -fs HFS+ -format UDRW -size 220m $work/rw.dmg
mount=$(hdiutil attach -nobrowse -noautoopen -readwrite $work/rw.dmg | awk -F'\t' '/\/Volumes\// {print $NF; exit}')
[ "$mount" = /Volumes/Luma ] || { hdiutil detach -quiet "$mount"; echo "Başka bir \"Luma\" diski takılı. Çıkarıp yeniden dene."; exit 1; }
SetFile -a C "$mount" 2>/dev/null || true
# Finder writes the window layout. macOS may ask once to let the terminal control Finder.
osascript <<'OSA' || echo "Uyarı: Finder pencere düzeni yazılamadı; DMG düzensiz açılır."
tell application "Finder"
  tell disk "Luma"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 140, 860, 588}
    set o to the icon view options of container window
    set arrangement of o to not arranged
    set icon size of o to 112
    set text size of o to 12
    set background picture of o to file ".background:background.tiff"
    set position of item "Luma.app" of container window to {180, 176}
    set position of item "Applications" of container window to {480, 176}
    update without registering applications
    delay 1
    close
  end tell
end tell
OSA
sync
rm -rf "$mount/.fseventsd" 2>/dev/null || true
hdiutil detach -quiet "$mount" || { sleep 2; hdiutil detach -quiet "$mount"; }
hdiutil convert -quiet $work/rw.dmg -format UDZO -imagekey zlib-level=9 -o $out/$name.dmg
rm -rf $work
# Source code of the LGPL components, offered next to the binaries. Made after the appcast,
# so generate_appcast does not take it for an update.
[ $(ls vendor/sources/*.tar.* 2>/dev/null | wc -l) -eq 18 ] || { echo "vendor/sources eksik: 18 kaynak arşivi olmalı"; exit 1; }
srczip=$PWD/build/release/$version/Luma-$version-third-party-sources.zip
rm -f $srczip
(cd vendor/sources && zip -q -X -0 $srczip *.tar.*)
echo "Hazır: $out"
/usr/bin/python3 -I scripts/check-bundle.py build/Luma.app || echo "UYARI: bu paket bu haliyle başkalarına verilmemeli. scripts/publish.py de yayınlamayı reddeder."
ls -lh $out
