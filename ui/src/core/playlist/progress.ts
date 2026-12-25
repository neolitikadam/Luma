/** What a source load is doing right now. `ratio` (0…1) is present only when it is really known. */
export interface LoadProgress {
  stage: 'connect' | 'download' | 'process' | 'save' | 'done';
  ratio?: number;
  /** Extra fact for the same line, such as bytes received. Never contains the address. */
  detail?: string;
}

export type OnProgress = (p: LoadProgress) => void;

export const megabytes = (bytes: number): string => `${(bytes / 1048576).toLocaleString('tr', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;

/** Reads the whole body, reporting bytes as they arrive. The total is used only if the host knows it. */
export async function readBody(response: Response, onProgress?: OnProgress): Promise<Uint8Array<ArrayBuffer>> {
  if (!onProgress || !response.body) return new Uint8Array(await response.arrayBuffer());
  const total = Number(response.headers.get('x-luma-length')) || 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  onProgress({ stage: 'download', ...(total ? { ratio: 0 } : {}) });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress({ stage: 'download', detail: megabytes(received), ...(total && received <= total ? { ratio: received / total } : {}) });
  }
  const out = new Uint8Array(received);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
