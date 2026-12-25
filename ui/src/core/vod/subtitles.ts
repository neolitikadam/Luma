/** SRT and WebVTT, drawn by the app so style and timing can be adjusted. */
export interface Cue {
  start: number;
  end: number;
  text: string;
}

const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function seconds(text: string): number {
  const m = TIME.exec(text);
  return m ? +(m[1] ?? 0) * 3600 + +m[2] * 60 + +m[3] + +m[4].padEnd(3, '0') / 1000 : NaN;
}

export function parseSubtitles(source: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of source.replace(/^﻿/, '').replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at === -1) continue;
    const [from, to] = lines[at].split('-->');
    const start = seconds(from);
    const end = seconds(to ?? '');
    // Formatting tags and position codes are removed; only the words are shown.
    const text = lines.slice(at + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    if (end > start && text) cues.push({ start, end, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

/** UTF-8 when valid, otherwise the Turkish Windows code page common in old files. */
export function decodeSubtitle(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1254').decode(bytes);
  }
}

export function cueText(cues: Cue[], time: number): string {
  let out = '';
  for (const c of cues) {
    if (c.start > time) break;
    if (c.end > time) out += (out ? '\n' : '') + c.text;
  }
  return out;
}

export async function loadSubtitles(url: string, signal?: AbortSignal): Promise<Cue[]> {
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch {
    throw new Error('Altyazı adresine ulaşılamadı.');
  }
  if (!response.ok) throw new Error(`Altyazı indirilemedi (HTTP ${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 3_000_000) throw new Error('Altyazı dosyası çok büyük.');
  const cues = parseSubtitles(decodeSubtitle(bytes));
  if (!cues.length) throw new Error('Dosya SRT veya WebVTT altyazı değil.');
  return cues;
}
