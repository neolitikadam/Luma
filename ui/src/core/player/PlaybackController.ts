/** Playback state machine: one stream at a time, stall detection, bounded reconnect. */
import { HLS_TYPE, mimeFor } from './candidates.ts';

export type Status = 'idle' | 'loading' | 'playing' | 'buffering' | 'reconnecting' | 'offline' | 'failed';

export type EngineEvent = 'playing' | 'waiting' | 'stalled' | 'error' | 'ended';

export interface Engine {
  /** Opens a stream. Events of this stream are delivered until close(). `attempt` is 0 for a first open. */
  open(url: string, emit: (event: EngineEvent, detail?: string) => void, attempt?: number): void;
  /** True if the platform paused playback on its own. */
  paused?(): boolean;
  resume?(): void;
  /** Releases the stream and its network connection. */
  close(): void;
  currentTime(): number;
  /** What the media element reports right now; absent if the engine cannot say. */
  health?(): { ready: number; ahead: number | null };
}

/** Why the picture stopped, as far as the reported signals tell. Never a diagnosis of the provider or the network. */
export type Cause = 'no-data' | 'not-advancing' | 'unknown';

/** Reported signals only: no buffered data and a starved element, or data held while time stands still. */
export function classifyStall(h: { ready: number; ahead: number | null } | undefined): Cause {
  if (!h || h.ahead === null) return 'unknown';
  if (h.ready < 3 && h.ahead < 0.5) return 'no-data';
  if (h.ahead >= 1.5) return 'not-advancing';
  return 'unknown';
}

export interface Snapshot {
  status: Status;
  attempt: number;
  reconnects: number;
  lastError: string | null;
  /** Time from the channel request to the first moving picture. */
  startupMs: number | null;
  lastReconnectAt: number | null;
  /** Time from the channel request to the moment the stream was handed to the player (the app's own delay). */
  openedAfterMs: number | null;
  /** Reported signals at the last interruption. */
  cause: Cause | null;
  /** The other address form was tried after repeated failures. */
  switched: boolean;
}

export interface ControllerOptions {
  autoReconnect: () => boolean;
  isOnline: () => boolean;
  now?: () => number;
  /** Stall tolerance and recovery of the active playback profile. */
  tuning?: () => {
    stallMs: number; startMs: number;
    preferHls?: boolean; retryDelaysMs?: number[]; reconnectStartMs?: number;
  };
  /** HTTP status of an address that failed, or null if it cannot be told. */
  probe?: (url: string) => Promise<number | null>;
  /** True if remembered observations say the HLS form of this channel keeps failing. */
  avoidHls?: (listedUrl: string) => boolean;
  /** One observed outcome of an address form: a first picture, or a failure before any picture. */
  onResult?: (listedUrl: string, form: 'hls' | 'ts', ok: boolean, startupMs: number | null) => void;
}

const origin = (url: string) => /^https?:\/\/[^/]+/i.exec(url)?.[0] ?? '';

export const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];
export const START_TIMEOUT_MS = 20000;
export const STALL_TIMEOUT_MS = 12000;
export const BUFFERING_AFTER_MS = 2500;
export const STABLE_AFTER_MS = 30000;
export const OFFLINE_POLL_MS = 30000;
/** A preferred HLS form that shows nothing by now gives way to the listed address. */
export const PREFERRED_TIMEOUT_MS = 8000;
/** Channels without HLS before a provider that never showed it is left alone. */
export const HLS_GIVE_UP_AFTER = 3;
export const PROBE_AT_ATTEMPT = 2;
/** Failures in a row on one form, after it had played, before the other form is tried once. */
export const SWITCH_FORM_AT_ATTEMPT = 2;

interface Policy {
  message: string;
  delays: number[];
}

