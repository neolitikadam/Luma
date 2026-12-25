/** TMDB answers: a small memory layer over the native store, which keeps the most recently used. */
import { call as bridge } from '../../native.ts';

export interface MetaStore {
  get<T>(key: string, maxAgeMs: number): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
}

type Call = <T = void>(type: string, body?: Record<string, unknown>) => Promise<T>;

export const DISK_LIMIT = 4000;
export const MEMORY_LIMIT = 400;
const PREFIX = 'meta:';
/** Order of use, least recent first. Lives under the prefix, so clearing removes it too. */
const INDEX = 'meta:__order';

interface Entry {
  at: number;
  value: unknown;
}

export function createMetaStore(call: Call = bridge, limits = { disk: DISK_LIMIT, memory: MEMORY_LIMIT }, saveAfterMs = 4000): MetaStore {
  const memory = new Map<string, Entry>();
  const reading = new Map<string, Promise<Entry | null>>();
  let order: Promise<Set<string>> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const load = () => (order ??= (async () => {
    const known = new Set<string>();
    try {
      const keys = await call<string[]>('kv.keys', { prefix: PREFIX });
      const saved = await call<string | null>('kv.get', { key: INDEX });
      const have = new Set(keys);
      have.delete(INDEX);
      const listed: string[] = saved ? JSON.parse(saved) : [];
      const inOrder = new Set(listed);
      // Entries from before the order was kept count as the oldest.
      for (const k of have) if (!inOrder.has(k)) known.add(k);
      for (const k of listed) if (have.has(k)) known.add(k);
    } catch {
      // Without an order nothing is evicted early; new entries are still counted.
    }
    return known;
  })());

  async function used(full: string) {
    const known = await load();
    known.delete(full);
    known.add(full);
    while (known.size > limits.disk) {
      const oldest = known.values().next().value!;
      known.delete(oldest);
      memory.delete(oldest);
      void call('kv.del', { key: oldest }).catch(() => {});
    }
    timer ??= setTimeout(() => {
      timer = null;
      void call('kv.set', { key: INDEX, value: JSON.stringify([...known]) }).catch(() => {});
    }, saveAfterMs);
  }

  function keep(full: string, entry: Entry) {
    memory.delete(full);
    memory.set(full, entry);
    if (memory.size > limits.memory) memory.delete(memory.keys().next().value!);
  }

  function read(full: string): Promise<Entry | null> {
    const have = memory.get(full);
    if (have) return Promise.resolve(have);
    // One read for everyone who asks at the same time.
    let job = reading.get(full);
    if (!job) {
      job = call<string | null>('kv.get', { key: full })
        .then((text) => (text === null ? null : (JSON.parse(text) as Entry)))
        .catch(() => null)
        .finally(() => reading.delete(full));
      reading.set(full, job);
    }
    return job;
  }

  return {
    async get<T>(key: string, maxAgeMs: number) {
      const full = PREFIX + key;
      const entry = await read(full);
      if (!entry || Date.now() - entry.at > maxAgeMs) return null;
      keep(full, entry);
      void used(full);
      return entry.value as T;
    },
    async set(key, value) {
      const full = PREFIX + key;
      const entry = { at: Date.now(), value };
      keep(full, entry);
      await call('kv.set', { key: full, value: JSON.stringify(entry) }).catch(() => {});
      await used(full);
    },
    async clear() {
      memory.clear();
      if (timer) clearTimeout(timer);
      timer = null;
      order = null;
      await call('kv.delPrefix', { prefix: PREFIX }).catch(() => {});
    },
  };
}
