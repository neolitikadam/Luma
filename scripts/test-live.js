// Regression check of source loading stages, the live player and the performance panel, through the real interface.
// run: scripts/test-live.sh [path/to/Luma.app]   (needs scripts/testserver.mjs running)
(async () => {
  const call = (type, body = {}) => window.webkit.messageHandlers.luma.postMessage({ ...body, type });
  const log = (t) => call('test.log', { text: String(t) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const find = (sel, text) => [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text));
  const wait = async (f, ms = 15000) => { const t0 = Date.now(); let v; while (!(v = f()) && Date.now() - t0 < ms) await sleep(100); return v; };
  const click = async (sel, text) => { const e = await wait(() => find(sel, text)); if (!e) throw new Error('missing ' + (text || sel)); e.click(); await sleep(300); };
  const type = async (e, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); await sleep(120); };
  let failed = 0, n = 0;
  const check = (name, ok, fact = '') => { n++; if (!ok) failed++; log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${name}${fact ? `  (${fact})` : ''}`); };
  const H = 'http://127.0.0.1:18931';
  const add = async (url) => {
    await click('[aria-label="Ayarlar"]');
    while (find('.panel .card .btn', 'Sil')) { await click('.panel .card .btn', 'Sil'); await click('.panel .card .btn', 'Silmeyi onayla'); }
    await click('.btn', 'Kaynak ekle');
    await type(document.querySelectorAll('.form input')[1], url);
    const seen = new Set();
    const watch = new MutationObserver(() => document.querySelectorAll('.load li.now').forEach((e) => seen.add(e.dataset.stage)));
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
    await click('.form .btn.primary');
    await wait(() => find('.status-line', 'yüklendi'), 30000);
    watch.disconnect();
    return seen;
  };
  const row = (label) => document.querySelector(`.perf [data-row="${label}"] dd`)?.textContent ?? '';
  const dump = () => [...document.querySelectorAll('.perf dl > div')].map((e) => `${e.dataset.row}=${e.querySelector('dd').textContent}`).join(' | ');
  const open = async (name) => {
    await click('[aria-label="Kanal listesi"]');
    await click('.drow', name);
  };
  const pictured = () => wait(() => !document.querySelector('.player-cover') && document.querySelector('.dock .res'), 25000);
  try {
    await sleep(800);
    let seen = await add(H + '/broken/get.php?username=test&password=test&type=m3u_plus');
    check('Xtream alternatifine geçiş yazılı', !!find('.load-note', 'Xtream API alternatifine geçildi'));
    seen = await add(H + '/playlist.m3u');
    check('yükleme aşamaları görünüyor', seen.size > 0, [...seen].join(','));
    check('yükleme tamamlandı ve süre', !!find('.load li.past', 'Yükleme tamamlandı') && /Toplam süre \d/.test(find('.load-time')?.textContent ?? ''));
    check('normal yüklemede alternatif notu yok', !find('.load-note'));

    await click('.tab[title="Canlı TV"]');
    // Observed from before the click: a warm engine can have a picture up before the next poll.
    let zapped = false;
    const watcher = new MutationObserver(() => { zapped ||= !!find('.zap', 'Test TS'); });
    watcher.observe(document.body, { childList: true, subtree: true });
    await click('.crow-main', 'Test TS');
    check('kanal geçiş ekranı', !!(await wait(() => zapped, 3000)));
    watcher.disconnect();
    check('TS kanalı görüntü verdi (libVLC)', !!(await pictured()), find('.dock .res')?.textContent);
    check('geçiş ekranı kalktı', !find('.zap'));
    check('çözünürlük gerçek', find('.dock .res')?.textContent === '1920 × 1080');

    await click('[aria-label="Yayın performansı"]');
    await sleep(5500);
    log('libVLC paneli: ' + dump());
    check('panel: çözünürlük', row('Çözünürlük') === '1920 × 1080');
    check('panel: FPS ölçülen', /ölçülen/.test(row('FPS')), row('FPS'));
    check('panel: bitrate ölçülen', /Mb\/sn.*ölçülen/.test(row('Bitrate')), row('Bitrate'));
    check('panel: video codec', row('Video') !== 'Ölçülemiyor', row('Video'));
    check('panel: ses codec', row('Ses') !== 'Ölçülemiyor', row('Ses'));
    check('panel: motor libVLC', row('Motor') === 'libVLC');
    check('panel: çözücü', /Donanım|Yazılım/.test(row('Çözücü')), row('Çözücü'));
    check('panel: açılış süresi', /sn/.test(row('Açılış')), row('Açılış'));
    check('panel: arabellek uydurulmuyor', row('Arabellek') === 'Ölçülemiyor');
    check('panel: CPU', /%\d/.test(row('CPU')), row('CPU'));
    check('panel: RAM', /MB/.test(row('RAM')), row('RAM'));

    let calls = 0;
    const handler = window.webkit.messageHandlers.luma, original = handler.postMessage.bind(handler);
    let wrapped = false;
    try { handler.postMessage = (m) => { if (m.type === 'player.stats') calls++; return original(m); }; wrapped = handler.postMessage !== original; } catch {}
    calls = 0; await sleep(2500);
    const openCalls = calls;
    await click('[aria-label="Yayın performansı"]');
    calls = 0; await sleep(3000);
    check('panel kapalı: DOM yok', !document.querySelector('.perf'));
    check('panel kapalı: ölçüm isteği yok', wrapped && openCalls > 0 && calls === 0, `açıkken ${openCalls}, kapalıyken ${calls}`);

    const fav = () => find('[aria-label="Favori"]').getAttribute('aria-pressed');
    const was = fav();
    await click('[aria-label="Favori"]');
    check('favori', fav() !== was);
    await click('[aria-label="Ses ve altyazı"]');
    check('ses ve altyazı menüsü', !!(await wait(() => find('.menu', 'Altyazı'), 3000)));
    await click('[aria-label="Ses ve altyazı"]');
    check('libVLC: PiP kapalı', find('[aria-label="Resim içinde resim"]').disabled);
    await sleep(4200);
    check('kontroller kendiliğinden gizlendi', !!document.querySelector('.player.idle .player-ui.gone'));
    document.querySelector('.player').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    document.querySelector('.player').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    check('fare ile geri geldi', !!(await wait(() => !document.querySelector('.player-ui.gone'), 2000)));

    await open('Test HLS');
    check('listeden kanal değişti', !!(await wait(() => find('.dock-text b', 'Test HLS'), 5000)));
    check('HLS görüntü verdi (AVPlayer)', !!(await pictured()));
    await click('[aria-label="Yayın performansı"]');
    await sleep(4500);
    log('AVPlayer paneli: ' + dump());
    check('panel: motor AVPlayer', row('Motor') === 'AVPlayer');
    check('panel: AVPlayer çözücü iddiası yok', row('Çözücü') === 'Ölçülemiyor');
    check('AVPlayer: PiP açık', !find('[aria-label="Resim içinde resim"]').disabled);

    await open('Test kopan');
    check('kopan kanal açıldı', !!(await pictured()));
    if (!document.querySelector('.perf')) await click('[aria-label="Yayın performansı"]');
    const counted = await wait(() => /^[1-9]/.test(row('Donma')) && /^[1-9]/.test(row('Yeniden bağlantı')), 60000);
    check('donma / yeniden bağlantı sayılıyor', !!counted, `Donma=${row('Donma')}, Yeniden bağlantı=${row('Yeniden bağlantı')}`);

    await click('[aria-label="Geri"]');
    check('oynatıcıdan çıkış', !!(await wait(() => !document.querySelector('.player'), 4000)));
    await click('.tab[title="Filmler"]');
    await click('.poster');
    await click('.btn.primary', 'Oynat');
    check('film: zaman çizgisi', !!(await wait(() => document.querySelector('.timeline'), 8000)));
    check('film: konum ilerliyor', !!(await wait(() => Number(document.querySelector('.timeline input')?.value) >= 3, 25000)));
    check('film: canlı paneli yok', !find('[aria-label="Yayın performansı"]') && !document.querySelector('.perf'));
    await click('[aria-label="Geri"]');
  } catch (e) { failed++; log('KALDI istisna: ' + e.message); }
  log(`bitti: ${n - failed}/${n}`);
  call('test.quit');
})();
