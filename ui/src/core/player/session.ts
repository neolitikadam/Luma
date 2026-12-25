/**
 * What one viewing of a channel really did. Fed by the controller's own state
 * changes and by occasional readings of the reported buffer: no requests of its
 * own and no address. Frame rate, codec and bit rate are absent because the
 * television reports none.
 */
import type { Snapshot, Status } from './PlaybackController.ts';
import type { ProfileId } from './profiles.ts';

export interface SessionRecord {
  at: number;
  channel: string;
  format: 'hls' | 'ts';
  /** Missing in records written before 0.4.1. */
  profile?: ProfileId;
  /** The profile was switched while this session ran. */
  profileChanged?: boolean;
  startupMs: number | null;
  /** Time with a moving picture. */
  watchedMs: number;
  /** Interruptions after the picture had started. */
  stalls: number;
  stalledMs: number;
  longestStallMs: number;
  longestSmoothMs: number;
  reconnects: number;
  width: number;
  height: number;
  /** Seconds the player still held when the session ended. */
  bufferAheadS: number | null;
  failed: boolean;
}

/** A period without a moving picture, for the timeline. */
export interface Interruption {
  at: number;
  ms: number;
  reconnect: boolean;
}

export interface LiveStats extends SessionRecord {
  now: number;
  /** Share of the time since the first picture that had a moving picture. */
  uptime: number | null;
  events: Interruption[];
  lastReconnectMs: number | null;
  buffer: {
    now: number | null;
    min: number | null;
    max: number | null;
    median: number | null;
    trend: 'rising' | 'steady' | 'falling' | null;
    /** Oldest first, one per SAMPLE_MS; null where nothing was reported. */
    series: (number | null)[];
  };
}

export const SESSIONS_KEPT = 20;
export const SAMPLE_MS = 2000;
/** The graph covers two minutes. */
export const SERIES_LENGTH = 60;
export const EVENTS_KEPT = 40;
/** A short wait this soon after the first picture still belongs to opening the channel. */
export const SETTLE_MS = 5000;

/** Half-second bins up to five minutes, so a long match costs no more memory than a short one. */
const BINS = 600;

