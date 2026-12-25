/** A request that got no HTTP answer. `code` is the NSURLError code; nothing else is kept. */
export class NetError extends Error {
  code: number;
  constructor(code: number) {
    super(`network error ${code}`);
    this.code = code;
  }
}

/** What to tell the user, or null if the error is not a network error. Never contains the address. */
export function netMessage(e: unknown): string | null {
  if (!(e instanceof NetError)) return null;
  switch (e.code) {
    case -1001: return 'Sunucu zamanında yanıt vermedi (zaman aşımı). Sunucu yavaş veya kapalı olabilir; biraz sonra yeniden dene.';
    case -1003: case -1006: return 'Sunucu adresi bulunamadı (DNS). Alan adının doğru yazıldığını kontrol et.';
    case -1004: return 'Sunucu bağlantıyı reddetti. Port numarası yanlış veya sunucu kapalı olabilir.';
    case -1005: return 'Sunucu, yanıt vermeden bağlantıyı kesti. Biraz sonra yeniden dene.';
    case -1009: return 'Bu Mac internete bağlı görünmüyor. Ağ bağlantısını kontrol et.';
    case -1007: return 'Sunucu sürekli başka adrese yönlendiriyor. Adresi kontrol et.';
    case -9901: return 'Sunucu, hesap bilgilerini başka bir sunucuya, porta veya şifresiz bağlantıya yönlendirmek istedi. Güvenlik için istek durduruldu. Sağlayıcının verdiği son adresi kaynak olarak gir.';
    case -1022: return 'macOS bu adrese güvensiz bağlantıya izin vermedi (App Transport Security).';
    default:
      return e.code <= -1200 && e.code >= -1206
        ? 'HTTPS bağlantısı kurulamadı: sunucunun sertifikası geçersiz veya sunucu HTTPS desteklemiyor. Adres http:// ile çalışıyor olabilir.'
        : `Sunucuya bağlanılamadı (ağ hatası ${e.code}).`;
  }
}