/** Server answers that must not be retried like a network glitch. */
export function policyFor(status: number | null): Policy | null {
  if (status === 401) return { message: 'Yetkilendirme reddedildi (401). Abonelik bilgilerinizi kontrol edin.', delays: [] };
  if (status === 403) return { message: 'Sağlayıcı erişimi reddetti (403). Bağlantı sınırı dolmuş veya abonelik geçersiz olabilir.', delays: [5000] };
  if (status === 404) return { message: 'Kanal sağlayıcıda bulunamadı (404).', delays: [3000] };
  if (status !== null && [429, 456, 458, 509].includes(status)) {
    return { message: `Sağlayıcının bağlantı sınırı dolu olabilir (${status}).`, delays: [15000, 30000] };
  }
  return null;
}

export class PlaybackController {
  private engine: Engine;
  private options: ControllerOptions;
  private listeners = new Set<(s: Snapshot) => void>();
  private snapshot: Snapshot = {
    status: 'idle', attempt: 0, reconnects: 0, lastError: null, startupMs: null, lastReconnectAt: null,
    openedAfterMs: null, cause: null, switched: false,
  };
  private policy: Policy | null = null;
  private requestedAt = 0;
  private urls: string[] = [];
  private urlIndex = 0;
  /** True while the first address is an HLS form put ahead of the listed one. */
  private preferred = false;
  private fellBack = false;
  private switched = false;
  /** Forms already reported to the channel memory for this channel request. */
  private reported = new Set<string>();
  /** Channels whose HLS form failed while the listed address played; kept until the app restarts. */
  private noHls = new Set<string>();
  /** Per provider: such channels counted, and whether any HLS form ever played. */
  private hlsFailed = new Map<string, number>();
  private hlsPlayed = new Set<string>();
  private generation = 0;
  private isOpen = false;
  private suspended = false;
  private everPlayed = false;
  private lastTime = 0;
  private progressAt = 0;
  private playingSince = 0;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setInterval> | null = null;

  constructor(engine: Engine, options: ControllerOptions) {
    this.engine = engine;
    this.options = options;
  }

  subscribe(listener: (s: Snapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): Snapshot {
    return this.snapshot;
  }

  /** Switches to a new channel. The old stream is released immediately. */
  play(urls: string[], delayMs = 0): void {
    this.release();
    const hls = urls[1];
    this.preferred = !!this.options.tuning?.().preferHls && !!hls && mimeFor(hls) === HLS_TYPE
      && mimeFor(urls[0]) !== HLS_TYPE && this.tryHls(urls[0]);
    this.fellBack = false;
    this.switched = false;
    this.reported.clear();
    this.urls = this.preferred ? [hls, urls[0]] : urls;
    this.urlIndex = 0;
    this.everPlayed = false;
    this.suspended = false;
    this.policy = null;
    this.requestedAt = this.now();
    this.update({
      status: 'loading', attempt: 0, reconnects: 0, lastError: null, startupMs: null, lastReconnectAt: null,
      openedAfterMs: null, cause: null, switched: false,
    });
    this.scheduleOpen(delayMs);
  }

  stop(): void {
    this.release();
    this.urls = [];
    this.suspended = false;
    this.update({
      status: 'idle', attempt: 0, reconnects: 0, lastError: null, startupMs: null, lastReconnectAt: null,
      openedAfterMs: null, cause: null, switched: false,
    });
  }

  private tryHls(listed: string): boolean {
    const provider = origin(listed);
    if (this.noHls.has(listed) || this.options.avoidHls?.(listed)) return false;
    return this.hlsPlayed.has(provider) || (this.hlsFailed.get(provider) ?? 0) < HLS_GIVE_UP_AFTER;
  }

  /** The address as listed by the provider, whichever form is open. */
  private listed(): string {
    return this.preferred ? this.urls[1] : this.urls.find((u) => mimeFor(u) !== HLS_TYPE) ?? this.urls[0];
  }

  /** Form of the address in use. */
  format(): 'hls' | 'ts' {
    const url = this.urls[this.urlIndex % this.urls.length];
    return url && mimeFor(url) === HLS_TYPE ? 'hls' : 'ts';
  }

  /** Manual retry after giving up. */
  retry(): void {
    if (!this.urls.length) return;
    this.release();
    this.policy = null;
    this.update({ status: 'loading', attempt: 0, lastError: null });
    this.scheduleOpen(0);
  }

  /** App went to background: free the decoder and the connection. */
  suspend(): void {
    if (!this.urls.length || this.suspended) return;
    this.suspended = true;
    this.release();
  }

  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    this.retry();
  }

