/** Which films the home slideshow shows. Pure: TMDB and the catalogue come in as arguments. */
import { titleKey } from '../core/vod/titles.ts';
import type { Links } from '../core/vod/twins.ts';
import type { Title } from '../core/vod/types.ts';

export interface Trending {
  id: number;
  title: string;
  original: string;
  year: number;
  overview: string;
  rating: number;
  poster: string;
  backdrop: string;
}

export interface Pick {
  title: Title;
  trend: Trending;
}

/**
 * Trending films that are really in the catalogue, in TMDB's order. A film counts when an
 * earlier lookup tied it to the same TMDB id, or when its name and year agree.
 */
export function matchTrending(movies: Title[], trending: Trending[], links: Links, limit: number): Pick[] {
  const byId = new Map<string, Title>();
  const byKey = new Map<string, Title[]>();
  for (const t of movies) {
    const link = links[t.id];
    if (link && !byId.has(link)) byId.set(link, t);
    if (!t.year) continue;
    const key = titleKey(t.name);
    const list = byKey.get(key);
    if (list) list.push(t);
    else byKey.set(key, [t]);
  }
  const out: Pick[] = [];
  const used = new Set<string>();
  for (const trend of trending) {
    if (out.length >= limit) break;
    if (!trend.backdrop) continue;
    let title = byId.get(`movie:${trend.id}`);
    for (const name of [trend.title, trend.original]) {
      if (title || !trend.year) break;
      const key = titleKey(name);
      if (!key) continue;
      // A film tied to another TMDB work is not this one, whatever its name says.
      title = byKey.get(key)?.find((t) => Math.abs(t.year - trend.year) <= 1 && (!links[t.id] || links[t.id] === `movie:${trend.id}`));
    }
    if (!title || used.has(title.id)) continue;
    used.add(title.id);
    out.push({ title, trend });
  }
  return out;
}
