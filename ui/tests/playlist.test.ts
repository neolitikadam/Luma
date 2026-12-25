import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseM3u, NO_GROUP } from '../src/core/playlist/parseM3u.ts';
import { loadPlaylist, PlaylistError } from '../src/core/playlist/loadPlaylist.ts';
import { ALL, categories, createSearch, inCategory, step, toggle } from '../src/core/playlist/library.ts';

const SAMPLE = `﻿#EXTM3U url-tvg="http://epg.example.com/guide.xml"\r
#EXTINF:-1 tvg-id="trt1.tr" tvg-name="TRT 1 HD" tvg-logo="http://img.example.com/1.png" group-title="Ulusal",TRT 1 HD\r
http://tv.example.com/live/u/p/1.ts\r
#EXTINF:-1 tvg-id="s" group-title="Spor, Belgesel",Şampiyon İzle, Çğ\r
#EXTVLCOPT:http-user-agent=x\r
http://tv.example.com/live/u/p/2.m3u8\r
#EXTINF:-1,Grupsuz\r
#EXTGRP:Müzik\r
http://tv.example.com/u/p/3\r
#EXTINF:-1 group-title="VOD Filmler",Bir Film\r
http://tv.example.com/movie/u/p/4.mkv\r
#EXTINF:-1 group-title="Diziler",Dizi S01E02\r
http://tv.example.com/series/u/p/5.mp4\r
#EXTINF:-1,Geçersiz\r
rtmp://tv.example.com/x\r
#EXTINF:-1,Son\r
http://tv.example.com/u/p/6`;

test('parses attributes, Turkish text, EXTGRP and separates VOD', async () => {
  const p = await parseM3u(SAMPLE);
  assert.equal(p.epgUrl, 'http://epg.example.com/guide.xml');
  assert.deepEqual(p.channels.map((c) => c.name), ['TRT 1 HD', 'Şampiyon İzle, Çğ', 'Grupsuz', 'Son']);
  assert.deepEqual(p.channels.map((c) => c.group), ['Ulusal', 'Spor, Belgesel', 'Müzik', NO_GROUP]);
  assert.equal(p.channels[0].tvgId, 'trt1.tr');
  assert.equal(p.channels[0].tvgName, 'TRT 1 HD');
  assert.equal(p.channels[0].logo, 'http://img.example.com/1.png');
  assert.equal(p.skippedVod, 2);
});

test('ids survive a changed stream address and stay unique', async () => {
  const line = '#EXTINF:-1 group-title="A",Kanal\n';
  const a = await parseM3u(`${line}http://a.example.com/1\n${line}http://a.example.com/2`);
  const b = await parseM3u(`${line}http://b.example.com/token9\n${line}http://b.example.com/8`);
  assert.deepEqual(a.channels.map((c) => c.id), b.channels.map((c) => c.id));
  assert.equal(new Set(a.channels.map((c) => c.id)).size, 2);
});

test('categories, category filter, favorites and zapping', async () => {
  const { channels } = await parseM3u(SAMPLE);
  assert.deepEqual(categories(channels), [ALL, 'Ulusal', 'Spor, Belgesel', 'Müzik', NO_GROUP]);
  assert.equal(inCategory(channels, 'Müzik').length, 1);
  assert.equal(inCategory(channels, ALL).length, 4);
  assert.deepEqual(toggle(toggle([], 'a'), 'b'), ['a', 'b']);
  assert.deepEqual(toggle(['a', 'b'], 'a'), ['b']);
  assert.equal(step(channels, channels[3].id, 1), channels[0]);
  assert.equal(step(channels, channels[0].id, -1), channels[3]);
  assert.equal(step([], 'x', 1), undefined);
});

test('search ignores case and Turkish letter differences', async () => {
  const { channels } = await parseM3u(SAMPLE);
  const search = createSearch(channels);
  assert.equal(search('sampiyon izle')[0].name, 'Şampiyon İzle, Çğ');
  assert.equal(search('İZLE ŞAMPİYON').length, 1);
  assert.equal(search('trt').length, 1);
  assert.equal(search('  ').length, 0);
});

