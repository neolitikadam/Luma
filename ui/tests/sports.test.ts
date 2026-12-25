import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byGuide, byRule, channelKey, isSports, labelQuality } from '../src/core/sports/channels.ts';
import { dueReminders, emptyPrefs, HOME_TEAM, loadPrefs, toggleReminder } from '../src/core/sports/prefs.ts';
import { FRESH_MS, allMatches, createSportsStore, isStale } from '../src/core/sports/store.ts';
import { BURST, createSportsDb, pacedGet, RateLimit, toMatch } from '../src/core/sports/thesportsdb.ts';
import { dayOf, dayStart, hourText, weekOf } from '../src/core/sports/time.ts';
import type { Match } from '../src/core/sports/types.ts';
import { featured, phase } from '../src/core/sports/view.ts';
import type { Channel } from '../src/core/playlist/types.ts';

const raw = {
  idEvent: '1', strHomeTeam: 'Galatasaray', strAwayTeam: 'Fenerbahçe', idHomeTeam: '10', idAwayTeam: '20',
  strTimestamp: '2026-12-14T17:00:00', strStatus: 'NS', strHomeTeamBadge: 'https://x/b.png',
};
const match = toMatch(raw, 'TR1') as Match;
const channel = (name: string, group = ''): Channel => ({ id: name, name, group, url: '', logo: '', tvgId: '', tvgName: '' });
const signal = new AbortController().signal;

test('source events become matches in UTC, without invented scores', () => {
  assert.equal(match.kickoff, Date.UTC(2026, 11, 14, 17));
  assert.equal(match.score, null);
  assert.equal(match.status, 'scheduled');
  assert.equal(match.home.badge, 'https://x/b.png/small');
  assert.equal(match.away.badge, '');
  assert.deepEqual(toMatch({ ...raw, intHomeScore: '2', intAwayScore: '0', strStatus: 'FT' }, 'TR1')?.score, [2, 0]);
  assert.equal(toMatch({ ...raw, strPostponed: 'yes' }, 'TR1')?.status, 'postponed');
  assert.equal(toMatch({ ...raw, strTimestamp: '' }, 'TR1'), null);
});

test('days and hours are Istanbul days and hours', () => {
  assert.equal(hourText(match.kickoff), '20:00');
  assert.equal(dayOf(Date.UTC(2026, 11, 13, 21)), dayOf(match.kickoff));
  // 14 December 2026 is a Monday.
  assert.equal(weekOf(dayOf(match.kickoff)), dayOf(match.kickoff));
  assert.equal(weekOf(dayOf(match.kickoff) + 6), dayOf(match.kickoff));
  assert.equal(new Date(dayStart(dayOf(match.kickoff))).toISOString(), '2026-12-13T21:00:00.000Z');
});

test('phase never claims a live match the data cannot show', () => {
  assert.equal(phase(match, match.kickoff - 1), 'upcoming');
  assert.equal(phase(match, match.kickoff + 60_000), 'on');
  assert.equal(phase(match, match.kickoff + 4 * 3600_000), 'awaiting');
  assert.equal(phase({ ...match, status: 'live' }, match.kickoff + 4 * 3600_000), 'awaiting');
});

test('featured prefers a favourite team', () => {
  const other = { ...match, id: '2', kickoff: match.kickoff + 3600_000, home: { id: '30', name: 'C', badge: '' } };
  assert.equal(featured([other, match], [], match.kickoff - 1)?.id, '1');
  assert.equal(featured([other, match], ['30'], match.kickoff - 1)?.id, '2');
  assert.equal(featured([], [], 0), null);
});

