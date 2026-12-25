/** Cached fixtures: shown at once, refreshed in order of importance; the last good data is kept. */
import { NS } from '../config.ts';
import { COMPETITIONS } from './competitions.ts';
import { MATCH_MS, RateLimit } from './thesportsdb.ts';
import type { LeagueData, Match, SportsProvider } from './types.ts';

export const FRESH_MS = 6 * 3600_000;
/** While a match of the league should be on. */
export const MATCHDAY_MS = 5 * 60_000;
export const RETRY_MS = 10 * 60_000;
const PAUSE_MS = 70_000;
export { MATCH_MS };
export const CACHE_KEY = `${NS}.sportsCache`;

export interface SportsSnapshot {
  leagues: Record<string, LeagueData>;
  loading: boolean;
  /** The last attempt failed; what is shown is older. */
  failed: boolean;
}

export function isStale(data: LeagueData | undefined, now: number): boolean {
  if (!data) return true;
  // Nothing scheduled (a tournament between editions) is asked about once a day.
  if (!data.matches.length) return now - data.at >= 4 * FRESH_MS;
  const on = data.matches.some((m) => now >= m.kickoff && now < m.kickoff + MATCH_MS && m.status !== 'postponed' && m.status !== 'cancelled');
  return now - data.at >= (on ? MATCHDAY_MS : FRESH_MS);
}

const TEAM = 'team:';
const LANES = 3;

/** Every known match once; the most recently read copy wins. */
export function allMatches(leagues: Record<string, LeagueData>): Match[] {
  const byId = new Map<string, Match>();
  for (const data of Object.values(leagues).sort((a, b) => a.at - b.at)) for (const m of data.matches) byId.set(m.id, m);
  return [...byId.values()];
}

export function createSportsStore(
  provider: SportsProvider,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  now: () => number = Date.now,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = delay,
) {
  // Read on first use, not while the app starts.
  let snapshot: SportsSnapshot | null = null;
  const current = (): SportsSnapshot => {
    if (snapshot) return snapshot;
    let leagues: Record<string, LeagueData> = {};
    try {
      leagues = JSON.parse(storage.getItem(CACHE_KEY) ?? '{}');
    } catch {
      leagues = {};
    }
    return (snapshot = { leagues, loading: false, failed: false });
  };
  const listeners = new Set<() => void>();
  const failedAt: Record<string, number> = {};
  let running: AbortSignal | null = null;
  const publish = (patch: Partial<SportsSnapshot>) => {
    snapshot = { ...current(), ...patch };
    listeners.forEach((fn) => fn());
  };

  interface Job {
    key: string;
    read(signal: AbortSignal, previous?: LeagueData): Promise<Omit<LeagueData, 'at'>>;
  }

  /** Reads what is out of date: favourite teams first, then leagues in priority order. Safe to call often. */
  async function refresh(signal: AbortSignal, teams: string[] = []): Promise<void> {
    if (running && !running.aborted) return;
    const jobs: Job[] = [
      ...teams.flatMap((id) => (provider.team ? [{ key: TEAM + id, read: async (s: AbortSignal) => ({ matches: await provider.team!(id, s) }) }] : [])),
      ...COMPETITIONS.map((c) => ({ key: c.code, read: (s: AbortSignal, previous?: LeagueData) => provider.league(c, s, previous) })),
    ];
    const due = jobs.filter((j) => isStale(current().leagues[j.key], now()) && !(now() - (failedAt[j.key] ?? -Infinity) < RETRY_MS));
    if (!due.length) return;
    running = signal;
    publish({ loading: true });
    let failed = false;
    let paused: Promise<void> | null = null;
    const retried = new Set<string>();
    async function lane() {
      for (let job = due.shift(); job && !signal.aborted; job = due.shift()) {
        if (paused) await paused;
        if (signal.aborted) return;
        try {
          const read = await job.read(signal, current().leagues[job.key]);
          // Aborted or cleared meanwhile: the answer is not wanted.
          if (signal.aborted || running !== signal) return;
          const next: Record<string, LeagueData> = { ...current().leagues, [job.key]: { at: now(), ...read } };
          // Entries of teams that are no longer favourites go.
          for (const key of Object.keys(next)) if (key.startsWith(TEAM) && teams.length && !teams.includes(key.slice(TEAM.length))) delete next[key];
          try {
            storage.setItem(CACHE_KEY, JSON.stringify(next));
          } catch {
            // Kept in memory only.
          }
          publish({ leagues: next });
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof RateLimit && !retried.has(job.key)) {
            retried.add(job.key);
            due.unshift(job);
            const ms = e.retryMs ? Math.min(300_000, Math.max(5000, e.retryMs)) : PAUSE_MS;
            paused ??= wait(ms, signal).then(() => void (paused = null));
          } else {
            failed = true;
            failedAt[job.key] = now();
            // Refused again after the pause: ask for nothing more until the next round.
            if (e instanceof RateLimit) for (const rest of due.splice(0)) failedAt[rest.key] = now();
          }
        }
      }
    }
    await Promise.all(Array.from({ length: LANES }, lane));
    if (running === signal) {
      running = null;
      publish({ loading: false, failed });
    }
  }

  /** Forgets only downloaded fixtures; favourites, reminders and channel choices are elsewhere. */
  function clear(): void {
    running = null;
    for (const key of Object.keys(failedAt)) delete failedAt[key];
    storage.removeItem(CACHE_KEY);
    publish({ leagues: {}, loading: false, failed: false });
  }

  return {
    get: current,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    refresh,
    clear,
  };
}

export function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}