  isSuspended(): boolean {
    return this.suspended;
  }

  setOnline(online: boolean): void {
    if (!this.urls.length || this.suspended) return;
    const { status } = this.snapshot;
    if (online) {
      if (status === 'offline' || status === 'reconnecting' || status === 'failed') this.retry();
    } else if (status === 'reconnecting' || status === 'loading') {
      this.release();
      this.waitForNetwork();
    }
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  private update(patch: Partial<Snapshot>): void {
    const next = { ...this.snapshot, ...patch };
    const keys = Object.keys(next) as (keyof Snapshot)[];
    if (keys.every((k) => next[k] === this.snapshot[k])) return;
    this.snapshot = next;
    for (const l of this.listeners) l(next);
  }

  /** Cancels timers and closes the stream. Stale events are ignored afterwards. */
  private release(): void {
    this.generation++;
    if (this.openTimer !== null) clearTimeout(this.openTimer);
    if (this.watchdog !== null) clearInterval(this.watchdog);
    this.openTimer = null;
    this.watchdog = null;
    if (this.isOpen) {
      this.isOpen = false;
      this.engine.close();
    }
  }

  private scheduleOpen(delayMs: number): void {
    if (delayMs <= 0) {
      this.open();
      return;
    }
    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      this.open();
    }, delayMs);
  }

  private open(): void {
    const generation = ++this.generation;
    const url = this.urls[this.urlIndex % this.urls.length];
    this.lastTime = 0;
    this.progressAt = this.now();
    this.playingSince = 0;
    this.isOpen = true;
    if (this.snapshot.openedAfterMs === null) this.update({ openedAfterMs: this.now() - this.requestedAt });
    this.watchdog = setInterval(() => this.check(), 1000);
    this.engine.open(url, (event, detail) => {
      if (generation !== this.generation) return;
      if (event === 'error') this.fail(detail || 'Yayın hatası');
      else if (event === 'ended') this.fail('Yayın sonlandı');
      else if (event === 'playing') this.markPlaying();
      // 'stalled' only says that no data is arriving; the picture may still run from the buffer.
      else if (event === 'waiting' && this.snapshot.status === 'playing') this.update({ status: 'buffering' });
    }, this.snapshot.reconnects);
  }

  private markPlaying(): void {
    if (!this.everPlayed) {
      const provider = origin(this.urls[0]);
      if (this.preferred) this.hlsPlayed.add(provider);
      // The listed address worked at once after the HLS form did not.
      else if (this.fellBack && !this.snapshot.attempt) {
        this.noHls.add(this.urls[0]);
        this.hlsFailed.set(provider, (this.hlsFailed.get(provider) ?? 0) + 1);
      }
    }
    const form = this.format();
    if (!this.reported.has(form)) {
      this.reported.add(form);
      this.options.onResult?.(this.listed(), form, true, this.everPlayed ? null : this.now() - this.requestedAt);
    }
    this.everPlayed = true;
    this.policy = null;
    if (!this.playingSince) this.playingSince = this.now();
    this.update({
      status: 'playing',
      lastError: null,
      startupMs: this.snapshot.startupMs ?? this.now() - this.requestedAt,
    });
  }

  private check(): void {
    const now = this.now();
    const time = this.engine.currentTime();
    if (time > this.lastTime + 0.1) {
      this.lastTime = time;
      this.progressAt = now;
      this.markPlaying();
      if (this.snapshot.attempt && now - this.playingSince >= STABLE_AFTER_MS) this.update({ attempt: 0 });
      return;
    }
    // Some live streams reset their timeline; treat a jump back as a new baseline.
    if (time < this.lastTime - 1) this.lastTime = time;
    const still = now - this.progressAt;
    const tuning = this.options.tuning?.() ?? { stallMs: STALL_TIMEOUT_MS, startMs: START_TIMEOUT_MS };
    let opening = tuning.startMs;
    if (this.preferred && !this.everPlayed) opening = Math.min(opening, PREFERRED_TIMEOUT_MS);
    else if (this.everPlayed) opening = Math.min(opening, tuning.reconnectStartMs ?? opening);
    const limit = this.playingSince ? tuning.stallMs : opening;
    if (still >= limit) this.fail(this.playingSince ? 'Yayın dondu' : 'Yayın açılamadı (zaman aşımı)');
    else if (still >= BUFFERING_AFTER_MS && this.snapshot.status === 'playing') {
      this.update({ status: 'buffering', cause: classifyStall(this.engine.health?.()) });
    }
    // Lightest recovery first: resume a picture the platform paused by itself.
    if (still >= limit / 2 && this.playingSince && this.engine.paused?.()) this.engine.resume?.();
  }

  private fail(reason: string): void {
    const cause = this.playingSince ? classifyStall(this.engine.health?.()) : this.snapshot.cause;
    this.release();
    if (cause !== this.snapshot.cause) this.update({ cause });
    if (!this.options.isOnline()) {
      this.update({ lastError: reason });
      this.waitForNetwork();
      return;
    }
    if (this.preferred && !this.everPlayed) {
      // The HLS form was our own choice: whatever it answered, open the listed address instead.
      this.options.onResult?.(this.listed(), 'hls', false, null);
      this.preferred = false;
      this.fellBack = true;
      this.urls = this.urls.slice(1);
      this.urlIndex = 0;
      this.update({ status: 'loading' });
      this.scheduleOpen(RETRY_DELAYS_MS[0]);
      return;
    }
    const attempt = this.snapshot.attempt;
    const unknown = !this.policy && this.options.probe && this.options.autoReconnect();
    if (unknown && ((!this.everPlayed && attempt === 0) || attempt === PROBE_AT_ATTEMPT)) {
      // Ask the server why, while no stream is open.
      this.update({ status: 'reconnecting', lastError: reason });
      const generation = this.generation;
      const url = this.urls[this.urlIndex % this.urls.length];
      void this.options.probe!(url)
        .catch(() => null)
        .then((status) => {
          if (generation !== this.generation) return;
          this.policy = policyFor(status);
          this.retryLater(this.policy?.message ?? reason);
        });
      return;
    }
    this.retryLater(this.policy?.message ?? reason);
  }

  private retryLater(reason: string): void {
    const attempt = this.snapshot.attempt;
    // A channel that never played keeps the short schedule; a match that was running is worth more patience.
    const delays = this.policy?.delays ?? (this.everPlayed ? this.options.tuning?.().retryDelaysMs : undefined) ?? RETRY_DELAYS_MS;
    if (!this.options.autoReconnect() || attempt >= delays.length) {
      this.update({ status: 'failed', lastError: reason });
      return;
    }
    // Never played: walk through the forms. Played, then failing again and again: the other form once.
    let switched = this.switched;
    if (!this.everPlayed) this.urlIndex++;
    else if (!switched && attempt + 1 === SWITCH_FORM_AT_ATTEMPT && this.urls.length > 1) {
      this.urlIndex = (this.urlIndex + 1) % this.urls.length;
      this.switched = switched = true;
    }
    this.update({
      switched,
      status: 'reconnecting',
      attempt: attempt + 1,
      reconnects: this.snapshot.reconnects + 1,
      lastError: reason,
      lastReconnectAt: this.now(),
    });
    this.scheduleOpen(delays[attempt]);
  }

  private waitForNetwork(): void {
    this.update({ status: 'offline' });
    // Fallback in case the platform never fires the "online" event.
    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      this.update({ status: 'reconnecting' });
      this.open();
    }, OFFLINE_POLL_MS);
  }
}
