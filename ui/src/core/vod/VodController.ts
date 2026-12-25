/**
 * On-demand playback: resume, seek, pause and its own recovery.
 * Deliberately separate from the live PlaybackController.
 */
export type VodStatus = 'loading' | 'playing' | 'paused' | 'buffering' | 'reconnecting' | 'ended' | 'failed' | 'suspended';
export type VodEvent = 'loaded' | 'duration' | 'seeked' | 'playing' | 'pause' | 'waiting' | 'ended' | 'error';

export interface VodEngine {
  open(url: string, emit: (event: VodEvent) => void): void;
  close(): void;
  position(): number;
  duration(): number;
  seek(seconds: number): void;
  play(): void;
  pause(): void;
}

export interface VodSnapshot {
  status: VodStatus;
  position: number;
  duration: number;
  /** Position asked for but not yet applied. */
  target: number | null;
  reconnects: number;
  /** False once the source has broken twice on a seek (no range requests). */
  seekable: boolean;
}

export const VOD_RETRIES_MS = [2000, 5000, 10000];
export const VOD_STALL_MS = 30000;
export const SEEK_APPLY_MS = 450;
export const SAVE_EVERY_MS = 10000;
const STABLE_MS = 30000;
/** An error this soon after a seek is blamed on the seek. */
const SEEK_FAULT_MS = 5000;

export class VodController {
  private engine: VodEngine;
  private onProgress: (position: number, duration: number) => void;
  private listeners = new Set<(s: VodSnapshot) => void>();
  private url = '';
  private session = 0;
  private status: VodStatus = 'loading';
  private position = 0;
  private duration = 0;
  private target: number | null = null;
  private startAt = 0;
  private attempt = 0;
  private reconnects = 0;
  private wantsPlay = true;
  private stuckSince = 0;
  private movingSince = 0;
  private savedAt = 0;
  private soughtAt: number | null = null;
  private seekFaults = 0;
  private seekable = true;
  private ticked = '';
  private retry: ReturnType<typeof setTimeout> | null = null;
  private seekTimer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(engine: VodEngine, onProgress: (position: number, duration: number) => void) {
    this.engine = engine;
    this.onProgress = onProgress;
  }