test('channel names map to broadcaster channels', () => {
  const cases: [string, string][] = [
    ['TR: beIN SPORTS 1 FHD', 'bein1'], ['beIN Sports HD 2', 'bein2'], ['BEIN SPORTS 3 4K', 'bein3'], ['TR | beIN SPORTS MAX 1', 'beinmax1'],
    ['FR: beIN SPORTS 1', ''], ['UK | TRT 1', ''], ['TRT 1 HD', 'trt1'], ['TRT SPOR YILDIZ', 'trtspor'], ['S Sport 2 HD', 'ssport2'],
    ['S SPORT PLUS', 'ssportplus'], ['TR A SPOR FHD', 'aspor'], ['ATV HD', 'atv'], ['tabii spor 3', 'tabiispor'], ['TR • TABII SPOR 10', 'tabiispor'], ['TR • BEIN SPORTS 1  MOBIL', 'bein1'], ['TR • BEIN SPORTS 1 4K UYDU', 'bein1'], ['TR • BEIN SPORTS HABER FHD', ''], ['[FR] BEIN SPORTS 1 FHD', ''], ['Kanal D', ''],
  ];
  for (const [name, key] of cases) assert.equal(channelKey(name), key, name);
  assert.equal(labelQuality('beIN SPORTS 1 FHD'), 'FHD');
  assert.equal(isSports(channel('beIN SPORTS 1')), true);
  assert.equal(isSports(channel('TRT 1')), false);
  assert.equal(isSports(channel('Eurosport 1')), false);
  assert.equal(isSports(channel('Eurosport 1', 'SPOR')), true);
});

test('broadcaster rules are dated and ordered; unknown channels are not offered', () => {
  const list = ['beIN SPORTS 2 HD', 'beIN SPORTS 1 HD', 'beIN SPORTS 1 4K', 'TRT 1', 'Kanal D'].map((n) => channel(n));
  assert.deepEqual(byRule(match, list).map((c) => c.name), ['beIN SPORTS 1 4K', 'beIN SPORTS 1 HD', 'beIN SPORTS 2 HD']);
  assert.deepEqual(byRule({ ...match, kickoff: Date.UTC(2030, 0, 1) }, list), []);
});

test('a guide match needs both teams around the kick-off', () => {
  const list = [channel('beIN SPORTS 1'), channel('beIN SPORTS 2')];
  const guide = {
    fetchedAt: 0,
    map: { 'beIN SPORTS 1': 'a', 'beIN SPORTS 2': 'b' },
    programmes: {
      a: [{ start: match.kickoff - 15 * 60_000, stop: match.kickoff + 7200_000, title: 'Süper Lig: Galatasaray - Fenerbahçe' }],
      b: [{ start: match.kickoff, stop: match.kickoff + 7200_000, title: 'Galatasaray belgeseli' }],
    },
  };
  assert.deepEqual(byGuide(match, list, guide).map((c) => c.name), ['beIN SPORTS 1']);
  assert.deepEqual(byGuide(match, list, null), []);
});

test('reminders toggle and fall due after the chosen lead', () => {
  const prefs = toggleReminder(emptyPrefs(), match);
  assert.equal(prefs.reminders.length, 1);
  assert.equal(toggleReminder(prefs, match).reminders.length, 0);
  assert.equal(dueReminders(prefs, match.kickoff - 11 * 60_000).due.length, 0);
  assert.equal(dueReminders(prefs, match.kickoff - 10 * 60_000).due.length, 1);
  assert.deepEqual(dueReminders(prefs, match.kickoff + 3600_000), { due: [], rest: [] });
});

test('the store caches, keeps old data on failure and backs off', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  let calls = 0;
  let fail = false;
  let now = match.kickoff - 86_400_000;
  const provider = {
    name: 'fake',
    async league() {
      calls++;
      if (fail) throw new Error('offline');
      return { matches: [match] };
    },
  };
  const store = createSportsStore(provider, storage, () => now, async () => {});
  await store.refresh(signal);
  const first = calls;
  await store.refresh(signal);
  assert.equal(calls, first);
  fail = true;
  now += FRESH_MS;
  await store.refresh(signal);
  assert.equal(store.get().failed, true);
  assert.equal(store.get().leagues.TR1.matches.length, 1);
  const after = calls;
  await store.refresh(signal);
  assert.equal(calls, after);
  assert.equal(createSportsStore(provider, storage, () => now).get().leagues.TR1.matches.length, 1);
});

