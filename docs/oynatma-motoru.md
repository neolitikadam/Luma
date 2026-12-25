# Oynatma motoru değerlendirmesi (16 Aralık 2026)

Cihaz: MacBook Pro Mac14,9, M2 Pro, 16 GB, macOS 27.2.1. Sentetik yayınlar (ffmpeg `testsrc2`, 50 fps), loopback HTTP.

## Gerçek test sonuçları

| Kaynak | AVPlayer | libVLC 3.0.23 |
|---|---|---|
| Canlı MPEG-TS (sonsuz), H.264 1080p + AAC | Açılmadı (-11850) | Açıldı, 1920×1080 |
| Canlı MPEG-TS, H.264 1080p + MP2 | Açılmadı (-11850) | Açıldı, 1920×1080 |
| Canlı MPEG-TS, HEVC 4K + AAC | Açılmadı (-11850) | Açıldı, 3840×2160 |
| `.ts` dosyası (uzunluğu belli, Range destekli) | Açıldı | Açıldı |
| HLS, TS segment, H.264 + AAC | Açıldı | Açıldı |
| HLS, TS segment, H.264 + MP2 | Görüntü geldi (ses dinlenerek doğrulanmadı) | Açıldı |
| HLS, TS segment, HEVC 4K | 12 sn'de açılmadı | Açıldı |
| HLS, fMP4 segment, HEVC 4K (`hvc1`) | Açıldı, 3840×2160 | Açıldı |
| MP4, HEVC 4K | Açıldı, 3840×2160 | Açıldı |

Sonlu bir `.ts` dosyasının açılması canlı MPEG-TS desteği anlamına gelmez; iki durum ayrı test edilmelidir.

## Uygulama üzerinde ölçüm (v0.2.0, release derleme)

CPU: tek çekirdeğin yüzdesi, 20 sn ortalama. GPU: sistem geneli medyan (diğer uygulamalar dahil, kaba gösterge). Enerji: `top` POWER sütunu, 5 sn'lik tek örnek (kaba gösterge). `scripts/measure.py` ile tekrarlanır.

| Durum | Luma | VTDecoder | WebKit | Luma RSS | GPU | Enerji |
|---|---|---|---|---|---|---|
| Boşta | %1,5 | %0,0 | %0,3 | 64 MB | %12 | 1,4 |
| AVPlayer, HLS H.264 1080p50 | %3,9 | %3,5 | %0,3 | 120 MB | %6 | 0,1 |
| AVPlayer, HLS HEVC 4K50 | %4,2 | %4,9 | %0,1 | 167 MB (+ VT 115 MB) | %4 | 0,1 |
| libVLC, canlı TS H.264 1080p50 | %18,3 | %10,4 | %0,1 | 132 MB | %12 | 24,7 |
| libVLC, canlı TS HEVC 4K50 | %22,1 | %10,9 | %0,1 | 111 MB | %10 | 29,1 |

Aynı kaynağa kanal geçişi, ilk görüntüye kadar, n=6 medyan: HLS 1080p 45 ms, HLS 4K 48 ms, canlı TS 1080p 461 ms, canlı TS 4K 411 ms. Loopback değerleridir; sağlayıcı gecikmesini içermez.

## Açılış yolu (v0.2.5)

- AVPlayer, TS segmentli HLS içindeki HEVC'yi **yalnız ses** olarak oynatır: `readyToPlay` olur, video izi yoktur, `presentationSize` sıfır kalır. `AVPlayerEngine.watchForSoundOnly` bunu 2 sn içinde yakalar ve libVLC'ye geçilir (önceden 9 sn'lik zaman aşımı beklenirdi).
- Olağan sıradan farklı bir motorla açılan kanal için motor 14 gün hatırlanır (`ui/src/player/engineMemory.ts`). Gizli izlemede öğrenilmez; performans geçmişiyle birlikte silinir.
- libVLC örneği paylaşılır ve Canlı TV açılınca arka plan kuyruğunda ısıtılır (`player.warm`). Bedeli Luma sürecinde yaklaşık 35 MB.
- Performans paneli açılışı aşamalara ayırır: ilk yanıt, arabellek ve çözme, ilk kare, motor değişimi.

## Donanım çözümü

libVLC günlüğünde H.264 ve 4K HEVC için `Using Video Toolbox to decode` görüldü. AVPlayer da VideoToolbox kullanır (VTDecoderXPCService yükü yukarıda).

## Renk farkı

libVLC 3, OpenGL katmanına renk uzayı vermez; macOS kareleri renk yönetimi olmadan gösterir ve görüntü AVPlayer'dan doygun çıkar. Aynı BT.709 klipten ölçülen kırmızı: AVPlayer (199, 56, 35), libVLC önce (209, 25, 7). `VLCEngine.tagColors` katmanı `coreMedia709` (macOS 14: `itur_709`, SD: sRGB) ile etiketler; sonrası (201, 58, 37). HDR ayrıca test edilmedi.

## Seçenekler

- **AVPlayer/AVKit**: en düşük tüketim, sistem PiP hazır, ek bağımlılık yok. Canlı MPEG-TS ve TS içinde HEVC yok.
- **libVLC / VLCKit**: test edilen her biçimi açtı. LGPL 2.1, pakete on MB'lar ekler, CPU daha yüksek. Sistem PiP için kareleri `AVSampleBufferDisplayLayer`'a taşımak gerekir (denenmedi).
- **libmpv**: bu makinede kurulu değil, **test edilmedi**. Biçim kapsamı FFmpeg sayesinde geniş; lisans derlemeye bağlı (varsayılan GPL), macOS gömme yolu OpenGL render API'si, hazır sistem PiP yok. libVLC'ye göre belirgin avantaj görülmeden eklenmemeli.

## Karar

`PlaybackEngine` protokolü arkasında iki motor: HLS/MP4 için AVPlayer, diğerleri için libVLC. Xtream sağlayıcıları aynı kanalı `.m3u8` olarak da veriyorsa önce o denenmeli.
