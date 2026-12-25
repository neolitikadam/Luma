/** Large values (channel lists, film library, guides) in the native encrypted store. */
import { call } from '../../native.ts';

const PREFIX = 'db:';

export async function dbGet<T>(key: string): Promise<T | null> {
  try {
    const text = await call<string | null>('kv.get', { key: PREFIX + key });
    return text === null ? null : (JSON.parse(text) as T);
  } catch {
    return null;
  }
}

export async function dbSet(key: string, value: unknown): Promise<boolean> {
  try {
    await call('kv.set', { key: PREFIX + key, value: JSON.stringify(value) });
    return true;
  } catch {
    return false;
  }
}

export async function dbDelete(key: string): Promise<void> {
  await call('kv.del', { key: PREFIX + key }).catch(() => {});
}
