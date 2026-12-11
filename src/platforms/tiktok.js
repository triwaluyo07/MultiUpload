// TikTok lewat Content Posting API v2 (OAuth + FILE_UPLOAD).
// mode "direct" = langsung terbit, mode "inbox" = masuk draf/notifikasi TikTok untuk diselesaikan di HP.
const fs = require('fs');
const store = require('../store');
const { request, sleep } = require('../http');
const text = require('../text');

const API = 'https://open.tiktokapis.com/v2';

function redirectUri() {
  return `${store.getConfig().baseUrl}/auth/tiktok/callback`;
}

// Minta kedua izin sekaligus, supaya ganti mode (langsung/draf) tidak perlu login ulang.
function scopes() {
  return 'user.info.basic,video.publish,video.upload';
}

function authUrl(state) {
  const c = store.getConfig().tiktok;
  if (!c.clientKey || !c.clientSecret) throw new Error('Isi Client Key & Client Secret TikTok dulu di Pengaturan.');
  const p = new URLSearchParams({
    client_key: c.clientKey,
    response_type: 'code',
    scope: scopes(),
    redirect_uri: redirectUri(),
    state,
  });
  return `https://www.tiktok.com/v2/auth/authorize/?${p}`;
}

function saveTokens(body) {
  const tokens = {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    open_id: body.open_id,
    scope: body.scope,
    expires_at: Date.now() + (body.expires_in - 60) * 1000,
    refresh_expires_at: Date.now() + (body.refresh_expires_in || 0) * 1000,
  };
  store.saveConfig({ tiktok: { tokens } });
  return tokens;
}

async function tokenRequest(params) {
  const c = store.getConfig().tiktok;
  const { body } = await request(`${API}/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: c.clientKey, client_secret: c.clientSecret, ...params }),
  });
  if (body.error && body.error !== 'ok' && !body.access_token) {
    throw new Error(`TikTok: ${body.error_description || body.error}`);
  }
  return saveTokens(body);
}

async function handleCallback(code) {
  const tokens = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  try {
    const { body } = await request(`${API}/user/info/?fields=display_name`, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    store.saveConfig({ tiktok: { displayName: body.data?.user?.display_name || '' } });
  } catch {}
}

async function accessToken() {
  const t = store.getConfig().tiktok.tokens;
  if (!t?.refresh_token) throw new Error('Akun TikTok belum terhubung.');
  if (Date.now() < t.expires_at) return t.access_token;
  const fresh = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
  return fresh.access_token;
}

async function api(path, token, payload) {
  const { body } = await request(`${API}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(payload || {}),
  });
  if (body.error && body.error.code && body.error.code !== 'ok') {
    throw new Error(`TikTok: ${body.error.code} - ${body.error.message}`);
  }
  return body.data;
}

function chunkPlan(size) {
  const MB = 1024 * 1024;
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) }; // potongan terakhir menampung sisanya
}

async function upload(post, onProgress) {
  const c = store.getConfig().tiktok;
  const token = await accessToken();
  const withCover = !!(post.coverVideoPath && fs.existsSync(post.coverVideoPath));
  const buf = fs.readFileSync(withCover ? post.coverVideoPath : post.filePath);
  const size = buf.length;
  const { chunkSize, count } = chunkPlan(size);
  const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count };
  const caption = text.tiktok(post);

  let init;
  if (c.mode === 'inbox') {
    onProgress('Menyiapkan unggahan ke draf TikTok…');
    init = await api('/post/publish/inbox/video/init/', token, { source_info });
  } else {
    onProgress('Mengecek info kreator…');
    const creator = await api('/post/publish/creator_info/query/', token);
    const options = creator.privacy_level_options || ['SELF_ONLY'];
    const privacy = options.includes(c.privacy) ? c.privacy : options.includes('SELF_ONLY') ? 'SELF_ONLY' : options[0];
    init = await api('/post/publish/video/init/', token, {
      post_info: {
        title: caption,
        privacy_level: privacy,
        disable_duet: !!creator.duet_disabled,
        disable_stitch: !!creator.stitch_disabled,
        disable_comment: !!creator.comment_disabled,
        video_cover_timestamp_ms: withCover ? 0 : 1000,
      },
      source_info,
    });
  }

  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    const end = i === count - 1 ? size : start + chunkSize;
    onProgress(`Mengunggah bagian ${i + 1}/${count}…`);
    const res = await fetch(init.upload_url, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(end - start),
        'Content-Range': `bytes ${start}-${end - 1}/${size}`,
      },
      body: buf.subarray(start, end),
    });
    if (!res.ok) throw new Error(`TikTok upload gagal: HTTP ${res.status} ${await res.text()}`);
  }

  // Pantau status hingga selesai (maks ~10 menit).
  for (let i = 0; i < 60; i++) {
    await sleep(10000);
    const st = await api('/post/publish/status/fetch/', token, { publish_id: init.publish_id });
    onProgress(`TikTok memproses… (${st.status})`);
    if (st.status === 'PUBLISH_COMPLETE') {
      const postId = st.publicaly_available_post_id?.[0];
      return {
        id: postId || init.publish_id,
        url: postId ? `https://www.tiktok.com/@/video/${postId}` : null,
        note: postId ? null : 'Terbit (privasi terbatas, cek di aplikasi TikTok).',
      };
    }
    if (st.status === 'SEND_TO_USER_INBOX') {
      return { id: init.publish_id, note: 'Masuk ke notifikasi TikTok: buka aplikasi TikTok untuk menerbitkan.' };
    }
    if (st.status === 'FAILED') throw new Error(`TikTok gagal: ${st.fail_reason || 'tidak diketahui'}`);
  }
  throw new Error('TikTok terlalu lama memproses video.');
}

module.exports = { authUrl, handleCallback, upload };
