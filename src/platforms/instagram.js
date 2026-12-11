// Instagram Reels. Mendukung dua jenis token:
//  - "IGAA…" (Instagram Login)                    → graph.instagram.com
//  - "EAA…"  (Unified/Facebook Login, system user) → graph.facebook.com
// Video diunggah langsung dari komputer dengan resumable upload, jadi tidak perlu hosting publik.
const fs = require('fs');
const store = require('../store');
const { request, sleep } = require('../http');
const text = require('../text');
const media = require('../media');
const publicfile = require('../publicfile');

const VERSION = 'v23.0';
const isFacebookToken = (t) => /^EA/.test(t || '');
const apiFor = (t) => `https://${isFacebookToken(t) ? 'graph.facebook.com' : 'graph.instagram.com'}/${VERSION}`;
const q = (t) => `access_token=${encodeURIComponent(t)}`;

// Cari akun Instagram Profesional yang bisa diakses token Facebook/system-user.
async function findFacebookIgAccounts(accessToken) {
  const API = apiFor(accessToken);
  const found = [];
  const tryGet = async (url) => {
    try {
      return (await request(url)).body;
    } catch {
      return null;
    }
  };
  const pages = await tryGet(`${API}/me/accounts?fields=name,instagram_business_account{id,username}&limit=100&${q(accessToken)}`);
  for (const p of pages?.data || []) if (p.instagram_business_account) found.push(p.instagram_business_account);
  if (!found.length) {
    const direct = await tryGet(`${API}/me/instagram_accounts?fields=id,username&${q(accessToken)}`);
    for (const a of direct?.data || []) found.push(a);
  }
  return found;
}

async function connect(accessToken, accountId) {
  const API = apiFor(accessToken);
  let userId;
  let username;

  if (!isFacebookToken(accessToken)) {
    const { body } = await request(`${API}/me?fields=user_id,username&${q(accessToken)}`);
    userId = body.user_id || body.id;
    username = body.username;
  } else if (accountId) {
    const { body } = await request(`${API}/${encodeURIComponent(accountId)}?fields=id,username&${q(accessToken)}`);
    userId = body.id;
    username = body.username;
  } else {
    await request(`${API}/me?fields=id,name&${q(accessToken)}`); // memastikan token valid
    const accounts = await findFacebookIgAccounts(accessToken);
    if (!accounts.length) {
      throw new Error(
        'Token valid, tapi akun Instagram tidak ditemukan otomatis. Isi kolom "Instagram Account ID" lalu klik Hubungkan lagi.'
      );
    }
    userId = accounts[0].id;
    username = accounts[0].username;
  }

  store.saveConfig({
    instagram: { accessToken, userId, username, tokenUpdatedAt: new Date().toISOString() },
  });
  return { userId, username };
}

// Token Instagram Login berlaku 60 hari; diperpanjang otomatis bila umurnya > 7 hari.
// Token system-user (EAA…) tidak kedaluwarsa, jadi tidak perlu diperpanjang.
async function token() {
  const c = store.getConfig().instagram;
  if (!c.accessToken) throw new Error('Akun Instagram belum terhubung.');
  if (isFacebookToken(c.accessToken)) return c.accessToken;
  const age = Date.now() - new Date(c.tokenUpdatedAt || 0).getTime();
  if (age > 7 * 24 * 3600 * 1000) {
    try {
      const { body } = await request(
        `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(c.accessToken)}`
      );
      store.saveConfig({ instagram: { accessToken: body.access_token, tokenUpdatedAt: new Date().toISOString() } });
      return body.access_token;
    } catch (e) {
      console.warn('Gagal memperpanjang token Instagram:', e.message);
    }
  }
  return c.accessToken;
}

// Satu percobaan lengkap: container baru → unggah → tunggu siap. Mengembalikan id container yang siap terbit.
async function uploadOnce({ c, accessToken, API, post, videoPath, onProgress, label }) {
  const size = fs.statSync(videoPath).size;
  onProgress(`${label}Membuat container Reels…`);
  const params = new URLSearchParams({
    media_type: 'REELS',
    upload_type: 'resumable',
    caption: text.instagram(post),
    share_to_feed: String(c.shareToFeed !== false),
    thumb_offset: '0',
    access_token: accessToken,
  });
  const { body: container } = await request(`${API}/${c.userId}/media`, { method: 'POST', body: params });
  const uploadUri = container.uri || `https://rupload.facebook.com/ig-api-upload/${VERSION}/${container.id}`;

  // Unggah per bagian 8 MB: file besar yang dikirim sekaligus ditolak Instagram ("Request processing failed").
  // Server membalas 206 untuk tiap bagian dan 200 saat file lengkap. Tiap bagian dicoba ulang hingga 3 kali.
  // Bila server meminta posisi lain (HTTP 412 "Maximum accepted offset: N"), lanjutkan dari posisi N.
  const buf = fs.readFileSync(videoPath);
  const CHUNK = 8 * 1024 * 1024;
  let offset = 0;
  let failures = 0;
  let resets = 0;
  while (offset < size) {
    onProgress(`${label}Mengunggah video… ${Math.round((offset / size) * 100)}%`);
    const end = Math.min(size, offset + CHUNK);
    try {
      await request(uploadUri, {
        method: 'POST',
        headers: { Authorization: `OAuth ${accessToken}`, offset: String(offset), file_size: String(size) },
        body: buf.subarray(offset, end),
      });
      offset = end;
      failures = 0;
    } catch (e) {
      const m = /Maximum accepted offset:\s*(\d+)/i.exec(e.message);
      if (e.status === 412 && m) {
        const next = Number(m[1]);
        if (next < offset && ++resets > 3) throw new Error(`Instagram berulang kali mengulang unggahan dari awal: ${e.message}`);
        offset = next;
        continue;
      }
      // Bagian terakhir kadang ditolak "Request processing failed": unggahan ini gagal, coba lagi dari awal.
      if (e.body?.debug_info?.type === 'ProcessingFailedError') throw e;
      if (++failures >= 3) throw new Error(`Gagal mengunggah ke Instagram (posisi ${Math.round((offset / size) * 100)}%): ${e.message}`);
      await sleep(3000 * failures);
    }
  }

  return waitReady({ API, accessToken, id: container.id, onProgress, label, maxSec: 300 });
}

