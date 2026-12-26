#Requires -Version 5.1
<#
.SYNOPSIS
  Builds the Windows installer from this checkout, in one command, doing what the Windows installer workflow does and nothing else.

.DESCRIPTION
  The sequence is `windows-installer.yml:80-107`, in its order: the server, the clinic app, the payload, then the setup. Every command here is one of
  those, with the same flags.

  Nothing needs an administrator: nothing in this writes to `Program Files`, `ProgramData`, the registry or a service. electron-builder and NSIS run as
  the person who started them.

  Two inputs are checked against the repository's own pins before twenty minutes of building, because both are the failures that otherwise arrive at the
  end: the PostgreSQL archive (`deploy\windows\setup\archive-digest.ps1`) and the Node runtime (`deploy\windows\setup\runtime-pin.ps1`).

.PARAMETER PostgresZip
  The EDB Windows x64 binaries archive. Required: it is a 324 MB download this does not fetch for you. The pinned release is named in the message when
  it is missing.

.PARAMETER NodeExe
  The `node.exe` the payload carries. Empty means `node.exe` on the PATH, which is what `build-payload.ps1` does. Either way it must be the release the
  pin names.

.PARAMETER ClinicAddress
  The https address compiled into the shell and into the installer, and the name in the hosts file and the certificate. The default is the documented
  local value, and the value CI builds with.

.PARAMETER SkipInstall
  Skip the three `npm ci` runs. Faster, and it is not the safe default: `npm ci` is what makes `node_modules` match the lockfile, so a skipped install
  ships whatever is on disk - a stale dependency, one package short, or none at all, which fails at step 5 or later rather than here.

.EXAMPLE
  build-installer.bat -PostgresZip C:\pg\postgresql-16.11-1-windows-x64-binaries.zip
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PostgresZip,
  [string]$NodeExe = '',
  [string]$ClinicAddress = 'https://clinic.local',
  [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$failedStep = ''

function Step {
  param([string]$Number, [string]$What)
  Write-Host ''
  Write-Host ('--- ' + $Number + '  ' + $What)
}

function Run {
  param([string]$Number, [string]$What, [string]$Exe, [string[]]$Arguments, [string]$InDirectory)
  Step $Number $What
  $saved = (Get-Location).Path
  try {
    Set-Location -LiteralPath $InDirectory
    & $Exe @Arguments
    $code = $LASTEXITCODE
  }
  finally { Set-Location -LiteralPath $saved }
  if ($code -ne 0) {
    $script:failedStep = ($Number + ' ' + $What)
    Write-Host ''
    Write-Host ('FAILED at ' + $Number + ': ' + $What + ' - ' + $Exe + ' ' + ($Arguments -join ' ') + ' exited ' + $code + '. Its output is above.')
    Write-Host ('  in: ' + $InDirectory)
    if ($Number -eq '7') {
      Write-Host ('  electron-builder''s own record, when it wrote one: ' + (Join-Path $repoRoot 'desktop\dist\builder-debug.yml'))
    }
    exit $code
  }
}

Write-Host ('the Windows installer, from this checkout: ' + $repoRoot)
Write-Host ('  address: ' + $ClinicAddress)
Write-Host ('  payload: ' + (Join-Path $repoRoot 'desktop\payload'))
Write-Host ('  npm ci:  ' + (-not $SkipInstall))

if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'desktop\package.json'))) {
  Write-Host ('there is no desktop\package.json under ' + $repoRoot + ': run this from the checkout it belongs to.')
  exit 4
}

# The two pins, before anything is built.
. (Join-Path $repoRoot 'deploy\windows\setup\archive-digest.ps1')
. (Join-Path $repoRoot 'deploy\windows\setup\runtime-pin.ps1')

