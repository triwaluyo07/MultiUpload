const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const media = require('./src/media');

const store = require('./src/store');
const scheduler = require('./src/scheduler');
const youtube = require('./src/platforms/youtube');
const instagram = require('./src/platforms/instagram');
const tiktok = require('./src/platforms/tiktok');
const remote = require('./src/remote');

// Catat error tak terduga ke data/error.log agar mudah dilacak, dan jangan biarkan aplikasi mati.
const ERROR_LOG = path.join(path.dirname(store.UPLOAD_DIR), 'error.log');
function logError(kind, err) {
  const line = `${new Date().toISOString()} [${kind}] ${err?.stack || err}\n`;
  console.error(line);
  try { fs.appendFileSync(ERROR_LOG, line); } catch {}
}
process.on('uncaughtException', (e) => logError('uncaughtException', e));
process.on('unhandledRejection', (e) => logError('unhandledRejection', e));

const app = express();
const port = Number(process.env.PORT || store.getConfig().port || 3000);
const HOME = `http://localhost:${port}`;
const LOCAL_ORIGINS = [HOME, `http://127.0.0.1:${port}`];

app.use((req, res, next) => {
  // Lewat tunnel (alamat internet): hanya halaman kembali-dari-login dan Terms/Privacy yang boleh dibuka.
  const viaTunnel = !remote.isAllowedHost(req.hostname) || req.headers['cf-connecting-ip'];
  if (viaTunnel && !/^\/(auth\/(youtube|tiktok)\/callback|terms\.html|privacy\.html)$/.test(req.path))
    return res.status(403).send('Tidak diizinkan.');
  if (viaTunnel) return next();
  // Perintah (POST/PATCH/DELETE) hanya boleh dari halaman aplikasi ini, bukan dari situs lain.
  const origin = req.headers.origin;
  const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
  if (isWrite && origin && !LOCAL_ORIGINS.includes(origin) && origin !== `http://${req.headers.host}`)
    return res.status(403).json({ error: 'Ditolak: permintaan bukan dari aplikasi ini.' });

  // Dari PC ini sendiri: bebas. Dari HP: harus jaringan pribadi dan sudah memasukkan PIN.
  const addr = req.socket.remoteAddress;
  if (remote.isLoopback(addr)) return next();
  if (!remote.isPrivate(addr)) return res.status(403).send('Tidak diizinkan.');
  if (/^\/(login\.html|api\/login|style\.css|tokens\.css|base\.css)$/.test(req.path)) return next();
  if (!remote.hasSession(req)) {
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Masukkan PIN dulu.' });
    return res.redirect('/login.html');
  }
  // Akun dan pengaturan hanya diubah dari PC.
  if (req.path.startsWith('/auth/') || (isWrite && /^\/api\/(settings|instagram|disconnect|remote)/.test(req.path)))
    return res.status(403).json({ error: 'Akun & pengaturan hanya bisa diubah dari PC.' });
  next();
});
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/videos', express.static(store.UPLOAD_DIR));

