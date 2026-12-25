/** What an HLS master playlist declares about itself; not a measurement. */
export interface Variant {
  width: number;
  height: number;
  bandwidth: number;
  frameRate: number | null;
  codecs: string;
  range: string;
}

export function parseVariants(text: string): Variant[] {
  const variants: Variant[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const attr = (name: string) => {
      const m = new RegExp(`[:,]${name}=("[^"]*"|[^,]*)`).exec(line);
      return m ? m[1].replace(/"/g, '') : '';
    };
    const [width, height] = attr('RESOLUTION').split('x').map(Number);
    variants.push({
      width: width || 0,
      height: height || 0,
      bandwidth: Number(attr('BANDWIDTH')) || 0,
      frameRate: Number(attr('FRAME-RATE')) || null,
      codecs: attr('CODECS'),
      range: attr('VIDEO-RANGE'),
    });
  }
  return variants;
}
