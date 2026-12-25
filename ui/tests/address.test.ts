import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseListAddress, tidy } from '../src/core/playlist/address.ts';
import { loadXtream } from '../src/core/playlist/xtream.ts';
import { loadPlaylist } from '../src/core/playlist/loadPlaylist.ts';
import { NetError } from '../src/core/playlist/netError.ts';

test('pasted addresses are accepted as the user meant them', () => {
  const want = 'http://host.example:8080/get.php?username=u&password=p';
  for (const given of [want, `  ${want} `, `‎${want}`, `﻿${want}​`, `<${want}>`, `"${want}"`, 'host.example:8080/get.php?username=u&password=p']) {
    assert.equal(normaliseListAddress(given), want);
  }
  assert.equal(normaliseListAddress('127.0.0.1:18931/a.m3u'), 'http://127.0.0.1:18931/a.m3u');
  assert.equal(normaliseListAddress('https://host.example/a.m3u'), 'https://host.example/a.m3u');
});

test('what is not an address is still refused', () => {
  for (const given of ['', 'merhaba', 'merhaba dünya', 'ftp://host.example/a.m3u', 'file:///etc/passwd', 'http://', 'javascript:alert(1)']) {
    assert.equal(normaliseListAddress(given), null, given);
  }
});

test('credentials lose spaces and invisible characters only', () => {
  assert.equal(tidy(' test​ '), 'test');
  assert.equal(tidy('a b+c'), 'a b+c');
});

test('a network failure names its cause and nothing from the address', async () => {
  const address = 'http://private.example/get.php?username=someone&password=hunter2';
  for (const [code, text] of [[-1003, /DNS/], [-1004, /bağlantıyı reddetti/], [-1001, /zaman aşımı/], [-1202, /sertifika/]] as const) {
    const fail = (async () => { throw new NetError(code); }) as unknown as typeof fetch;
    await assert.rejects(loadPlaylist(address, undefined, 1000, fail), (e: Error) => text.test(e.message) && !/private|someone|hunter2/.test(e.message));
  }
});

test('a series list that fails does not fail the source', async () => {
  const fetcher = (async (input: string) => {
    const action = new URL(input).searchParams.get('action');
    if (action?.startsWith('get_series')) throw new NetError(-1001);
    const rows = action === 'get_live_streams' ? [{ stream_id: 1, name: 'A', category_id: '1' }] : [];
    return new Response(JSON.stringify(rows));
  }) as unknown as typeof fetch;
  const result = await loadXtream({ origin: 'http://h.example', user: 'u', pass: 'p' }, undefined, 1000, fetcher, () => {});
  assert.equal(result.playlist.channels.length, 1);
  assert.match(result.note, /Diziler yüklenemedi/);
});
