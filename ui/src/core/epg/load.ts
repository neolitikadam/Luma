/** Streams an XMLTV or XMLTV.gz file without holding the whole document. */
import { createXmltvReader, type EpgChannel, type Guide } from './xmltv.ts';

const MAX_BYTES = 400 * 1024 * 1024;

export class EpgError extends Error {}

export async function loadGuide(url: string, channels: EpgChannel[], signal?: AbortSignal, now = Date.now()): Promise<Guide> {
  let response: Response;
  try {
    response = await fetch(url, { signal, cache: 'no-store' });
  } catch {
    throw new EpgError('Rehber adresine ulaşılamadı.');
  }
  if (!response.ok || !response.body) throw new EpgError(`Rehber sunucusu dosyayı vermedi (HTTP ${response.status}).`);

  const source = response.body.getReader();
  const head = await source.read();
  const gzip = head.value?.[0] === 0x1f && head.value?.[1] === 0x8b;
  let pending = head.done ? null : head.value;
  const whole = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (pending) {
        controller.enqueue(pending);
        pending = null;
        return;
      }
      const next = await source.read();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    cancel: (reason) => source.cancel(reason),
  });
  const stream = gzip
    ? whole.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>)
    : whole;

  const reader = createXmltvReader(channels, now);
  const chunks = stream.getReader();
  let decoder: TextDecoder | null = null;
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await chunks.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new EpgError('Rehber dosyası çok büyük.');
      if (!decoder) {
        const declared = /encoding=["']([\w-]+)["']/.exec(new TextDecoder('latin1').decode(value.subarray(0, 200)));
        try {
          decoder = new TextDecoder(declared?.[1] ?? 'utf-8');
        } catch {
          decoder = new TextDecoder();
        }
      }
      // Feed in small pieces and yield so the interface stays responsive.
      for (let at = 0; at < value.length; at += 65536) {
        reader.feed(decoder.decode(value.subarray(at, at + 65536), { stream: true }));
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  } catch (e) {
    void chunks.cancel().catch(() => {});
    if (e instanceof EpgError) throw e;
    throw new EpgError(signal?.aborted ? 'Rehber güncellemesi ertelendi.' : 'Rehber dosyası okunamadı.');
  }
  const guide = reader.result();
  if (!Object.keys(guide.map).length) throw new EpgError('Rehberde listenizle eşleşen güncel program bulunamadı.');
  return guide;
}

/** Standard guide address of panels that serve lists from get.php; null for other lists. */
export function providerGuideUrl(listUrl: string): string | null {
  if (!/\/get\.php\?/i.test(listUrl)) return null;
  try {
    const url = new URL(listUrl);
    const user = url.searchParams.get('username');
    const pass = url.searchParams.get('password');
    if (!user || !pass) return null;
    url.pathname = url.pathname.replace(/get\.php$/i, 'xmltv.php');
    url.search = new URLSearchParams({ username: user, password: pass }).toString();
    return url.href;
  } catch {
    return null;
  }
}
