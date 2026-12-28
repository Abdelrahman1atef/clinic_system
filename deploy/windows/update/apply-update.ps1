#Requires -Version 5.1
<#
.SYNOPSIS
  The platform half of `kelancare-update apply`: one phase per invocation, and nothing else.

.DESCRIPTION
  079 (WP-06 slice 2, T030). `server/src/cli/update/apply.ts` owns the order and the journal: it writes the phase into the journal *before* it runs,
  and a phase that answers non-zero stops the apply there, with the phase named. This file is what runs the phase. It is called once per phase, by
  `kelancare-update apply --driver <this file>`:

    powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File apply-update.ps1 <phase> --package <package directory>

  Six phases, one thing each:

    backing_up  a backup of this machine, taken while the clinic is still answering, through `clinic-recovery once` - the recovery service's own
                backup, not a second implementation of one
    stopping    the fence: `kelancare-update fence`, which is `windowsWriters` from `server/src/recovery/writers.ts` - the answer the restore
                already relies on, so "is this clinic stopped" has one meaning on this machine
    replacing   the package's own installer, silently, with `/SKIPSCHEMA`: the files are replaced and the schema is left to the next phase
    migrating   the five commands in `deploy/windows/native/schema.ps1` - the same order the installer runs, in the phase the journal names first
    starting    the clinic's services, started and waited for
    ready       the installed version the configuration now reports, and /health/ready through the clinic's own address

  Exit codes: 0 the phase did its job; 1 the phase failed, and the line it printed says what it found; 2 the driver was called wrongly, which is a
  defect in the caller rather than in the machine. Nothing here decides whether an update may be applied - the gate did that - and nothing here
  writes the journal.

  What it does not do: it does not roll back (slice 3), and it does not decide what an interruption means. A machine that stopped half way is
  answered by the journal on the next run, which refuses it and names the restore path.

.PARAMETER Phase
  One of the six above.

.PARAMETER InstallRoot
  The installation, `C:\Program Files\Kelancare` by default. The package's installer is run with it as `/D=`.

.PARAMETER DataRoot
  The clinic's data, `C:\ProgramData\Kelancare` by default: the configuration, the `.env`, and the backups.

.PARAMETER TimeoutSeconds
  How long `starting` waits for a service and `ready` for /health/ready.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File apply-update.ps1 migrating --package C:\ProgramData\Kelancare\Updates\0.3.0
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)][string]$Phase = '',
  # `kelancare-update apply` passes `--package <dir>`. A double-dash token is bound by PowerShell as the parameter it names, so the name is declared
  # here; the scan below also accepts it out of the remaining arguments, because which of the two happens depends on the host's parser rather than on
  # anything this file controls, and a driver that silently ran with no package would replace nothing and say it worked.
  [string]$package = '',
  [string]$InstallRoot = 'C:\Program Files\Kelancare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [int]$TimeoutSeconds = 300,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Say {
  param([string]$Text)
  Write-Output $Text
}

# Anything unexpected in this file is one line and a code, never a stack trace: a person reading the journal is given the phase that failed, and the
# caller prints its own sentence above it. The gate follows the same rule for the same reason.
trap {
  Say ('FAILED  ' + $Phase + ': ' + $_.Exception.Message)
  exit 1
}

# One line and a code, never a stack trace: the caller prints its own sentence, and a person reading the journal is given the phase, not a trace.
function Stop-Phase {
  param([string]$Text)
  Say ('FAILED  ' + $Phase + ': ' + $Text)
  exit 1
}

$packageDir = $package
if ($packageDir -eq '') {
  for ($i = 0; $i -lt $Rest.Count; $i += 1) {
    if ($Rest[$i] -eq '--package' -and ($i + 1) -lt $Rest.Count) { $packageDir = $Rest[$i + 1] }
    elseif ($Rest[$i].StartsWith('--package=')) { $packageDir = $Rest[$i].Substring(10) }
  }
}

if ($Phase -eq '') {
  Say 'the apply driver was not told which phase to run: backing_up, stopping, replacing, migrating, starting or ready'
  exit 2
}
if ($packageDir -eq '') {
  Say ('the apply driver was not told which package ' + $Phase + ' is for')
  exit 2
}
if (-not (Test-Path -LiteralPath $packageDir)) {
  Say ('the package ' + $packageDir + ' is not there, so ' + $Phase + ' cannot run')
  exit 2
}

