import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildItems, columnsFor, groupEntries, mergeRecents, separatorLabel, splitGroup, splitQuality, toRows, withoutCountry } from '../src/live/catalog.ts';
import type { Channel } from '../src/core/playlist/types.ts';

let n = 0;
const ch = (name: string, group = 'TR | Ulusal', tvgId = ''): Channel => ({ id: `c${n++}`, name, url: `http://h.example/${n}`, logo: '', group, tvgId, tvgName: '' });
const shape = (list: Channel[]) => buildItems(list).map((i) => (i.kind === 'divider' ? `— ${i.label}` : `${i.name}: ${i.variants.map((v) => v.quality ?? '-').join(' ')}`));

test('a trailing quality word is read, and only that', () => {
  assert.deepEqual(splitQuality('TRT 1 FHD'), { base: 'TRT 1', quality: 'FHD' });
  assert.deepEqual(splitQuality('TRT 1 [4K]'), { base: 'TRT 1', quality: '4K' });
  assert.deepEqual(splitQuality('TRT 1 (HD)'), { base: 'TRT 1', quality: 'HD' });
  assert.deepEqual(splitQuality('TRT 1'), { base: 'TRT 1', quality: null });
  assert.deepEqual(splitQuality('HD'), { base: 'HD', quality: null });
  assert.deepEqual(splitQuality('Kanal HD Sinema'), { base: 'Kanal HD Sinema', quality: null });
  assert.deepEqual(splitQuality('Kanal HD FHD'), { base: 'Kanal HD FHD', quality: null });
});

test('variants of one channel share a card and keep their own addresses', () => {
  const list = [ch('TRT 1 HD'), ch('TRT 2 HD'), ch('TRT 1 FHD'), ch('TRT 2 FHD')];
  assert.deepEqual(shape(list), ['TRT 1: HD FHD', 'TRT 2: HD FHD']);
  const urls = buildItems(list).flatMap((i) => (i.kind === 'card' ? i.variants.map((v) => v.channel.url) : []));
  assert.deepEqual([...urls].sort(), list.map((c) => c.url).sort());
});

test('doubtful matches stay separate', () => {
  assert.equal(buildItems([ch('TRT 1'), ch('TRT 1 HD')]).length, 2, 'one has no quality word');
  assert.equal(buildItems([ch('TRT 1 HD'), ch('TRT 1 HD')]).length, 2, 'same word twice');
  assert.equal(buildItems([ch('TRT 1 HD'), ch('TRT 1 FHD', 'DE | TV')]).length, 2, 'different groups');
  assert.equal(buildItems([ch('TRT 1 HD', 'A', 'trt1.tr'), ch('TRT 1 FHD', 'A', 'trt1.de')]).length, 2, 'guide ids disagree');
  assert.equal(buildItems([ch('TRT 1 HD'), ch('TRT 1 HEVC FHD')]).length, 2, 'different name');
  assert.equal(buildItems([ch('TRT 1 HD'), ch('#### YEDEK ####'), ch('TRT 1 FHD')]).length, 3, 'across a divider');
});

test('provider divider rows are recognised, channels with symbols are not', () => {
  assert.equal(separatorLabel('★★★ TR ULUSAL ★★★'), 'TR ULUSAL');
  assert.equal(separatorLabel('##### SPOR #####'), 'SPOR');
  assert.equal(separatorLabel('--- 🇹🇷 HABER ---'), '🇹🇷 HABER');
  assert.equal(separatorLabel('=========='), '');
  for (const name of ['TRT 1', 'A-Haber', '*NSYNC TV', 'M*A*S*H', 'Kanal D | HD', '--- TRT', 'TV8,5']) assert.equal(separatorLabel(name), null, name);
});

test('no channel is lost or duplicated by the layout', () => {
  const list = [ch('★★★ X ★★★'), ch('A HD'), ch('A FHD'), ch('A FHD'), ch('B'), ch('C 4K'), ch('#####')];
  const ids = toRows(buildItems(list), 2).flatMap((r) => (r.kind === 'divider' ? [r.item.channel.id] : r.items.flatMap((i) => i.variants.map((v) => v.channel.id))));
  assert.deepEqual(ids.sort(), list.map((c) => c.id).sort());
});

