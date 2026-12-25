#!/usr/bin/env python3
"""Publishes build/release/<version>/ as a GitHub Release of neolitikadam/luma-releases.

Nothing leaves this Mac until the checks pass AND the owner types YAYINLA in the terminal.
The release is created as a draft, filled, verified and only then made public, so an
installed Luma never sees a half-uploaded update.

The GitHub token is read from the login Keychain (see docs/yayinlama.md). It is never
printed, written to a file or put on a command line. Only the files listed in the summary
are uploaded; the source repository is never touched.

usage: /usr/bin/python3 -I scripts/publish.py            checks, summary, asks
       /usr/bin/python3 -I scripts/publish.py --check    checks only, no network, no token
"""
import base64, hashlib, json, os, plistlib, re, subprocess, sys, tempfile, urllib.error, urllib.parse, urllib.request

OWNER, REPO = 'neolitikadam', 'luma-releases'
KEYCHAIN_SERVICE = 'Luma GitHub Release'
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Test hook: a mock API on this machine, with a fake token.
mock = os.environ.get('LUMA_PUBLISH_MOCK', '')
if mock and not re.fullmatch(r'http://127\.0\.0\.1:\d+', mock):
    sys.exit('LUMA_PUBLISH_MOCK yalnızca 127.0.0.1 olabilir.')
API = mock or 'https://api.github.com'
UPLOADS = mock or 'https://uploads.github.com'


def stop(message):
    sys.exit(f'\nYayınlanmadı: {message}')


def preflight():
    info = plistlib.load(open(f'{root}/Resources/Info.plist', 'rb'))
    version, build = info['CFBundleShortVersionString'], info['CFBundleVersion']
    out = f'{root}/build/release/{version}'
    name = f'Luma-{version}-arm64'
    files = [f'{out}/{name}.dmg', f'{out}/{name}.zip', f'{out}/appcast.xml']
    for f in files:
        if not os.path.isfile(f):
            stop(f'{os.path.relpath(f, root)} yok. Önce ./scripts/release.sh çalıştır.')

    # What users will run is what is inside the ZIP and the DMG, so those are what is checked.
    with tempfile.TemporaryDirectory(prefix='luma-publish-') as tmp:
        subprocess.run(['ditto', '-x', '-k', files[1], f'{tmp}/zip'], check=True)
        mount = f'{tmp}/dmg'
        os.mkdir(mount)
        subprocess.run(['hdiutil', 'attach', '-quiet', '-readonly', '-nobrowse', '-mountpoint', mount, files[0]], check=True)
        try:
            for label, app in (('ZIP', f'{tmp}/zip/Luma.app'), ('DMG', f'{mount}/Luma.app')):
                print(f'--- {label} içindeki Luma.app')
                sys.stdout.flush()
                if subprocess.run(['/usr/bin/python3', '-I', f'{root}/scripts/check-bundle.py', app]).returncode:
                    stop(f'{label} içindeki uygulama dağıtım kontrolünden geçmedi (yukarıya bak).')
                inside = plistlib.load(open(f'{app}/Contents/Info.plist', 'rb'))
                for key in ('CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion', 'SUPublicEDKey', 'SUFeedURL'):
                    if inside.get(key) != info[key]:
                        stop(f'{label} içindeki {key}, Resources/Info.plist ile aynı değil.')
        finally:
            subprocess.run(['hdiutil', 'detach', '-quiet', mount])

    feed = open(files[2], 'rb').read()
    text = feed.decode()
    zip_sig = re.search(r'sparkle:edSignature="([^"]+)"', text)
    feed_sig = re.search(r'(?m)^edSignature: (\S+)$', text)
    length = re.search(r'(?m)^length: (\d+)$', text)
    if not (zip_sig and feed_sig and length):
        stop('appcast.xml imzalı değil.')
    expected = f'https://github.com/{OWNER}/{REPO}/releases/download/v{version}/{name}.zip'
    if re.findall(r'<enclosure url="([^"]+)"', text) != [expected]:
        stop('appcast.xml beklenen ZIP adresini göstermiyor.')
    with tempfile.TemporaryDirectory(prefix='luma-verify-') as tmp:
        with open(f'{tmp}/verify.swift', 'w') as f:
            f.write('''import CryptoKit
import Foundation
let a = CommandLine.arguments
let key = try Curve25519.Signing.PublicKey(rawRepresentation: Data(base64Encoded: a[1])!)
let zip = try Data(contentsOf: URL(fileURLWithPath: a[2]))
let feed = try Data(contentsOf: URL(fileURLWithPath: a[3]))
let ok = key.isValidSignature(Data(base64Encoded: a[4])!, for: zip)
    && key.isValidSignature(Data(base64Encoded: a[5])!, for: feed.prefix(Int(a[6])!))
exit(ok ? 0 : 1)
''')
        ok = subprocess.run(['swift', f'{tmp}/verify.swift', info['SUPublicEDKey'], files[1], files[2],
                             zip_sig[1], feed_sig[1], length[1]]).returncode == 0
    if not ok:
        stop('ZIP veya appcast.xml imzası, uygulamadaki açık anahtarla doğrulanmadı.')
    print('EdDSA: ZIP ve appcast.xml geçerli')

    # LGPL: the source of the LGPL components is offered next to the binaries.
    sources = f'{out}/Luma-{version}-third-party-sources.zip'
    if not os.path.isfile(sources):
        stop(f'{os.path.relpath(sources, root)} yok (LGPL kaynak kodu release ile birlikte sunulmalı).')
    files.append(sources)
    return version, build, files


