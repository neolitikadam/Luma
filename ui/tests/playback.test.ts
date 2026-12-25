import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  PlaybackController, RETRY_DELAYS_MS, STALL_TIMEOUT_MS, START_TIMEOUT_MS, STABLE_AFTER_MS, OFFLINE_POLL_MS,
  type Engine, type EngineEvent, policyFor, PREFERRED_TIMEOUT_MS,
} from '../src/core/player/PlaybackController.ts';
import { PROFILES } from '../src/core/player/profiles.ts';
import { createSession, saveSession, SESSIONS_KEPT } from '../src/core/player/session.ts';
import { streamCandidates, mimeFor } from '../src/core/player/candidates.ts';

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const log: string[] = [];
  const state = { open: 0, maxOpen: 0, time: 0, advancing: false, online: true, auto: true };
  let emit: (e: EngineEvent, d?: string) => void = () => {};
  const engine: Engine = {
    open(url, e) {
      emit = e;
      state.open++;
      state.maxOpen = Math.max(state.maxOpen, state.open);
      state.time = 0;
      log.push(`open ${url}`);
    },
    close() {
      state.open--;
      log.push('close');
    },
    currentTime: () => state.time,
  };
  const c = new PlaybackController(engine, { autoReconnect: () => state.auto, isOnline: () => state.online });
  /** Advances the clock second by second, moving the stream if it is healthy. */
  const run = (ms: number) => {
    for (let i = 0; i < ms; i += 1000) {
      if (state.advancing && state.open) state.time += 1;
      t.mock.timers.tick(1000);
    }
  };
  return { c, log, state, run, emit: (e: EngineEvent) => emit(e) };
}

const status = (c: PlaybackController) => c.getSnapshot().status;

test('switching channels closes the old stream before opening the next', (t) => {
  const { c, log, state } = setup(t);
  c.play(['a']);
  c.play(['b']);
  c.play(['c']);
  assert.equal(state.maxOpen, 1);
  assert.equal(state.open, 1);
  assert.deepEqual(log, ['open a', 'close', 'open b', 'close', 'open c']);
  c.stop();
  assert.equal(state.open, 0);
});

test('rapid zapping with a delay only opens the final channel', (t) => {
  const { c, log, run } = setup(t);
  c.play(['a'], 300);
  c.play(['b'], 300);
  c.play(['c'], 300);
  run(1000);
  assert.deepEqual(log, ['open c']);
});

test('a frozen stream is reopened, short buffering is not', (t) => {
  const { c, log, state, run, emit } = setup(t);
  c.play(['a']);
  state.advancing = true;
  run(5000);
  assert.equal(status(c), 'playing');
  state.advancing = false;
  emit('waiting');
  run(4000);
  assert.equal(status(c), 'buffering');
  state.advancing = true;
  run(2000);
  assert.equal(status(c), 'playing');
  assert.equal(log.length, 1);
  state.advancing = false;
  run(STALL_TIMEOUT_MS);
  assert.equal(status(c), 'reconnecting');
  assert.equal(state.open, 0);
  run(RETRY_DELAYS_MS[0]);
  assert.equal(state.open, 1);
});

test('a stream that never starts tries the other address form', (t) => {
  const { c, log, run } = setup(t);
  c.play(['a', 'b']);
  run(START_TIMEOUT_MS + RETRY_DELAYS_MS[0]);
  assert.deepEqual(log, ['open a', 'close', 'open b']);
});

test('gives up after the last delay; manual retry starts again', (t) => {
  const { c, log, run, emit } = setup(t);
  c.play(['a']);
  for (const delay of RETRY_DELAYS_MS) {
    emit('error');
    run(delay);
  }
  emit('error');
  assert.equal(status(c), 'failed');
  const opens = log.filter((l) => l.startsWith('open')).length;
  assert.equal(opens, RETRY_DELAYS_MS.length + 1);
  run(120000);
  assert.equal(log.filter((l) => l.startsWith('open')).length, opens);
  c.retry();
  assert.equal(status(c), 'loading');
});

test('attempt counter resets after stable playback', (t) => {
  const { c, state, run, emit } = setup(t);
  c.play(['a']);
  emit('error');
  run(RETRY_DELAYS_MS[0]);
  state.advancing = true;
  run(STABLE_AFTER_MS + 3000);
  assert.equal(c.getSnapshot().attempt, 0);
  assert.equal(c.getSnapshot().reconnects, 1);
});

