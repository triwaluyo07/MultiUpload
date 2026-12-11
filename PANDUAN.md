# Multi Upload Shorts — Panduan

Satu kali upload → terkirim ke **YouTube Shorts**, **Instagram Reels**, dan **TikTok**, bisa langsung atau dijadwalkan.

## Menjalankan

1. Klik dua kali **`start.bat`** (pertama kali akan memasang dependensi otomatis).
2. Browser terbuka di `http://localhost:3000`.
3. **Biarkan jendela hitam (server) tetap terbuka.** Jadwal hanya berjalan selama aplikasi menyala dan PC tidak sleep.
   Kalau PC mati saat jadwal tiba, postingan akan dikirim begitu aplikasi dinyalakan lagi.

> Tips: supaya aplikasi otomatis jalan saat Windows menyala, tekan `Win + R`, ketik `shell:startup`, lalu taruh *shortcut* `start.bat` di folder itu.

Semua data (pengaturan, token, video, jadwal) tersimpan di folder `data/`. **Jangan bagikan folder itu** karena berisi token akun Anda.

---

## Setup akun (sekali saja)

Ketiga platform mewajibkan aplikasi pengunggah terdaftar sebagai "developer app". Ini gratis, tapi ada beberapa langkah.

### 1. YouTube Shorts (Google Cloud)

1. Buka <https://console.cloud.google.com> → buat **project baru**.
2. **APIs & Services → Library** → cari **YouTube Data API v3** → **Enable**.
3. **OAuth consent screen** (Google Auth Platform):
   - User type: **External**.
   - Di bagian **Audience / Test users**, tambahkan email Google channel Anda.
   - Setelah semua selesai, klik **Publish app** (status *In production*). Kalau dibiarkan *Testing*, login kedaluwarsa tiap 7 hari.
4. **Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Authorized redirect URI: `http://localhost:3000/auth/youtube/callback`
5. Salin **Client ID** dan **Client Secret** → tempel di aplikasi (tab *Akun & Pengaturan*) → **Simpan** → **Hubungkan akun**.
   Saat muncul "Google hasn't verified this app", klik *Advanced → Go to … (unsafe)* — itu aplikasi milik Anda sendiri.

**Penting:**
- Project Google yang belum diaudit hanya boleh mengunggah sebagai **Private**. Agar bisa langsung Publik, ajukan audit gratis lewat
  [YouTube API Services Audit Form](https://support.google.com/youtube/contact/yt_api_form). Sampai lolos, video masuk sebagai Private dan bisa Anda ubah ke Publik di YouTube Studio.
- Kuota gratis harian cukup untuk sekitar 6 upload per hari.
- Konten animasi: atur **"made for kids"** sesuai target penonton Anda (aturan COPPA). Ada pilihannya di pengaturan.

### 2. Instagram Reels (Meta for Developers)

Syarat: akun Instagram harus **Profesional** (Creator atau Bisnis). Ubah di aplikasi Instagram → Pengaturan → *Jenis akun dan alat*.

1. Buka <https://developers.facebook.com/apps> → **Create App**.
2. Pilih use case **"Manage messaging & content on Instagram"** → tipe **Business**.
3. Masuk ke **Instagram → API setup with Instagram login**.
4. Di **App roles → Roles**, tambahkan akun Instagram Anda sebagai **Instagram Tester**, lalu terima undangannya di
   Instagram (web: Pengaturan → *Apps and websites* → *Tester invites*).
5. Kembali ke *API setup* → **Generate access tokens → Add account** → login Instagram → salin token (diawali `IGAA…`).
6. Tempel di aplikasi → **Hubungkan**.

**Cara aplikasi mengirim ke Instagram:** saat posting, aplikasi membuka alamat https sementara (lewat cloudflared)
yang **hanya berisi file video itu**, lalu Instagram mengambil videonya sendiri dalam kualitas penuh. Alamat langsung
ditutup begitu Instagram selesai (biasanya 1–3 menit). Bila cara ini gagal, aplikasi otomatis mencoba unggah langsung
dengan versi video yang lebih ringan.

Token berlaku 60 hari dan **diperpanjang otomatis** oleh aplikasi selama dipakai minimal sekali dalam 60 hari.
Video diunggah langsung dari komputer, tidak perlu hosting.

### 3. TikTok (TikTok for Developers)

1. Buka <https://developers.tiktok.com> → login → **Manage apps → Connect an app**.
2. Tambahkan produk **Login Kit** dan **Content Posting API** (aktifkan *Direct Post*).
3. Scope: `user.info.basic`, `video.publish` (dan `video.upload` bila memakai mode draf).
4. **Redirect URI**: TikTok mewajibkan alamat **https**, jadi `localhost` biasanya ditolak. Caranya:
   ```powershell
   winget install Cloudflare.cloudflared
   cloudflared tunnel --url http://localhost:3000
   ```
   Anda akan mendapat alamat seperti `https://kata-acak.trycloudflare.com`.
   - Daftarkan `https://kata-acak.trycloudflare.com/auth/tiktok/callback` sebagai Redirect URI di TikTok.
   - Isi alamat itu di aplikasi → *Umum → Base URL* → Simpan.
   - Buka aplikasi **lewat alamat https itu**, lalu klik **Hubungkan akun** TikTok.
   - Setelah terhubung, tunnel boleh ditutup dan Base URL dikembalikan ke `http://localhost:3000`. Login TikTok berlaku ±1 tahun.
5. Selama app masih **Sandbox**, tambahkan akun TikTok Anda sebagai *target user* di halaman Sandbox.
6. Salin **Client Key** & **Client Secret** → tempel di aplikasi → Simpan → Hubungkan akun.

**Penting:** sebelum app Anda lolos *audit* TikTok, Direct Post hanya bisa privasi **"Hanya saya"**. Dua pilihan:
- Ajukan audit app di portal TikTok (gratis) supaya bisa posting Publik, **atau**
- Pakai **Mode: Kirim ke draf TikTok** — video masuk ke notifikasi TikTok di HP, tinggal ketuk *Posting*.

---

## Cara pakai harian

1. Tab **Buat Postingan** → seret video, dan (opsional) gambar **cover**.
2. Centang platform tujuan, lalu isi teks **masing-masing platform**: judul + deskripsi YouTube, caption Instagram,
   judul TikTok. Hashtag diisi sekali dan ditambahkan ke semuanya.

**Tentang cover:**
- YouTube: dipasang sebagai thumbnail. Channel harus sudah diverifikasi nomor HP (youtube.com/verify).
- TikTok & Instagram: API mereka tidak menerima gambar cover terpisah, hanya bisa memilih frame dari video.
  Karena itu aplikasi menyisipkan gambar cover sebagai 1 frame di awal video (±0,03 detik, tidak terlihat saat diputar)
  dan menjadikannya cover. Bisa dimatikan lewat centang di bawah kotak cover.
3. Pilih **Posting sekarang** atau **Jadwalkan** (ada tombol cepat jam 12:00, 17:00, 19:00).
4. Pantau di tab **Jadwal**: status tiap platform, link ke video yang sudah terbit, tombol *Coba lagi* bila ada yang gagal,
   *Kirim sekarang*, *Ubah jadwal*, dan *Hapus*.

Kalau satu platform gagal, platform lain tetap jalan. *Coba lagi* hanya mengulang platform yang gagal.

## Spesifikasi video yang disarankan

- MP4 (H.264 + AAC), vertikal **1080×1920 (9:16)**
- Durasi **≤ 3 menit** (batas YouTube Shorts); minimal 3 detik
- Ukuran file di bawah 1 GB