def token():
    if mock:
        return 'mock-token'
    r = subprocess.run(['security', 'find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', OWNER, '-w'],
                       capture_output=True, text=True)
    if r.returncode or not r.stdout.strip():
        stop(f'Anahtar Zinciri\'nde "{KEYCHAIN_SERVICE}" token\'ı yok veya izin verilmedi. Bkz. docs/yayinlama.md')
    return r.stdout.strip()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # the token is only ever sent to the two hosts above


opener = urllib.request.build_opener(NoRedirect)
secret = None


def call(method, url, body=None, content_type='application/json', allow=()):
    data = json.dumps(body).encode() if isinstance(body, dict) else body
    req = urllib.request.Request(url, data=data, method=method, headers={
        'Authorization': f'Bearer {secret}', 'Accept': 'application/vnd.github+json',
        'Content-Type': content_type, 'User-Agent': 'luma-publish', 'X-GitHub-Api-Version': '2022-11-28'})
    try:
        with opener.open(req, timeout=600) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        if e.code in allow:
            return e.code, None
        stop(f'GitHub {method} isteğine {e.code} döndü.')
    except urllib.error.URLError:
        stop('GitHub\'a ulaşılamadı.')


version, build, files = preflight()
tag = f'v{version}'
notes = open(f'{root}/Resources/release-notes/{version}.txt').read()
print(f'\nYayınlanacak: Luma {version} (build {build})')
print(f'Hedef:        github.com/{OWNER}/{REPO}, etiket {tag}, herkese açık, "latest"')
print('Yüklenecek dosyalar:')
for f in files:
    digest = hashlib.sha256(open(f, 'rb').read()).hexdigest()
    print(f'  {os.path.getsize(f) / 1e6:6.1f} MB  {os.path.basename(f)}  sha256 {digest[:16]}')
if '--check' in sys.argv:
    print('\nKontroller geçti. --check: hiçbir şey yüklenmedi.')
    sys.exit(0)

if mock and os.environ.get('LUMA_PUBLISH_MOCK_ANSWER') is not None:
    answer = os.environ['LUMA_PUBLISH_MOCK_ANSWER']
else:
    try:
        with open('/dev/tty', 'r+') as tty:
            tty.write('\nYayınlamak için YAYINLA yaz (başka her şey iptal eder): ')
            tty.flush()
            answer = tty.readline().strip()
    except OSError:
        stop('onay yalnızca bir terminalden verilebilir.')
if answer != 'YAYINLA':
    stop('onay verilmedi.')

secret = token()
base = f'{API}/repos/{OWNER}/{REPO}'
_, repo = call('GET', base)
if repo.get('private') or repo.get('full_name') != f'{OWNER}/{REPO}':
    stop('hedef depo beklenen herkese açık depo değil.')

# A release needs a commit to hang its tag on; a brand-new repository has none.
status, _ = call('GET', f'{base}/commits?per_page=1', allow=(409,))
if status == 409:
    readme = '# Luma\n\nLuma for macOS indirmeleri ve güncellemeleri. En son sürüm: [Releases](../../releases/latest).\n'
    call('PUT', f'{base}/contents/README.md', {'message': 'Add README', 'content': base64.b64encode(readme.encode()).decode()})

_, releases = call('GET', f'{base}/releases?per_page=100')
for r in releases:
    if r['tag_name'] == tag:
        if not r['draft']:
            stop(f'{tag} zaten yayınlanmış. Yeni sürüm ve build numarası kullan.')
        call('DELETE', f'{base}/releases/{r["id"]}')  # left over from an interrupted run

_, draft = call('POST', f'{base}/releases', {'tag_name': tag, 'name': f'Luma {version}', 'body': notes, 'draft': True})
for f in files:
    name = os.path.basename(f)
    print(f'yükleniyor: {name}')
    data = open(f, 'rb').read()
    _, asset = call('POST', f'{UPLOADS}/repos/{OWNER}/{REPO}/releases/{draft["id"]}/assets?name={urllib.parse.quote(name)}',
                    data, 'application/octet-stream')
    digest = asset.get('digest')
    if asset.get('size') != len(data) or (digest and digest != 'sha256:' + hashlib.sha256(data).hexdigest()):
        stop(f'{name} eksik veya farklı yüklendi. Release taslak olarak kaldı, kimse görmüyor.')

call('PATCH', f'{base}/releases/{draft["id"]}', {'draft': False, 'prerelease': False, 'make_latest': 'true'})
print(f'\nYayınlandı: https://github.com/{OWNER}/{REPO}/releases/tag/{tag}')
