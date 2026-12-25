/** Full-window player. The video itself is a native view under this transparent page. */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PlaybackController, type Snapshot } from './core/player/PlaybackController.ts';
import { createNativeEngine } from './core/player/nativeEngine.ts';
import { streamCandidates } from './core/player/candidates.ts';
import { probeStatus } from './core/player/probe.ts';
import { PROFILES, type ProfileId } from './core/player/profiles.ts';
import { avoidHls, channelKey, loadHistory, record, saveHistory } from './core/player/history.ts';
import { VodController, type VodSnapshot } from './core/vod/VodController.ts';
import { createVideoEngine } from './core/vod/videoEngine.ts';
import { episodeKey, saveProgress } from './core/storage/watch.ts';
import { step } from './core/playlist/library.ts';
import { nowNext, clock, type Guide } from './core/epg/xmltv.ts';
import type { Channel } from './core/playlist/types.ts';
import type { AppState } from './core/storage/state.ts';
import { timecode } from './core/ui/format.ts';
import { call, media, onPlayer, onPower, store, type PlayerEvent } from './native.ts';
import { Icon, Logo } from './ui.tsx';
import type { IconName } from './core/ui/Icon.tsx';
import { STREAM_HISTORY_KEY } from './privacy.ts';
import { ChannelDrawer } from './player/ChannelDrawer.tsx';
import { PerfPanel } from './player/PerfPanel.tsx';
import { useGlass } from './player/glass.ts';
import { noStalls, trackStall } from './player/stats.ts';
import type { VodRequest } from './screens/Library.tsx';

export type Watching =
  | { kind: 'live'; channel: Channel; queue: Channel[] }
  | ({ kind: 'vod' } & VodRequest);

const HISTORY_KEY = STREAM_HISTORY_KEY;
const VOLUME_KEY = 'luma.volume';

interface Props {
  watching: Watching;
  state: AppState;
  guide: Guide | null;
  fullscreen: boolean;
  favorite: boolean;
  toggleFavorite: () => void;
  change: (w: Watching) => void;
  close: () => void;
}

type Tracks = Awaited<ReturnType<typeof media.tracks>>;

function useLive(props: Props) {
  const ref = useRef<PlaybackController | null>(null);
  const stateRef = useRef(props.state);
  stateRef.current = props.state;
  if (!ref.current) {
    let history = loadHistory(HISTORY_KEY, store);
    ref.current = new PlaybackController(createNativeEngine(), {
      autoReconnect: () => stateRef.current.autoReconnect,
      isOnline: () => navigator.onLine,
      tuning: () => PROFILES[stateRef.current.playback as ProfileId] ?? PROFILES.balanced,
      probe: probeStatus,
      avoidHls: (listed) => avoidHls(history[channelKey(listed)], Date.now()),
      onResult: (listed, form, ok, startupMs) => {
        if (stateRef.current.privateMode) return;
        history = record(history, channelKey(listed), { form, ok, startupMs } as Parameters<typeof record>[2], Date.now());
        saveHistory(HISTORY_KEY, history, store);
      },
    });
  }
  return ref.current;
}

