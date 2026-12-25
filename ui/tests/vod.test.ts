import test from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../src/core/playlist/classify.ts';
import { parseM3u } from '../src/core/playlist/parseM3u.ts';
import { cleanTitle, parseEpisode, titleKey } from '../src/core/vod/titles.ts';
import { createVodBuilder, titleId, type VodEntry } from '../src/core/vod/builder.ts';
import { applyFilter, buildCatalog, createTitleSearch, matchPopular, newTitles, NO_FILTER, topGroups } from '../src/core/vod/catalog.ts';
import type { Episode, Title } from '../src/core/vod/types.ts';
import { continueIds, episodeKey, loadWatch, MAX_WATCH, nextEpisode, progress, record, resumeAt, saveProgress, setDone } from '../src/core/storage/watch.ts';
import { loadState } from '../src/core/storage/state.ts';

const memory = () => {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
};

test('classification uses the path, the file and the group, never the group alone', () => {
  assert.equal(classify('http://h/live/u/p/1.ts', 'Film Kanalı', 'Sinema Filmleri'), 'live');
  assert.equal(classify('http://h/movie/u/p/1.mkv', 'Ad', ''), 'movie');
  assert.equal(classify('http://h/series/u/p/1.mp4', 'Ad S01E01', ''), 'series');
  assert.equal(classify('http://h/u/p/1.mp4', 'Ad 1x02', ''), 'series');
  assert.equal(classify('http://h/u/p/1.mp4', 'Ad', 'Diziler'), 'movie');
  assert.equal(classify('http://h/u/p/1', 'Sinema TV', 'Sinema Filmleri'), 'live');
  assert.equal(classify('http://h/u/p/1.ts', 'Dizi S01E01', 'Yerli Diziler'), 'series');
});

test('titles lose provider tags and keep them apart', () => {
  assert.deepEqual(cleanTitle('TR - Kuzey Işığı (2019) 1080p [TR DUBLAJ]'), {
    title: 'Kuzey Işığı', year: 2019, tags: ['TR', 'TR DUBLAJ', '1080P'],
  });
  assert.deepEqual(cleanTitle('|EN| Deep Water 2021 4K HDR').title, 'Deep Water');
  assert.equal(cleanTitle('1917 (2019)').title, '1917');
  assert.equal(cleanTitle('1917').title, '1917');
  assert.equal(cleanTitle('En Uzun Gece').title, 'En Uzun Gece');
  assert.equal(cleanTitle('Kara (Uzun Kurgu)').title, 'Kara (Uzun Kurgu)');
  assert.equal(titleKey('IŞIK & Gölge!'), titleKey('ışık ve gölge'));
});

test('season and episode notations', () => {
  for (const name of ['Fener S02E05', 'Fener - s02 e05', 'Fener 2x05', 'Fener 2. Sezon 5. Bölüm']) {
    const e = parseEpisode(name);
    assert.deepEqual([e?.series, e?.season, e?.episode], ['Fener', 2, 5], name);
  }
  assert.equal(parseEpisode('Ocean 11'), null);
});

const entry = (name: string, url: string, kind: 'movie' | 'series' = 'movie', group = 'Film'): VodEntry => ({ name, url, kind, group, logo: '' });

test('versions of one film and episodes of one series are grouped, different years are not', () => {
  const b = createVodBuilder();
  b.add(entry('Liman (2001) 1080p', 'http://h/a.mp4'));
  b.add(entry('TR - Liman (2001) 4K', 'http://h/b.mkv'));
  b.add(entry('Liman (2001) 4K', 'http://h/b.mkv'));
  b.add(entry('Liman (2020)', 'http://h/c.mp4'));
  b.add(entry('Harita S01E02', 'http://h/e2.mp4', 'series'));
  b.add(entry('Harita S01E01 FHD', 'http://h/e1.mp4', 'series'));
  b.add(entry('Harita S01E01 4K', 'http://h/e1b.mp4', 'series'));
  const { titles, chunks } = b.result();
  assert.equal(titles.length, 3);
  const film = titles.find((t) => t.year === 2001)!;
  assert.equal(film.id, titleId('movie', 'Liman', 2001));
  assert.equal(chunks[film.chunk][film.id].versions.length, 2);
  const series = titles.find((t) => t.kind === 'series')!;
  const episodes = chunks[series.chunk][series.id].episodes;
  assert.deepEqual(episodes.map((e) => [e.episode, e.versions.length]), [[1, 2], [2, 1]]);
});

test('a playlist with films hands them to the library and keeps live channels', async () => {
  const seen: VodEntry[] = [];
  const list = await parseM3u(
    '#EXTM3U\n#EXTINF:-1 group-title="Ulusal",Kanal\nhttp://h/live/1.ts\n#EXTINF:-1 group-title="Film" tvg-logo="http://h/p.jpg",Ad (2000)\nhttp://h/movie/1.mp4\n',
    (e) => seen.push(e),
  );
  assert.equal(list.channels.length, 1);
  assert.equal(list.skippedVod, 1);
  assert.deepEqual(seen.map((e) => [e.name, e.kind, e.logo]), [['Ad (2000)', 'movie', 'http://h/p.jpg']]);
});

