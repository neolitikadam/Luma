/**
 * The home header: up to five films from TMDB's weekly list that are in the user's catalogue,
 * filled up from the catalogue itself when fewer match. Everything here stops when the home
 * page is not on screen, because it is unmounted then.
 */
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Art, Details } from '../core/tmdb/service.ts';
import type { Catalog } from '../core/vod/catalog.ts';
import type { Title } from '../core/vod/types.ts';
import { runtime } from '../core/ui/format.ts';
import { IMAGE, Icon, Services } from '../ui.tsx';
import { Backdrop, TitleMark } from './Hero.tsx';
import { matchTrending } from './slides.ts';

const SLIDES = 5;
const EVERY_MS = 10_000;
/** TMDB lookups allowed for catalogue titles that fill the empty places. */
const FILL_LOOKUPS = 8;

interface Slide {
  title: Title;
  art: Art | null;
}

/** For coming back to the home page: the same films, on the same slide, without asking again. */
let kept: { key: string; slides: Slide[]; index: number } | null = null;

function useSlides(catalog: Catalog, fallback: Title[]): Slide[] {
  const { tmdb, hasKey } = useContext(Services);
  const key = `${hasKey}\n${catalog.movies.length}\n${catalog.series.length}\n${fallback.map((t) => t.id).join('\n')}`;
  const [slides, setSlides] = useState<Slide[]>(() => (kept?.key === key ? kept.slides : []));
  useEffect(() => {
    if (kept?.key === key) return void setSlides(kept.slides);
    const first = fallback[0] ? [{ title: fallback[0], art: tmdb.known(fallback[0]) ?? null }] : [];
    setSlides(first);
    if (!hasKey) return;
    const abort = new AbortController();
    void (async () => {
      const trending = catalog.movies.length ? await tmdb.trending(abort.signal).catch(() => []) : [];
      if (abort.signal.aborted) return;
      const found: Slide[] = matchTrending(catalog.movies, trending, tmdb.links(), SLIDES).map(({ title, trend }) => ({
        title,
        art: { tmdbId: trend.id, title: trend.title, year: trend.year, overview: trend.overview, rating: trend.rating, poster: trend.poster, backdrop: trend.backdrop },
      }));
      for (const t of fallback.slice(0, FILL_LOOKUPS)) {
        if (found.length >= SLIDES) break;
        if (found.some((s) => s.title.id === t.id)) continue;
        const art = await tmdb.find(t, abort.signal).catch(() => null);
        if (abort.signal.aborted) return;
        if (art?.backdrop && !found.some((s) => s.art?.tmdbId === art.tmdbId)) found.push({ title: t, art });
      }
      if (!found.length) return;
      kept = { key, slides: found, index: 0 };
      setSlides(found);
    })();
    return () => abort.abort();
  }, [key, tmdb, hasKey]);
  return slides;
}

function useDetails(slide: Slide | undefined): Details | null {
  const { tmdb, hasKey } = useContext(Services);
  const [info, setInfo] = useState<{ id: string; value: Details } | null>(null);
  const id = slide?.art?.tmdbId ?? 0;
  const kind = slide?.title.kind;
  useEffect(() => {
    if (!id || !kind || !hasKey) return;
    const abort = new AbortController();
    tmdb.details(kind, id, abort.signal).then((value) => !abort.signal.aborted && setInfo({ id: `${kind}:${id}`, value }), () => {});
    return () => abort.abort();
  }, [tmdb, hasKey, id, kind]);
  return info && info.id === `${kind}:${id}` ? info.value : null;
}

export function Slideshow({ catalog, fallback, actions }: { catalog: Catalog; fallback: Title[]; actions: (t: Title) => ReactNode }) {
  const slides = useSlides(catalog, fallback);
  const [index, setIndex] = useState(() => kept?.index ?? 0);
  const at = slides.length ? index % slides.length : 0;
  const slide = slides[at];
  const info = useDetails(slide);
  /** The slide that is fading out, kept drawn under the new one until it is gone. */
  const [leaving, setLeaving] = useState<Slide | null>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const read = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, []);

  const show = (next: number) => {
    const to = (next + slides.length) % slides.length;
    if (to === at) return;
    setLeaving(slide ?? null);
    setIndex(to);
    if (kept) kept.index = to;
  };

  const paused = hover || focus || hidden || slides.length < 2;
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => show(at + 1), EVERY_MS);
    return () => clearTimeout(timer);
  }, [paused, at, slides]);

  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(null), 800);
    return () => clearTimeout(timer);
  }, [leaving]);

  // Only the picture that comes next is fetched ahead.
  const upcoming = slides.length > 1 ? slides[(at + 1) % slides.length].art?.backdrop : '';
  useEffect(() => {
    if (!upcoming || hidden) return;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.sizes = '100vw';
    img.srcset = `${IMAGE}w1280${upcoming} 1280w, ${IMAGE}original${upcoming} 3840w`;
    img.src = `${IMAGE}w1280${upcoming}`;
    return () => {
      if (!img.complete) img.src = img.srcset = '';
    };
  }, [upcoming, hidden]);

  if (!slide) return null;
  const { title, art } = slide;
  const year = info?.year || art?.year || title.year;
  const genres = info?.genres.slice(0, 2).join(', ');
  const overview = info?.overview || art?.overview;
  return (
    <section ref={root} className="hero slideshow" data-slide={title.id} aria-roledescription="slayt gösterisi"
      onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
      onFocus={(e) => (e.target as HTMLElement).matches(':focus-visible') && setFocus(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setFocus(false)}>
      {leaving && leaving.title.id !== title.id && (
        <div className="slide-layer out" key={`out:${leaving.title.id}`}><Backdrop path={leaving.art?.backdrop ?? ''} fallback={leaving.title.logo} /></div>
      )}
      <div className="slide-layer" key={title.id}><Backdrop path={art?.backdrop ?? ''} fallback={title.logo} /></div>
      <div className="hero-copy" key={`copy:${title.id}`}>
        <TitleMark logo={info?.logo ?? ''} name={info?.title || art?.title || title.name} />
        <div className="hero-meta">
          {!!year && <span>{year}</span>}
          <span>{genres || (title.kind === 'movie' ? 'Film' : 'Dizi')}</span>
          {!!info?.runtime && title.kind === 'movie' && <span>{runtime(info.runtime)}</span>}
          {!!art?.rating && <span className="score">TMDB {art.rating.toFixed(1)}</span>}
        </div>
        {overview && <p>{overview}</p>}
        <div className="actions">{actions(title)}</div>
      </div>
      {slides.length > 1 && (
        <div className="slide-nav">
          <button className="slide-arrow" onClick={() => show(at - 1)} aria-label="Önceki film" title="Önceki"><Icon name="back" size={16} /></button>
          {slides.map((s, i) => (
            <button key={s.title.id} className={`slide-dot${i === at ? ' on' : ''}`} onClick={() => show(i)} aria-label={s.art?.title || s.title.name} aria-current={i === at} title={s.art?.title || s.title.name}><i /></button>
          ))}
          <button className="slide-arrow flip" onClick={() => show(at + 1)} aria-label="Sonraki film" title="Sonraki"><Icon name="back" size={16} /></button>
        </div>
      )}
    </section>
  );
}
