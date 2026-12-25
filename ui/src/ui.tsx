/** Shared pieces: posters, channel logos, virtualised list and grid, TMDB art. */
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IMAGE } from './core/tmdb/client.ts';
import type { Art, TmdbService } from './core/tmdb/service.ts';
import type { Channel } from './core/playlist/types.ts';
import type { Title } from './core/vod/types.ts';
import { Icon } from './core/ui/Icon.tsx';

export { Icon, IMAGE };

export const Services = createContext<{ tmdb: TmdbService; hasKey: boolean }>(null!);

export function useArt(title: Title | null): Art | null {
  const { tmdb, hasKey } = useContext(Services);
  const [art, setArt] = useState<Art | null>(() => (title ? (tmdb.known(title) ?? null) : null));
  useEffect(() => {
    const known = title ? tmdb.known(title) : null;
    setArt(known ?? null);
    if (!title || known !== undefined || !hasKey) return;
    const abort = new AbortController();
    // Cards that only scroll past are not looked up.
    const timer = setTimeout(() => {
      void tmdb.find(title, abort.signal).then((found) => !abort.signal.aborted && setArt(found)).catch(() => {});
    }, 350);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [title, tmdb, hasKey]);
  return art;
}

export function Img({ src, fallback }: { src: string; fallback: ReactNode }) {
  const [broken, setBroken] = useState('');
  if (!/^https?:\/\//i.test(src) || broken === src) return <>{fallback}</>;
  return <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(src)} />;
}

export function Logo({ channel }: { channel: Channel }) {
  return (
    <span className="logo-box">
      <Img src={channel.logo} fallback={channel.name.slice(0, 2)} />
    </span>
  );
}

export function Poster({ title, onOpen, progress, note }: { title: Title; onOpen: () => void; progress?: number; note?: string }) {
  const art = useArt(title);
  return (
    <button className="poster" onClick={onOpen} title={title.name}>
      <span className="poster-art">
        <Img src={art?.poster ? `${IMAGE}w342${art.poster}` : title.logo} fallback={<span className="fallback">{title.name}</span>} />
        {!!progress && <span className="bar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></span>}
      </span>
      <div className="poster-name">{title.name}</div>
      <div className="poster-note">{note ?? [title.year || '', title.group].filter(Boolean).join('  ')}</div>
    </button>
  );
}

function useViewport() {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0, top: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    let frame = 0;
    const read = () => {
      frame = 0;
      setBox({ width: el.clientWidth, height: el.clientHeight, top: el.scrollTop });
    };
    const later = () => void (frame ||= requestAnimationFrame(read));
    read();
    const observer = new ResizeObserver(later);
    observer.observe(el);
    el.addEventListener('scroll', later, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', later);
      cancelAnimationFrame(frame);
    };
  }, []);
  return [ref, box] as const;
}

export function VirtualList<T>({ items, rowHeight, render, resetKey, startAt = 0 }: { items: T[]; rowHeight: number; resetKey: string; startAt?: number; render: (item: T, top: number) => ReactNode }) {
  const [ref, box] = useViewport();
  useLayoutEffect(() => void ref.current?.scrollTo(0, startAt * rowHeight), [resetKey, ref]);
  const first = Math.max(0, Math.floor(box.top / rowHeight) - 6);
  const last = Math.min(items.length, Math.ceil((box.top + box.height) / rowHeight) + 6);
  return (
    <div className="vlist" ref={ref}>
      <div style={{ position: 'relative', height: items.length * rowHeight + 30 }}>
        {items.slice(first, last).map((item, i) => render(item, (first + i) * rowHeight))}
      </div>
    </div>
  );
}

export function VirtualGrid({ titles, resetKey, render, startTop = 0, onScroll }: { titles: Title[]; resetKey: string; render: (t: Title) => ReactNode; startTop?: number; onScroll?: (top: number) => void }) {
  const [ref, box] = useViewport();
  const key = useRef(resetKey);
  const restore = useRef(startTop);
  useLayoutEffect(() => {
    if (key.current !== resetKey) {
      key.current = resetKey;
      restore.current = 0;
    } else if (restore.current < 0 || !box.width) return;
    ref.current?.scrollTo(0, restore.current);
    if (box.width) restore.current = -1;
  }, [resetKey, box.width, ref]);
  const pad = Math.min(52, Math.max(20, window.innerWidth * 0.032));
  const width = Math.max(1, box.width - 2 * pad);
  const gap = 16;
  const min = Math.min(190, Math.max(132, window.innerWidth * 0.115));
  const columns = Math.max(2, Math.floor((width + gap) / (min + gap)));
  const cell = (width - gap * (columns - 1)) / columns;
  const rowHeight = cell * 1.5 + 62;
  const rows = Math.ceil(titles.length / columns);
  const first = Math.max(0, Math.floor(box.top / rowHeight) - 2);
  const last = Math.min(rows, Math.ceil((box.top + box.height) / rowHeight) + 2);
  return (
    <div className="vgrid" ref={ref} onScroll={onScroll && ((e) => onScroll(e.currentTarget.scrollTop))}>
      <div style={{ height: rows * rowHeight }}>
        {box.width > 0 && titles.slice(first * columns, last * columns).map((t, i) => {
          const n = first * columns + i;
          return (
            <div key={t.id} className="cell" style={{ width: cell, left: (n % columns) * (cell + gap), top: Math.floor(n / columns) * rowHeight }}>
              {render(t)}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Empty({ title, text, action }: { title: string; text: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="empty">
      <b>{title}</b>
      <p>{text}</p>
      {action && <button className="btn primary" onClick={action.run}>{action.label}</button>}
    </div>
  );
}
