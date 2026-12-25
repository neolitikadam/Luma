import { useEffect, useMemo, useState } from 'react';
import { fold } from '../core/playlist/library.ts';
import { continueIds, type WatchMap } from '../core/storage/watch.ts';
import type { Catalog } from '../core/vod/catalog.ts';
import type { Channel } from '../core/playlist/types.ts';
import type { Title } from '../core/vod/types.ts';
import { call } from '../native.ts';
import { Empty, Icon, Logo, Poster } from '../ui.tsx';
import { titleProgress } from './Home.tsx';

type Play = (c: Channel, queue: Channel[]) => void;

function ChannelTiles({ list, play }: { list: Channel[]; play: Play }) {
  return (
    <div className="tiles">
      {list.map((c) => (
        <button key={c.id} className="tile" onClick={() => play(c, list)}><Logo channel={c} /><span className="poster-name">{c.name}</span></button>
      ))}
    </div>
  );
}

export function MyList({ ids, favorites, catalog, watch, open, play }: { ids: string[]; favorites: Channel[]; catalog: Catalog; watch: WatchMap; open: (t: Title) => void; play: Play }) {
  const titles = [...new Set(ids.map((id) => catalog.byId.get(id.split(':')[0])).filter((t): t is Title => !!t))];
  return (
    <div className="page"><div className="page-body">
      <h1 className="page-title">Listem</h1>
      {!titles.length && !favorites.length && <Empty title="Listen henüz boş" text="Film ve dizileri “Listeme ekle” ile, kanalları kalp simgesiyle buraya ekleyebilirsin." />}
      {!!titles.length && (<><div className="row-head"><h2>Filmler ve diziler</h2><span className="count">{titles.length}</span></div>
        <div className="posters">{titles.map((t) => <Poster key={t.id} title={t} onOpen={() => open(t)} progress={titleProgress(t, watch)} />)}</div></>)}
      {!!favorites.length && (<><div className="row-head"><h2>Favori kanallar</h2><span className="count">{favorites.length}</span></div>
        <ChannelTiles list={favorites} play={play} /></>)}
    </div></div>
  );
}

export function Continue({ catalog, watch, open, remove }: { catalog: Catalog; watch: WatchMap; open: (t: Title) => void; remove: (t: Title) => void }) {
  const titles = continueIds(watch).map((id) => catalog.byId.get(id)).filter((t): t is Title => !!t);
  return (
    <div className="page"><div className="page-body">
      <h1 className="page-title">Devam et</h1>
      {!titles.length && <Empty title="Yarım kalan bir şey yok" text="Bir film veya bölümü yarıda bıraktığında buradan kaldığın yerden sürdürebilirsin." />}
      <div className="posters" style={{ marginTop: 22 }}>
        {titles.map((t) => (
          <div key={t.id} className="card-wrap">
            <Poster title={t} onOpen={() => open(t)} progress={titleProgress(t, watch)} />
            <button className="card-remove" title="Devam et’ten çıkar" onClick={() => remove(t)}><Icon name="plus" size={18} /></button>
          </div>
        ))}
      </div>
    </div></div>
  );
}

interface SearchProps {
  profileId: string;
  channels: Channel[];
  catalog: Catalog;
  indexed: number;
  recent: string[];
  remember: (q: string) => void;
  open: (t: Title) => void;
  play: Play;
}

/** The open search, for coming back to the tab. In memory only, never stored. */
let lastQuery = '';

export function Search(p: SearchProps) {
  const [query, setQuery] = useState(lastQuery);
  lastQuery = query;
  const [ids, setIds] = useState<{ live: string[]; vod: string[] }>({ live: [], vod: [] });
  const channelById = useMemo(() => new Map(p.channels.map((c) => [c.id, c])), [p.channels]);
  useEffect(() => {
    const q = fold(query).trim();
    if (!q) return setIds({ live: [], vod: [] });
    let live = true;
    const timer = setTimeout(() => {
      const find = (kind: string) => call<string[]>('index.search', { scope: `${kind}:${p.profileId}`, query: q, limit: 60 }).catch(() => []);
      void Promise.all([find('live'), find('vod')]).then(([l, v]) => live && setIds({ live: l, vod: v }));
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, p.profileId, p.indexed]);
  const channels = ids.live.map((id) => channelById.get(id)).filter((c): c is Channel => !!c);
  const titles = ids.vod.map((id) => p.catalog.byId.get(id)).filter((t): t is Title => !!t);
  const commit = () => query.trim() && p.remember(query.trim());
  return (
    <div className="page"><div className="page-body">
      <input className="field search-field" type="search" autoFocus placeholder="Kanal, film veya dizi ara" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && commit()} />
      {!query.trim() && !!p.recent.length && (<>
        <div className="row-head"><h2>Son aramalar</h2></div>
        <div className="leagues" style={{ marginTop: 0 }}>{p.recent.map((q) => <button key={q} className="chip on" onClick={() => setQuery(q)}>{q}</button>)}</div>
      </>)}
      {query.trim() && !channels.length && !titles.length && <Empty title="Sonuç yok" text="Daha kısa veya farklı bir adla dene." />}
      {!!channels.length && (<><div className="row-head"><h2>Kanallar</h2><span className="count">{channels.length}</span></div>
        <ChannelTiles list={channels} play={(c, q) => { commit(); p.play(c, q); }} /></>)}
      {!!titles.length && (<><div className="row-head"><h2>Filmler ve diziler</h2><span className="count">{titles.length}</span></div>
        <div className="posters">{titles.map((t) => <Poster key={t.id} title={t} onOpen={() => { commit(); p.open(t); }} />)}</div></>)}
    </div></div>
  );
}
