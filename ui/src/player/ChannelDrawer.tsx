/** Quick channel list over the running stream. */
import { useMemo, useState } from 'react';
import { createSearch } from '../core/playlist/library.ts';
import type { Channel } from '../core/playlist/types.ts';
import { clock, nowNext, type Guide } from '../core/epg/xmltv.ts';
import { Logo, VirtualList } from '../ui.tsx';

export function ChannelDrawer({ queue, current, guide, select }: { queue: Channel[]; current: Channel; guide: Guide | null; select: (c: Channel) => void }) {
  const [query, setQuery] = useState('');
  const search = useMemo(() => createSearch(queue), [queue]);
  const shown = useMemo(() => (query.trim() ? (search(query) as Channel[]) : queue), [queue, query, search]);
  const [startAt] = useState(() => Math.max(0, queue.findIndex((c) => c.id === current.id) - 2));
  const now = Date.now();
  return (
    <aside className="drawer" data-glass="20" aria-label="Kanallar">
      <input className="field" type="search" placeholder="Kanal ara" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      {shown.length ? (
        <VirtualList items={shown} rowHeight={54} resetKey={query} startAt={query ? 0 : startAt} render={(c, top) => {
          const programme = guide ? nowNext(guide, c.id, now).now : null;
          return (
            <button key={c.id} className={`drow${c.id === current.id ? ' on' : ''}`} style={{ top }} onClick={() => select(c)} aria-current={c.id === current.id}>
              <Logo channel={c} />
              <span><b>{c.name}</b><small>{programme ? `${clock(programme.start)}  ${programme.title}` : c.group}</small></span>
            </button>
          );
        }} />
      ) : <p className="drawer-empty">Kanal bulunamadı</p>}
    </aside>
  );
}
