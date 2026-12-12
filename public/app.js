const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const NAMES = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' };
const POST_STATE = { scheduled: 'Terjadwal', processing: 'Diproses', done: 'Selesai', partial: 'Sebagian', failed: 'Gagal' };
const STATUS = {
  pending: 'menunggu', uploading: 'mengunggah', done: 'terkirim', failed: 'gagal', skipped: 'dilewati',
};
let settings = null;
let posts = [];
let filter = 'upcoming';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function toast(msg, type = '') {
  const d = document.createElement('div');
  d.className = type;
  d.textContent = msg;
  $('#toast').append(d);
  setTimeout(() => d.remove(), type === 'e' ? 8000 : 4000);
}

const onPhone = !['localhost', '127.0.0.1'].includes(location.hostname);
if (onPhone) document.documentElement.classList.add('remote');

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// ---------- Navigasi tab ----------
function showTab() {
  const [hash, query] = location.hash.slice(1).split('?');
  const tab = ['dashboard', 'new', 'queue', 'settings'].includes(hash) ? hash : 'dashboard';
  $$('.tab').forEach((t) => (t.hidden = t.id !== `tab-${tab}`));
  $$('nav a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  if (query) {
    const q = new URLSearchParams(query);
    if (q.get('error')) toast(q.get('error'), 'e');
    if (q.get('ok')) toast(`${NAMES[q.get('ok')]} berhasil terhubung!`, 's');
    history.replaceState(null, '', `#${tab}`);
    loadSettings();
  }
}
window.addEventListener('hashchange', showTab);

// ---------- Pengaturan ----------
async function loadSettings() {
  settings = await api('/api/settings');
  $('#ytClientId').value = settings.youtube.clientId || '';
  $('#ytPrivacy').value = settings.youtube.privacy;
  $('#ytKids').checked = settings.youtube.madeForKids;
  $('#igFeed').checked = settings.instagram.shareToFeed !== false;
  $('#ttClientKey').value = settings.tiktok.clientKey || '';
  $('#ttMode').value = settings.tiktok.mode;
  $('#ttPrivacy').value = settings.tiktok.privacy;
  $('#baseUrl').value = settings.baseUrl;
  $('#ytClientSecret').placeholder = settings.youtube.hasSecret ? '(tersimpan, isi untuk mengganti)' : '';
  $('#ttClientSecret').placeholder = settings.tiktok.hasSecret ? '(tersimpan, isi untuk mengganti)' : '';
  $$('.redir').forEach((c) => (c.textContent = settings.baseUrl + c.dataset.path));

  renderRemote();
  renderDashboard();
  for (const p of ['youtube', 'instagram', 'tiktok']) {
    const s = settings[p];
    const el = $(`[data-status="${p}"]`);
    el.className = `status ${s.connected ? 'on' : 'off'}`;
    el.textContent = s.connected ? `Terhubung${s.account ? ': ' + s.account : ''}` : 'Belum terhubung';
    const em = $(`em[data-acc="${p}"]`);
    em.textContent = s.connected ? s.account || 'terhubung' : 'belum terhubung';
    em.classList.toggle('off', !s.connected);
  }
}

// ---------- Akses dari HP ----------
function renderRemote() {
  const r = settings.remote;
  const st = $('#remoteStatus');
  st.className = `status ${r.hasPin ? 'on' : 'off'}`;
  st.textContent = r.hasPin ? `PIN aktif, ${r.phones} HP sudah masuk` : 'Belum aktif: atur PIN dulu';
  $('#remoteAddrs').innerHTML = r.addresses.length
    ? r.addresses.map((x) => `<li><code>${esc(x.url)}</code>${x.tailscale ? ' <small>lewat Tailscale, bisa dari mana saja</small>' : ' <small>Wi-Fi rumah</small>'}</li>`).join('')
    : '<li class="muted">PC ini belum tersambung ke jaringan Wi-Fi atau kabel.</li>';
}
$('#pinForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    settings = await api('/api/remote/pin', { method: 'POST', body: JSON.stringify({ pin: $('#remotePin').value }) });
    $('#remotePin').value = '';
    renderRemote();
  renderDashboard();
    toast('PIN tersimpan. Sekarang buka alamatnya di HP.', 's');
  } catch (err) {
    toast(err.message, 'e');
  }
});
$('#logoutAll').addEventListener('click', async () => {
  if (!confirm('Keluarkan semua HP? HP harus memasukkan PIN lagi.')) return;
  settings = await api('/api/remote/logout-all', { method: 'POST' });
  renderRemote();
  renderDashboard();
  toast('Semua HP sudah dikeluarkan.', 's');
});