// Tunggu Instagram selesai memproses video. Mengembalikan id container yang siap terbit.
async function waitReady({ API, accessToken, id, onProgress, label, maxSec }) {
  for (let t = 0; t < maxSec; t += 10) {
    onProgress(`${label}Instagram memproses video… (${t} dtk)`);
    await sleep(10000);
    const { body: st } = await request(`${API}/${id}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`);
    if (st.status_code === 'FINISHED') return id;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
      throw new Error(`Instagram menolak video: ${st.status || st.status_code}`);
    }
  }
  throw new Error('Instagram terlalu lama memproses video.');
}

// Cara utama: Instagram mengambil sendiri video lewat alamat https sementara (kualitas penuh, paling andal).
// Alamat hanya berisi file video itu dan ditutup begitu Instagram selesai memprosesnya.
async function uploadViaUrl({ c, accessToken, API, post, videoPath, onProgress, label }) {
  onProgress(`${label}Membuka alamat sementara untuk Instagram…`);
  const shared = await publicfile.share(videoPath);
  try {
    onProgress(`${label}Membuat container Reels…`);
    const { body: container } = await request(`${API}/${c.userId}/media`, {
      method: 'POST',
      body: new URLSearchParams({
        media_type: 'REELS',
        video_url: shared.url,
        caption: text.instagram(post),
        share_to_feed: String(c.shareToFeed !== false),
        thumb_offset: '0',
        access_token: accessToken,
      }),
    });
    return await waitReady({ API, accessToken, id: container.id, onProgress, label: `${label}(Instagram mengambil video) `, maxSec: 600 });
  } finally {
    shared.close();
  }
}

// Cara cadangan: unggah langsung dari PC memakai versi ringan (Instagram sering menolak file besar lewat cara ini).
async function uploadDirect({ c, accessToken, API, post, onProgress }) {
  const src = [post.coverVideoPath, post.filePath].find((p) => p && fs.existsSync(p));
  const base = post.filePath.replace(/\.[^.]+$/, '');
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const label = `(unggah langsung ${attempt}/3) `;
    try {
      onProgress(`${label}Menyiapkan versi ringan…`);
      const videoPath = attempt === 1
        ? await media.makeInstagramVideo(src, `${base}-ig.mp4`)
        : await media.makeInstagramVideo(src, `${base}-ig540.mp4`, 960);
      return await uploadOnce({ c, accessToken, API, post, videoPath, onProgress, label });
    } catch (e) {
      lastErr = e;
      if (e.status === 401 || /OAuth|permission|token/i.test(e.message)) break;
      if (attempt < 3) await sleep(10000);
    }
  }
  throw lastErr;
}

async function upload(post, onProgress) {
  const c = store.getConfig().instagram;
  const accessToken = await token();
  const API = apiFor(accessToken);
  const videoPath = [post.coverVideoPath, post.filePath].find((p) => p && fs.existsSync(p));
  const ctx = { c, accessToken, API, post, videoPath, onProgress };

  let creationId;
  let urlErr;
  if (publicfile.cloudflaredPath()) {
    for (let attempt = 1; attempt <= 2 && !creationId; attempt++) {
      try {
        creationId = await uploadViaUrl({ ...ctx, label: attempt > 1 ? '(percobaan 2/2) ' : '' });
      } catch (e) {
        urlErr = e;
        console.warn(`Instagram via URL gagal (percobaan ${attempt}):`, e.message);
        if (e.status === 401 || /OAuth|permission|token/i.test(e.message)) throw e;
      }
    }
  }
  if (!creationId) {
    try {
      creationId = await uploadDirect(ctx);
    } catch (e) {
      throw new Error(urlErr ? `Lewat alamat sementara: ${urlErr.message} | Unggah langsung: ${e.message}` : e.message);
    }
  }
  const container = { id: creationId };

  onProgress('Menerbitkan Reels…');
  const { body: pub } = await request(`${API}/${c.userId}/media_publish`, {
    method: 'POST',
    body: new URLSearchParams({ creation_id: container.id, access_token: accessToken }),
  });

  let url = null;
  try {
    const { body: m } = await request(
      `${API}/${pub.id}?fields=permalink&access_token=${encodeURIComponent(accessToken)}`
    );
    url = m.permalink;
  } catch {}
  return { id: pub.id, url };
}

module.exports = { connect, upload };
