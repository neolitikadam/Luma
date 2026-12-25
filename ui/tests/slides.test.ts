import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchTrending, type Trending } from '../src/screens/slides.ts';
import type { Title } from '../src/core/vod/types.ts';

const film = (id: string, name: string, year: number) => ({ id, kind: 'movie', name, year, group: '', logo: '', added: 0, tags: '', chunk: 0 }) as unknown as Title;
const tr = (id: number, title: string, year: number, original = title): Trending => ({ id, title, original, year, overview: '', rating: 7, poster: '', backdrop: '/b.jpg' });
const ids = (...a: Parameters<typeof matchTrending>) => matchTrending(...a).map((p) => p.title.id);

test('name and year must both agree', () => {
  const movies = [film('a', 'Dune', 1984), film('b', 'Dune', 2021), film('c', 'Heat', 0)];
  assert.deepEqual(ids(movies, [tr(1, 'Dune', 2021), tr(2, 'Heat', 1995)], {}, 5), ['b']);
});

test('the original name is accepted, the order is TMDB’s and the limit holds', () => {
  const movies = [film('a', 'Başlangıç', 2010), film('b', 'The Matrix', 1999), film('c', 'Heat', 1995)];
  assert.deepEqual(ids(movies, [tr(1, 'Matrix', 1999, 'The Matrix'), tr(2, 'Başlangıç', 2010), tr(3, 'Heat', 1995)], {}, 2), ['b', 'a']);
});

test('a known TMDB id wins over the name, and a film tied elsewhere is left out', () => {
  const movies = [film('a', 'Baska Ad', 2024), film('b', 'Heat', 1995)];
  assert.deepEqual(ids(movies, [tr(9, 'Something', 2024)], { a: 'movie:9' }, 5), ['a']);
  assert.deepEqual(ids(movies, [tr(2, 'Heat', 1995)], { b: 'movie:777' }, 5), []);
});

test('a film without a wide picture is not a slide', () => {
  assert.deepEqual(ids([film('b', 'Heat', 1995)], [{ ...tr(2, 'Heat', 1995), backdrop: '' }], {}, 5), []);
});