if (-not (Test-Path -LiteralPath $PostgresZip)) {
  Write-Host ''
  Write-Host ('nothing was built: -PostgresZip is "' + $PostgresZip + '" and there is no such file.')
  Write-Host ('  download it: ' + (Get-PostgresZipUrl))
  Write-Host ('  it is ' + (Get-PostgresZipPin) + ' by sha256, and a different release is refused.')
  exit 4
}
try { $null = Assert-ArchiveDigest -Path $PostgresZip -Expected (Get-PostgresZipPin) -What 'the PostgreSQL archive' }
catch { Write-Host ''; Write-Host ('nothing was built: ' + $_.Exception.Message); exit 4 }

$node = $NodeExe
if ($node -eq '') {
  $found = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $node = $found.Source }
}
if ($node -eq '' -or -not (Test-Path -LiteralPath $node)) {
  Write-Host ''
  Write-Host ('nothing was built: node.exe was not found (-NodeExe "' + $NodeExe + '", and the PATH has none).')
  Write-Host ('  the payload carries ' + (Get-NodeExeVersion) + ': https://nodejs.org/dist/' + (Get-NodeExeVersion) + '/win-x64/node.exe')
  exit 4
}
try { $null = Assert-NodeExe -Path $node -ExpectedSha256 (Get-NodeExePin) -ExpectedVersion (Get-NodeExeVersion) }
catch {
  Write-Host ''
  Write-Host ('nothing was built: ' + $_.Exception.Message)
  Write-Host ('  download the pinned one: https://nodejs.org/dist/' + (Get-NodeExeVersion) + '/win-x64/node.exe')
  exit 4
}

$serverDir = Join-Path $repoRoot 'server'
$desktopDir = Join-Path $repoRoot 'desktop'

if (-not $SkipInstall) { Run '1' 'server: npm ci' 'npm' @('ci') $serverDir } else { Write-Host ''; Write-Host '--- 1  server: npm ci - SKIPPED (-SkipInstall)' }
Run '2' 'server: npm run build' 'npm' @('run', 'build') $serverDir
if (-not $SkipInstall) { Run '3' 'root: npm ci' 'npm' @('ci', '--no-audit', '--no-fund') $repoRoot } else { Write-Host ''; Write-Host '--- 3  root: npm ci - SKIPPED (-SkipInstall)' }
Run '4' 'root: npm run build -w client' 'npm' @('run', 'build', '-w', 'client') $repoRoot
Run '5' 'the payload (build-payload.ps1)' 'powershell' @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $repoRoot 'deploy\windows\setup\build-payload.ps1'), '-PostgresZip', $PostgresZip, '-OutputDir', (Join-Path $repoRoot 'desktop\payload'), '-NodeExe', $node) $repoRoot
if (-not $SkipInstall) { Run '6' 'desktop: npm ci' 'npm' @('ci', '--no-audit', '--no-fund') $desktopDir } else { Write-Host ''; Write-Host '--- 6  desktop: npm ci - SKIPPED (-SkipInstall)' }

$previous = $env:CLINIC_ADDRESS
$env:CLINIC_ADDRESS = $ClinicAddress
try { Run '7' 'desktop: npm run dist' 'npm' @('run', 'dist') $desktopDir }
finally { $env:CLINIC_ADDRESS = $previous }

# The artefact, named from the same file that names it in the build.
$version = ([System.IO.File]::ReadAllText((Join-Path $desktopDir 'package.json')) | ConvertFrom-Json).version
$setup = Join-Path $desktopDir ('dist\KelanCare-Setup-' + $version + '.exe')
Write-Host ''
if (-not (Test-Path -LiteralPath $setup)) {
  Write-Host ('npm run dist finished and there is no ' + $setup + ': the build wrote nothing that can be run.')
  exit 5
}
$size = [math]::Round((Get-Item -LiteralPath $setup).Length / 1MB)
Write-Host ('the installer: ' + $setup + '  (' + $size + ' MB)')
Write-Host ('  it carries the payload in desktop\payload and the address ' + $ClinicAddress + ', which is what it writes into the hosts file and the certificate.')
exit 0
