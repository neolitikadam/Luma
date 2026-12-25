/** Everything the interface asks of the Swift side. */
import type { Store } from './core/storage/state.ts';
import { NetError } from './core/playlist/netError.ts';
import type { EngineStats } from './player/stats.ts';
import { learnEngine, rememberedEngine } from './player/engineMemory.ts';

type Body = Record<string, unknown>;

export function call<T = void>(type: string, body: Body = {}): Promise<T> {
  const handler = (window as any).webkit?.messageHandlers?.luma;
  return handler ? handler.postMessage({ ...body, type }) : Promise.reject(new Error('no bridge'));
}

export type PlayerEvent =
  | { event: 'playing'; engine: string; width: number; height: number; firstFrameMs: number; fallbackMs?: number; dataMs?: number; pip: boolean }
  | { event: 'time'; position: number; duration: number; ahead?: number }
  | { event: 'waiting' | 'resumed' | 'paused' | 'seeked' | 'ended' }
  | { event: 'error'; message: string };

type Incoming = ({ type: 'player'; session: number } & PlayerEvent) | { type: 'fullscreen'; on: boolean } | { type: 'power'; asleep: boolean } | ({ type: 'update' } & UpdateState) | { type: 'update.open' };

export type UpdateState = {
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'extracting' | 'ready' | 'installing' | 'error';
  version: string; notes: string; message: string; progress: number;
  auto: boolean; available: boolean; current: string; build: string;
};
const updateWatchers = new Set<(s: UpdateState) => void>();
const updateOpeners = new Set<() => void>();
export const updates = {
  watch(f: (s: UpdateState) => void): () => void {
    updateWatchers.add(f);
    call<UpdateState>('update.get').then(f, () => {});
    return () => void updateWatchers.delete(f);
  },
  /** The menu command asks for the page that shows the answer. */
  onOpen(f: () => void): () => void {
    updateOpeners.add(f);
    return () => void updateOpeners.delete(f);
  },
  check: () => void call('update.check'),
  install: () => void call('update.install'),
  later: () => void call('update.later'),
  auto: (on: boolean) => void call('update.auto', { on }),
};
const powerWatchers = new Set<(asleep: boolean) => void>();
export function onPower(f: (asleep: boolean) => void): () => void {
  powerWatchers.add(f);
  return () => void powerWatchers.delete(f);
}

let session = 0;
let listener: ((e: PlayerEvent) => void) | null = null;
const watchers = new Set<(e: PlayerEvent) => void>();
const fullscreenWatchers = new Set<(on: boolean) => void>();
export let isFullscreen = false;

(window as any).__luma = (e: Incoming) => {
  if (e.type === 'power') powerWatchers.forEach((f) => f(e.asleep));
  else if (e.type === 'update') updateWatchers.forEach((f) => f(e));
  else if (e.type === 'update.open') updateOpeners.forEach((f) => f());
  else if (e.type === 'fullscreen') {
    isFullscreen = e.on;
    fullscreenWatchers.forEach((f) => f(e.on));
  } else if (e.type === 'player' && e.session === session && listener) {
    listener(e);
    watchers.forEach((f) => f(e));
  }
};

export function onFullscreen(f: (on: boolean) => void): () => void {
  fullscreenWatchers.add(f);
  return () => void fullscreenWatchers.delete(f);
}

/** For the player controls: events of whichever stream is open. */
export function onPlayer(f: (e: PlayerEvent) => void): () => void {
  watchers.add(f);
  return () => void watchers.delete(f);
}

export type EngineChoice = 'auto' | 'avplayer' | 'vlc';
let engineChoice: EngineChoice = 'auto';
export const setEngineChoice = (e: EngineChoice) => void (engineChoice = e);
let privateMode = false;
export const setPrivateMode = (on: boolean) => void (privateMode = on);

