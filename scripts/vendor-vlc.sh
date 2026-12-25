#!/bin/zsh
# Copies libVLC and the plugins playback needs into vendor/vlc, from a VLC 3 (arm64) app.
# Run once on the build machine. The built Luma.app does not need VLC.app afterwards.
# usage: scripts/vendor-vlc.sh [/path/to/VLC.app]
set -e
cd "${0:A:h}/.."
src=${1:-/Applications/VLC.app}/Contents/MacOS
[ -f $src/lib/libvlc.dylib ] || { echo "libVLC 3 bulunamadı: $src/lib"; exit 1; }
rm -rf vendor/vlc
mkdir -p vendor/vlc/lib vendor/vlc/plugins
cp -R $src/lib/ vendor/vlc/lib/
# Left out: VLC's own interface, scripting, encoders, muxers, streaming output, discovery, visualisers.
skip='^lib(macosx|minimal_macosx|qt.*|skins2.*|lua.*|ncurses.*|rc|oldrc|hotkeys|netsync|gestures|motion|x264.*|x265.*|addons.*|stream_out_.*|mux_.*|access_output_.*|visual|projectm|goom|glspectrum|podcast|sap|upnp|bonjour|microdns|export|audioscrobbler|notify|osx_notifications|dummy_interface)_plugin\.dylib$'
# Left out for licensing: plugins that declare themselves GPL, and plugins that wrap a GPL library.
# (gme is out because the source archive VLC pins for it can no longer be offered.)
# Luma is closed source and is distributed to other people. scripts/check-bundle.py enforces this.
gpl='^lib(access_realrtsp|dolby_surround_decoder|dummy|file_logger|headphone_channel_mixer|logger|mediadirs|mono|mpc|real|rotate|stats|syslog|t140|vod_rtsp|a52|dvdnav|dvdread|faad|mad|mpeg2|postproc|samplerate|sid|zvbi|gme)_plugin\.dylib$'
n=0
for f in $src/plugins/*.dylib; do
  [[ ${f:t} =~ $skip || ${f:t} =~ $gpl ]] && continue
  cp $f vendor/vlc/plugins/
  n=$((n+1))
done
# VideoLAN's build of these two contains FFmpeg compiled with --enable-gpl. They are replaced by
# the same VLC 3.0.23 sources built against FFmpeg 4.4.5 without it (docs/yayinlama.md).
for p in libavcodec_plugin.dylib libswscale_plugin.dylib; do
  if [ -f vendor/lgpl-plugins/$p ]; then
    cp vendor/lgpl-plugins/$p vendor/vlc/plugins/$p
  else
    echo "UYARI: vendor/lgpl-plugins/$p yok; VideoLAN'ın GPL'li dosyası kaldı. Bu paket dağıtılamaz."
  fi
done
cp ${src:h}/../Contents/Resources/COPYING.txt vendor/vlc/ 2>/dev/null || true
echo "vendor/vlc ready: $n plugins, $(du -sh vendor/vlc | cut -f1)"
