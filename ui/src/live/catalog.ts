/**
 * How the live catalogue is laid out. Display only: every channel object, with its id and
 * stream address, goes into exactly one card or divider unchanged.
 */
import { fold } from '../core/playlist/library.ts';
import type { Channel } from '../core/playlist/types.ts';
import { countryOf } from './countries.ts';

export type Quality = '4K' | 'FHD' | 'HD' | 'SD';

const TOKENS: [RegExp, Quality][] = [
  [/^(?:4k|uhd)$/i, '4K'],
  [/^(?:fhd|full\s?hd|1080p)$/i, 'FHD'],
  [/^(?:hd|720p)$/i, 'HD'],
  [/^sd$/i, 'SD'],
];
const TRAILING = /^(.*?\S)\s*(?:[[(|]\s*|\s)(4k|uhd|fhd|full\s?hd|1080p|hd|720p|sd)\s*[\])|]?\s*$/i;

/** The provider's quality word at the end of a name, if there is exactly one. A label, not a measurement. */
export function splitQuality(name: string): { base: string; quality: Quality | null } {
  const m = TRAILING.exec(name);
  if (!m) return { base: name, quality: null };
  const base = m[1].replace(/[\s|:\-–]+$/, '');
  if (!base || TRAILING.test(base)) return { base: name, quality: null };
  // "TRT 4K" is the name of a channel, not TRT in 4K.
  if (/^(?:4k|uhd)$/i.test(m[2]) && !/\s/.test(base.replace(/^\p{Lu}{2,3}\s*[|:\-–]\s*/u, ''))) return { base: name, quality: null };
  return { base, quality: TOKENS.find(([r]) => r.test(m[2]))![1] };
}

const DECOR = '#*=_•●★☆✦✪◆■▬▼►◄|~\\-';
const SEPARATOR = new RegExp(`^\\s*[${DECOR}]{3,}(.*?)[${DECOR}]{3,}\\s*$`, 'u');
const ONLY_DECOR = new RegExp(`^[\\s${DECOR}]{5,}$`, 'u');

/** The heading inside a provider's divider row ("★★★ SPOR ★★★"), or null for a real channel. */
export function separatorLabel(name: string): string | null {
  if (ONLY_DECOR.test(name)) return '';
  const m = SEPARATOR.exec(name);
  return m ? m[1].replace(new RegExp(`^[\\s${DECOR}]+|[\\s${DECOR}]+$`, 'gu'), '') : null;
}

export interface Variant {
  channel: Channel;
  quality: Quality | null;
}

export type Item =
  | { kind: 'divider'; channel: Channel; label: string }
  | { kind: 'card'; name: string; variants: Variant[] };

/**
 * Channels in list order. Variants share a card only when they are in the same group and the
 * same divider section, their names are equal apart from the quality word, every one of them
 * has such a word, no word repeats and their guide ids do not disagree.
 */
export function buildItems(channels: Channel[]): Item[] {
  const items: Item[] = [];
  let open = new Map<string, Extract<Item, { kind: 'card' }>>();
  for (const channel of channels) {
    const label = separatorLabel(channel.name);
    if (label !== null) {
      items.push({ kind: 'divider', channel, label });
      open = new Map();
      continue;
    }
    const { base, quality } = splitQuality(channel.name);
    if (!quality) {
      items.push({ kind: 'card', name: channel.name, variants: [{ channel, quality }] });
      continue;
    }
    const key = `${channel.group}\u0000${fold(base)}`;
    const card = open.get(key);
    if (card && !card.variants.some((v) => v.quality === quality)
      && !(channel.tvgId && card.variants.some((v) => v.channel.tvgId && v.channel.tvgId !== channel.tvgId))) {
      card.variants.push({ channel, quality });
      continue;
    }
    const fresh = { kind: 'card' as const, name: base, variants: [{ channel, quality }] };
    items.push(fresh);
    if (!card) open.set(key, fresh);
  }
  return items;
}

export type Row = { kind: 'divider'; item: Extract<Item, { kind: 'divider' }> } | { kind: 'cards'; items: Extract<Item, { kind: 'card' }>[] };

export function toRows(items: Item[], columns: number): Row[] {
  const rows: Row[] = [];
  let current: Extract<Row, { kind: 'cards' }> | null = null;
  for (const item of items) {
    if (item.kind === 'divider') {
      rows.push({ kind: 'divider', item });
      current = null;
    } else {
      if (!current || current.items.length === columns) rows.push((current = { kind: 'cards', items: [] }));
      current.items.push(item);
    }
  }
  return rows;
}

export const columnsFor = (width: number): number => (width < 720 ? 1 : width < 1320 ? 2 : width < 1720 ? 3 : 4);

/** "TR | Ulusal" → { prefix: "TR", rest: "Ulusal" }. Null when the name has no clear prefix. */
export function splitGroup(name: string): { prefix: string; rest: string } | null {
  const m = /^\s*[|[(]?\s*(\p{Lu}{2,12})\s*(?:[\])]\s*[|:\-–—•✦/]*|[|:\-–—•✦/]+)\s*(\S.*)$/u.exec(name);
  return m ? { prefix: m[1], rest: m[2].trim() } : null;
}