$$('[data-save]').forEach((b) =>
  b.addEventListener('click', async () => {
    const which = b.dataset.save;
    const body = {};
    if (which === 'youtube')
      body.youtube = {
        clientId: $('#ytClientId').value,
        clientSecret: $('#ytClientSecret').value,
        privacy: $('#ytPrivacy').value,
        madeForKids: $('#ytKids').checked,
      };
    if (which === 'tiktok')
      body.tiktok = {
        clientKey: $('#ttClientKey').value,
        clientSecret: $('#ttClientSecret').value,
        mode: $('#ttMode').value,
        privacy: $('#ttPrivacy').value,
      };
    if (which === 'general') body.baseUrl = $('#baseUrl').value;
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify(body) });
      $('#ytClientSecret').value = $('#ttClientSecret').value = '';
      toast('Tersimpan', 's');
      loadSettings();
    } catch (e) {
      toast(e.message, 'e');
    }
  })
);

$('#igFeed').addEventListener('change', () =>
  api('/api/settings', { method: 'POST', body: JSON.stringify({ instagram: { shareToFeed: $('#igFeed').checked } }) })
);

$('#igConnect').addEventListener('click', async () => {
  try {
    await api('/api/instagram/connect', {
      method: 'POST',
      body: JSON.stringify({ accessToken: $('#igToken').value, accountId: $('#igAccountId').value }),
    });
    $('#igToken').value = '';
    $('#igAccountId').value = '';
    toast('Instagram terhubung!', 's');
    loadSettings();
  } catch (e) {
    toast('Instagram: ' + e.message, 'e');
  }
});

$$('[data-disconnect]').forEach((b) =>
  b.addEventListener('click', async () => {
    if (!confirm(`Putuskan akun ${NAMES[b.dataset.disconnect]}?`)) return;
    await api(`/api/disconnect/${b.dataset.disconnect}`, { method: 'POST' });
    loadSettings();
  })
);

// ---------- Form postingan ----------
const input = $('#videoInput');
const drop = $('#drop');
function setFile(file) {
  if (!file) return;
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  const v = $('#preview');
  v.src = URL.createObjectURL(file);
  v.hidden = false;
  $('#dropText').hidden = true;
  v.onloadedmetadata = () => {
    const vertical = v.videoHeight > v.videoWidth;
    const d = v.duration;
    const warn = [];
    if (!vertical) warn.push('Video tidak vertikal, sebaiknya 9:16.');
    if (d > 180) warn.push('Lebih dari 3 menit: YouTube tidak menganggapnya Shorts.');
    $('#videoInfo').innerHTML =
      `<span>${esc(file.name)}</span><span>${(file.size / 1048576).toFixed(1)} MB</span><span>${v.videoWidth}×${v.videoHeight}</span><span>${d.toFixed(1)} dtk</span>` +
      warn.map((w) => `<div class="warn">${w}</div>`).join('');
  };
}
input.addEventListener('change', () => setFile(input.files[0]));
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  setFile(e.dataTransfer.files[0]);
});

// Penghitung karakter per kolom (hashtag ikut dihitung untuk deskripsi/caption).
function updateCount() {
  const f = $('#postForm');
  const tags = f.hashtags.value.trim();
  $$('.cnt').forEach((c) => {
    const v = f[c.dataset.for].value.trim();
    const len = c.dataset.for === 'ytTitle' ? v.length : (v && tags ? v.length + 2 + tags.length : v.length + tags.length);
    c.textContent = `${len}/${c.dataset.max}`;
    c.classList.toggle('over', len > Number(c.dataset.max));
  });
}
$('#postForm').addEventListener('input', updateCount);

// Kotak platform: abu-abu & tertutup bila tidak dicentang.
function syncPlatforms() {
  $$('.pfbox').forEach((b) => b.classList.toggle('off', !$('input[name=pf]', b).checked));
}
$$('input[name=pf]').forEach((c) => c.addEventListener('change', syncPlatforms));

$('#copyYt').addEventListener('click', () => {
  const f = $('#postForm');
  const t = f.ytTitle.value.trim();
  if (!t) return toast('Isi judul YouTube dulu.', 'e');
  f.igCaption.value = t;
  f.ttCaption.value = t;
  updateCount();
});

// TikTok dijadwalkan di TikTok Studio: salin caption + hashtag (sama seperti yang dikirim aplikasi).
// Caption terakhir diingat, jadi tombol tetap bisa dipakai setelah form dikosongkan.
let lastTt = '';
$('#copyTt').addEventListener('click', async () => {
  const f = $('#postForm');
  const text = [f.ttCaption.value, f.hashtags.value].map((s) => s.trim()).filter(Boolean).join('\n\n') || lastTt;
  if (!text) return toast('Isi caption TikTok dulu.', 'e');
  lastTt = text;
  try {
    await navigator.clipboard.writeText(text);
    toast('Caption TikTok disalin. Tempel di TikTok Studio.', 's');
  } catch {
    toast('Gagal menyalin. Salin manual dari kolom caption.', 'e');
  }
});
$('#postForm').addEventListener('input', () => {
  const f = $('#postForm');
  lastTt = [f.ttCaption.value, f.hashtags.value].map((s) => s.trim()).filter(Boolean).join('\n\n') || lastTt;
});

