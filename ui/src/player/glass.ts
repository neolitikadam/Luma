/**
 * The video is a native view under this page, so CSS backdrop-filter cannot blur it.
 * Elements marked data-glass="<radius>" get a native blur view placed under them.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { call } from '../native.ts';

export function useGlass(visible: boolean) {
  const last = useRef('[]');
  const measure = useRef(() => {});
  measure.current = () => {
    const rects = visible
      ? [...document.querySelectorAll<HTMLElement>('[data-glass]')]
        .filter((e) => !e.closest('.gone'))
        .map((e) => {
          const r = e.getBoundingClientRect();
          return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), Number(e.dataset.glass)];
        })
      : [];
    const text = JSON.stringify(rects);
    if (text === last.current) return;
    last.current = text;
    void call('player.glass', { rects });
  };
  const observer = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => {
    observer.current ??= new ResizeObserver(() => measure.current());
    observer.current.disconnect();
    document.querySelectorAll('[data-glass]').forEach((e) => observer.current!.observe(e));
    measure.current();
  });
  useEffect(() => {
    const resize = () => measure.current();
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      observer.current?.disconnect();
      void call('player.glass', { rects: [] });
    };
  }, []);
}
