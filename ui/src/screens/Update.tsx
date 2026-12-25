import { useEffect, useState } from 'react';
import { APP_VERSION } from '../core/config.ts';
import { updates, type UpdateState } from '../native.ts';

function useUpdate(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => updates.watch(setState), []);
  return state;
}

function status(u: UpdateState): string {
  switch (u.phase) {
    case 'checking': return 'Güncellemeler kontrol ediliyor…';
    case 'current': return 'Luma güncel.';
    case 'available': return `Luma ${u.version} indirilebilir.`;
    case 'downloading': return `Luma ${u.version} indiriliyor, %${Math.round(u.progress * 100)}`;
    case 'extracting': return 'Güncelleme doğrulanıyor…';
    case 'ready': return `Luma ${u.version} yüklenmeye hazır.`;
    case 'installing': return 'Güncelleme yükleniyor…';
    case 'error': return u.message;
    default: return u.available ? 'Henüz kontrol edilmedi.' : 'Bu kopyada güncelleme denetimi kullanılamıyor.';
  }
}

function Choices({ u }: { u: UpdateState }) {
  if (u.phase !== 'available' && u.phase !== 'ready') return null;
  return (
    <div className="actions">
      <button className="btn primary" data-update="install" onClick={updates.install}>{u.phase === 'ready' ? 'Yeniden Başlat ve Yükle' : 'İndir ve Yükle'}</button>
      <button className="btn" data-update="later" onClick={updates.later}>Daha Sonra</button>
    </div>
  );
}

function Progress({ u }: { u: UpdateState }) {
  if (u.phase !== 'downloading' && u.phase !== 'extracting') return null;
  return <div className="update-bar"><i style={{ transform: `scaleX(${u.progress})` }} /></div>;
}

/** Shown over the browsing screens only; the player never mounts it. */
export function UpdatePrompt() {
  const u = useUpdate();
  if (!u || !['available', 'downloading', 'extracting', 'ready', 'installing'].includes(u.phase)) return null;
  return (
    <aside className="update-prompt" role="dialog" aria-label="Luma güncellemesi" data-phase={u.phase}>
      <h3>{u.phase === 'available' ? `Luma ${u.version} hazır` : status(u)}</h3>
      {u.phase === 'available' && u.notes.trim() && <div className="update-notes">{u.notes.trim()}</div>}
      {u.phase === 'ready' && <p>Yüklemek için Luma kapanıp yeniden açılır. “Daha Sonra” dersen Luma’yı kapattığında yüklenir.</p>}
      <Progress u={u} />
      <Choices u={u} />
    </aside>
  );
}

export function About() {
  const u = useUpdate();
  const busy = !!u && ['checking', 'downloading', 'extracting', 'installing'].includes(u.phase);
  return (<>
    <h2>Hakkında ve Güncellemeler</h2>
    <div className="card">
      <div className="line-item">
        <div>
          <b>Luma {u?.current || APP_VERSION}</b>
          <small role="status" data-update="status">{u ? status(u) : ''}</small>
        </div>
        <button className="btn" data-update="check" disabled={!u?.available || busy} onClick={updates.check}>Güncellemeleri Kontrol Et</button>
      </div>
      {u && <Progress u={u} />}
      {u?.phase === 'available' && u.notes.trim() && <div className="update-notes about-notes">{u.notes.trim()}</div>}
      {u && <Choices u={u} />}
    </div>
    <div className="card">
      <div className="line-item">
        <div><b>Güncellemeleri otomatik kontrol et</b><small>Luma açıldıktan kısa süre sonra bir kez bakar. İndirme ve yükleme her zaman sana sorulur.</small></div>
        <button className="btn" role="switch" data-update="auto" aria-checked={!!u?.auto} disabled={!u} onClick={() => updates.auto(!u?.auto)}>{u?.auto ? 'Açık' : 'Kapalı'}</button>
      </div>
    </div>
    <div className="card">
      <div className="line-item">
        <div><b>Geliştirici</b><small>Mert Hüseyin Doğan{u?.build ? `. Sürüm ${u.current}, derleme ${u.build}.` : ''}</small></div>
      </div>
      <div className="line-item">
        <div><b>Açık kaynak bileşenler</b><small>Luma; libVLC, FFmpeg ve Sparkle kullanır. Lisans metinleri uygulama paketinde, Contents/Resources/licenses klasöründedir.</small></div>
      </div>
    </div>
  </>);
}