// ---------- Cover ----------
const coverInput = $('#coverInput');
function setCover(file) {
  if (!file || !/^image\//.test(file.type)) return file && toast('Cover harus berupa gambar (JPG/PNG).', 'e');
  const dt = new DataTransfer();
  dt.items.add(file);
  coverInput.files = dt.files;
  $('#coverPreview').src = URL.createObjectURL(file);
  $('#coverPreview').hidden = false;
  $('#coverText').hidden = true;
  $('#coverActions').hidden = false;
}
function clearCover() {
  coverInput.value = '';
  $('#coverPreview').hidden = true;
  $('#coverPreview').removeAttribute('src');
  $('#coverText').hidden = false;
  $('#coverActions').hidden = true;
}
coverInput.addEventListener('change', () => setCover(coverInput.files[0]));
$('#coverRemove').addEventListener('click', clearCover);
const coverDrop = $('#coverDrop');
coverDrop.addEventListener('dragover', (e) => { e.preventDefault(); coverDrop.classList.add('over'); });
coverDrop.addEventListener('dragleave', () => coverDrop.classList.remove('over'));
coverDrop.addEventListener('drop', (e) => {
  e.preventDefault();
  coverDrop.classList.remove('over');
  setCover(e.dataTransfer.files[0]);
});

const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
$$('input[name=when]').forEach((r) =>
  r.addEventListener('change', () => {
    const later = $('input[name=when]:checked').value === 'later';
    $('#scheduleBox').hidden = !later;
    $('#submitBtn').textContent = later ? 'Jadwalkan ke Semua Platform' : 'Kirim ke Semua Platform';
    if (later && !$('#scheduledAt').value) $('#scheduledAt').value = toLocalInput(new Date(Date.now() + 3600000));
  })
);

function buildQuickSlots() {
  const slots = [];
  const now = new Date();
  for (const dayOffset of [0, 1, 2]) {
    for (const hour of [12, 17, 19]) {
      const d = new Date(now);
      d.setDate(d.getDate() + dayOffset);
      d.setHours(hour, 0, 0, 0);
      if (d > now) slots.push(d);
    }
  }
  $('#quickSlots').innerHTML = '';
  slots.slice(0, 6).forEach((d) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = d.toLocaleString('id-ID', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    b.onclick = () => ($('#scheduledAt').value = toLocalInput(d));
    $('#quickSlots').append(b);
  });
}

$('#postForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  if (!input.files[0]) return toast('Pilih video dulu.', 'e');
  const chosen = $$('input[name=pf]:checked').map((c) => c.value);
  if (!chosen.length) return toast('Pilih minimal satu platform.', 'e');
  const notConnected = chosen.filter((p) => !settings?.[p]?.connected);
  if (notConnected.length && !confirm(`${notConnected.map((p) => NAMES[p]).join(', ')} belum terhubung dan akan gagal. Lanjutkan?`)) return;

  const later = $('input[name=when]:checked').value === 'later';
  let when = new Date();
  if (later) {
    when = new Date($('#scheduledAt').value);
    if (isNaN(when)) return toast('Isi tanggal & jam jadwal.', 'e');
  }

  if (chosen.includes('youtube') && !f.ytTitle.value.trim()) return toast('Isi judul YouTube.', 'e');
  if (chosen.includes('tiktok') && !f.ttCaption.value.trim() && !confirm('Judul TikTok kosong. Lanjutkan tanpa judul?')) return;
  if (chosen.includes('instagram') && !f.igCaption.value.trim() && !confirm('Caption Instagram kosong. Lanjutkan tanpa caption?')) return;

  const fd = new FormData();
  for (const k of ['ytTitle', 'ytDescription', 'igCaption', 'ttCaption', 'hashtags']) fd.append(k, f[k].value);
  fd.append('platforms', chosen.join(','));
  fd.append('scheduledAt', when.toISOString());
  fd.append('coverInVideo', String($('#coverInVideo').checked));
  fd.append('video', input.files[0]);
  if (coverInput.files[0]) fd.append('cover', coverInput.files[0]);

  const btn = $('#submitBtn');
  btn.disabled = true;
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/posts');
  xhr.upload.onprogress = (ev) => {
    if (ev.lengthComputable) $('#uploadProgress').textContent = `Menyimpan video… ${Math.round((ev.loaded / ev.total) * 100)}%`;
  };
  xhr.onload = () => {
    btn.disabled = false;
    $('#uploadProgress').textContent = '';
    const data = JSON.parse(xhr.responseText || '{}');
    if (xhr.status >= 400) return toast(data.error || 'Gagal', 'e');
    toast(later ? `Terjadwal: ${when.toLocaleString('id-ID')}` : 'Sedang dikirim ke semua platform…', 's');
    f.reset();
    input.value = '';
    $('#preview').hidden = true;
    $('#preview').removeAttribute('src');
    $('#dropText').hidden = false;
    $('#videoInfo').textContent = '';
    clearCover();
    syncPlatforms();
    updateCount();
    $('#scheduleBox').hidden = true;
    $('#submitBtn').textContent = 'Kirim ke Semua Platform';
    location.hash = 'queue';
    loadPosts();
  };
  xhr.onerror = () => {
    btn.disabled = false;
    toast('Koneksi ke aplikasi terputus.', 'e');
  };
  xhr.send(fd);
});

