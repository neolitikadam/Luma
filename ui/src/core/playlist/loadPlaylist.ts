import { parseM3u } from './parseM3u.ts';
import { netMessage } from './netError.ts';
import { readBody, type OnProgress } from './progress.ts';
import type { Playlist } from './types.ts';
import type { VodEntry } from '../vod/builder.ts';

/** Error whose message is safe to show: it never contains the address. */
export class PlaylistError extends Error {
  /** HTTP status when the failure was an HTTP answer. */
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/** Cloudflare's own 52x codes: the front server answered, the provider's origin behind it did not. */
const CLOUDFLARE: Record<number, string> = {
  520: 'Cloudflare arkasındaki sunucu beklenmeyen veya boş bir yanıt verdi',
  521: 'Cloudflare arkasındaki sunucu kapalı',
  522: 'Cloudflare arkasındaki sunucuya bağlantı zaman aşımına uğradı',
  523: 'Cloudflare arkasındaki sunucuya ulaşılamadı',
  524: 'Cloudflare arkasındaki sunucu zamanında yanıt vermedi',
  525: 'Cloudflare ile sunucu arasında SSL el sıkışması başarısız',
  526: 'Sunucunun SSL sertifikası geçersiz',
};

export interface ResponseFacts {
  status: number;
  /** Server header, if any (a product name, never an address). */
  server?: string | null;
  ms?: number;
}

/** A header value that is safe to show: a short product name only. */
export const safeServer = (v: string | null | undefined): string => (v && /^[\w .\/-]{1,24}$/.test(v) ? v : '');

/**
 * Full status, who answered and how fast, then what is known and what is not.
 * Nothing here comes from the address, the body or the credentials.
 */
export function describeStatus(status: number, facts: Partial<ResponseFacts> = {}): string {
  const by = safeServer(facts.server);
  const head = `HTTP ${status}${by ? ` · ${by}` : ''}${facts.ms != null ? ` · ${(facts.ms / 1000).toFixed(1).replace('.', ',')} sn` : ''}`;
  const known = CLOUDFLARE[status];
  if (status === 401) return `Kimlik doğrulaması reddedildi (${head}). Kullanıcı adı ve parolayı kontrol edin.`;
  if (status === 403) return `Erişim reddedildi (${head}). Abonelik süresi, IP/cihaz kısıtı, bağlantı sınırı veya istemci kimliği nedeniyle olabilir.`;
  if (status === 404) return `Liste adresi bulunamadı (${head}). Adresi kontrol edin.`;
  if (status === 429 || status === 456 || status === 458) return `Çok fazla istek bildirildi (${head}). Biraz bekleyip yeniden deneyin.`;
  if (known) {
    return `Sunucu hata yanıtı verdi (${head}): ${known}. Kesin neden doğrulanamadı.`;
  }
  if (status >= 500) return `Sunucu hata yanıtı verdi (${head}). Kesin neden doğrulanamadı; daha sonra yeniden deneyin.`;
  return `Sunucu listeyi vermedi (${head}).`;
}

/** Plain text, or a gzip file that the server sent without saying so. */
export async function bodyText(response: Response, onProgress?: OnProgress): Promise<string> {
  const bytes = await readBody(response, onProgress);
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new PlaylistError('Liste sıkıştırılmış (gzip) geldi ve açılamadı.');
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      return await new Response(stream).text();
    } catch {
      throw new PlaylistError('Sıkıştırılmış liste açılamadı; dosya bozuk olabilir.');
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

type Fetcher = typeof fetch;

export async function loadPlaylist(
  url: string,
  onVod?: (entry: VodEntry) => void,
  timeoutMs = 180000,
  fetcher: Fetcher = fetch,
  onProgress?: OnProgress,
): Promise<Playlist> {
  if (!/^https?:\/\//i.test(url)) throw new PlaylistError('Adres http:// veya https:// ile başlamalı.');
  if (/^https?:\/\/[^/]*@/i.test(url)) {
    throw new PlaylistError('Adres kullanıcı adı ve parolayı "kullanıcı:parola@" biçiminde içeriyor; tarayıcı bunu kabul etmez. Bilgileri adresin sorgu kısmına taşıyın.');
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let text: string;
  let note = '';
  try {
    const started = Date.now();
    onProgress?.({ stage: 'connect' });
    const response = await fetcher(url, { signal: abort.signal, cache: 'no-store' });
    if (!response.ok) {
      throw new PlaylistError(describeStatus(response.status, { server: response.headers.get('server'), ms: Date.now() - started }), response.status);
    }
    text = await bodyText(response, onProgress);
    onProgress?.({ stage: 'process', ratio: 0 });
    const type = response.headers.get('content-type') ?? '';
    if (/text\/html/i.test(type)) note = ' Sunucu bir web sayfası döndürdü.';
  } catch (e) {
    if (e instanceof PlaylistError) throw e;
    throw new PlaylistError(
      abort.signal.aborted
        ? 'Liste zamanında indirilemedi (zaman aşımı). Bağlantıyı kontrol edip yeniden deneyin.'
        : netMessage(e) ?? 'Listeye ulaşılamadı (bağlantı kurulamadı, adres çözülemedi veya sunucu bağlantıyı kesti). Adresi ve internet bağlantısını kontrol edin.',
    );
  } finally {
    clearTimeout(timer);
  }
  if (!text.includes('#EXTINF')) {
    throw new PlaylistError(
      text.trimStart().startsWith('#EXTM3U')
        ? 'Liste boş geldi (kanal kaydı yok). Abonelik süresi dolmuş olabilir.'
        : `Bu adres bir M3U listesi döndürmedi.${note}`,
    );
  }
  const playlist = await parseM3u(text, onVod, undefined, onProgress && ((ratio) => onProgress({ stage: 'process', ratio })));
  if (!playlist.channels.length && !playlist.skippedVod) throw new PlaylistError('Listede oynatılacak kayıt bulunamadı.');
  return playlist;
}