test('changing channel cancels the pending reconnect', (t) => {
  const { c, log, run, emit } = setup(t);
  c.play(['a']);
  emit('error');
  c.play(['b']);
  run(10000);
  assert.deepEqual(log, ['open a', 'close', 'open b']);
});

test('events from a closed stream are ignored', (t) => {
  const { c, emit, run } = setup(t);
  c.play(['a']);
  const stale = emit;
  c.stop();
  stale('error');
  run(5000);
  assert.equal(status(c), 'idle');
});

test('auto reconnect can be switched off', (t) => {
  const { c, state, emit } = setup(t);
  state.auto = false;
  c.play(['a']);
  emit('error');
  assert.equal(status(c), 'failed');
});

test('offline waits without hammering and recovers on return', (t) => {
  const { c, state, emit, log, run } = setup(t);
  c.play(['a']);
  state.online = false;
  emit('error');
  assert.equal(status(c), 'offline');
  run(OFFLINE_POLL_MS - 1000);
  assert.equal(log.filter((l) => l.startsWith('open')).length, 1);
  state.online = true;
  c.setOnline(true);
  assert.equal(log.filter((l) => l.startsWith('open')).length, 2);
  assert.equal(state.open, 1);
});

test('background releases the stream and foreground reopens it', (t) => {
  const { c, state, run } = setup(t);
  c.play(['a']);
  c.suspend();
  assert.equal(state.open, 0);
  run(60000);
  assert.equal(state.open, 0);
  c.resume();
  assert.equal(state.open, 1);
});

test('address forms and types', () => {
  assert.deepEqual(streamCandidates('http://h:80/u/p/12'), ['http://h:80/u/p/12', 'http://h:80/live/u/p/12.m3u8']);
  assert.deepEqual(streamCandidates('http://h/live/u/p/12.ts'), ['http://h/live/u/p/12.ts', 'http://h/live/u/p/12.m3u8']);
  assert.deepEqual(streamCandidates('http://h/a/index.m3u8'), ['http://h/a/index.m3u8']);
  assert.equal(mimeFor('http://h/x.m3u8?t=1'), 'application/vnd.apple.mpegurl');
  assert.equal(mimeFor('http://h/x.ts'), 'video/mp2t');
  assert.equal(mimeFor('http://h/u/p/12'), null);
});

const settle = () => new Promise<void>((r) => queueMicrotask(() => queueMicrotask(() => queueMicrotask(r))));

function probed(t: TestContext, status: number | null) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  let opens = 0;
  let probes = 0;
  let emit: (e: EngineEvent) => void = () => {};
  const c = new PlaybackController(
    { open: (_u, e) => { emit = e; opens++; }, close: () => {}, currentTime: () => 0 },
    { autoReconnect: () => true, isOnline: () => true, probe: async () => { probes++; return status; } },
  );
  const fail = async () => { emit('error'); await settle(); };
  return { c, t, fail, count: () => ({ opens, probes }) };
}

test('rejected credentials are not retried', async (t) => {
  const s = probed(t, 401);
  s.c.play(['a']);
  await s.fail();
  assert.equal(s.c.getSnapshot().status, 'failed');
  assert.match(s.c.getSnapshot().lastError!, /401/);
  t.mock.timers.tick(120000);
  assert.deepEqual(s.count(), { opens: 1, probes: 1 });
});

test('403 gets one delayed retry, a connection limit waits longer', async (t) => {
  const s = probed(t, 403);
  s.c.play(['a']);
  await s.fail();
  t.mock.timers.tick(4999);
  assert.equal(s.count().opens, 1);
  t.mock.timers.tick(1);
  assert.equal(s.count().opens, 2);
  await s.fail();
  assert.equal(s.c.getSnapshot().status, 'failed');
  assert.equal(policyFor(458)!.delays[0], 15000);
  assert.equal(policyFor(200), null);
});

test('an unreadable status falls back to normal retries; switching channel drops the answer', async (t) => {
  const s = probed(t, null);
  s.c.play(['a']);
  await s.fail();
  assert.equal(s.c.getSnapshot().status, 'reconnecting');
  s.c.play(['b']);
  t.mock.timers.tick(RETRY_DELAYS_MS[0]);
  assert.equal(s.count().opens, 2);
});

