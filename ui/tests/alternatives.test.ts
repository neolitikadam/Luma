import { test } from 'node:test';
import assert from 'node:assert/strict';
import { versionsOf, nameWords, qualityTag } from '../src/core/playlist/alternatives.ts';
import type { Channel } from '../src/core/playlist/types.ts';

const ch = (id: string, name: string, tvgId = ''): Channel => ({ id, name, url: `http://h/${id}`, logo: '', group: '', tvgId, tvgName: '' });
const all = [
  ch('1', 'TR: beIN SPORTS 1 FHD'), ch('2', 'TR: beIN SPORTS 1 HD'), ch('3', 'TR: beIN SPORTS 1 4K'),
  ch('4', 'TR: beIN SPORTS 2 HD'), ch('5', 'DE: beIN SPORTS 1 HD'), ch('6', 'TR: beIN SPORTS 1 ENGLISH'),
  ch('7', 'TR: beIN SPORTS MAX 1 HD'), ch('8', 'TR: bein sports 1 sd'),
  ch('9', 'Show TV HD', 'show.tr'), ch('10', 'Show TV FHD', 'other.id'), ch('11', 'Show TV', 'show.tr'),
];

test('same channel in other quality tags is offered', () => {
  const ids = versionsOf(all[0], all).map((v) => v.channel.id).sort();
  assert.deepEqual(ids, ['2', '3', '8']);
});

test('other number, country, language, feed or tvg-id is never offered', () => {
  const ids = versionsOf(all[0], all).map((v) => v.channel.id);
  for (const bad of ['4', '5', '6', '7']) assert.ok(!ids.includes(bad), bad);
  assert.deepEqual(versionsOf(all[8], all).map((v) => v.channel.id), ['11'], 'different tvg-id left out');
});

test('tags are labels only and names stay comparable', () => {
  assert.deepEqual(nameWords('TR | beIN Sports 1 [FHD]'), ['tr', 'bein', 'sports', '1']);
  assert.equal(qualityTag('Show TV 4K'), '4K');
  assert.equal(qualityTag('SHDOW'), null);
  assert.deepEqual(versionsOf(ch('x', 'HD'), [ch('y', 'SD')]), []);
});
