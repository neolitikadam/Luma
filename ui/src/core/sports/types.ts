/** Provider-neutral football data. Only what a source really reported. */
export type Status = 'scheduled' | 'live' | 'halftime' | 'finished' | 'postponed' | 'cancelled';

export interface Team {
  id: string;
  name: string;
  badge: string;
}

export interface Match {
  id: string;
  competition: string;
  /** Epoch milliseconds. */
  kickoff: number;
  home: Team;
  away: Team;
  status: Status;
  /** Null when the source gives no score. */
  score: [number, number] | null;
}

export interface Competition {
  code: string;
  name: string;
  /** Id at TheSportsDB. */
  sportsDb: number;
}

export interface LeagueData {
  /** When this was read from the source. */
  at: number;
  matches: Match[];
  /** Season and round last read; with them a refresh costs one request. */
  season?: string;
  round?: number;
  /** When the source was last asked which round comes next. */
  checked?: number;
}

export interface SportsProvider {
  name: string;
  /** The next round and, when the current week needs it, the one before. */
  league(competition: Competition, signal: AbortSignal, previous?: LeagueData): Promise<Omit<LeagueData, 'at'>>;
  /** A team's next match in any covered competition (the free key gives one). */
  team?(teamId: string, signal: AbortSignal): Promise<Match[]>;
}
