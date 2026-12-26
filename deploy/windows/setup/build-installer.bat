@echo off
rem -------------------------------------------------------------------------------------------------------------------------------
rem Builds the Windows installer from THIS checkout, in one command: the server, the clinic app, the payload, then the setup - the
rem same sequence, in the same order, as the Windows installer workflow.
rem
rem It does not need an administrator. Nothing in it writes to Program Files, ProgramData, the registry or a service; electron-builder
rem and NSIS run as whoever started them.
rem
rem Inputs, checked against the repo's own pins before anything is built:
rem   -PostgresZip   required - the EDB Windows x64 binaries archive, already downloaded. When it is missing the message names the
rem                  pinned release and its digest; a different release is refused.
rem   -NodeExe       optional - the node.exe the payload carries. Empty means node.exe on the PATH. Either way it must be the release
rem                  deploy\windows\setup\runtime-pin.ps1 pins, or the build stops here instead of at the end.
rem   -ClinicAddress optional - default https://clinic.local, the documented local value and the one CI builds with. It is compiled
rem                  into the shell, written into the hosts file and named by the certificate.
rem   -SkipInstall   faster, and not the safe default: it skips the three npm ci runs, so node_modules ships as it is on disk.
rem
rem Exit codes: 0 the installer was built (its path and size are printed); 1-7 the step that failed; 4 an input was missing or not the
rem pinned release; 5 the build finished and produced no .exe.
rem -------------------------------------------------------------------------------------------------------------------------------
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-installer.ps1" %*
exit /b %ERRORLEVEL%
