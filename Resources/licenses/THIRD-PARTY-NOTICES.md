# Üçüncü taraf bildirimleri

Luma aşağıdaki bileşenleri içerir veya kullanır.

| Bileşen | Sürüm | Lisans | Kaynak kodu |
|---|---|---|---|
| libVLC, libvlccore ve VLC eklentileri (VideoLAN'ın resmi arm64 derlemesinden; kendini GPL ilan eden ve GPL kitaplık saran eklentiler çıkarılmıştır) | 3.0.23 | LGPL-2.1-or-later | https://download.videolan.org/pub/videolan/vlc/3.0.23/ ve her Luma release'inin ekindeki kaynak ZIP'i |
| FFmpeg (`libavcodec_plugin.dylib` ve `libswscale_plugin.dylib` içine statik bağlı) | 4.4.5 | LGPL-2.1-or-later; `--enable-gpl` ve `--enable-nonfree` olmadan derlenmiştir. Bu iki eklenti, değiştirilmemiş VLC 3.0.23 kaynağından bu FFmpeg'e karşı derlenmiştir. | https://ffmpeg.org/releases/ffmpeg-4.4.5.tar.xz |
| VLC eklentilerine statik bağlı kitaplıklar (FreeType, FriBidi, HarfBuzz, libass, libdvbpsi, libebml, libmatroska, live555, mpg123, Ogg, Vorbis, Opus, FLAC, dav1d, libvpx, libaom, libpng, libxml2 ve diğerleri) | VLC 3.0.23 ile gelen | Her birinin kendi lisansı (LGPL, BSD, MIT, ISC, FTL vb.). Portions of this software are copyright The FreeType Project (freetype.org). This software is based in part on the work of the Independent JPEG Group. | https://download.videolan.org/pub/contrib/ |
| Sparkle | 2.11.0 | MIT (ve içindeki bileşenlerin lisansları, bkz. Sparkle-LICENSE.txt) | https://github.com/sparkle-project/Sparkle |
| React | 19 | MIT, Copyright (c) Meta Platforms, Inc. and affiliates | https://github.com/facebook/react |
| Manrope yazı tipi | | SIL Open Font License 1.1 | https://github.com/sharanda/manrope |

## Eklentilere statik bağlı LGPL kitaplıklar

Kaynak kodları, VLC ve FFmpeg kaynaklarıyla birlikte her Luma release'inin ekindeki `Luma-<sürüm>-third-party-sources.zip` içindedir.

| Kitaplık | Sürüm | Lisans |
|---|---|---|
| aribb24 | 1.0.3 | LGPL-3.0 |
| FriBidi | 1.0.12 | LGPL-2.1-or-later |
| GMP | 6.3.0 | LGPL-3.0-or-later veya GPL-2.0-or-later |
| GnuTLS | 3.8.10 | LGPL-2.1-or-later |
| libbluray | 1.4.0 | LGPL-2.1-or-later |
| libdvbpsi | 1.3.3 | LGPL-2.1-or-later |
| libebml | 1.4.3 | LGPL-2.1-or-later |
| libgcrypt | 1.10.1 | LGPL-2.1-or-later |
| libmatroska | 1.7.0 | LGPL-2.1-or-later |
| libnfs | 5.0.1 | LGPL-2.1-or-later |
| libspatialaudio | 0.3.0 | LGPL-2.1-or-later |
| live555 | 2016.11.28 | LGPL |
| mpg123 | 1.30.1 | LGPL-2.1 |
| Nettle | 3.7.3 | LGPL-3.0-or-later veya GPL-2.0-or-later |
| TagLib | 1.13.1 | LGPL-2.1 veya MPL-1.1 |
| TwoLAME | 0.4.0 | LGPL-2.1-or-later |

## LGPL bileşenlerini değiştirme hakkı

LGPL kapsamındaki kitaplıklar `Luma.app/Contents/Resources/vlc/` içinde ayrı dinamik kitaplık dosyalarıdır. Bunları değiştirilmiş, arabirimi uyumlu sürümleriyle değiştirebilir, ardından uygulamayı `codesign --force --deep --sign - Luma.app` ile kendi Mac'in için yeniden imzalayabilirsin. Luma, bu kitaplıkları değiştirmek ve değişikliklerinde hata ayıklamak için gereken tersine mühendisliği yasaklamaz.

Lisans metinleri: `GPL-2.0.txt`, `GPL-3.0.txt`, `LGPL-2.1.txt`, `LGPL-3.0.txt`, `Sparkle-LICENSE.txt`.

This product uses the TMDB API but is not endorsed or certified by TMDB.

VLC ve VideoLAN, VideoLAN'ın markalarıdır. Luma, VideoLAN ile bağlantılı değildir.
