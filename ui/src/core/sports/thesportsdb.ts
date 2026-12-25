/**
 * TheSportsDB with its public free key. It carries fixtures, results and badges.
 * It has no reliable live score on the free tier, so none is claimed.
 */
import { COMPETITIONS } from './competitions.ts';
import { weekStart } from './time.ts';
import type { Competition, LeagueData, Match, SportsProvider, Status } from './types.ts';

const BASE = 'https://www.thesportsdb.com/api/v1/json/123/';

export class RateLimit extends Error {
  /** What the server asked for in Retry-After, or 0. */
  retryMs: number;
  constructor(retryMs = 0) {
    super('429');
    this.retryMs = retryMs;
  }
}
export const MATCH_MS = 135 * 60_000;

type Raw = Record<string, string | null | undefined>;

function status(raw: Raw): Status {
  const s = (raw.strStatus ?? '').toUpperCase();
  if (raw.strPostponed === 'yes' || s === 'PST' || s.includes('POSTPON')) return 'postponed';
  if (s === 'CANC' || s === 'ABD' || s.includes('CANCEL') || s.includes('ABANDON')) return 'cancelled';
  if (s === 'FT' || s === 'AET' || s === 'PEN' || s === 'AWD' || s.includes('FINISHED')) return 'finished';
  if (s === 'HT') return 'halftime';
  if (s === '1H' || s === '2H' || s === 'ET' || s === 'BT' || s === 'P' || s === 'LIVE') return 'live';
  return 'scheduled';
}

export function toMatch(raw: Raw, competition: string): Match | null {
  const stamp = raw.strTimestamp || (raw.dateEvent && raw.strTime ? `${raw.dateEvent}T${raw.strTime}` : '');
  const kickoff = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(stamp) ? stamp : `${stamp}Z`);
  if (!raw.idEvent || !raw.strHomeTeam || !raw.strAwayTeam || !Number.isFinite(kickoff)) return null;
  const team = (id: unknown, name: string, badge: unknown) => ({
    id: String(id || name),
    name,
    // The source serves a 250 px copy; the card shows at most 96 px.
    badge: typeof badge === 'string' && badge.startsWith('https://') ? `${badge}/small` : '',
  });
  const home = Number.parseInt(raw.intHomeScore ?? '', 10);
  const away = Number.parseInt(raw.intAwayScore ?? '', 10);
  return {
    id: raw.idEvent,
    competition,
    kickoff,
    home: team(raw.idHomeTeam, raw.strHomeTeam, raw.strHomeTeamBadge),
    away: team(raw.idAwayTeam, raw.strAwayTeam, raw.strAwayTeamBadge),
    status: status(raw),
    score: Number.isFinite(home) && Number.isFinite(away) ? [home, away] : null,
  };
}

export type Get = (url: string, signal: AbortSignal) => Promise<{ events?: Raw[] | null }>;

/** The free key allows 30 requests a minute: 4 at once plus one every 2.5 s stays under that. */
export const BURST = 4;
const REFILL_MS = 2500;
const TIMEOUT_MS = 10_000;

/** A small first batch goes at once, so today's matches appear quickly; the rest are spaced out. */
export function pacedGet(
  fetcher: typeof fetch,
  now: () => number,
  wait: (ms: number, signal: AbortSignal) => Promise<void>,
): Get {
  // When the allowance is full again. Only a request that is really sent uses it.
  let fullAt = 0;
  const running = new Map<string, Promise<{ events?: Raw[] | null }>>();
  async function send(url: string, signal: AbortSignal) {
    const at = now();
    const start = Math.max(at, fullAt - (BURST - 1) * REFILL_MS);
    fullAt = Math.max(fullAt, start) + REFILL_MS;
    if (start > at) await wait(start - at, signal);
    if (signal.aborted) {
      // Never sent: the allowance is given back.
      fullAt -= REFILL_MS;
      throw new Error('aborted');
    }
    const abort = new AbortController();
    const stop = () => abort.abort();
    signal.addEventListener('abort', stop);
    const timer = setTimeout(stop, TIMEOUT_MS);
    try {
      const response = await fetcher(url, { signal: abort.signal });
      if (response.status === 429) throw new RateLimit(Number(response.headers.get('retry-after')) * 1000 || 0);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }
  return (url, signal) => {
    // The same question asked twice at once is one request.
    const same = running.get(url);
    if (same && !signal.aborted) return same;
    const job = send(url, signal).finally(() => running.get(url) === job && running.delete(url));
    running.set(url, job);
    return job;
  };
}

/** How long a known round is trusted before asking the source which round comes next. */
const RECHECK_MS = 24 * 3600_000;

export function createSportsDb(get: Get, now: () => number): SportsProvider {
  const events = async (path: string, signal: AbortSignal) => (await get(`${BASE}${path}`, signal)).events ?? [];
  return {
    name: 'TheSportsDB',
    async league(competition: Competition, signal: AbortSignal, previous?: LeagueData) {
      const id = competition.sportsDb;
      const read = async (season: string, n: number) =>
        (await events(`eventsround.php?id=${id}&r=${n}&s=${season}`, signal))
          .map((e) => toMatch(e, competition.code))
          .filter((m): m is Match => !!m);
      const { season, round, checked = 0 } = previous ?? {};
      // Mid-round: one request refreshes it, and earlier rounds are kept from the cache.
      if (season && round && now() - checked < RECHECK_MS && previous!.matches.some((m) => m.kickoff > now() - MATCH_MS)) {
        const fresh = await read(season, round);
        if (fresh.length) {
          const ids = new Set(fresh.map((m) => m.id));
          const older = previous!.matches.filter((m) => !ids.has(m.id) && m.kickoff >= weekStart(now()));
          return { matches: [...older, ...fresh], season, round, checked };
        }
      }
      const next = (await events(`eventsnextleague.php?id=${id}`, signal))[0];
      if (!next?.intRound || !next.strSeason) {
        const only = next ? toMatch(next, competition.code) : null;
        return { matches: only ? [only] : [], checked: now() };
      }
      const r = Number(next.intRound);
      let matches = await read(next.strSeason, r);
      // Results of this week live in the round before.
      const earliest = Math.min(...matches.map((m) => m.kickoff));
      if (r > 1 && earliest > weekStart(now())) matches = [...(await read(next.strSeason, r - 1)), ...matches];
      return { matches, season: next.strSeason, round: r, checked: now() };
    },
    async team(teamId: string, signal: AbortSignal) {
      return (await events(`eventsnext.php?id=${teamId}`, signal))
        .map((e) => toMatch(e, COMPETITIONS.find((c) => String(c.sportsDb) === e.idLeague)?.code ?? ''))
        .filter((m): m is Match => !!m?.competition);
    },
  };
}
