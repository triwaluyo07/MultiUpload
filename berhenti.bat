@echo off
title Hentikan Multi Upload
cd /d "%~dp0"
curl -s http://localhost:3000/api/posts | findstr /c:"\"status\":\"processing\"" >nul && (
  echo Ada video yang sedang diunggah. Tunggu sampai selesai, lalu jalankan ini lagi.
  pause
  exit /b
)
if not exist data\app.pid (
  echo Multi Upload tidak sedang berjalan.
  pause
  exit /b
)
set /p PID=<data\app.pid
taskkill /pid %PID% /f >nul 2>&1 && echo Multi Upload dihentikan. Jadwal tidak berjalan sampai aplikasi dinyalakan lagi.
del data\app.pid >nul 2>&1
pause
