import { useEffect, useState } from 'react';
import type { HistoryKind } from '../privacy.ts';
import type { LoadProgress } from '../core/playlist/progress.ts';
import { APP_VERSION } from '../core/config.ts';
import { About } from './Update.tsx';
import { normaliseServer, parseXtreamUrl, xtreamAddress } from '../core/playlist/xtream.ts';
import { PROFILES, type ProfileId } from '../core/player/profiles.ts';
import type { AppState, Profile } from '../core/storage/state.ts';
import type { EngineChoice } from '../native.ts';
import { hasScheme, isPlainHttp, normaliseListAddress, tidy } from '../core/playlist/address.ts';
import { Icon } from '../ui.tsx';
import tmdbLogo from '../tmdb-logo.svg';

export interface SourceDraft {
  id: string | null;
  name: string;
  url: string;
  source?: 'xtream';
  epgUrl: string;
  /** The address was typed without http:// or https://, so HTTPS may be tried first. */
  schemeless?: boolean;
}

export interface ListStatus {
  busy: boolean;
  message: string;
  error: boolean;
  load?: LoadProgress & { startedAt: number; endedAt?: number; /** Why the M3U address was given up for the Xtream API. */ fallback?: string };
}

const STAGES: [LoadProgress['stage'], string][] = [
  ['connect', 'Sunucuya bağlanılıyor'],
  ['download', 'Liste indiriliyor'],
  ['process', 'İçerikler işleniyor'],
  ['save', 'Katalog kaydediliyor'],
  ['done', 'Yükleme tamamlandı'],
];

