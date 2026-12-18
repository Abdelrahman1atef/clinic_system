@echo off
setlocal EnableExtensions
pushd "%~dp0server" || exit /b 1

where pwsh.exe >nul 2>&1
if errorlevel 1 (
    echo PowerShell 7 is required.
    popd
    exit /b 1
)

echo Render database controller
echo 1. Apply pending Prisma migrations
echo 2. Show migration status
echo 3. Clear one clinic's visit and money data on Render
echo 0. Exit
set /p "action=Choose an action: "

if "%action%"=="1" goto migrate
if "%action%"=="2" goto status
if "%action%"=="3" goto cleardata
if "%action%"=="0" goto done
echo Invalid choice.
set "result=1"
goto done

:migrate
set "command=npm.cmd run prisma:deploy"
goto connect

:status
set "command=npm.cmd exec prisma migrate status"
goto connect

:cleardata
echo.
echo This removes, for one selected Render clinic: appointments, visits, treatment plans, prescriptions,
echo invoices, payments, credit notes, cash counts, dental/perio/skin records, messages, notifications,
echo and all uploaded documents and patient photos (files too). All numbering starts again except patient numbers.
echo Patients, staff, clinic setup, services and the audit history are kept.
echo A clinic holding financial records - a signed e-invoice document, an advance applied to an invoice, an insurer's
echo adjudication, or a treatment-plan allocation - cannot be cleared here at all: the cleanup refuses it by name,
echo because the database makes those rows permanent. A clinic that ends its agreement retires its data through the
echo audited tenant deletion in the app, which keeps the record of what it deleted.
set "command=npm.cmd run clear-data"
set "allowRenderCleanup=1"
goto connect

:connect
pwsh.exe -NoProfile -Command ^
    "$ErrorActionPreference = 'Stop';" ^
    "$url = (Read-Host 'Paste the Render External Database URL' -MaskInput).Trim();" ^
    "if ($url -notmatch '^postgres(ql)?://\S+$') { throw 'Paste the raw PostgreSQL URL from Render.' };" ^
    "$uri = $null; if (-not [Uri]::TryCreate($url, [UriKind]::Absolute, [ref]$uri) -or -not $uri.Host -or $uri.AbsolutePath.Length -le 1) { throw 'The URL must include a valid host and database name.' };" ^
    "if ($uri.Query -notmatch '[?&]sslmode=') { $url += if ($uri.Query) { '&sslmode=require' } else { '?sslmode=require' } };" ^
    "$env:DATABASE_URL = $url; $env:DATABASE_MIGRATION_URL = $url;" ^
    "$env:DATABASE_BYPASS_URL = $url;" ^
    "if ('%allowRenderCleanup%' -eq '1') { $env:ALLOW_RENDER_DATA_CLEANUP = '1' }" ^
    "%command%; exit $LASTEXITCODE"
set "result=%errorlevel%"

:done
popd
echo.
pause
exit /b %result%
