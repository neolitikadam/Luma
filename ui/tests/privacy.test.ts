import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearRecords, type HistoryKind } from '../src/privacy.ts';
import { continueIds, loadWatch } from '../src/core/storage/watch.ts';
import { defaults, newProfile, type AppState, type Store } from '../src/core/storage/state.ts';

function fixture() {
  const data = new Map<string, string>(Object.entries({
    'luma.watch.a': JSON.stringify({
      film: { position: 0, duration: 100, at: 1, done: true },
      yarim: { position: 50, duration: 100, at: 2, done: false },
      'dizi|1|1': { position: 0, duration: 100, at: 3, done: true },
    }),
    'luma.streamHistory': '{"x":1}',
    'luma.sports': '{"team":"Beşiktaş"}',
    'luma.matches': '{"m":1}',
    'luma.volume': '0.4',
  }));
  const store: Store = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
  const profile = { ...newProfile('a', 'Ev', 'http://h.example/x'), favorites: ['c1'], myList: ['film'], lastChannelId: 'c2', recents: [{ id: 'c2', at: 1 }] };
  const state: AppState = { ...defaults(), activeId: 'a', profiles: [profile], tmdbKey: 'k', recentSearches: ['haber'] };
  return { data, store, state };
}

const run = (kind: HistoryKind) => {
  const f = fixture();
  const next = { ...f.state, ...clearRecords(kind, f.state, f.store) };
  return { ...f, next, watch: loadWatch(f.store, 'a') };
};

test('search history alone', () => {
  const r = run('search');
  assert.deepEqual(r.next.recentSearches, []);
  assert.equal(r.next.profiles[0].recents.length, 1);
  assert.equal(Object.keys(r.watch).length, 3);
  assert.ok(r.data.has('luma.streamHistory'));
});

test('channel history alone, performance history stays', () => {
  const r = run('channels');
  assert.deepEqual([r.next.profiles[0].recents, r.next.profiles[0].lastChannelId], [[], '']);
  assert.deepEqual(r.next.recentSearches, ['haber']);
  assert.ok(r.data.has('luma.streamHistory'));
});

test('watched records go, positions stay', () => {
  assert.deepEqual(Object.keys(run('watched').watch), ['yarim']);
});

test('continue records go, watched history stays and leaves "Devam et"', () => {
  const r = run('continue');
  assert.deepEqual(Object.keys(r.watch).sort(), ['dizi|1|1', 'film']);
  assert.deepEqual(continueIds(r.watch), []);
});

test('performance history alone', () => {
  const r = run('performance');
  assert.ok(!r.data.has('luma.streamHistory'));
  assert.equal(r.next.profiles[0].recents.length, 1);
  assert.equal(Object.keys(r.watch).length, 3);
});

test('clearing everything keeps sources, key, favourites, list and personalisation', () => {
  const r = run('all');
  const p = r.next.profiles[0];
  assert.deepEqual(r.watch, {});
  assert.deepEqual([r.next.recentSearches, p.recents, p.lastChannelId], [[], [], '']);
  assert.ok(!r.data.has('luma.streamHistory'));
  assert.deepEqual([p.url, r.next.tmdbKey, p.favorites, p.myList], ['http://h.example/x', 'k', ['c1'], ['film']]);
  assert.deepEqual(['luma.sports', 'luma.matches', 'luma.volume'].map((k) => r.data.has(k)), [true, true, true]);
});

import { hasScheme, httpsVariant, isPlainHttp } from '../src/core/playlist/address.ts';

test('the HTTPS form keeps host, path, credentials and a non-default port', () => {
  assert.equal(httpsVariant('http://h.example/get.php?username=a&password=b'), 'https://h.example/get.php?username=a&password=b');
  assert.equal(httpsVariant('http://h.example:80/x'), 'https://h.example/x');
  assert.equal(httpsVariant('http://h.example:8080/x'), 'https://h.example:8080/x');
  assert.equal(httpsVariant('https://h.example/x'), 'https://h.example/x');
});

test('a typed scheme is told apart from a bare host', () => {
  assert.ok(hasScheme('http://h.example'));
  assert.ok(!hasScheme('h.example:8080'));
  assert.ok(isPlainHttp('HTTP://h.example') && !isPlainHttp('https://h.example'));
});
