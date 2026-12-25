/** Turns what the engine really reported into panel rows. A missing value stays missing. */
export interface EngineStats {
  engine?: 'avplayer' | 'vlc';
  width?: number;
  height?: number;
  fps?: number;
  /** true: counted from displayed frames. false: declared by the stream. */
  fpsMeasured?: boolean;
  /** bits per second */
  bitrate?: number;
  /** true: from bytes read in the last interval. false: declared by the stream. */
  bitrateMeasured?: boolean;
  videoCodec?: string;
  audioCodec?: string;
  /** Decoder module the engine reported using. */
  decoder?: string;
  bufferSeconds?: number;
  dropped?: number;
  /** Percent of one core, this process. */
  cpu?: number;
  /** bytes, this process */
  memory?: number;
}

export interface Stalls {
  count: number;
  totalMs: number;
  since: number | null;
  played: boolean;
}

export const noStalls: Stalls = { count: 0, totalMs: 0, since: null, played: false };

/** A stall is time without picture after the channel had been playing. */
export function trackStall(s: Stalls, status: string, now: number): Stalls {
  if (status === 'playing') return { ...s, played: true, since: null, totalMs: s.totalMs + (s.since === null ? 0 : now - s.since) };
  const interrupted = status === 'loading' || status === 'buffering' || status === 'reconnecting' || status === 'offline';
  if (interrupted && s.played && s.since === null) return { ...s, count: s.count + 1, since: now };
  return s;
}

const n = (value: number, digits = 0) => value.toLocaleString('tr', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export interface Row {
  label: string;
  /** null: cannot be measured here. */
  value: string | null;
  note?: string;
}

export function decoderLabel(decoder: string | undefined): string | null {
  if (!decoder) return null;
  return decoder === 'videotoolbox' ? 'Donanım (VideoToolbox)' : `Yazılım (${decoder})`;
}

export interface Opening {
  /** Until the engine had data (libVLC) or was ready to play (AVPlayer). */
  dataMs?: number;
  /** From that engine's start to its first picture. */
  firstFrameMs: number;
  /** Spent on another engine first. */
  fallbackMs?: number;
}

const sec = (ms: number) => `${n(ms / 1000, ms < 950 ? 2 : 1)} sn`;

/** Where the opening time went, stage by stage. Stages that were not observed are left out. */
export function openingRows(o: Opening | null): Row[] {
  if (!o) return [];
  const rows: Row[] = [];
  if (o.dataMs != null) rows.push({ label: 'İlk yanıt', value: sec(o.dataMs) });
  if (o.dataMs != null && o.firstFrameMs > o.dataMs) rows.push({ label: 'Arabellek ve çözme', value: sec(o.firstFrameMs - o.dataMs) });
  rows.push({ label: 'İlk kare', value: sec(o.firstFrameMs) });
  if (o.fallbackMs != null && o.fallbackMs > 250) rows.push({ label: 'Motor değişimi', value: sec(o.fallbackMs) });
  return rows;
}

export function statRows(s: EngineStats, live: { startupMs: number | null; reconnects: number; stalls: Stalls; opening?: Opening | null }, now: number): Row[][] {
  const stalledMs = live.stalls.totalMs + (live.stalls.since === null ? 0 : now - live.stalls.since);
  return [
    [
      { label: 'Çözünürlük', value: s.width && s.height ? `${s.width} × ${s.height}` : null },
      { label: 'FPS', value: s.fps ? n(s.fps, s.fpsMeasured ? 0 : 2) : null, note: s.fps ? (s.fpsMeasured ? 'ölçülen' : 'yayının bildirdiği') : undefined },
      { label: 'Bitrate', value: s.bitrate ? `${n(s.bitrate / 1e6, 1)} Mb/sn` : null, note: s.bitrate ? (s.bitrateMeasured ? 'ölçülen' : 'yayının bildirdiği') : undefined },
      { label: 'Kaybedilen kare', value: s.dropped != null ? n(s.dropped) : null },
    ],
    [
      { label: 'Video', value: s.videoCodec || null },
      { label: 'Ses', value: s.audioCodec || null },
      { label: 'Motor', value: s.engine ? (s.engine === 'vlc' ? 'libVLC' : 'AVPlayer') : null },
      { label: 'Çözücü', value: decoderLabel(s.decoder) },
    ],
    [
      { label: 'Açılış', value: live.startupMs != null ? `${n(live.startupMs / 1000, 1)} sn` : null },
      ...openingRows(live.opening ?? null),
      { label: 'Arabellek', value: s.bufferSeconds != null ? `${n(s.bufferSeconds, 1)} sn` : null },
      { label: 'Donma', value: live.stalls.count ? `${n(live.stalls.count)}, toplam ${n(stalledMs / 1000, 1)} sn` : '0' },
      { label: 'Yeniden bağlantı', value: n(live.reconnects) },
    ],
    [
      { label: 'CPU', value: s.cpu != null ? `%${n(s.cpu)}` : null, note: s.cpu != null ? 'Luma süreci' : undefined },
      { label: 'RAM', value: s.memory ? `${n(s.memory / 1048576)} MB` : null, note: s.memory ? 'Luma süreci' : undefined },
    ],
  ];
}
