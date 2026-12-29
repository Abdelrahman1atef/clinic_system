#Requires -Version 5.1
<#
  079 (#1096): the real apply driver, with `replacing` performed by a scheduled task instead of by a child of this process.

  Why this exists. The apply's CLI is terminated at the moment the installer's run ends: the probes show the CLI's own image, copied outside the
  installation, surviving the whole `replacing` window while the CLI does not, so the difference is not the image and not the folder - it is that the CLI
  started the driver that started the installer. This harness removes exactly that relationship and nothing else: `replacing` is launched by the Task
  Scheduler, so the installer's ancestor is the task, not the CLI. Every other phase is the real driver, unchanged.

  The outcome is binary and it is the point of the run: if the CLI survives `replacing` and reaches `migrating`, the ancestor relationship is the cause and
  the architecture follows from it. If it still dies at the end of the installer's run, the relationship is not the cause.

  Parameters are the driver's own - a positional phase and `-Package` - and nothing else, because the CLI passes exactly those. The real driver is found
  beside this file, or named by `KELANCARE_REAL_DRIVER` when a lane wants a different one.
#>
param(
  [Parameter(Position = 0)][string]$Phase = '',
  [string]$Package = '',
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Say {
  param([string]$Text)
  Write-Output $Text
}

$RealDriver = Join-Path $PSScriptRoot 'apply-update.ps1'
if ($env:KELANCARE_REAL_DRIVER) { $RealDriver = $env:KELANCARE_REAL_DRIVER }

if ($Phase -ne 'replacing') {
  # Every other phase is the real driver, untouched: this harness exists to change one relationship, not the update.
  & powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $RealDriver $Phase -Package $Package
  exit $LASTEXITCODE
}

if ($Package -eq '' -or -not (Test-Path -LiteralPath $Package)) {
  Say ('the detached replacing driver was not told which package it is for: ' + $Package)
  exit 2
}

# The installer and its digest, read exactly as `apply-update.ps1` reads them: the gate proved this manifest's signature before the apply started, and
# this file does not re-decide that. The digest is checked here because the file that was verified is the file that runs.
$manifest = Get-Content -LiteralPath (Join-Path $Package 'manifest.json') -Raw | ConvertFrom-Json
# Read through `PSObject.Properties`, because strict mode refuses a property that is not there and a refusal is a sentence here, not a throw.
if ($null -eq $manifest.PSObject.Properties['installer']) {
  Say 'the manifest names no installer'
  exit 1
}
$installer = Join-Path $Package ([string]$manifest.installer.file)
if (-not (Test-Path -LiteralPath $installer)) {
  Say ('the package names an installer it does not carry: ' + $installer)
  exit 1
}
$sha = [System.Security.Cryptography.SHA256]::Create()
$stream = [System.IO.File]::OpenRead($installer)
try { $bytes = $sha.ComputeHash($stream) } finally { $stream.Dispose(); $sha.Dispose() }
$digest = (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
if ($digest -ne [string]$manifest.installer.sha256) {
  Say ('the installer is not the one the manifest names: sha256 ' + $digest + ' at ' + $installer)
  exit 1
}

# The task runs a wrapper rather than the installer directly: `schtasks /tr` has one string to parse and a `.cmd` file gives it nothing to misread.
# The wrapper writes the installer's exit code to a file, which is how this process learns the answer without being the installer's parent.
$work = Join-Path $env:TEMP ('kelancare-detached-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
$wrapper = Join-Path $work 'replacing.cmd'
$exitFile = Join-Path $work 'replacing.exit'
$taskName = 'KelancareDetachedReplacing'
$arguments = '/S /SKIPSCHEMA /NOSTART /D=' + $InstallRoot
$wrapperText = "@echo off`r`n`"$installer`" $arguments`r`necho %ERRORLEVEL% > `"$exitFile`"`r`n"
[System.IO.File]::WriteAllText($wrapper, $wrapperText, (New-Object System.Text.ASCIIEncoding))

& schtasks /create /tn $taskName /tr "`"$wrapper`"" /sc once /st 00:00 /f /rl highest | ForEach-Object { Say ([string]$_) }
if ($LASTEXITCODE -ne 0) {
  Say 'the scheduled task could not be created, so replacing cannot be run detached'
  exit 1
}
try {
  Say ('the installer runs from a scheduled task (' + $taskName + '), so this process is not its ancestor')
  & schtasks /run /tn $taskName | ForEach-Object { Say ([string]$_) }
  if ($LASTEXITCODE -ne 0) {
    Say 'the scheduled task could not be started'
    exit 1
  }
  # The installer takes about six minutes on this machine; the budget is generous and it is named, because a wait that ends without the file says the
  # task never ran rather than that the installer failed.
  $budget = 900
  $started = Get-Date
  while (-not (Test-Path -LiteralPath $exitFile) -and ((Get-Date) - $started).TotalSeconds -lt $budget) {
    Start-Sleep -Milliseconds 500
  }
  if (-not (Test-Path -LiteralPath $exitFile)) {
    Say ('the detached installer wrote no exit code within ' + $budget + ' seconds, so whether it ran is unknown')
    exit 1
  }
  $code = [int]((Get-Content -LiteralPath $exitFile -Raw).Trim())
  Say ('the detached installer exited ' + $code + ' after ' + [math]::Round(((Get-Date) - $started).TotalSeconds, 1) + 's')
  if ($code -ne 0) {
    Say ('the installer exited ' + $code + ' while replacing the program, so the files are not the ones this package carries')
    exit 1
  }
}
finally {
  & schtasks /delete /tn $taskName /f | Out-Null
}

# And the fact the phase exists for: the installation now reports the package's version.
$record = Join-Path $DataRoot 'Configuration\installation.json'
if (-not (Test-Path -LiteralPath $record)) {
  Say ('the installation left no version record at ' + $record + ', so what it installed cannot be established')
  exit 1
}
$installed = [string](Get-Content -LiteralPath $record -Raw | ConvertFrom-Json).version
if ($installed -ne [string]$manifest.version) {
  Say ('the installation reports version ' + $installed + ' and the package is ' + [string]$manifest.version + ', so the replacement did not land')
  exit 1
}
Say ('OK  replacing (detached): the program is ' + $installed + ', and the process that installed it was not started by this one')
exit 0
