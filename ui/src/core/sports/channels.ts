/** Which channel of the user's list may carry a match. Works on the device only. */
import type { Guide } from '../epg/xmltv.ts';
import { fold } from '../playlist/library.ts';
import type { Channel } from '../playlist/types.ts';
import rules from './broadcasters.json' with { type: 'json' };
import type { Match } from './types.ts';

const QUALITY = /\b(uhd|fhd|hd|sd|4k|hevc|h265|raw|2160p?|1080p?|720p?|50 ?fps|backup|yedek|mobil|uydu)\b/g;

/** A channel name without country, quality and punctuation; '' for another country's channel. */
function plain(name: string): string {
  let text = fold(name).replace(/[\[\]()]/g, ' ').trim();
  const prefix = /^([a-z]{2,3})\s*(?:[:|•\-]\s*|\s+(?=bein|trt|s ?sport|a ?spor|tabii|exxen|atv))/.exec(text);
  if (prefix && prefix[1] !== 'atv' && prefix[1] !== 'trt') {
    if (prefix[1] !== 'tr' && prefix[1] !== 'tur') return '';
    text = text.slice(prefix[0].length);
  }
  return text.replace(QUALITY, ' ').replace(/[^a-z0-9+]+/g, ' ').trim();
}

const PATTERNS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^bein ?(?:sports? ?)?max ?([1-9])$/, (m) => `beinmax${m[1]}`],
  [/^bein ?sports? ?([1-9])$/, (m) => `bein${m[1]}`],
  [/^trt ?1$/, () => 'trt1'],
  [/^trt ?spor(?: ?2| yildiz)?$/, () => 'trtspor'],
  [/^tabii ?spor(?: ?[0-9]{1,2})?$/, () => 'tabiispor'],
  [/^a ?spor$/, () => 'aspor'],
  [/^atv$/, () => 'atv'],
  [/^s ?sport ?(?:plus|\+)(?: ?[1-9])?$/, () => 'ssportplus'],
  [/^s ?sport ?([12])?$/, (m) => `ssport${m[1] ?? '1'}`],
];

const MAYBE = /be[iİı]n|trt|sport?|atv/i;

/** Canonical broadcaster channel, or '' when the name is not one we know. */
export function channelKey(name: string): string {
  // Most of a long list is ruled out without normalising its name.
  if (!MAYBE.test(name)) return '';
  const text = plain(name);
  if (!text) return '';
  for (const [pattern, key] of PATTERNS) {
    const m = pattern.exec(text);
    if (m) return key(m);
  }
  return '';
}

/** What the provider's label says. It is not a measured resolution. */
export function labelQuality(name: string): string {
  const text = name.toUpperCase();
  return /\b(UHD|4K|2160P?)\b/.test(text) ? '4K' : /\b(FHD|1080P?)\b/.test(text) ? 'FHD' : /\b(HD|720P?)\b/.test(text) ? 'HD' : '';
}

const rank = (name: string) => ['4K', 'FHD', 'HD', ''].indexOf(labelQuality(name));

export function isSports(channel: Channel): boolean {
  const key = channelKey(channel.name);
  if (key && key !== 'trt1' && key !== 'atv') return true;
  const text = `${channel.group} ${channel.name}`;
  return /sport?/i.test(text) && /\b(spor|sport|sports)\b/.test(fold(text));
}

const indexes = new WeakMap<Channel[], { sports: Channel[]; broadcastable: Channel[] }>();

/** The sports channels of a list (known broadcasters first), worked out once per list. */
export function sportsIndex(channels: Channel[]) {
  let found = indexes.get(channels);
  if (!found) {
    const known: Channel[] = [];
    const other: Channel[] = [];
    const broadcastable: Channel[] = [];
    for (const c of channels) {
      const key = channelKey(c.name);
      const sport = isSports(c);
      if (sport) (key ? known : other).push(c);
      if (key || sport) broadcastable.push(c);
    }
    indexes.set(channels, (found = { sports: known.concat(other), broadcastable }));
  }
  return found;
}

export const ruleFor = (match: Match) => {
  const day = new Date(match.kickoff).toISOString().slice(0, 10);
  return rules.rules.find((r) => r.competition === match.competition && day >= r.from && day <= r.to) ?? null;
};

/** Channels of the usual broadcaster, in the rule's order, best label first. */
export function byRule(match: Match, channels: Channel[]): Channel[] {
  const rule = ruleFor(match);
  if (!rule) return [];
  const order = new Map(rule.channels.map((key, i) => [key, i]));
  return channels
    .map((c) => [c, order.get(channelKey(c.name))] as const)
    .filter((x): x is readonly [Channel, number] => x[1] !== undefined)
    .sort((a, b) => a[1] - b[1] || rank(a[0].name) - rank(b[0].name))
    .map(([c]) => c);
}

const CLUB = /\b(fk|sk|jk|fc|cf|afc|ac|as|sc|spor kulubu|kulubu|club|de|calcio)\b/g;
/** The part of a team name a programme title is likely to carry. */
export const teamWord = (name: string) =>
  fold(name).replace(CLUB, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 2).sort((a, b) => b.length - a.length)[0] ?? fold(name);

/** Channels whose guide lists both teams around the kick-off. */
export function byGuide(match: Match, channels: Channel[], guide: Guide | null): Channel[] {
  if (!guide) return [];
  const home = teamWord(match.home.name);
  const away = teamWord(match.away.name);
  return channels
    .filter((c) => {
      const list = guide.programmes[guide.map[c.id]];
      return !!list?.some((p) => {
        if (Math.abs(p.start - match.kickoff) > 45 * 60_000) return false;
        const title = fold(p.title);
        return title.includes(home) && title.includes(away);
      });
    })
    .sort((a, b) => rank(a.name) - rank(b.name));
}

export interface ChannelGroup {
  /** The channel shown and played by default. */
  channel: Channel;
  /** Every provider entry of the same channel, best label first. Nothing is dropped. */
  variants: Channel[];
}

/** HD, FHD, 4K and backup entries of one channel share a tile. Countries stay apart. */
export function groupVariants(channels: Channel[]): ChannelGroup[] {
  const groups = new Map<string, Channel[]>();
  for (const c of channels) {
    const key = plain(c.name) || c.id;
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }
  return [...groups.values()].map((list) => {
    const variants = [...list].sort((a, b) => rank(a.name) - rank(b.name));
    return { channel: variants[0], variants };
  });
}
