/** Turns a provider's entry name into title, year and tags. */
import { fold } from '../playlist/library.ts';

export interface Cleaned {
  title: string;
  /** 0 when the name carries no year. */
  year: number;
  /** Quality and language labels, upper case. */
  tags: string[];
}

const LANGS = 'TR|EN|DE|FR|NL|AR|RU|ES|IT|PL|KU|AZ';
const QUALITY = /(?<![\p{L}\p{N}])(4K|UHD|FHD|HDR10\+?|HDR|DOLBY VISION|DV|HEVC|H\.?26[45]|X26[45]|2160P|1080P|720P|HD|SD|CAM)(?![\p{L}\p{N}])/giu;
const LABEL = new RegExp(`^(${LANGS}|DUAL|MULTI|DUB|DUBLAJ|SUB|ALTYAZILI|TÜRKÇE|YERLİ|TR DUBLAJ|TR ALTYAZI(LI)?)$`, 'iu');
/** "TR - ", "|TR| ", "EN: ": only at the start and only upper case, so words like "En" survive. */
const PREFIX = new RegExp(`^\\s*(?:\\[\\s*(?:${LANGS})\\s*\\]|\\|\\s*(?:${LANGS})\\s*\\||(?:${LANGS})\\s*[:|•\\-–])\\s*`);
const TAIL = new RegExp(`\\s+[\\-–|•]?\\s*(?:\\b(?:DUAL|MULTI|DUBLAJ|ALTYAZILI|TR DUBLAJ|TR ALTYAZILI)\\b|[\\-–|•]\\s*(?:${LANGS}))\\s*$`, 'u');

export function cleanTitle(raw: string, maxYear = new Date().getFullYear() + 1): Cleaned {
  const tags = new Set<string>();
  let text = raw.replace(/_/g, ' ').trim();
  for (let m = PREFIX.exec(text); m; m = PREFIX.exec(text)) {
    tags.add(m[0].replace(/[^A-Z]/g, ''));
    text = text.slice(m[0].length);
  }
  let year = 0;
  const isYear = (n: number) => n >= 1900 && n <= maxYear;
  // Bracketed years and labels.
  text = text.replace(/[([]\s*([^()[\]]*?)\s*[)\]]/g, (whole, inner: string) => {
    if (/^\d{4}$/.test(inner) && isYear(+inner)) {
      year ||= +inner;
      return ' ';
    }
    const rest = inner.replace(QUALITY, (q) => (tags.add(q.toUpperCase()), ' ')).trim();
    if (!rest || LABEL.test(rest)) {
      if (rest) tags.add(rest.toLocaleUpperCase('tr'));
      return ' ';
    }
    return whole;
  });
  text = text.replace(QUALITY, (q) => (tags.add(q.toUpperCase()), ' ')).replace(/\s+/g, ' ').trim();
  for (let m = TAIL.exec(text); m; m = TAIL.exec(text)) {
    tags.add(m[0].replace(/^[\s\-–|•]+|\s+$/g, ''));
    text = text.slice(0, m.index).trim();
  }
  // Trailing year, as long as something remains ("1917" stays a title).
  const tail = /^(.*\S)\s*[-–|]?\s+((?:19|20)\d{2})$/.exec(text);
  if (!year && tail && isYear(+tail[2])) {
    year = +tail[2];
    text = tail[1];
  }
  text = text.replace(/[\s\-–|:•.]+$/g, '').replace(/^[\s\-–|:•]+/g, '').trim();
  return { title: text || raw.trim(), year, tags: [...tags] };
}

export interface EpisodeName {
  series: string;
  season: number;
  episode: number;
  title: string;
}

const PATTERNS = [
  /^(.*?)[\s\-–|:.]*\bS(\d{1,2})\s?[-.]?\s?E(\d{1,4})\b[\s\-–|:.]*(.*)$/i,
  /^(.*?)[\s\-–|:.]+(\d{1,2})x(\d{2,3})\b[\s\-–|:.]*(.*)$/i,
  /^(.*?)[\s\-–|:.]+(\d{1,2})\.?\s*sezon[\s\-–|:.]*(\d{1,4})\.?\s*bölüm[\s\-–|:.]*(.*)$/iu,
];

export function parseEpisode(name: string): EpisodeName | null {
  for (const pattern of PATTERNS) {
    const m = pattern.exec(name);
    if (m && m[1].trim()) return { series: m[1].trim(), season: +m[2], episode: +m[3], title: m[4].trim() };
  }
  return null;
}

/** Comparison key of a title: case, Turkish letters and punctuation do not matter. */
export const titleKey = (title: string) => fold(title).replace(/&/g, 've').replace(/[^\p{L}\p{N}]+/gu, '');
