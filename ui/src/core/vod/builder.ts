/** Groups on-demand entries: one film per title and year, one entry per series. */
import { cleanTitle, parseEpisode, titleKey } from './titles.ts';
import type { Title, TitleDetail, VodKind } from './types.ts';

export const CHUNK = 400;

export interface VodEntry {
  url: string;
  name: string;
  group: string;
  logo: string;
  kind: VodKind;
}

export interface VodBuild {
  titles: Title[];
  chunks: Record<string, TitleDetail>[];
}

function hash(text: string): string {
  let h1 = 2166136261;
  let h2 = 5381;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2, 33) ^ c;
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

export const titleId = (kind: VodKind, name: string, year: number) =>
  `${kind === 'movie' ? 'm' : 's'}${hash(`${titleKey(name)}|${year}`)}`;

export function createVodBuilder() {
  const byId = new Map<string, { title: Title; detail: TitleDetail; tags: Set<string>; slots: Map<string, number> }>();

  function add(entry: VodEntry): void {
    const episode = entry.kind === 'series' ? parseEpisode(entry.name) : null;
    // A "series" address without an episode marker is kept as a single video.
    const kind: VodKind = episode ? 'series' : 'movie';
    const { title: name, year, tags } = cleanTitle(episode ? episode.series : entry.name);
    if (episode) for (const t of cleanTitle(entry.name).tags) if (!tags.includes(t)) tags.push(t);
    const id = titleId(kind, name, year);
    let item = byId.get(id);
    if (!item) {
      item = {
        title: { id, kind, name, year, group: entry.group, logo: entry.logo, tags: '', added: 0, chunk: 0 },
        detail: { versions: [], episodes: [] },
        tags: new Set(),
        slots: new Map(),
      };
      byId.set(id, item);
    }
    for (const t of tags) item.tags.add(t);
    if (!item.title.logo) item.title.logo = entry.logo;
    const version = { url: entry.url, label: tags.join(' ') };
    if (!episode) {
      if (!item.detail.versions.some((v) => v.url === entry.url)) item.detail.versions.push(version);
      return;
    }
    const slot = `${episode.season}:${episode.episode}`;
    const at = item.slots.get(slot);
    if (at === undefined) {
      item.slots.set(slot, item.detail.episodes.length);
      item.detail.episodes.push({
        season: episode.season, episode: episode.episode,
        title: cleanTitle(episode.title).title, logo: entry.logo, versions: [version],
      });
    } else if (!item.detail.episodes[at].versions.some((v) => v.url === entry.url)) {
      item.detail.episodes[at].versions.push(version);
    }
  }

  /** A series whose episodes are read later; `url` is a placeholder without credentials. */
  function addSeries(entry: VodEntry): void {
    const { title: name, year, tags } = cleanTitle(entry.name);
    const id = titleId('series', name, year);
    let item = byId.get(id);
    if (!item) {
      item = {
        title: { id, kind: 'series', name, year, group: entry.group, logo: entry.logo, tags: '', added: 0, chunk: 0 },
        detail: { versions: [], episodes: [] },
        tags: new Set(),
        slots: new Map(),
      };
      byId.set(id, item);
    }
    for (const t of tags) item.tags.add(t);
    if (!item.detail.versions.some((v) => v.url === entry.url)) item.detail.versions.push({ url: entry.url, label: tags.join(' ') });
  }

  function result(): VodBuild {
    const titles: Title[] = [];
    const chunks: Record<string, TitleDetail>[] = [];
    let i = 0;
    for (const { title, detail, tags } of byId.values()) {
      const chunk = Math.floor(i++ / CHUNK);
      detail.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
      titles.push({ ...title, tags: [...tags].join(' '), chunk });
      (chunks[chunk] ??= {})[title.id] = detail;
    }
    return { titles, chunks };
  }

  return { add, addSeries, result };
}
