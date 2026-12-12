// YouTube Shorts lewat YouTube Data API v3 (OAuth 2.0 + resumable upload).
const fs = require('fs');
const store = require('../store');
const { request } = require('../http');
const media = require('../media');
const text = require('../text');

const SCOPE = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';

function redirectUri() {
  return `${store.getConfig().baseUrl}/auth/youtube/callback`;
}

function authUrl(state) {
  const c = store.getConfig().youtube;
  if (!c.clientId || !c.clientSecret) throw new Error('Isi Client ID & Client Secret YouTube dulu di Pengaturan.');
  const p = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function handleCallback(code) {
  const c = store.getConfig().youtube;
  const { body } = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
    }),
  });
  const tokens = {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_at: Date.now() + (body.expires_in - 60) * 1000,
    connected_at: Date.now(),
  };
  store.saveConfig({ youtube: { tokens } });

  let channelName = '';
  try {
    const { body: ch } = await request('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    channelName = ch.items?.[0]?.snippet?.title || '';
  } catch {}
  store.saveConfig({ youtube: { channelName } });
}

async function accessToken() {
  const c = store.getConfig().youtube;
  if (!c.tokens?.refresh_token) throw new Error('Akun YouTube belum terhubung.');
  if (c.tokens.access_token && Date.now() < c.tokens.expires_at) return c.tokens.access_token;
  let body;
  try {
    ({ body } = await request('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: c.clientId,
        client_secret: c.clientSecret,
        refresh_token: c.tokens.refresh_token,
        grant_type: 'refresh_token',
      }),
    }));
  } catch (e) {
    if (e.body?.error !== 'invalid_grant') throw e;
    // Aplikasi Google berstatus "Testing": sambungan otomatis diputus Google setelah 7 hari.
    store.saveConfig({ youtube: { tokens: null } });
    throw new Error(
      'Sambungan YouTube habis (Google memutusnya tiap 7 hari). Buka Akun & Pengaturan → Hubungkan YouTube lagi, lalu klik "Coba lagi".'
    );
  }
  const tokens = { ...c.tokens, access_token: body.access_token, expires_at: Date.now() + (body.expires_in - 60) * 1000 };
  store.saveConfig({ youtube: { tokens } });
  return tokens.access_token;
}

function buildMeta(post) {
  const c = store.getConfig().youtube;
  const t = text.youtube(post);
  let title = t.title.replace(/[<>]/g, '').trim();
  if (!/#shorts/i.test(title) && title.length + 8 <= 100) title += ' #Shorts';
  title = title.slice(0, 100);

  const desc = [t.description, /#shorts/i.test(t.description) ? '' : '#Shorts']
    .filter(Boolean)
    .join('\n\n')
    .replace(/[<>]/g, '')
    .slice(0, 5000);

  const tags = (post.hashtags || '')
    .split(/\s+/)
    .map((t) => t.replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 30);

  return {
    snippet: { title, description: desc, tags, categoryId: c.categoryId || '1' },
    status: { privacyStatus: c.privacy || 'public', selfDeclaredMadeForKids: !!c.madeForKids },
  };
}

async function upload(post, onProgress) {
  const token = await accessToken();
  const videoPath = [post.coverVideoPath, post.filePath].find((p) => p && fs.existsSync(p));
  const size = fs.statSync(videoPath).size;

  onProgress('Menyiapkan unggahan…');
  const { res } = await request(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(size),
        'X-Upload-Content-Type': 'video/*',
      },
      body: JSON.stringify(buildMeta(post)),
    }
  );
  const location = res.headers.get('location');
  if (!location) throw new Error('YouTube tidak mengembalikan URL unggahan.');

  onProgress('Mengunggah video…');
  const { body } = await request(location, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'video/*', 'Content-Length': String(size) },
    body: fs.readFileSync(videoPath),
  });

  const result = { id: body.id, url: `https://youtube.com/shorts/${body.id}` };

  if (post.coverPath && fs.existsSync(post.coverPath)) {
    onProgress('Memasang cover…');
    try {
      const thumb = await media.youtubeThumb(post.coverPath, post.coverPath.replace(/\.[^.]+$/, '') + '-yt.jpg');
      await request(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${body.id}&uploadType=media`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': /\.png$/i.test(thumb) ? 'image/png' : 'image/jpeg',
          },
          body: fs.readFileSync(thumb),
        }
      );
    } catch (e) {
      const hint = e.status === 403 ? ' Verifikasi channel dengan nomor HP di youtube.com/verify agar bisa memasang cover.' : '';
      result.note = `Video terunggah, tapi cover gagal dipasang: ${e.message}.${hint}`;
    }
  }
  return result;
}

module.exports = { authUrl, handleCallback, upload };