// ---------- Daftar jadwal ----------
$$('.filters button').forEach((b) =>
  b.addEventListener('click', () => {
    filter = b.dataset.filter;
    $$('.filters button').forEach((x) => x.classList.toggle('active', x === b));
    renderPosts();
  })
);

async function loadPosts() {
  try {
    posts = await api('/api/posts');
    renderPosts();
    renderDashboard();
  } catch {}
}

function renderPosts() {
  const upcoming = posts.filter((p) => p.status === 'scheduled' || p.status === 'processing');
  $('#queueCount').textContent = upcoming.length || '';
  let list = filter === 'upcoming' ? upcoming : filter === 'history' ? posts.filter((p) => !upcoming.includes(p)).reverse() : posts;

  if (!list.length) {
    $('#queueList').innerHTML = `<div class="empty">${filter === 'upcoming' ? 'Belum ada jadwal. Buat postingan baru!' : 'Belum ada riwayat.'}</div>`;
    return;
  }

  let html = '';
  let lastDay = '';
  for (const p of list) {
    const d = new Date(p.scheduledAt);
    const day = d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (day !== lastDay) {
      html += `<div class="day">${day}</div>`;
      lastDay = day;
    }
    const badges = Object.entries(p.platforms)
      .filter(([, s]) => s.enabled)
      .map(([name, s]) => {
        const label = `${NAMES[name]}: ${s.status === 'uploading' && s.progress ? esc(s.progress) : STATUS[s.status]}`;
        const inner = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${label}</a>` : label;
        return `<span class="badge ${s.status}" title="${esc(s.note || '')}">${inner}</span>`;
      })
      .join('');
    const errors = Object.entries(p.platforms)
      .filter(([, s]) => s.error)
      .map(([n, s]) => `<div class="err">${NAMES[n]}: ${esc(s.error)}</div>`)
      .join('');
    const notes = Object.entries(p.platforms)
      .filter(([, s]) => s.note)
      .map(([n, s]) => `<div class="muted">${NAMES[n]}: ${esc(s.note)}</div>`)
      .join('');
    const warns = [...(p.warnings || []), ...(p.coverError ? [p.coverError] : [])]
      .map((w) => `<div class="warn">${esc(w)}</div>`)
      .join('');
    const t = p.texts || {};
    const ptexts = p.texts
      ? [
          ['youtube', 'YT', [t.youtube?.title, t.youtube?.description].filter(Boolean).join(': ')],
          ['instagram', 'IG', t.instagram?.caption],
          ['tiktok', 'TT', t.tiktok?.caption],
        ]
          .filter(([pf]) => p.platforms[pf]?.enabled)
          .map(([, label, txt]) => `<div class="ptext"><b>${label}:</b> ${esc(txt || '(kosong)')}</div>`)
          .join('')
      : `<div class="cap">${esc(p.caption)}</div>`;
    const media = p.coverName
      ? `<img class="thumb" src="/videos/${encodeURIComponent(p.coverName)}" alt="Cover" />`
      : p.fileName
        ? `<video src="/videos/${encodeURIComponent(p.fileName)}" preload="metadata" muted></video>`
        : '<div class="thumb"></div>';

    let actions = '';
    if (p.status === 'scheduled') {
      actions = `<button data-act="now" data-id="${p.id}">Kirim sekarang</button>
        <button data-act="edit" data-id="${p.id}">Ubah jadwal</button>
        <button class="danger" data-act="del" data-id="${p.id}">Hapus</button>`;
    } else if (p.status !== 'processing') {
      if (Object.values(p.platforms).some((s) => s.status === 'failed'))
        actions += `<button data-act="retry" data-id="${p.id}">Coba lagi</button>`;
      actions += `<button class="danger" data-act="del" data-id="${p.id}">Hapus</button>`;
    }

    html += `<div class="post">
      ${media}
      <div>
        <div class="time"><span class="state ${p.status}">${POST_STATE[p.status] || p.status}</span>
          ${d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</div>
        <h3><button type="button" class="linkish" data-detail="${p.id}">${esc(p.title || p.originalName)}</button></h3>
        ${ptexts}
        ${p.hashtags ? `<div class="ptext">${esc(p.hashtags)}</div>` : ''}
        <div class="badges">${badges}</div>
        ${errors}${notes}${warns}
      </div>
      <div class="actions">${actions}</div>
    </div>`;
  }
  $('#queueList').innerHTML = html;
}

$('#queueList').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  try {
    if (act === 'now') await api(`/api/posts/${id}/now`, { method: 'POST' });
    if (act === 'retry') await api(`/api/posts/${id}/retry`, { method: 'POST' });
    if (act === 'del') {
      if (!confirm('Hapus postingan ini dari aplikasi? (Video yang sudah terbit di platform tidak ikut terhapus)')) return;
      await api(`/api/posts/${id}`, { method: 'DELETE' });
    }
    if (act === 'edit') {
      const p = posts.find((x) => x.id === id);
      const cur = toLocalInput(new Date(p.scheduledAt)).replace('T', ' ');
      const val = prompt('Jadwal baru (format: YYYY-MM-DD HH:MM)', cur);
      if (!val) return;
      const d = new Date(val.replace(' ', 'T'));
      if (isNaN(d)) return toast('Format tanggal salah.', 'e');
      await api(`/api/posts/${id}`, { method: 'PATCH', body: JSON.stringify({ scheduledAt: d.toISOString() }) });
    }
    loadPosts();
  } catch (err) {
    toast(err.message, 'e');
  }
});


// ---------- Pemandangan pixel 8-bit di Dashboard ----------
// Sprite = baris teks; tiap huruf = satu warna (class px-<huruf>), titik = kosong.
const SPR = {
  head: ['..kkkk..', '.kkkkkk.', '.kffffk.', '.fkffkf.', '..ffff..'],
  blink: ['..kkkk..', '.kkkkkk.', '.kffffk.', '.ffffff.', '..ffff..'],
  body: ['.bbbbbb.', 'fbbbbbbf', 'fbbbbbbf', '..bbbb..'],
  stand: ['..k..k..', '..k..k..', '.kk..kk.'],
  runA: ['..k...k.', '.k.....k', 'kk......'],
  runB: ['...kk...', '...kk...', '..kkk...'],
  box: ['.aaaaa.', 'aakaaaa', 'aaaaaaa', 'aaaaaaa'],
  laptop: ['.kkkkkkk', '.ksssssk', '.ksssssk', '.kkkkkkk', 'kkkkkkkkk'],
  q: ['.ccc.', 'c...c', '...c.', '..c..', '.....', '..c..'],
  house: ['......r......', '.....rrr.....', '....rrrrr....', '...rrrrrrr...', '..rrrrrrrrr..', '.rrrrrrrrrrr.',
    '..wwwwwwwww..', '..wwwwwwwww..', '..wwwwwwwww..', '..wwwwwwwww..', '..wwwwwwwww..', '..wwwwwwwww..',
    '..wwwwwwwww..', '..wwwkkkwww..', '..wwwkkkwww..', '..wwwkkkwww..'],
  cloud: ['...pppp....', '.pppppppp..', 'ppppppppppp'],
  sun: ['..aaa..', '.aaaaa.', 'aaaaaaa', 'aaaaaaa', 'aaaaaaa', '.aaaaa.', '..aaa..'],
};
const FONT = { Y: ['k.k', 'k.k', '.k.', '.k.', '.k.'], T: ['kkk', '.k.', '.k.', '.k.', '.k.'], I: ['kkk', '.k.', '.k.', '.k.', 'kkk'], G: ['.kk', 'k..', 'k.k', 'k.k', '.kk'] };

function spr(rows, x, y, cls = '') {
  let out = '';
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; ) {
      const c = row[i];
      let n = 1;
      while (row[i + n] === c) n++;
      if (c !== '.') out += '<rect x="' + (x + i) + '" y="' + (y + j) + '" width="' + n + '" height="1" class="px-' + c + '"/>';
      i += n;
    }
  });
  return cls ? '<g class="' + cls + '">' + out + '</g>' : out;
}
const word = (w, x, y) => [...w].map((ch, i) => spr(FONT[ch], x + i * 4, y)).join('');

function hero(x, y, mode) {
  const legs = mode === 'run' || mode === 'walk' ? spr(SPR.runA, x, y + 9, 'f1') + spr(SPR.runB, x, y + 9, 'f2') : spr(SPR.stand, x, y + 9);
  const head = mode === 'walk' ? spr(SPR.head, x, y, 'f1 slow') + spr(SPR.blink, x, y, 'f2 slow') : spr(SPR.head, x, y);
  const extra = mode === 'run' ? spr(SPR.box, x, y - 5, 'bob') : mode === 'oops' ? spr(SPR.q, x + 2, y - 8, 'blink') : '';
  return head + spr(SPR.body, x, y + 5) + legs + extra;
}

// Keadaan dari data postingan: upload / berhasil / gagal / santai.
function pixelState() {
  const now = Date.now();
  const busy = posts.find((p) => p.status === 'processing');
  if (busy) return { mode: 'run', post: busy };
  const last = posts.filter((p) => !['scheduled', 'processing'].includes(p.status)).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt))[0];
  const ended = last && Math.max(...Object.values(last.platforms).map((s) => new Date(s.doneAt || 0).getTime()), new Date(last.scheduledAt).getTime());
  if (last && now - ended < 30 * 60000) {
    const failed = Object.values(last.platforms).some((s) => s.enabled && s.status === 'failed');
    return { mode: failed ? 'oops' : 'yay', post: last };
  }
  return { mode: 'idle', post: null };
}

let pixelKey = '';
function renderPixel() {
  const box = $('#pixelScene');
  if (!box) return;
  const st = pixelState();
  const plat = st.post?.platforms || {};
  const houseState = (n) => (!st.post ? 'idle' : plat[n]?.enabled ? plat[n].status : 'none');
  const key = st.mode + ['youtube', 'instagram', 'tiktok'].map(houseState).join();
  if (key === pixelKey) return;
  pixelKey = key;

  const GY = 36;
  let svg = spr(SPR.sun, 8, 4) + spr(SPR.cloud, 40, 6, 'drift') + spr(SPR.cloud, 100, 3, 'drift late');
  svg += '<rect x="0" y="' + GY + '" width="200" height="2" class="px-g"/><rect x="0" y="' + (GY + 2) + '" width="200" height="6" class="px-d"/>';
  [['youtube', 'YT', 124], ['instagram', 'IG', 148], ['tiktok', 'TT', 172]].forEach(([n, lbl, x]) => {
    svg += '<g class="house ' + houseState(n) + '">' + spr(SPR.house, x, GY - 16) + word(lbl, x + 3, GY - 9) + '</g>';
  });
  if (st.mode === 'idle') svg += spr(SPR.laptop, 22, GY - 5, 'screen') + '<g class="walker">' + hero(40, GY - 12, 'walk') + '</g>';
  else if (st.mode === 'run') svg += '<g class="runner">' + hero(20, GY - 12, 'run') + '</g>';
  else if (st.mode === 'yay') {
    svg += '<g class="jump">' + hero(60, GY - 12, 'stand') + '</g>';
    [[52, 8], [70, 5], [80, 12], [46, 16], [88, 7], [62, 2]].forEach(([x, y], i) => (svg += '<rect x="' + x + '" y="' + y + '" width="2" height="2" class="spark s' + (i % 3) + '"/>'));
  } else svg += '<g class="shake">' + hero(60, GY - 12, 'oops') + '</g>';
  box.innerHTML = '<svg viewBox="0 0 200 44" shape-rendering="crispEdges" preserveAspectRatio="xMidYMax meet">' + svg + '</svg>';

  const title = st.post ? '“' + st.post.title + '”' : '';
  $('#pixelSay').textContent =
    st.mode === 'run' ? 'Sedang mengantar ' + title + ' ke rumah-rumahnya…'
    : st.mode === 'yay' ? title + ' sudah sampai. Hore!'
    : st.mode === 'oops' ? 'Ada yang nyangkut di ' + title + '. Cek Perlu tindakan di bawah.'
    : 'Santai dulu. Belum ada yang sedang diunggah.';
}

// ---------- Detail video (klik judul di Riwayat / Jadwal) ----------
// Sama dengan src/text.js: teks platform, atau caption bersama, lalu hashtag.
const joinText = (...parts) => parts.map((s) => (s || '').trim()).filter(Boolean).join('\n\n');
function postTexts(p) {
  const t = p.texts || {};
  return {
    youtube: { head: t.youtube?.title || p.title, body: joinText(t.youtube?.description ?? p.caption, p.hashtags) },
    instagram: { body: joinText(t.instagram?.caption || p.caption, p.hashtags) },
    tiktok: { body: joinText(t.tiktok?.caption || p.caption, p.hashtags) },
  };
}

function showDetail(id) {
  const p = posts.find((x) => x.id === id);
  if (!p) return;
  const tx = postTexts(p);
  const blocks = Object.entries(p.platforms)
    .filter(([, s]) => s.enabled)
    .map(([n, s]) => {
      const t = tx[n];
      const link = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">Buka di ${NAMES[n]}</a>` : `<span class="tile ${s.status}">${STATUS[s.status]}</span>`;
      return `<section class="dt-block">
        <div class="dt-head"><span class="mk">${{ youtube: 'YT', instagram: 'IG', tiktok: 'TT' }[n]}</span><b>${NAMES[n]}</b>${link}</div>
        ${t.head ? `<p class="dt-title">${esc(t.head)}</p>` : ''}
        <p class="dt-text">${t.body ? esc(t.body) : '<span class="muted">(deskripsi kosong)</span>'}</p>
        ${t.body ? `<button type="button" class="small-btn" data-copy="${n}">Salin teks</button>` : ''}
      </section>`;
    })
    .join('');
  const when = new Date(p.scheduledAt);
  $('#postDetail').innerHTML = `<div class="dt-top">
      ${coverOf(p) ? `<img src="${coverOf(p)}" alt="" width="1080" height="1920" />` : ''}
      <div><p class="muted">${fmtDay(when)}, ${fmtTime(when)}</p><h2 id="detailTitle">${esc(p.title || p.originalName)}</h2></div>
    </div>${blocks}`;
  $('#postDetail').dataset.id = id;
  $('#postDialog').showModal();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-detail]');
  if (b) showDetail(b.dataset.detail);
});
$('#postDetail').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const p = posts.find((x) => x.id === $('#postDetail').dataset.id);
  const t = postTexts(p)[b.dataset.copy];
  try {
    await navigator.clipboard.writeText(joinText(t.head, t.body));
    toast('Teks disalin.', 's');
  } catch {
    toast('Gagal menyalin. Blok teksnya lalu salin manual.', 'e');
  }
});
// Klik di luar kotak menutup jendela.
$('#postDialog').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) e.currentTarget.close();
});

