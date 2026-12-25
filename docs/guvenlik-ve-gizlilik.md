# Güvenlik ve gizlilik

v0.2.3 itibarıyla.

## Nerede ne saklanır

| Veri | Yer |
| --- | --- |
| Kaynak adresleri (kullanıcı adı, parola dahil), XMLTV adresi, TMDB anahtarı, veritabanı anahtarı | Anahtar Zinciri, `com.luma.macos` / `vault` |
| Kanal listeleri, kütüphane, ayarlar, geçmiş | `~/Library/Application Support/com.luma.macos/luma.sqlite`, değerler AES-GCM ile şifreli |
| Arama dizini | Aynı dosyada, düz metin: yalnızca kanal, film ve dizi adları |
| Posterler ve logolar | WebKit disk önbelleği; Ayarlar > Geçmiş ve Gizlilik'ten silinir |

Veri klasörü `0700`, veritabanı dosyaları `0600`. Uygulama `umask 077` ile çalışır. Silinen satırlar `secure_delete` ile üzerine yazılır.

## Köprü

- Web görünümü yalnızca `luma://app/index.html` belgesini, ana çerçevede yükler. Başka gezinme ve çerçeveler iptal edilir.
- Köprü mesajı yalnızca bu belgeden kabul edilir. Komut listesi `MainWindowController.handle` ile sınırlıdır.
- `test.*` komutları yalnızca `--data-dir` ile açılan test kipinde çalışır; bu kip Anahtar Zinciri'ne ve gerçek verilere dokunmaz.

## Ağ

- TLS sertifika doğrulaması sistem varsayılanıdır; kapatan kod yoktur. `NSAllowsArbitraryLoads`, kullanıcıların `http://` kaynakları için açıktır.
- Liste, Xtream API, XMLTV ve TMDB istekleri `SchemeHandler` üzerinden gider. Bir yönlendirme, istekteki parolayı veya anahtarı başka sunucuya, başka porta ya da HTTPS'ten HTTP'ye taşıyacaksa istek durdurulur (`RedirectPolicy`). Tek istisna: aynı sunucuda 80'den 443'e HTTPS'e yükseltme.
- `http://` veya `https://` yazılmadan eklenen kaynakta önce HTTPS denenir. Yoklama isteği yol ve sorgu içermez.
- Kayıtlı HTTP kaynak kendiliğinden değiştirilmez; Ayarlar'da uyarı ve "HTTPS ile dene" düğmesi vardır. Adres yalnızca HTTPS ile yükleme başarılı olursa değişir.
- Telemetri, analitik veya çökme raporu gönderimi yoktur.

### Kapsam dışı

- Yayın ve video adreslerini AVPlayer ve libVLC kendileri açar. Yönlendirmelerini de kendileri izler; `RedirectPolicy` bunlara uygulanmaz.
- Xtream yayın adresleri protokol gereği kullanıcı adı ve parolayı yolda taşır. HTTP kaynakta bunlar ağda okunabilir.
- Logo ve poster görselleri listedeki veya TMDB'deki adresten WebKit ile indirilir.

## Loglar

`log()` her satırı yazmadan önce `redact()` ile geçirir: adresler `<adres>`, `password=`, `token=`, `api_key=` ve benzeri değerler `***` olur.

## Gizli izleme

Açıkken yazılmayanlar: arama geçmişi, son izlenen kanallar ve son kanal, film/dizi izleme kayıtları ve konumları, kanal performans geçmişi. Mevcut kayıtlar silinmez. TMDB eşleşme önbelleği ve görsel önbelleği bu kipin kapsamında değildir.

## İmzalama ve Anahtar Zinciri izni

Ad-hoc imzada uygulamanın kimliği ikili dosyanın özetidir (`designated => cdhash …`). Her derlemede değişir, macOS da Anahtar Zinciri kaydını okuyan uygulamayı yeni bir uygulama sayıp yeniden sorar. Sabit bir kendinden imzalı sertifika ile kimlik `identifier + certificate leaf` olur ve derlemeler arasında aynı kalır (geçici bir anahtar zincirinde iki ayrı derlemeyle doğrulandı).

İsteğe bağlı, bir kez:

```bash
./scripts/setup-signing.sh
```

Özel anahtar dışa aktarılamaz ve hiçbir programa önceden izinli değildir; macOS `codesign` kullanmadan önce sorar. O soruda "Her Zaman İzin Ver" seçilirse bu Mac'teki herhangi bir program Luma adına imza atabilir.

## Testler

```bash
./scripts/test-privacy.sh <sentetik-medya-klasörü> build/Luma.app
```