export function createSession(
  channel: string,
  now: () => number = Date.now,
  profile: ProfileId = 'balanced',
  /** The controller's count when this session began (it survives a pause). */
  reconnectsBefore = 0,
) {
  const record: SessionRecord = {
    // A list entry without a name must not put its address into the history.
    at: now(), channel: channel.includes('://') ? 'Adsız kanal' : channel, format: 'ts', profile,
    startupMs: null, watchedMs: 0, stalls: 0, stalledMs: 0, longestStallMs: 0, longestSmoothMs: 0,
    reconnects: 0, width: 0, height: 0, bufferAheadS: null, failed: false,
  };
  let status: Status = 'idle';
  let since = record.at;
  let firstPictureAt: number | null = null;
  let smoothFrom = 0;
  let gap: { at: number; reconnect: boolean; settling: boolean } | null = null;
  let reconnectFrom: number | null = null;
  let lastReconnectMs: number | null = null;
  const events: Interruption[] = [];
  const series: (number | null)[] = [];
  const bins = new Map<number, number>();
  let samples = 0;
  let min: number | null = null;
  let max: number | null = null;

  const discarded = (g: NonNullable<typeof gap>, ms: number) => g.settling && !g.reconnect && ms < SETTLE_MS;

  function endGap(time: number): void {
    if (!gap) return;
    const ms = time - gap.at;
    if (!discarded(gap, ms)) {
      record.stalls++;
      record.stalledMs += ms;
      record.longestStallMs = Math.max(record.longestStallMs, ms);
      events.push({ at: gap.at, ms, reconnect: gap.reconnect });
      if (events.length > EVENTS_KEPT) events.shift();
    }
    gap = null;
  }

  /** The record as if the session ended now, without changing it. */
  function totals(time: number): SessionRecord {
    const out = { ...record };
    if (status === 'playing') {
      out.watchedMs += time - since;
      out.longestSmoothMs = Math.max(out.longestSmoothMs, time - smoothFrom);
    } else if (gap && !discarded(gap, time - gap.at)) {
      out.stalls++;
      out.stalledMs += time - gap.at;
      out.longestStallMs = Math.max(out.longestStallMs, time - gap.at);
    }
    return out;
  }

  function median(): number | null {
    let seen = 0;
    for (let bin = 0; bin <= BINS; bin++) {
      seen += bins.get(bin) ?? 0;
      if (samples && seen * 2 >= samples) return bin / 2;
    }
    return null;
  }

  function trend(): LiveStats['buffer']['trend'] {
    const recent = series.slice(-10).filter((v): v is number => v !== null);
    if (recent.length < 5) return null;
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    const change = mean(recent.slice(-3)) - mean(recent.slice(0, 3));
    return change > 1 ? 'rising' : change < -1 ? 'falling' : 'steady';
  }

  return {
    observe(s: Snapshot, format: 'hls' | 'ts'): void {
      if (s.status === 'idle') return;
      record.format = format;
      record.startupMs ??= s.startupMs;
      record.reconnects = Math.max(record.reconnects, s.reconnects - reconnectsBefore);
      record.failed = s.status === 'failed';
      if (s.status === status) return;
      const time = now();
      if (status === 'playing') {
        record.watchedMs += time - since;
        record.longestSmoothMs = Math.max(record.longestSmoothMs, time - smoothFrom);
        gap = { at: time, reconnect: false, settling: time - firstPictureAt! < SETTLE_MS };
      }
      if (s.status === 'playing') {
        firstPictureAt ??= time;
        smoothFrom = time;
        endGap(time);
        if (reconnectFrom !== null) lastReconnectMs = time - reconnectFrom;
        reconnectFrom = null;
      } else if (gap && (s.status === 'reconnecting' || s.status === 'offline' || s.status === 'failed')) {
        gap.reconnect = true;
        reconnectFrom ??= time;
      }
      status = s.status;
      since = time;
    },

    /** A reading of the reported buffer, taken every SAMPLE_MS. */
    sample(bufferS: number | null): void {
      if (firstPictureAt === null) return;
      const value = bufferS === null || !Number.isFinite(bufferS) ? null : Math.max(0, Math.round(bufferS * 10) / 10);
      series.push(value);
      if (series.length > SERIES_LENGTH) series.shift();
      if (value === null) return;
      const bin = Math.min(BINS, Math.round(value * 2));
      bins.set(bin, (bins.get(bin) ?? 0) + 1);
      samples++;
      min = min === null ? value : Math.min(min, value);
      max = max === null ? value : Math.max(max, value);
    },

    /** Another profile was chosen while this session runs. */
    useProfile(next: ProfileId): void {
      if (next !== record.profile) record.profileChanged = true;
    },

    view(): LiveStats {
      const time = now();
      const out = totals(time);
      const known = out.watchedMs + out.stalledMs;
      const open = gap && !discarded(gap, time - gap.at) ? [{ at: gap.at, ms: time - gap.at, reconnect: gap.reconnect }] : [];
      return {
        ...out,
        now: time,
        uptime: known ? out.watchedMs / known : null,
        events: [...events, ...open],
        lastReconnectMs,
        buffer: { now: series[series.length - 1] ?? null, min, max, median: median(), trend: trend(), series: [...series] },
      };
    },

    finish(picture: { width: number; height: number; bufferAheadS: number | null }): SessionRecord {
      return { ...totals(now()), ...picture };
    },
  };
}

export type Session = ReturnType<typeof createSession>;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Oldest first. A damaged record reads as empty. */
export function loadSessions(key: string, store: Pick<Storage, 'getItem'>): SessionRecord[] {
  try {
    const list: unknown = JSON.parse(store.getItem(key) ?? '[]');
    return Array.isArray(list) ? (list as SessionRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveSession(key: string, record: SessionRecord, store: Store): void {
  if (!record.watchedMs && !record.failed) return; // zapped past
  try {
    store.setItem(key, JSON.stringify([...loadSessions(key, store), record].slice(-SESSIONS_KEPT)));
  } catch {
    // Measurements are never worth an error during a match.
  }
}

export interface ProfileSummary {
  profile: ProfileId;
  sessions: number;
  watchedMs: number;
  stalls: number;
  stalledMs: number;
}

/** Totals per profile over the stored sessions; sessions that switched profile are left out. */
export function compareProfiles(records: SessionRecord[]): ProfileSummary[] {
  const found = new Map<ProfileId, ProfileSummary>();
  for (const r of records) {
    if (!r.profile || r.profileChanged) continue;
    const sum = found.get(r.profile) ?? { profile: r.profile, sessions: 0, watchedMs: 0, stalls: 0, stalledMs: 0 };
    sum.sessions++;
    sum.watchedMs += r.watchedMs;
    sum.stalls += r.stalls;
    sum.stalledMs += r.stalledMs;
    found.set(r.profile, sum);
  }
  return [...found.values()];
}
