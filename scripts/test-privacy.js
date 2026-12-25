// Regression check of history clearing, private viewing, redirect/TLS protection and bridge isolation, through the real interface.
// run: scripts/test-privacy.sh [path/to/Luma.app]   (needs scripts/testserver.mjs running)
(async () => {
  const call = (type, body = {}) => window.webkit.messageHandlers.luma.postMessage({ ...body, type });
  const log = (t) => call('test.log', { text: String(t) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const find = (sel, text) => [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text));
  const wait = async (f, ms = 15000) => { const t0 = Date.now(); let v; while (!(v = f()) && Date.now() - t0 < ms) await sleep(100); return v; };
  const click = async (sel, text) => { const e = await wait(() => find(sel, text)); if (!e) throw new Error('missing ' + (text || sel)); e.click(); await sleep(350); };
  const type = async (e, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); await sleep(200); };
  let failed = 0, n = 0;
  const check = (name, ok, fact = '') => { n++; if (!ok) failed++; log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${name}${fact ? `  (${fact})` : ''}`); };
  const H = 'http://127.0.0.1:18931', SECRET = 'gizliparola';
  const get = async (key) => { const v = await call('kv.get', { key }); return v === null ? null : JSON.parse(v); };
  const records = async () => {
    await sleep(900);
    const s = (await get('luma.v2')) || {}, p = s.profiles?.[0] || {};
    let watch = {};
    for (const k of await call('kv.keys', { prefix: 'luma.watch.' })) watch = { ...watch, ...(await get(k)) };
    return { search: (s.recentSearches || []).length, channels: (p.recents || []).length, watch: Object.keys(watch).length,
      performance: (await get('luma.streamHistory')) ? 1 : 0, favorites: (p.favorites || []).length, myList: (p.myList || []).length };
  };
  const settings = async (section) => { await click('[aria-label="Ayarlar"]'); await click('.settings nav button', section); };
  const tryList = async (url) => {
    await settings('IPTV kaynakları');
    if (find('.panel .card .btn', 'Düzenle')) await click('.panel .card .btn', 'Düzenle'); else await click('.btn', 'Kaynak ekle');
    await type(document.querySelectorAll('.form input')[1], url);
    await click('.form .btn.primary');
    await sleep(500);
    return (await wait(() => { const line = find('.status-line'); return line && line.textContent; }, 30000)) || '';
  };
  const use = async () => {
    await click('[aria-label="Arama"]');
    const field = await wait(() => document.querySelector('.search-field'));
    await type(field, 'deneme');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await click('.tab[title="Canlı TV"]');
    await click('.crow-main', 'Test HLS');
    await wait(() => !document.querySelector('.player-cover'), 25000);
    await sleep(2500);
    await click('[aria-label="Geri"]');
    await click('.tab[title="Filmler"]');
    await click('.poster');
    await click('.btn.primary');
    const line = await wait(() => { const i = document.querySelector('.timeline input'); return i && Number(i.max) > 5 && i; }, 25000);
    if (!line) throw new Error('film açılmadı');
    const d = Number(line.max);
    await type(line, String(d > 45 ? 40 : Math.floor(d * 0.97)));
    line.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await sleep(3500);
    await click('[aria-label="Geri"]');
    await sleep(500);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(300);
  };
  const clear = async (kind, confirm = true) => {
    await settings('Geçmiş ve Gizlilik');
    await click(`[data-clear="${kind}"] .btn`);
    if (!find('.confirm')) throw new Error('onay penceresi yok');
    await click('.confirm .btn', confirm ? 'Temizle' : 'Vazgeç');
    return records();
  };
  try {
    await sleep(800);
    check('menü sırası', [...document.querySelectorAll('.capsule .tab')].map((e) => e.title).join(' | ') === 'Ana Sayfa | Canlı TV | Spor | Filmler | Diziler');
    check('sağ ikonlar', [...document.querySelectorAll('.top-icons .round')].map((e) => e.title).join(' | ') === 'Arama | Devam et | Listem | Ayarlar');

    let message = await tryList(`${H}/xr/cross/get.php?username=test&password=${SECRET}`);
    check('kimlik bilgili yönlendirme başka porta gitmiyor', message.includes('yönlendirmek istedi'), message);
    check('diğer port parolayı hiç görmedi', (await (await fetch(`${H}/xr/hits`)).text()) === '0');
    message = await tryList(`${H}/xr/same/get.php?username=test&password=${SECRET}`);
    check('aynı sunucu içinde yönlendirme çalışıyor', /yüklendi\./.test(message), message);
    message = await tryList(`${H}/xr/clean/get.php?username=test&password=${SECRET}`);
    check('kimlik bilgisiz başka porta yönlendirme çalışıyor', /yüklendi\./.test(message), message);
    message = await tryList('https://127.0.0.1:18934/playlist.m3u');
    check('geçersiz TLS sertifikası reddediliyor', message.includes('HTTPS bağlantısı kurulamadı'), message);
    message = await tryList(`${H}/playlist.m3u`);
    check('HTTP kaynak hâlâ yükleniyor', /yüklendi\./.test(message), message);
    check('şifresiz bağlantı uyarısı', !!find('.plain-note', 'Şifresiz bağlantı'));
    check('HTTPS ile dene düğmesi', !!find('.plain-note .btn', 'HTTPS ile dene'));
    await click('.plain-note .btn');
    message = (await wait(() => find('.status-line.error')?.textContent, 30000)) || '';
    check('HTTPS yoksa kaynak HTTP olarak kalıyor', !!message && !!find('.plain-note', 'Şifresiz bağlantı'));

    const nav = document.querySelector('.settings nav button'), icon = nav.querySelector('.icon').getBoundingClientRect();
    check('ayar menüsü tıklama alanı', nav.getBoundingClientRect().height >= 44, Math.round(nav.getBoundingClientRect().height) + ' px');
    check('ayar menüsü logo hizasında', Math.abs(icon.left - 92) <= 3, Math.round(icon.left) + ' px');

    // Things that must survive every clear.
    await settings('TMDB');
    await type(document.querySelector('.form input'), 'tmdbgizlianahtar');
    await click('.form .btn.primary');
    await click('.tab[title="Filmler"]');
    await click('.poster');
    await click('.btn', 'Listeme ekle');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await click('.tab[title="Canlı TV"]');
    await click('.crow-main', 'Test HLS');
    await click('[aria-label="Favori"]');
    await click('[aria-label="Geri"]');
    await clear('all');
    let r = await records();
    check('hazırlık: favori ve Listem var', r.favorites === 1 && r.myList === 1);

    await settings('Geçmiş ve Gizlilik');
    await click('.line-item .btn[role="switch"]');
    check('gizli mod ikonu', !!(await wait(() => find('.top-icons .private-mark'), 3000)));
    await use();
    r = await records();
    check('gizli mod: arama kaydedilmedi', r.search === 0);
    check('gizli mod: kanal kaydedilmedi', r.channels === 0);
    check('gizli mod: film konumu kaydedilmedi', r.watch === 0);
    check('gizli mod: performans geçmişi kaydedilmedi', r.performance === 0);

    await settings('Geçmiş ve Gizlilik');
    await click('.line-item .btn[role="switch"]');
    check('gizli mod kapanınca ikon yok', !!(await wait(() => !document.querySelector('.private-mark'), 3000)));
    await use();
    r = await records();
    check('normal mod: arama kaydedildi', r.search === 1);
    check('normal mod: kanal kaydedildi', r.channels === 1);
    check('normal mod: film kaydedildi', r.watch === 1, JSON.stringify(r));
    check('normal mod: performans geçmişi kaydedildi', r.performance === 1);

    await settings('Geçmiş ve Gizlilik');
    await click('.line-item .btn[role="switch"]');
    r = await records();
    check('gizli modu açmak mevcut geçmişi silmiyor', r.search === 1 && r.channels === 1 && r.watch === 1 && r.performance === 1);
    await click('.line-item .btn[role="switch"]');

    r = await clear('search', false);
    check('Vazgeç hiçbir şey silmiyor', r.search === 1);
    r = await clear('search');
    check('yalnız arama geçmişi silindi', r.search === 0 && r.channels === 1 && r.watch === 1 && r.performance === 1);
    r = await clear('channels');
    check('yalnız kanal geçmişi silindi', r.channels === 0 && r.watch === 1 && r.performance === 1);
    r = await clear('performance');
    check('yalnız performans geçmişi silindi', r.performance === 0 && r.watch === 1);
    r = await clear('images');
    check('görsel önbelleği geçmişe dokunmuyor', r.watch === 1);
    await clear('continue');
    r = await clear('watched');
    check('devam et + izleme geçmişi silindi', r.watch === 0);
    await use();
    r = await clear('all');
    check('tüm geçmiş silindi', r.search + r.channels + r.watch + r.performance === 0);
    check('favoriler ve Listem korundu', r.favorites === 1 && r.myList === 1);
    await settings('TMDB');
    check('TMDB anahtarı korundu', !!find('.form label', 'Anahtar kayıtlı'));
    await settings('IPTV kaynakları');
    check('IPTV kaynağı korundu', !!find('.panel .card b', 'M3U kaynağı'));

    // Bridge isolation.
    location.href = H + '/html';
    await sleep(1500);
    check('harici sayfaya gidilemiyor', location.href === 'luma://app/index.html');
    check('yeni pencere açılamıyor', !window.open(H + '/html'));
    const frame = document.createElement('iframe');
    frame.src = H + '/html';
    document.body.appendChild(frame);
    await sleep(1200);
    let framed = false;
    try { framed = !!frame.contentDocument?.body?.textContent?.includes('panel'); } catch { framed = true; }
    check('çerçeve içinde harici sayfa yüklenmiyor', !framed);
    frame.remove();
    check('tanımsız köprü komutu reddediliyor', await call('shell.run').then(() => false, () => true));
    log('maske denemesi http://kisi:maskelenecek1@ornek.test/get.php?password=maskelenecek2 token=maskelenecek3');
  } catch (e) { failed++; log('KALDI istisna: ' + e.message); }
  log(`bitti: ${n - failed}/${n}`);
  call('test.quit');
})();
