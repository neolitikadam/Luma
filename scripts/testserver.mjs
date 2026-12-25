import https from 'node:https';
// Synthetic IPTV provider on 127.0.0.1:18931 for tests: files, M3U, Xtream API, live and faulty MPEG-TS.
// usage: node scripts/testserver.mjs <media-dir>   (Xtream user/password: test / test)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = process.argv[2];
const origin = 'http://127.0.0.1:18931';
const big = { live: 0, movies: 0 };

function live(res, file, { endAfter = 0, freezeAfter = 0 } = {}) {
  res.writeHead(200, { 'Content-Type': 'video/mp2t' });
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'quiet', '-re', '-stream_loop', '-1', '-i', path.join(root, file), '-c', 'copy', '-f', 'mpegts', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
  p.stdout.pipe(res);
  const timers = [];
  if (endAfter) timers.push(setTimeout(() => res.destroy(), endAfter * 1000));
  if (freezeAfter) timers.push(setTimeout(() => p.kill('SIGSTOP'), freezeAfter * 1000));
  res.on('close', () => { timers.forEach(clearTimeout); p.kill('SIGKILL'); });
}

function file(req, res, f) {
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(f).size;
  const type = { '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.mp4': 'video/mp4', '.m4s': 'video/iso.segment', '.mkv': 'video/x-matroska' }[path.extname(f)];
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const a = +m[1], b = Math.min(m[2] ? +m[2] : size - 1, size - 1);
    if (a > b) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1, 'Accept-Ranges': 'bytes' });
    return fs.createReadStream(f, { start: a, end: b }).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(f).pipe(res);
}

const entry = (name, group, url) => `#EXTINF:-1 tvg-name="${name}" group-title="${group}",${name}\n${url}\n`;
function m3u() {
  let out = '#EXTM3U\n';
  out += entry('Test HLS', 'Deneme', `${origin}/hls264/index.m3u8`);
  out += entry('Test TS', 'Deneme', `${origin}/live/h264_1080.ts`);
  out += entry('Test TS 4K', 'Deneme 4K', `${origin}/live/hevc_4k.ts`);
  out += entry('Test HEVC TS-HLS', 'Deneme 4K', `${origin}/hlshevcts/index.m3u8`);
  out += entry('Test kopan', 'Arıza', `${origin}/drop/h264_1080.ts`);
  out += entry('Test donan', 'Arıza', `${origin}/freeze/h264_1080.ts`);
  out += entry('Örnek Film MP4 (2024)', 'Test filmleri', `${origin}/movie/a/b/film.mp4`);
  out += entry('Örnek Film MKV (2023)', 'Test filmleri', `${origin}/movie/a/b/film.mkv`);
  for (let e = 1; e <= 3; e++) out += entry(`Örnek Dizi S01 E0${e}`, 'Test dizileri', `${origin}/series/a/b/film.mp4?e=${e}`);
  for (let i = 0; i < big.live; i++) out += entry(`Kanal ${i} HD`, `Grup ${i % 300}`, `${origin}/live/a/b/${i}.ts`);
  for (let i = 0; i < big.movies; i++) out += entry(`Deneme Yapım ${i} (${1980 + (i % 45)})`, `Film grubu ${i % 120}`, `${origin}/movie/a/b/${i}.mp4`);
  return out;
}

function api(u, res) {
  const q = u.searchParams;
  const send = (v) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
  if (q.get('username') !== 'test' || q.get('password') !== 'test') return send({ user_info: { auth: 0 } });
  switch (q.get('action')) {
    case 'get_live_categories': return send([{ category_id: '1', category_name: 'Xtream canlı' }]);
    case 'get_live_streams': return send([{ stream_id: 11, name: 'Xtream TS', category_id: '1' }]);
    case 'get_vod_categories': return send([{ category_id: '2', category_name: 'Xtream filmleri' }]);
    case 'get_vod_streams': return send([{ stream_id: 'film', name: 'Xtream Film (2022)', category_id: '2', container_extension: 'mp4' }]);
    case 'get_series_categories': return send([{ category_id: '3', category_name: 'Xtream dizileri' }]);
    case 'get_series': return send([{ series_id: 77, name: 'Xtream Dizi', category_id: '3' }]);
    case 'get_series_info': return send({ episodes: {
      1: [{ id: '101', episode_num: 1, season: 1, title: 'Başlangıç', container_extension: 'mp4' }, { id: '102', episode_num: 2, season: 1, title: 'Devamı', container_extension: 'mp4' }],
      2: [{ id: '201', episode_num: 1, season: 2, title: 'Yeni sezon', container_extension: 'mkv' }],
    } });
    default: return send({});
  }
}

let secretHits = 0;
function handle(req, res) {
  const u = new URL(req.url, origin);
  const p = decodeURIComponent(u.pathname);
  const port = req.socket.localPort;
  if (port === 18932 && req.url.includes('gizliparola')) secretHits++;
  // Source-adding cases. 18932: a panel that only answers browser-like clients. 18933: a panel whose series list never answers.
  const browser = /^Mozilla\//.test(req.headers['user-agent'] || '');
  if ((port === 18932 || p === '/ua/playlist.m3u') && !browser) { res.writeHead(403); return res.end(); }
  if (port === 18933 && (u.searchParams.get('action') || '').startsWith('get_series')) return;
  if (p === '/ua/playlist.m3u') { res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' }); return res.end(m3u()); }
  if (p === '/redirect/playlist.m3u') { res.writeHead(302, { Location: '/playlist.m3u' }); return res.end(); }
  if (p === '/slow/playlist.m3u') return void setTimeout(() => { res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' }); res.end(m3u()); }, 100000);
  if (p === '/xr/hits') return res.end(String(secretHits));
  if (p.startsWith('/xr/') && p.endsWith('/get.php')) {
    const kind = p.split('/')[2], other = 'http://127.0.0.1:18932/playlist.m3u';
    res.writeHead(302, { Location: kind === 'cross' ? other + u.search : kind === 'same' ? '/playlist.m3u' + u.search : other });
    return res.end();
  }
  if (p === '/html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<h1>panel</h1>'); }
  if (/^\/status\/\d+$/.test(p)) { res.writeHead(+p.slice(8)); return res.end(); }
  if (p === '/ctl') { big.live = +u.searchParams.get('live') || 0; big.movies = +u.searchParams.get('movies') || 0; return res.end('ok'); }
  if (p === '/playlist.m3u') { res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl' }); return res.end(m3u()); }
  if (p === '/broken/get.php') { res.writeHead(502); return res.end(); }
  if (p === '/player_api.php' || p === '/broken/player_api.php') return api(u, res);
  if (p.startsWith('/live/test/test/')) return live(res, 'h264_1080.ts');
  if (/^\/(movie|series)\//.test(p)) return file(req, res, path.join(root, p.endsWith('.mkv') || p.endsWith('/201.mkv') ? 'film.mkv' : 'film.mp4'));
  if (p.startsWith('/drop/')) return live(res, path.basename(p), { endAfter: 9 });
  if (p.startsWith('/freeze/')) return live(res, path.basename(p), { freezeAfter: 9 });
  if (p.startsWith('/live/')) return live(res, path.basename(p));
  return file(req, res, path.join(root, p));
}
if (process.env.LUMA_TEST_TLS) {
  const dir = process.env.LUMA_TEST_TLS;
  https.createServer({ key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) }, handle).listen(18934, '127.0.0.1');
}
for (const port of [18931, 18932, 18933]) http.createServer(handle).listen(port, '127.0.0.1', () => console.log('ok', port));
