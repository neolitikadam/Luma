import type { Channel, Playlist } from './types.ts';
import { classify } from './classify.ts';
import type { VodEntry } from '../vod/builder.ts';

export const NO_GROUP = 'Diğer';

interface Info {
  name: string;
  attrs: Record<string, string>;
}

const ATTR = /([a-zA-Z0-9_-]+)="([^"]*)"/g;

function readAttrs(text: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of text.matchAll(ATTR)) attrs[m[1].toLowerCase()] = m[2].trim();
  return attrs;
}

/** The display name follows the first comma that is outside quotes. */
function readInfo(line: string): Info {
  let quoted = false;
  let comma = -1;
  for (let i = 8; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) {
      comma = i;
      break;
    }
  }
  const head = comma === -1 ? line : line.slice(0, comma);
  return { name: comma === -1 ? '' : line.slice(comma + 1).trim(), attrs: readAttrs(head) };
}

function hash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

function createBuilder(onVod?: (entry: VodEntry) => void) {
  const channels: Channel[] = [];
  const seen = new Map<string, number>();
  let info: Info | null = null;
  let extGroup = '';
  let epgUrl = '';
  let skippedVod = 0;

  function line(raw: string): void {
    const text = raw.trim();
    if (!text) return;
    if (text.startsWith('#')) {
      if (text.startsWith('#EXTINF:')) info = readInfo(text);
      else if (text.startsWith('#EXTGRP:')) extGroup = text.slice(8).trim();
      else if (text.startsWith('#EXTM3U')) {
        const a = readAttrs(text);
        epgUrl = (a['url-tvg'] || a['x-tvg-url'] || '').split(',')[0];
      }
      return;
    }
    const current = info;
    const group = current?.attrs['group-title'] || extGroup || NO_GROUP;
    info = null;
    extGroup = '';
    if (!current || !/^https?:\/\//i.test(text)) return;
    const a = current.attrs;
    const name = current.name || a['tvg-name'] || 'İsimsiz kanal';
    const kind = classify(text, name, group);
    if (kind !== 'live') {
      skippedVod++;
      onVod?.({ url: text, name, group, logo: a['tvg-logo'] || '', kind });
      return;
    }
    const base = hash(`${a['tvg-id'] || a['tvg-name'] || name}|${name}|${group}`);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    channels.push({
      id: n ? `${base}-${n}` : base,
      name,
      url: text,
      logo: a['tvg-logo'] || '',
      group,
      tvgId: a['tvg-id'] || '',
      tvgName: a['tvg-name'] || '',
    });
  }

  return {
    line,
    result: (): Playlist => ({ channels, epgUrl, skippedVod, fetchedAt: Date.now() }),
  };
}

/** Parses in slices so very large lists do not freeze the interface. */
export async function parseM3u(
  source: string,
  onVod?: (entry: VodEntry) => void,
  linesPerSlice = 2000,
  onRatio?: (ratio: number) => void,
): Promise<Playlist> {
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const builder = createBuilder(onVod);
  let start = 0;
  let count = 0;
  while (start < text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    builder.line(text.slice(start, end));
    start = end + 1;
    if (++count % linesPerSlice === 0) {
      onRatio?.(Math.min(1, start / text.length));
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return builder.result();
}