test('large list: parses without blocking the event loop for long', async () => {
  let text = '#EXTM3U\n';
  for (let i = 0; i < 60000; i++) {
    text += `#EXTINF:-1 tvg-id="c${i}" tvg-logo="http://img.example.com/${i}.png" group-title="Grup ${i % 120}",Kanal ${i}\nhttp://tv.example.com/live/u/p/${i}.ts\n`;
  }
  let ticks = 0;
  const timer = setInterval(() => ticks++, 0);
  const started = Date.now();
  const p = await parseM3u(text);
  clearInterval(timer);
  assert.equal(p.channels.length, 60000);
  assert.equal(categories(p.channels).length, 121);
  assert.ok(ticks >= 5, `expected the loop to yield, got ${ticks}`);
  assert.ok(Date.now() - started < 8000);
  assert.equal(createSearch(p.channels)('kanal 59999').length, 1);
});

test('load errors never contain the address', async () => {
  const secret = 'http://user:SECRET@host.invalid/get.php?password=SECRET';
  const original = globalThis.fetch;
  try {
    for (const fake of [
      async () => { throw new TypeError(`fetch failed ${secret}`); },
      async () => new Response('nope', { status: 403 }),
      async () => new Response('<html></html>'),
    ]) {
      globalThis.fetch = fake as typeof fetch;
      await assert.rejects(loadPlaylist(secret), (e: Error) => e instanceof PlaylistError && !e.message.includes('SECRET'));
    }
  } finally {
    globalThis.fetch = original;
  }
});

import { describeStatus, bodyText } from '../src/core/playlist/loadPlaylist.ts';
import { gzipSync } from 'node:zlib';

const M3U = '#EXTM3U\n#EXTINF:-1 group-title="A",Kanal 1\nhttp://h.test/1\n';
const reply = (status: number, body: BodyInit = '', type = 'audio/x-mpegurl') => new Response(body, { status, headers: { 'content-type': type } });

test('the status is named, the address hidden, and nothing is retried', async () => {
  for (const status of [403, 404, 429, 502]) {
    let calls = 0;
    const fetcher = (async () => (calls++, reply(status))) as typeof fetch;
    await assert.rejects(loadPlaylist('http://secret.test/get?u=a&p=b', undefined, 1000, fetcher), (e: Error) => {
      assert.ok(e instanceof PlaylistError && e.message.includes(String(status)) && !/secret|u=a/.test(e.message));
      return true;
    });
    assert.equal(calls, 1);
  }
  assert.match(describeStatus(520, { server: 'cloudflare', ms: 263 }), /HTTP 520 · cloudflare · 0,3 sn.*Cloudflare/);
  assert.match(describeStatus(503), /HTTP 503/);
  assert.doesNotMatch(describeStatus(200, { server: 'http://x.test/a?b' }), /x\.test/);
});

test('gzip list, credentials in the address, html and empty answers', async () => {
  assert.equal(await bodyText(new Response(gzipSync(M3U))), M3U);
  const gz = (async () => reply(200, gzipSync(M3U), 'application/octet-stream')) as typeof fetch;
  assert.equal((await loadPlaylist('http://p.test/x', undefined, 1000, gz)).channels.length, 1);
  await assert.rejects(loadPlaylist('http://user:pw@p.test/x', undefined, 1000, gz), /kullanıcı adı/);
  const html = (async () => reply(200, '<html>x</html>', 'text/html')) as typeof fetch;
  await assert.rejects(loadPlaylist('http://p.test/x', undefined, 1000, html), /web sayfası/);
  const empty = (async () => reply(200, '#EXTM3U\n')) as typeof fetch;
  await assert.rejects(loadPlaylist('http://p.test/x', undefined, 1000, empty), /boş/);
});