const upload = multer({
  storage: multer.diskStorage({
    destination: store.UPLOAD_DIR,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.mp4';
      cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) =>
    cb(null, file.fieldname === 'cover' ? /^image\//.test(file.mimetype) : /^video\//.test(file.mimetype)),
});

function warningsFor(meta) {
  if (!meta) return [];
  const w = [];
  if (meta.width && meta.height && meta.width >= meta.height)
    w.push('Video tidak vertikal (9:16). YouTube bisa menganggapnya bukan Shorts.');
  if (meta.duration > 180) w.push('Durasi > 3 menit: YouTube tidak akan menjadikannya Shorts.');
  if (meta.duration > 900) w.push('Durasi > 15 menit: Instagram Reels lewat API maksimal 15 menit.');
  if (meta.duration < 3) w.push('Durasi < 3 detik: Instagram & TikTok bisa menolak.');
  return w;
}

// ---------- Pengaturan & akun ----------
function publicSettings() {
  const c = store.getConfig();
  return {
    baseUrl: c.baseUrl,
    youtube: {
      clientId: c.youtube.clientId,
      hasSecret: !!c.youtube.clientSecret,
      privacy: c.youtube.privacy,
      madeForKids: c.youtube.madeForKids,
      connected: !!c.youtube.tokens?.refresh_token,
      reconnectBy: c.youtube.tokens?.connected_at ? c.youtube.tokens.connected_at + 6 * 864e5 : null,
      account: [
        c.youtube.channelName,
        c.youtube.tokens?.connected_at &&
          `sambung ulang sebelum ${new Date(c.youtube.tokens.connected_at + 6 * 864e5).toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })}`,
      ].filter(Boolean).join(', '),
    },
    instagram: {
      connected: !!c.instagram.accessToken,
      account: c.instagram.username,
      shareToFeed: c.instagram.shareToFeed,
    },
    remote: remote.info(port),
    tiktok: {
      clientKey: c.tiktok.clientKey,
      hasSecret: !!c.tiktok.clientSecret,
      mode: c.tiktok.mode,
      privacy: c.tiktok.privacy,
      connected: !!c.tiktok.tokens?.refresh_token,
      account: c.tiktok.displayName,
    },
  };
}

app.get('/api/settings', (req, res) => res.json(publicSettings()));

app.post('/api/settings', (req, res) => {
  const b = req.body || {};
  const patch = {};
  if (b.baseUrl) patch.baseUrl = String(b.baseUrl).replace(/\/+$/, '');
  if (b.youtube) {
    patch.youtube = {};
    for (const k of ['clientId', 'privacy']) if (b.youtube[k] !== undefined) patch.youtube[k] = String(b.youtube[k]).trim();
    if (b.youtube.clientSecret) patch.youtube.clientSecret = String(b.youtube.clientSecret).trim();
    if (b.youtube.madeForKids !== undefined) patch.youtube.madeForKids = !!b.youtube.madeForKids;
  }
  if (b.instagram && b.instagram.shareToFeed !== undefined) patch.instagram = { shareToFeed: !!b.instagram.shareToFeed };
  if (b.tiktok) {
    patch.tiktok = {};
    for (const k of ['clientKey', 'mode', 'privacy']) if (b.tiktok[k] !== undefined) patch.tiktok[k] = String(b.tiktok[k]).trim();
    if (b.tiktok.clientSecret) patch.tiktok.clientSecret = String(b.tiktok.clientSecret).trim();
  }
  store.saveConfig(patch);
  res.json(publicSettings());
});

const oauthStates = new Map();
function newState(platform) {
  const s = crypto.randomBytes(16).toString('hex');
  oauthStates.set(s, platform);
  setTimeout(() => oauthStates.delete(s), 15 * 60 * 1000);
  return s;
}

function oauthRoutes(name, mod) {
  app.get(`/auth/${name}`, (req, res) => {
    try {
      res.redirect(mod.authUrl(newState(name)));
    } catch (e) {
      res.redirect(`${HOME}/#settings?error=${encodeURIComponent(e.message)}`);
    }
  });
  app.get(`/auth/${name}/callback`, async (req, res) => {
    const { code, state, error, error_description } = req.query;
    if (error) return res.redirect(`${HOME}/#settings?error=${encodeURIComponent(error_description || error)}`);
    if (!state || oauthStates.get(state) !== name)
      return res.redirect(`${HOME}/#settings?error=${encodeURIComponent('Sesi login kedaluwarsa, coba hubungkan lagi.')}`);
    oauthStates.delete(state);
    try {
      await mod.handleCallback(code);
      res.redirect(`${HOME}/#settings?ok=${name}`);
    } catch (e) {
      res.redirect(`${HOME}/#settings?error=${encodeURIComponent(e.message)}`);
    }
  });
}
oauthRoutes('youtube', youtube);
oauthRoutes('tiktok', tiktok);

// ---------- Akses dari HP ----------
app.post('/api/login', (req, res) => {
  try {
    const token = remote.login(String(req.body?.pin || ''));
    res.setHeader('Set-Cookie', remote.cookie(token));
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});
app.post('/api/remote/pin', (req, res) => {
  try {
    remote.setPin(String(req.body?.pin || ''));
    res.json(publicSettings());
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
app.post('/api/remote/logout-all', (req, res) => {
  remote.logoutAll();
  res.json(publicSettings());
});

app.post('/api/instagram/connect', async (req, res) => {
  try {
    const token = String(req.body?.accessToken || '').trim();
    if (!token) throw new Error('Token kosong.');
    await instagram.connect(token, String(req.body?.accountId || '').trim());
    res.json(publicSettings());
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/disconnect/:platform', (req, res) => {
  const p = req.params.platform;
  if (p === 'youtube') store.saveConfig({ youtube: { tokens: null, channelName: '' } });
  else if (p === 'tiktok') store.saveConfig({ tiktok: { tokens: null, displayName: '' } });
  else if (p === 'instagram') store.saveConfig({ instagram: { accessToken: '', userId: '', username: '' } });
  res.json(publicSettings());
});

// ---------- Postingan ----------
const PLATFORMS = ['youtube', 'instagram', 'tiktok'];

app.get('/api/posts', (req, res) => {
  const posts = [...store.listPosts()].sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
  res.json(posts.map(({ filePath, coverPath, coverVideoPath, igVideoPath, ...rest }) => rest));
});

function removeFiles(...files) {
  for (const f of files) if (f) fs.unlink(f, () => {});
}

app.post('/api/posts', upload.fields([{ name: 'video', maxCount: 1 }, { name: 'cover', maxCount: 1 }]), async (req, res) => {
  const video = req.files?.video?.[0];
  const cover = req.files?.cover?.[0];
  try {
    if (!video) throw new Error('Pilih file video (mp4/mov).');
    const chosen = String(req.body.platforms || '')
      .split(',')
      .filter((p) => PLATFORMS.includes(p));
    if (!chosen.length) throw new Error('Pilih minimal satu platform.');

    const when = req.body.scheduledAt ? new Date(req.body.scheduledAt) : new Date();
    if (isNaN(when)) throw new Error('Tanggal jadwal tidak valid.');

    const meta = await media.probe(video.path);
    const platforms = {};
    for (const p of PLATFORMS) platforms[p] = { enabled: chosen.includes(p), status: chosen.includes(p) ? 'pending' : 'skipped' };

    const s = (k) => String(req.body[k] || '').trim();
    const post = store.addPost({
      id: crypto.randomUUID(),
      title: s('ytTitle') || s('igCaption').split('\n')[0] || s('ttCaption').split('\n')[0] || video.originalname,
      caption: '',
      hashtags: s('hashtags'),
      texts: {
        youtube: { title: s('ytTitle'), description: s('ytDescription') },
        instagram: { caption: s('igCaption') },
        tiktok: { caption: s('ttCaption') },
      },
      filePath: video.path,
      fileName: path.basename(video.path),
      originalName: video.originalname,
      fileSize: video.size,
      coverPath: cover?.path || null,
      coverName: cover ? path.basename(cover.path) : null,
      coverInVideo: cover ? req.body.coverInVideo !== 'false' : false,
      meta,
      warnings: warningsFor(meta),
      platforms,
      scheduledAt: when.toISOString(),
      status: 'scheduled',
      createdAt: new Date().toISOString(),
    });
    // Postingan terjadwal: siapkan versi video bercover sekarang, supaya saat jadwal tiba tinggal diunggah.
    if (when.getTime() > Date.now() + 60 * 1000) scheduler.prepare(post.id);
    scheduler.tick();
    res.json(post);
  } catch (e) {
    removeFiles(video?.path, cover?.path);
    res.status(400).json({ error: e.message });
  }
});

app.patch('/api/posts/:id', (req, res) => {
  const post = store.getPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Tidak ditemukan.' });
  if (post.status !== 'scheduled') return res.status(400).json({ error: 'Hanya postingan terjadwal yang bisa diubah.' });
  const patch = {};
  for (const k of ['title', 'caption', 'hashtags']) if (req.body[k] !== undefined) patch[k] = String(req.body[k]);
  if (req.body.scheduledAt) {
    const d = new Date(req.body.scheduledAt);
    if (isNaN(d)) return res.status(400).json({ error: 'Tanggal tidak valid.' });
    patch.scheduledAt = d.toISOString();
  }
  res.json(store.updatePost(post.id, patch));
});

app.post('/api/posts/:id/now', (req, res) => {
  const post = store.getPost(req.params.id);
  if (!post || post.status !== 'scheduled') return res.status(400).json({ error: 'Postingan tidak dalam antrean.' });
  store.updatePost(post.id, { scheduledAt: new Date().toISOString() });
  scheduler.tick();
  res.json({ ok: true });
});

app.post('/api/posts/:id/retry', (req, res) => {
  const post = store.getPost(req.params.id);
  if (!post || post.status === 'processing' || post.status === 'scheduled')
    return res.status(400).json({ error: 'Tidak bisa dicoba ulang sekarang.' });
  for (const [name, p] of Object.entries(post.platforms)) {
    if (p.enabled && p.status === 'failed') store.updatePlatform(post.id, name, { status: 'pending', error: null });
  }
  store.updatePost(post.id, { status: 'scheduled', scheduledAt: new Date().toISOString() });
  scheduler.tick();
  res.json({ ok: true });
});

app.delete('/api/posts/:id', (req, res) => {
  const post = store.getPost(req.params.id);
  if (!post) return res.json({ ok: true });
  if (post.status === 'processing') return res.status(400).json({ error: 'Sedang diunggah, tunggu selesai.' });
  store.deletePost(post.id);
  removeFiles(
    ...scheduler.videoFiles(post),
    post.coverPath,
    post.coverPath && post.coverPath.replace(/\.[^.]+$/, '') + '-yt.jpg'
  );
  res.json({ ok: true });
});

// Permintaan rusak (misalnya JSON tidak valid): jawab singkat, tanpa memperlihatkan detail kode.
app.use((err, req, res, next) => {
  logError('request', err);
  res.status(err.status || 500).json({ error: err.status === 400 ? 'Permintaan tidak valid.' : 'Terjadi kesalahan di aplikasi.' });
});

// Terbuka untuk jaringan (agar HP bisa masuk); penjaga di atas menolak semua yang bukan PC ini atau HP ber-PIN.
const PID_FILE = path.join(path.dirname(store.UPLOAD_DIR), 'app.pid');
const server = app.listen(port, '0.0.0.0', () => {
  fs.writeFileSync(PID_FILE, String(process.pid));
  console.log(`\n  Multi Upload Shorts berjalan di http://localhost:${port}`);
  console.log('  Biarkan jendela ini terbuka agar jadwal tetap berjalan.\n');
  scheduler.start();
});
// Aplikasi sudah berjalan (misalnya di latar belakang): jangan jalankan dua kali.
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log('\n  Multi Upload sudah berjalan. Buka http://localhost:' + port + '\n');
  process.exit(0);
});
