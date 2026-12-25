import test from 'node:test';
import assert from 'node:assert/strict';
import { loadXtream, normaliseServer, parseXtreamUrl, xtreamAddress } from '../src/core/playlist/xtream.ts';
import { PlaylistError } from '../src/core/playlist/loadPlaylist.ts';

const CREDS = { origin: 'http://panel.test:8080', user: 'u1', pass: 'p w&d' };

test('reads server, user and password from a get.php address', () => {
  const c = parseXtreamUrl('http://panel.test:8080/get.php?username=u1&password=p%20w%26d&type=m3u_plus&output=ts');
  assert.deepEqual(c, CREDS);
});

test('reads credentials from a stream address and refuses plain M3U files', () => {
  assert.deepEqual(parseXtreamUrl('http://panel.test/live/u1/pw/123.ts'), { origin: 'http://panel.test', user: 'u1', pass: 'pw' });
  assert.equal(parseXtreamUrl('http://panel.test/list.m3u'), null);
  assert.equal(parseXtreamUrl('not an address'), null);
  assert.equal(parseXtreamUrl('ftp://panel.test/get.php?username=a&password=b'), null);
});

test('stored address round-trips with special characters', () => {
  assert.deepEqual(parseXtreamUrl(xtreamAddress(CREDS)), CREDS);
});

test('server field accepts host:port with or without a scheme', () => {
  assert.equal(normaliseServer('panel.test:8080'), 'http://panel.test:8080');
  assert.equal(normaliseServer(' https://panel.test/ '), 'https://panel.test');
  assert.equal(normaliseServer(''), null);
});

function api(routes: Record<string, unknown>, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const action = url.searchParams.get('action') ?? 'auth';
    calls.push(action);
    const body = routes[action];
    if (typeof body === 'number') return new Response('x', { status: body, headers: { server: 'cloudflare' } });
    return new Response(JSON.stringify(body ?? []), { status: 200 });
  }) as typeof fetch;
}

const GOOD = {
  get_live_categories: [{ category_id: '5', category_name: 'Spor' }],
  get_live_streams: [{ name: 'Kanal 1', stream_id: 11, stream_icon: 'http://i/x.png', epg_channel_id: 'k1', category_id: '5' }],
  get_vod_categories: [{ category_id: '9', category_name: 'Aksiyon' }],
  get_vod_streams: [{ name: 'Film "A"', stream_id: 7, container_extension: 'mkv', category_id: '9' }],
};

test('builds channels and films from the API', async () => {
  const seen: string[] = [];
  const calls: string[] = [];
  const { playlist, note } = await loadXtream(CREDS, (e) => seen.push(`${e.kind}:${e.name}:${e.url}`), 5000, api(GOOD, calls));
  assert.equal(playlist.channels.length, 1);
  assert.equal(playlist.channels[0].group, 'Spor');
  assert.equal(playlist.channels[0].url, 'http://panel.test:8080/live/u1/p%20w%26d/11.ts');
  assert.equal(playlist.channels[0].tvgId, 'k1');
  assert.deepEqual(seen, ["movie:Film 'A':http://panel.test:8080/movie/u1/p%20w%26d/7.mkv"]);
  assert.equal(calls.length, 4);
});

test('a failing film list keeps the channels and says so', async () => {
  const { playlist, note } = await loadXtream(CREDS, undefined, 5000, api({ ...GOOD, get_vod_categories: 503 }));
  assert.equal(playlist.channels.length, 1);
  assert.match(note, /Filmler yüklenemedi.*HTTP 503/);
});

test('HTTP errors carry the status', async () => {
  await assert.rejects(loadXtream(CREDS, undefined, 5000, api({ get_live_categories: 520 })), (e: PlaylistError) => {
    assert.equal(e.status, 520);
    assert.match(e.message, /HTTP 520/);
    assert.ok(!e.message.includes('p%20w'));
    return true;
  });
});

test('rejected credentials and non-JSON answers are named', async () => {
  const denied = api({ get_live_categories: { user_info: { auth: 0 } } });
  await assert.rejects(loadXtream(CREDS, undefined, 5000, denied), /reddetti/);
  const html = (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(loadXtream(CREDS, undefined, 5000, html), /JSON yerine/);
});

test('an empty account is an error, not an empty list', async () => {
  await assert.rejects(loadXtream(CREDS, undefined, 5000, api({})), /boş liste/);
});

test('network failure message never holds the address', async () => {
  const down = (async () => {
    throw new TypeError('Failed to fetch http://panel.test:8080/player_api.php?username=u1&password=x');
  }) as unknown as typeof fetch;
  await assert.rejects(loadXtream(CREDS, undefined, 5000, down), (e: Error) => !/panel\.test|u1|password/.test(e.message));
});

test('series episodes are read from get_series_info and sorted', async () => {
  const { loadSeriesEpisodes } = await import('../src/core/playlist/xtream.ts');
  const body = { episodes: { '2': [{ id: '9', episode_num: 1, season: 2, title: 'B', container_extension: 'mkv' }], '1': [{ id: '7', episode_num: 2, season: 1, title: 'A2', container_extension: 'mp4' }, { id: '6', episode_num: 1, season: 1, title: 'A1' }] } };
  const fake = (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
  const eps = await loadSeriesEpisodes({ origin: 'http://h', user: 'u', pass: 'p' }, '5', fake);
  assert.deepEqual(eps.map((e) => [e.season, e.episode, e.versions[0].url]), [[1, 1, 'http://h/series/u/p/6.mp4'], [1, 2, 'http://h/series/u/p/7.mp4'], [2, 1, 'http://h/series/u/p/9.mkv']]);
});

test('secrets leave the stored state and come back', async () => {
  (globalThis as any).window = { fetch: () => {} };
  const { splitSecrets, joinSecrets } = await import('../src/native.ts');
  const state = JSON.stringify({ version: 2, tmdbKey: 'KEY123', profiles: [{ id: 'a', name: 'Ev', url: 'http://h/get.php?username=u&password=sırlı', epgUrl: 'http://h/x?token=zz' }] });
  const { open, secrets } = splitSecrets(state);
  for (const s of ['KEY123', 'sırlı', 'token=zz']) assert.ok(!open.includes(s));
  assert.equal(joinSecrets(open, secrets), state);
});