test('the stall tolerance of the profile is used; platform pause is resumed first', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const state = { time: 0, moving: true, paused: false, resumed: 0, closed: 0 };
  const c = new PlaybackController(
    {
      open: () => {},
      close: () => { state.closed++; },
      currentTime: () => state.time,
      paused: () => state.paused,
      resume: () => { state.resumed++; },
    },
    { autoReconnect: () => true, isOnline: () => true, tuning: () => ({ stallMs: 20000, startMs: 20000 }) },
  );
  const run = (s: number) => { for (let i = 0; i < s; i++) { if (state.moving) state.time++; t.mock.timers.tick(1000); } };
  c.play(['a']);
  run(3);
  state.moving = false;
  state.paused = true;
  run(15);
  assert.ok(state.resumed > 0);
  assert.equal(state.closed, 0);
  assert.equal(c.getSnapshot().startupMs, 1000);
  run(5);
  assert.equal(state.closed, 1);
});

const HLS = 'http://h.test/live/u/p/1.m3u8';
const TS = 'http://h.test/u/p/1';

function sport(t: TestContext, profile: keyof typeof PROFILES = 'stability') {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const opened: string[] = [];
  const state = { open: 0, maxOpen: 0, time: 0, advancing: false, hlsWorks: true };
  let emit: (e: EngineEvent, d?: string) => void = () => {};
  const c = new PlaybackController({
    open(url, e) {
      emit = e;
      state.open++;
      state.maxOpen = Math.max(state.maxOpen, state.open);
      state.time = 0;
      opened.push(url);
      state.advancing = state.hlsWorks || !url.endsWith('.m3u8');
    },
    close: () => void state.open--,
    currentTime: () => state.time,
  }, { autoReconnect: () => true, isOnline: () => true, tuning: () => PROFILES[profile], probe: async () => 401 });
  const run = (ms: number) => {
    for (let i = 0; i < ms; i += 500) {
      if (state.advancing && state.open) state.time += 0.5;
      t.mock.timers.tick(500);
    }
  };
  return { c, opened, state, run, emit: (e: EngineEvent) => emit(e) };
}

test('the sports profile opens the HLS form first; other profiles keep the listed address', (t) => {
  const { c, opened } = sport(t);
  c.play([TS, HLS]);
  assert.deepEqual(opened, [HLS]);
  assert.equal(c.format(), 'hls');
  c.stop();
  assert.equal(PROFILES.balanced.preferHls, undefined);
  assert.equal(PROFILES.balanced.retryDelaysMs, undefined);
});

test('an HLS form that fails gives way to the listed address at once, whatever it answered', (t) => {
  const { c, opened, state, run, emit } = sport(t);
  state.hlsWorks = false;
  c.play([TS, HLS]);
  emit('error');
  run(RETRY_DELAYS_MS[0]);
  assert.deepEqual(opened, [HLS, TS]);
  run(2000);
  assert.equal(status(c), 'playing');
  assert.equal(c.getSnapshot().reconnects, 0);
  assert.equal(state.maxOpen, 1);
  // This channel is remembered; others are still tried until three have had no HLS.
  c.play([TS, HLS]);
  assert.equal(opened[opened.length - 1], TS);
  const channel = (n: number) => [`http://h.test/u/p/${n}`, `http://h.test/live/u/p/${n}.m3u8`];
  for (const n of [2, 3]) {
    c.play(channel(n));
    assert.equal(opened[opened.length - 1], channel(n)[1]);
    emit('error');
    run(RETRY_DELAYS_MS[0]);
    run(2000);
  }
  c.play(channel(4));
  assert.equal(opened[opened.length - 1], channel(4)[0]);
  c.stop();
});

test('one channel without HLS does not take HLS away from a provider that has it', (t) => {
  const { c, opened, state, run, emit } = sport(t);
  c.play([TS, HLS]);
  run(2000);
  state.hlsWorks = false;
  c.play(['http://h.test/u/p/9', 'http://h.test/live/u/p/9.m3u8']);
  emit('error');
  run(RETRY_DELAYS_MS[0]);
  run(2000);
  state.hlsWorks = true;
  c.play(['http://h.test/u/p/2', 'http://h.test/live/u/p/2.m3u8']);
  assert.equal(opened[opened.length - 1], 'http://h.test/live/u/p/2.m3u8');
  c.stop();
});

