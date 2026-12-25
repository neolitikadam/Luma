import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeProfile, cacheKey, KEYS, loadState, saveState, wipeState, type Store } from '../src/core/storage/state.ts';
import { move, orderGroups, pushRecent, MAX_RECENTS } from '../src/core/playlist/library.ts';

function store(initial: Record<string, string> = {}, failWrites = false) {
  const data = new Map(Object.entries(initial));
  const s: Store = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      if (failWrites) throw new Error('quota');
      data.set(k, v);
    },
    removeItem: (k) => void data.delete(k),
  };
  return { s, data };
}

// Exactly the shape v0.1.0 wrote. Fake address.
const legacy = JSON.stringify({
  playlistUrl: 'http://panel.example.com/get.php?username=u&password=p',
  autoReconnect: false, introSound: false, rememberLast: true, lastChannelId: 'abc', favorites: ['x', 'y'],
});

test('v0.1.0 data becomes one profile and the old record stays untouched', () => {
  const { s, data } = store({ [KEYS.legacy]: legacy });
  const state = loadState(s);
  const p = activeProfile(state)!;
  assert.equal(state.profiles.length, 1);
  assert.equal(p.url, JSON.parse(legacy).playlistUrl);
  assert.deepEqual(p.favorites, ['x', 'y']);
  assert.equal(p.lastChannelId, 'abc');
  assert.equal(state.autoReconnect, false);
  assert.equal(state.introSound, false);
  assert.equal(state.playback, 'balanced');
  assert.equal(data.get(KEYS.legacy), legacy);
  // The first profile keeps the v0.1.0 cache record, so no download is needed.
  assert.equal(cacheKey(p.id), 'current');
});

test('migration is repeatable and later edits are not overwritten by old data', () => {
  const { s } = store({ [KEYS.legacy]: legacy });
  const first = loadState(s);
  saveState(s, { ...first, profiles: [{ ...first.profiles[0], favorites: ['z'] }] });
  assert.deepEqual(activeProfile(loadState(s))!.favorites, ['z']);
});

test('a failing write or a corrupt record never loses the old data', () => {
  const full = store({ [KEYS.legacy]: legacy }, true);
  assert.equal(loadState(full.s).profiles.length, 1);
  assert.equal(full.data.get(KEYS.legacy), legacy);

  const corrupt = store({ [KEYS.legacy]: legacy, [KEYS.state]: '{broken' });
  assert.equal(loadState(corrupt.s).profiles.length, 1);
  assert.equal(corrupt.data.get(KEYS.broken), '{broken');
});

test('a fresh install has no profile; wiping removes old and new records', () => {
  assert.equal(loadState(store().s).profiles.length, 0);
  const { s, data } = store({ [KEYS.legacy]: legacy });
  loadState(s);
  wipeState(s);
  assert.equal(data.size, 0);
});

test('category order, moving and watch history', () => {
  assert.deepEqual(orderGroups(['A', 'B', 'C', 'D'], ['C', 'A'], ['D']), ['D', 'C', 'A', 'B']);
  assert.deepEqual(move(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b']);
  assert.deepEqual(move(['a', 'b'], 0, -1), ['a', 'b']);
  let list: { id: string }[] = [];
  for (let i = 0; i < 30; i++) list = pushRecent(list, { id: `${i % 25}` });
  assert.equal(list.length, MAX_RECENTS);
  assert.equal(list[0].id, '4');
  assert.equal(new Set(list.map((r) => r.id)).size, MAX_RECENTS);
});
