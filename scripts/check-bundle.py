#!/usr/bin/env python3
"""Checks a built Luma.app before it is given to anybody: GPL code, personal data, signature.

Read only. Nothing in the bundle is loaded or executed; binaries are scanned as bytes.
usage: scripts/check-bundle.py <Luma.app>       exit 0 = clean, 1 = must not be distributed
"""
import os, re, subprocess, sys

app = os.path.abspath(sys.argv[1])
home = os.path.expanduser('~').encode()
# VLC plugins that wrap a GPL library without necessarily saying so themselves.
gpl_wrappers = {'a52', 'dvdnav', 'dvdread', 'faad', 'mad', 'mpeg2', 'postproc', 'samplerate', 'sid', 'x264', 'x265', 'zvbi'}
gpl_declared = b'Licensed under the terms of the GNU General Public License'
gpl_ffmpeg = re.compile(rb'lib(avcodec|avformat|avutil|swscale|postproc|swresample) license: (GPL|nonfree)|--enable-gpl|--enable-nonfree')
private_suffix = ('.sqlite', '.sqlite-wal', '.sqlite-shm', '.db', '.m3u', '.m3u8', '.env', '.pem', '.key', '.p12', '.p8', '.log', '.map')

license_problems, privacy_problems = [], []
for folder, _, files in os.walk(app):
    for name in files:
        path = os.path.join(folder, name)
        rel = os.path.relpath(path, app)
        if os.path.islink(path):
            continue
        if name.lower().endswith(private_suffix) or name in ('vault.json', 'secrets.json', 'test.js'):
            privacy_problems.append(f'kişisel/özel dosya: {rel}')
        with open(path, 'rb') as f:
            data = f.read()
        if len(home) > 8 and home + b'/' in data:
            privacy_problems.append(f'derleme makinesinin ev klasörü geçiyor: {rel}')
        plugin = re.fullmatch(r'lib(.+)_plugin\.dylib', name)
        if plugin and plugin.group(1) in gpl_wrappers:
            license_problems.append(f'GPL kitaplık eklentisi: {rel}')
        if name.endswith('.dylib') or '/MacOS/' in path:
            if gpl_declared in data:
                license_problems.append(f'kendini GPL ilan ediyor: {rel}')
            if gpl_ffmpeg.search(data):
                license_problems.append(f'GPL ile derlenmiş FFmpeg: {rel}')

signature = subprocess.run(['codesign', '--verify', '--deep', '--strict', app], capture_output=True)
info = subprocess.run(['codesign', '-dv', app], capture_output=True, text=True).stderr
other = []
if signature.returncode != 0:
    other.append('kod imzası geçersiz')
if not re.search(r'flags=0x[0-9a-f]+\([^)]*runtime', info):
    other.append('hardened runtime kapalı')

for title, items in (('Lisans', license_problems), ('Kişisel bilgi', privacy_problems), ('İmza', other)):
    print(f'{title}: ' + ('temiz' if not items else f'{len(items)} sorun'))
    for item in items:
        print(f'  - {item}')
sys.exit(1 if license_problems or privacy_problems or other else 0)