test('a silent HLS form is given up after a few seconds', (t) => {
  const { c, opened, state, run } = sport(t);
  state.hlsWorks = false;
  c.play([TS, HLS]);
  run(PREFERRED_TIMEOUT_MS + 2000);
  assert.deepEqual(opened, [HLS, TS]);
  c.stop();
});

test('in the sports profile a running match is retried soon, then moves once to the other form', async (t) => {
  const { c, opened, state, run, emit } = sport(t);
  c.play([TS, HLS]);
  run(2000);
  state.hlsWorks = false;
  const delays = PROFILES.stability.retryDelaysMs!;
  emit('error');
  run(delays[0]!);
  assert.equal(opened.length, 2, 'reopened half a second after the loss');
  for (let i = 0; i < 6 && status(c) !== 'playing'; i++) {
    run(PROFILES.stability.reconnectStartMs! + 11000);
    for (let k = 0; k < 4; k++) await Promise.resolve();
  }
  assert.equal(status(c), 'playing', 'the listed address took over');
  assert.equal(opened.filter((u) => u === TS).length, 1, 'moved to the other form exactly once');
  assert.equal(opened[opened.length - 1], TS);
  assert.equal(c.getSnapshot().switched, true);
  assert.equal(state.maxOpen, 1);
});

test('the sports profile no longer waits 20 seconds on a frozen picture', () => {
  assert.equal(PROFILES.stability.stallMs, PROFILES.balanced.stallMs);
  assert.ok(PROFILES.stability.retryDelaysMs!.length < 20, 'bounded');
});

test('a session record counts interruptions and smooth time, and holds no address', () => {
  let time = 0;
  const session = createSession('Spor 1', () => time);
  const base = { attempt: 0, reconnects: 0, lastError: null, startupMs: null, lastReconnectAt: null, openedAfterMs: null, cause: null, switched: false };
  const at = (ms: number, status: 'loading' | 'playing' | 'buffering' | 'reconnecting', reconnects = 0) => {
    time = ms;
    session.observe({ ...base, status, reconnects, startupMs: ms ? 900 : null }, 'hls');
  };
  at(0, 'loading');
  at(900, 'playing');
  at(60900, 'buffering');
  at(63900, 'reconnecting', 1);
  at(66900, 'playing', 1);
  time = 96900;
  const record = session.finish({ width: 1920, height: 1080, bufferAheadS: 7 });
  assert.deepEqual(
    [record.stalls, record.stalledMs, record.longestStallMs, record.watchedMs, record.longestSmoothMs, record.reconnects],
    [1, 6000, 6000, 90000, 60000, 1],
  );
  assert.ok(!JSON.stringify(record).includes('http'));
  const store = new Map<string, string>();
  const io = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  for (let i = 0; i < SESSIONS_KEPT + 5; i++) saveSession('k', record, io);
  assert.equal((JSON.parse(store.get('k')!) as unknown[]).length, SESSIONS_KEPT);
});

// ---- 0.5.1: recovery, cause, channel memory ----
import { classifyStall, SWITCH_FORM_AT_ATTEMPT } from '../src/core/player/PlaybackController.ts';
import { avoidHls, channelKey, preferredForm, record, HISTORY_KEEP, EXPIRE_MS } from '../src/core/player/history.ts';

test('a channel that played and keeps failing tries the other form once, then stays bounded', (t) => {
  const { c, log, state, run } = setup(t);
  c.play(['http://h/u/p/1.ts', 'http://h/live/u/p/1.m3u8']);
  state.advancing = true;
  run(3000);
  assert.equal(status(c), 'playing');
  state.advancing = false;
  run(60000);
  const opens = log.filter((l) => l.startsWith('open'));
  assert.ok(opens.some((l) => l.endsWith('.m3u8')), 'other form tried');
  assert.equal(opens.filter((l) => l.endsWith('.m3u8')).length > 0 && c.getSnapshot().switched, true);
  assert.equal(SWITCH_FORM_AT_ATTEMPT, 2);
  assert.equal(state.maxOpen, 1);
  run(600000);
  assert.equal(status(c), 'failed');
  c.stop();
});