export const media = {
  /** One stream at a time: opening replaces the previous one and its events. */
  open(url: string, startAt: number, emit: (e: PlayerEvent) => void) {
    session += 1;
    const auto = engineChoice === 'auto';
    listener = (e) => {
      if (e.event === 'playing' && auto && !privateMode) learnEngine(store, url, e.engine, Date.now());
      emit(e);
    };
    const engine = auto ? (rememberedEngine(store, url, Date.now()) ?? 'auto') : engineChoice;
    call('player.play', { url, session, startAt, engine }).catch(() =>
      emit({ event: 'error', message: 'Yayın adresi geçersiz' }),
    );
  },
  close() {
    session += 1;
    listener = null;
    void call('player.stop');
  },
  /** Loads the slower engine ahead of the first channel. */
  warm: () => void call('player.warm').catch(() => {}),
  pause: (paused: boolean) => void call('player.pause', { paused }),
  seek: (to: number) => void call('player.seek', { to }),
  volume: (volume: number, muted: boolean) => void call('player.volume', { volume, muted }),
  pip: () => void call('player.pip'),
  /** Asked for only while the performance panel is open. */
  stats: () => call<EngineStats>('player.stats'),
  select: (kind: 'audio' | 'subtitle', id: number) => void call('player.select', { kind, id }),
  tracks: () => call<Record<'audio' | 'subtitle', { id: number; name: string; selected: boolean }[]>>('player.tracks'),
};

// Providers, guides, TMDB and TheSportsDB are read natively: no CORS, no page origin.
const pageFetch = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!/^https?:\/\//i.test(url)) return pageFetch(input, init);
  let target: string;
  try {
    target = new URL(url).href;
  } catch {
    return Promise.reject(new TypeError('invalid url'));
  }
  return pageFetch('luma://app/__net', { signal: init?.signal, cache: 'no-store', headers: { 'x-luma-url': target } }).then((response) => {
    const code = response.headers.get('x-luma-error');
    if (code !== null) throw new NetError(Number(code));
    return response;
  });
};

/* Small settings, read once at start and written through. Credentials go to the Keychain. */
const STATE_KEY = 'luma.v2';
const memory = new Map<string, string>();
type Secrets = { tmdbKey?: string; profiles?: Record<string, { url: string; epgUrl: string }> };

export function splitSecrets(json: string): { open: string; secrets: string } {
  const state = JSON.parse(json);
  const secrets: Secrets = { tmdbKey: state.tmdbKey ?? '', profiles: {} };
  state.tmdbKey = '';
  for (const p of state.profiles ?? []) {
    secrets.profiles![p.id] = { url: p.url, epgUrl: p.epgUrl };
    p.url = '';
    p.epgUrl = '';
  }
  return { open: JSON.stringify(state), secrets: JSON.stringify(secrets) };
}

export function joinSecrets(open: string, secretsJson: string): string {
  const state = JSON.parse(open);
  const secrets = JSON.parse(secretsJson) as Secrets;
  state.tmdbKey = secrets.tmdbKey ?? '';
  for (const p of state.profiles ?? []) Object.assign(p, secrets.profiles?.[p.id]);
  return JSON.stringify(state);
}

let saveFailed: () => void = () => {};
export const onSaveFailure = (f: () => void) => void (saveFailed = f);
let chain = Promise.resolve();
const queue = (job: () => Promise<unknown>) => {
  chain = chain.then(job).then(() => {}, () => saveFailed());
};

export const store: Store = {
  getItem: (key) => memory.get(key) ?? null,
  setItem(key, value) {
    if (memory.get(key) === value) return;
    memory.set(key, value);
    if (key === STATE_KEY) {
      const { open, secrets } = splitSecrets(value);
      queue(async () => {
        await call('secrets.set', { value: secrets });
        await call('kv.set', { key, value: open });
      });
    } else queue(() => call('kv.set', { key, value }));
  },
  removeItem(key) {
    memory.delete(key);
    queue(() => call('kv.del', { key }));
  },
};

export async function boot(): Promise<void> {
  const info = await call<{ secrets: string; fullscreen: boolean }>('boot');
  isFullscreen = info.fullscreen;
  const keys = await call<string[]>('kv.keys', { prefix: 'luma.' });
  await Promise.all(
    keys.map(async (key) => {
      const value = await call<string | null>('kv.get', { key });
      if (value !== null) memory.set(key, key === STATE_KEY ? joinSecrets(value, info.secrets) : value);
    }),
  );
}
