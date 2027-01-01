#Requires -Version 5.1
<#
.SYNOPSIS
  Whether the clinic's running processes started after the settings file they load was last written - the one fact that decides whether the
  screens can see the pieces the installation wrote.

.DESCRIPTION
  079. `clinic-api` and `clinic-worker` are started as `node --env-file="<DataRoot>\Configuration\.env" dist/server.js`. Node reads that file once,
  at process start. A host installation writes to it in three steps - the secrets and the settings before the services start, `LOCAL_CA_ROOT` and
  then the recovery service's paths after - so a service that has been running since before the last write is serving an installation that no
  longer exists on disk: it will refuse to pair a machine and report no backup service, and every file and service the installation checks will
  agree that everything is fine.

  This is the check that says that out loud, and it needs no session: it compares a process's start time with the settings file's last write.

  Exit codes:
    0  every named service is running, and started after the settings were last written
    1  the settings file is not there
    2  a named service is not installed or not running, or no service was named at all
    3  a named service is running with settings older than the file: it has not loaded the installation's latest settings
    4  the clinic did not answer its readiness endpoint, when one was given
#>
param(
  [string]$EnvFile = 'C:\ProgramData\Kelancare\Configuration\.env',
  [string[]]$Services = @('clinic-api', 'clinic-worker'),
  # When given, the clinic is also asked to answer 200 here before the check passes - a process that started but cannot serve is the same
  # failure one step later.
  [string]$ReadyUrl = '',
  [int]$TimeoutSeconds = 180
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Say([string] $message) { Write-Host $message }

<#
  The comparison itself, as a function so a case can drive it without a machine: is a process that started at `$ProcessStartedAt` serving the
  settings written at `$SettingsWrittenAt`? Equal counts as current, because a start and a write in the same clock tick are not an ordering.
#>
function Get-SettingsVerdict {
  param([datetime]$SettingsWrittenAt, [datetime]$ProcessStartedAt)
  if ($ProcessStartedAt -ge $SettingsWrittenAt) { return 'current' }
  return 'stale'
}

<#
  The start time of a Windows service's process, or $null when the service or its process cannot be read. Read through the service's own PID
  rather than by matching process names: two node processes run on this machine, and the API and the worker have to be told apart.
#>
function Get-ServiceProcessStart {
  param([string]$Name)
  $service = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $Name + "'") -ErrorAction SilentlyContinue
  if ($null -eq $service) { return $null }
  if ($null -eq $service.ProcessId -or $service.ProcessId -eq 0) { return $null }
  $process = Get-Process -Id $service.ProcessId -ErrorAction SilentlyContinue
  if ($null -eq $process) { return $null }
  try { return $process.StartTime } catch { return $null }
}

<#
  The readiness wait, kept to a plain loop so it works on a machine with no module beyond what Windows carries.
#>
function Wait-ForReady {
  param([string]$Url, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  $last = ''
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 20
      if ($response.StatusCode -eq 200) { return @{ Ok = $true; Detail = '' } }
      $last = 'HTTP ' + $response.StatusCode
    }
    catch { $last = $_.Exception.Message }
    Start-Sleep -Seconds 5
  }
  return @{ Ok = $false; Detail = $last }
}

<#
  The service names, however the caller managed to pass them.

  `powershell -File script.ps1 -Services clinic-api,clinic-worker` does not build an array: everything after `-File` is read as text, so the parameter
  arrives as ONE string with a comma in it, and the SCM is then asked about a service literally called `clinic-api,clinic-worker`. It answers "not
  installed", and a clinic that had just been restarted correctly failed its own readiness check - the worst direction for a check to be wrong in,
  because it makes a healthy installation look broken. So a comma in a name is a separator here, whatever shape the caller used: a list, several
  arguments, or one string.

  **An empty array does not survive a function's output.** PowerShell unrolls what a function emits: `return @()` arrives at the caller as `$null`, and
  `$null.Count` is a terminating error under `Set-StrictMode -Version Latest` - which is the state a caller that names no service is in, the exact case
  the guard below exists for. The answer is that **every caller wraps the call in `@()`**: an empty result then arrives as an empty array, and a
  two-name result arrives as two. Do not also wrap the return in the comma operator here: `,$resolved` with an `@()` at the call site puts the array
  inside the array, and `$none -join ' | '` prints `System.Object[]` - which is exactly how the third emptiness mistake in this file was made.
#>
function Resolve-ServiceNames {
  param([string[]]$Names)
  $resolved = @()
  foreach ($name in $Names) {
    foreach ($part in ([string]$name -split ',')) {
      $trimmed = $part.Trim()
      if ($trimmed -ne '') { $resolved += $trimmed }
    }
  }
  # `$resolved` and nothing clever: an empty one emits nothing, and the caller's `@()` turns that into an empty array (see the note above).
  return $resolved
}

function Invoke-LiveSettingsCheck {
  param([string]$EnvFile, [string[]]$Services, [string]$ReadyUrl, [int]$TimeoutSeconds)

  if (-not (Test-Path -LiteralPath $EnvFile)) {
    Say ('the installation''s settings are not there: ' + $EnvFile)
    return 1
  }
  $names = @(Resolve-ServiceNames -Names $Services)
  if ($names.Count -eq 0) {
    Say 'no service was named, so nothing was asked'
    return 2
  }
  $written = (Get-Item -LiteralPath $EnvFile).LastWriteTime
  foreach ($name in $names) {
    $started = Get-ServiceProcessStart -Name $name
    if ($null -eq $started) {
      Say ('the service ' + $name + ' is not installed, or has no process: it cannot be serving this installation')
      return 2
    }
    $verdict = Get-SettingsVerdict -SettingsWrittenAt $written -ProcessStartedAt $started
    if ($verdict -ne 'current') {
      Say ''
      Say ('THE CLINIC IS RUNNING SETTINGS THAT ARE OLDER THAN THE INSTALLATION.')
      Say ('  ' + $name + ' has been running since ' + $started.ToString('yyyy-MM-dd HH:mm:ss') + ', and ' + $EnvFile + ' was last written at ' + $written.ToString('yyyy-MM-dd HH:mm:ss') + '.')
      Say '  Node reads that file once, when the process starts, so this service is serving the installation as it was before that write.'
      Say '  A machine in this state signs in and works, and refuses to pair a second machine and reports no backup service, because the settings'
      Say '  that name them arrived after the process started.'
      Say ('  Restart it and ask again: Restart-Service ' + $name + ' -Force')
      return 3
    }
    Say ('  ' + $name + ': running since ' + $started.ToString('yyyy-MM-dd HH:mm:ss') + ', settings written ' + $written.ToString('yyyy-MM-dd HH:mm:ss') + ' - current')
  }
  if ($ReadyUrl -ne '') {
    $ready = Wait-ForReady -Url $ReadyUrl -Seconds $TimeoutSeconds
    if (-not $ready.Ok) {
      Say ('the clinic did not answer 200 at ' + $ReadyUrl + ': ' + $ready.Detail)
      return 4
    }
    Say ('  the clinic answers ' + $ReadyUrl)
  }
  return 0
}

# Dot-sourcing this file is how a case drives the two functions above; running it is how the installation asks the question.
if ($MyInvocation.InvocationName -ne '.') {
  exit (Invoke-LiveSettingsCheck -EnvFile $EnvFile -Services $Services -ReadyUrl $ReadyUrl -TimeoutSeconds $TimeoutSeconds)
}