// ---------- Dashboard ----------
const DAY = 864e5;
const dayKey = (d) => new Date(d).toLocaleDateString('sv'); // YYYY-MM-DD menurut jam lokal
const fmtTime = (d) => new Date(d).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const fmtDay = (d) => new Date(d).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long' });
const coverOf = (p) => (p.coverName ? `/videos/${encodeURIComponent(p.coverName)}` : null);
const tiles = (p) =>
  Object.entries(p.platforms)
    .filter(([, s]) => s.enabled)
    .map(([n, s]) => `<span class="tile ${s.status}" title="${NAMES[n]}: ${STATUS[s.status]}">${{ youtube: 'YT', instagram: 'IG', tiktok: 'TT' }[n]}</span>`)
    .join('');

function untilText(ms) {
  if (ms <= 60000) return 'sebentar lagi';
  const h = Math.floor(ms / 3600000);
  const m = Math.round((ms % 3600000) / 60000);
  if (h >= 48) return `${Math.round(h / 24)} hari lagi`;
  return h ? `${h} jam ${m} menit lagi` : `${m} menit lagi`;
}

function relDay(d) {
  const diff = Math.round((new Date(dayKey(d)) - new Date(dayKey(Date.now()))) / DAY);
  return diff === 0 ? 'Hari ini' : diff === 1 ? 'Besok' : diff === -1 ? 'Kemarin' : fmtDay(d);
}