  subscribe(listener: (s: VodSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  snapshot(): VodSnapshot {
    return { status: this.status, position: this.position, duration: this.duration, target: this.target, reconnects: this.reconnects, seekable: this.seekable };
  }

  open(url: string, startAt = 0): void {
    this.stop();
    this.url = url;
    this.position = startAt;
    this.duration = 0;
    this.attempt = 0;
    this.reconnects = 0;
    this.wantsPlay = true;
    this.seekable = true;
    this.seekFaults = 0;
    this.soughtAt = null;
    this.load(startAt);
    this.ticker = setInterval(() => this.tick(), 500);
  }

  private load(startAt: number): void {
    const session = ++this.session;
    this.startAt = startAt;
    this.stuckSince = Date.now();
    this.movingSince = 0;
    this.status = this.reconnects ? 'reconnecting' : 'loading';
    this.engine.open(this.url, (event) => session === this.session && this.handle(event));
    this.emit();
  }

  private handle(event: VodEvent): void {
    if (event === 'loaded') {
      this.duration = this.engine.duration();
      // A start beyond the end would end the video at once.
      if (this.seekable && this.startAt > 0 && this.startAt < this.duration - 5) this.apply(this.startAt);
      this.startAt = 0;
    } else if (event === 'duration') {
      this.duration = this.engine.duration() || this.duration;
    } else if (event === 'seeked') {
      this.seekFaults = 0;
      this.soughtAt = null;
      // Not every source says "playing" again after a seek.
      if (this.status === 'buffering') this.status = this.wantsPlay ? 'playing' : 'paused';
      this.stuckSince = 0;
    } else if (event === 'playing') {
      // Not proof that a seek worked: this set says "playing" even when the source then breaks on it.
      this.status = 'playing';
      this.stuckSince = 0;
      this.movingSince = Date.now();
    } else if (event === 'pause') {
      if (this.status === 'playing' && !this.wantsPlay) this.status = 'paused';
    } else if (event === 'waiting') {
      if (this.status === 'playing') this.status = 'buffering';
      this.stuckSince ||= Date.now();
    } else if (event === 'ended') {
      this.position = this.duration;
      this.status = 'ended';
      this.save();
    } else {
      if (this.soughtAt !== null && Date.now() - this.soughtAt < SEEK_FAULT_MS && ++this.seekFaults >= 2) {
        // Seeking breaks this source: play it from the start and keep the stored place.
        this.seekable = false;
        this.position = 0;
        this.attempt = 0;
      }
      this.soughtAt = null;
      return this.fail();
    }
    this.emit();
  }

  private apply(seconds: number): void {
    this.soughtAt = Date.now();
    this.engine.seek(seconds);
  }

  private tick(): void {
    const now = Date.now();
    if (this.status === 'playing' || this.status === 'paused') {
      if (this.target === null) this.position = this.engine.position();
      this.duration = this.engine.duration() || this.duration;
      if (this.status === 'playing' && now - this.savedAt >= SAVE_EVERY_MS) this.save();
      if (this.movingSince && now - this.movingSince >= STABLE_MS) this.attempt = 0;
      // The engine reports once a second and not at all while paused: redraw only for news.
      const seen = `${this.status}|${Math.floor(this.position)}|${Math.floor(this.duration)}`;
      if (seen !== this.ticked) {
        this.ticked = seen;
        this.emit();
      }
    } else if ((this.status === 'loading' || this.status === 'buffering') && this.stuckSince && now - this.stuckSince >= VOD_STALL_MS) {
      this.fail();
    }
  }

  private fail(): void {
    if (this.retry) return;
    this.session++;
    this.engine.close();
    if (this.attempt >= VOD_RETRIES_MS.length) {
      this.status = 'failed';
      return this.emit();
    }
    this.status = 'reconnecting';
    this.retry = setTimeout(() => {
      this.retry = null;
      this.reconnects++;
      this.load(this.position);
    }, VOD_RETRIES_MS[this.attempt++]);
    this.emit();
  }

  toggle(): void {
    if (this.status === 'playing' || this.status === 'buffering') this.pause();
    else this.play();
  }

  play(): void {
    this.wantsPlay = true;
    if (this.status === 'suspended' || this.status === 'failed') {
      this.attempt = 0;
      return this.load(this.position);
    }
    if (this.status === 'ended') this.engine.seek(0);
    this.status = 'playing';
    this.engine.play();
    this.emit();
  }

  pause(): void {
    if (this.status !== 'playing' && this.status !== 'buffering') return;
    this.wantsPlay = false;
    this.engine.pause();
    this.status = 'paused';
    this.save();
    this.emit();
  }

  /** Presses accumulate; the player is moved once they stop. */
  seekBy(delta: number): void {
    this.seekTo((this.target ?? this.position) + delta);
  }

  seekTo(seconds: number): void {
    if (!this.seekable || !this.duration || this.status === 'failed' || this.status === 'reconnecting' || this.status === 'suspended') return;
    this.target = Math.max(0, Math.min(this.duration - 2, seconds));
    if (this.seekTimer) clearTimeout(this.seekTimer);
    this.seekTimer = setTimeout(() => {
      this.seekTimer = null;
      if (this.target === null) return;
      this.position = this.target;
      this.target = null;
      this.apply(this.position);
      if (this.status === 'ended') this.play();
      this.emit();
    }, SEEK_APPLY_MS);
    this.emit();
  }

  /** The app went to the background: keep the place and release the stream. */
  suspend(): void {
    if (this.status === 'suspended' || this.status === 'failed' || this.status === 'ended') return;
    if (this.status === 'playing' || this.status === 'paused' || this.status === 'buffering') this.position = this.engine.position();
    this.save();
    this.clearTimers();
    this.session++;
    this.engine.close();
    this.status = 'suspended';
    this.ticker = setInterval(() => this.tick(), 500);
    this.emit();
  }

  save(): void {
    this.savedAt = Date.now();
    if (this.seekable && this.duration) this.onProgress(this.position, this.duration);
  }

  private clearTimers(): void {
    if (this.retry) clearTimeout(this.retry);
    if (this.seekTimer) clearTimeout(this.seekTimer);
    if (this.ticker) clearInterval(this.ticker);
    this.retry = this.seekTimer = this.ticker = null;
    this.target = null;
  }

  stop(): void {
    if (this.url) {
      if (this.status === 'playing' || this.status === 'paused') this.position = this.engine.position();
      if (this.status !== 'ended') this.save();
    }
    this.clearTimers();
    this.session++;
    if (this.url) this.engine.close();
    this.url = '';
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }
}
