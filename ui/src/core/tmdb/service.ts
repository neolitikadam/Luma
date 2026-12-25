/** Matching and details with caching; manual corrections win and are kept. */
import { NS } from '../config.ts';
import { titleKey } from '../vod/titles.ts';
import { confident, type Links } from '../vod/twins.ts';
import type { Title, VodKind } from '../vod/types.ts';
import { TmdbError, type Client } from './client.ts';
import type { MetaStore } from './cache.ts';
import type { Trending } from '../../screens/slides.ts';
import { pickMatch, resultTitle, resultYear, type SearchResult } from './match.ts';

const DAY = 86_400_000;
export const MATCH_AGE = 90 * DAY;
export const MISS_AGE = 7 * DAY;
const DETAIL_AGE = 30 * DAY;

/** What cards need; empty strings when TMDB has nothing. */
export interface Art {
  tmdbId: number;
  title: string;
  year: number;
  overview: string;
  rating: number;
  poster: string;
  backdrop: string;
}

export interface Details extends Art {
  logo: string;
  genres: string[];
  runtime: number;
  countries: string[];
  language: string;
  directors: string[];
  cast: string[];
  similar: { title: string; year: number }[];
}

export interface SeasonEpisode {
  episode: number;
  name: string;
  overview: string;
  still: string;
  runtime: number;
}

export type Overrides = Pick<Storage, 'getItem' | 'setItem'>;

const toArt = (r: SearchResult): Art => ({
  tmdbId: r.id,
  title: resultTitle(r),
  year: resultYear(r),
  overview: r.overview ?? '',
  rating: r.vote_average ?? 0,
  poster: r.poster_path ?? '',
  backdrop: r.backdrop_path ?? '',
});

