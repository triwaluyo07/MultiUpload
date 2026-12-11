// Penyimpanan sederhana berbasis file JSON (data/db.json dan data/config.json).
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'videos');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const DEFAULT_CONFIG = {
  port: 3000,
  baseUrl: 'http://localhost:3000',
  youtube: {
    clientId: '',
    clientSecret: '',
    privacy: 'public', // public | unlisted | private
    madeForKids: false,
    categoryId: '1', // 1 = Film & Animation
    tokens: null,
    channelName: '',
  },
  instagram: {
    accessToken: '',
    userId: '',
    username: '',
    tokenUpdatedAt: null,
    shareToFeed: true,
  },
  tiktok: {
    clientKey: '',
    clientSecret: '',
    mode: 'direct', // direct | inbox (draft)
    privacy: 'SELF_ONLY', // PUBLIC_TO_EVERYONE | MUTUAL_FOLLOW_FRIENDS | FOLLOWER_OF_CREATOR | SELF_ONLY
    tokens: null,
    displayName: '',
  },
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    // Hanya file yang belum ada boleh dianggap kosong; file yang gagal dibaca jangan sampai tertimpa data kosong.
    if (e.code === 'ENOENT') return fallback;
    throw new Error(`Gagal membaca ${file} (${e.message}). Tutup program lain yang memakainya, lalu buka aplikasi lagi.`);
  }
}

function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function deepMerge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

let config = deepMerge(DEFAULT_CONFIG, readJson(CONFIG_FILE, {}));
let db = readJson(DB_FILE, { posts: [] });

module.exports = {
  UPLOAD_DIR,
  getConfig: () => config,
  saveConfig(patch) {
    config = deepMerge(config, patch);
    writeJson(CONFIG_FILE, config);
    return config;
  },
  listPosts: () => db.posts,
  getPost: (id) => db.posts.find((p) => p.id === id),
  addPost(post) {
    db.posts.push(post);
    writeJson(DB_FILE, db);
    return post;
  },
  updatePost(id, patch) {
    const post = db.posts.find((p) => p.id === id);
    if (!post) return null;
    Object.assign(post, patch);
    writeJson(DB_FILE, db);
    return post;
  },
  updatePlatform(id, platform, patch) {
    const post = db.posts.find((p) => p.id === id);
    if (!post) return null;
    post.platforms[platform] = { ...post.platforms[platform], ...patch };
    writeJson(DB_FILE, db);
    return post;
  },
  deletePost(id) {
    db.posts = db.posts.filter((p) => p.id !== id);
    writeJson(DB_FILE, db);
  },
};
