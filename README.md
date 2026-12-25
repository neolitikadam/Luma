# Luma for macOS

Luma IPTV'nin bağımsız, yerel macOS sürümü. v0.3.0.

M3U ve Xtream Codes kaynakları, canlı TV, filmler, diziler, Spor, arama, Listem, Devam et, TMDB.

## Derleme

Gerekenler: Apple Silicon, macOS 14+, Xcode Command Line Tools, Node.js. Xcode gerekmez.

libVLC'yi pakete alınacak klasöre bir kez kopyala (kurulu VLC 3 arm64 gerekir; derlenen uygulama VLC.app istemez):

```bash
./scripts/vendor-vlc.sh
```

```bash
(cd ui && npm install)
```

```bash
./scripts/build-app.sh
```

```bash
open build/Luma.app
```

## Kurulum

Apple Silicon (M1 ve sonrası), macOS 14 veya üzeri. VLC, Node.js, Xcode veya Homebrew gerekmez.

1. `Luma-<sürüm>-arm64.dmg` dosyasını aç, Luma'yı Applications klasörüne sürükle.
2. Luma Apple tarafından noter onaylı değildir. İlk açılışta macOS engellerse: Sistem Ayarları > Gizlilik ve Güvenlik > **Yine de Aç**. Gatekeeper'ı kapatma.
3. Sonraki sürümler uygulama içinden gelir (Ayarlar > Hakkında ve Güncellemeler).

## Veriler

- Adresler, parolalar, TMDB anahtarı ve veritabanı anahtarı: Anahtar Zinciri (`com.luma.macos`).
- Diğer her şey: `~/Library/Application Support/com.luma.macos/luma.sqlite` (değerler AES-GCM ile şifreli; arama dizininde yalnızca adlar düz).
- Uygulamayı yenisiyle değiştirmek bu verilere dokunmaz.

## Yapı

- `Sources/Luma/` Swift + AppKit: pencere, WKWebView, köprü, SQLite + FTS5, Anahtar Zinciri, açılış filmi
- `Sources/Luma/Playback/` `PlaybackEngine` protokolü, `AVPlayerEngine`, `VLCEngine`
- `ui/` React + TypeScript arayüzü; `ui/src/core/` webOS Luma'dan taşınan mantık katmanı
- `scripts/` derleme, sentetik IPTV sunucusu, ölçüm
- `docs/oynatma-motoru.md` motor testleri ve ölçümler
- `docs/guvenlik-ve-gizlilik.md` veri saklama, köprü, ağ kuralları, gizli izleme, imzalama

## Test

```bash
(cd ui && npm run typecheck && node --test tests/*.test.ts)
```

`--data-dir <klasör>` uygulamayı test kipinde açar: Anahtar Zinciri ve gerçek veriler kullanılmaz, klasördeki `test.js` sayfada çalıştırılır.

## Yayınlama

Güncellemeler Sparkle 2 ile, herkese açık `neolitikadam/luma-releases` deposunun GitHub Releases bölümünden gelir. Adım adım: `docs/yayinlama.md`.

```bash
./scripts/release.sh
```

Kontrollerden sonra, terminalde onay isteyerek GitHub Release yayınlar:

```bash
/usr/bin/python3 -I scripts/publish.py
```

Dağıtılan pakette GPL kod olamaz. Kontrol: `scripts/check-bundle.py build/Luma.app`.

İki geçici derleme arasında uçtan uca güncelleme testi (gerçek uygulamaya, verilere ve üretim anahtarına dokunmaz):

```bash
./scripts/test-update.py <medya-klasörü>
```

## Bilinen sınırlar

- İmza varsayılan olarak ad-hoc; yeniden derlenen sürüm Anahtar Zinciri izni sorar. `./scripts/setup-signing.sh` ile ücretsiz, sabit bir yerel imza kurulabilir. Başka Mac'lere dağıtım için Developer ID ve notarization gerekir.
- Resim içinde resim yalnızca AVPlayer ile çalışır.
- Pakete giren libVLC eklentilerinin bir kısmı GPL'dir; dağıtımdan önce lisans incelemesi gerekir.

## Lisans

Kaynak kodu [MIT lisansı](LICENSE) ile sunulur.

MIT lisansı şunları **kapsamaz**:

- "Luma" adı, logo, uygulama simgesi ve açılış videosu (`Resources/icon-source.png`, `Resources/luma-intro-4k-full.mp4`, `ui/src/wordmark.svg`): tüm hakları saklıdır.
- TMDB logosu (`ui/src/tmdb-logo.svg`): TMDB'ye aittir.
- Üçüncü taraf bileşenler: kendi lisanslarıyla, bkz. [bildirimler](Resources/licenses/THIRD-PARTY-NOTICES.md).

Luma yalnızca bir oynatıcıdır; kanal, liste veya yayın içermez.
