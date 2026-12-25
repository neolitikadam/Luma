import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_MEMORY_KEY, REMEMBER_MS, learnEngine, rememberedEngine, usualEngine } from '../src/player/engineMemory.ts';
import { clearRecords } from '../src/privacy.ts';

function memoryStore() {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}
const url = 'http://panel.example/live/kullanici/sifre/42.m3u8';

test('the usual engine is not stored', () => {
  const s = memoryStore();
  learnEngine(s, url, 'avplayer', 1000);
  assert.equal(s.map.size, 0);
  assert.equal(usualEngine('http://x/1.ts'), 'vlc');
});

test('a fallback engine is remembered for that form only, without the address', () => {
  const s = memoryStore();
  learnEngine(s, url, 'vlc', 1000);
  assert.equal(rememberedEngine(s, url, 2000), 'vlc');
  assert.equal(rememberedEngine(s, url.replace('.m3u8', '.ts'), 2000), null);
  assert.equal(rememberedEngine(s, url.replace('/42.', '/43.'), 2000), null);
  assert.doesNotMatch(s.map.get(ENGINE_MEMORY_KEY)!, /panel|kullanici|sifre/);
});

test('it expires, even when used, and is dropped once the usual engine works', () => {
  const s = memoryStore();
  learnEngine(s, url, 'vlc', 1000);
  learnEngine(s, url, 'vlc', 1000 + REMEMBER_MS - 1);
  assert.equal(rememberedEngine(s, url, 1000 + REMEMBER_MS), null);
  learnEngine(s, url, 'vlc', 5000 + REMEMBER_MS);
  learnEngine(s, url, 'avplayer', 6000 + REMEMBER_MS);
  assert.equal(rememberedEngine(s, url, 7000 + REMEMBER_MS), null);
});

test('clearing performance history removes it', () => {
  const s = memoryStore();
  learnEngine(s, url, 'vlc', 1000);
  clearRecords('performance', { profiles: [] } as never, s);
  assert.equal(s.getItem(ENGINE_MEMORY_KEY), null);
});

test('a damaged value reads as empty', () => {
  const s = memoryStore();
  s.setItem(ENGINE_MEMORY_KEY, '[1');
  assert.equal(rememberedEngine(s, url, 0), null);
});
