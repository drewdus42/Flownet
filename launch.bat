@echo off
cd /d "%~dp0"
start "" "%~dp0runtime\firefox.exe" -no-remote -purgecaches -profile "%~dp0profile" -chrome "chrome://flownet/content/canvas.xhtml"
