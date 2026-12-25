/**
 * Which engine finally showed a picture, kept only for channels where the usual first
 * choice did not. Holds a hash of the channel, never an address.
 */
import { channelKey } from '../core/player/history.ts';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Engine = 'avplayer' | 'vlc';
type Memory = Record<string, [Engine, number]>;

export const ENGINE_MEMORY_KEY = 'luma.engineMemory';
/** After this the usual order is tried again: providers change their streams. */
export const REMEMBER_MS = 14 * 86400_000;
const KEEP = 300;

const path = (url: string) => url.split(/[?#]/)[0].toLowerCase();
const extension = (url: string) => /\.(\w+)$/.exec(path(url))?.[1] ?? '';
/** The form is part of the key: the same channel as .m3u8 and as .ts are learnt apart. */
const keyOf = (url: string) => `${channelKey(url)}.${extension(url)}`;

/** Mirrors EngineKind.order on the native side. */
export const usualEngine = (url: string): Engine => (['m3u8', 'mp4', 'm4v', 'mov'].includes(extension(url)) ? 'avplayer' : 'vlc');

function load(store: Store): Memory {
  try {
    const raw: unknown = JSON.parse(store.getItem(ENGINE_MEMORY_KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Memory) : {};
  } catch {
    return {};
  }
}

export function rememberedEngine(store: Store, url: string, now: number): Engine | null {
  const entry = load(store)[keyOf(url)];
  if (!Array.isArray(entry) || (entry[0] !== 'avplayer' && entry[0] !== 'vlc') || !(now - entry[1] < REMEMBER_MS)) return null;
  return entry[0];
}

export function learnEngine(store: Store, url: string, engine: string, now: number): void {
  if (engine !== 'avplayer' && engine !== 'vlc') return;
  const memory = load(store);
  const key = keyOf(url);
  if (engine === usualEngine(url)) {
    if (!(key in memory)) return;
    delete memory[key];
  } else {
    // The date is when it was learnt, not last used, so it does expire.
    if (memory[key]?.[0] === engine && now - memory[key][1] < REMEMBER_MS) return;
    memory[key] = [engine, now];
    const keys = Object.keys(memory);
    if (keys.length > KEEP) for (const k of keys.sort((a, b) => memory[a][1] - memory[b][1]).slice(0, keys.length - KEEP)) delete memory[k];
  }
  store.setItem(ENGINE_MEMORY_KEY, JSON.stringify(memory));
}
