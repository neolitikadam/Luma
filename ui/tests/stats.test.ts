import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noStalls, statRows, trackStall, type EngineStats } from '../src/player/stats.ts';

const live = { startupMs: null, reconnects: 0, stalls: noStalls };
const value = (s: EngineStats, label: string) => statRows(s, live, 0).flat().find((r) => r.label === label)!.value;

test('nothing is shown that was not reported', () => {
  for (const label of ['Çözünürlük', 'FPS', 'Bitrate', 'Kaybedilen kare', 'Video', 'Ses', 'Motor', 'Çözücü', 'Açılış', 'Arabellek', 'CPU', 'RAM']) assert.equal(value({}, label), null, label);
  assert.equal(value({ width: 1920, height: 1080 }, 'Çözünürlük'), '1920 × 1080');
  assert.equal(value({ dropped: 0 }, 'Kaybedilen kare'), '0');
});

test('hardware decoding is claimed only for the VideoToolbox module', () => {
  assert.equal(value({ decoder: 'videotoolbox' }, 'Çözücü'), 'Donanım (VideoToolbox)');
  assert.equal(value({ decoder: 'avcodec' }, 'Çözücü'), 'Yazılım (avcodec)');
});

test('declared and measured values are told apart', () => {
  const row = (s: EngineStats) => statRows(s, live, 0).flat().find((r) => r.label === 'FPS')!;
  assert.equal(row({ fps: 25, fpsMeasured: false }).note, 'yayının bildirdiği');
  assert.equal(row({ fps: 25, fpsMeasured: true }).note, 'ölçülen');
});

test('a stall is counted only after the channel has played', () => {
  let s = trackStall(noStalls, 'loading', 0);
  s = trackStall(s, 'buffering', 100);
  assert.equal(s.count, 0);
  s = trackStall(s, 'playing', 1000);
  s = trackStall(s, 'buffering', 5000);
  s = trackStall(s, 'reconnecting', 6000);
  assert.equal(s.count, 1);
  s = trackStall(s, 'playing', 8000);
  assert.deepEqual([s.count, s.totalMs, s.since], [1, 3000, null]);
});