function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s} sn` : `${Math.floor(s / 60)} dk ${s % 60} sn`;
}

function LoadSteps({ status }: { status: ListStatus & { load: NonNullable<ListStatus['load']> } }) {
  const { load, busy } = status;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  const at = STAGES.findIndex(([id]) => id === load.stage);
  return (
    <div className="card load" role="status">
      {load.fallback && <p className="load-note"><b>M3U adresi yüklenemedi, Xtream API alternatifine geçildi.</b><span>{load.fallback}</span></p>}
      <ol>
        {STAGES.map(([id, label], i) => {
          const state = load.stage === 'done' || i < at ? 'past' : i > at ? 'next' : status.error ? 'broke' : 'now';
          const percent = state === 'now' && load.ratio != null ? Math.round(load.ratio * 100) : null;
          return (
            <li key={id} className={state} data-stage={id}>
              <i>{state === 'past' && <Icon name="check" size={12} />}</i>
              <span>{label}</span>
              {state === 'now' && <small>{[load.detail, percent != null ? `%${percent}` : ''].filter(Boolean).join('  ')}</small>}
              {percent != null && <em style={{ ['--fill' as string]: `${percent}%` }} />}
            </li>
          );
        })}
      </ol>
      <div className="load-time">{busy ? 'Geçen süre' : 'Toplam süre'} {elapsed((load.endedAt ?? Date.now()) - load.startedAt)}</div>
    </div>
  );
}

export type Section = 'sources' | 'tmdb' | 'playback' | 'history' | 'about';

interface Props {
  section: Section;
  setSection: (s: Section) => void;
  state: AppState;
  listStatus: ListStatus;
  engine: EngineChoice;
  setEngine: (e: EngineChoice) => void;
  patch: (patch: Partial<AppState>) => void;
  saveSource: (draft: SourceDraft) => void;
  removeSource: (id: string) => void;
  activate: (id: string) => void;
  refresh: () => void;
  tryHttps: () => void;
  clear: (kind: HistoryKind) => Promise<void>;
  testTmdb: () => Promise<string>;
}

function SourceForm({ existing, submit, cancel }: { existing: Profile | null; submit: (d: SourceDraft) => void; cancel: () => void }) {
  const old = existing?.source === 'xtream' ? parseXtreamUrl(existing.url) : null;
  const [method, setMethod] = useState<'m3u' | 'xtream'>(existing?.source === 'xtream' ? 'xtream' : 'm3u');
  const [name, setName] = useState(existing?.name ?? '');
  const [url, setUrl] = useState(existing && !old ? existing.url : '');
  const [server, setServer] = useState(old?.origin ?? '');
  const [user, setUser] = useState(old?.user ?? '');
  const [pass, setPass] = useState('');
  const [epg, setEpg] = useState(existing?.epgUrl ?? '');
  const [error, setError] = useState('');
  const save = () => {
    let address = '';
    if (method === 'xtream') {
      const host = tidy(server);
      const name = tidy(user);
      const password = tidy(pass) || old?.pass || '';
      const missing = [!host && 'sunucu', !name && 'kullanıcı adı', !password && 'parola'].filter(Boolean);
      if (missing.length) return setError(`Eksik alan: ${missing.join(', ')}.`);
      const origin = normaliseServer(host);
      if (!origin) return setError('Sunucu alanındaki değer geçerli bir adres değil. Örnek: http://sunucu:8080');
      address = xtreamAddress({ origin, user: name, pass: password });
    } else {
      if (!tidy(url)) return setError('M3U adresi alanı boş.');
      const list = normaliseListAddress(url);
      if (!list) return setError('M3U alanındaki değer geçerli bir adres değil. Örnek: http://sunucu:8080/get.php?…');
      address = list;
    }
    const guide = tidy(epg) ? normaliseListAddress(epg) : '';
    if (guide === null) return setError('Yayın akışı alanındaki değer geçerli bir adres değil. Boş bırakabilirsin.');
    submit({ schemeless: !hasScheme(method === 'xtream' ? server : url), id: existing?.id ?? null, name: name.trim() || (method === 'xtream' ? 'Xtream kaynağı' : 'M3U kaynağı'), url: address, source: method === 'xtream' ? 'xtream' : undefined, epgUrl: guide });
  };
  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="seg">
        <button type="button" className={`chip${method === 'm3u' ? ' on' : ''}`} onClick={() => setMethod('m3u')}>M3U adresi</button>
        <button type="button" className={`chip${method === 'xtream' ? ' on' : ''}`} onClick={() => setMethod('xtream')}>Xtream Codes</button>
      </div>
      <label>Ad<input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Örneğin Ev" /></label>
      {method === 'm3u' ? (
        <label>M3U adresi<input className="field" type="password" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://…" autoComplete="off" spellCheck={false} /></label>
      ) : (
        <>
          <label>Sunucu<input className="field" value={server} onChange={(e) => setServer(e.target.value)} placeholder="http://sunucu:8080" autoComplete="off" spellCheck={false} /></label>
          <label>Kullanıcı adı<input className="field" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <label>Parola<input className="field" type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder={old ? 'Değiştirmek istemiyorsan boş bırak' : ''} autoComplete="off" /></label>
        </>
      )}
      {isPlainHttp(tidy(method === 'xtream' ? server : url)) && <p className="plain-note">Bu adres şifresiz (HTTP). Kullanıcı adın ve parolan ağ üzerinde okunabilir şekilde gider. Sağlayıcın https:// adresi veriyorsa onu kullan.</p>}
      <label>Yayın akışı (XMLTV) adresi, isteğe bağlı<input className="field" type="password" value={epg} onChange={(e) => setEpg(e.target.value)} autoComplete="off" spellCheck={false} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="btn primary">{existing ? 'Kaydet ve yükle' : 'Kaynağı ekle'}</button>
        <button type="button" className="btn" onClick={cancel}>Vazgeç</button>
      </div>
    </form>
  );
}

const HISTORY: { kind: HistoryKind; label: string; note: string; ask: string; warning: string }[] = [
  { kind: 'search', label: 'Arama geçmişi', note: 'Son aramalar.', ask: 'Arama geçmişi temizlensin mi?', warning: 'Son aramaların listesi silinir.' },
  { kind: 'channels', label: 'Kanal izleme geçmişi', note: 'Son izlenen kanallar ve hatırlanan son kanal.', ask: 'Kanal izleme geçmişi temizlensin mi?', warning: 'Son izlenen kanallar ve hatırlanan son kanal silinir. Favori kanalların kalır.' },
  { kind: 'watched', label: 'Film ve dizi izleme geçmişi', note: 'İzlendi olarak kayıtlı film ve bölümler.', ask: 'Film ve dizi izleme geçmişi temizlensin mi?', warning: 'İzlendi kayıtları silinir. Yarım kalanların konumları ve Listem kalır.' },
  { kind: 'continue', label: 'Devam et kayıtları', note: 'Yarım kalan film ve bölümlerin konumları.', ask: 'Devam et kayıtları temizlensin mi?', warning: 'Kaldığın yerler silinir ve Devam et boşalır. İzlendi kayıtları kalır.' },
  { kind: 'performance', label: 'Performans geçmişi', note: 'Kanalların açılış süresi ve yayın biçimi gözlemleri.', ask: 'Performans geçmişi temizlensin mi?', warning: 'Luma kanallar için hangi yayın biçiminin çalıştığını yeniden öğrenir.' },
  { kind: 'images', label: 'Görsel önbelleği', note: 'İndirilen poster, logo ve arka plan görselleri.', ask: 'Görsel önbelleği temizlensin mi?', warning: 'Görseller gerektiğinde yeniden indirilir.' },
];
const ALL_HISTORY = { kind: 'all' as HistoryKind, ask: 'Tüm geçmiş temizlensin mi?', warning: 'Arama, kanal, film ve dizi geçmişi, Devam et kayıtları, performans geçmişi ve görsel önbelleği birlikte silinir. Bu işlem geri alınamaz.' };

function ConfirmSheet({ ask, warning, confirm, cancel }: { ask: string; warning: string; confirm: () => void; cancel: () => void }) {
  return (
    <div className="sheet-back" onClick={cancel}>
      <div className="sheet confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-ask" aria-describedby="confirm-warning" onClick={(e) => e.stopPropagation()}>
        <h3 id="confirm-ask">{ask}</h3>
        <p id="confirm-warning">{warning}</p>
        <p className="kept">IPTV kaynakların, TMDB anahtarın, favorilerin, Listem, Beşiktaş kişiselleştirmen ve ayarların korunur.</p>
        <div className="actions">
          <button className="btn" autoFocus onClick={cancel}>Vazgeç</button>
          <button className="btn primary" onClick={confirm}>Temizle</button>
        </div>
      </div>
    </div>
  );
}

export function Settings(p: Props) {
  const { section, setSection } = p;
  const [asking, setAsking] = useState<HistoryKind | null>(null);
  const [form, setForm] = useState<Profile | 'new' | null>(null);
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState('');
  const [key, setKey] = useState('');
  const [tmdbNote, setTmdbNote] = useState('');
  const s = p.state;
  const tab = (id: typeof section, icon: 'connection' | 'film' | 'play' | 'history' | 'info', label: string) => (
    <button className={section === id ? 'on' : ''} onClick={() => { setSection(id); setConfirm(''); setDone(''); }}><Icon name={icon} size={18} />{label}</button>
  );
  const onOff = (label: string, note: string, value: boolean, set: (v: boolean) => void) => (
    <div className="line-item">
      <div><b>{label}</b><small>{note}</small></div>
      <button className="btn" role="switch" aria-checked={value} onClick={() => set(!value)}>{value ? 'Açık' : 'Kapalı'}</button>
    </div>
  );
  return (
    <div className="page">
      <div className="settings">
        <nav>
          {tab('sources', 'connection', 'IPTV kaynakları')}
          {tab('tmdb', 'film', 'TMDB')}
          {tab('playback', 'play', 'Oynatma')}
          {tab('history', 'history', 'Geçmiş ve Gizlilik')}
          {tab('about', 'info', 'Hakkında ve Güncellemeler')}
        </nav>
        <div className="panel">
          {section === 'sources' && (<>
            <h2>IPTV kaynakları</h2>
            {s.profiles.map((profile) => (
              <div key={profile.id} className="card">
                <div className="line-item">
                  <div>
                    <b>{profile.name}</b>
                    <small>{profile.source === 'xtream' ? 'Xtream Codes' : 'M3U'}{profile.id === s.activeId ? ', etkin kaynak' : ''}</small>
                  </div>
                  {profile.id === s.activeId
                    ? <button className="btn" disabled={p.listStatus.busy} onClick={p.refresh}>Yenile</button>
                    : <button className="btn" disabled={p.listStatus.busy} onClick={() => p.activate(profile.id)}>Bunu kullan</button>}
                  <button className="btn" onClick={() => setForm(profile)}>Düzenle</button>
                  <button className="btn" onClick={() => { if (confirm === profile.id) { p.removeSource(profile.id); setConfirm(''); } else setConfirm(profile.id); }}>{confirm === profile.id ? 'Silmeyi onayla' : 'Sil'}</button>
                </div>
                {isPlainHttp(profile.url) && (
                  <div className="plain-note line-item">
                    <div><b>Şifresiz bağlantı (HTTP)</b><small>Kullanıcı adın ve parolan, aynı ağdakiler ve internet sağlayıcın tarafından okunabilir.</small></div>
                    {profile.id === s.activeId && <button className="btn" disabled={p.listStatus.busy} onClick={p.tryHttps}>HTTPS ile dene</button>}
                  </div>
                )}
              </div>
            ))}
            {p.listStatus.load && <LoadSteps status={{ ...p.listStatus, load: p.listStatus.load }} />}
            {p.listStatus.message && <p className={`status-line${p.listStatus.error ? ' error' : ''}`} role="status">{p.listStatus.message}</p>}
            {form
              ? <SourceForm key={form === 'new' ? 'new' : form.id} existing={form === 'new' ? null : form} cancel={() => setForm(null)} submit={(d) => { setForm(null); p.saveSource(d); }} />
              : <div><button className="btn primary" onClick={() => setForm('new')}><Icon name="plus" size={17} />Kaynak ekle</button></div>}
            <p className="muted">M3U adresi yanıt vermezse ve adres Xtream bilgisi içeriyorsa Luma aynı sunucuyu Xtream API ile dener. Adresler ve parolalar Anahtar Zinciri’nde saklanır.</p>
          </>)}
          {section === 'tmdb' && (<>
            <h2>TMDB</h2>
            <div className="card form">
              <p className="muted">Posterler, özetler ve oyuncu bilgileri için kendi TMDB anahtarını gir. TMDB’ye yalnızca film ve dizi adları ile yılları gönderilir. Anahtar Anahtar Zinciri’nde saklanır.</p>
              <label>{s.tmdbKey ? 'Anahtar kayıtlı. Değiştirmek için yenisini yaz.' : 'API anahtarı veya okuma jetonu'}<input className="field" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" /></label>
              <div className="actions">
                <button className="btn primary" disabled={!key.trim()} onClick={() => { p.patch({ tmdbKey: key.trim() }); setKey(''); setTmdbNote('Kaydedildi.'); }}>Kaydet</button>
                <button className="btn" disabled={!s.tmdbKey} onClick={() => { setTmdbNote('Deneniyor…'); void p.testTmdb().then(setTmdbNote); }}>Bağlantıyı dene</button>
                <button className="btn" disabled={!s.tmdbKey} onClick={() => { p.patch({ tmdbKey: '' }); setTmdbNote('Anahtar silindi.'); }}>Anahtarı sil</button>
              </div>
              {tmdbNote && <p role="status">{tmdbNote}</p>}
            </div>
            <img className="tmdb-logo" src={tmdbLogo} alt="TMDB" />
            <p className="muted">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
          </>)}
          {section === 'playback' && (<>
            <h2>Oynatma</h2>
            <div className="card">
              <div className="line-item">
                <div><b>Oynatma motoru</b><small>Otomatik: HLS ve MP4 için AVPlayer, diğerleri için libVLC. Biri açamazsa diğeri bir kez denenir.</small></div>
                <select className="field" value={p.engine} onChange={(e) => p.setEngine(e.target.value as EngineChoice)}>
                  <option value="auto">Otomatik</option>
                  <option value="avplayer">Önce AVPlayer</option>
                  <option value="vlc">Önce libVLC</option>
                </select>
              </div>
              <div className="line-item">
                <div><b>Canlı yayın profili</b><small>{(PROFILES[s.playback] ?? PROFILES.balanced).description}</small></div>
                <select className="field" value={s.playback} onChange={(e) => p.patch({ playback: e.target.value as ProfileId })}>
                  {(['balanced', 'stability', 'fast'] as ProfileId[]).map((id) => <option key={id} value={id}>{PROFILES[id].label}</option>)}
                </select>
              </div>
              {onOff('Otomatik yeniden bağlan', 'Yayın koparsa veya donarsa yeniden dener.', s.autoReconnect, (v) => p.patch({ autoReconnect: v }))}
              {onOff('Son kanalı hatırla', 'İzlenen kanallar ana sayfada gösterilir.', s.rememberLast, (v) => p.patch({ rememberLast: v }))}
              {onOff('Sonraki bölüme geç', 'Bölüm bitince sıradaki bölüm başlar.', s.autoNext, (v) => p.patch({ autoNext: v }))}
              {onOff('Açılış animasyonu', 'Luma açılırken Emergence filmi oynar.', s.introAnimation, (v) => p.patch({ introAnimation: v }))}
              {onOff('Açılış sesi', 'Açılış filminin sesi.', s.introSound, (v) => p.patch({ introSound: v }))}
            </div>
          </>)}
          {section === 'history' && (<>
            <h2>Geçmiş ve Gizlilik</h2>
            <div className="card">
              {onOff('Gizli izleme', 'Açıkken yeni arama, kanal, film ve dizi geçmişi ile kaldığın yer kaydedilmez. Mevcut geçmişin silinmez.', s.privateMode, (v) => p.patch({ privateMode: v }))}
            </div>
            <div className="card">
              {HISTORY.map(({ kind, label, note }) => (
                <div key={kind} className="line-item" data-clear={kind}>
                  <div><b>{label}</b><small>{done === kind || done === 'all' ? 'Temizlendi.' : note}</small></div>
                  <button className="btn" onClick={() => setAsking(kind)}>Temizle</button>
                </div>
              ))}
            </div>
            <div className="card">
              <div className="line-item" data-clear="all">
                <div><b>Tüm geçmiş</b><small>Yukarıdakilerin hepsi, tek seferde.</small></div>
                <button className="btn" onClick={() => setAsking('all')}>Tümünü temizle</button>
              </div>
            </div>
            <p className="muted">Luma kullanım verisi, analitik veya telemetri göndermez.</p>
          </>)}
          {section === 'about' && <About />}
        </div>
        {asking && (() => {
          const item = asking === 'all' ? ALL_HISTORY : HISTORY.find((h) => h.kind === asking)!;
          return <ConfirmSheet ask={item.ask} warning={item.warning} cancel={() => setAsking(null)} confirm={() => { setAsking(null); void p.clear(asking).then(() => setDone(asking)); }} />;
        })()}
        <p className="signature">designed &amp; developed by <span>mert hüseyin doğan</span> — luma v{APP_VERSION}</p>
      </div>
    </div>
  );
}