// shortcut: tanda "Sudah" disimpan per browser, jadi HP dan PC terpisah; pindah ke server bila mengganggu.
const ytCoverDone = () => JSON.parse(localStorage.getItem('ytCoverDone') || '[]');

// A. Hal yang perlu Anda lakukan, dari status postingan dan akun.
function todoItems() {
  const items = [];
  for (const p of posts) {
    for (const [n, s] of Object.entries(p.platforms)) {
      if (s.enabled && s.status === 'failed' && p.status !== 'processing')
        items.push({ tone: 'bad', text: `${NAMES[n]} gagal untuk “${esc(p.title)}”.`, act: `<button type="button" class="small-btn" data-act="retry" data-id="${p.id}">Coba lagi</button>` });
    }
    // Tab Shorts YouTube memilih gambar sendiri; cover hanya bisa dipilih manual di YouTube.
    const yt = p.platforms.youtube;
    if (yt?.enabled && yt.status === 'done' && yt.remoteId && !ytCoverDone().includes(yt.remoteId) && Date.now() - new Date(yt.doneAt) < 3 * DAY)
      items.push({
        tone: 'warn',
        text: `YouTube: pilih cover Shorts untuk “${esc(p.title)}”. Buka, klik Thumbnail, geser ke gambar paling kiri.`,
        act: `<a class="btn small-btn" href="https://studio.youtube.com/video/${encodeURIComponent(yt.remoteId)}/edit" target="_blank" rel="noopener">Buka</a><button type="button" class="small-btn" data-act="ytcover" data-yt="${esc(yt.remoteId)}">Sudah</button>`,
      });
    const tt = p.platforms.tiktok;
    if (tt?.enabled && tt.status === 'done' && !tt.url && Date.now() - new Date(tt.doneAt) < DAY)
      items.push({ tone: 'warn', text: `TikTok: “${esc(p.title)}” menunggu Anda posting dari notifikasi TikTok di HP.` });
  }
  if (settings) {
    for (const n of ['youtube', 'instagram', 'tiktok'])
      if (!settings[n].connected) items.push({ tone: 'bad', text: `${NAMES[n]} belum terhubung.`, act: '<a class="btn small-btn" href="#settings">Hubungkan</a>' });
    const by = settings.youtube.reconnectBy;
    if (settings.youtube.connected && by && by - Date.now() < 2 * DAY)
      items.push({ tone: 'warn', text: `Sambungan YouTube perlu disambung ulang sebelum ${fmtDay(by)}.`, act: '<a class="btn small-btn" href="/auth/youtube">Sambung ulang</a>' });
  }
  const soon = posts.filter((p) => p.status === 'scheduled' && new Date(p.scheduledAt) - Date.now() < DAY);
  if (!soon.length && !posts.some((p) => p.status === 'processing'))
    items.push({ tone: 'info', text: 'Belum ada video yang tayang dalam 24 jam ke depan.', act: '<a class="btn small-btn" href="#new">Buat postingan</a>' });
  return items;
}

