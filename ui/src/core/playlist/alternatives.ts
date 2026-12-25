/**
 * Other versions of the same channel, found by name alone and only when the two
 * names differ in a quality tag and nothing else. Tags are labels the provider
 * typed, not measurements. Anything doubtful (another number, language, region,
 * feed word, a different tvg-id) is not offered.
 */
import type { Channel } from './types.ts';

const TAGS = new Set(['4k', 'uhd', 'fhd', 'hd', 'sd', 'hevc', 'h265', 'h264', 'raw', '50fps', '60fps', '1080p', '720p', '2160p', '1080', '720', 'ᴴᴰ']);

const fold = (s: string) =>
  s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Words of the name without quality tags; punctuation and case ignored. */
export function nameWords(name: string): string[] {
  return fold(name)
    .replace(/[\[\]()|:_\-–—.,/]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !TAGS.has(w));
}

/** The quality tag as typed, or null. */
export function qualityTag(name: string): string | null {
  const m = /(?:^|[\s\[(|_-])(4K|UHD|FHD|HD|SD)(?=$|[\s\])|_-])/i.exec(name);
  return m ? m[1].toUpperCase() : null;
}

export interface Version {
  channel: Channel;
  tag: string | null;
}

/** Channels that are the same programme as `current`, never `current` itself. */
export function versionsOf(current: Channel, all: Channel[]): Version[] {
  const words = nameWords(current.name);
  if (words.length < 2 && words.join('').length < 4) return [];
  const key = words.join(' ');
  const out: Version[] = [];
  for (const c of all) {
    if (c.id === current.id || c.url === current.url) continue;
    if (nameWords(c.name).join(' ') !== key) continue;
    if (c.tvgId && current.tvgId && c.tvgId !== current.tvgId) continue;
    out.push({ channel: c, tag: qualityTag(c.name) });
  }
  return out.slice(0, 8);
}
