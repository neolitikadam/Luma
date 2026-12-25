/**
 * The central navigation. One glass lens sits under the tabs and moves to whichever tab the
 * pointer or keyboard focus is on, then back to the current page. It is positioned directly
 * on the element: hovering causes no React render and nothing runs while the pointer rests.
 */
import { memo, useLayoutEffect, useRef } from 'react';
import type { IconName } from './core/ui/Icon.tsx';
import { Icon } from './ui.tsx';

interface Props<T extends string> {
  tabs: readonly [T, string, IconName][];
  active: T | '';
  go: (tab: T) => void;
}

function NavInner<T extends string>({ tabs, active, go }: Props<T>) {
  const nav = useRef<HTMLElement>(null);
  const lens = useRef<HTMLElement>(null);
  const follow = useRef<HTMLElement | null>(null);

  const place = () => {
    const l = lens.current;
    if (!l || !nav.current) return;
    const target = follow.current ?? nav.current.querySelector<HTMLElement>('.tab.on');
    if (!target) return void (l.style.opacity = '0');
    // Appearing from nothing should not slide in from the edge.
    const still = l.style.opacity !== '1';
    if (still) l.style.transitionProperty = 'opacity';
    l.style.width = `${target.offsetWidth}px`;
    l.style.transform = `translateX(${target.offsetLeft}px)`;
    l.style.opacity = '1';
    if (still) {
      void l.offsetWidth;
      l.style.transitionProperty = '';
    }
  };

  useLayoutEffect(place);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(place);
    observer.observe(nav.current!);
    return () => observer.disconnect();
  }, []);

  const to = (e: { target: EventTarget }) => {
    const tab = (e.target as HTMLElement).closest?.<HTMLElement>('.tab');
    if (!tab || tab === follow.current) return;
    follow.current = tab;
    place();
  };
  const home = () => {
    follow.current = null;
    place();
  };

  return (
    <nav ref={nav} className="capsule" onPointerOver={to} onPointerLeave={home}
      onFocus={(e) => (e.target as HTMLElement).matches(':focus-visible') && to(e)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && home()}>
      <i ref={lens} className="lens" aria-hidden="true" />
      {tabs.map(([id, label, icon]) => (
        <button key={id} className={`tab${active === id ? ' on' : ''}`} aria-current={active === id ? 'page' : undefined} onClick={() => go(id)} title={label}>
          <Icon name={icon} size={18} /><span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

export const Nav = memo(NavInner) as typeof NavInner;
