#!/usr/bin/env python3
"""Measures build/Luma.app against synthetic streams served by scripts/testserver.mjs.

usage: node scripts/testserver.mjs <media-dir> &   then   python3 scripts/measure.py
Expects in <media-dir>: h264_1080.ts, hevc_4k.ts, hls264/index.m3u8, hlshevc/index.m3u8.
Runs in the app's test mode (--data-dir), so no real data or Keychain item is touched.
"""
import json, os, re, statistics, subprocess, tempfile, time

APP = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'build', 'Luma.app'))
U = 'http://127.0.0.1:18931/'


def procs():
    out = subprocess.check_output(['ps', '-axo', 'pid=,rss=,time=,comm='], text=True)
    found = {}
    for line in out.splitlines():
        pid, rss, t, comm = line.split(None, 3)
        if re.search(r'Luma\.app/Contents/MacOS/Luma|com\.apple\.WebKit\.|VTDecoderXPCService', comm):
            secs = 0.0
            for part in t.split(':'):
                secs = secs * 60 + float(part.replace(',', '.'))
            found[int(pid)] = (int(rss) / 1024, secs, os.path.basename(comm))
    return found


def gpu():
    out = subprocess.check_output(['ioreg', '-r', '-d', '1', '-c', 'IOAccelerator'], text=True)
    m = re.search(r'"Device Utilization %"=(\d+)', out)
    return int(m[1]) if m else None


def power(pids):
    out = subprocess.check_output(['top', '-l', '2', '-s', '5', '-stats', 'pid,power'], text=True)
    last = out.rsplit('PID', 1)[1]
    return sum(float(p) for i, p in re.findall(r'^(\d+)\s+([\d.]+)', last, re.M) if int(i) in pids)


def run(urls, seconds, during):
    """Plays each url in turn for `seconds`, then quits."""
    d = tempfile.mkdtemp(prefix='luma-measure-')
    js = '''(async () => {
      const call = (type, b = {}) => window.webkit.messageHandlers.luma.postMessage({ ...b, type });
      document.getElementById('root').style.display = 'none';
      document.documentElement.classList.add('watching');
      let n = 0;
      for (const url of %s) {
        await call('player.volume', { volume: 0, muted: true });
        if (url) await call('player.play', { url, session: ++n, startAt: 0, engine: 'auto' });
        await new Promise((r) => setTimeout(r, %d));
      }
      call('test.quit');
    })();''' % (json.dumps(urls), seconds * 1000)
    open(os.path.join(d, 'test.js'), 'w').write(js)
    log = os.path.join(d, 'log')
    p = subprocess.Popen(['open', '-n', '-W', '--stderr', log, APP, '--args', '--data-dir', d])
    r = during()
    p.wait()
    text = open(log).read()
    subprocess.run(['rm', '-rf', d])
    return r, text


def usage(path, settle=10, window=20):
    before = procs()

    def sample():
        time.sleep(settle)
        a = procs()
        g = []
        for _ in range(window // 2):
            time.sleep(2)
            g.append(gpu())
        b = procs()
        cpu, rss, mine = {}, {}, set()
        for pid, (mb, secs, name) in b.items():
            if pid not in a or (pid in before and name != 'VTDecoderXPCService'):
                continue
            key = 'Luma' if name == 'Luma' else 'VT' if name.startswith('VT') else 'WebKit'
            cpu[key] = cpu.get(key, 0) + (secs - a[pid][1]) / window * 100
            if pid not in before:
                rss[key] = rss.get(key, 0) + mb
                mine.add(pid)
        g = [x for x in g if x is not None]
        return cpu, rss, (statistics.median(g) if g else None), power(mine)

    (cpu, rss, g, pw), text = run([U + path if path else None], settle + window + 9, sample)
    m = re.search(r'playing engine=(\S+) (\S+)', text)
    what = f'{m[1]} {m[2]}' if m else ('idle' if not path else 'NO PICTURE')
    parts = ' '.join(f'{k}={v:.1f}%' for k, v in cpu.items())
    mem = ' '.join(f'{k}={v:.0f}MB' for k, v in rss.items())
    print(f'{path or "(no stream)":20} {what:19} cpu[{parts}] rss[{mem}] gpu(system)={g}% energy={pw:.1f}', flush=True)


def switch(label, path, n=6):
    _, text = run([U + path] * (n + 1), 4, lambda: None)
    times = [int(x) for x in re.findall(r'firstFrameMs=(\d+)', text)][1:]
    if times:
        print(f'switch {label:16} n={len(times)} median={statistics.median(times):.0f}ms min={min(times)} max={max(times)}', flush=True)
    else:
        print(f'switch {label:16} no result')


for stream in [None, 'hls264/index.m3u8', 'hlshevc/index.m3u8', 'live/h264_1080.ts', 'live/hevc_4k.ts']:
    usage(stream)
switch('HLS 1080p', 'hls264/index.m3u8')
switch('HLS 4K HEVC', 'hlshevc/index.m3u8')
switch('live TS 1080p', 'live/h264_1080.ts')
switch('live TS 4K HEVC', 'live/hevc_4k.ts')
