/** Live TV: categories on the left, a virtualised grid of channel cards on the right. */
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ALL, categories, createSearch, inCategory, move, orderGroups, toggle } from '../core/playlist/library.ts';
import type { Channel, Playlist } from '../core/playlist/types.ts';
import type { Profile } from '../core/storage/state.ts';
import { nowNext, clock, type Guide } from '../core/epg/xmltv.ts';
import { buildItems, columnsFor, groupEntries, toRows, withoutCountry, type Item, type Quality } from '../live/catalog.ts';
import { Empty, Icon, Logo } from '../ui.tsx';
import { media } from '../native.ts';

const FAVORITES = '\u0000favorites';
const RECENTS = '\u0000recents';
const CARD_ROW = 84;
const DIVIDER_ROW = 42;

/** Where the user was, per source, for coming back from the player. Kept in memory only. */
const places = new Map<string, { group: string; query: string; top: number; open: string[] }>();

interface Props {
  playlist: Playlist | null;
  profile: Profile | null;
  guide: Guide | null;
  loading: boolean;
  play: (c: Channel, queue: Channel[]) => void;
  update: (patch: Partial<Profile>) => void;
  go: (tab: string) => void;
}

const QUALITY_HINT = 'Sağlayıcının kanal adında bildirdiği kalite; ölçülen çözünürlük değildir';

const Card = memo(function Card({ item, programme, favorite, showGroup, play, star }: {
  item: Extract<Item, { kind: 'card' }>;
  programme: string;
  favorite: boolean;
  showGroup: boolean;
  play: (c: Channel) => void;
  star: (ids: string[]) => void;
}) {
  const first = item.variants[0];
  const note = programme || (showGroup ? first.channel.group : '');
  const several = item.variants.length > 1;
  return (
    <div className="ccard">
      <button className="crow-main" onClick={() => play(first.channel)} title={first.channel.name}>
        <Logo channel={first.channel} />
        <span className="crow-text">
          <b>{withoutCountry(item.name, first.channel.group)}</b>
          {note && <small>{note}</small>}
        </span>
        {!several && first.quality && <span className="q" title={QUALITY_HINT}>{first.quality}</span>}
      </button>
      {several && (
        <span className="variants">
          {item.variants.map((v) => (
            <button key={v.channel.id} className="q" onClick={() => play(v.channel)} title={`${v.channel.name}\n${QUALITY_HINT}`}>{v.quality as Quality}</button>
          ))}
        </span>
      )}
      <button className={`round heart${favorite ? ' on' : ''}`} aria-pressed={favorite} aria-label={favorite ? 'Favorilerden çıkar' : 'Favorilere ekle'} title={favorite ? 'Favorilerden çıkar' : 'Favorilere ekle'} onClick={() => star(item.variants.map((v) => v.channel.id))}>
        <Icon name={favorite ? 'heartOn' : 'heart'} size={17} />
      </button>
    </div>
  );
});

