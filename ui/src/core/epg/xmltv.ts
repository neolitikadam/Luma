/** Incremental XMLTV reader: keeps only wanted channels inside a time window. */
export interface Programme {
  start: number;
  stop: number;
  title: string;
}

export interface Guide {
  fetchedAt: number;
  /** Channel id of the playlist → XMLTV channel id. */
  map: Record<string, string>;
  programmes: Record<string, Programme[]>;
}

export interface EpgChannel {
  id: string;
  name: string;
  tvgId: string;
  tvgName: string;
}

const PAST_MS = 3 * 3600_000;
const FUTURE_MS = 24 * 3600_000;

/** "20261213210000 +0300" → epoch ms. Without an offset XMLTV means UTC. */
export function parseTime(text: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*(?:([+-])(\d{2}):?(\d{2}))?/.exec(text.trim());
  if (!m) return NaN;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  if (!m[7]) return utc;
  const offset = (+m[8] * 60 + +m[9]) * 60_000;
  return m[7] === '+' ? utc - offset : utc + offset;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(text: string): string {
  return text
    .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, code: string) => {
      if (code[0] !== '#') return ENTITIES[code] ?? whole;
      const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    })
    .trim();
}

/** Comparable channel name: quality tags, country prefixes and punctuation removed. */
export function matchName(name: string): string {
  return name
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/^\s*[a-z]{2}\s*[:|]\s*/, '')
    .replace(/\b(uhd|fhd|hd|sd|4k|hevc|h265|raw|1080p?|720p?|50fps)\b/g, '')
    .replace(/[^a-z0-9+]/g, '');
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? decodeXml(m[1] ?? m[2]) : '';
};

export function createXmltvReader(channels: EpgChannel[], now: number) {
  const byId = new Map<string, string[]>();
  const byName = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, id: string) => {
    if (!key) return;
    const list = map.get(key);
    if (!list) map.set(key, [id]);
    else if (!list.includes(id)) list.push(id);
  };
  for (const c of channels) {
    add(byId, c.tvgId.toLowerCase(), c.id);
    add(byName, matchName(c.tvgName || c.name), c.id);
    add(byName, matchName(c.name), c.id);
  }

  /** tvg-id matches win over name matches. */
  const exact: Record<string, string> = {};
  const loose: Record<string, string> = {};
  const wanted = new Set<string>();
  const programmes: Record<string, Programme[]> = {};
  let rest = '';

  function channel(element: string) {
    const xmlId = attr(element.slice(0, element.indexOf('>') + 1), 'id');
    if (!xmlId) return;
    for (const id of byId.get(xmlId.toLowerCase()) ?? []) {
      exact[id] ??= xmlId;
      wanted.add(xmlId);
    }
    for (const m of element.matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)) {
      for (const id of byName.get(matchName(decodeXml(m[1]))) ?? []) {
        loose[id] ??= xmlId;
        wanted.add(xmlId);
      }
    }
  }

  function programme(element: string) {
    const head = element.slice(0, element.indexOf('>') + 1);
    const xmlId = attr(head, 'channel');
    if (!wanted.has(xmlId)) {
      const direct = byId.get(xmlId.toLowerCase());
      if (!direct) return;
      for (const id of direct) exact[id] ??= xmlId;
      wanted.add(xmlId);
    }
    const start = parseTime(attr(head, 'start'));
    const stop = parseTime(attr(head, 'stop'));
    if (!(stop > start) || stop < now - PAST_MS || start > now + FUTURE_MS) return;
    const title = /<title[^>]*>([\s\S]*?)<\/title>/.exec(element);
    if (title) (programmes[xmlId] ??= []).push({ start, stop, title: decodeXml(title[1]) });
  }

  return {
    feed(text: string) {
      rest += text;
      const element = /<(channel|programme)\b[^>]*?(\/>|>[\s\S]*?<\/\1\s*>)/g;
      let end = 0;
      for (let m = element.exec(rest); m; m = element.exec(rest)) {
        if (m[1] === 'channel') channel(m[0]);
        else programme(m[0]);
        end = element.lastIndex;
      }
      // Keep only an unfinished element (or a split tag) for the next chunk.
      const open = rest.slice(end).search(/<(channel|programme)\b/);
      rest = open >= 0 ? rest.slice(end + open) : rest.slice(Math.max(end, rest.length - 16));
      if (rest.length > 1_000_000) rest = '';
    },
    result(): Guide {
      const map: Record<string, string> = {};
      const used: Record<string, Programme[]> = {};
      for (const [id, xmlId] of Object.entries({ ...loose, ...exact })) {
        const list = programmes[xmlId];
        if (!list) continue;
        map[id] = xmlId;
        used[xmlId] ??= list.sort((a, b) => a.start - b.start);
      }
      return { fetchedAt: now, map, programmes: used };
    },
  };
}

export function programmesFor(guide: Guide | null, channelId: string): Programme[] {
  const xmlId = guide?.map[channelId];
  return (xmlId && guide!.programmes[xmlId]) || [];
}

export function nowNext(guide: Guide | null, channelId: string, at: number): { now: Programme | null; next: Programme | null } {
  const list = programmesFor(guide, channelId);
  const i = list.findIndex((p) => p.stop > at);
  if (i === -1) return { now: null, next: null };
  return list[i].start <= at ? { now: list[i], next: list[i + 1] ?? null } : { now: null, next: list[i] };
}

export const clock = (time: number) =>
  new Date(time).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
