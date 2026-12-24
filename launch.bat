@echo off
cd /d "%~dp0"
if exist "%~dp0runtime\flownet-browser.exe" (
  start "" "%~dp0runtime\flownet-browser.exe" -no-remote -purgecaches -profile "%~dp0profile" -chrome "chrome://flownet/content/canvas.xhtml"
) else (
  start "" "%~dp0runtime\firefox.exe" -no-remote -purgecaches -profile "%~dp0profile" -chrome "chrome://flownet/content/canvas.xhtml"
)