test('a brief stall that recovers does not reconnect', (t) => {
  const { c, log, state, run } = setup(t);
  c.play(['a']);
  state.advancing = true;
  run(3000);
  state.advancing = false;
  run(6000); // buffering, below the stall limit
  assert.equal(status(c), 'buffering');
  state.advancing = true;
  run(3000);
  assert.equal(status(c), 'playing');
  assert.deepEqual(log, ['open a']);
  c.stop();
});

test('stall cause comes only from reported signals', () => {
  assert.equal(classifyStall(undefined), 'unknown');
  assert.equal(classifyStall({ ready: 1, ahead: 0 }), 'no-data');
  assert.equal(classifyStall({ ready: 4, ahead: 5 }), 'not-advancing');
  assert.equal(classifyStall({ ready: 3, ahead: 0.8 }), 'unknown');
  assert.equal(classifyStall({ ready: 1, ahead: null }), 'unknown');
});

test('channel key hides the address and ignores credentials', () => {
  const a = channelKey('http://prov.example/user1/secret/123.ts');
  assert.equal(a, channelKey('http://prov.example/live/other/pw/123'));
  assert.notEqual(a, channelKey('http://prov.example/user1/secret/124.ts'));
  assert.notEqual(a, channelKey('http://prov2.example/user1/secret/123.ts'));
  assert.ok(!/secret|prov|user/.test(a));
});

test('history: one failure decides nothing, repeated HLS failure skips HLS, evidence fades', () => {
  const now = 1_000_000_000_000;
  let h = record({}, 'k', { form: 'hls', ok: false }, now);
  assert.equal(avoidHls(h['k'], now), false);
  h = record(h, 'k', { form: 'hls', ok: false }, now);
  h = record(h, 'k', { form: 'hls', ok: false }, now);
  assert.equal(avoidHls(h['k'], now), true);
  assert.equal(preferredForm(h['k'], 'stability', now), 'ts');
  assert.equal(preferredForm(h['k'], 'balanced', now), null);
  assert.equal(avoidHls(h['k'], now + 28 * 86400_000), false, 'faded');
  assert.equal(avoidHls(h['k'], now + EXPIRE_MS + 1), false);
  h = record(h, 'k', { form: 'hls', ok: true, startupMs: 2000 }, now);
  assert.equal(avoidHls(h['k'], now), false, 'a success clears it');
});

test('history: fast profile needs evidence for both forms; capacity is bounded', () => {
  const now = 1_000_000_000_000;
  let h = {};
  for (let i = 0; i < 3; i++) h = record(h, 'k', { form: 'hls', ok: true, startupMs: 1000 }, now);
  assert.equal(preferredForm(h['k' as keyof typeof h], 'fast', now), null, 'ts never tried: no score');
  for (let i = 0; i < 3; i++) h = record(h, 'k', { form: 'ts', ok: true, startupMs: 4000 }, now);
  assert.equal(preferredForm((h as any)['k'], 'fast', now), 'hls');
  assert.equal(preferredForm((h as any)['k'], 'stability', now), null);
  let big = {};
  for (let i = 0; i < HISTORY_KEEP + 50; i++) big = record(big, `c${i}`, { form: 'ts', ok: true }, now + i);
  assert.equal(Object.keys(big).length, HISTORY_KEEP);
});

import { suggestable } from '../src/core/player/history.ts';
test('a taller alternative is suggested only from measured, steady viewing', () => {
  const now = 1_000_000_000_000;
  let h = record({}, 'a', { form: 'ts', ok: true, startupMs: 1500, width: 1920, height: 1080 }, now);
  assert.equal(suggestable(h['a'], 720, now), true);
  assert.equal(suggestable(h['a'], 1080, now), false, 'not taller');
  assert.equal(suggestable(undefined, 720, now), false, 'never measured');
  assert.equal(suggestable({ at: now, w: 3840, h: 2160 }, 720, now), false, 'no watched session');
  h = record(h, 'a', { form: 'ts', ok: false }, now);
  assert.equal(suggestable(h['a'], 720, now), false, 'a failed opening');
  const shaky = record({}, 'b', { form: 'ts', ok: true, stalls: 3, width: 3840, height: 2160 }, now);
  assert.equal(suggestable(shaky['b'], 1080, now), false, 'interrupts too often');
});
