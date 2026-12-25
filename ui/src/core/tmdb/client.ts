/** TMDB v3 client. Only titles and years are ever sent; the key stays out of errors. */
export type TmdbErrorKind = 'auth' | 'limit' | 'network' | 'missing';

export class TmdbError extends Error {
  kind: TmdbErrorKind;
  constructor(kind: TmdbErrorKind) {
    super(
      kind === 'auth' ? 'TMDB anahtarı kabul edilmedi.'
      : kind === 'limit' ? 'TMDB istek sınırı aşıldı. Biraz sonra yeniden denenecek.'
      : kind === 'missing' ? 'TMDB kaydı bulunamadı.'
      : 'TMDB’ye ulaşılamadı.',
    );
    this.kind = kind;
  }
}

const BASE = 'https://api.themoviedb.org/3';
export const IMAGE = 'https://image.tmdb.org/t/p/';

export interface ClientOptions {
  key: () => string;
  /** False while live television plays: queued requests wait. */
  allowed?: () => boolean;
  fetch?: typeof fetch;
  concurrency?: number;
  gapMs?: number;
}

interface Job {
  run(): Promise<void>;
  signal?: AbortSignal;
  drop(): void;
}

export function createClient(options: ClientOptions) {
  const queue: Job[] = [];
  const limit = options.concurrency ?? 3;
  const gap = options.gapMs ?? 120;
  let active = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resumeAt = 0;
  let failures = 0;
  let rejected = '';

  function schedule(ms: number) {
    timer ??= setTimeout(() => {
      timer = null;
      pump();
    }, ms);
  }

  function pump(): void {
    if (timer || active >= limit) return;
    // Requests whose screen is gone leave at once, so nothing is polled for them.
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].signal?.aborted) queue.splice(i, 1)[0].drop();
    if (!queue.length) return;
    if (options.allowed && !options.allowed()) return schedule(1000);
    const wait = resumeAt - Date.now();
    if (wait > 0) return schedule(wait);
    // Newest request first: it belongs to what is on screen now.
    const job = queue.pop()!;
    if (job.signal?.aborted) {
      job.drop();
      return pump();
    }
    active++;
    void job.run().finally(() => {
      active--;
      pump();
    });
    schedule(gap);
  }

  function get<T>(path: string, params: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push({
        signal,
        drop: () => reject(new TmdbError('network')),
        run: async () => {
          const key = options.key().trim();
          if (!key || key === rejected) return reject(new TmdbError('auth'));
          const url = new URL(BASE + path);
          for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
          const headers: Record<string, string> = { accept: 'application/json' };
          // Read access tokens are JWTs; the short v3 key goes in the query.
          if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;
          else url.searchParams.set('api_key', key);
          try {
            const response = await (options.fetch ?? fetch)(url, { headers, signal });
            if (response.status === 401) {
              rejected = key;
              return reject(new TmdbError('auth'));
            }
            if (response.status === 429) {
              resumeAt = Date.now() + (Number(response.headers.get('retry-after')) || 10) * 1000;
              return reject(new TmdbError('limit'));
            }
            if (response.status === 404) return reject(new TmdbError('missing'));
            if (!response.ok) throw new Error('http');
            const body = (await response.json()) as T;
            failures = 0;
            resolve(body);
          } catch {
            // Back off harder the longer the service is unreachable.
            if (!signal?.aborted) resumeAt = Date.now() + Math.min(60000, 1000 * 2 ** failures++);
            reject(new TmdbError('network'));
          }
        },
      });
      pump();
    });
  }

  return { get };
}

export type Client = ReturnType<typeof createClient>;
