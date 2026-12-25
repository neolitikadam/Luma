/**
 * Xtream Codes (player_api.php) as a second way to read a provider's lists. Many panels
 * answer the small API quickly where building the whole get.php playlist fails. The API
 * answers are turned into the same list text the M3U reader already understands, so
 * channels, ids, the film library and favourites behave exactly as with an M3U address.
 * Series are listed here; their episodes need one request each and are read by loadSeriesEpisodes.
 * Credentials live only in the stored address, like an M3U address; nothing here logs them.
 */
import { PlaylistError, describeStatus, safeServer } from './loadPlaylist.ts';
import { parseM3u } from './parseM3u.ts';
import { netMessage } from './netError.ts';
import type { OnProgress } from './progress.ts';
import type { Playlist } from './types.ts';
import type { VodEntry } from '../vod/builder.ts';
import type { Episode } from '../vod/types.ts';
import { cleanTitle } from '../vod/titles.ts';

export interface XtreamCreds {
  origin: string;
  user: string;
  pass: string;
}

const API_PATHS = /\/(?:get|player_api|panel_api|xmltv)\.php$/i;

/** Server, user name and password from an M3U/API address in the usual Xtream shapes, or null. */
export function parseXtreamUrl(address: string): XtreamCreds | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const user = url.searchParams.get('username');
  const pass = url.searchParams.get('password');
  if (user && pass && API_PATHS.test(url.pathname)) return { origin: url.origin, user, pass };
  const m = /\/(?:live|movie|series)\/([^/]+)\/([^/]+)\/[^/]+$/.exec(url.pathname);
  if (m) return { origin: url.origin, user: decodeURIComponent(m[1]), pass: decodeURIComponent(m[2]) };
  return null;
}

/** The stored address of an Xtream list: the usual get.php form, so it can be read back. */
export function xtreamAddress(c: XtreamCreds): string {
  return `${c.origin}/get.php?username=${encodeURIComponent(c.user)}&password=${encodeURIComponent(c.pass)}&type=m3u_plus&output=ts`;
}

/** What a person typed into the server field: "host:port", with or without http://. */
export function normaliseServer(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(t) ? t : `http://${t}`);
    return url.hostname ? url.origin : null;
  } catch {
    return null;
  }
}

interface Row {
  [key: string]: unknown;
}