$hostDir = Join-Path $InstallRoot 'Host'
$appDir = Join-Path $hostDir 'app'
$nodeExe = Join-Path $hostDir 'node\node.exe'
$configurationDir = Join-Path $DataRoot 'Configuration'
$envFile = Join-Path $configurationDir '.env'

# The package's manifest, read here for the version and the installer's file name. The gate proved this manifest's signature before the apply was
# allowed to start; this file does not re-decide that, and does not read a fact from it that the gate did not check.
$manifestPath = Join-Path $packageDir 'manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath)) { Stop-Phase ('the package has no manifest: ' + $manifestPath) }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$packageVersion = [string]$manifest.version

# A digest that needs no module: `Get-FileHash` autoloads only when `PSModulePath` is usable, and a PowerShell started by a service or an installer's
# `nsExec` inherits an environment where it is not (the reason `native-stack.ps1` carries the same helper).
function Get-Sha256 {
  param([string]$Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($Path)
  try { $bytes = $sha.ComputeHash($stream) } finally { $stream.Dispose(); $sha.Dispose() }
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

switch ($Phase) {
  'backing_up' {
    # Before anything is stopped, and through the service that owns backups: a clinic whose update is interrupted at least has the backup that was
    # taken while it was still answering.
    $recovery = Join-Path $appDir 'dist\cli\clinic-recovery.js'
    if (-not (Test-Path -LiteralPath $recovery)) { Stop-Phase ('the recovery program is not in this installation: ' + $recovery) }
    & $nodeExe $recovery 'once' '--env-file' $envFile '--data-root' $DataRoot '--install-root' $InstallRoot
    $code = $LASTEXITCODE
    if ($code -ne 0) { Stop-Phase ('the backup exited ' + $code + ', so nothing was stopped and nothing was replaced') }
    Say ('OK  backing_up: a backup of this machine was taken and the clinic was answering while it was')
  }

  'stopping' {
    # The fence, as the restore calls it: the same `windowsWriters`, so a machine has one answer to "is this clinic stopped". Its own line says
    # whether every service answered STOPPED, and that answer is only about the services this check can reach.
    $cli = Join-Path $appDir 'dist\cli\update\cli.js'
    if (-not (Test-Path -LiteralPath $cli)) { Stop-Phase ('the update command is not in this installation: ' + $cli) }
    & $nodeExe $cli 'fence'
    $code = $LASTEXITCODE
    if ($code -ne 0) { Stop-Phase 'the fence refused (its line is above): the clinic may still be running, so nothing may be replaced' }
    Say 'OK  stopping: every writer service on this machine answered STOPPED'
  }

  'replacing' {
    # The package's own installer, silently. `/SKIPSCHEMA` is what makes the next phase the only thing that migrates: without it the setup migrates
    # during the replacement and the journal would name `replacing` while the schema was half applied.
    # Read through `PSObject.Properties`, because strict mode refuses a property that is not there and a refusal is a sentence here, not a throw.
    if ($null -eq $manifest.PSObject.Properties['installer']) { Stop-Phase 'the manifest names no installer' }
    $installer = Join-Path $packageDir ([string]$manifest.installer.file)
    if (-not (Test-Path -LiteralPath $installer)) { Stop-Phase ('the package names an installer it does not carry: ' + $installer) }
    # The file that was verified is the file that runs: the gate checked this digest before the apply was allowed to start, and the window between
    # the two is exactly where a package directory could be replaced.
    $digest = Get-Sha256 $installer
    if ($digest -ne [string]$manifest.installer.sha256) {
      Stop-Phase ('the installer is not the one the manifest names: sha256 ' + $digest + ' at ' + $installer + ', and the manifest says ' + [string]$manifest.installer.sha256)
    }
    # `/D=` last and unquoted: NSIS reads the rest of the command line after it, and a quoted path with spaces is the documented way to make it fail.
    $arguments = '/S /SKIPSCHEMA /D=' + $InstallRoot
    $process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru
    if ($process.ExitCode -ne 0) { Stop-Phase ('the installer exited ' + $process.ExitCode + ' while replacing the program, so the files are not the ones this package carries') }
    # The setup reports its own failures in a box and finishes rather than aborting, so its exit code is not the answer on its own: the version record
    # the configuration now reports is. A record that still names the old version is an installation that did not replace itself.
    $record = Join-Path $configurationDir 'installation.json'
    if (-not (Test-Path -LiteralPath $record)) { Stop-Phase ('the installation left no version record at ' + $record + ', so what it installed cannot be established') }
    $installed = [string](Get-Content -LiteralPath $record -Raw | ConvertFrom-Json).version
    if ($installed -ne $packageVersion) {
      Stop-Phase ('the installation reports version ' + $installed + ' and the package is ' + $packageVersion + ', so the replacement did not land')
    }
    Say ('OK  replacing: the program is ' + $installed + ', and the schema was left to the next phase')
  }

  'migrating' {
    # The same five commands the installer's step 7 runs, from the one file that owns their order. The installed copy is preferred: it came in with the
    # program that was just replaced, so the order is the new version's.
    $schema = Join-Path $appDir 'deploy\windows\native\schema.ps1'
    if (-not (Test-Path -LiteralPath $schema)) {
      $schema = Join-Path $PSScriptRoot '..\native\schema.ps1'
      Say ('note: the installation carries no schema step of its own; using ' + $schema)
    }
    if (-not (Test-Path -LiteralPath $schema)) { Stop-Phase ('there is no schema step to run: neither the installation nor ' + $PSScriptRoot + ' carries schema.ps1') }
    . $schema
    $result = Invoke-ClinicSchema -NodeExe $nodeExe -AppDir $appDir -OnLine { param($line) Say $line }
    if (-not $result.Ok) {
      Stop-Phase ($result.Failed + ' failed with exit ' + $result.Code + ': ' + $result.Detail)
    }
    foreach ($warning in $result.Warnings) { Say ('WARNING  migrating: ' + $warning) }
    Say 'OK  migrating: the roles, the migrations, the queue schema and the stock placement are done'
  }

  'starting' {
    # The database first, because everything else needs it, then the three writers the fence stopped.
    $services = @('kelancare-postgres', 'clinic-api', 'clinic-worker', 'clinic-gateway')
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    foreach ($name in $services) {
      $service = Get-Service -Name $name -ErrorAction SilentlyContinue
      if ($null -eq $service) { Stop-Phase ('the service ' + $name + ' is not installed, so the clinic cannot be started') }
      if ($service.Status -ne 'Running') {
        try { Start-Service -Name $name } catch { Stop-Phase ('the service ' + $name + ' could not be started: ' + $_.Exception.Message) }
      }
      while ($service.Status -ne 'Running' -and (Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        $service.Refresh()
      }
      if ($service.Status -ne 'Running') { Stop-Phase ('the service ' + $name + ' is ' + $service.Status + ' after ' + $TimeoutSeconds + ' seconds') }
      Say ('    ' + $name + ': running')
    }
    Say 'OK  starting: the database and the clinic''s three writer services are running'
  }

  'ready' {
    # Two facts, because either alone is a half-truth: the version the installation reports, and the clinic answering on its own address.
    $record = Join-Path $configurationDir 'installation.json'
    if (-not (Test-Path -LiteralPath $record)) { Stop-Phase ('there is no version record at ' + $record + ', so what is installed cannot be established') }
    $installed = [string](Get-Content -LiteralPath $record -Raw | ConvertFrom-Json).version
    if ($installed -ne $packageVersion) { Stop-Phase ('the installation reports version ' + $installed + ' and the package is ' + $packageVersion) }

    $address = 'https://clinic.local'
    if (Test-Path -LiteralPath $envFile) {
      foreach ($line in [System.IO.File]::ReadAllLines($envFile)) {
        if ($line -match '^CLIENT_URL=(.+)$') { $address = $Matches[1].Trim().Trim('"'); break }
      }
    }
    $url = $address.TrimEnd('/') + '/health/ready'
    $wait = Join-Path $PSScriptRoot '..\setup\wait-for-ready.ps1'
    if (-not (Test-Path -LiteralPath $wait)) { Stop-Phase ('the readiness check is not beside this driver: ' + $wait) }
    & powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $wait -Url $url -TimeoutSeconds $TimeoutSeconds
    $code = $LASTEXITCODE
    if ($code -ne 0) { Stop-Phase ('the clinic did not answer ' + $url + ' within ' + $TimeoutSeconds + ' seconds (the statuses it saw are above)') }
    Say ('OK  ready: the clinic answers ' + $url + ' and reports version ' + $installed)
  }

  default {
    Say ('the apply driver does not know the phase ' + $Phase + ': backing_up, stopping, replacing, migrating, starting or ready')
    exit 2
  }
}

exit 0
