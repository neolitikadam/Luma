/** Address forms to try for one channel, original first. */
export function streamCandidates(url: string): string[] {
  // Xtream-style live address: http://host/(live/)user/pass/123(.ts)
  const m = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/?#]+)\/([^/?#]+)\/(\d+)(\.ts)?$/i.exec(url);
  if (!m) return [url];
  const [, origin, user, pass, id] = m;
  return [url, `${origin}/live/${user}/${pass}/${id}.m3u8`];
}

export const HLS_TYPE = 'application/vnd.apple.mpegurl';

export function mimeFor(url: string): string | null {
  const path = url.split(/[?#]/)[0].toLowerCase();
  if (path.endsWith('.m3u8')) return HLS_TYPE;
  if (path.endsWith('.ts')) return 'video/mp2t';
  if (path.endsWith('.mp4')) return 'video/mp4';
  return null;
}
