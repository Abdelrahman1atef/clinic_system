@echo off
rem 079 (#531): what the Start-menu shortcut opens. A .cmd rather than arguments on the shortcut, because a shortcut whose arguments carry a quoted path
rem is a shortcut that breaks the first time somebody's install folder has a space in it - and this is the file a locked-out clinic runs.
rem
rem `pause` at the end whatever happened: a window that closes on the refusal is a window the person cannot read, and the refusal is the useful part.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0reset-admin.ps1" %*
set "code=%errorlevel%"
echo.
pause
exit /b %code%
