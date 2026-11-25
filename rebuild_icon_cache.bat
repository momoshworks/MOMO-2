@echo off
taskkill /F /IM explorer.exe
timeout /t 2 /nobreak >nul
del /A /Q /F "%LOCALAPPDATA%\IconCache.db" 2>nul
del /A /Q /F "%LOCALAPPDATA%\Microsoft\Windows\Explorer\iconcache*" 2>nul
start explorer.exe
