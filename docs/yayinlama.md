# Luma yayınlama rehberi

## Nasıl çalışır

- Kurulu Luma, `https://github.com/neolitikadam/luma-releases/releases/latest/download/appcast.xml` adresine bakar.
- `appcast.xml` yeni sürümün ZIP adresini taşır. Hem appcast hem ZIP EdDSA ile imzalıdır; Luma imzası tutmayan hiçbirini kullanmaz.
- Özel anahtar yalnız bu Mac'in Anahtar Zinciri'ndedir (hesap adı `luma-macos`). Depoda veya uygulamada yalnız açık anahtar vardır. Token gerekmez.

## Bir kez yapılacaklar

### 1. Sparkle özel anahtarını yedekle

Anahtar kaybolursa kurulu Luma'lara bir daha güncelleme gönderilemez. Başkasının eline geçerse ve release deposuna da yazabilirse, kurulu Luma'lara kendi kodunu gönderebilir. Bu yüzden yedek **şifreli** olmalı ve düz dosya olarak diske hiç yazılmamalı. Aşağıdaki sırayla, Terminal'de kendin çalıştır:

Şifreli bir disk görüntüsü oluştur (parolayı sorar; parolayı parola yöneticine kaydet):

```bash
hdiutil create -size 5m -fs APFS -encryption AES-256 -volname LumaKey ~/Desktop/LumaKey.dmg
```

Aç:

```bash
hdiutil attach ~/Desktop/LumaKey.dmg
```

Anahtarı doğrudan şifreli birimin içine dışa aktar (macOS izin sorar):

```bash
.build/artifacts/sparkle/Sparkle/bin/generate_keys --account luma-macos -x /Volumes/LumaKey/luma-sparkle-private-key
```

Kapat:

```bash
hdiutil detach /Volumes/LumaKey
```

`LumaKey.dmg` dosyasını bu Mac dışındaki bir yere (harici disk) taşı. Dosyayı açma, içeriğini sohbete, e-postaya, GitHub'a veya proje klasörüne koyma. Yeni bir Mac'e geri almak için: birimi aç ve `generate_keys --account luma-macos -f /Volumes/LumaKey/luma-sparkle-private-key`.

`generate_keys` komutunu `-x` veya `-f` olmadan yeniden "anahtar üretmek" için çalıştırma. `SUPublicEDKey` değişmez.

### 2. Sabit imza kimliği (ilk yayından önce)

macOS, Anahtar Zinciri kaydına erişimi uygulamanın imza kimliğine bağlar. Ad-hoc imzada her derleme yeni bir uygulama sayılır ve izin yeniden sorulur. Kendinden imzalı sabit bir sertifikada kimlik sürümler arasında aynı kalır.

Bir kez, Terminal'de (kendi belirlediğin parolayı sorar):

```bash
./scripts/setup-signing.sh setup
```

Her yayında, Terminal'de (parolayı bir kez sorar; derler, imzalar, paketler, doğrular):

```bash
./scripts/setup-signing.sh release
```

- Anahtar, yalnızca Luma için oluşturulan `luma-signing` anahtar zincirindedir, dışa aktarılamaz ve yalnızca Apple'ın imza araçlarına açıktır.
- Anahtar zinciri yalnızca `release` çalışırken kilitsizdir.
- Güven ayarı, Gatekeeper veya sistem ayarı değişmez.
- Kimlik kaybolursa güncellemeler çalışmaya devam eder (onları EdDSA doğrular); kullanıcılar Anahtar Zinciri iznini bir kez daha verir.

Uygulama ayrıca hardened runtime ile imzalanır: başka bir program Luma'ya `DYLD_*` ile kod enjekte edip onun Anahtar Zinciri iznini kullanamasın diye. Tek istisna, Sparkle ve libVLC'nin yüklenebilmesi için kapatılan library validation'dır (`Resources/Luma.entitlements`).

### 3. GitHub token'ını Anahtar Zinciri'ne koy

1. github.com > Settings > Developer settings > Personal access tokens > **Fine-grained tokens** > Generate new token.
2. Repository access: **Only select repositories** > yalnızca `luma-releases`.
3. Permissions > Repository permissions > **Contents: Read and write**. Başka izin verme. Süre: 90 gün.
4. Terminal'de kaydet. Komut token'ı sorar; yapıştır. Token komut satırında veya shell geçmişinde görünmez:

```bash
security add-generic-password -U -a neolitikadam -s "Luma GitHub Release" -T "" -w
```

`-T ""`: hiçbir program önceden yetkili değildir, her yayında macOS sana sorar. "Her Zaman İzin Ver" deme.

## Yayınlamak

```bash
/usr/bin/python3 -I scripts/publish.py
```