/* eslint-disable @typescript-eslint/no-explicit-any */
export function createTmdbService(client: Client, cache: MetaStore, store: Overrides) {
  const memory = new Map<string, Art | null>();
  const pending = new Map<string, Promise<Art | null>>();
  const KEY = `${NS}.matches`;
  let overrides: Record<string, Art | null> = {};
  try {
    overrides = JSON.parse(store.getItem(KEY) ?? '{}');
  } catch {
    overrides = {};
  }
  // Which TMDB work each looked-up title is, kept so twins stay joined after a restart.
  const LINKS = `${NS}.links`;
  let links: Record<string, string> = {};
  try {
    links = JSON.parse(store.getItem(LINKS) ?? '{}');
  } catch {
    links = {};
  }
  const listeners = new Set<() => void>();
  let told: ReturnType<typeof setTimeout> | null = null;

  function link(title: Title, art: Art | null) {
    const manual = title.id in overrides;
    const next = art && confident(title.kind, title.year, art.year, manual) ? `${title.kind}:${art.tmdbId}` : '';
    if ((links[title.id] ?? '') === next) return;
    links = { ...links };
    if (next) links[title.id] = next;
    else delete links[title.id];
    // Several answers arrive together; write and redraw once for them.
    told ??= setTimeout(() => {
      told = null;
      try {
        store.setItem(LINKS, JSON.stringify(links));
      } catch {
        // Grouping is rebuilt from new answers.
      }
      listeners.forEach((fn) => fn());
    }, 1500);
  }

  const path = (kind: VodKind) => (kind === 'movie' ? 'movie' : 'tv');

  async function search(kind: VodKind, query: string, year: number, language: string, signal?: AbortSignal) {
    const body = await client.get<{ results: SearchResult[] }>(
      `/search/${path(kind)}`,
      { query, language, [kind === 'movie' ? 'year' : 'first_air_date_year']: year ? String(year) : '' },
      signal,
    );
    return body.results ?? [];
  }

  /** Synchronous answer if already known; undefined means not looked up yet. */
  function known(title: Title): Art | null | undefined {
    return title.id in overrides ? overrides[title.id] : memory.get(title.id);
  }

  async function find(title: Title, signal?: AbortSignal): Promise<Art | null> {
    const have = known(title);
    if (have !== undefined) return have;
    const running = pending.get(title.id);
    if (running) return running;
    const job = (async () => {
      const cacheKey = `match:${title.id}`;
      const hit = await cache.get<{ art: Art | null }>(cacheKey, MATCH_AGE);
      if (hit?.art) return hit.art;
      if (hit && (await cache.get(cacheKey, MISS_AGE))) return null;
      let results = await search(title.kind, title.name, title.year, 'tr-TR', signal);
      let match = pickMatch(title.kind, title.name, title.year, results);
      if (!match && title.year) {
        // The provider's year may be off; search again without the filter.
        results = await search(title.kind, title.name, 0, 'tr-TR', signal);
        match = pickMatch(title.kind, title.name, title.year, results);
      }
      const art = match ? toArt(match) : null;
      await cache.set(cacheKey, { art });
      return art;
    })()
      .then((art) => {
        memory.set(title.id, art);
        link(title, art);
        return art;
      })
      .finally(() => pending.delete(title.id));
    pending.set(title.id, job);
    return job;
  }

  async function details(kind: VodKind, tmdbId: number, signal?: AbortSignal): Promise<Details> {
    const cacheKey = `details:${kind}:${tmdbId}`;
    const hit = await cache.get<Details>(cacheKey, DETAIL_AGE);
    if (hit) return hit;
    const params = { append_to_response: 'credits,images,recommendations', include_image_language: 'tr,en,null' };
    const d = await client.get<any>(`/${path(kind)}/${tmdbId}`, { language: 'tr-TR', ...params }, signal);
    let overview: string = d.overview ?? '';
    if (!overview) {
      overview = (await client.get<any>(`/${path(kind)}/${tmdbId}`, { language: 'en-US' }, signal)).overview ?? '';
    }
    const logos: any[] = d.images?.logos ?? [];
    const logo = ['tr', 'en'].map((l) => logos.find((x) => x.iso_639_1 === l)).find(Boolean) ?? logos[0];
    const result: Details = {
      ...toArt(d),
      overview,
      logo: logo?.file_path?.endsWith('.png') ? logo.file_path : '',
      genres: (d.genres ?? []).map((g: any) => g.name),
      runtime: d.runtime ?? d.episode_run_time?.[0] ?? 0,
      countries: (d.production_countries ?? []).map((c: any) => c.iso_3166_1),
      language: d.original_language ?? '',
      directors: kind === 'movie'
        ? (d.credits?.crew ?? []).filter((c: any) => c.job === 'Director').map((c: any) => c.name)
        : (d.created_by ?? []).map((c: any) => c.name),
      cast: (d.credits?.cast ?? []).slice(0, 8).map((c: any) => c.name),
      similar: (d.recommendations?.results ?? []).map((r: SearchResult) => ({ title: resultTitle(r), year: resultYear(r) })),
    };
    await cache.set(cacheKey, result);
    return result;
  }

  async function season(tmdbId: number, number: number, signal?: AbortSignal): Promise<SeasonEpisode[]> {
    const cacheKey = `season:${tmdbId}:${number}`;
    const hit = await cache.get<SeasonEpisode[]>(cacheKey, DETAIL_AGE);
    if (hit) return hit;
    const d = await client.get<any>(`/tv/${tmdbId}/season/${number}`, { language: 'tr-TR' }, signal);
    const list: SeasonEpisode[] = (d.episodes ?? []).map((e: any) => ({
      episode: e.episode_number, name: e.name ?? '', overview: e.overview ?? '',
      still: e.still_path ?? '', runtime: e.runtime ?? 0,
    }));
    await cache.set(cacheKey, list);
    return list;
  }

  /** This week's trending films: two requests, cached for a day. */
  async function trending(signal?: AbortSignal): Promise<Trending[]> {
    const cacheKey = 'trending:movie:week';
    const hit = await cache.get<Trending[]>(cacheKey, DAY);
    if (hit) return hit;
    const pages = await Promise.all(
      [1, 2].map((page) => client.get<{ results: SearchResult[] }>('/trending/movie/week', { language: 'tr-TR', page: String(page) }, signal)),
    );
    const list: Trending[] = pages.flatMap((p) => p.results ?? []).map((r) => ({
      id: r.id, title: resultTitle(r), original: r.original_title ?? '', year: resultYear(r),
      overview: r.overview ?? '', rating: r.vote_average ?? 0, poster: r.poster_path ?? '', backdrop: r.backdrop_path ?? '',
    }));
    await cache.set(cacheKey, list);
    return list;
  }

  /** Titles TMDB currently lists as popular; a few requests, cached for a day. */
  async function popular(kind: VodKind): Promise<{ title: string; original: string; year: number }[]> {
    const cacheKey = `popular:${kind}`;
    const hit = await cache.get<{ title: string; original: string; year: number }[]>(cacheKey, DAY);
    if (hit) return hit;
    const pages = await Promise.all(
      [1, 2, 3, 4, 5].map((page) => client.get<{ results: SearchResult[] }>(`/${path(kind)}/popular`, { language: 'tr-TR', page: String(page) })),
    );
    const list = pages.flatMap((p) => p.results ?? []).map((r) => ({
      title: resultTitle(r), original: r.original_title ?? r.original_name ?? '', year: resultYear(r),
    }));
    await cache.set(cacheKey, list);
    return list;
  }

  return {
    known,
    find,
    links: (): Links => links,
    onLinks(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** Rejects when the key is not accepted or TMDB cannot be reached. */
    check: () => client.get<unknown>('/configuration'),
    details,
    season,
    popular,
    trending,
    /** Choices for a manual correction. */
    async candidates(title: Title): Promise<Art[]> {
      let results = await search(title.kind, title.name, title.year, 'tr-TR');
      if (results.length < 3) results = await search(title.kind, title.name, 0, 'tr-TR');
      return results.slice(0, 8).map(toArt);
    },
    /** null means "show no TMDB information for this title". */
    correct(title: Title, art: Art | null) {
      overrides[title.id] = art;
      link(title, art);
      try {
        store.setItem(KEY, JSON.stringify(overrides));
      } catch {
        // Kept for this session only.
      }
    },
    async clearCache() {
      memory.clear();
      await cache.clear();
    },
  };
}

export type TmdbService = ReturnType<typeof createTmdbService>;
export { TmdbError, titleKey };
