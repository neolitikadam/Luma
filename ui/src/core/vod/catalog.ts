/** Pure queries over the on-demand index: filters, rows, search and popularity. */
import { createIndex, fold } from '../playlist/library.ts';
import { titleKey } from './titles.ts';
import { findTwins, foldTitles, NO_TWINS, type Links, type Twins } from './twins.ts';
import type { Title, VodIndex, VodKind } from './types.ts';

export const QUALITIES = ['4K', 'FHD', 'HDR', 'DV'] as const;
export type Sort = 'az' | 'new' | 'year' | 'rating';

export interface Filter {
  group: string;
  year: number;
  quality: string;
  sort: Sort;
}

export const NO_FILTER: Filter = { group: '', year: 0, quality: '', sort: 'az' };

export interface Catalog {
  movies: Title[];
  series: Title[];
  byId: Map<string, Title>;
  twins: Twins;
}

export function buildCatalog(index: VodIndex | null, links: Links = {}): Catalog {
  const all = index?.titles ?? [];
  const twins = all.length ? findTwins(all, links) : NO_TWINS;
  const titles = foldTitles(all, twins);
  const byId = new Map(titles.map((t) => [t.id, t]));
  // A folded name still finds its group, e.g. from history or My list.
  for (const [from, to] of twins.alias) byId.set(from, byId.get(to)!);
  return {
    movies: titles.filter((t) => t.kind === 'movie'),
    series: titles.filter((t) => t.kind === 'series'),
    byId,
    twins,
  };
}

export function hasQuality(t: Title, quality: string): boolean {
  const tags = t.tags.split(' ');
  if (quality === '4K') return tags.some((x) => x === '4K' || x === 'UHD' || x === '2160P');
  if (quality === 'FHD') return tags.some((x) => x === 'FHD' || x === '1080P');
  if (quality === 'HDR') return tags.some((x) => x.startsWith('HDR'));
  if (quality === 'DV') return tags.includes('DV') || t.tags.includes('DOLBY VISION');
  return true;
}

export function applyFilter(titles: Title[], filter: Filter, rating: (t: Title) => number = () => 0): Title[] {
  const list = titles.filter(
    (t) =>
      (!filter.group || t.group === filter.group) &&
      (!filter.year || t.year === filter.year) &&
      (!filter.quality || hasQuality(t, filter.quality)),
  );
  const byName = (a: Title, b: Title) => a.name.localeCompare(b.name, 'tr');
  if (filter.sort === 'new') return list.sort((a, b) => b.added - a.added);
  if (filter.sort === 'year') return list.sort((a, b) => b.year - a.year || byName(a, b));
  if (filter.sort === 'rating') return list.sort((a, b) => rating(b) - rating(a) || byName(a, b));
  return list.sort(byName);
}

const grouped = new WeakMap<Title[], Map<string, { group: string; titles: Title[] }[]>>();
const added = new WeakMap<Title[], Title[]>();

/** Provider categories with the most titles first. Kept per list: do not change the result. */
export function topGroups(titles: Title[], limit: number, hidden: string[] = []): { group: string; titles: Title[] }[] {
  const key = JSON.stringify([limit, hidden]);
  let kept = grouped.get(titles);
  if (!kept) grouped.set(titles, (kept = new Map()));
  const have = kept.get(key);
  if (have) return have;
  const map = new Map<string, Title[]>();
  const skip = new Set(hidden);
  for (const t of titles) {
    if (skip.has(t.group)) continue;
    const list = map.get(t.group);
    if (list) list.push(t);
    else map.set(t.group, [t]);
  }
  const result = [...map]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, limit)
    .map(([group, list]) => ({ group, titles: list }));
  kept.set(key, result);
  return result;
}

export function newTitles(titles: Title[], limit = 30): Title[] {
  let sorted = added.get(titles);
  if (!sorted) added.set(titles, (sorted = titles.filter((t) => t.added > 0).sort((a, b) => b.added - a.added)));
  return sorted.slice(0, limit);
}

/** Library titles that TMDB lists as popular, in TMDB's order. */
export function matchPopular(titles: Title[], popular: { title: string; original: string; year: number }[]): Title[] {
  const byKey = new Map<string, Title[]>();
  for (const t of titles) {
    const key = titleKey(t.name);
    const list = byKey.get(key);
    if (list) list.push(t);
    else byKey.set(key, [t]);
  }
  const found = new Set<Title>();
  for (const p of popular) {
    for (const key of [titleKey(p.title), titleKey(p.original)]) {
      const match = byKey.get(key)?.find((t) => t.kind === 'series' || (t.year && Math.abs(t.year - p.year) <= 1));
      if (match) found.add(match);
    }
  }
  return [...found];
}

export function createTitleSearch(titles: Title[], alias: (t: Title) => string = () => '') {
  const index = createIndex(titles);
  /** Other names folded once; most titles have none. */
  const others = new Map<string, string>();
  const find = (query: string, limit = 40): Title[] => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const names = index.all();
    const out: Title[] = [];
    for (let i = 0; i < titles.length && out.length < limit; i++) {
      if (words.every((w) => names[i].includes(w))) {
        out.push(titles[i]);
        continue;
      }
      const name = alias(titles[i]);
      if (!name) continue;
      let other = others.get(name);
      if (other === undefined) others.set(name, (other = fold(name)));
      if (words.every((w) => other.includes(w))) out.push(titles[i]);
    }
    return out;
  };
  return Object.assign(find, { warm: index.warm });
}

export const kindLabel: Record<VodKind, string> = { movie: 'Film', series: 'Dizi' };