Betik sırasıyla:

1. DMG ve ZIP'in içindeki uygulamayı kontrol eder (GPL kod, kişisel veri, imza). Sorun varsa durur.
2. ZIP ve `appcast.xml` imzalarını uygulamadaki açık anahtarla doğrular.
3. Ne yükleyeceğini listeler ve `YAYINLA` yazmanı bekler. Başka her cevap iptaldir; o ana kadar ağa hiçbir istek gitmez.
4. Depo boşsa bir README ekler, release'i **taslak** açar, DMG + ZIP + appcast + LGPL kaynak arşivlerini yükler, boyutları doğrular ve en son tek adımda yayına alır.

Yüklemeden sadece kontrol etmek için sonuna `--check` ekle. Yarıda kesilirse release taslak kalır, kimse görmez; betiği yeniden çalıştır.

Yayından sonra: Luma > Ayarlar > Hakkında ve Güncellemeler > Güncellemeleri Kontrol Et. Arkadaşına vereceğin bağlantı: `https://github.com/neolitikadam/luma-releases/releases/latest`

## Sonraki her sürüm (örnek 0.3.1)

1. `Resources/Info.plist`: `CFBundleShortVersionString` 0.3.1, `CFBundleVersion` bir artır. Sparkle `CFBundleVersion` ile karşılaştırır; bu sayı her yayında büyümeli.
2. `ui/src/core/config.ts`: `APP_VERSION = '0.3.1'`.
3. `Resources/release-notes/0.3.1.txt`: düz metin sürüm notları. Luma'da aynen görünür.
4. `./scripts/release.sh`
5. `/usr/bin/python3 -I scripts/publish.py`

## Kurallar

- Yayınlanmış bir ZIP'i veya `appcast.xml` dosyasını elle düzenleme; imza bozulur.
- Geri almak için daha büyük build numarasıyla düzeltilmiş sürüm yayınla. Sparkle sürüm düşürmez.

## Apple Developer ID olmadan yapılamayanlar

- Noter onayı. DMG'den ilk kurulumda kullanıcı Sistem Ayarları > Gizlilik ve Güvenlik > **Yine de Aç** demek zorundadır. Gatekeeper kapatılmaz.
- Güncelleme güvenliği buna bağlı değildir: paket bütünlüğünü EdDSA imzası sağlar.

## Lisans

Pakette yalnızca LGPL ve daha serbest lisanslı kod olabilir. `scripts/vendor-vlc.sh` GPL eklentileri dışarıda bırakır, `scripts/check-bundle.py` paketi denetler. Resmi VLCKit 3.7.3 bu işe uygun değildir: içine 8 GPL modül statik bağlıdır. Ayrıntı: `Resources/licenses/THIRD-PARTY-NOTICES.md`. Bu hukuki görüş değildir.

### LGPL eklentilerini yeniden üretmek

`vendor/` Git'e girmez. `vendor/lgpl-plugins/` kaybolursa iki eklenti `vendor/sources/` içindeki değiştirilmemiş kaynaklardan yeniden derlenir:

1. FFmpeg 4.4.5: `./configure --prefix=<prefix> --enable-static --disable-shared --enable-pic --enable-pthreads --disable-autodetect --enable-zlib --disable-doc --disable-debug --disable-programs --disable-avdevice --disable-devices --disable-avfilter --disable-filters --disable-swresample --disable-protocol=concat --disable-bsfs --enable-bsf=vp9_superframe --disable-encoder=vorbis --disable-decoder=opus --extra-cflags='-arch arm64 -mmacosx-version-min=11.0 -fno-stack-check' --extra-ldflags='-arch arm64 -mmacosx-version-min=11.0'`, sonra `make` ve `make install`. configure çıktısı `License: LGPL version 2.1 or later` demeli.
2. VLC 3.0.23: `PKG_CONFIG` yalnızca bu dört kitaplığı (`libavcodec`, `libavformat`, `libavutil`, `libswscale`, `<prefix>` içinden) tanıyacak şekilde, `CFLAGS` ve `LDFLAGS` `-arch arm64 -mmacosx-version-min=11.0` ile: `./configure --enable-avcodec --enable-avformat --enable-swscale --disable-postproc --enable-merge-ffmpeg --disable-sparkle`; kalan bütün isteğe bağlı modüller ve arayüzler kapalı. Sonra `make`.
3. `modules/.libs/libavcodec_plugin.dylib` ve `libswscale_plugin.dylib` dosyalarını `strip -S` ve `codesign --force --options runtime --sign -` ile işleyip `vendor/lgpl-plugins/` içine koy.
4. `./scripts/vendor-vlc.sh`, `./scripts/release.sh`, ardından `scripts/check-bundle.py build/Luma.app`.
