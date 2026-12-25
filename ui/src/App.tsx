import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadGuide } from './core/epg/load.ts';
import type { Guide } from './core/epg/xmltv.ts';
import { loadPlaylist, PlaylistError } from './core/playlist/loadPlaylist.ts';
import type { LoadProgress } from './core/playlist/progress.ts';
import { fold, pushRecent, toggle } from './core/playlist/library.ts';
import { loadXtream, parseXtreamUrl } from './core/playlist/xtream.ts';
import { httpsVariant, isPlainHttp } from './core/playlist/address.ts';
import type { Channel, Playlist } from './core/playlist/types.ts';
import { dbDelete, dbGet, dbSet } from './core/storage/db.ts';
import { activeProfile, cacheKey, epgKey, loadState, newProfile, saveState, type AppState, type Profile } from './core/storage/state.ts';
import { clearWatch, loadWatch, type WatchMap } from './core/storage/watch.ts';
import { clearRecords, type HistoryKind } from './privacy.ts';
import { createMetaStore } from './core/tmdb/cache.ts';
import { createClient, TmdbError } from './core/tmdb/client.ts';
import { createTmdbService } from './core/tmdb/service.ts';
import { createVodBuilder } from './core/vod/builder.ts';
import { buildCatalog } from './core/vod/catalog.ts';
import { deleteLibrary, loadIndex, saveLibrary } from './core/vod/library.ts';
import type { Title, VodIndex } from './core/vod/types.ts';
import { call, isFullscreen, onFullscreen, onSaveFailure, setEngineChoice, setPrivateMode, store, updates, type EngineChoice } from './native.ts';
import { arrowNavigation } from './nav.ts';
import { Player, type Watching } from './Player.tsx';
import { Home } from './screens/Home.tsx';
import { Detail, Library, playRequest } from './screens/Library.tsx';
import { Continue, MyList, Search } from './screens/Lists.tsx';
import { Live } from './screens/Live.tsx';
import { Settings, type ListStatus, type Section, type SourceDraft } from './screens/Settings.tsx';
import { Sports } from './screens/Sports.tsx';
import { UpdatePrompt } from './screens/Update.tsx';
import { Icon, Services } from './ui.tsx';
import { Nav } from './Nav.tsx';
import type { IconName } from './core/ui/Icon.tsx';
import wordmark from './wordmark.svg';

type Tab = 'home' | 'live' | 'movies' | 'series' | 'sports' | 'search' | 'list' | 'continue' | 'settings';

const TABS: [Tab, string, IconName][] = [['home', 'Ana Sayfa', 'home'], ['live', 'Canlı TV', 'tv'], ['sports', 'Spor', 'sports'], ['movies', 'Filmler', 'film'], ['series', 'Diziler', 'series']];
const SIDE: [Tab, string, IconName][] = [['search', 'Arama', 'search'], ['continue', 'Devam et', 'history'], ['list', 'Listem', 'bookmark'], ['settings', 'Ayarlar', 'settings']];
const ENGINE_KEY = 'luma.engine';
const GUIDE_AGE = 12 * 3600_000;

const idle: ListStatus = { busy: false, message: '', error: false };

async function indexCatalog(profileId: string, playlist: Playlist | null, index: VodIndex | null) {
  if (playlist) await call('index.put', { scope: `live:${profileId}`, rows: playlist.channels.map((c) => [c.id, fold(c.name), '']) });
  if (index) await call('index.put', { scope: `vod:${profileId}`, rows: index.titles.map((t) => [t.id, fold(t.name), '']) });
}

