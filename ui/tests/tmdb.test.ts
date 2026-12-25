import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, TmdbError } from '../src/core/tmdb/client.ts';
import { pickMatch } from '../src/core/tmdb/match.ts';
import { createTmdbService } from '../src/core/tmdb/service.ts';
import type { MetaStore } from '../src/core/tmdb/cache.ts';
import type { Title } from '../src/core/vod/types.ts';

const film = (id: number, title: string, year: number, popularity = 1) => ({ id, title, release_date: `${year}-01-01`, popularity });

test('only a confident result is accepted', () => {
  const results = [film(1, 'Another', 2000, 99), film(2, 'Liman', 1980), film(3, 'Liman', 2001)];
  assert.equal(pickMatch('movie', 'Liman', 2001, results)?.id, 3);
  assert.equal(pickMatch('movie', 'Liman', 2010, results), null, 'wrong year');
  assert.equal(pickMatch('movie', 'Liman', 0, results), null, 'two films of the same name');
  assert.equal(pickMatch('movie', 'Liman', 0, [film(2, 'Liman', 1980, 50), film(3, 'Liman', 2001, 2)])?.id, 2);
  assert.equal(pickMatch('movie', 'Limanda', 2001, results), null);
  assert.equal(pickMatch('movie', 'The Port', 2001, [{ ...film(4, 'Liman', 2001), original_title: 'The Port' }])?.id, 4);
});

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

test('errors are classified and never carry the key', async () => {
  const key = 'SECRETKEY123';
  for (const [status, kind] of [[401, 'auth'], [429, 'limit'], [404, 'missing'], [500, 'network']] as const) {
    const client = createClient({ key: () => key, gapMs: 0, fetch: async () => reply({}, status) });
    await assert.rejects(client.get('/x'), (e: TmdbError) => e.kind === kind && !e.message.includes(key));
  }
  const offline = createClient({ key: () => key, gapMs: 0, fetch: async () => { throw new Error(`failed ${key}`); } });
  await assert.rejects(offline.get('/x'), (e: TmdbError) => e.kind === 'network' && !e.message.includes(key));
  await assert.rejects(createClient({ key: () => '' }).get('/x'), (e: TmdbError) => e.kind === 'auth');
});

test('a rejected key is not sent again; a token goes in the header', async () => {
  let calls = 0;
  const bad = createClient({ key: () => 'bad', gapMs: 0, fetch: async () => (calls++, reply({}, 401)) });
  await assert.rejects(bad.get('/a'));
  await assert.rejects(bad.get('/b'));
  assert.equal(calls, 1);

  const seen: [string, Record<string, string>][] = [];
  const token = createClient({ key: () => 'eyJabc', gapMs: 0, fetch: async (url, init) => (seen.push([String(url), init!.headers as Record<string, string>]), reply({})) });
  await token.get('/c', { query: 'Liman' });
  assert.ok(!seen[0][0].includes('eyJ'));
  assert.equal(seen[0][1].authorization, 'Bearer eyJabc');
});

const cache = (): MetaStore => {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => (map.get(k) as T) ?? null,
    set: async (k, v) => void map.set(k, v),
    clear: async () => map.clear(),
  };
};

test('matches are cached, only names are sent, a manual correction wins and survives', async () => {
  const urls: string[] = [];
  const client = createClient({ key: () => 'k', gapMs: 0, fetch: async (url) => (urls.push(String(url)), reply({ results: [film(7, 'Liman', 2001)] })) });
  const stored = new Map<string, string>();
  const store = { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v) };
  const shared = cache();
  const title: Title = { id: 'm1', kind: 'movie', name: 'Liman', year: 2001, group: 'Film', logo: 'http://provider/secret.jpg', tags: '', added: 0, chunk: 0 };
  const service = createTmdbService(client, shared, store);
  assert.equal(service.known(title), undefined);
  const [a, b] = await Promise.all([service.find(title), service.find(title)]);
  assert.equal(a?.tmdbId, 7);
  assert.equal(b?.tmdbId, 7);
  assert.equal(urls.length, 1);
  assert.ok(!urls[0].includes('provider'));
  assert.equal((await createTmdbService(client, shared, store).find(title))?.tmdbId, 7);
  assert.equal(urls.length, 1, 'served from the cache');

  service.correct(title, null);
  assert.equal(await service.find(title), null);
  assert.equal(createTmdbService(client, cache(), store).known(title), null);
});
