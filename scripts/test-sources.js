// Adds IPTV sources through the real interface and reports what the user would see.
// run: scripts/test-sources.sh [path/to/Luma.app]   (needs scripts/testserver.mjs running)
(async () => {
  const call = (type, body = {}) => window.webkit.messageHandlers.luma.postMessage({ ...body, type });
  const log = (t) => call('test.log', { text: String(t) });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const find = (sel, text) => [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text));
  const click = async (sel, text) => { let e; for (let i = 0; i < 50 && !(e = find(sel, text)); i++) await sleep(100); if (!e) throw new Error('missing ' + (text || sel)); e.click(); await sleep(250); };
  const type = async (e, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); await sleep(120); };
  const H = 'http://127.0.0.1:18931';
  const loaded = /yüklendi\./;
  const m3u = (url) => ({ url });
  const xt = (server, pass = 'test', user = 'test') => ({ server, user, pass });
  const cases = [
    ['M3U, düz adres', m3u(H + '/playlist.m3u'), loaded],
    ['M3U, başında görünmez karakter', m3u('‎' + H + '/playlist.m3u'), loaded],
    ['M3U, http:// yazılmadan', m3u('127.0.0.1:18931/playlist.m3u'), loaded],
    ['M3U, yönlendirmeli', m3u(H + '/redirect/playlist.m3u'), loaded],
    ['M3U, yalnızca tarayıcı kimliği kabul eden', m3u(H + '/ua/playlist.m3u'), loaded],
    ['M3U, ilk yanıt 100 sn sonra', m3u(H + '/slow/playlist.m3u'), loaded],
    ['M3U 502, Xtream alternatifi', m3u(H + '/broken/get.php?username=test&password=test&type=m3u_plus'), /Xtream API kullanıldı/],
    ['Xtream, doğru', xt(H), loaded],
    ['Xtream, http:// yazılmadan', xt('127.0.0.1:18931'), loaded],
    ['Xtream, parolanın sonunda boşluk', xt(H, 'test '), loaded],
    ['Xtream, kullanıcı adında görünmez karakter', xt(H, 'test', 'test​'), loaded],
    ['Xtream, sunucuda görünmez karakter', xt('\u200e127.0.0.1:18931'), loaded],
    ['Xtream, yalnızca tarayıcı kimliği kabul eden', xt('http://127.0.0.1:18932'), loaded],
    ['Xtream, dizi listesi yanıt vermiyor', xt('http://127.0.0.1:18933'), loaded],
    ['Xtream, yanlış parola', xt(H, 'yanlis-parola'), /parolayı reddetti/],
    ['M3U, 401', m3u(H + '/status/401'), /Kimlik doğrulaması reddedildi/],
    ['M3U, web sayfası', m3u(H + '/html'), /web sayfası/],
    ['M3U, kapalı port', m3u('http://127.0.0.1:1/x.m3u'), /bağlantıyı reddetti/],
    ['M3U, olmayan alan adı', m3u('http://luma-test.invalid/x.m3u'), /bulunamadı \(DNS\)/],
    ['M3U, geçersiz adres', m3u('merhaba dünya'), /geçerli bir adres değil/],
  ];
  const outcome = () => {
    const alert = find('.form [role=alert]');
    if (alert) return alert.textContent;
    const line = find('.panel .status-line');
    return line ? line.textContent : null;
  };
  const reset = async () => {
    if (find('.form')) await click('.form .btn', 'Vazgeç');
    while (find('.panel .card .btn', 'Sil')) { await click('.panel .card .btn', 'Sil'); await click('.panel .card .btn', 'Silmeyi onayla'); }
  };
  let failed = 0;
  try {
    await sleep(800);
    await click('[aria-label="Ayarlar"]');
    for (const [name, input, expected] of cases) {
      await reset();
      await click('.btn', 'Kaynak ekle');
      if (input.url !== undefined) await type(document.querySelectorAll('.form input')[1], input.url);
      else {
        await click('.form .chip', 'Xtream Codes');
        const f = document.querySelectorAll('.form input');
        await type(f[1], input.server); await type(f[2], input.user); await type(f[3], input.pass);
      }
      const t0 = Date.now();
      await click('.form .btn.primary');
      let said = null;
      while (Date.now() - t0 < 215000 && !(said = outcome())) await sleep(200);
      said = said ?? '(215 saniyede sonuç yok)';
      const ok = expected.test(said);
      if (!ok) failed++;
      log(`${ok ? 'GEÇTİ' : 'KALDI'}  ${name}  [${Math.round((Date.now() - t0) / 1000)} sn]  ${said}`);
    }
    log(`bitti: ${cases.length - failed}/${cases.length}`);
  } catch (e) { log('KALDI istisna: ' + e.message); }
  call('test.quit');
})();
