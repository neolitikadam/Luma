/** Cinematic header of the home and detail pages. */
import { useState } from 'react';
import { IMAGE } from '../ui.tsx';

/** Invisible until decoded, then faded in: no half-drawn picture and no flash. */
export function Backdrop({ path, fallback }: { path: string; fallback: string }) {
  const [broken, setBroken] = useState('');
  const [loaded, setLoaded] = useState('');
  const wide = path ? `${IMAGE}w1280${path}` : '';
  const src = wide && broken !== wide ? wide : /^https?:\/\//i.test(fallback) && broken !== fallback ? fallback : '';
  if (!src) return null;
  return (
    <div className={`hero-art${src === wide ? '' : ' poster-only'}`}>
      <img key={src} src={src} alt="" decoding="async" referrerPolicy="no-referrer"
        srcSet={src === wide ? `${wide} 1280w, ${IMAGE}original${path} 3840w` : undefined} sizes="100vw"
        className={loaded === src ? 'in' : ''} onLoad={() => setLoaded(src)} onError={() => setBroken(src)} />
    </div>
  );
}

/** The production's logo where TMDB has one, otherwise its name set in type. */
export function TitleMark({ logo, name }: { logo: string; name: string }) {
  const [broken, setBroken] = useState('');
  if (logo && broken !== logo) {
    return <h1 className="hero-logo"><img src={`${IMAGE}w500${logo}`} alt={name} decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(logo)} /></h1>;
  }
  return <h1 className={name.length > 28 ? 'long' : ''}>{name}</h1>;
}

