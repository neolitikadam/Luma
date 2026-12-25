/**
 * Light per-channel memory of how each address form really behaved. Fed only by
 * watched sessions; holds a hash of the channel, never an address, user name or
 * password. Old evidence fades, and a form that was never tried has no score.
 */
import type { ProfileId } from './profiles.ts';

export type Form = 'hls' | 'ts';

export interface FormStats {
  ok: number;
  fail: number;
  /** Last start times in ms, newest last. */
  starts: number[];
  stalls: number;
  reconnects: number;
  at: number;
}

export interface ChannelEntry {
  hls?: FormStats;
  ts?: FormStats;
  /** Last measured picture size. */
  w?: number;
  h?: number;
  at: number;
}

export type History = Record<string, ChannelEntry>;

export const HISTORY_KEEP = 300;
export const STARTS_KEPT = 5;
/** Evidence loses half its weight in this time. */
export const HALF_LIFE_MS = 14 * 86400_000;
/** Evidence older than this is dropped. */
export const EXPIRE_MS = 60 * 86400_000;
/** Weighted failures needed, with no weighted success, before HLS is skipped for a channel. */
export const AVOID_HLS_FAILS = 3;

/** FNV-1a of the provider origin plus the stream id: a stable key that reveals nothing. */
export function channelKey(url: string): string {
  const m = /^(https?:\/\/[^/]+)\/(?:live\/)?[^/?#]+\/[^/?#]+\/(\d+)(?:\.\w+)?(?:[?#].*)?$/i.exec(url);
  const text = m ? `${m[1].toLowerCase()}/${m[2]}` : url.split(/[?#]/)[0];
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

const weight = (at: number, now: number) => Math.pow(0.5, Math.max(0, now - at) / HALF_LIFE_MS);

/** Counts fade with age; a damaged number reads as zero. */
function faded(f: FormStats | undefined, now: number) {
  if (!f || now - f.at > EXPIRE_MS) return { ok: 0, fail: 0, stalls: 0 };
  const w = weight(f.at, now);
  return { ok: (f.ok || 0) * w, fail: (f.fail || 0) * w, stalls: (f.stalls || 0) * w };
}

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
}

export interface Observation {
  form: Form;
  /** null: only add what the finished session measured. */
  ok: boolean | null;
  startupMs?: number | null;
  stalls?: number;
  reconnects?: number;
  width?: number;
  height?: number;
}

/** Folds one observation into the memory. Returns a new object. */
export function record(history: History, key: string, o: Observation, now: number): History {
  const entry: ChannelEntry = { ...(history[key] ?? { at: now }), at: now };
  const prev = entry[o.form];
  const base: FormStats = prev && now - prev.at <= EXPIRE_MS
    ? { ...prev, starts: [...prev.starts] }
    : { ok: 0, fail: 0, starts: [], stalls: 0, reconnects: 0, at: now };
  if (o.ok === true) base.ok++;
  else if (o.ok === false) base.fail++;
  if (o.ok && o.startupMs != null && o.startupMs > 0) base.starts = [...base.starts, Math.round(o.startupMs)].slice(-STARTS_KEPT);
  base.stalls += o.stalls ?? 0;
  base.reconnects += o.reconnects ?? 0;
  base.at = now;
  entry[o.form] = base;
  if (o.width && o.height) {
    entry.w = o.width;
    entry.h = o.height;
  }
  const next = { ...history, [key]: entry };
  const keys = Object.keys(next);
  if (keys.length > HISTORY_KEEP) {
    keys.sort((a, b) => next[a].at - next[b].at);
    for (const k of keys.slice(0, keys.length - HISTORY_KEEP)) delete next[k];
  }
  return next;
}

/** HLS failed again and again here and never worked: leave it out for this channel. */
export function avoidHls(entry: ChannelEntry | undefined, now: number): boolean {
  if (!entry) return false;
  const h = faded(entry.hls, now);
  return h.fail >= AVOID_HLS_FAILS && h.ok < 1;
}

/**
 * The form a profile should open first, or null to keep the profile's own rule.
 * Needs real evidence for both forms; nothing is inferred for a form never watched.
 * Only the speed profile compares start times; stability only avoids a failing HLS.
 */
export function preferredForm(entry: ChannelEntry | undefined, profile: ProfileId, now: number): Form | null {
  if (!entry) return null;
  if (profile === 'stability') return avoidHls(entry, now) ? 'ts' : null;
  if (profile === 'fast') {
    const h = faded(entry.hls, now);
    const t = faded(entry.ts, now);
    if (h.ok < 3 || t.ok < 3 || !entry.hls || !entry.ts) return null;
    const hm = median(entry.hls.starts);
    const tm = median(entry.ts.starts);
    if (hm === null || tm === null) return null;
    if (hm * 1.5 < tm) return 'hls';
    if (tm * 1.5 < hm) return 'ts';
  }
  return null;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function loadHistory(key: string, store: Pick<Storage, 'getItem'>): History {
  try {
    const raw: unknown = JSON.parse(store.getItem(key) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as History) : {};
  } catch {
    return {};
  }
}

export function saveHistory(key: string, history: History, store: Store): void {
  try {
    store.setItem(key, JSON.stringify(history));
  } catch {
    // Memory is never worth an error during a match.
  }
}

/**
 * A measured, steady alternative: its picture was really measured taller than the
 * one now playing, it has been watched without a failed opening, and it did not
 * interrupt more than once per watched session. The name's tag plays no part.
 */
export function suggestable(entry: ChannelEntry | undefined, currentHeight: number, now: number): boolean {
  if (!entry?.h || !currentHeight || entry.h <= currentHeight) return false;
  if (now - entry.at > EXPIRE_MS) return false;
  let ok = 0;
  let fail = 0;
  let stalls = 0;
  for (const f of [entry.hls, entry.ts]) {
    if (!f) continue;
    ok += f.ok || 0;
    fail += f.fail || 0;
    stalls += f.stalls || 0;
  }
  return ok >= 1 && fail === 0 && stalls <= ok;
}
