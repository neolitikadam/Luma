/** Accepts a TMDB search result only when title and year agree. */
import { titleKey } from '../vod/titles.ts';
import type { VodKind } from '../vod/types.ts';

export interface SearchResult {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
  vote_average?: number;
  popularity?: number;
}

export const resultTitle = (r: SearchResult) => r.title ?? r.name ?? '';
export const resultYear = (r: SearchResult) => Number((r.release_date ?? r.first_air_date ?? '').slice(0, 4)) || 0;

export function pickMatch(kind: VodKind, name: string, year: number, results: SearchResult[]): SearchResult | null {
  const key = titleKey(name);
  if (!key) return null;
  const exact = results.filter((r) =>
    [resultTitle(r), r.original_title ?? r.original_name ?? ''].some((t) => titleKey(t) === key),
  );
  if (year) {
    // Series names often carry the year of a later season, so only films must be close.
    const near = exact.filter((r) => Math.abs(resultYear(r) - year) <= 1);
    if (near.length) return near.sort((a, b) => Math.abs(resultYear(a) - year) - Math.abs(resultYear(b) - year) || (b.popularity ?? 0) - (a.popularity ?? 0))[0];
    return kind === 'series' && exact.length === 1 && resultYear(exact[0]) < year ? exact[0] : null;
  }
  // Without a year a remake cannot be told apart, so the name must be unambiguous.
  if (exact.length === 1) return exact[0];
  const [first, second] = [...exact].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  return first && (first.popularity ?? 0) > 10 * Math.max(1, second.popularity ?? 0) ? first : null;
}
