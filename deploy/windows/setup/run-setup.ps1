#Requires -Version 5.1
<#
.SYNOPSIS
  The whole clinic - all nine steps of `native-stack.ps1` - installed on this machine from this checkout, without building or downloading the setup.

.DESCRIPTION
  Every one of the nine steps runs from a source tree. Nothing here needs electron-builder, a published app, or a payload: the setup is a wrapper around
  this script, and what the wrapper carries is what this takes as parameters.

  What a checkout does have to supply, and this checks before it starts so the answer is one message instead of a failure at step 7:

    - the PostgreSQL binaries archive (EDB, Windows x64)          -PostgresZip
    - Node.js on the PATH, or -NodeExe                            step 7 runs the compiled server, not ts-node
    - `server\dist` and `server\node_modules`                     npm ci && npm run build, in server\
    - `client\dist`                                               npm ci at the root && npm run build -w client
    - Git for Windows, `bash.exe` on the PATH or -BashPath        step 3 writes the secrets with `deploy/local/start.sh`
    - the pinned binaries: age, rclone, WinSW, Caddy              downloaded and digest-checked, or -BinariesDir

  It needs an administrator: steps 1, 3, 6, 8 and 9 write `Program Files`, `ProgramData`, the hosts file, the machine's Root store and four services.

  Exit codes are the step's own: 1-9 the step that stopped, 10 the payload pre-flight, anything else that PowerShell did not start. 3 is this script
  refusing to start unelevated, and 4 is one of the inputs above being missing.

.PARAMETER PostgresZip
  The EDB Windows binaries archive, already downloaded. Step 2 unpacks it; nothing here downloads it for you.

.PARAMETER InstallRoot
  Where the program goes. `native-stack.ps1`'s own default.

.PARAMETER DataRoot
  Where the clinic's data goes. `native-stack.ps1`'s own default.

.EXAMPLE
  run-setup.bat -PostgresZip C:\pg\postgresql-16.11-1-windows-x64-binaries.zip
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$PostgresZip,
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$NodeExe = '',
  [string]$BashPath = '',
  [string]$BinariesDir = '',
  [string]$ClinicAddress = 'https://clinic.local',
  [int]$PostgresPort = 5433,
  [int]$ApiPort = 5000
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$nativeStack = Join-Path $repoRoot 'deploy\windows\native\native-stack.ps1'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

Write-Host ('the clinic, from this checkout: ' + $repoRoot)
Write-Host ('  elevated: ' + $elevated)
Write-Host ('  install:  ' + $InstallRoot)
Write-Host ('  data:     ' + $DataRoot)

if (-not (Test-Path -LiteralPath $nativeStack)) {
  Write-Host ('there is no ' + $nativeStack + ': run this from the checkout it belongs to.')
  exit 4
}
if (-not $elevated) {
  Write-Host ''
  Write-Host 'not elevated: the nine steps register services, write Program Files and ProgramData and edit the hosts file, and none of that is possible without an administrator.'
  Write-Host 'Close this, right-click the file, and choose Run as administrator.'
  exit 3
}

# What a checkout has to supply, all of it checked before the first step rather than discovered at the seventh.
$missing = @()
if (-not (Test-Path -LiteralPath $PostgresZip)) {
  $missing += ('the PostgreSQL binaries archive (-PostgresZip): ' + $PostgresZip + ' is not there. Download the EDB Windows x64 binaries zip and pass its path.')
}
$node = $NodeExe
if ($node -eq '') {
  $found = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $node = $found.Source }
}
if ($node -eq '' -or -not (Test-Path -LiteralPath $node)) {
  $missing += 'node.exe: not on the PATH and no -NodeExe. Step 7 runs the compiled server with it, and a checkout is expected to have Node.js.'
}
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'server\dist\server.js'))) {
  $missing += 'server\dist: not built. Run: cd server; npm ci; npm run build'
}
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'server\node_modules'))) {
  $missing += 'server\node_modules: not installed. Run: cd server; npm ci'
}
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot 'client\dist\index.html'))) {
  $missing += 'client\dist: not built. Run, at the repository root: npm ci; npm run build -w client'
}
$bash = $BashPath
if ($bash -eq '') {
  $found = Get-Command bash.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $bash = $found.Source }
}
if ($bash -eq '' -or -not (Test-Path -LiteralPath $bash)) {
  $missing += 'bash.exe: not on the PATH and no -BashPath. Step 3 writes the installation''s secrets with deploy/local/start.sh, so this needs Git for Windows.'
}

if ($missing.Count -gt 0) {
  Write-Host ''
  Write-Host 'nothing has been installed, and nothing has been changed: this checkout is missing what the nine steps need.'
  foreach ($item in $missing) { Write-Host ('  - ' + $item) }
  Write-Host ''
  Write-Host 'The pinned binaries (age, rclone, WinSW, Caddy) are the one input not checked here: step 2 downloads them and verifies each against its digest, or takes -BinariesDir.'
  exit 4
}

$arguments = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $nativeStack,
  '-RepoRoot', $repoRoot,
  '-InstallRoot', $InstallRoot,
  '-DataRoot', $DataRoot,
  '-PostgresZip', $PostgresZip,
  '-ClinicAddress', $ClinicAddress,
  '-PostgresPort', "$PostgresPort",
  '-ApiPort', "$ApiPort"
)
if ($NodeExe -ne '') { $arguments += @('-NodeExe', $NodeExe) }
if ($BashPath -ne '') { $arguments += @('-BashPath', $BashPath) }
if ($BinariesDir -ne '') { $arguments += @('-BinariesDir', $BinariesDir) }

Write-Host ''
Write-Host 'the nine steps, in order. Each one prints its own result as it goes; the run stops at the first that fails.'
Write-Host ''
& powershell @arguments
$code = $LASTEXITCODE

Write-Host ''
if ($code -eq 0) {
  Write-Host 'setup: all nine steps finished. The clinic is at the address it was installed for, and its services are registered.'
  exit 0
}
$log = Get-ChildItem -Path $env:TEMP -Filter 'native-stack-*.log' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
if ($code -ge 1 -and $code -le 9) {
  Write-Host ('setup: stopped at step ' + $code + ' of 9. The step said what it expected and what it found, above.')
}
elseif ($code -eq 10) {
  Write-Host 'setup: stopped before step 1 - the pre-flight check found a file the tree needs and does not have. That is a fault in the checkout, not in this machine.'
}
else {
  Write-Host ('setup: PowerShell ended with ' + $code + ' without reaching a step - the step could not be started at all.')
}
if ($log -ne $null) { Write-Host ('  log:      ' + $log.FullName) }
else { Write-Host ('  log:      none in ' + $env:TEMP + ' - the steps did not start') }
Write-Host 'Running this again repeats the nine steps; the tree, the cluster and the services are all created idempotently.'
exit $code
