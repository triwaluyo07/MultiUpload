// Membagikan SATU file video lewat alamat https sementara (Cloudflare quick tunnel).
// Server kecil terpisah ini hanya melayani file itu di alamat acak — aplikasi utama tidak ikut terbuka.
// Dipakai agar Instagram bisa mengambil video sendiri (video_url), lalu langsung ditutup.
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');

const CANDIDATES = [
  'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
  'C:\\Program Files\\cloudflared\\cloudflared.exe',
];

function cloudflaredPath() {
  return CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

function serveFile(filePath) {
  const token = crypto.randomBytes(24).toString('hex');
  const route = `/${token}.mp4`;
  const size = fs.statSync(filePath).size;
  const server = http.createServer((req, res) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.url !== route) {
      res.writeHead(404).end();
      return;
    }
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    let start = 0;
    let end = size - 1;
    if (range) {
      if (range[1]) start = Number(range[1]);
      if (range[2]) end = Math.min(size - 1, Number(range[2]));
      if (!range[1] && range[2]) start = Math.max(0, size - Number(range[2]));
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4',
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath, { start, end }).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, route }));
  });
}

// Mengembalikan { url, close }. Selalu panggil close() setelah selesai.
async function share(filePath, { timeoutMs = 90000 } = {}) {
  const exe = cloudflaredPath();
  if (!exe) throw new Error('cloudflared belum terpasang.');
  const { server, port, route } = await serveFile(filePath);

  const proc = spawn(exe, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { proc.kill(); } catch {}
    try { server.close(); } catch {}
  };

  try {
    // Tunggu alamat https dan koneksi tunnel terdaftar di Cloudflare.
    let base = null;
    let registered = false;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Tunnel tidak siap tepat waktu.')), 60000);
      const onData = (buf) => {
        const s = buf.toString();
        const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(s);
        if (m && !base) base = m[0];
        if (/Registered tunnel connection/i.test(s)) registered = true;
        if (base && registered) {
          clearTimeout(timer);
          resolve();
        }
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`cloudflared berhenti (kode ${code}).`));
      });
    });
    const url = base + route;

    // Pastikan nama alamatnya sudah tercatat di DNS publik (dicek lewat DNS Cloudflare,
    // karena DNS lokal/ISP sering terlambat mengenali alamat yang baru dibuat).
    const host = new URL(base).host;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${host}&type=A`, {
          headers: { accept: 'application/dns-json' },
        });
        const j = await r.json();
        if (j.Status === 0 && j.Answer?.length) {
          await new Promise((r) => setTimeout(r, 3000));
          return { url, close };
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error('Alamat tunnel belum tercatat di DNS publik.');
  } catch (e) {
    close();
    throw e;
  }
}

module.exports = { share, cloudflaredPath };