function Grid({ items, resetKey, startTop, onScroll, render, divider }: {
  items: Item[];
  resetKey: string;
  startTop: number;
  onScroll: (top: number) => void;
  render: (item: Extract<Item, { kind: 'card' }>) => React.ReactNode;
  divider: (item: Extract<Item, { kind: 'divider' }>) => React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  // Scrolling re-renders only when another row comes into reach.
  const [firstPx, setFirstPx] = useState(startTop);
  const columns = columnsFor(width);
  const rows = useMemo(() => toRows(items, columns), [items, columns]);
  const offsets = useMemo(() => {
    const out = new Array<number>(rows.length + 1);
    out[0] = 0;
    for (let i = 0; i < rows.length; i++) out[i + 1] = out[i] + (rows[i].kind === 'divider' ? DIVIDER_ROW : CARD_ROW);
    return out;
  }, [rows]);

  useLayoutEffect(() => {
    const el = ref.current!;
    const read = () => {
      setWidth(el.clientWidth);
      setHeight(el.clientHeight);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const restore = useRef(startTop);
  const key = useRef(resetKey);
  useLayoutEffect(() => {
    if (!width || !ref.current) return;
    if (key.current !== resetKey) {
      key.current = resetKey;
      restore.current = 0;
    } else if (restore.current < 0) return;
    ref.current.scrollTop = restore.current;
    setFirstPx(restore.current);
    restore.current = -1;
  }, [resetKey, width]);

  let lo = 0;
  let hi = rows.length;
  const from = Math.max(0, firstPx - 3 * CARD_ROW);
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1] <= from) lo = mid + 1;
    else hi = mid;
  }
  const visible = [];
  for (let i = lo; i < rows.length && offsets[i] < firstPx + height + 4 * CARD_ROW; i++) {
    const row = rows[i];
    visible.push(row.kind === 'divider' ? (
      <div key={row.item.channel.id} className="cdivider" style={{ top: offsets[i] }}>{divider(row.item)}</div>
    ) : (
      <div key={row.items[0].variants[0].channel.id} className="cgrid-row" style={{ top: offsets[i], gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {row.items.map(render)}
      </div>
    ));
  }
  return (
    <div className="vlist cgrid" ref={ref} onScroll={(e) => {
      const top = e.currentTarget.scrollTop;
      onScroll(top);
      const step = Math.floor(top / CARD_ROW) * CARD_ROW;
      setFirstPx((old) => (Math.floor(old / CARD_ROW) * CARD_ROW === step ? old : step));
    }}>
      <div style={{ position: 'relative', height: offsets[rows.length] + 32 }}>{width > 0 && visible}</div>
    </div>
  );
}

export function Live({ playlist, profile, guide, loading, play, update, go }: Props) {
  const placeKey = profile?.id ?? '';
  const [start] = useState(() => places.get(placeKey) ?? { group: ALL, query: '', top: 0, open: [] });
  const [group, setGroup] = useState(start.group);
  const [query, setQuery] = useState(start.query);
  const [open, setOpen] = useState<string[]>(start.open);
  const [editing, setEditing] = useState(false);
  const top = useRef(start.top);
  places.set(placeKey, { group, query, open, top: top.current });
  // libVLC takes about a second to load; better now than after the first click.
  useEffect(() => media.warm(), []);

  const channels = playlist?.channels ?? [];
  const hidden = profile?.hiddenGroups ?? [];
  const order = profile?.groupOrder ?? [];
  const favGroups = profile?.favoriteGroups ?? [];
  const groups = useMemo(() => orderGroups(categories(channels).filter((g) => g !== ALL), order, favGroups), [channels, order, favGroups]);
  const entries = useMemo(() => groupEntries(groups.filter((g) => !hidden.includes(g)), favGroups), [groups, hidden, favGroups]);
  const search = useMemo(() => createSearch(channels), [channels]);
  const favorites = useMemo(() => new Set(profile?.favorites ?? []), [profile?.favorites]);
  const term = useDeferredValue(query);
  const favoritesView = group === FAVORITES ? favorites : null;
  const recentsView = group === RECENTS ? profile?.recents : null;
  const shown = useMemo(() => {
    if (term.trim()) return search(term) as Channel[];
    if (favoritesView) return channels.filter((c) => favoritesView.has(c.id));
    if (recentsView) {
      const byId = new Map(channels.map((c) => [c.id, c]));
      return recentsView.map((r) => byId.get(r.id)).filter((c): c is Channel => !!c);
    }
    if (group === ALL) return hidden.length ? channels.filter((c) => !hidden.includes(c.group)) : channels;
    return inCategory(channels, group);
  }, [channels, group, term, search, favoritesView, recentsView, hidden]);
  const items = useMemo(() => buildItems(shown), [shown]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of channels) map.set(c.group, (map.get(c.group) ?? 0) + 1);
    return map;
  }, [channels]);
  const count = useMemo(() => items.reduce((n, i) => n + (i.kind === 'card' ? i.variants.length : 0), 0), [items]);

  // Stable handlers, so cards that did not change do not render again.
  const latest = useRef({ shown, play, update, profile });
  latest.current = { shown, play, update, profile };
  const playOne = useCallback((c: Channel) => latest.current.play(c, latest.current.shown), []);
  const star = useCallback((ids: string[]) => {
    const list = latest.current.profile?.favorites ?? [];
    latest.current.update({ favorites: ids.some((id) => list.includes(id)) ? list.filter((id) => !ids.includes(id)) : [...list, ids[0]] });
  }, []);
  const remember = useCallback((value: number) => {
    top.current = value;
    const place = places.get(placeKey);
    if (place) place.top = value;
  }, [placeKey]);

  if (!playlist || !profile) {
    return <div className="page"><Empty title={loading ? 'Kanallar yükleniyor…' : 'Kanal listesi yok'} text={loading ? 'Kaynak okunuyor.' : 'Ayarlar’dan bir IPTV kaynağı ekle veya mevcut kaynağı yenile.'} action={loading ? undefined : { label: 'IPTV kaynakları', run: () => go('settings') }} /></div>;
  }

  const row = (id: string, label: string, icon?: 'grid' | 'heart' | 'history') => (
    <button key={id} className={`cat${group === id && !query ? ' on' : ''}`} onClick={() => { setQuery(''); setGroup(id); }} title={icon ? label : id} data-group={id}>
      {icon && <Icon name={icon} size={16} />}
      {!icon && favGroups.includes(id) && <Icon name="heartOn" size={12} />}
      <span>{label}</span>
      {!icon && <small>{(counts.get(id) ?? 0).toLocaleString('tr')}</small>}
    </button>
  );
  const sections = entries.filter((e) => e.kind === 'section').length;
  const activeGroup = group;
  const list = entries.map((e, i) => {
    const country = e.kind === 'section' && e.country;
    const before = entries[i - 1];
    // One thin line where the countries end and the other categories begin.
    const divide = !country && before?.kind === 'section' && before.country;
    let node;
    if (e.kind === 'group') node = row(e.id, e.label);
    else {
      // Türkiye and a handful of sections start open; a long list starts closed except where the user is.
      const openByDefault = sections <= 3 || e.key === 'TR' || e.groups.some((g) => g.id === activeGroup);
      const isOpen = open.includes(e.key) !== openByDefault;
      node = (
        <div className={`cat-section${isOpen ? ' open' : ''}`} data-section={e.key}>
          <button className="cat-head" aria-expanded={isOpen} onClick={() => setOpen(toggle(open, e.key))}>
            <span>{e.label}</span><small>{e.groups.reduce((n, g) => n + (counts.get(g.id) ?? 0), 0).toLocaleString('tr')}</small><Icon name="channelDown" size={14} />
          </button>
          {isOpen && e.groups.map((g) => row(g.id, g.label))}
        </div>
      );
    }
    return <Fragment key={e.kind === 'group' ? e.id : `section:${e.key}`}>{divide && <hr />}{node}</Fragment>;
  });
  const now = Date.now();

  return (
    <div className="live">
      <aside className="groups">
        {row(ALL, 'Tüm kanallar', 'grid')}
        {row(FAVORITES, 'Favoriler', 'heart')}
        {row(RECENTS, 'Son izlenenler', 'history')}
        <hr />
        {editing ? groups.map((g) => (
          <div key={g} className={`cat-edit${hidden.includes(g) ? ' off' : ''}`}>
            <span title={g}>{g}</span>
            <button className="round" title="Favori kategori" onClick={() => update({ favoriteGroups: toggle(favGroups, g) })}><Icon name={favGroups.includes(g) ? 'heartOn' : 'heart'} size={15} /></button>
            <button className="round" title={hidden.includes(g) ? 'Göster' : 'Gizle'} onClick={() => update({ hiddenGroups: toggle(hidden, g) })}><Icon name={hidden.includes(g) ? 'eyeOff' : 'eye'} size={16} /></button>
            <button className="round" title="Yukarı taşı" onClick={() => update({ groupOrder: move(groups, groups.indexOf(g), -1) })}><Icon name="channelUp" size={15} /></button>
            <button className="round" title="Aşağı taşı" onClick={() => update({ groupOrder: move(groups, groups.indexOf(g), 1) })}><Icon name="channelDown" size={15} /></button>
          </div>
        )) : list}
        <button className="groups-edit" onClick={() => setEditing(!editing)}>{editing ? 'Düzenlemeyi bitir' : 'Kategorileri düzenle'}</button>
      </aside>
      <section className="channels">
        <div className="channels-head">
          <label className="csearch">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Kanal ara" aria-label="Kanal ara" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))} />
          </label>
          <span className="muted ccount">{count.toLocaleString('tr')} kanal</span>
        </div>
        {items.length ? (
          <Grid items={items} resetKey={group + '\u0000' + term} startTop={start.top} onScroll={remember}
            divider={(item) => <button onClick={() => playOne(item.channel)} title={item.channel.name}>{item.label || item.channel.name}</button>}
            render={(item) => {
              const first = item.variants[0].channel;
              const epg = guide ? nowNext(guide, first.id, now).now : null;
              return <Card key={first.id} item={item} programme={epg ? `${clock(epg.start)}  ${epg.title}` : ''} showGroup={!!term.trim()} favorite={item.variants.some((v) => favorites.has(v.channel.id))} play={playOne} star={star} />;
            }} />
        ) : (
          <Empty title="Kanal bulunamadı" text={query ? 'Başka bir adla aramayı dene.' : group === FAVORITES ? 'Kanal kartındaki kalple favori ekleyebilirsin.' : group === RECENTS ? 'İzlediğin kanallar burada görünür.' : 'Bu kategoride kanal yok.'} />
        )}
      </section>
    </div>
  );
}
