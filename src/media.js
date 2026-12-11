// Alat video/gambar berbasis ffmpeg/ffprobe.
const fs = require('fs');
const { execFile } = require('child_process');

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message).toString().trim().split('\n').slice(-3).join(' ')));
      resolve(stdout);
    });
  });
}

async function probe(file) {
  try {
    const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration', '-of', 'json', file]);
    const j = JSON.parse(out);
    const v = j.streams.find((s) => s.codec_type === 'video') || {};
    return {
      width: v.width,
      height: v.height,
      fps: v.r_frame_rate && v.r_frame_rate !== '0/0' ? v.r_frame_rate : '30/1',
      hasAudio: j.streams.some((s) => s.codec_type === 'audio'),
      duration: parseFloat(j.format?.duration),
    };
  } catch {
    return null;
  }
}

// Menyisipkan gambar cover sebagai frame pertama video.
// Dipakai untuk TikTok & Instagram, karena API keduanya hanya bisa memilih cover dari frame video.
async function makeCoverVideo(videoPath, coverPath, outPath) {
  const m = await probe(videoPath);
  if (!m?.width) throw new Error('Tidak bisa membaca video (ffprobe).');
  const { width: w, height: h, fps } = m;
  const [num, den] = fps.split('/').map(Number);
  const frameMs = Math.max(1, Math.round((1000 * (den || 1)) / (num || 30)));

  let filter =
    `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=${fps},format=yuv420p,` +
    `trim=end_frame=1,setpts=PTS-STARTPTS,settb=AVTB[c];` +
    `[1:v]scale=${w}:${h},setsar=1,format=yuv420p,setpts=PTS-STARTPTS,settb=AVTB[m];` +
    `[c][m]concat=n=2:v=1:a=0[v]`;
  const maps = ['-map', '[v]'];
  if (m.hasAudio) {
    filter += `;[1:a]adelay=${frameMs}:all=1[a]`;
    maps.push('-map', '[a]', '-c:a', 'aac', '-b:a', '192k');
  }

  await run('ffmpeg', [
    '-y', '-v', 'error',
    '-loop', '1', '-t', '1', '-i', coverPath,
    '-i', videoPath,
    '-filter_complex', filter,
    ...maps,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outPath,
  ]);
  return outPath;
}

// Instagram: unggahan langsung dari PC hanya andal untuk file kecil (± ≤ 11 MB).
// Buat versi khusus Instagram: maks 30 fps, bitrate disesuaikan durasi agar ukurannya ± 11 MB.
const IG_TARGET_MB = 11;
// maxLong: batasi sisi panjang (mis. 960 = 540×960) untuk percobaan cadangan bila Instagram menolak.
async function makeInstagramVideo(input, outPath, maxLong) {
  const m = await probe(input);
  if (!m?.width || !m.duration) throw new Error('Tidak bisa membaca video (ffprobe).');
  const size = fs.statSync(input).size;
  const [num, den] = m.fps.split('/').map(Number);
  const fps = (num || 30) / (den || 1);
  const inLong = Math.max(m.width, m.height);
  if (size <= IG_TARGET_MB * 1024 * 1024 && fps <= 30.5 && (!maxLong || inLong <= maxLong)) return input;

  const audioK = 96;
  const videoK = Math.max(500, Math.min(3500, Math.floor((IG_TARGET_MB * 8 * 1024) / m.duration) - audioK));
  const portrait = m.height >= m.width;
  const longSide = maxLong || (videoK >= 2500 ? 1920 : 1280);
  const scale = portrait ? `scale=-2:'min(${longSide},ih)'` : `scale='min(${longSide},iw)':-2`;
  const vf = [scale + ':flags=lanczos', ...(fps > 30.5 ? ['fps=30'] : [])].join(',');

  await run('ffmpeg', [
    '-y', '-v', 'error', '-i', input,
    '-vf', vf,
    '-c:v', 'libx264', '-preset', 'medium',
    '-b:v', `${videoK}k`, '-maxrate', `${Math.round(videoK * 1.4)}k`, '-bufsize', `${videoK * 3}k`,
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', `${audioK}k`, '-ac', '2',
    '-movflags', '+faststart',
    outPath,
  ]);
  return outPath;
}

// YouTube: thumbnail maks 2 MB, JPG/PNG. Gambar yang lebih besar dikecilkan otomatis.
async function youtubeThumb(coverPath, outPath) {
  const size = fs.statSync(coverPath).size;
  if (size <= 2 * 1024 * 1024 && /\.(jpe?g|png)$/i.test(coverPath)) return coverPath;
  for (const q of [3, 6, 10]) {
    await run('ffmpeg', ['-y', '-v', 'error', '-i', coverPath, '-vf', "scale='min(1280,iw)':-2", '-q:v', String(q), outPath]);
    if (fs.statSync(outPath).size <= 2 * 1024 * 1024) return outPath;
  }
  return outPath;
}

module.exports = { probe, makeCoverVideo, makeInstagramVideo, youtubeThumb };