test('requests are paced and a 429 is reported as a limit', async () => {
  const waits: number[] = [];
  const get = pacedGet((async () => new Response('{}', { status: 200 })) as typeof fetch, () => 1000, async (ms) => void waits.push(ms));
  for (let i = 0; i < BURST; i++) await get('u', signal);
  assert.deepEqual(waits, []);
  await get('u', signal);
  await get('u', signal);
  // Spaced out one by one, never a second batch.
  assert.deepEqual(waits, [2500, 5000]);
  const limited = pacedGet((async () => new Response('', { status: 429 })) as typeof fetch, () => 0, async () => {});
  await assert.rejects(limited('u', signal), RateLimit);
});

test('Beşiktaş is added once as a favourite, keeping the others', () => {
  const stored = (value: object) => ({ getItem: () => JSON.stringify(value) });
  assert.deepEqual(loadPrefs(stored({ teams: ['10'] })).teams, [HOME_TEAM.id, '10']);
  assert.deepEqual(loadPrefs(stored({ teams: ['10'], seeded: true })).teams, ['10']);
});

test('a known round costs one request and keeps earlier results', async () => {
  const urls: string[] = [];
  const now = match.kickoff - 3600_000;
  const provider = createSportsDb(async (url) => {
    urls.push(url.split('/').pop()!);
    return { events: [raw] };
  }, () => now);
  const earlier = { ...match, id: 'old', kickoff: match.kickoff - 3600_000 * 2 };
  const read = await provider.league({ code: 'TR1', name: '', sportsDb: 4339 }, signal, { at: 0, checked: now, season: '2026-2027', round: 15, matches: [earlier, match] });
  assert.deepEqual(urls, ['eventsround.php?id=4339&r=15&s=2026-2027']);
  assert.deepEqual(read.matches.map((m) => m.id), ['old', '1']);
});

test('the favourite team is read first; duplicates are merged and clearing drops only fixtures', async () => {
  const data = new Map<string, string>([['other', 'keep']]);
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  const order: string[] = [];
  const store = createSportsStore({
    name: 'fake',
    async league(c) { order.push(c.code); return { matches: c.code === 'TR1' ? [match] : [] }; },
    async team(id) { order.push(id); return [match]; },
  }, storage, () => 1000, async () => {});
  await store.refresh(signal, ['133794']);
  assert.equal(order[0], '133794');
  assert.equal(allMatches(store.get().leagues).length, 1);
  store.clear();
  assert.deepEqual(store.get().leagues, {});
  assert.deepEqual([...data.keys()], ['other']);
});

test('a rate limit pauses once and retries the same league', async () => {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  let thrown = false;
  const waits: number[] = [];
  const store = createSportsStore({
    name: 'fake',
    async league(c) {
      if (c.code === 'TR1' && !thrown) { thrown = true; throw new RateLimit(); }
      return { matches: c.code === 'TR1' ? [match] : [] };
    },
  }, storage, () => 1000, async (ms) => void waits.push(ms));
  await store.refresh(signal);
  assert.equal(store.get().failed, false);
  assert.equal(store.get().leagues.TR1.matches.length, 1);
  assert.deepEqual(waits, [70_000]);
});

test('a second refusal ends the round, and an empty league is left alone for a day', async () => {
  const asked: string[] = [];
  const store = createSportsStore({
    name: 'fake',
    async league(c) { asked.push(c.code); throw new RateLimit(); },
  }, { getItem: () => null, setItem: () => {}, removeItem: () => {} }, () => 1000, async () => {});
  await store.refresh(signal);
  assert.ok(asked.length <= 6, `asked ${asked.length} times`);
  assert.equal(store.get().failed, true);
  await store.refresh(signal);
  assert.ok(asked.length <= 6);
  assert.equal(isStale({ at: 0, matches: [] }, FRESH_MS * 3), false);
  assert.equal(isStale({ at: 0, matches: [] }, FRESH_MS * 4), true);
});
