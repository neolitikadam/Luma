/** Status line only: the body is dropped immediately so no connection stays open. */
export async function probeStatus(url: string, timeoutMs = 5000): Promise<number | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: abort.signal, cache: 'no-store' });
    return response.status;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}
