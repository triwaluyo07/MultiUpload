@echo off
title Tunnel TikTok (tutup jendela ini setelah TikTok terhubung)
echo.
echo  Mencari alamat https... tunggu sekitar 10 detik.
echo  Cari baris berisi:  https://....trycloudflare.com
echo  TUTUP jendela ini setelah TikTok berhasil terhubung.
echo.
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --no-autoupdate --url http://localhost:3000
pause
