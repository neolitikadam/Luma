#!/usr/bin/python3
"""End-to-end check of in-app updates, between two throwaway builds.

usage: scripts/test-update.py <media-dir>      (needs build/Luma.app; media-dir as for testserver.mjs)

Copies of build/Luma.app get their own bundle id, a key made for this run, a feed on 127.0.0.1 and a
data folder pinned in their Info.plist. The real app, its data and the production key are not used.
"""
import base64, functools, http.server, os, plistlib, shutil, subprocess, sys, tempfile, threading, time
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MEDIA = sys.argv[1]
TOOLS = f'{REPO}/.build/artifacts/sparkle/Sparkle/bin'
T = tempfile.mkdtemp(prefix='luma-update-test.')
FEED, PORT = f'{T}/feed', 18951
os.makedirs(FEED)
requests = []
failed = passed = 0

def check(name, ok, fact=''):
    global failed, passed
    passed += bool(ok); failed += not ok
    print(f"{'GEÇTİ' if ok else 'KALDI'}  {name}" + (f'  ({fact})' if fact != '' else ''), flush=True)

def keypair(name):
    seed = os.urandom(32)
    path = f'{T}/{name}.key'
    with open(os.open(path, os.O_WRONLY | os.O_CREAT, 0o600), 'w') as f: f.write(base64.b64encode(seed).decode())
    code = 'import CryptoKit; import Foundation; let d = Data(base64Encoded: try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8))!; print(try Curve25519.Signing.PrivateKey(rawRepresentation: d).publicKey.rawRepresentation.base64EncodedString())'
    open(f'{T}/pub.swift', 'w').write(code)
    return path, subprocess.check_output(['swift', f'{T}/pub.swift', path], text=True).strip()

def make(path, version, build, public, data):
    shutil.rmtree(path, ignore_errors=True)
    subprocess.check_call(['ditto', os.environ.get('LUMA_TEST_APP') or f'{REPO}/build/Luma.app', path])
    p = f'{path}/Contents/Info.plist'
    info = plistlib.load(open(p, 'rb'))
    info.update(CFBundleIdentifier='com.luma.macos.updatetest', CFBundleShortVersionString=version, CFBundleVersion=build,
                SUFeedURL=f'http://127.0.0.1:{PORT}/appcast.xml', SUPublicEDKey=public, LumaTestDataDir=data)
    plistlib.dump(info, open(p, 'wb'))
    subprocess.check_call(['codesign', '--force', '--options', 'runtime', '--entitlements', f'{REPO}/Resources/Luma.entitlements', '--sign', '-', path], stderr=subprocess.DEVNULL)

