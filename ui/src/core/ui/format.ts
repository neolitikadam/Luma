const pad = (n: number) => String(n).padStart(2, '0');

export function timecode(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:${pad(Math.floor((s % 3600) / 60))}` : Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function runtime(minutes: number): string {
  if (!minutes) return '';
  const h = Math.floor(minutes / 60);
  return h ? `${h} sa ${minutes % 60} dk` : `${minutes} dk`;
}

const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['tr'], { type: 'language' }) : null;

export function languageName(code: string): string {
  if (!code || code === 'und') return 'Bilinmeyen dil';
  try {
    const name = names?.of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase('tr') + name.slice(1);
  } catch {
    return code;
  }
}