// C. Hari berturut-turut (sampai hari ini atau kemarin) dengan minimal satu video terkirim.
function streakDays() {
  const days = new Set(posts.filter((p) => Object.values(p.platforms).some((s) => s.status === 'done')).map((p) => dayKey(p.scheduledAt)));
  let n = 0;
  let t = Date.now();
  if (!days.has(dayKey(t))) t -= DAY;
  while (days.has(dayKey(t))) { n++; t -= DAY; }
  return n;
}

function renderDashboard() {
  if (!$('#dashTodo')) return;
  renderPixel();
  // A
  const todo = todoItems();
  $('#dashTodo').innerHTML = todo.length
    ? todo.map((i) => `<li class="${i.tone}"><span>${i.text}</span>${i.act ? `<span class="acts">${i.act}</span>` : ''}</li>`).join('')
    : '<li class="ok"><span>Semua beres. Tidak ada yang perlu dilakukan.</span></li>';

  // B
  const next = posts.filter((p) => p.status === 'scheduled' || p.status === 'processing').sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt))[0];
  $('#dashNext').innerHTML = next
    ? `<div class="next">
        ${coverOf(next) ? `<img src="${coverOf(next)}" alt="" width="1080" height="1920" />` : '<div class="next-blank"></div>'}
        <div>
          <p class="next-when">${next.status === 'processing' ? 'Sedang diunggah' : `${relDay(next.scheduledAt)}, ${fmtTime(next.scheduledAt)}`}</p>
          <h3>${esc(next.title)}</h3>
          <p class="next-count">${next.status === 'processing' ? 'Lihat kemajuannya di Jadwal' : untilText(new Date(next.scheduledAt) - Date.now())}</p>
          <div class="tiles">${tiles(next)}</div>
        </div>
      </div>`
    : '<p class="muted">Belum ada jadwal.</p><a class="btn small-btn" href="#new">Buat postingan</a>';

  // C
  const n = streakDays();
  $('#dashStreak').textContent = n ? `Upload ${n} hari berturut-turut` : 'Belum ada hari upload berturut-turut';
  const week = [];
  for (let i = 0; i < 7; i++) {
    const d = Date.now() + i * DAY;
    const list = posts.filter((p) => dayKey(p.scheduledAt) === dayKey(d)).sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
    const p = list[0];
    const label = i === 0 ? 'Hari ini' : i === 1 ? 'Besok' : new Date(d).toLocaleDateString('id-ID', { weekday: 'short' });
    week.push(`<li class="${list.length ? 'filled' : 'empty-day'}">
      <span class="wd">${label}</span><span class="dt">${new Date(d).getDate()}</span>
      ${p ? (coverOf(p) ? `<img src="${coverOf(p)}" alt="${esc(p.title)}" width="1080" height="1920" />` : `<span class="wt">${esc(p.title)}</span>`) : '<span class="wt">Kosong</span>'}
      ${list.length > 1 ? `<span class="more">+${list.length - 1}</span>` : ''}
    </li>`);
  }
  $('#dashWeek').innerHTML = week.join('');

  // D
  if (settings) {
    const acc = [
      ['youtube', 'YT', settings.youtube.connected ? (settings.youtube.reconnectBy ? `Sambung ulang sebelum ${fmtDay(settings.youtube.reconnectBy)}` : 'Google memutus sambungan tiap 7 hari') : 'Belum terhubung'],
      ['instagram', 'IG', settings.instagram.connected ? 'Token tidak kedaluwarsa' : 'Belum terhubung'],
      ['tiktok', 'TT', settings.tiktok.connected ? (settings.tiktok.mode === 'inbox' ? 'Dikirim ke notifikasi TikTok di HP' : 'Langsung terbit') : 'Belum terhubung'],
    ];
    $('#dashAccounts').innerHTML = acc
      .map(([k, m, note]) => {
        const s = settings[k];
        const name = s.connected ? esc(String(s.account || NAMES[k]).split(',')[0]) : NAMES[k];
        return `<li class="${s.connected ? 'on' : 'off'}"><span class="mk">${m}</span><span><b>${name}</b><small>${note}</small></span></li>`;
      })
      .join('');
  }

  // E
  const recent = posts.filter((p) => !['scheduled', 'processing'].includes(p.status)).sort((a, b) => new Date(b.scheduledAt) - new Date(a.scheduledAt)).slice(0, 5);
  $('#dashRecent').innerHTML = recent.length
    ? recent
        .map((p) => {
          const links = Object.entries(p.platforms)
            .filter(([, s]) => s.enabled)
            .map(([k, s]) => (s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${NAMES[k]}</a>` : `<span class="tile ${s.status}">${NAMES[k]}</span>`))
            .join('');
          return `<li><span class="rd">${relDay(p.scheduledAt)}</span><button type="button" class="rt linkish" data-detail="${p.id}">${esc(p.title)}</button><span class="rl">${links}</span></li>`;
        })
        .join('')
    : '<li class="muted">Belum ada video yang terkirim.</li>';
}

$('#dashTodo').addEventListener('click', async (e) => {
  const done = e.target.closest('button[data-act="ytcover"]');
  if (done) {
    localStorage.setItem('ytCoverDone', JSON.stringify([...ytCoverDone(), done.dataset.yt].slice(-50)));
    renderDashboard();
    return;
  }
  const b = e.target.closest('button[data-act="retry"]');
  if (!b) return;
  b.disabled = true;
  try {
    await api(`/api/posts/${b.dataset.id}/retry`, { method: 'POST' });
    toast('Dicoba lagi. Lihat kemajuannya di Jadwal.', 's');
    loadPosts();
  } catch (err) {
    toast(err.message, 'e');
    b.disabled = false;
  }
});

// ---------- Mulai ----------
showTab();
buildQuickSlots();
updateCount();
syncPlatforms();
loadSettings();
loadPosts();
setInterval(loadPosts, 4000);
setInterval(buildQuickSlots, 10 * 60 * 1000);
