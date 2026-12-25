/** Display form of provider categories and descriptions. Stored data is not changed. */
const KEEP = new Set(['TV', 'HD', 'FHD', 'UHD', '4K', '8K', 'HDR', 'DV', 'HBO', 'IMDB', 'BBC', 'TRT', '3D']);
const BRANDS: Record<string, string> = {
  NETFLIX: 'Netflix', DISNEY: 'Disney', PRIME: 'Prime', VIDEO: 'Video', AMAZON: 'Amazon', APPLE: 'Apple',
  MARVEL: 'Marvel', BLUTV: 'BluTV', EXXEN: 'Exxen', GAIN: 'Gain', TABII: 'Tabii', PARAMOUNT: 'Paramount', MAX: 'Max',
};
/** "TR ·", "TR:", "|TR|", "[TR]", "TR -" and the like at the start. */
const PREFIX = /^\s*(?:[[|(]\s*(?:TR|TUR|VOD)\s*[\]|)]|(?:TR|TUR|VOD)\s*(?:[·•|:\-–>]|\s(?=\S)))\s*/i;

export function cleanGroup(raw: string): string {
  let text = raw;
  for (let i = 0; i < 2; i++) text = text.replace(PREFIX, '');
  text = text.replace(/[|_]+/g, ' ').replace(/\s*[·•>]\s*/g, ' · ').replace(/\s+/g, ' ').replace(/^[\s·\-–:]+|[\s·\-–:]+$/g, '');
  if (!text) return raw.trim();
  // Mixed case was chosen by someone; only shouting is rewritten.
  if (text !== text.toLocaleUpperCase('tr')) return text;
  return text
    .split(' ')
    .map((word, i) => {
      if (KEEP.has(word)) return word;
      if (BRANDS[word]) return BRANDS[word];
      const lower = word.toLocaleLowerCase('tr');
      return i && (lower === 've' || lower === 'ile') ? lower : lower.charAt(0).toLocaleUpperCase('tr') + lower.slice(1);
    })
    .join(' ');
}

/** Whole sentences up to the limit, so a description never stops mid-thought. */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  const sentences = text.match(/[^.!?…]+[.!?…]+/g) ?? [];
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > max) break;
    out += s;
  }
  if (out.length >= max / 3) return out.trim();
  return `${text.slice(0, max).replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}…`;
}
