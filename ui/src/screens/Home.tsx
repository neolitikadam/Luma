import { useMemo } from 'react';
import { newTitles, topGroups, type Catalog } from '../core/vod/catalog.ts';
import { progress, type WatchMap, continueIds } from '../core/storage/watch.ts';
import type { Channel } from '../core/playlist/types.ts';
import type { Title } from '../core/vod/types.ts';
import { mergeRecents } from '../live/catalog.ts';
import { Empty, Icon, Logo, Poster } from '../ui.tsx';
import { Slideshow } from './Slideshow.tsx';

export function titleProgress(t: Title, watch: WatchMap): number {
  if (t.kind === 'movie') return progress(watch[t.id]);
  let best: { at: number; value: number } = { at: 0, value: 0 };
  for (const [key, w] of Object.entries(watch)) {
    if (key.startsWith(t.id + '|') && w.at > best.at) best = { at: w.at, value: progress(w) };
  }
  return best.value;
}

interface Props {
  catalog: Catalog;
  watch: WatchMap;
  favorites: Channel[];
  recents: Channel[];
  myList: string[];
  hasSource: boolean;
  loading: boolean;
  openTitle: (t: Title) => void;
  playTitle: (t: Title) => void;
  toggleList: (t: Title) => void;
  playChannel: (c: Channel, queue: Channel[]) => void;
  go: (tab: string) => void;
}

function Shelf({ name, titles, watch, open, more }: { name: string; titles: Title[]; watch: WatchMap; open: (t: Title) => void; more?: () => void }) {
  if (!titles.length) return null;
  return (
    <section className="row">
      <div className="row-head"><h2>{name}</h2>{more && <button onClick={more}>Tümü</button>}</div>
      <div className="shelf">
        {titles.map((t) => <Poster key={t.id} title={t} onOpen={() => open(t)} progress={titleProgress(t, watch)} />)}
      </div>
    </section>
  );
}

function Channels({ name, list, play }: { name: string; list: Channel[]; play: Props['playChannel'] }) {
  if (!list.length) return null;
  return (
    <section className="row">
      <div className="row-head"><h2>{name}</h2></div>
      <div className="shelf tiles-row">
        {list.map((c) => (
          <button key={c.id} className="tile" onClick={() => play(c, list)} title={c.name}>
            <Logo channel={c} />
            <span className="poster-name">{c.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function heroActions(p: Props, title: Title) {
  const listed = p.myList.includes(title.id);
  return (
    <>
      <button className="btn primary" data-hero="play" onClick={() => p.playTitle(title)}><Icon name="play" size={16} />Oynat</button>
      <button className="btn" data-hero="details" onClick={() => p.openTitle(title)}><Icon name="info" size={17} />Detaylar</button>
      <button className="btn" data-hero="list" aria-pressed={listed} onClick={() => p.toggleList(title)}><Icon name={listed ? 'check' : 'plus'} size={17} />{listed ? 'Listemde' : 'Listem'}</button>
    </>
  );
}

/** Variants of one channel share a tile. The tile opens the variant watched last. */
function Recents({ list, play }: { list: Channel[]; play: Props['playChannel'] }) {
  const cards = useMemo(() => mergeRecents(list), [list]);
  if (!cards.length) return null;
  return (
    <section className="row">
      <div className="row-head"><h2>Son izlenen kanallar</h2></div>
      <div className="shelf tiles-row">
        {cards.map((card) => {
          const last = card.variants[0].channel;
          return (
            <div key={last.id} className="tile-wrap">
              <button className="tile" onClick={() => play(last, list)} title={last.name}>
                <Logo channel={last} />
                <span className="poster-name">{card.name}</span>
              </button>
              {card.variants.length > 1 && (
                <span className="tile-variants">
                  {card.variants.map((v) => (
                    <button key={v.channel.id} className={`q${v === card.variants[0] ? ' on' : ''}`} onClick={() => play(v.channel, list)} title={v.channel.name}>{v.label}</button>
                  ))}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function Home(p: Props) {
  const { catalog, watch } = p;
  const continued = useMemo(() => continueIds(watch).map((id) => catalog.byId.get(id)).filter((t): t is Title => !!t).slice(0, 20), [catalog, watch]);
  const listed = useMemo(() => [...new Set(p.myList.map((id) => catalog.byId.get(id.split(':')[0])).filter((t): t is Title => !!t))].slice(0, 20), [catalog, p.myList]);
  const movies = useMemo(() => newTitles(catalog.movies, 20), [catalog]);
  const series = useMemo(() => newTitles(catalog.series, 20), [catalog]);
  const groups = useMemo(() => ({ movies: topGroups(catalog.movies, 3), series: topGroups(catalog.series, 3) }), [catalog]);
  const candidates = useMemo(() => {
    const list = [continued[0], ...movies.slice(0, 4), ...series.slice(0, 3), catalog.movies[0], catalog.series[0]];
    return [...new Set(list.filter((t): t is Title => !!t))];
  }, [catalog, continued, movies, series]);

  if (!p.hasSource) {
    return (
      <div className="page">
        <section className="hero welcome">
          <div className="hero-copy">
            <h1>Luma’ya hoş geldin</h1>
            <p>Başlamak için M3U adresini veya Xtream Codes bilgilerini ekle. Bilgilerin bu Mac’te, Anahtar Zinciri ile korunarak saklanır.</p>
            <div className="actions"><button className="btn primary" onClick={() => p.go('settings')}>IPTV kaynağı ekle</button></div>
          </div>
        </section>
      </div>
    );
  }
  const nothing = !candidates.length && !p.favorites.length && !p.recents.length;
  return (
    <div className="page home">
      <Slideshow catalog={catalog} fallback={candidates} actions={(t) => heroActions(p, t)} />
      <div className={`page-body${candidates.length ? ' after-hero' : ''}`}>
        {nothing && <Empty title={p.loading ? 'Kaynak yükleniyor…' : 'Henüz gösterilecek bir şey yok'} text={p.loading ? 'Kanallar ve kütüphane hazırlanıyor.' : 'Canlı TV’den bir kanal aç veya kanallarını favorilere ekle.'} action={p.loading ? undefined : { label: 'Canlı TV', run: () => p.go('live') }} />}
        <Shelf name="Devam et" titles={continued} watch={watch} open={p.openTitle} more={() => p.go('continue')} />
        <Recents list={p.recents} play={p.playChannel} />
        <Shelf name="Listem" titles={listed} watch={watch} open={p.openTitle} more={() => p.go('list')} />
        <Channels name="Favori kanallar" list={p.favorites} play={p.playChannel} />
        <Shelf name="Yeni eklenen filmler" titles={movies} watch={watch} open={p.openTitle} more={() => p.go('movies')} />
        <Shelf name="Yeni eklenen diziler" titles={series} watch={watch} open={p.openTitle} more={() => p.go('series')} />
        {groups.movies.map((g) => <Shelf key={'m' + g.group} name={g.group} titles={g.titles.slice(0, 20)} watch={watch} open={p.openTitle} more={() => p.go('movies')} />)}
        {groups.series.map((g) => <Shelf key={'s' + g.group} name={g.group} titles={g.titles.slice(0, 20)} watch={watch} open={p.openTitle} more={() => p.go('series')} />)}
      </div>
    </div>
  );
}
