@echo off
title Multi Upload Shorts
cd /d "%~dp0"
if not exist node_modules (
  echo Memasang dependensi pertama kali...
  call npm install
)
rem Sudah berjalan di latar belakang? Cukup buka halamannya.
curl -s -o nul http://localhost:3000/api/settings && (
  start "" http://localhost:3000
  exit /b
)
start "" http://localhost:3000
node server.js
pause