export type Entry =
  | { kind: 'group'; id: string; label: string }
  | { kind: 'section'; key: string; label: string; country: boolean; groups: { id: string; label: string }[] };

/** The part of a group name that stands for a country or a shared heading. */
function sectionOf(name: string): { key: string; label: string; country: boolean; rest: string } | null {
  const s = splitGroup(name);
  if (s) {
    const c = countryOf(s.prefix);
    return c ? { key: c.code, label: c.name, country: true, rest: s.rest } : { key: s.prefix, label: s.prefix, country: false, rest: s.rest };
  }
  // "TR ULUSAL": a bare code counts only when it is a known country.
  const bare = /^\s*(\p{Lu}{2,3})\s+(\S.*)$/u.exec(name);
  const c = bare && countryOf(bare[1]);
  return c ? { key: c.code, label: c.name, country: true, rest: bare[2].trim() } : null;
}

export const countryKeyOf = (group: string): string => {
  const s = sectionOf(group);
  return s?.country ? s.key : '';
};

/**
 * Sidebar entries: categories the user pinned, then countries (Türkiye first), then the rest.
 * A country is a section however many categories it has; another shared prefix needs two.
 * Ids stay the provider's own group names.
 */
export function groupEntries(groups: string[], pinned: string[] = []): Entry[] {
  const count = new Map<string, number>();
  for (const g of groups) {
    const s = !pinned.includes(g) && sectionOf(g);
    if (s && !s.country) count.set(s.key, (count.get(s.key) ?? 0) + 1);
  }
  const top: Entry[] = [];
  const countries: Entry[] = [];
  const rest: Entry[] = [];
  const sections = new Map<string, Extract<Entry, { kind: 'section' }>>();
  for (const g of groups) {
    const isPinned = pinned.includes(g);
    const s = !isPinned && sectionOf(g);
    if (!s || (!s.country && count.get(s.key)! < 2)) {
      (isPinned ? top : rest).push({ kind: 'group', id: g, label: g });
      continue;
    }
    let section = sections.get(s.key);
    if (!section) {
      section = { kind: 'section', key: s.key, label: s.label, country: s.country, groups: [] };
      sections.set(s.key, section);
      if (!s.country) rest.push(section);
      else if (s.key === 'TR') countries.unshift(section);
      else countries.push(section);
    }
    section.groups.push({ id: g, label: s.rest });
  }
  return [...top, ...countries, ...rest];
}

/** A channel name as shown inside its own country's category: the repeated code is left out. */
export function withoutCountry(name: string, group: string): string {
  const key = countryKeyOf(group);
  const s = key && splitGroup(name);
  return s && countryOf(s.prefix)?.code === key ? s.rest : name;
}

const EXTRA = /^(.*?\S)\s*(?:[[(|]\s*|[\s\-–])(yedek|backup|mobil|mobile)\s*(\d?)\s*[\])|]?\s*$/i;
const EXTRA_LABEL: Record<string, string> = { yedek: 'Yedek', backup: 'Yedek', mobil: 'Mobil', mobile: 'Mobil' };

export interface RecentVariant {
  channel: Channel;
  label: string;
}

/** A channel name without its quality and backup/mobile words, and those words for display. */
export function variantOf(name: string): { base: string; label: string } {
  let base = name;
  const labels: string[] = [];
  for (let i = 0; i < 3; i++) {
    const extra = EXTRA.exec(base);
    if (extra) {
      base = extra[1].replace(/[\s|:\-–]+$/, '');
      labels.unshift(EXTRA_LABEL[extra[2].toLowerCase()] + (extra[3] ? ` ${extra[3]}` : ''));
      continue;
    }
    const q = splitQuality(base);
    if (!q.quality) break;
    base = q.base;
    labels.unshift(q.quality);
  }
  return { base, label: labels.join(' ') };
}

const country = (c: Channel) => {
  const own = splitGroup(c.name)?.prefix ?? splitGroup(c.group)?.prefix ?? '';
  return /^[A-Z]{2,3}$/.test(own) ? own : '';
};

/**
 * Recently watched channels as tiles, most recent first. Entries share a tile only when their
 * names are equal apart from quality and backup words, those words differ, the country agrees
 * and the guide ids do not disagree. The first variant of a tile is the one watched last.
 */
export function mergeRecents(channels: Channel[]): { name: string; variants: RecentVariant[] }[] {
  const out: { name: string; key: string; variants: RecentVariant[] }[] = [];
  for (const channel of channels) {
    const { base, label } = variantOf(channel.name);
    const key = `${country(channel)}\u0000${fold(base)}`;
    const card = out.find((x) => x.key === key
      && !x.variants.some((v) => v.label === (label || 'Standart'))
      && !(channel.tvgId && x.variants.some((v) => v.channel.tvgId && v.channel.tvgId !== channel.tvgId)));
    if (card) card.variants.push({ channel, label: label || 'Standart' });
    else out.push({ name: base, key, variants: [{ channel, label: label || 'Standart' }] });
  }
  return out.map(({ name, variants }) => ({ name: variants.length > 1 ? name : variants[0].channel.name, variants }));
}
