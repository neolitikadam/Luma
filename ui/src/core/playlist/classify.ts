export type Kind = 'live' | 'movie' | 'series';

const VIDEO_FILE = /\.(mp4|mkv|avi|mov|m4v|wmv|flv|mpg|mpeg)$/i;
export const EPISODE = /\bS\d{1,2}\s?[-.]?\s?E\d{1,4}\b|\b\d{1,2}x\d{2,3}\b|\b\d{1,2}\.?\s*sezon\b.*\bbölüm\b/i;
const VOD_GROUP = /^vod\b|\b(film(ler(i)?)?|sinema filmleri|movies?|diziler(i)?|series)\b/i;

/** Conservative: anything not clearly on-demand stays a live channel. */
export function classify(url: string, name: string, group: string): Kind {
  const path = url.split(/[?#]/)[0];
  if (/\/series\//i.test(path)) return 'series';
  if (/\/movie\//i.test(path)) return 'movie';
  if (/\/live\//i.test(path)) return 'live';
  const file = VIDEO_FILE.test(path);
  if (file || /^vod\b/i.test(group)) return EPISODE.test(name) ? 'series' : 'movie';
  // A group name alone is not enough: film and series channels are broadcast live too.
  if (VOD_GROUP.test(group) && EPISODE.test(name)) return 'series';
  return 'live';
}
