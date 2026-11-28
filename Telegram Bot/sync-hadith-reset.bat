@echo off
cd /d "%~dp0"
node sync-hadith.mjs --reset
pause