export function Player(props: Props) {
  const { watching } = props;
  const live = useLive(props);
  const vod = useRef<VodController | null>(null);
  const vodKey = useRef('');
  const privateMode = useRef(false);
  privateMode.current = props.state.privateMode;
  if (!vod.current) {
    vod.current = new VodController(createVideoEngine(), (position, duration) => {
      if (vodKey.current && !privateMode.current) saveProgress(store, props.state.activeId, vodKey.current, position, duration);
    });
  }
  const v = vod.current;
  const liveState = useSyncExternalStore<Snapshot>(useCallback((f) => live.subscribe(f), [live]), () => live.getSnapshot());
  const [vodState, setVodState] = useState<VodSnapshot>(() => v.snapshot());
  useEffect(() => v.subscribe(setVodState), [v]);

  const [idle, setIdle] = useState(false);
  const [menu, setMenu] = useState(false);
  const [tracks, setTracks] = useState<Tracks>({ audio: [], subtitle: [] });
  const [info, setInfo] = useState<Extract<PlayerEvent, { event: 'playing' }> | null>(null);
  const [picture, setPicture] = useState(false);
  const [volume, setVolume] = useState(() => Math.min(1, Math.max(0, Number(store.getItem(VOLUME_KEY) ?? 1) || 0)));
  const [muted, setMuted] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [perf, setPerf] = useState(false);
  const [hover, setHover] = useState(false);
  const [slow, setSlow] = useState(false);
  const stalls = useRef(noStalls);
  const startAt = useRef(0);

  const isLive = watching.kind === 'live';
  const url = watching.kind === 'live' ? watching.channel.url : watching.version.url;

  useEffect(() => onPlayer((e) => {
    if (e.event === 'playing') {
      setInfo(e);
      setPicture(true);
    }
  }), []);

  useEffect(() => {
    setPicture(false);
    setInfo(null);
    setMenu(false);
    stalls.current = noStalls;
    if (watching.kind === 'live') {
      vodKey.current = '';
      live.play(streamCandidates(url));
      return () => live.stop();
    }
    const e = watching.episode;
    vodKey.current = e ? episodeKey(watching.title.id, e.season, e.episode) : watching.title.id;
    startAt.current = watching.startAt;
    v.open(url, watching.startAt);
    return () => {
      v.save();
      v.stop();
      vodKey.current = '';
    };
  }, [url]);

  useEffect(() => {
    media.volume(volume, muted);
    const timer = setTimeout(() => store.setItem(VOLUME_KEY, String(volume)), 400);
    return () => clearTimeout(timer);
  }, [volume, muted]);

  useEffect(() => {
    const online = () => live.setOnline(navigator.onLine);
    window.addEventListener('online', online);
    window.addEventListener('offline', online);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', online);
    };
  }, [live]);

  // Sleep releases the stream. On wake live television reopens; a film waits for Play.
  useEffect(() => onPower((asleep) => {
    if (isLive) {
      if (asleep) {
        live.suspend();
        setPicture(false);
      } else live.resume();
    } else if (asleep) v.suspend();
  }), [isLive, live, v]);

  // During render, so the panel shows the interruption in the same frame. Same status twice changes nothing.
  stalls.current = trackStall(stalls.current, liveState.status, Date.now());

  // Short hiccups pass without any overlay.
  const waiting = watching.kind === 'live' && liveState.status === 'buffering';
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), 1200);
    return () => clearTimeout(timer);
  }, [waiting, url]);

  // Autoplay of the next episode.
  const ended = !isLive && vodState.status === 'ended';
  const next = watching.kind === 'vod' && watching.episode
    ? watching.episodes[watching.episodes.findIndex((e) => e.season === watching.episode!.season && e.episode === watching.episode!.episode) + 1] ?? null
    : null;
  const playNext = () => watching.kind === 'vod' && next && props.change({ ...watching, episode: next, version: next.versions[0], startAt: 0 });
  useEffect(() => {
    if (!ended || !next || !props.state.autoNext) return;
    const timer = setTimeout(playNext, 5000);
    return () => clearTimeout(timer);
  }, [ended]);

  const wake = useRef(() => {});
  useEffect(() => {
    let timer = 0;
    let hidden = false;
    wake.current = () => {
      if (hidden) {
        hidden = false;
        setIdle(false);
        void call('window.buttons', { visible: true });
      }
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        hidden = true;
        setIdle(true);
        void call('window.buttons', { visible: false });
      }, 3000);
    };
    wake.current();
    return () => {
      clearTimeout(timer);
      void call('window.buttons', { visible: true });
    };
  }, []);

  const zap = (delta: number) => {
    if (watching.kind !== 'live') return;
    const channel = step(watching.queue, watching.channel.id, delta);
    if (channel) props.change({ ...watching, channel });
  };
  const paused = vodState.status === 'paused' || vodState.status === 'suspended';

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key;
      // Typing in the channel search belongs to the field.
      if (k !== 'Escape' && (e.target as HTMLElement).closest?.('input[type=search]')) return;
      let handled = true;
      if (k === 'Escape') {
        if (menu) setMenu(false);
        else if (drawer) setDrawer(false);
        else props.close();
      } else if (isLive && k === 'l' && !e.metaKey && !e.ctrlKey) {
        setMenu(false);
        setDrawer((x) => !x);
      } else if (isLive && k === 'i' && !e.metaKey && !e.ctrlKey) setPerf((x) => !x);
      else if (k === 'f' && !e.metaKey && !e.ctrlKey) void call('window.fullscreen');
      else if (k === 'm' && !e.metaKey) setMuted((x) => !x);
      else if (k === 'ArrowUp' && !e.metaKey) setVolume((x) => Math.min(1, x + 0.05));
      else if (k === 'ArrowDown' && !e.metaKey) setVolume((x) => Math.max(0, x - 0.05));
      // Arrow keys alone never change the channel.
      else if (isLive && (k === 'PageUp' || (k === 'ArrowUp' && e.metaKey))) zap(-1);
      else if (isLive && (k === 'PageDown' || (k === 'ArrowDown' && e.metaKey))) zap(1);
      else if (!isLive && k === ' ') v.toggle();
      else if (!isLive && k === 'ArrowLeft') v.seekBy(-10);
      else if (!isLive && k === 'ArrowRight') v.seekBy(10);
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
        wake.current();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const openMenu = () => {
    if (menu) return setMenu(false);
    setDrawer(false);
    void media.tracks().then((t) => {
      setTracks(t);
      setMenu(true);
    });
  };
  const pick = (kind: 'audio' | 'subtitle', id: number) => {
    media.select(kind, id);
    setMenu(false);
  };

  const button = (label: string, hint: string, icon: IconName, run: () => void, on = false, size = 19) => (
    <button className={`round${on ? ' on' : ''}`} onClick={run} title={hint} aria-label={label}><Icon name={icon} size={size} /></button>
  );
  const sound = (
    <>
      {button('Ses', muted ? 'Sesi aç (M)' : 'Sesi kapat (M)', muted || !volume ? 'muted' : 'audio', () => setMuted(!muted))}
      <input className="volume" type="range" aria-label="Ses düzeyi" min={0} max={1} step={0.02} value={volume} style={{ ['--fill' as string]: `${volume * 100}%` }}
        onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }} onPointerUp={(e) => e.currentTarget.blur()} />
    </>
  );
  const windowControls = (
    <>
      <button className="round" onClick={() => media.pip()} disabled={!info?.pip || !picture} title={info && !info.pip ? 'Resim içinde resim yalnızca AVPlayer ile çalışır' : 'Resim içinde resim'} aria-label="Resim içinde resim"><Icon name="pip" size={19} /></button>
      {button('Tam ekran', props.fullscreen ? 'Tam ekrandan çık (F)' : 'Tam ekran (F)', props.fullscreen ? 'fullscreenExit' : 'fullscreen', () => void call('window.fullscreen'))}
    </>
  );

  let message: { text: string; retry?: () => void; busy?: boolean } | null = null;
  /** A channel that has no picture yet: shown as the switch screen instead of a message. */
  let opening = '';
  if (watching.kind === 'live') {
    const s = liveState.status;
    if (s === 'offline') message = { text: 'İnternet bağlantısı yok. Bağlantı gelince yeniden denenecek.' };
    else if (s === 'failed') message = { text: liveState.lastError || 'Yayın açılamadı.', retry: () => live.retry() };
    else if (!picture) opening = s === 'reconnecting' ? 'Yeniden bağlanılıyor' : 'Yayın açılıyor';
    else if (s === 'reconnecting') message = { text: 'Yeniden bağlanılıyor…', busy: true };
    else if ((s === 'buffering' && slow) || s === 'loading') message = { text: 'Yayın bekleniyor…', busy: true };
  } else {
    const s = vodState.status;
    if (s === 'loading' && !picture) message = { text: 'Video açılıyor…', busy: true };
    else if (s === 'buffering') message = { text: 'Arabelleğe alınıyor…', busy: true };
    else if (s === 'reconnecting') message = { text: 'Yeniden bağlanılıyor…', busy: true };
    else if (s === 'failed') message = { text: 'Video açılamadı. Bağlantıyı kontrol edip yeniden dene.', retry: () => v.open(url, vodState.position || startAt.current) };
  }

  const title = watching.kind === 'live' ? watching.channel.name : watching.title.name;
  let subtitle = '';
  let programme: { title: string; start: number; stop: number } | null = null;
  if (watching.kind === 'live') {
    programme = (props.guide ? nowNext(props.guide, watching.channel.id, Date.now()).now : null) ?? null;
    subtitle = programme ? `${clock(programme.start)}–${clock(programme.stop)}  ${programme.title}` : watching.channel.group;
  } else if (watching.episode) subtitle = `${watching.episode.season}. sezon, ${watching.episode.episode}. bölüm${watching.episode.title ? `  ${watching.episode.title}` : ''}`;

  const hidden = idle && !menu && !drawer && !hover && !message;
  // Blur only over a running picture; the switch screen and black frames need none.
  useGlass(picture);

  const duration = vodState.duration;
  const position = scrub ?? vodState.target ?? vodState.position;
  const fullScreen = () => void call('window.fullscreen');
  const background = (e: React.MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    fullScreen();
  };
  return (
    <div className={`player${hidden ? ' idle' : ''}`} onMouseMove={() => wake.current()} onDoubleClick={background}
      onWheel={(e) => {
        // A sideways swipe on the trackpad scrubs a film; steps add up and are applied once it rests.
        if (isLive || menu || Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) < 2) return;
        wake.current();
        v.seekBy(Math.max(-30, Math.min(30, e.deltaX * 0.15)));
      }}>
      {!picture && <div className="player-cover" />}
      {watching.kind === 'live' && opening && (
        <div className="zap" key={watching.channel.id} role="status">
          <Logo channel={watching.channel} />
          <b>{watching.channel.name}</b>
          <small>{opening}</small>
          <i />
        </div>
      )}
      <div className={`player-ui${hidden ? ' gone' : ''}`} onDoubleClick={background} onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
        <div className="player-top" data-drag>
          <button className="round" onClick={props.close} aria-label="Geri" title="Geri (Esc)"><Icon name="back" size={22} /></button>
          {props.state.privateMode && <span className="private-mark" role="img" aria-label="Gizli izleme açık" title="Gizli izleme açık"><Icon name="eyeOff" size={19} /></span>}
        </div>
        {isLive ? (
          <div className="dock live-dock" data-glass="20" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
            <div className="dock-head">
              <Logo channel={watching.channel} />
              <div className="dock-text">
                <b title={title}>{title}</b>
                <small>
                  {liveState.status === 'playing' && <span className="on-air">Canlı</span>}
                  {info && picture && <span className="res">{info.width} × {info.height}</span>}
                  {subtitle && <span className="what" title={subtitle}>{subtitle}</span>}
                </small>
              </div>
            </div>
            <div className="dock-controls">
              {button('Önceki kanal', 'Önceki kanal (Page Up)', 'previous', () => zap(-1))}
              {button('Sonraki kanal', 'Sonraki kanal (Page Down)', 'next', () => zap(1))}
              {button('Kanal listesi', 'Kanal listesi (L)', 'list', () => { setMenu(false); setDrawer(!drawer); }, drawer)}
              <button className="round" onClick={props.toggleFavorite} title={props.favorite ? 'Favorilerden çıkar' : 'Favorilere ekle'} aria-label="Favori" aria-pressed={props.favorite}><Icon name={props.favorite ? 'heartOn' : 'heart'} size={19} /></button>
              <i className="dock-rule" />
              {sound}
              {button('Ses ve altyazı', 'Ses ve altyazı', 'subtitles', openMenu, menu)}
              <button className={`round${perf ? ' on' : ''}`} onClick={() => setPerf(!perf)} title="Yayın performansı (I)" aria-label="Yayın performansı" aria-pressed={perf}><Icon name="activity" size={19} /></button>
              {windowControls}
            </div>
          </div>
        ) : (
          <div className="dock vod-dock" data-glass="20" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
            <div className="dock-text">
              <b title={title}>{title}</b>
              {subtitle && <small><span className="what" title={subtitle}>{subtitle}</span></small>}
            </div>
            <div className="timeline">
              <span>{timecode(position)}</span>
              <input type="range" aria-label="Konum" min={0} max={Math.max(1, duration)} step={1} value={Math.min(position, Math.max(1, duration))} disabled={!duration}
                style={{ ['--fill' as string]: `${duration ? (position / duration) * 100 : 0}%` }}
                onChange={(e) => setScrub(Number(e.target.value))}
                onPointerUp={(e) => { v.seekTo(Number(e.currentTarget.value)); setScrub(null); (e.currentTarget as HTMLElement).blur(); }} />
              <span className="left">{duration ? `−${timecode(Math.max(0, duration - position))}` : timecode(0)}</span>
            </div>
            <div className="dock-controls">
              <div className="dock-side">{sound}</div>
              <div className="transport">
                {button('10 saniye geri', '10 saniye geri (←)', 'back10', () => v.seekBy(-10), false, 22)}
                <button className="round main" onClick={() => v.toggle()} title={paused ? 'Oynat (Boşluk)' : 'Duraklat (Boşluk)'} aria-label={paused ? 'Oynat' : 'Duraklat'}><Icon name={paused ? 'play' : 'pause'} size={20} /></button>
                {button('10 saniye ileri', '10 saniye ileri (→)', 'forward10', () => v.seekBy(10), false, 22)}
                {next && button('Sonraki bölüm', 'Sonraki bölüm', 'next', playNext)}
              </div>
              <div className="dock-side end">
                {button('Ses ve altyazı', 'Ses ve altyazı', 'subtitles', openMenu, menu)}
                {windowControls}
              </div>
            </div>
          </div>
        )}
      </div>
      {drawer && watching.kind === 'live' && (
        <ChannelDrawer queue={watching.queue} current={watching.channel} guide={props.guide}
          select={(channel) => { setDrawer(false); if (channel.id !== watching.channel.id) props.change({ ...watching, channel }); }} />
      )}
      {perf && isLive && !drawer && <PerfPanel startupMs={liveState.startupMs} reconnects={liveState.reconnects} stalls={stalls.current} opening={info} />}
      {menu && (
        <div className="menu" data-glass="18">
          <h4>Ses</h4>
          {tracks.audio.map((t) => <button key={t.id} onClick={() => pick('audio', t.id)}>{t.name}{t.selected && <Icon name="check" size={16} />}</button>)}
          {!tracks.audio.length && <button disabled className="muted">Yayın ses parçası bildirmiyor</button>}
          <h4>Altyazı</h4>
          {!!tracks.subtitle.length && <button onClick={() => pick('subtitle', -1)}>Kapalı{!tracks.subtitle.some((t) => t.selected) && <Icon name="check" size={16} />}</button>}
          {tracks.subtitle.map((t) => <button key={t.id} onClick={() => pick('subtitle', t.id)}>{t.name}{t.selected && <Icon name="check" size={16} />}</button>)}
          {!tracks.subtitle.length && <button disabled className="muted">Altyazı yok</button>}
        </div>
      )}
      {message && (
        <div className={`player-message${message.retry || message.text.length > 40 ? '' : ' pill'}`} data-glass="22" role="status">
          {message.busy && <span className="spinner" />}
          <span>{message.text}</span>
          {message.retry && <div className="actions"><button className="btn primary" onClick={message.retry}>Yeniden dene</button><button className="btn" onClick={props.close}>Geri dön</button></div>}
        </div>
      )}
      {ended && (
        <div className="player-message">
          <span>{next && props.state.autoNext ? 'Sonraki bölüm birazdan başlıyor…' : 'Video bitti.'}</span>
          <div className="actions">{next && <button className="btn primary" onClick={playNext}>Sonraki bölüm</button>}<button className="btn" onClick={props.close}>Geri dön</button></div>
        </div>
      )}
    </div>
  );
}
