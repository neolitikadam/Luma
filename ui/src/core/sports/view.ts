/** What a screen may honestly say about a match. Pure. */
import { dayOf } from './time.ts';
import { MATCH_MS } from './store.ts';
import type { Match } from './types.ts';

export type Phase = 'upcoming' | 'on' | 'halftime' | 'finished' | 'awaiting' | 'postponed' | 'cancelled';

export function phase(match: Match, now: number): Phase {
  const { status, kickoff } = match;
  if (status === 'finished' || status === 'postponed' || status === 'cancelled') return status;
  // A cached "live" is not believed long after the match must have ended.
  if (now >= kickoff + MATCH_MS) return 'awaiting';
  if (status === 'live') return 'on';
  if (status === 'halftime') return 'halftime';
  return now >= kickoff ? 'on' : 'upcoming';
}

export const PHASE_TEXT: Record<Phase, string> = {
  upcoming: '',
  on: 'Oynanıyor',
  halftime: 'Devre arası',
  finished: 'Bitti',
  awaiting: 'Sonuç bekleniyor',
  postponed: 'Ertelendi',
  cancelled: 'İptal',
};

const PRIORITY = new Map(['TR1', 'UCL', 'UEL', 'TRC', 'UECL', 'EPL'].map((c, i) => [c, i]));
export const byTime = (a: Match, b: Match) => a.kickoff - b.kickoff || (PRIORITY.get(a.competition) ?? 9) - (PRIORITY.get(b.competition) ?? 9);

export const isFavorite = (match: Match, teams: string[]) => teams.includes(match.home.id) || teams.includes(match.away.id);

/** The next favourite team's match, else a favourite league's, else the highest competition within three days. */
export function featured(matches: Match[], teams: string[], now: number, leagues: string[] = []): Match | null {
  const soon = matches.filter((m) => ['upcoming', 'on', 'halftime'].includes(phase(m, now))).sort(byTime);
  const favorite = soon.find((m) => isFavorite(m, teams));
  if (favorite) return favorite;
  const near = soon.filter((m) => dayOf(m.kickoff) - dayOf(now) <= 3);
  const rank = (m: Match) => (leagues.includes(m.competition) ? -1 : (PRIORITY.get(m.competition) ?? 9));
  return near.sort((a, b) => rank(a) - rank(b) || a.kickoff - b.kickoff)[0] ?? soon[0] ?? null;
}

export type Filter = 'all' | 'live' | 'upcoming' | 'favorites';
export const EUROPE = ['UCL', 'UEL', 'UECL'];
export const BIG_LEAGUES = ['EPL', 'LALIGA', 'SERIEA', 'BUND', 'LIG1'];

export const inLeague = (m: Match, league: string, favorites: string[]) =>
  league === '' || (league === 'favorites' ? favorites.includes(m.competition) : m.competition === league);