const clean = (v: unknown) => String(v ?? '').replace(/"/g, "'").replace(/[\r\n]+/g, ' ').trim();

export interface XtreamResult {
  playlist: Playlist;
  /** Something that did not load but did not stop the list. */
  note: string;
}

type Fetcher = typeof fetch;

export async function loadXtream(
  creds: XtreamCreds,
  onVod?: (entry: VodEntry) => void,
  timeoutMs = 180000,
  fetcher: Fetcher = fetch,
  onSeries?: (entry: VodEntry) => void,
  onProgress?: OnProgress,
): Promise<XtreamResult> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  const base = `${creds.origin}/player_api.php?username=${encodeURIComponent(creds.user)}&password=${encodeURIComponent(creds.pass)}`;

  const steps: Record<string, string> = {
    get_live_categories: 'Kanal kategorileri', get_live_streams: 'Kanallar',
    get_vod_categories: 'Film kategorileri', get_vod_streams: 'Filmler',
    get_series_categories: 'Dizi kategorileri', get_series: 'Diziler',
  };
  const total = onSeries ? 6 : 4;
  async function call(action: string, signal = abort.signal): Promise<Row[]> {
    const at = Object.keys(steps).indexOf(action);
    // The first request is also the connection attempt.
    onProgress?.(at ? { stage: 'download', ratio: at / total, detail: steps[action] } : { stage: 'connect' });
    const started = Date.now();
    let response: Response;
    try {
      response = await fetcher(`${base}&action=${action}`, { signal, cache: 'no-store' });
    } catch (e) {
      throw new PlaylistError(
        signal.aborted
          ? 'Xtream API zamanında yanıt vermedi (zaman aşımı).'
          : netMessage(e) ?? 'Xtream API sunucusuna ulaşılamadı (bağlantı kurulamadı veya adres çözülemedi).',
      );
    }
    if (!response.ok) {
      throw new PlaylistError(describeStatus(response.status, { server: response.headers.get('server'), ms: Date.now() - started }), response.status);
    }
    let data: unknown;
    try {
      data = JSON.parse(await response.text());
    } catch {
      throw new PlaylistError('Xtream API JSON yerine başka bir şey döndürdü; sunucu bir Xtream paneli olmayabilir.');
    }
    if (Array.isArray(data)) return data as Row[];
    const auth = (data as { user_info?: { auth?: number } } | null)?.user_info?.auth;
    if (auth === 0) throw new PlaylistError('Xtream API kullanıcı adı veya parolayı reddetti, ya da abonelik geçersiz.');
    // An empty category list is sometimes an empty object.
    if (data && typeof data === 'object' && !Object.keys(data).length) return [];
    throw new PlaylistError('Xtream API beklenmeyen bir yanıt verdi.');
  }

  const names = (rows: Row[]) => new Map(rows.map((r) => [String(r.category_id), clean(r.category_name)]));
  const lines: string[] = [];
  let note = '';
  try {
    const liveCats = names(await call('get_live_categories'));
    const live = await call('get_live_streams');
    lines.push(`#EXTM3U url-tvg="${creds.origin}/xmltv.php?username=${encodeURIComponent(creds.user)}&password=${encodeURIComponent(creds.pass)}"`);
    const path = (kind: string, id: unknown, ext: string) =>
      `${creds.origin}/${kind}/${encodeURIComponent(creds.user)}/${encodeURIComponent(creds.pass)}/${id}.${ext}`;
    for (const r of live) {
      const name = clean(r.name);
      lines.push(
        `#EXTINF:-1 tvg-id="${clean(r.epg_channel_id)}" tvg-name="${name}" tvg-logo="${clean(r.stream_icon)}" group-title="${liveCats.get(String(r.category_id)) || 'Diğer'}",${name}`,
        path('live', r.stream_id, 'ts'),
      );
    }
    try {
      const vodCats = names(await call('get_vod_categories'));
      for (const r of await call('get_vod_streams')) {
        const name = clean(r.name);
        const ext = clean(r.container_extension).replace(/[^\w]/g, '') || 'mp4';
        lines.push(
          `#EXTINF:-1 tvg-name="${name}" tvg-logo="${clean(r.stream_icon)}" group-title="${vodCats.get(String(r.category_id)) || 'Filmler'}",${name}`,
          path('movie', r.stream_id, ext),
        );
      }
    } catch (e) {
      if (abort.signal.aborted) throw e;
      note = ` Filmler yüklenemedi (${e instanceof PlaylistError ? e.message : 'hata'}).`;
    }
    if (onSeries) {
      // Channels and films are in hand: series get their own, shorter wait and cannot fail the source.
      clearTimeout(timer);
      const own = new AbortController();
      const ownTimer = setTimeout(() => own.abort(), Math.min(timeoutMs, 60000));
      try {
        const cats = names(await call('get_series_categories', own.signal));
        for (const r of await call('get_series', own.signal)) {
          const id = clean(r.series_id).replace(/\D/g, '');
          if (!id) continue;
          onSeries({ url: SERIES_PREFIX + id, name: clean(r.name), group: cats.get(String(r.category_id)) || 'Diziler', logo: clean(r.cover), kind: 'series' });
        }
      } catch (e) {
        note += ` Diziler yüklenemedi: ${e instanceof PlaylistError ? e.message : 'beklenmeyen hata.'}`;
      } finally {
        clearTimeout(ownTimer);
      }
    }
  } finally {
    clearTimeout(timer);
  }
  onProgress?.({ stage: 'process', ratio: 0 });
  const playlist = await parseM3u(lines.join('\n'), onVod, undefined, onProgress && ((ratio) => onProgress({ stage: 'process', ratio })));
  if (!playlist.channels.length && !playlist.skippedVod) throw new PlaylistError('Xtream API boş liste döndürdü. Abonelik süresi dolmuş olabilir.');
  return { playlist, note: note.trim() };
}

export const SERIES_PREFIX = 'xtream-series:';

/** Episodes of one series, from get_series_info. */
export async function loadSeriesEpisodes(creds: XtreamCreds, seriesId: string, fetcher: Fetcher = fetch): Promise<Episode[]> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 30000);
  const user = encodeURIComponent(creds.user);
  const pass = encodeURIComponent(creds.pass);
  try {
    let data: { episodes?: unknown };
    try {
      const response = await fetcher(`${creds.origin}/player_api.php?username=${user}&password=${pass}&action=get_series_info&series_id=${seriesId}`, { signal: abort.signal, cache: 'no-store' });
      if (!response.ok) throw new PlaylistError(describeStatus(response.status), response.status);
      data = JSON.parse(await response.text());
    } catch (e) {
      if (e instanceof PlaylistError) throw e;
      throw new PlaylistError('Bölümler alınamadı. Bağlantıyı kontrol edip yeniden deneyin.');
    }
    const out: Episode[] = [];
    const seasons = data?.episodes;
    const lists: unknown[] = seasons && typeof seasons === 'object' ? Object.values(seasons) : [];
    for (const list of lists) {
      for (const r of (Array.isArray(list) ? list : [list]) as Row[]) {
        const id = clean(r?.id).replace(/\D/g, '');
        if (!id) continue;
        const ext = clean(r.container_extension).replace(/[^\w]/g, '') || 'mp4';
        const info = (r.info ?? {}) as Row;
        out.push({
          season: Number(r.season) || 0,
          episode: Number(r.episode_num) || 0,
          title: cleanTitle(clean(r.title)).title,
          logo: clean(info.movie_image),
          versions: [{ url: `${creds.origin}/series/${user}/${pass}/${id}.${ext}`, label: '' }],
        });
      }
    }
    return out.sort((a, b) => a.season - b.season || a.episode - b.episode);
  } finally {
    clearTimeout(timer);
  }
}

export { safeServer };
