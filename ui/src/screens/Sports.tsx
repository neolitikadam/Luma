import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { byGuide, byRule, groupVariants, sportsIndex } from '../core/sports/channels.ts';
import { COMPETITIONS, competitionName } from '../core/sports/competitions.ts';
import { HOME_TEAM, loadPrefs, savePrefs, type SportsPrefs } from '../core/sports/prefs.ts';
import { sports } from '../core/sports/service.ts';
import { allMatches } from '../core/sports/store.ts';
import { dateText, dayNumber, dayOf, dayStart, hourText, weekdayText, weekOf, stampText } from '../core/sports/time.ts';
import type { Match, Team } from '../core/sports/types.ts';
import { byTime, featured, isFavorite, phase, PHASE_TEXT } from '../core/sports/view.ts';
import type { Guide } from '../core/epg/xmltv.ts';
import type { Channel } from '../core/playlist/types.ts';
import { store } from '../native.ts';
import { Empty, Icon, Img, Logo } from '../ui.tsx';

/** HH:mm, shown on this screen only. Wakes once a minute. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      setNow(Date.now());
      timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000));
    };
    timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000));
    return () => clearTimeout(timer);
  }, []);
  return now;
}

const Crest = ({ team, cls = '' }: { team: Team; cls?: string }) => (
  <Img src={team.badge} fallback={<span className={`nocrest ${cls}`} />} />
);

function MatchRow({ match, now, teams, open }: { match: Match; now: number; teams: string[]; open: () => void }) {
  const ph = phase(match, now);
  const side = (team: Team, i: 0 | 1) => (
    <span className="line">
      <Crest team={team} />
      {team.name}
      {team.id === HOME_TEAM.id && teams.includes(team.id) && <Icon name="heartOn" size={13} />}
      {match.score && <span className="score">{match.score[i]}</span>}
    </span>
  );
  return (
    <button className="match" onClick={open}>
      {side(match.home, 0)}
      {side(match.away, 1)}
      <span className="when"><span>{competitionName(match.competition)}</span><span>{ph === 'upcoming' ? hourText(match.kickoff) : PHASE_TEXT[ph]}</span></span>
    </button>
  );
}

function Sheet({ match, channels, guide, prefs, change, play, close }: { match: Match; channels: Channel[]; guide: Guide | null; prefs: SportsPrefs; change: (p: SportsPrefs) => void; play: (c: Channel, q: Channel[]) => void; close: () => void }) {
  const found = useMemo(() => {
    const index = sportsIndex(channels);
    const pool = Array.isArray(index) ? index : channels;
    const confirmed = byGuide(match, pool, guide);
    const likely = byRule(match, channels).filter((c) => !confirmed.some((x) => x.id === c.id));
    return { confirmed, likely: groupVariants(likely).flatMap((g) => g.variants) };
  }, [match, channels, guide]);
  const rows = (title: string, list: Channel[]) => list.length > 0 && (
    <>
      <h4>{title}</h4>
      {list.slice(0, 24).map((c) => (
        <button key={c.id} className="sheet-row" onClick={() => play(c, list)}><Logo channel={c} />{c.name}</button>
      ))}
    </>
  );
  return createPortal(
    <div className="sheet-back" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog">
        <h3>{match.home.name} ve {match.away.name}</h3>
        <span className="muted">{competitionName(match.competition)}, {dateText(match.kickoff)}, {hourText(match.kickoff)}</span>
        {rows('Yayın akışında bu maç var', found.confirmed)}
        {rows('Yayıncı olabilecek kanallar', found.likely)}
        {!found.confirmed.length && !found.likely.length && <p className="muted">{channels.length ? 'Listende bu maçla eşleşen bir kanal bulunamadı.' : 'Kanal eşleştirmesi için önce bir IPTV kaynağı ekle.'}</p>}
        <h4>Takımlar</h4>
        {[match.home, match.away].map((t) => {
          const on = prefs.teams.includes(t.id);
          return (
            <button key={t.id} className="sheet-row" onClick={() => change({ ...prefs, teams: on ? prefs.teams.filter((x) => x !== t.id) : [...prefs.teams, t.id] })}>
              <Icon name={on ? 'heartOn' : 'heart'} size={19} />{t.name}
            </button>
          );
        })}
        <button className="btn" onClick={close}>Kapat</button>
      </div>
    </div>,
    document.body,
  );
}

const place: { day: number | null; league: string } = { day: null, league: '' };

export function Sports({ channels, guide, play }: { channels: Channel[]; guide: Guide | null; play: (c: Channel, q: Channel[]) => void }) {
  const data = useSyncExternalStore(sports.subscribe, sports.get);
  const [prefs, setPrefs] = useState(() => loadPrefs(store));
  const [day, setDay] = useState<number | null>(place.day);
  const [league, setLeague] = useState(place.league);
  place.day = day;
  place.league = league;
  const [sheet, setSheet] = useState<Match | null>(null);
  const now = useNow();

  useEffect(() => {
    const abort = new AbortController();
    void sports.refresh(abort.signal, loadPrefs(store).teams);
    return () => abort.abort();
  }, []);

  const change = (next: SportsPrefs) => {
    setPrefs(next);
    savePrefs(store, next);
  };
  const all = useMemo(() => allMatches(data.leagues).sort(byTime), [data]);
  const today = dayOf(now);
  const hero = useMemo(() => featured(all, prefs.teams, now), [all, prefs.teams, now]);
  const shown = all.filter((m) => (day === null ? m.kickoff >= dayStart(today) : dayOf(m.kickoff) === day) && (league === '' || (league === 'mine' ? isFavorite(m, prefs.teams) : m.competition === league)));
  const days = Array.from({ length: 10 }, (_, i) => weekOf(today) + i).filter((d) => d >= today - 2);

  return (
    <div className="page">
      <div className="page-body">
        <div className="sports-head">
          <h1 className="page-title">Spor</h1>
          <time className="sports-clock">{hourText(now)}</time>
        </div>
        {hero && (
          <button className="feature" onClick={() => setSheet(hero)}>
            <span className="team"><Img src={hero.home.badge ? hero.home.badge : ''} fallback={<span className="crest" />} />{hero.home.name}</span>
            <span className="mid">
              <span>{competitionName(hero.competition)}</span>
              <b>{hero.score ? `${hero.score[0]}  ${hero.score[1]}` : hourText(hero.kickoff)}</b>
              <span>{phase(hero, now) === 'upcoming' ? dateText(hero.kickoff) : PHASE_TEXT[phase(hero, now)]}</span>
            </span>
            <span className="team"><Img src={hero.away.badge ? hero.away.badge : ''} fallback={<span className="crest" />} />{hero.away.name}</span>
          </button>
        )}
        {all.length > 0 && (
          <>
            <div className="days">
              <button className={`day${day === null ? ' on' : ''}`} onClick={() => setDay(null)}><span>Tüm</span><b>günler</b></button>
              {days.map((d) => (
                <button key={d} className={`day${day === d ? ' on' : ''}`} onClick={() => setDay(d)}>
                  <span>{d === today ? 'Bugün' : weekdayText(dayStart(d))}</span><b>{dayNumber(dayStart(d))}</b>
                </button>
              ))}
            </div>
            <div className="leagues">
              <button className={`chip${league === '' ? ' on' : ''}`} onClick={() => setLeague('')}>Tümü</button>
              <button className={`chip${league === 'mine' ? ' on' : ''}`} onClick={() => setLeague('mine')}>Takımlarım</button>
              {COMPETITIONS.filter((c) => data.leagues[c.code]?.matches.length).map((c) => (
                <button key={c.code} className={`chip${league === c.code ? ' on' : ''}`} onClick={() => setLeague(c.code)}>{c.name}</button>
              ))}
            </div>
            {shown.length ? (
              <div className="matches">
                {shown.slice(0, 120).map((m) => <MatchRow key={m.id} match={m} now={now} teams={prefs.teams} open={() => setSheet(m)} />)}
              </div>
            ) : (
              <Empty title="Bu seçimde maç yok" text="Başka bir gün veya lig seç." />
            )}
            <p className="status-line">
              Fikstür TheSportsDB’den alınır.{data.failed ? ' Son güncelleme başarısız oldu; gösterilen veriler daha eski.' : ''}{data.loading ? ' Güncelleniyor…' : ''}
              {Object.values(data.leagues).length > 0 && `  En son okuma: ${stampText(Math.max(...Object.values(data.leagues).map((l) => l.at)))}`}
            </p>
          </>
        )}
        {!all.length && <Empty title={data.loading ? 'Fikstür yükleniyor…' : 'Fikstür alınamadı'} text={data.loading ? 'TheSportsDB’den maçlar okunuyor.' : 'İnternet bağlantısını kontrol edip bu sekmeyi yeniden aç. Gösterilecek kayıtlı maç yok.'} />}
      </div>
      {sheet && <Sheet match={sheet} channels={channels} guide={guide} prefs={prefs} change={change} play={(c, q) => { setSheet(null); play(c, q); }} close={() => setSheet(null)} />}
    </div>
  );
}
