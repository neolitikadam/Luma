/** Only differences the native player really supports: tolerance, zap delay, retry schedule, stream form and HLS start rate. */
export type ProfileId = 'balanced' | 'stability' | 'quality' | 'fast';

export interface PlaybackProfile {
  label: string;
  description: string;
  stallMs: number;
  startMs: number;
  zapDelayMs: number;
  /** Start rate hint for HLS only; null keeps the television's own behaviour. */
  hlsStartBps: number | null;
  /** Open the HLS form of a channel first: this television buffers it far longer than MPEG-TS. */
  preferHls?: boolean;
  /** Waits between reopenings of a channel that was playing. */
  retryDelaysMs?: number[];
  /** Start timeout while reopening a channel that was playing. */
  reconnectStartMs?: number;
}

export const PROFILES: Record<ProfileId, PlaybackProfile> = {
  balanced: {
    label: 'Dengeli',
    description: 'Oynatıcının kendi ayarları. Önerilen.',
    stallMs: 12000, startMs: 20000, zapDelayMs: 300, hlsStartBps: null,
  },
  stability: {
    label: 'Spor / Kararlılık',
    description: 'Varsa HLS kullanır: uzun tampon, birkaç saniye gecikme. Kesintide daha çok dener.',
    // Measured on the target TV: waiting 20 s before reopening left a frozen picture 7 s longer.
    stallMs: 12000, startMs: 25000, zapDelayMs: 300, hlsStartBps: null,
    preferHls: true, reconnectStartMs: 10000,
    retryDelaysMs: [500, 2000, 3000, 5000, 5000, 5000, 8000, 8000, 8000, 10000, 10000, 10000, 10000, 10000],
  },
  quality: {
    label: 'Yüksek kalite',
    description: 'HLS yayınlarını yüksek kalitede başlatır. Yavaş bağlantıda açılış gecikir. MPEG-TS etkilenmez.',
    stallMs: 12000, startMs: 20000, zapDelayMs: 300, hlsStartBps: 7_000_000,
  },
  fast: {
    label: 'Hızlı kanal geçişi',
    description: 'Kanal açmadan önce daha kısa bekler. Donmayı daha erken algılar.',
    stallMs: 10000, startMs: 15000, zapDelayMs: 120, hlsStartBps: null,
  },
};