def publish(key, public, data):
    shutil.rmtree(FEED); os.makedirs(FEED)
    new = f'{T}/new/Luma.app'
    make(new, '0.3.1', '9', public, data)
    subprocess.check_call(['ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', new, f'{FEED}/Luma-0.3.1.zip'])
    open(f'{FEED}/Luma-0.3.1.txt', 'w').write('Deneme sürüm notu: daha hızlı açılış.\n')
    subprocess.check_call([f'{TOOLS}/generate_appcast', '--ed-key-file', key, '--maximum-deltas', '0', '--embed-release-notes',
                           '--download-url-prefix', f'http://127.0.0.1:{PORT}/', FEED], stdout=subprocess.DEVNULL)

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): requests.append(self.path)
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store'); super().end_headers()
server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), functools.partial(Handler, directory=FEED))
threading.Thread(target=server.serve_forever, daemon=True).start()
media = subprocess.Popen(['node', f'{REPO}/scripts/testserver.mjs', MEDIA], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

PRE = r'''(async () => {
const call = (type, body = {}) => window.webkit.messageHandlers.luma.postMessage({ ...body, type });
const log = (t) => call('test.log', { text: String(t) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (sel, text) => [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.includes(text));
const wait = async (f, ms = 20000) => { const t0 = Date.now(); let v; while (!(v = f()) && Date.now() - t0 < ms) await sleep(100); return v; };
const click = async (sel, text) => { const e = await wait(() => find(sel, text)); if (!e) throw new Error('missing ' + (text || sel)); e.click(); await sleep(350); };
const type = async (e, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value); e.dispatchEvent(new Event('input', { bubbles: true })); await sleep(350); };
const check = (name, ok, fact = '') => log(`CHECK|${ok ? 1 : 0}|${name}|${fact}`);
const get = () => call('update.get');
const phase = async (p, ms = 40000) => { const t0 = Date.now(); let s; while ((s = await get()).phase !== p && Date.now() - t0 < ms) await sleep(200); return s; };
const about = async () => { await click('[aria-label="Ayarlar"]'); await click('.settings nav button', 'Hakkında ve Güncellemeler'); };
const add = async () => {
  await click('[aria-label="Ayarlar"]'); await click('.btn', 'Kaynak ekle');
  await type(document.querySelectorAll('.form input')[1], 'http://127.0.0.1:18931/playlist.m3u');
  await click('.form .btn.primary');
  return !!(await wait(() => find('.status-line', 'yüklendi'), 40000));
};
await sleep(800);
try {
'''
POST = r'''
} catch (e) { check('betik', false, e && e.message); }
log('DONE');
call('test.quit');
})();'''

def run(data, app, body, timeout=150, after=None):
    open(f'{data}/test.js', 'w').write(PRE + body + POST)
    open(f'{data}/log', 'w').close()
    requests.clear()
    proc = subprocess.Popen(['open', '-n', '-W', app])
    t0, seen = time.time(), 0
    while time.time() - t0 < timeout:
        lines = open(f'{data}/log', errors='replace').read().split('\n')[:-1]
        for line in lines[seen:]:
            if 'LUMA test CHECK|' in line:
                _, ok, name, fact = line.split('LUMA test CHECK|', 1)[0], *line.split('LUMA test CHECK|', 1)[1].split('|', 2)
                check(name, ok == '1', fact)
            elif 'LUMA test MARK ' in line and after: after(line.split('MARK ', 1)[1])
            elif line.endswith('LUMA test DONE'):
                time.sleep(2.5); return
        seen = len(lines)
        time.sleep(0.3)
    check('zaman aşımı', False)
    subprocess.run(['pkill', '-f', f'{app}/Contents/MacOS/Luma'])

def info(app): return plistlib.load(open(f'{app}/Contents/Info.plist', 'rb'))['CFBundleShortVersionString']
def fresh(name):
    subprocess.run(['defaults', 'delete', 'com.luma.macos.updatetest'], stderr=subprocess.DEVNULL)
    d = f'{T}/{name}'; os.makedirs(f'{d}/data'); return f'{d}/data', f'{d}/Luma.app'

try:
    key, public = keypair('good'); other, _ = keypair('other')

    print('== geçerli güncelleme')
    data, app = fresh('valid')
    make(app, '0.3.0', '8', public, data); publish(key, public, data)
    run(data, app, r'''
  if ((await get()).current === '0.3.0') {
    check('temiz ilk açılış: kaynak yok', !(await call('boot')).secrets.includes('127.0.0.1'));
    check('kaynak eklendi', await add());
    await click('.settings nav button', 'TMDB');
    await type(document.querySelector('.panel input[type=password]'), 'synthetic-key');
    await click('.btn', 'Kaydet');
    await call('kv.set', { key: 'luma.updateTest', value: 'korunmali' });
    await click('.tab[title="Ana Sayfa"]');
    const p = await wait(() => document.querySelector('.update-prompt[data-phase="available"]'), 30000);
    check('açılıştan sonra bildirim', !!p);
    check('bildirimde sürüm numarası', !!p && p.textContent.includes('0.3.1'));
    check('bildirimde sürüm notları', !!p && p.textContent.includes('daha hızlı açılış'));
    check('İndir ve Yükle + Daha Sonra', !!find('[data-update="install"]', 'İndir ve Yükle') && !!find('[data-update="later"]', 'Daha Sonra'));
    await sleep(500); await call('test.shot', { name: 'prompt' });
    await click('[data-update="later"]');
    check('Daha Sonra bildirimi kapatır', !!(await wait(() => !document.querySelector('.update-prompt'), 4000)));
    await sleep(2500);
    await about();
    await click('[data-update="check"]');
    check('elle kontrol sürümü bulur', (await phase('available')).version === '0.3.1');
    await sleep(500); await call('test.shot', { name: 'about' });
    await click('.settings [data-update="install"]');
    check('indirildi ve doğrulandı', (await phase('ready', 60000)).phase === 'ready');
    await sleep(6000);
    check('onay olmadan yeniden başlamaz', (await get()).phase === 'ready' && (await get()).current === '0.3.0');
    await call('test.shot', { name: 'ready' });
    find('.settings [data-update="install"]', 'Yeniden Başlat ve Yükle').click();
    await new Promise(() => {});
  } else {
    check('yeni sürüm kendiliğinden açıldı', (await get()).current === '0.3.1', (await get()).build);
    const secrets = (await call('boot')).secrets;
    check('IPTV kaynağı korundu', secrets.includes('127.0.0.1:18931/playlist.m3u'));
    check('TMDB anahtarı korundu', secrets.includes('synthetic-key'));
    check('veritabanı kaydı korundu', (await call('kv.get', { key: 'luma.updateTest' })) === 'korunmali');
  }
''')
    check('diskteki uygulama 0.3.1', info(app) == '0.3.1', info(app))
    check('güncellenen paketin kod imzası geçerli', subprocess.run(['codesign', '--verify', '--deep', '--strict', app]).returncode == 0)

    reject = r'''
    await about();
    await click('[data-update="check"]');
    let s = await phase('available', 25000);
    if (s.phase === 'available') { await click('.settings [data-update="install"]'); s = await phase('error', 60000); }
    check(NAME, s.phase === 'error', s.message);
    check(NAME + ': çalışan sürüm değişmedi', s.current === '0.3.0');
'''
    print('== değiştirilmiş paket')
    data, app = fresh('tampered')
    make(app, '0.3.0', '8', public, data); publish(key, public, data)
    with open(f'{FEED}/Luma-0.3.1.zip', 'r+b') as f:
        f.seek(os.path.getsize(f.name) // 2); b = f.read(1); f.seek(-1, 1); f.write(bytes([b[0] ^ 0xFF]))
    run(data, app, "await call('update.auto', { on: false });" + reject.replace('NAME', "'değiştirilmiş paket reddedildi'"))
    check('değiştirilmiş paket: disk 0.3.0', info(app) == '0.3.0', info(app))

    print('== başka anahtarla imzalı yayın')
    data, app = fresh('foreign')
    make(app, '0.3.0', '8', public, data); publish(other, public, data)
    run(data, app, "await call('update.auto', { on: false });" + reject.replace('NAME', "'yabancı imza reddedildi'"))
    check('yabancı imza: disk 0.3.0', info(app) == '0.3.0', info(app))

    print('== oynatma ve otomatik kontrol ayarı')
    data, app = fresh('idle')
    make(app, '0.3.0', '8', public, data); publish(key, public, data)
    asked = lambda: any('appcast' in r for r in requests)
    def mark(what):
        if what == 'quiet': check('oynatırken otomatik kontrol yok', not asked())
        if what == 'after': check('oynatma bitince kontrol yapılır', asked())
        if what == 'reset': requests.clear()
        if what == 'off': check('ayar kapalıyken ağ sorgusu yok', not asked())
    run(data, app, r'''
    check('kaynak eklendi (oynatma)', await add());
    await click('.tab[title="Canlı TV"]');
    (await wait(() => [...document.querySelectorAll('.crow-main')].find((e) => (e.title || '').split('\n')[0] === 'Test TS'))).click();
    check('yayın oynuyor', !!(await wait(() => document.querySelector('.player .dock') && !document.querySelector('.player-cover'), 30000)));
    call('player.volume', { volume: 0, muted: true });
    await sleep(14000);
    log('MARK quiet'); await sleep(1500);
    await click('.player [aria-label="Geri"]');
    await sleep(9000);
    log('MARK after'); await sleep(1500);
''', after=mark)
    run(data, app, r'''
    await call('update.auto', { on: false });
''', after=mark)
    requests.clear()
    run(data, app, r'''
    check('ayar kalıcı', (await get()).auto === false);
    await sleep(14000);
    log('MARK off'); await sleep(1500);
''', after=mark)
finally:
    media.terminate(); server.shutdown()
    subprocess.run(['defaults', 'delete', 'com.luma.macos.updatetest'], stderr=subprocess.DEVNULL)
    for k in ('good', 'other'):
        if os.path.exists(f'{T}/{k}.key'): os.remove(f'{T}/{k}.key')
print(f'bitti: {passed}/{passed + failed}   klasör: {T}')
sys.exit(1 if failed else 0)
