/** Watch positions per list, in localStorage so a write survives backgrounding. */
import { NS } from '../config.ts';
import type { Episode } from '../vod/types.ts';
import type { Store } from './state.ts';

export interface Watch {
  /** Seconds into the video. */
  position: number;
  duration: number;
  at: number;
  done: boolean;
  /** Its series was cleared from "Devam et"; the record itself is still history. */
  off?: boolean;
}

export type WatchMap = Record<string, Watch>;

export const MAX_WATCH = 1500;
/** Positions before this are not worth resuming. */
export const MIN_RESUME = 30;
const DONE_RATIO = 0.92;

const key = (profile: string) => `${NS}.watch.${profile}`;
export const episodeKey = (seriesId: string, season: number, episode: number) => `${seriesId}|${season}|${episode}`;

export function loadWatch(store: Store, profile: string): WatchMap {
  try {
    const value = JSON.parse(store.getItem(key(profile)) ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function save(store: Store, profile: string, map: WatchMap): WatchMap {
  const entries = Object.entries(map);
  if (entries.length > MAX_WATCH) {
    map = Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_WATCH));
  }
  try {
    store.setItem(key(profile), JSON.stringify(map));
  } catch {
    // Storage full.
  }
  return map;
}

export function record(map: WatchMap, id: string, position: number, duration: number, at = Date.now()): WatchMap {
  if (!(duration > 0) || !Number.isFinite(position)) return map;
  const done = position / duration >= DONE_RATIO;
  // A short look does not overwrite what was there.
  if (!done && position < MIN_RESUME) return map;
  return { ...map, [id]: { position: done ? 0 : Math.floor(position), duration: Math.floor(duration), at, done } };
}

export const saveProgress = (store: Store, profile: string, id: string, position: number, duration: number) =>
  save(store, profile, record(loadWatch(store, profile), id, position, duration));

export function setDone(store: Store, profile: string, ids: string[], done: boolean): WatchMap {
  const map = loadWatch(store, profile);
  for (const id of ids) {
    if (done) map[id] = { position: 0, duration: map[id]?.duration ?? 0, at: Date.now(), done: true };
    else delete map[id];
  }
  return save(store, profile, map);
}

export const clearWatch = (store: Store, profile: string) => store.removeItem(key(profile));

export const resumeAt = (watch: Watch | undefined) => (watch && !watch.done ? watch.position : 0);

export const progress = (watch: Watch | undefined) =>
  watch?.done ? 1 : watch && watch.duration ? watch.position / watch.duration : 0;

/** Titles with something to continue, newest first. Series appear once. */
export function continueIds(map: WatchMap): string[] {
  const seen = new Set<string>();
  return Object.entries(map)
    .sort((a, b) => b[1].at - a[1].at)
    .filter(([id, w]) => {
      const title = id.split('|')[0];
      if (seen.has(title)) return false;
      seen.add(title);
      // A finished episode keeps the series here; a finished film leaves.
      return !w.off && (id.includes('|') || !w.done);
    })
    .map(([id]) => id.split('|')[0]);
}

/** Episode to play for a series: the one in progress, else the first unwatched after the last. */
export function nextEpisode(seriesId: string, episodes: Episode[], map: WatchMap): Episode | null {
  let last = -1;
  let at = 0;
  episodes.forEach((e, i) => {
    const w = map[episodeKey(seriesId, e.season, e.episode)];
    if (w && w.at >= at) {
      at = w.at;
      last = i;
    }
  });
  if (last === -1) return episodes.find((e) => e.season > 0) ?? episodes[0] ?? null;
  const current = episodes[last];
  if (!map[episodeKey(seriesId, current.season, current.episode)].done) return current;
  return (
    episodes.slice(last + 1).find((e) => !map[episodeKey(seriesId, e.season, e.episode)]?.done) ?? null
  );
}