export function App() {
  const [state, setState] = useState<AppState>(() => loadState(store));
  const stateRef = useRef(state);
  stateRef.current = state;
  const [tab, setTab] = useState<Tab>('home');
  const [section, setSection] = useState<Section>('sources');
  const [title, setTitle] = useState<Title | null>(null);
  const [watching, setWatching] = useState<Watching | null>(null);
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [vod, setVod] = useState<VodIndex | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [watch, setWatch] = useState<WatchMap>({});
  const [listStatus, setListStatus] = useState(idle);
  const [ready, setReady] = useState(false);
  const [indexed, setIndexed] = useState(0);
  const [fullscreen, setFullscreen] = useState(isFullscreen);
  const [toast, setToast] = useState('');
  const [engine, setEngine] = useState<EngineChoice>(() => (store.getItem(ENGINE_KEY) as EngineChoice) || 'auto');
  const loading = useRef(0);

  const patch = useCallback((p: Partial<AppState>) => {
    setState((s) => {
      const next = { ...s, ...p };
      saveState(store, next);
      return next;
    });
  }, []);
  const updateProfile = useCallback((id: string, p: Partial<Profile>) => {
    setState((s) => {
      const next = { ...s, profiles: s.profiles.map((x) => (x.id === id ? { ...x, ...p } : x)) };
      saveState(store, next);
      return next;
    });
  }, []);

  const profile = activeProfile(state);
  const activeId = profile?.id ?? '';
  const catalog = useMemo(() => buildCatalog(vod), [vod]);

  useEffect(() => setEngineChoice(engine), [engine]);
  useEffect(() => onFullscreen(setFullscreen), []);
  setPrivateMode(state.privateMode);
  useEffect(() => onSaveFailure(() => setToast('Ayarlar kaydedilemedi. Anahtar Zinciri erişimini ve boş disk alanını kontrol et.')), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 6000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    document.documentElement.classList.toggle('watching', !!watching);
  }, [watching]);

  /** Resolves to true once the list was loaded and stored. */
  const loadList = useCallback(async (profileId: string, url: string, source?: 'xtream'): Promise<boolean> => {
    const run = ++loading.current;
    const startedAt = Date.now();
    let load: NonNullable<ListStatus['load']> = { stage: 'connect', startedAt };
    let shownAt = 0;
    const show = () => setListStatus({ busy: true, message: '', error: false, load });
    const progress = (p: LoadProgress) => {
      if (run !== loading.current) return;
      const changed = p.stage !== load.stage;
      load = { startedAt, fallback: load.fallback, ...p };
      const now = Date.now();
      if (!changed && now - shownAt < 150) return;
      shownAt = now;
      show();
    };
    show();
    try {
      let builder = createVodBuilder();
      let next: Playlist;
      let note = '';
      let via = source;
      const creds = parseXtreamUrl(url);
      if (source === 'xtream' && creds) {
        ({ playlist: next, note } = await loadXtream(creds, builder.add, undefined, undefined, builder.addSeries, progress));
      } else {
        try {
          next = await loadPlaylist(url, builder.add, undefined, undefined, progress);
        } catch (e) {
          if (!creds || !(e instanceof PlaylistError) || run !== loading.current) throw e;
          load = { startedAt, stage: 'connect', fallback: e.message };
          show();
          builder = createVodBuilder();
          try {
            ({ playlist: next, note } = await loadXtream(creds, builder.add, undefined, undefined, builder.addSeries, progress));
            via = 'xtream';
          } catch (apiError) {
            const why = apiError instanceof PlaylistError ? apiError.message : 'Xtream API denemesi başarısız.';
            throw new PlaylistError(`${e.message} Xtream API de denendi: ${why}`);
          }
        }
      }
      if (run !== loading.current || !stateRef.current.profiles.some((p) => p.id === profileId)) return false;
      progress({ stage: 'save', ratio: 0 });
      if (!(await dbSet(cacheKey(profileId), next))) throw new PlaylistError('Liste bu Mac’e kaydedilemedi.');
      progress({ stage: 'save', ratio: 1 / 3 });
      const index = await saveLibrary(profileId, builder.result());
      progress({ stage: 'save', ratio: 2 / 3 });
      await indexCatalog(profileId, next, index);
      if (run !== loading.current || stateRef.current.activeId !== profileId) return false;
      setPlaylist(next);
      setVod(index);
      setIndexed((n) => n + 1);
      if (via !== source) updateProfile(profileId, { source: via });
      const movies = index?.titles.filter((t) => t.kind === 'movie').length ?? 0;
      const series = (index?.titles.length ?? 0) - movies;
      setListStatus({ busy: false, error: false, load: { startedAt, endedAt: Date.now(), stage: 'done', fallback: load.fallback }, message: `${next.channels.length.toLocaleString('tr')} canlı kanal, ${movies.toLocaleString('tr')} film, ${series.toLocaleString('tr')} dizi yüklendi.${via === 'xtream' ? ' Xtream API kullanıldı.' : ''}${note ? ` ${note}` : ''}` });
      return true;
    } catch (e) {
      if (run !== loading.current) return false;
      setListStatus({ busy: false, error: true, load: { ...load, endedAt: Date.now() }, message: `${e instanceof PlaylistError ? e.message : 'Kaynak yüklenemedi.'} Önceki kayıtlar korunuyor.` });
      return false;
    }
  }, [updateProfile]);

  /** HTTPS first; the plain address is used only if that does not load. */
  const loadPreferringHttps = useCallback(async (profileId: string, url: string, source?: 'xtream') => {
    const secure = httpsVariant(url);
    const run = loading.current;
    // Asked without path or query, so no credentials are sent until a valid certificate has answered.
    const answers = await fetch(`${new URL(secure).origin}/`, { signal: AbortSignal.timeout(4000) }).then((r) => r.status < 500, () => false);
    if (run !== loading.current) return;
    if (answers) {
      updateProfile(profileId, { url: secure });
      if (await loadList(profileId, secure, source)) return;
      if (loading.current !== run + 1) return;
      updateProfile(profileId, { url });
    }
    void loadList(profileId, url, source);
  }, [loadList, updateProfile]);

  useEffect(() => {
    let live = true;
    setReady(false);
    setPlaylist(null);
    setVod(null);
    setGuide(null);
    setWatch(activeId ? loadWatch(store, activeId) : {});
    if (!activeId) return void setReady(true);
    void Promise.all([dbGet<Playlist>(cacheKey(activeId)), loadIndex(activeId), dbGet<Guide>(epgKey(activeId))]).then(([list, index, g]) => {
      if (!live) return;
      setPlaylist(list);
      setVod(index);
      setGuide(g);
      setReady(true);
    });
    return () => void (live = false);
  }, [activeId]);

  // One guide download at a time, never during playback; a failed refresh keeps the old data.
  const guideUrl = profile?.epgUrl || playlist?.epgUrl || '';
  const playing = !!watching;
  const guideAt = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!activeId || !playlist?.channels.length || !guideUrl || playing) return;
    if (Date.now() - (guideAt.current[activeId] ?? 0) < GUIDE_AGE) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      loadGuide(guideUrl, playlist.channels, abort.signal).then(async (g) => {
        guideAt.current[activeId] = Date.now();
        await dbSet(epgKey(activeId), g);
        if (!abort.signal.aborted) setGuide(g);
      }, () => {
        if (!abort.signal.aborted) guideAt.current[activeId] = Date.now() - GUIDE_AGE + 15 * 60_000;
      });
    }, 2500);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [activeId, playlist, guideUrl, playing]);

  const keyRef = useRef(state.tmdbKey);
  keyRef.current = state.tmdbKey;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const tmdb = useMemo(() => createTmdbService(createClient({ key: () => keyRef.current, allowed: () => !playingRef.current }), createMetaStore(), store), []);
  const services = useMemo(() => ({ tmdb, hasKey: !!state.tmdbKey }), [tmdb, state.tmdbKey]);

  const channelById = useMemo(() => new Map(playlist?.channels.map((c) => [c.id, c])), [playlist]);
  const favorites = useMemo(() => (profile?.favorites ?? []).map((id) => channelById.get(id)).filter((c): c is Channel => !!c), [profile?.favorites, channelById]);
  const recents = useMemo(() => (profile?.recents ?? []).map((r) => channelById.get(r.id)).filter((c): c is Channel => !!c), [profile?.recents, channelById]);

  const go = useCallback((t: string) => {
    setTitle(null);
    setTab(t as Tab);
  }, []);
  // From the app menu. While something plays, the answer waits in Settings.
  useEffect(() => updates.onOpen(() => {
    setSection('about');
    go('settings');
  }), [go]);
  const playChannel = useCallback((channel: Channel, queue: Channel[]) => {
    setWatching({ kind: 'live', channel, queue });
  }, []);

  const gen = vod?.gen ?? 0;
  const playTitle = useCallback((t: Title) => {
    const p = activeProfile(stateRef.current);
    if (!p) return;
    // Anything that cannot start straight away opens its page, which explains why.
    playRequest(t, p.id, p.url, gen, loadWatch(store, p.id)).then(
      (r) => (r ? setWatching({ kind: 'vod', ...r }) : setTitle(t)),
      () => setTitle(t),
    );
  }, [gen]);

  const watchedId = watching?.kind === 'live' ? watching.channel.id : '';
  useEffect(() => {
    if (!watchedId || !activeId || !stateRef.current.rememberLast || stateRef.current.privateMode) return;
    const p = stateRef.current.profiles.find((x) => x.id === activeId);
    if (p) updateProfile(activeId, { lastChannelId: watchedId, recents: pushRecent(p.recents, { id: watchedId, at: Date.now() }) });
  }, [watchedId, activeId, updateProfile]);

  const closePlayer = useCallback(() => {
    setWatching(null);
    setWatch(activeId ? loadWatch(store, activeId) : {});
  }, [activeId]);
  // The last position is written while the player unmounts, after closePlayer read the map.
  useEffect(() => {
    if (!watching && activeId) setWatch(loadWatch(store, activeId));
  }, [watching, activeId]);

  const saveSource = useCallback((draft: SourceDraft) => {
    const id = draft.id ?? crypto.randomUUID();
    const s = stateRef.current;
    const existing = s.profiles.find((p) => p.id === id);
    const saved: Profile = { ...(existing ?? newProfile(id, draft.name)), name: draft.name, url: draft.url, epgUrl: draft.epgUrl, source: draft.source };
    const next = { ...s, activeId: id, profiles: existing ? s.profiles.map((p) => (p.id === id ? saved : p)) : [...s.profiles, saved] };
    stateRef.current = next;
    saveState(store, next);
    setState(next);
    delete guideAt.current[id];
    if (draft.schemeless && isPlainHttp(draft.url)) void loadPreferringHttps(id, draft.url, draft.source);
    else void loadList(id, draft.url, draft.source);
  }, [loadList, loadPreferringHttps]);

  const removeSource = useCallback((id: string) => {
    const s = stateRef.current;
    const profiles = s.profiles.filter((p) => p.id !== id);
    patch({ profiles, activeId: s.activeId === id ? (profiles[0]?.id ?? '') : s.activeId });
    clearWatch(store, id);
    void dbDelete(cacheKey(id));
    void dbDelete(epgKey(id));
    void deleteLibrary(id);
    void call('index.put', { scope: `live:${id}`, rows: [] });
    void call('index.put', { scope: `vod:${id}`, rows: [] });
    setListStatus(idle);
  }, [patch]);

  const clearHistory = useCallback(async (kind: HistoryKind) => {
    if (kind === 'images' || kind === 'all') await call('images.clear');
    const changed = clearRecords(kind, stateRef.current, store);
    if (Object.keys(changed).length) patch(changed);
    setWatch(activeId ? loadWatch(store, activeId) : {});
  }, [patch, activeId]);

  const testTmdb = useCallback(async () => {
    try {
      const client = createClient({ key: () => keyRef.current });
      const probe = createTmdbService(client, { get: async () => null, set: async () => {}, clear: async () => {} }, store);
      await probe.popular('movie');
      return 'TMDB bağlantısı çalışıyor.';
    } catch (e) {
      if (e instanceof TmdbError && e.kind === 'auth') return 'TMDB anahtarı kabul etmedi.';
      return 'TMDB’ye ulaşılamadı. İnternet bağlantısını kontrol et.';
    }
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (watching) return;
      if (e.metaKey && e.key >= '1' && e.key <= '5') {
        e.preventDefault();
        return go(TABS[Number(e.key) - 1][0]);
      }
      if (e.metaKey && e.key === 'f' && !e.ctrlKey) {
        e.preventDefault();
        return go('search');
      }
      if (e.key === 'Escape') {
        const sheet = document.querySelector<HTMLElement>('.sheet-back');
        if (sheet) return sheet.click();
        if (title) return setTitle(null);
        return (document.activeElement as HTMLElement | null)?.blur();
      }
      arrowNavigation(e);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [watching, title, go]);

  // The empty parts of the top bars move the window, like a native title bar.
  useEffect(() => {
    const target = (e: MouseEvent) => (e.target as HTMLElement).closest('.top, [data-drag]') && !(e.target as HTMLElement).closest('button, input, select');
    const down = (e: MouseEvent) => {
      if (e.button === 0 && e.detail === 1 && target(e)) void call('window.drag');
    };
    const twice = (e: MouseEvent) => {
      if (target(e)) void call('window.zoom');
    };
    window.addEventListener('mousedown', down);
    window.addEventListener('dblclick', twice);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('dblclick', twice);
    };
  }, []);

  const busy = listStatus.busy || !ready;
  let screen;
  if (title && profile && vod) {
    const inList = profile.myList.includes(title.id);
    screen = <Detail title={title} profileId={profile.id} profileUrl={profile.url} gen={vod.gen} watch={watch} inList={inList} toggleList={() => updateProfile(profile.id, { myList: toggle(profile.myList, title.id) })} play={(r) => setWatching({ kind: 'vod', ...r })} back={() => setTitle(null)} />;
  } else if (tab === 'home') screen = <Home catalog={catalog} watch={watch} favorites={favorites} recents={recents} myList={profile?.myList ?? []} playTitle={playTitle} toggleList={(t) => profile && updateProfile(profile.id, { myList: toggle(profile.myList, t.id) })} hasSource={!!profile} loading={busy} openTitle={setTitle} playChannel={playChannel} go={go} />;
  else if (tab === 'live') screen = <Live playlist={playlist} profile={profile} guide={guide} loading={busy} play={playChannel} update={(p) => profile && updateProfile(profile.id, p)} go={go} />;
  else if (tab === 'movies' || tab === 'series') screen = <Library key={tab} kind={tab === 'movies' ? 'movie' : 'series'} catalog={catalog} watch={watch} open={setTitle} loading={busy} go={go} />;
  else if (tab === 'sports') screen = <Sports channels={playlist?.channels ?? []} guide={guide} play={playChannel} />;
  else if (tab === 'search') screen = <Search profileId={activeId} channels={playlist?.channels ?? []} catalog={catalog} indexed={indexed} recent={state.recentSearches} remember={(q) => !stateRef.current.privateMode && patch({ recentSearches: [q, ...stateRef.current.recentSearches.filter((x) => x !== q)].slice(0, 12) })} open={setTitle} play={playChannel} />;
  else if (tab === 'list') screen = <MyList ids={profile?.myList ?? []} favorites={favorites} catalog={catalog} watch={watch} open={setTitle} play={playChannel} />;
  else if (tab === 'continue') screen = <Continue catalog={catalog} watch={watch} open={setTitle} remove={(t) => {
    if (!profile) return;
    const kept = Object.fromEntries(Object.entries(loadWatch(store, profile.id)).filter(([k]) => k.split('|')[0] !== t.id));
    store.setItem(`luma.watch.${profile.id}`, JSON.stringify(kept));
    setWatch(kept);
  }} />;
  else screen = <Settings state={state} section={section} setSection={setSection} listStatus={listStatus} engine={engine} setEngine={(e) => { setEngine(e); store.setItem(ENGINE_KEY, e); }} patch={patch} saveSource={saveSource} removeSource={removeSource} activate={(id) => { loading.current++; setListStatus(idle); patch({ activeId: id }); }} refresh={() => profile && void loadList(profile.id, profile.url, profile.source)} tryHttps={() => profile && void loadList(profile.id, httpsVariant(profile.url), profile.source).then((ok) => ok && updateProfile(profile.id, { url: httpsVariant(profile.url) }))} clear={clearHistory} testTmdb={testTmdb} />;

  return (
    <Services.Provider value={services}>
      <div className={fullscreen ? 'fullscreen' : ''}>
        {watching ? (
          <Player watching={watching} state={state} guide={guide} fullscreen={fullscreen}
            favorite={watching.kind === 'live' && !!profile?.favorites.includes(watching.channel.id)}
            toggleFavorite={() => profile && watching.kind === 'live' && updateProfile(profile.id, { favorites: toggle(profile.favorites, watching.channel.id) })}
            change={setWatching} close={closePlayer} />
        ) : (
          <>
            <header className="top">
              <img className="wordmark" src={wordmark} alt="Luma" />
              <Nav tabs={TABS} active={title ? '' : tab} go={go} />
              <div className="top-icons">
                {state.privateMode && (
                  <button className="round private-mark" onClick={() => { setSection('history'); go('settings'); }} title="Gizli izleme açık" aria-label="Gizli izleme açık"><Icon name="eyeOff" size={19} /></button>
                )}
                {SIDE.map(([id, label, icon]) => (
                  <button key={id} className={`round${tab === id && !title ? ' on' : ''}`} onClick={() => go(id)} title={label} aria-label={label}><Icon name={icon} size={20} /></button>
                ))}
              </div>
            </header>
            {screen}
            <UpdatePrompt />
          </>
        )}
        {toast && <div className="toast" role="status">{toast}</div>}
      </div>
    </Services.Provider>
  );
}
