import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { clock, createXmltvReader, matchName, nowNext, parseTime, programmesFor } from '../src/core/epg/xmltv.ts';
import { EpgError, loadGuide, providerGuideUrl } from '../src/core/epg/load.ts';
import { parseVariants } from '../src/core/player/manifest.ts';

const NOW = Date.UTC(2026, 11, 13, 18, 30);
const channels = [
  { id: 'a', name: 'TRT 1 FHD', tvgId: 'trt1.tr', tvgName: '' },
  { id: 'b', name: 'TR: Şampiyon Spor HD', tvgId: '', tvgName: '' },
  { id: 'c', name: 'Rehbersiz', tvgId: '', tvgName: '' },
];
const XML = `<?xml version="1.0" encoding="UTF-8"?><tv>
<channel id="TRT1.tr"><display-name>TRT 1</display-name></channel>
<channel id="sp"><display-name>Sampiyon Spor</display-name></channel>
<programme start="20261213210000 +0300" stop="20261213220000 +0300" channel="TRT1.tr"><title lang="tr">Haber &amp; Gündem</title></programme>
<programme start="20261213220000 +0300" stop="20261213230000 +0300" channel="TRT1.tr"><title><![CDATA[Dizi: "Gece"]]></title><desc>x</desc></programme>
<programme start="20261213180000 +0000" stop="20261213200000 +0000" channel="sp"><title>Maç</title></programme>
<programme start="20261201000000 +0000" stop="20261201010000 +0000" channel="sp"><title>Eski</title></programme>
<programme start="20261213180000 +0000" stop="20261213200000 +0000" channel="other"><title>Başka</title></programme>
</tv>`;

test('XMLTV offsets and Turkish clock', () => {
  assert.equal(parseTime('20261213210000 +0300'), Date.UTC(2026, 11, 13, 18, 0));
  assert.equal(parseTime('20261213180000'), Date.UTC(2026, 11, 13, 18, 0));
  assert.equal(parseTime('20261213120000 -0530'), Date.UTC(2026, 11, 13, 17, 30));
  assert.equal(clock(Date.UTC(2026, 11, 13, 18, 0)), '21:00');
  assert.ok(Number.isNaN(parseTime('yarın')));
});

test('matching by tvg-id first, then by cleaned name; data survives any chunking', () => {
  assert.equal(matchName('TR: Şampiyon Spor FHD'), matchName('sampiyon  spor'));
  for (const size of [7, 64, XML.length]) {
    const reader = createXmltvReader(channels, NOW);
    for (let i = 0; i < XML.length; i += size) reader.feed(XML.slice(i, i + size));
    const guide = reader.result();
    assert.deepEqual(guide.map, { a: 'TRT1.tr', b: 'sp' });
    assert.equal(nowNext(guide, 'a', NOW).now?.title, 'Haber & Gündem');
    assert.equal(nowNext(guide, 'a', NOW).next?.title, 'Dizi: "Gece"');
    assert.deepEqual(programmesFor(guide, 'b').map((p) => p.title), ['Maç']);
    assert.deepEqual(nowNext(guide, 'c', NOW), { now: null, next: null });
  }
});

test('plain and gzip files load; failures never mention the address', async () => {
  const original = globalThis.fetch;
  try {
    for (const body of [Buffer.from(XML), gzipSync(XML)]) {
      globalThis.fetch = (async () => new Response(body)) as typeof fetch;
      const guide = await loadGuide('http://h.example.com/epg', channels, undefined, NOW);
      assert.equal(Object.keys(guide.map).length, 2);
    }
    for (const fake of [
      async () => new Response('no', { status: 500 }),
      async () => { throw new TypeError('http://u:SECRET@h'); },
      async () => new Response('<tv></tv>'),
    ]) {
      globalThis.fetch = fake as typeof fetch;
      await assert.rejects(
        loadGuide('http://h.example.com/x?password=SECRET', channels, undefined, NOW),
        (e: Error) => e instanceof EpgError && !e.message.includes('SECRET'),
      );
    }
  } finally {
    globalThis.fetch = original;
  }
});

test('large guide is processed with the event loop kept free', async () => {
  const many = Array.from({ length: 2000 }, (_, i) => ({ id: `c${i}`, name: `K ${i}`, tvgId: `id${i}`, tvgName: '' }));
  let xml = '<tv>';
  for (let i = 0; i < 2000; i++) {
    for (let h = 0; h < 40; h++) {
      const s = new Date(NOW + h * 3600_000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const e = new Date(NOW + (h + 1) * 3600_000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
      xml += `<programme start="${s} +0000" stop="${e} +0000" channel="id${i}"><title>P${h}</title></programme>`;
    }
  }
  xml += '</tv>';
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(gzipSync(xml))) as typeof fetch;
  let ticks = 0;
  const timer = setInterval(() => ticks++, 0);
  try {
    const guide = await loadGuide('http://h.example.com/big.gz', many, undefined, NOW);
    assert.equal(Object.keys(guide.map).length, 2000);
    assert.ok(ticks > 10, `ticks ${ticks}`);
  } finally {
    clearInterval(timer);
    globalThis.fetch = original;
  }
});

test('standard guide address only for get.php lists', () => {
  assert.equal(
    providerGuideUrl('http://p.example.com:80/get.php?username=u&password=p&type=m3u_plus&output=ts'),
    'http://p.example.com/xmltv.php?username=u&password=p',
  );
  assert.equal(providerGuideUrl('http://p.example.com/list.m3u'), null);
});

test('declared HLS variants', () => {
  const v = parseVariants('#EXTM3U\n#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1,BANDWIDTH=6197984,RESOLUTION=1920x1080,FRAME-RATE=50.000,CODECS="avc1.640028,mp4a.40.2",VIDEO-RANGE=SDR\nv.m3u8');
  assert.deepEqual(v, [{ width: 1920, height: 1080, bandwidth: 6197984, frameRate: 50, codecs: 'avc1.640028,mp4a.40.2', range: 'SDR' }]);
});
