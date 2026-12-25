/**
 * One card for the same work listed under several names. Titles are joined only
 * through a confirmed TMDB identity; nothing stored is rewritten or removed.
 */
import type { WatchMap } from '../storage/watch.ts';
import type { Episode, Title, TitleDetail, Version, VodKind } from './types.ts';

/** Title id to "movie:123" or "series:456". */
export type Links = Readonly<Record<string, string>>;

export interface Twins {
  /** Folded-away title id to the id that stands for it. */
  alias: Map<string, string>;
  /** Standing id to every title of the group, itself first. */
  members: Map<string, Title[]>;
}

export const NO_TWINS: Twins = { alias: new Map(), members: new Map() };

/**
 * Films need the listed year to agree, so remakes and unknown years stay apart.
 * Series names rarely carry a year; a manual correction is always trusted.
 */
export function confident(kind: VodKind, year: number, tmdbYear: number, manual: boolean): boolean {
  if (manual) return true;
  if (year && tmdbYear && Math.abs(year - tmdbYear) <= 1) return true;
  return kind === 'series' && !year;
}

export function findTwins(titles: Title[], links: Links): Twins {
  const groups = new Map<string, Title[]>();
  for (const t of titles) {
    const key = links[t.id];
    if (!key || !key.startsWith(`${t.kind}:`)) continue;
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }
  const alias = new Map<string, string>();
  const members = new Map<string, Title[]>();
  const tagCount = (t: Title) => (t.tags ? t.tags.split(' ').length : 0);
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    // The entry that knows most about itself stands for the group.
    list.sort((a, b) => Number(!!b.year) - Number(!!a.year) || tagCount(b) - tagCount(a) || a.id.localeCompare(b.id));
    const [main, ...rest] = list;
    members.set(main.id, list);
    for (const t of rest) alias.set(t.id, main.id);
  }
  return { alias, members };
}

/** Equal for two sets of links that fold the same titles into the same cards. */
export const twinKey = (twins: Twins): string => [...twins.alias].map(([from, to]) => `${from}>${to}`).join('\n');

export function foldTitles(titles: Title[], twins: Twins): Title[] {
  if (!twins.alias.size) return titles;
  return titles
    .filter((t) => !twins.alias.has(t.id))
    .map((t) => {
      const group = twins.members.get(t.id);
      if (!group) return t;
      const tags = [...new Set(group.flatMap((x) => x.tags.split(' ')).filter(Boolean))].join(' ');
      return { ...t, tags, added: Math.max(...group.map((x) => x.added)) };
    });
}

/** Versions of all names; each keeps its address, and says which entry it came from. */
export function mergeDetails(parts: { title: Title; detail: TitleDetail }[]): TitleDetail {
  const named = (name: string, v: Version, many: boolean): Version =>
    many ? { url: v.url, label: [v.label, name].filter(Boolean).join(' · ') } : v;
  const many = parts.length > 1;
  const add = (into: Version[], name: string, list: Version[]) => {
    for (const v of list) if (!into.some((x) => x.url === v.url)) into.push(named(name, v, many));
  };
  const versions: Version[] = [];
  const episodes = new Map<string, Episode>();
  for (const { title, detail } of parts) {
    add(versions, title.name, detail.versions);
    for (const e of detail.episodes) {
      const key = `${e.season}|${e.episode}`;
      let have = episodes.get(key);
      if (!have) episodes.set(key, (have = { ...e, versions: [] }));
      add(have.versions, title.name, e.versions);
    }
  }
  return { versions, episodes: [...episodes.values()].sort((a, b) => a.season - b.season || a.episode - b.episode) };
}

/** History written under any name of a group is read under the standing one; newest wins. */
export function foldWatch(watch: WatchMap, alias: Map<string, string>): WatchMap {
  if (!alias.size) return watch;
  const out: WatchMap = {};
  for (const key in watch) {
    const bar = key.indexOf('|');
    const id = bar < 0 ? key : key.slice(0, bar);
    const to = (alias.get(id) ?? id) + (bar < 0 ? '' : key.slice(bar));
    if (!out[to] || watch[key].at > out[to].at) out[to] = watch[key];
  }
  return out;
}

/** My list entries are "id" or "id:s2". */
export function foldList(list: string[], alias: Map<string, string>): string[] {
  const fold = (entry: string) => {
    const [id, season] = entry.split(':');
    return (alias.get(id) ?? id) + (season ? `:${season}` : '');
  };
  return alias.size ? [...new Set(list.map(fold))] : list;
}

/** The same key or entry under every name of its group. */
export function spread(entry: string, twins: Twins): string[] {
  const cut = entry.search(/[|:]/);
  const id = cut < 0 ? entry : entry.slice(0, cut);
  const rest = cut < 0 ? '' : entry.slice(cut);
  const main = twins.alias.get(id) ?? id;
  const group = twins.members.get(main);
  return group ? group.map((t) => t.id + rest) : [entry];
}
