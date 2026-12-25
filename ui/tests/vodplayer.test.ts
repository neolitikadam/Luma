import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { SEEK_APPLY_MS, VOD_RETRIES_MS, VOD_STALL_MS, VodController, type VodEngine, type VodEvent } from '../src/core/vod/VodController.ts';
import { cueText, decodeSubtitle, parseSubtitles } from '../src/core/vod/subtitles.ts';

function fake() {
  const log: string[] = [];
  let emit: (e: VodEvent) => void = () => {};
  const state = { position: 0, duration: 600 };
  const engine: VodEngine = {
    open: (url, e) => { log.push(`open ${url}`); emit = e; state.position = 0; },
    close: () => log.push('close'),
    position: () => state.position,
    duration: () => state.duration,
    seek: (s) => { log.push(`seek ${s}`); state.position = s; },
    play: () => log.push('play'),
    pause: () => log.push('pause'),
  };
  const saved: [number, number][] = [];
  const controller = new VodController(engine, (p, d) => saved.push([p, d]));
  return { log, state, saved, controller, emit: (e: VodEvent) => emit(e) };
}

const timers = () => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });

test('resumes, saves while playing and on pause', () => {
  timers();
  const f = fake();
  f.controller.open('u', 120);
  f.emit('loaded');
  f.emit('playing');
  assert.ok(f.log.includes('seek 120'));
  f.state.position = 130;
  mock.timers.tick(10500);
  assert.deepEqual(f.saved.slice(-1)[0], [130, 600]);
  f.state.position = 140;
  mock.timers.tick(500);
  f.controller.pause();
  assert.deepEqual(f.saved.slice(-1)[0], [140, 600]);
  f.controller.stop();
  mock.timers.reset();
});

test('repeated seek presses move the player once', () => {
  timers();
  const f = fake();
  f.controller.open('u');
  f.emit('loaded');
  f.emit('playing');
  f.controller.seekBy(10);
  f.controller.seekBy(10);
  f.controller.seekBy(10);
  assert.equal(f.controller.snapshot().target, 30);
  mock.timers.tick(SEEK_APPLY_MS);
  assert.deepEqual(f.log.filter((l) => l.startsWith('seek')), ['seek 30']);
  f.controller.seekTo(10000);
  mock.timers.tick(SEEK_APPLY_MS);
  assert.equal(f.log.slice(-1)[0], 'seek 598');
  f.controller.stop();
  mock.timers.reset();
});

test('an error reopens at the same place, then gives up', () => {
  timers();
  const f = fake();
  f.controller.open('u');
  f.emit('loaded');
  f.emit('playing');
  f.state.position = 200;
  mock.timers.tick(500);
  for (const wait of VOD_RETRIES_MS) {
    f.emit('error');
    assert.equal(f.controller.snapshot().status, 'reconnecting');
    mock.timers.tick(wait);
    f.emit('loaded');
    assert.equal(f.log.slice(-1)[0], 'seek 200');
    f.emit('seeked'); // the player confirmed the place, so a later error is not the seek's fault
  }
  f.emit('error');
  assert.equal(f.controller.snapshot().status, 'failed');
  f.controller.stop();
  mock.timers.reset();
});

test('a stalled load is retried and backgrounding releases the stream', () => {
  timers();
  const f = fake();
  f.controller.open('u', 50);
  mock.timers.tick(VOD_STALL_MS + 500);
  assert.equal(f.controller.snapshot().status, 'reconnecting');
  mock.timers.tick(VOD_RETRIES_MS[0]);
  f.emit('loaded');
  f.emit('playing');
  f.state.position = 90;
  f.controller.suspend();
  assert.equal(f.log.slice(-1)[0], 'close');
  assert.deepEqual(f.saved.slice(-1)[0], [90, 600]);
  f.controller.play();
  f.emit('loaded');
  assert.equal(f.log.slice(-1)[0], 'seek 90');
  f.controller.stop();
  mock.timers.reset();
});

test('SRT and WebVTT with Turkish text in either encoding', () => {
  const srt = parseSubtitles('1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Merhaba</i>\r\nığüşöç\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nİyi');
  assert.equal(srt.length, 2);
  assert.equal(cueText(srt, 1.5), 'Merhaba\nığüşöç');
  assert.equal(cueText(srt, 2.7), '');
  assert.equal(parseSubtitles('WEBVTT\n\n00:01.000 --> 00:02.000 line:80%\nSelam')[0].start, 1);
  assert.equal(parseSubtitles('<html>404</html>').length, 0);
  assert.equal(decodeSubtitle(new Uint8Array([0xfd, 0xfe, 0xf0])), 'ışğ');
  assert.equal(decodeSubtitle(new TextEncoder().encode('ışğ')), 'ışğ');
});

test('a source that breaks on every seek is played from the start and its place is kept', () => {
  timers();
  const f = fake();
  f.controller.open('u', 0);
  f.emit('loaded');
  f.emit('playing');
  f.controller.seekTo(300);
  mock.timers.tick(SEEK_APPLY_MS);
  f.emit('error');
  mock.timers.tick(VOD_RETRIES_MS[0]);
  f.emit('loaded'); // retries the asked position once
  f.emit('playing'); // the set reports this before the error arrives
  f.emit('error');
  assert.equal(f.controller.snapshot().seekable, false);
  const seeks = f.log.filter((l) => l.startsWith('seek')).length;
  const saves = f.saved.length;
  mock.timers.tick(VOD_RETRIES_MS[0]);
  f.emit('loaded');
  f.emit('playing');
  f.controller.seekBy(10);
  mock.timers.tick(20000);
  assert.equal(f.log.filter((l) => l.startsWith('seek')).length, seeks);
  assert.equal(f.saved.length, saves);
  mock.timers.reset();
});

test('a seek that ends without "playing" does not stay buffering', () => {
  timers();
  const f = fake();
  f.controller.open('u', 0);
  f.emit('loaded');
  f.emit('playing');
  f.controller.seekTo(100);
  mock.timers.tick(SEEK_APPLY_MS);
  f.emit('waiting');
  f.emit('seeked');
  assert.equal(f.controller.snapshot().status, 'playing');
  f.controller.stop();
  mock.timers.reset();
});
