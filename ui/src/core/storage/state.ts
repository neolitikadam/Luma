/**
 * v2 application state: several playlist profiles.
 * The v0.1.0 record (`<ns>.settings`) is only read, never changed or removed.
 */
import { NS } from '../config.ts';
import type { ProfileId } from '../player/profiles.ts';

export interface Recent {
  id: string;
  at: number;
}

export interface Profile {
  id: string;
  name: string;
  url: string;
  /** Manual XMLTV address; empty means the one announced by the list. */
  epgUrl: string;
  lastChannelId: string;
  favorites: string[];
  recents: Recent[];
  hiddenGroups: string[];
  groupOrder: string[];
  favoriteGroups: string[];
  /** "Listem": film, series and season ("id:s2") ids. */
  myList: string[];
  /** Read through the provider's Xtream API instead of the M3U address. Absent: M3U. */
  source?: 'xtream';
}

export interface SubtitleStyle {
  size: 's' | 'm' | 'l';
  color: 'white' | 'yellow' | 'silver';
  background: 'outline' | 'box';
  position: 'low' | 'high';
}

export interface AppState {
  version: 2;
  activeId: string;
  profiles: Profile[];
  autoReconnect: boolean;
  introAnimation: boolean;
  introSound: boolean;
  rememberLast: boolean;
  playback: ProfileId;
  pointer: 'controlled' | 'normal';
  aspect: 'original' | 'fill';
  /** TMDB key entered by the user; never part of the app itself. */
  tmdbKey: string;
  autoNext: boolean;
  subtitles: SubtitleStyle;
  recentSearches: string[];
  /** While on, no new search, channel, film or series history and no resume positions are written. */
  privateMode: boolean;
}

export const DEFAULT_ID = 'default';
export const KEYS = { legacy: `${NS}.settings`, state: `${NS}.v2`, broken: `${NS}.v2.bak` };

export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function newProfile(id: string, name: string, url = ''): Profile {
  return {
    id, name, url, epgUrl: '', lastChannelId: '',
    favorites: [], recents: [], hiddenGroups: [], groupOrder: [], favoriteGroups: [], myList: [],
  };
}

export function defaults(): AppState {
  return {
    version: 2, activeId: '', profiles: [], autoReconnect: true, introAnimation: true,
    introSound: true, rememberLast: true, playback: 'balanced', pointer: 'controlled', aspect: 'original',
    tmdbKey: '', autoNext: true, recentSearches: [], privateMode: false,
    subtitles: { size: 'm', color: 'white', background: 'outline', position: 'low' },
  };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

function parse(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** Turns a v0.1.0 record into a single-profile v2 state. */
export function fromLegacy(old: Record<string, unknown>): AppState {
  const state = defaults();
  for (const key of ['autoReconnect', 'introSound', 'rememberLast'] as const) {
    if (typeof old[key] === 'boolean') state[key] = old[key] as boolean;
  }
  const url = typeof old.playlistUrl === 'string' ? old.playlistUrl : '';
  const favorites = strings(old.favorites);
  if (url || favorites.length) {
    const profile = newProfile(DEFAULT_ID, 'Listem', url);
    profile.favorites = favorites;
    profile.lastChannelId = typeof old.lastChannelId === 'string' ? old.lastChannelId : '';
    state.profiles = [profile];
    state.activeId = DEFAULT_ID;
  }
  return state;
}

function normalise(raw: Record<string, unknown>): AppState | null {
  if (raw.version !== 2 || !Array.isArray(raw.profiles)) return null;
  const state = { ...defaults(), ...(raw as unknown as AppState) };
  state.profiles = state.profiles
    .filter((p) => p && typeof p.id === 'string')
    .map((p) => ({
      ...newProfile(p.id, p.name || 'Listem', p.url || ''),
      ...p,
      favorites: strings(p.favorites),
      recents: Array.isArray(p.recents) ? p.recents.filter((r) => r && typeof r.id === 'string') : [],
      hiddenGroups: strings(p.hiddenGroups),
      groupOrder: strings(p.groupOrder),
      favoriteGroups: strings(p.favoriteGroups),
      myList: strings(p.myList),
    }));
  state.recentSearches = strings(state.recentSearches);
  state.subtitles = { ...defaults().subtitles, ...state.subtitles };
  if (!state.profiles.some((p) => p.id === state.activeId)) state.activeId = state.profiles[0]?.id ?? '';
  return state;
}

/** Safe to run on every start. */
export function loadState(store: Store): AppState {
  const raw = store.getItem(KEYS.state);
  const current = parse(raw);
  const state = current && normalise(current);
  if (state) return state;
  const old = parse(store.getItem(KEYS.legacy));
  const migrated = old ? fromLegacy(old) : defaults();
  try {
    if (raw) store.setItem(KEYS.broken, raw);
    if (old) store.setItem(KEYS.state, JSON.stringify(migrated));
  } catch {
    // Keep running from memory; the old record is untouched.
  }
  return migrated;
}

export function saveState(store: Store, state: AppState): void {
  try {
    store.setItem(KEYS.state, JSON.stringify(state));
  } catch {
    // Storage full or unavailable.
  }
}

export function wipeState(store: Store, profileIds: string[] = []): void {
  for (const id of profileIds) store.removeItem(`${NS}.watch.${id}`);
  store.removeItem(`${NS}.matches`);
  store.removeItem(`${NS}.sessions`);
  store.removeItem(`${NS}.subs`);
  store.removeItem(`${NS}.sports`);
  store.removeItem(`${NS}.sportsCache`);
  store.removeItem(KEYS.state);
  store.removeItem(KEYS.broken);
  store.removeItem(KEYS.legacy);
}

export const cacheKey = (profileId: string) => (profileId === DEFAULT_ID ? 'current' : `list:${profileId}`);
export const epgKey = (profileId: string) => `epg:${profileId}`;

export function activeProfile(state: AppState): Profile | null {
  return state.profiles.find((p) => p.id === state.activeId) ?? null;
}

/** Host name only, so credentials in an address are never shown. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
