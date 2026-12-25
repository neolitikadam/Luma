/** What people paste into the source form: often with invisible characters, brackets or no scheme. */

/** Without surrounding spaces and without invisible format characters (LRM, zero-width space, BOM…). */
export const tidy = (text: string): string => text.replace(/\p{Cf}/gu, '').trim();

export const hasScheme = (text: string): boolean => /^[<"'“‘]*[a-z][a-z0-9+.-]*:\/\//i.test(tidy(text));

export const isPlainHttp = (url: string): boolean => /^http:\/\//i.test(url);

/** The same address over HTTPS. Port 80 becomes the HTTPS default; any other port is kept. */
export function httpsVariant(url: string): string {
  return url.replace(/^http:\/\/([^/?#]*)/i, (_, authority: string) => `https://${authority.replace(/:80$/, '')}`);
}

/** An http(s) address ready to request, or null. A bare "host:port/…" or "host.tld/…" gets http://. */
export function normaliseListAddress(text: string): string | null {
  let t = tidy(text).replace(/^[<"'“‘]+|[>"'”’]+$/g, '');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) {
    if (!/^(?:[^\s/:?#@.]+(?:\.[^\s/:?#@.]+)+(?::\d+)?|[^\s/:?#@.]+:\d+)(?:[/?]|$)/.test(t)) return null;
    t = `http://${t}`;
  }
  if (!/^https?:\/\//i.test(t)) return null;
  try {
    return new URL(t).hostname ? t : null;
  } catch {
    return null;
  }
}