const title = (name: string, year: number, patch: Partial<Title> = {}): Title => ({
  id: titleId('movie', name, year), kind: 'movie', name, year, group: 'Film', logo: '', tags: '', added: 0, chunk: 0, ...patch,
});

test('catalogue filters, popularity, rows and search', () => {
  const list = [title('Çınar', 2001, { tags: '4K' }), title('Arı', 2010, { group: 'Aile', added: 5 }), title('Bulut', 2005)];
  assert.deepEqual(applyFilter([...list], NO_FILTER).map((t) => t.name), ['Arı', 'Bulut', 'Çınar']);
  assert.deepEqual(applyFilter([...list], { ...NO_FILTER, quality: '4K' }).map((t) => t.name), ['Çınar']);
  assert.deepEqual(applyFilter([...list], { ...NO_FILTER, sort: 'year' }).map((t) => t.year), [2010, 2005, 2001]);
  assert.deepEqual(newTitles(list).map((t) => t.name), ['Arı']);
  assert.equal(topGroups(list, 5, ['Aile']).length, 1);
  assert.deepEqual(matchPopular(list, [{ title: 'Bulut', original: 'Cloud', year: 2005 }, { title: 'Çınar', original: '', year: 1980 }]).map((t) => t.name), ['Bulut']);
  assert.deepEqual(createTitleSearch(list)('cinar').map((t) => t.name), ['Çınar']);
  assert.deepEqual(createTitleSearch(list, (t) => (t.name === 'Arı' ? 'The Bee' : ''))('bee').map((t) => t.name), ['Arı']);
  assert.equal(buildCatalog(null).movies.length, 0);
});

test('large library builds and searches quickly', () => {
  const b = createVodBuilder();
  const started = Date.now();
  for (let i = 0; i < 30000; i++) b.add(entry(`Film ${i} (2000) 1080p`, `http://h/${i}.mp4`));
  const { titles, chunks } = b.result();
  assert.equal(titles.length, 30000);
  assert.equal(chunks.length, 75);
  const search = createTitleSearch(titles);
  assert.equal(search('film 29999').length, 1);
  assert.ok(Date.now() - started < 8000);
});

test('watch positions: resume, completion, continue list and next episode', () => {
  let map = record({}, 'a', 10, 1000, 1);
  assert.deepEqual(map, {}, 'a short look is not kept');
  map = record(map, 'a', 300, 1000, 2);
  assert.equal(resumeAt(map.a), 300);
  assert.equal(progress(map.a), 0.3);
  map = record(map, episodeKey('s', 1, 1), 990, 1000, 3);
  map = record(map, 'b', 990, 1000, 4);
  assert.deepEqual(continueIds(map), ['s', 'a'], 'a finished film leaves, a finished episode keeps the series');
  assert.equal(resumeAt(map.b), 0);

  const episodes = [1, 2, 3].map((n) => ({ season: 1, episode: n, title: '', logo: '', versions: [] }) as Episode);
  assert.equal(nextEpisode('s', episodes, map)?.episode, 2);
  assert.equal(nextEpisode('s', episodes, record(map, episodeKey('s', 1, 2), 500, 1000, 5))?.episode, 2);
  assert.equal(nextEpisode('s', episodes, {})?.episode, 1);
});

test('watch history is kept per list, marked by hand and bounded', () => {
  const store = memory();
  saveProgress(store, 'one', 'a', 100, 1000);
  assert.equal(loadWatch(store, 'one').a.position, 100);
  assert.deepEqual(loadWatch(store, 'two'), {});
  assert.equal(setDone(store, 'one', ['a'], true).a.done, true);
  assert.equal(setDone(store, 'one', ['a'], false).a, undefined);
  setDone(store, 'one', Array.from({ length: MAX_WATCH + 10 }, (_, i) => `t${i}`), true);
  assert.equal(Object.keys(loadWatch(store, 'one')).length, MAX_WATCH);
});

test('a 0.2 state gains the new fields without losing anything', () => {
  const store = memory();
  store.setItem('luma.v2', JSON.stringify({ version: 2, activeId: 'default', playback: 'stability', introSound: false, profiles: [{ id: 'default', name: 'Ev', url: 'http://h/list', favorites: ['x'] }] }));
  const s = loadState(store);
  assert.equal(s.playback, 'stability');
  assert.equal(s.introSound, false);
  assert.deepEqual(s.profiles[0].favorites, ['x']);
  assert.deepEqual(s.profiles[0].myList, []);
  assert.equal(s.tmdbKey, '');
  assert.equal(s.subtitles.size, 'm');
});
