/** What each "clear" action removes. Nothing outside these keys and fields is touched. */
import { clearWatch, loadWatch, type WatchMap } from './core/storage/watch.ts';
import type { AppState, Store } from './core/storage/state.ts';
import { ENGINE_MEMORY_KEY } from './player/engineMemory.ts';

export type HistoryKind = 'search' | 'channels' | 'watched' | 'continue' | 'performance' | 'images' | 'all';

export const STREAM_HISTORY_KEY = 'luma.streamHistory';
const SESSIONS_KEY = 'luma.sessions';

function rewriteWatch(store: Store, state: AppState, edit: (map: WatchMap) => WatchMap): void {
  for (const p of state.profiles) {
    const next = edit(loadWatch(store, p.id));
    if (Object.keys(next).length) store.setItem(`luma.watch.${p.id}`, JSON.stringify(next));
    else clearWatch(store, p.id);
  }
}

/** Clears stored records and returns the fields of the app state that change. The image cache is the host's. */
export function clearRecords(kind: HistoryKind, state: AppState, store: Store): Partial<AppState> {
  switch (kind) {
    case 'search':
      return { recentSearches: [] };
    case 'channels':
      return { profiles: state.profiles.map((p) => ({ ...p, recents: [], lastChannelId: '' })) };
    case 'watched':
      rewriteWatch(store, state, (map) => Object.fromEntries(Object.entries(map).filter(([, w]) => !w.done)));
      return {};
    case 'continue':
      // Finished episodes stay as history, but no longer put their series under "Devam et".
      rewriteWatch(store, state, (map) => Object.fromEntries(
        Object.entries(map).filter(([, w]) => w.done).map(([id, w]) => [id, id.includes('|') ? { ...w, off: true } : w]),
      ));
      return {};
    case 'performance':
      store.removeItem(STREAM_HISTORY_KEY);
      store.removeItem(SESSIONS_KEY);
      store.removeItem(ENGINE_MEMORY_KEY);
      return {};
    case 'images':
      return {};
    case 'all':
      for (const p of state.profiles) clearWatch(store, p.id);
      clearRecords('performance', state, store);
      return { ...clearRecords('search', state, store), ...clearRecords('channels', state, store) };
  }
}
