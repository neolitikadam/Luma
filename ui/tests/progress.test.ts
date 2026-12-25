import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPlaylist } from '../src/core/playlist/loadPlaylist.ts';
import { loadXtream } from '../src/core/playlist/xtream.ts';
import type { LoadProgress } from '../src/core/playlist/progress.ts';

const list = '#EXTM3U\n#EXTINF:-1 group-title="A",Bir\nhttp://h.example/live/1.ts\n#EXTINF:-1 group-title="A",İki\nhttp://h.example/live/2.ts\n';
const chunked = (headers: Record<string, string>) => (async () => {
  const bytes = new TextEncoder().encode(list);
  const body = new ReadableStream({
    start(c) {
      c.enqueue(bytes.slice(0, 40));
      c.enqueue(bytes.slice(40));
      c.close();
    },
  });
  return new Response(body, { headers });
}) as unknown as typeof fetch;

test('an M3U load goes through connect, download and processing', async () => {
  const seen: LoadProgress[] = [];
  const size = String(new TextEncoder().encode(list).length);
  const playlist = await loadPlaylist('http://h.example/a.m3u', undefined, 1000, chunked({ 'x-luma-length': size }), (p) => seen.push(p));
  assert.equal(playlist.channels.length, 2);
  assert.deepEqual([...new Set(seen.map((p) => p.stage))], ['connect', 'download', 'process']);
  assert.equal(seen.filter((p) => p.stage === 'download').at(-1)?.ratio, 1);
});

test('no ratio is invented when the size is unknown', async () => {
  const seen: LoadProgress[] = [];
  await loadPlaylist('http://h.example/a.m3u', undefined, 1000, chunked({}), (p) => seen.push(p));
  assert.ok(seen.filter((p) => p.stage === 'download').every((p) => p.ratio === undefined));
  assert.ok(seen.some((p) => p.stage === 'download' && p.detail?.endsWith('MB')));
});

test('Xtream reports which request it is on', async () => {
  const seen: LoadProgress[] = [];
  const fetcher = (async (input: string) => {
    const action = new URL(input).searchParams.get('action');
    return new Response(JSON.stringify(action === 'get_live_streams' ? [{ stream_id: 1, name: 'A', category_id: '1' }] : []));
  }) as unknown as typeof fetch;
  await loadXtream({ origin: 'http://h.example', user: 'u', pass: 'p' }, undefined, 1000, fetcher, () => {}, (p) => seen.push(p));
  assert.equal(seen[0].stage, 'connect');
  const downloads = seen.filter((p) => p.stage === 'download');
  assert.ok(downloads.some((p) => p.detail === 'Kanallar' && p.ratio === 1 / 6));
  assert.ok(downloads.some((p) => p.detail === 'Diziler'));
  assert.equal(seen.at(-1)?.stage, 'process');
});
