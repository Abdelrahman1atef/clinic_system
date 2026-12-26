@echo off
rem -------------------------------------------------------------------------------------------------------------------------------
rem The whole clinic - all nine steps of native-stack.ps1 - installed on THIS machine from this checkout, without building or
rem downloading the setup.
rem
rem Nothing here needs electron-builder or a published app: every one of the nine steps runs from a source tree. What the checkout
rem does have to supply is checked before the first step, and named if it is missing:
rem   -PostgresZip   the EDB Windows x64 binaries archive, already downloaded
rem   node.exe       on the PATH, or -NodeExe
rem   server\dist    cd server; npm ci; npm run build
rem   client\dist    at the repository root: npm ci; npm run build -w client
rem   bash.exe       Git for Windows, on the PATH or -BashPath
rem
rem It needs an administrator: the steps write Program Files, ProgramData, the hosts file, the machine's Root store and four
rem services. Right-click this file and choose "Run as administrator".
rem
rem The parameters are the ones in run-setup.ps1: -PostgresZip (required), -InstallRoot, -DataRoot, -NodeExe, -BashPath,
rem -BinariesDir, -ClinicAddress, -PostgresPort, -ApiPort.
rem
rem Exit codes: 0 all nine steps finished; 1-9 the step that stopped (its message and its log path are printed); 10 the
rem pre-flight check inside the tree failed; 3 not elevated; 4 an input above is missing and nothing was changed.
rem -------------------------------------------------------------------------------------------------------------------------------
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-setup.ps1" %*
exit /b %ERRORLEVEL%
