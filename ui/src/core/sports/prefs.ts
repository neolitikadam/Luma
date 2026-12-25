/** Favourite teams, reminders, score hiding and confirmed channels. No addresses. */
import { NS } from '../config.ts';
import type { Match } from './types.ts';

export interface Reminder {
  matchId: string;
  kickoff: number;
  title: string;
  /** Minutes before kick-off, when chosen for this match. */
  lead?: number;
}

export interface SportsPrefs {
  teams: string[];
  reminders: Reminder[];
  /** Minutes before kick-off. */
  lead: number;
  hideScores: boolean;
  /** Competition code to the channel the user last chose for it. */
  links: Record<string, string>;
  /** Competition codes the user marked as favourite. */
  leagues: string[];
  /** The default favourite team was added once; removing it later sticks. */
  seeded: boolean;
}

/** Beşiktaş, by its id at TheSportsDB (verified with a team search). */
export const HOME_TEAM = { id: '133794', name: 'Beşiktaş' };

export const LEADS = [5, 10, 15, 30];
const KEY = `${NS}.sports`;

export const emptyPrefs = (): SportsPrefs => ({ teams: [], reminders: [], lead: 10, hideScores: false, links: {}, leagues: [], seeded: false });

export function loadPrefs(store: Pick<Storage, 'getItem'>): SportsPrefs {
  let prefs = emptyPrefs();
  try {
    prefs = { ...prefs, ...JSON.parse(store.getItem(KEY) ?? '{}') };
  } catch {
    // Unreadable: start over.
  }
  if (prefs.seeded) return prefs;
  const teams = prefs.teams.includes(HOME_TEAM.id) ? prefs.teams : [HOME_TEAM.id, ...prefs.teams];
  return { ...prefs, teams, seeded: true };
}

export function savePrefs(store: Pick<Storage, 'setItem'>, prefs: SportsPrefs): void {
  try {
    store.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Storage full.
  }
}

/** Without a lead: on or off. With one: set, or moved to that lead. */
export function toggleReminder(prefs: SportsPrefs, match: Match, lead?: number): SportsPrefs {
  const has = prefs.reminders.some((r) => r.matchId === match.id);
  const rest = prefs.reminders.filter((r) => r.matchId !== match.id);
  const entry: Reminder = { matchId: match.id, kickoff: match.kickoff, title: `${match.home.name} – ${match.away.name}` };
  if (lead !== undefined) entry.lead = lead;
  return { ...prefs, reminders: has && lead === undefined ? rest : [...rest, entry] };
}

/** Reminders to show now, and the ones that remain. Old ones are dropped. */
export function dueReminders(prefs: SportsPrefs, now: number): { due: Reminder[]; rest: Reminder[] } {
  const due: Reminder[] = [];
  const rest: Reminder[] = [];
  for (const r of prefs.reminders) {
    if (now >= r.kickoff + 10 * 60_000) continue;
    if (now >= r.kickoff - (r.lead ?? prefs.lead) * 60_000) due.push(r);
    else rest.push(r);
  }
  return { due, rest };
}