test('rows break at dividers', () => {
  const rows = toRows(buildItems([ch('A'), ch('#### X ####'), ch('B'), ch('C'), ch('D')]), 2);
  assert.deepEqual(rows.map((r) => (r.kind === 'divider' ? 0 : r.items.length)), [1, 0, 2, 1]);
});

test('columns follow the width', () => {
  assert.deepEqual([520, 1000, 1240, 1500, 2100].map(columnsFor), [1, 2, 2, 3, 4]);
});

test('country codes become Turkish sections, Türkiye first, without changing group ids', () => {
  assert.deepEqual(splitGroup('TR | Ulusal'), { prefix: 'TR', rest: 'Ulusal' });
  const groups = ['Spor', 'DE | Sport', 'UK: News', 'VIP | A', 'TR | Ulusal', 'TUR | Haber', 'VIP | B', 'FR - Cinéma', 'AT ORF', 'TV | Karışık'];
  const out = groupEntries(groups);
  assert.deepEqual(out.map((e) => (e.kind === 'group' ? e.id : `${e.label}: ${e.groups.map((g) => g.id).join(', ')}`)), [
    'Türkiye: TR | Ulusal, TUR | Haber', 'Almanya: DE | Sport', 'Birleşik Krallık: UK: News', 'Fransa: FR - Cinéma', 'Avusturya: AT ORF',
    'Spor', 'VIP: VIP | A, VIP | B', 'TV | Karışık',
  ]);
  assert.deepEqual(out.flatMap((e) => (e.kind === 'group' ? [e.id] : e.groups.map((g) => g.id))).sort(), [...groups].sort());
});

test('pinned categories stay on their own at the top', () => {
  assert.deepEqual(groupEntries(['Spor', 'TR | Ulusal', 'TR | Haber'], ['TR | Haber']).map((e) => (e.kind === 'group' ? e.id : e.label)), ['TR | Haber', 'Türkiye', 'Spor']);
});

test('the country code is left out of a name only inside that country', () => {
  assert.equal(withoutCountry('TR: TRT 1', 'TR | Ulusal'), 'TRT 1');
  assert.equal(withoutCountry('TR: TRT 1', 'DE | TV'), 'TR: TRT 1');
  assert.equal(withoutCountry('TRT 4K', 'TR | Ulusal'), 'TRT 4K');
  assert.equal(withoutCountry('TR: TRT 1', 'Spor'), 'TR: TRT 1');
});

test('a brand that ends in 4K keeps its name', () => {
  assert.deepEqual(splitQuality('TRT 4K'), { base: 'TRT 4K', quality: null });
  assert.deepEqual(splitQuality('TR: TRT 4K'), { base: 'TR: TRT 4K', quality: null });
  assert.deepEqual(splitQuality('TRT 1 4K'), { base: 'TRT 1', quality: '4K' });
});

test('recent variants of one channel share a tile, the last watched first', () => {
  const tiles = mergeRecents([ch('TRT 1 FHD'), ch('Show TV'), ch('TRT 1 HD', 'TR | HD'), ch('TRT 1 Yedek'), ch('TRT 1 HD Mobil')]);
  assert.deepEqual(tiles.map((t) => `${t.name}: ${t.variants.map((v) => v.label).join(', ')}`), ['TRT 1: FHD, HD, Yedek, HD Mobil', 'Show TV: Standart']);
  assert.equal(tiles[0].variants[0].channel.name, 'TRT 1 FHD');
});

test('doubtful recents stay separate', () => {
  assert.equal(mergeRecents([ch('TRT 1 HD'), ch('TRT 2 HD')]).length, 2);
  assert.equal(mergeRecents([ch('TRT 1 HD'), ch('TRT 1 FHD', 'DE | TV')]).length, 2, 'other country');
  assert.equal(mergeRecents([ch('TRT 1 HD', 'A', 'trt1.tr'), ch('TRT 1 FHD', 'A', 'trt1.de')]).length, 2, 'guide ids disagree');
  assert.equal(mergeRecents([ch('TRT 1 HD'), ch('TRT 1 HD')]).length, 2, 'same label twice');
  assert.equal(mergeRecents([ch('TRT 4K'), ch('TRT HD')]).length, 2, 'brand');
});
