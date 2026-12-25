import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { applyFilter, NO_FILTER, QUALITIES, type Catalog, type Filter, type Sort } from '../core/vod/catalog.ts';
import { loadDetail } from '../core/vod/library.ts';
import { loadSeriesEpisodes, parseXtreamUrl, SERIES_PREFIX } from '../core/playlist/xtream.ts';
import { episodeKey, nextEpisode, progress, resumeAt, type WatchMap } from '../core/storage/watch.ts';
import type { Details, SeasonEpisode } from '../core/tmdb/service.ts';
import type { Episode, Title, TitleDetail, VodKind, Version } from '../core/vod/types.ts';
import { timecode, runtime } from '../core/ui/format.ts';
import { Empty, IMAGE, Icon, Img, Poster, Services, VirtualGrid, useArt } from '../ui.tsx';
import { titleProgress } from './Home.tsx';
import { Backdrop, TitleMark } from './Hero.tsx';

const SORTS: [Sort, string][] = [['az', 'A’dan Z’ye'], ['new', 'Son eklenen'], ['year', 'Yıla göre']];

/** Filters and scroll position, for coming back to the tab. Kept in memory only. */
const places: Partial<Record<VodKind, { filter: Filter; top: number }>> = {};

export function Library({ kind, catalog, watch, open, loading, go }: { kind: VodKind; catalog: Catalog; watch: WatchMap; open: (t: Title) => void; loading: boolean; go: (tab: string) => void }) {
  const [start] = useState(() => places[kind] ?? { filter: NO_FILTER, top: 0 });
  const [filter, setFilter] = useState<Filter>(start.filter);
  const top = useRef(start.top);
  places[kind] = { filter, top: top.current };
  const all = kind === 'movie' ? catalog.movies : catalog.series;
  const groups = useMemo(() => [...new Set(all.map((t) => t.group))].sort((a, b) => a.localeCompare(b, 'tr')), [all]);
  const titles = useMemo(() => applyFilter(all, filter), [all, filter]);
  const name = kind === 'movie' ? 'Filmler' : 'Diziler';
  if (!all.length) {
    return <div className="page"><Empty title={loading ? `${name} yükleniyor…` : `${name} kütüphanesi boş`} text={loading ? 'Kaynak okunuyor.' : `Etkin IPTV kaynağında ${kind === 'movie' ? 'film' : 'dizi'} bulunmadı veya henüz bir kaynak eklenmedi.`} action={loading ? undefined : { label: 'IPTV kaynakları', run: () => go('settings') }} /></div>;
  }
  return (
    <div className="library">
      <div className="library-head">
        <h1 className="page-title">{name}</h1>
        <span className="muted">{titles.length.toLocaleString('tr')}</span>
        <select className="field" aria-label="Kategori" value={filter.group} onChange={(e) => setFilter({ ...filter, group: e.target.value })}>
          <option value="">Tüm kategoriler</option>
          {groups.map((g) => <option key={g}>{g}</option>)}
        </select>
        <select className="field" aria-label="Kalite" value={filter.quality} onChange={(e) => setFilter({ ...filter, quality: e.target.value })}>
          <option value="">Tüm kaliteler</option>
          {QUALITIES.map((q) => <option key={q}>{q}</option>)}
        </select>
        <select className="field" aria-label="Sıralama" value={filter.sort} onChange={(e) => setFilter({ ...filter, sort: e.target.value as Sort })}>
          {SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </div>
      <VirtualGrid titles={titles} resetKey={JSON.stringify(filter)} startTop={start.top} onScroll={(value) => { top.current = value; places[kind] = { filter, top: value }; }} render={(t) => <Poster title={t} onOpen={() => open(t)} progress={titleProgress(t, watch)} />} />
    </div>
  );
}

export interface VodRequest {
  title: Title;
  episodes: Episode[];
  episode: Episode | null;
  version: Version;
  startAt: number;
}

interface DetailProps {
  title: Title;
  profileId: string;
  profileUrl: string;
  gen: number;
  watch: WatchMap;
  inList: boolean;
  toggleList: () => void;
  play: (request: VodRequest) => void;
  back: () => void;
}

/** What "Oynat" means for a title outside its detail page; null if it has nothing playable. */
export async function playRequest(title: Title, profileId: string, profileUrl: string, gen: number, watch: WatchMap): Promise<VodRequest | null> {
  const detail = await readDetail({ title, profileId, profileUrl, gen });
  if (title.kind === 'movie') {
    const version = detail.versions[0];
    return version ? { title, episodes: [], episode: null, version, startAt: resumeAt(watch[title.id]) } : null;
  }
  const episode = nextEpisode(title.id, detail.episodes, watch) ?? detail.episodes[0];
  return episode ? { title, episodes: detail.episodes, episode, version: episode.versions[0], startAt: resumeAt(watch[episodeKey(title.id, episode.season, episode.episode)]) } : null;
}

async function readDetail(p: Pick<DetailProps, 'title' | 'profileId' | 'profileUrl' | 'gen'>): Promise<TitleDetail> {
  const stored = await loadDetail(p.profileId, p.gen, p.title.chunk, p.title.id);
  if (!stored) throw new Error('Bu başlığın kayıtları okunamadı. Kaynağı Ayarlar’dan yenile.');
  const pending = stored.versions.filter((v) => v.url.startsWith(SERIES_PREFIX));
  if (p.title.kind !== 'series' || stored.episodes.length || !pending.length) return stored;
  const creds = parseXtreamUrl(p.profileUrl);
  if (!creds) throw new Error('Bölümler için Xtream bilgileri gerekli. Kaynağı kontrol et.');
  const episodes: Episode[] = [];
  for (const v of pending) {
    for (const e of await loadSeriesEpisodes(creds, v.url.slice(SERIES_PREFIX.length))) {
      const same = episodes.find((x) => x.season === e.season && x.episode === e.episode);
      const versions = e.versions.map((x) => ({ ...x, label: v.label }));
      if (same) same.versions.push(...versions);
      else episodes.push({ ...e, versions });
    }
  }
  return { versions: [], episodes: episodes.sort((a, b) => a.season - b.season || a.episode - b.episode) };
}

export function Detail(p: DetailProps) {
  const { tmdb, hasKey } = useContext(Services);
  const art = useArt(p.title);
  const [detail, setDetail] = useState<TitleDetail | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState<Details | null>(null);
  const [season, setSeason] = useState<number | null>(null);
  const [meta, setMeta] = useState<SeasonEpisode[]>([]);
  const [version, setVersion] = useState(0);
  const [tries, setTries] = useState(0);
  const { title, profileId, gen } = p;

  useEffect(() => {
    let live = true;
    setError('');
    setDetail(null);
    readDetail(p).then((d) => live && setDetail(d), (e: Error) => live && setError(e.message));
    return () => void (live = false);
  }, [title.id, profileId, gen, tries]);

  const tmdbId = art?.tmdbId ?? 0;
  useEffect(() => {
    if (!tmdbId || !hasKey) return;
    const abort = new AbortController();
    tmdb.details(title.kind, tmdbId, abort.signal).then(setInfo, () => {});
    return () => abort.abort();
  }, [tmdb, hasKey, tmdbId, title.kind]);

  const episodes = detail?.episodes ?? [];
  const seasons = useMemo(() => [...new Set(episodes.map((e) => e.season))], [episodes]);
  const next = useMemo(() => (episodes.length ? nextEpisode(title.id, episodes, p.watch) : null), [episodes, title.id, p.watch]);
  const current = season ?? next?.season ?? seasons[0] ?? 0;
  useEffect(() => {
    setMeta([]);
    if (!tmdbId || !hasKey || title.kind !== 'series' || !seasons.length) return;
    const abort = new AbortController();
    tmdb.season(tmdbId, current, abort.signal).then((m) => !abort.signal.aborted && setMeta(m), () => {});
    return () => abort.abort();
  }, [tmdb, hasKey, tmdbId, current, title.kind, seasons.length]);

  const playEpisode = (e: Episode, restart = false) =>
    p.play({ title, episodes, episode: e, version: e.versions[0], startAt: restart ? 0 : resumeAt(p.watch[episodeKey(title.id, e.season, e.episode)]) });
  const movieAt = resumeAt(p.watch[title.id]);
  const chosen = detail?.versions[version] ?? detail?.versions[0];

  return (
    <div className="page">
      <button className="round back" onClick={p.back} aria-label="Geri"><Icon name="back" size={22} /></button>
      <section className="hero detail-hero">
        <Backdrop path={art?.backdrop ?? ''} fallback={title.logo} />
        <div className="hero-copy">
          <TitleMark logo={info?.logo ?? ''} name={art?.title || title.name} />
          <div className="hero-meta">
            {!!(title.year || art?.year) && <span>{title.year || art?.year}</span>}
            {!!info?.runtime && <span>{runtime(info.runtime)}</span>}
            {!!art?.rating && <span>TMDB {art.rating.toFixed(1)}</span>}
            {info?.genres.slice(0, 3).map((g) => <span key={g}>{g}</span>)}
            <span>{title.group}</span>
          </div>
          {art?.overview && <p>{art.overview}</p>}
          <div className="actions">
            {title.kind === 'movie' && chosen && (
              <>
                <button className="btn primary" onClick={() => p.play({ title, episodes: [], episode: null, version: chosen, startAt: movieAt })}>
                  <Icon name="play" size={16} />{movieAt ? `Devam et, ${timecode(movieAt)}` : 'Oynat'}
                </button>
                {!!movieAt && <button className="btn" onClick={() => p.play({ title, episodes: [], episode: null, version: chosen, startAt: 0 })}>Baştan oynat</button>}
                {detail!.versions.length > 1 && (
                  <select className="field" aria-label="Sürüm" value={version} onChange={(e) => setVersion(Number(e.target.value))}>
                    {detail!.versions.map((v, i) => <option key={i} value={i}>{v.label || `Sürüm ${i + 1}`}</option>)}
                  </select>
                )}
              </>
            )}
            {title.kind === 'series' && next && (
              <button className="btn primary" onClick={() => playEpisode(next)}><Icon name="play" size={16} />{`${next.season}. sezon, ${next.episode}. bölüm`}</button>
            )}
            <button className="btn" onClick={p.toggleList}><Icon name={p.inList ? 'check' : 'plus'} size={17} />{p.inList ? 'Listemde' : 'Listeme ekle'}</button>
          </div>
        </div>
      </section>
      <div className="detail-body">
        {error && <Empty title="İçerik açılamadı" text={error} action={{ label: 'Yeniden dene', run: () => setTries(tries + 1) }} />}
        {!detail && !error && <p className="status-line">{title.kind === 'series' ? 'Bölümler yükleniyor…' : 'Yükleniyor…'}</p>}
        {detail && title.kind === 'series' && !episodes.length && <p className="status-line">Sağlayıcı bu dizi için bölüm bildirmedi.</p>}
        {info && (
          <div className="facts">
            {!!info.directors.length && <div><b>Yönetmen</b>  {info.directors.join(', ')}</div>}
            {!!info.cast.length && <div><b>Oyuncular</b>  {info.cast.slice(0, 8).join(', ')}</div>}
          </div>
        )}
        {!!seasons.length && (
          <>
            <div className="seasons">
              {seasons.map((s) => <button key={s} className={`chip${s === current ? ' on' : ''}`} onClick={() => setSeason(s)}>{s ? `${s}. sezon` : 'Özel bölümler'}</button>)}
            </div>
            {episodes.filter((e) => e.season === current).map((e) => {
              const w = p.watch[episodeKey(title.id, e.season, e.episode)];
              const m = meta.find((x) => x.episode === e.episode);
              return (
                <button key={`${e.season}-${e.episode}`} className="episode" onClick={() => playEpisode(e)}>
                  <span className="still">
                    <Img src={m?.still ? `${IMAGE}w300${m.still}` : e.logo} fallback={null} />
                    {!!progress(w) && <span className="bar"><i style={{ width: `${progress(w) * 100}%` }} /></span>}
                  </span>
                  <span className="text">
                    <b>{e.episode}. {m?.name || e.title || 'Bölüm'}</b>
                    {m?.overview && <small>{m.overview}</small>}
                    {w?.done && <small>İzlendi</small>}
                  </span>
                </button>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
