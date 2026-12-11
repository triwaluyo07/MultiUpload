// Akses dari HP: hanya dari jaringan pribadi (Wi-Fi rumah atau Tailscale), dan hanya setelah memasukkan PIN.
const crypto = require('crypto');
const os = require('os');
const store = require('./store');

const COOKIE = 'mu_session';
const MAX_SESSIONS = 10;
const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60 * 1000;

const plain = (addr) => String(addr || '').replace(/^::ffff:/, '');
const isLoopback = (addr) => ['127.0.0.1', '::1'].includes(plain(addr));

// 10.x, 172.16–31.x, 192.168.x (Wi-Fi rumah) dan 100.64–127.x (Tailscale).
function isPrivateIPv4(ip) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(plain(ip));
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
const isPrivate = (addr) => isPrivateIPv4(addr) || /^fd7a:115c:a1e0:/i.test(plain(addr)); // Tailscale IPv6

// Nama alamat yang boleh dipakai membuka aplikasi (mencegah situs lain menyamar lewat DNS).
const isAllowedHost = (host) => ['localhost', '127.0.0.1'].includes(host) || isPrivateIPv4(host) || /\.ts\.net$/i.test(host);

// Alamat yang bisa diketik di HP.
function addresses(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces()))
    for (const n of list || [])
      if (n.family === 'IPv4' && !n.internal && isPrivateIPv4(n.address))
        out.push({ url: `http://${n.address}:${port}`, tailscale: n.address.startsWith('100.') });
  return out;
}

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const cfg = () => store.getConfig().remote || {};

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32).toString('hex');
}

function setPin(pin) {
  if (!/^\d{6,12}$/.test(String(pin || ''))) throw new Error('PIN harus 6 sampai 12 angka.');
  const salt = crypto.randomBytes(16).toString('hex');
  // PIN baru: semua HP yang sudah masuk harus memasukkan PIN lagi.
  store.saveConfig({ remote: { pinSalt: salt, pinHash: hashPin(pin, salt), sessions: [] } });
}

const lock = { fails: 0, until: 0 };
function login(pin) {
  const c = cfg();
  if (!c.pinHash) throw Object.assign(new Error('PIN belum diatur. Atur dulu di PC: Akun & Pengaturan, Akses dari HP.'), { status: 403 });
  if (Date.now() < lock.until) {
    const min = Math.ceil((lock.until - Date.now()) / 60000);
    throw Object.assign(new Error(`Terlalu banyak salah PIN. Coba lagi ${min} menit lagi.`), { status: 429 });
  }
  const ok = crypto.timingSafeEqual(Buffer.from(hashPin(pin, c.pinSalt), 'hex'), Buffer.from(c.pinHash, 'hex'));
  if (!ok) {
    if (++lock.fails >= LOCK_AFTER) {
      lock.fails = 0;
      lock.until = Date.now() + LOCK_MS;
    }
    throw Object.assign(new Error('PIN salah.'), { status: 401 });
  }
  lock.fails = 0;
  const token = crypto.randomBytes(32).toString('hex');
  store.saveConfig({ remote: { sessions: [sha(token), ...(c.sessions || [])].slice(0, MAX_SESSIONS) } });
  return token;
}

function hasSession(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`).exec(req.headers.cookie || '');
  return !!m && (cfg().sessions || []).includes(sha(m[1]));
}

const cookie = (token) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${60 * 60 * 24 * 30}`;

module.exports = {
  isLoopback, isPrivate, isAllowedHost, addresses, setPin, login, hasSession, cookie,
  logoutAll: () => store.saveConfig({ remote: { sessions: [] } }),
  info: (port) => ({ hasPin: !!cfg().pinHash, phones: (cfg().sessions || []).length, addresses: addresses(port) }),
};
