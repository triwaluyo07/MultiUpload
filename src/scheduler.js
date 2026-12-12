// Penjadwal: tiap 20 detik mengecek postingan yang sudah waktunya dan mengunggahnya.
const fs = require('fs');
const store = require('./store');
const media = require('./media');
const platforms = {
  youtube: require('./platforms/youtube'),
  instagram: require('./platforms/instagram'),
  tiktok: require('./platforms/tiktok'),
};

const running = new Set();

function log(...args) {
  console.log(new Date().toLocaleString('id-ID'), '-', ...args);
}

function overallStatus(post) {
  const states = Object.values(post.platforms)
    .filter((p) => p.enabled)
    .map((p) => p.status);
  if (states.every((s) => s === 'done')) return 'done';
  if (states.some((s) => s === 'done')) return 'partial';
  return 'failed';
}

// Semua file video sebuah postingan: asli, bercover, dan versi ringan Instagram.
function videoFiles(post) {
  const base = post.filePath.replace(/\.[^.]+$/, '');
  return [post.filePath, post.coverVideoPath, `${base}-ig.mp4`, `${base}-ig540.mp4`].filter(Boolean);
}

// Untuk semua platform (tab Shorts YouTube memakai frame video, bukan thumbnail): buat versi video dengan cover sebagai frame pertama (sekali per postingan).
// Satu proses per postingan; dipakai bersama oleh IG & TikTok, dan bisa dimulai lebih awal untuk postingan terjadwal.
const coverJobs = new Map();
function needsCoverVideo(post) {
  const needs = ['youtube', 'instagram', 'tiktok'].some((p) => post.platforms[p]?.enabled && post.platforms[p].status !== 'done');
  return !!(post.coverPath && post.coverInVideo && needs && !(post.coverVideoPath && fs.existsSync(post.coverVideoPath)));
}
function ensureCoverVideo(id) {
  const post = store.getPost(id);
  if (!post || !needsCoverVideo(post)) return Promise.resolve();
  if (coverJobs.has(id)) return coverJobs.get(id);
  const out = post.filePath.replace(/\.[^.]+$/, '') + '-cover.mp4';
  const job = media
    .makeCoverVideo(post.filePath, post.coverPath, out)
    .then(() => store.updatePost(id, { coverVideoPath: out, coverError: null }))
    .catch((e) => {
      log('  ! Gagal menyisipkan cover:', e.message);
      store.updatePost(id, { coverError: `Cover tidak bisa disisipkan (${e.message}). Video asli yang dikirim.` });
    })
    .finally(() => coverJobs.delete(id));
  coverJobs.set(id, job);
  return job;
}

async function processPost(id) {
  if (running.has(id)) return;
  running.add(id);
  try {
    store.updatePost(id, { status: 'processing' });
    const post = store.getPost(id);
    log(`Memproses "${post.title}"`);

    // Semua platform diunggah paralel; kegagalan satu platform tidak menghentikan yang lain.
    await Promise.all(
      Object.entries(post.platforms)
        .filter(([, p]) => p.enabled && p.status !== 'done')
        .map(async ([name]) => {
          store.updatePlatform(id, name, { status: 'uploading', error: null, progress: 'Mulai…' });
          try {
            const onProgress = (msg) => store.updatePlatform(id, name, { progress: msg });
            if (needsCoverVideo(store.getPost(id))) {
              onProgress('Menyisipkan cover ke video…');
              await ensureCoverVideo(id);
            }
            const result = await platforms[name].upload(store.getPost(id), onProgress);
            store.updatePlatform(id, name, {
              status: 'done',
              url: result.url || null,
              remoteId: result.id || null,
              note: result.note || null,
              progress: null,
              doneAt: new Date().toISOString(),
            });
            log(`  ✓ ${name}: ${result.url || result.id || 'berhasil'}`);
          } catch (err) {
            store.updatePlatform(id, name, { status: 'failed', error: err.message, progress: null });
            log(`  ✗ ${name}: ${err.message}`);
          }
        })
    );

    const status = overallStatus(store.getPost(id));
    store.updatePost(id, { status, finishedAt: new Date().toISOString() });
    // Semua platform selesai: video besar tidak dibutuhkan lagi (cover tetap disimpan untuk riwayat).
    if (status === 'done') {
      for (const f of videoFiles(store.getPost(id))) fs.unlink(f, () => {});
      store.updatePost(id, { fileName: null, filesRemoved: true });
    }
  } finally {
    running.delete(id);
    setImmediate(tick); // langsung lanjut ke postingan berikutnya yang sudah waktunya
  }
}

// Satu postingan sekali jalan (paling awal dulu), supaya memori aman dan video tidak terbit beruntun.
function tick() {
  if (running.size) return;
  const now = Date.now();
  const due = store
    .listPosts()
    .filter((p) => p.status === 'scheduled' && new Date(p.scheduledAt).getTime() <= now)
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))[0];
  if (due) processPost(due.id).catch((e) => log('Error penjadwal:', e));
}

function start() {
  // Unggahan yang terputus karena aplikasi ditutup: tandai gagal supaya tidak terposting dobel.
  for (const post of store.listPosts()) {
    if (post.status === 'processing') {
      for (const [name, p] of Object.entries(post.platforms)) {
        if (p.status === 'uploading') {
          store.updatePlatform(post.id, name, {
            status: 'failed',
            progress: null,
            error: 'Terputus karena aplikasi ditutup. Cek dulu di platform, lalu klik "Coba lagi" bila perlu.',
          });
        }
      }
      store.updatePost(post.id, { status: overallStatus(store.getPost(post.id)) });
    }
  }
  setInterval(tick, 20 * 1000);
  tick();
  // Siapkan video bercover untuk postingan terjadwal yang belum punya (misalnya setelah aplikasi dinyalakan ulang).
  for (const post of store.listPosts()) if (post.status === 'scheduled') ensureCoverVideo(post.id);
}

// Persiapan awal untuk postingan terjadwal: video bercover untuk TikTok & Instagram.
function prepare(id) {
  return ensureCoverVideo(id);
}

module.exports = { start, processPost, tick, ensureCoverVideo, prepare, videoFiles };
