import { test } from 'node:test';
import assert from 'node:assert/strict';

(globalThis as any).window ??= globalThis;
(globalThis as any).fetch ??= () => {};
const { createMetaStore } = await import('../src/core/tmdb/cache.ts');

function fakeKv() {
  const map = new Map<string, string>();
  let gets = 0;
  const call: any = async (type: string, b: any) => {
    switch (type) {
      case 'kv.get': if (b.key !== 'meta:__order') gets++; return map.get(b.key) ?? null;
      case 'kv.set': return void map.set(b.key, b.value);
      case 'kv.del': return void map.delete(b.key);
      case 'kv.keys': return [...map.keys()].filter((k) => k.startsWith(b.prefix));
      case 'kv.delPrefix': for (const k of [...map.keys()]) if (k.startsWith(b.prefix)) map.delete(k);
    }
  };
  return { map, call, gets: () => gets };
}

test('the least recently used answer is evicted', async () => {
  const kv = fakeKv();
  const s = createMetaStore(kv.call, { disk: 2, memory: 2 }, 0);
  await s.set('a', 1);
  await s.set('b', 2);
  assert.equal(await s.get('a', 1e6), 1);
  await new Promise((r) => setTimeout(r, 5));
  await s.set('c', 3);
  assert.deepEqual([...kv.map.keys()].filter((k) => k !== 'meta:__order').sort(), ['meta:a', 'meta:c']);
});

test('simultaneous reads share one store read, later ones come from memory', async () => {
  const kv = fakeKv();
  kv.map.set('meta:x', JSON.stringify({ at: Date.now(), value: 7 }));
  const s = createMetaStore(kv.call, { disk: 10, memory: 10 }, 0);
  assert.deepEqual(await Promise.all([s.get('x', 1e6), s.get('x', 1e6), s.get('x', 1e6)]), [7, 7, 7]);
  assert.equal(await s.get('x', 1e6), 7);
  assert.equal(kv.gets(), 1);
});

test('an expired answer is not returned and clearing removes everything', async () => {
  const kv = fakeKv();
  kv.map.set('meta:old', JSON.stringify({ at: 1, value: 7 }));
  kv.map.set('luma.v2', 'kept');
  const s = createMetaStore(kv.call, { disk: 10, memory: 10 }, 0);
  assert.equal(await s.get('old', 1000), null);
  await s.clear();
  assert.deepEqual([...kv.map.keys()], ['luma.v2']);
});
