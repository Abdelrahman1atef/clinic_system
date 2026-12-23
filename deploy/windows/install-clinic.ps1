#Requires -Version 5.1
<#
.SYNOPSIS
  Install the clinic on this Windows machine, and say exactly which step failed when one does.

.DESCRIPTION
  One file, run once, on the machine the clinic will run on. It does what deploy/local/README.md describes by hand: it checks the machine,
  adds the clinic's name to the hosts file, creates the installation's secrets, builds and starts the stack, trusts the local certificate
  authority, proves HTTPS answers, and creates the clinic and its Owner.

  It is not a replacement for deploy/local/start.sh - it runs it. That script owns what an installation is (the secrets, the environment
  file, the certificate); this one owns the Windows parts (Administrator rights, the hosts file, certutil, Docker Desktop, Git Bash) and the
  order, the diagnosis and the log.

  Two modes:
    -Demo    (default) no backups, no backup key, no backup disk. The stack, HTTPS, the clinic and its Owner. Needs no USB stick.
    -Clinic  the same installation plus backups: a backup key on removable media and a backup target on a disk that is not the data's disk.

  Every step prints the command it runs and what a pass looks like. On a failure the last thing on screen is the step number, what it
  expected and what it got, and the same lines are in the log file. The exit code is the step number.

  Safe to run more than once: an existing deploy/.env is never overwritten, a clinic that already has an Owner is not created twice, the
  hosts entry is only added when it is missing, and certutil is run twice because the second run is its own idempotency check. It never
  removes a container, a volume or an image.

.PARAMETER Demo
  A demo installation: no backups. This is the default, and the two flags are exclusive.

.PARAMETER Clinic
  A clinic installation: requires AGE_KEY_OUT (a file on a USB stick) and BACKUP_TARGET_DIR (a folder on another disk).

.PARAMETER Name
  The name the clinic is served on. Default clinic.local. Must resolve on this machine; this installer adds it to the hosts file.

.PARAMETER Country
  The clinic's operating country (default EG). The time zone and the currency come from it unless -Currency or -Timezone is given.

.PARAMETER Currency
  Override the currency the country would give (ISO 4217, e.g. EGP).

.PARAMETER Timezone
  Override the time zone the country would give (an IANA name, e.g. Africa/Cairo).

.PARAMETER CheckOnly
  Report and stop. On a machine with no installation it runs the machine checks; on one that has an installation it reports that
  installation. It changes nothing either way, and the only file it writes is its own log - the one you send back.

.PARAMETER LogPath
  Where to write the log. Default: %ProgramData%\ClinicInstaller\logs\install-<timestamp>.log

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1 -Clinic
#>
[CmdletBinding()]
param(
  [switch]$Demo,
  [switch]$Clinic,
  [string]$Name = 'clinic.local',
  [string]$Country = 'EG',
  [string]$Currency = '',
  [string]$Timezone = '',
  [switch]$CheckOnly,
  [string]$LogPath = ''
)

$ErrorActionPreference = 'Continue'

$script:Total = 10
$script:LogFile = ''
$script:LogDir = ''
$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
# 079 (#545): the arguments the clinic's own health check runs with, and the sentence a failure prints, live in one place. Three call sites in two
# scripts ask `curl.exe` for `/health/ready`, and the one that was wrong - no `--ssl-no-revoke`, so an offline clinic's install refused on a CRL it could
# not reach and blamed the certificate - was wrong in the same way in all three.
. (Join-Path $PSScriptRoot 'setup\health-check.ps1')
$script:StateFile = Join-Path $env:ProgramData 'ClinicInstaller\state.json'
$script:Bash = ''
$script:Docker = ''
$script:Mode = 'demo'

if ($Demo -and $Clinic) {
  Write-Host 'error: -Demo and -Clinic are two different installations; choose one.' -ForegroundColor Red
  exit 1
}
if ($Clinic) { $script:Mode = 'clinic' }

# ---- output, the log, and the one failure shape ---------------------------------------------------------------

function Start-Log {
  param([string]$Requested)
  if ($Requested -ne '') {
    $script:LogFile = $Requested
    $script:LogDir = Split-Path -Parent $Requested
  }
  else {
    $script:LogDir = Join-Path $env:ProgramData 'ClinicInstaller\logs'
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $script:LogFile = Join-Path $script:LogDir ("install-" + $stamp + ".log")
  }
  try {
    if (-not (Test-Path -LiteralPath $script:LogDir)) { New-Item -ItemType Directory -Path $script:LogDir -Force | Out-Null }
    Set-Content -LiteralPath $script:LogFile -Value ("clinic installer - " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding ASCII
  }
  catch {
    $script:LogDir = $env:TEMP
    $script:LogFile = Join-Path $env:TEMP 'install-clinic.log'
    Set-Content -LiteralPath $script:LogFile -Value ("clinic installer - " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding ASCII
  }
}

function Say {
  param([string]$Text = '')
  Write-Host $Text
  Add-Content -LiteralPath $script:LogFile -Value $Text -Encoding ASCII
}

function Head {
  param([int]$Number, [string]$Title)
  Say ''
  Say ('=' * 78)
  Say ("STEP " + $Number + "/" + $script:Total + " - " + $Title)
  Say ('=' * 78)
}

function Expect {
  param([string]$Text)
  Say ("  expected: " + $Text)
}

function Cmd {
  param([string]$Text)
  Say ("  command:  " + $Text)
}

function Fail {
  param([int]$Number, [string]$Expected, [string]$Got, [string]$Hint = '')
  Say ''
  Say ('=' * 78)
  Say ("FAILED at step " + $Number + "/" + $script:Total)
  Say ("  expected: " + $Expected)
  Say ("  got:      " + $Got)
  if ($Hint -ne '') { Say ("  next:     " + $Hint) }
  Say ("  log:      " + $script:LogFile)
  Say ('=' * 78)
  exit $Number
}

function Invoke-Native {
  param(
    [string]$Exe,
    [string[]]$ArgList,
    [string]$WorkDir = '',
    # A probe answers with its exit code; its one word of output belongs in the log only if it is unexpected.
    [switch]$Quiet
  )
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $savedLocation = (Get-Location).Path
  try {
    if ($WorkDir -ne '') { Set-Location -LiteralPath $WorkDir }
    $lines = & $Exe @ArgList 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  }
  finally {
    Set-Location -LiteralPath $savedLocation
    $ErrorActionPreference = $previous
  }
  if ($null -eq $lines) { $lines = @() }
  if (-not $Quiet) { foreach ($line in $lines) { Say ("    " + $line) } }
  return [pscustomobject]@{ Code = $code; Output = ($lines -join "`n") }
}

function Test-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-EnvValue {
  param([string]$File, [string]$Key)
  if (-not (Test-Path -LiteralPath $File)) { return '' }
  $hit = Select-String -LiteralPath $File -Pattern ('^' + [regex]::Escape($Key) + '=(.*)$') -List
  if ($null -eq $hit) { return '' }
  return $hit.Matches[0].Groups[1].Value.Trim()
}

# A string as the hex of its UTF-8 bytes. The one form of a name that no console code page, pipe or file encoding can change between here
# and the container, which is what makes "what arrived is what you typed" a check rather than a hope.
function Get-Utf8Hex {
  param([string]$Text)
  if ($null -eq $Text) { $Text = '' }
  return ([System.BitConverter]::ToString([System.Text.Encoding]::UTF8.GetBytes($Text)) -replace '-', '').ToLowerInvariant()
}

# One question, with the default in brackets, and the three tries a person gets before the installer gives up on a required one.
function Ask {
  param([string]$Question, [string]$Default = '', [switch]$Required)
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    $shown = $Question
    if ($Default -ne '') { $shown = $Question + ' [' + $Default + ']' }
    $answer = Read-Host ('  ' + $shown)
    if ($answer -ne '') { return $answer.Trim() }
    if (-not $Required -or $Default -ne '') { return $Default }
    Say '  this one is required - the clinic is created under this name, and there is no create screen to ask later.'
  }
  return $Default
}

function Read-State {
  if (-not (Test-Path -LiteralPath $script:StateFile)) { return $null }
  try { return (Get-Content -LiteralPath $script:StateFile -Raw | ConvertFrom-Json) }
  catch { return $null }
}

function Write-State {
  param([hashtable]$Values)
  $current = Read-State
  $merged = [ordered]@{}
  if ($null -ne $current) {
    foreach ($property in $current.PSObject.Properties) { $merged[$property.Name] = $property.Value }
  }
  foreach ($key in $Values.Keys) { $merged[$key] = $Values[$key] }
  $merged['updated_at'] = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
  $dir = Split-Path -Parent $script:StateFile
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  ($merged | ConvertTo-Json) | Set-Content -LiteralPath $script:StateFile -Encoding ASCII
}

# Which installation this run is for, decided before anything is written - and the one place a name can change.
#
# The defect this exists for: the hosts line was added for `-Name` in step 3, and only in step 4 did the installer read an existing `deploy/.env`
# and adopt whatever name was there. Any adopted name other than `-Name` was going to fail `start.sh`'s own check - and a loopback address was
# refused outright, so the installer handed the script a value it could see the script would reject. Both are the same fault: two places
# deciding one thing, and the later one winning after the earlier one had already acted.
function Resolve-Installation {
  param([string]$EnvFile, [string]$Requested)

  $resolved = [pscustomobject]@{ Name = $Requested; Mode = $script:Mode; Existing = $false; Corrected = $false; Previous = ''; Backup = '' }
  if (Test-LoopbackName -Name $Requested -Step 1) {
    # A caller can pass this too, and it is refused here rather than three steps later by a script with a less obvious message.
    Fail 1 'the clinic''s own name, not a loopback address' ('-Name ' + $Requested) 'A cookie, a passkey and a certificate are bound to the name; localhost would give the clinic a different origin every time the port changes. Use clinic.local.'
  }
  if (-not (Test-Path -LiteralPath $EnvFile)) { return $resolved }

  $resolved.Existing = $true
  # The e2e suite writes `deploy/.env` and leaves it behind. Adopting it would give this installation the throwaway stack's secrets, its
  # database name and a heartbeat pointing at an invalid host, so it is recognised and refused instead - by content, because the comment that
  # writer puts on line 1 was added to it later and an older file does not carry it.
  $imageTag = Get-EnvValue -File $EnvFile -Key 'IMAGE_TAG'
  $database = Get-EnvValue -File $EnvFile -Key 'POSTGRES_DB'
  if ($imageTag -eq 'e2e' -or $database -eq 'clinic_e2e') {
    Fail 3 'an installation, not the e2e suite''s throwaway stack' ($EnvFile + ' carries IMAGE_TAG=' + $imageTag + ' and POSTGRES_DB=' + $database) ('That file was written by the e2e suite, which leaves it behind. It is not an installation: remove it and the master key beside it, then run this again: Remove-Item ' + $EnvFile + '; Remove-Item ' + (Join-Path (Split-Path -Parent $EnvFile) 'secrets\platform-master-key.json') + ' -ErrorAction SilentlyContinue')
  }
  if ((Get-EnvValue -File $EnvFile -Key 'BACKUP_AGE_RECIPIENT') -like 'age1*') { $resolved.Mode = 'clinic' } else { $resolved.Mode = 'demo' }
  $clientUrl = Get-EnvValue -File $EnvFile -Key 'CLIENT_URL'
  # The host, and only the host: a scheme, a port, a path and a bracketed IPv6 address all have to come off, and splitting on the first colon
  # turned `https://[::1]:443` into `[`.
  $name = $clientUrl -replace '^https?://', ''
  $name = $name -replace '/.*$', ''
  if ($name -match '^\[([^\]]+)\]') { $name = $Matches[1] } else { $name = ($name -split ':')[0] }
  if ($name -eq '') { return $resolved }
  $resolved.Previous = $name

  if (Test-LoopbackName -Name $name) {
    # CLIENT_URL is not a secret and it is the only key that carries the name, so correcting it is a one-line change - kept, not silent: the
    # file is copied first, the change is printed, and the copy is named in the log and on screen.
    $backup = $EnvFile + '.before-install-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    Copy-Item -LiteralPath $EnvFile -Destination $backup -Force
    $raw = [System.IO.File]::ReadAllText($EnvFile)
    # `(?im)` matches the key whatever case it was written in: the read above is case-insensitive, so a `client_url=` line reaches here, and a
    # case-sensitive replace would leave it untouched while this run reported that it had corrected it.
    #
    # There is no `$` at the end on purpose. `[^\r\n]*` stops at the line ending, and it keeps the `\r` of a CRLF file instead of eating it. A
    # `$` would not match at all in a CRLF file: .NET's multiline `$` matches before a `\n`, and the character before it there is `\r`, so the
    # pattern would match nothing and the correction would silently not happen. Probed on both a LF and a CRLF file.
    $updated = [regex]::Replace($raw, '(?im)^client_url=[^\r\n]*', 'CLIENT_URL=https://' + $Requested)
    [System.IO.File]::WriteAllText($EnvFile, $updated, (New-Object System.Text.UTF8Encoding($false)))
    # Read it back: a correction that is only announced is the defect this whole function exists to stop.
    $written = Get-EnvValue -File $EnvFile -Key 'CLIENT_URL'
    if ($written -ne ('https://' + $Requested)) {
      Fail 3 ('CLIENT_URL in ' + $EnvFile + ' to be https://' + $Requested + ' after the correction') ('it reads "' + $written + '"') ('The file as it was is at ' + $backup + '; set the line by hand and run this again.')
    }
    $resolved.Name = $Requested
    $resolved.Corrected = $true
    $resolved.Backup = $backup
    return $resolved
  }

  $resolved.Name = $name
  return $resolved
}

# Is this a name a clinic cannot be served on? Asked of `start.sh`, which is the thing that enforces it - not re-implemented here.
#
# The reason: two hand-written predicates diverged. The installer's pattern accepted `127.1` and `127.0.0.1.`; `start.sh`'s shell glob
# `127.*` refused them. So a `CLIENT_URL=http://127.1` passed the installer's own check and died at step 5, which is the same defect as the run
# that started this. `--is-loopback` exists in `start.sh` for exactly this: one definition, one owner, no second copy to drift.
function Test-LoopbackName {
  param([string]$Name, [int]$Step = 3)
  $question = 'start.sh to answer whether "' + $Name + '" is a name a clinic can be served on'
  if ($script:Bash -eq '') {
    # Not "not a loopback": the answer was never asked for, and this run must not go on as if it had been.
    Fail $Step $question 'Git Bash was not found, so the rule that refuses a loopback name could not be asked' 'Report this line with the log: nothing was checked, and the name is unverified.'
  }
  # argv, not a shell string: the name is a value, and a value with a quote in it must not become syntax.
  $answer = Invoke-Native -Exe $script:Bash -ArgList @('deploy/local/start.sh', '--is-loopback', $Name) -WorkDir $script:RepoRoot -Quiet
  # The answer is one word among the output, not the whole of it and not the last line of it. `Invoke-Native` merges stderr into stdout, and Git
  # Bash writes routine warnings there - a `LANG`/`LC_ALL` naming a locale that is not installed is the common one - so a correct answer arrives
  # as two lines. Nor is the answer the last line: PowerShell emits a native command's stderr after its stdout when the two are merged, so the
  # warning lands at the end. Probed: a stand-in that warns and then answers `loopback` had the warning last. The word is therefore found.
  $word = ''
  foreach ($line in ($answer.Output -split '\r?\n')) {
    $trimmed = $line.Trim()
    if ($trimmed -eq 'loopback' -or $trimmed -eq 'name') { $word = $trimmed }
  }
  if ($answer.Code -eq 0 -and $word -eq 'loopback') { return $true }
  if ($answer.Code -eq 1 -and $word -eq 'name') { return $false }
  # Anything else is the probe not having answered: 127 for a script that is not in the checkout, 2 for a syntax error, 1 from a `cd` that
  # failed under `set -e`, a missing Git Bash. A guard that passes because it could not run is worse than no guard, because it is counted as
  # checked - so this fails, and the probe's own words go in the line rather than into a discarded buffer.
  Fail $Step $question ('it exited ' + $answer.Code + ' and said: "' + $answer.Output.Trim() + '"') ('That is not start.sh answering, so "' + $Name + '" is unchecked. Report this line with the log; do not continue on a name nothing verified.')
}

# Where Docker Desktop's CLI is, or '' when it is not installed. Asked in one place so the installer and the state report cannot disagree.
function Find-Docker {
  $command = Get-Command docker.exe -ErrorAction SilentlyContinue
  if ($null -ne $command) { return $command.Source }
  if ($null -ne $env:ProgramFiles -and $env:ProgramFiles -ne '') {
    $candidate = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'
    if (Test-Path -LiteralPath $candidate) { return $candidate }
  }
  return ''
}

# The state of an installation that already exists, read-only: what -CheckOnly prints on a machine that has one, and what a feedback round
# needs to send back without running an installation over itself. Nothing here writes, starts or stops anything.
function Show-InstallationState {
  param([string]$EnvFile)
  $state = Read-State
  $clientUrl = Get-EnvValue -File $EnvFile -Key 'CLIENT_URL'
  $name = ($clientUrl -replace '^https?://', '') -replace '[:/].*$', ''
  if ($name -eq '') { $name = $Name }
  $mode = 'demo'
  if ((Get-EnvValue -File $EnvFile -Key 'BACKUP_AGE_RECIPIENT') -like 'age1*') { $mode = 'clinic' }

  Say ''
  Say 'The installation on this machine:'
  Say ('  version:   ' + $script:Version + '  (this checkout)')
  Say ('  kind:      ' + $mode + $(if ($mode -eq 'demo') { ' (no backups)' } else { ' (with backups)' }))
  Say ('  address:   https://' + $name)
  if ($null -ne $state) {
    if ($null -ne $state.PSObject.Properties['org_name']) { Say ('  clinic:    ' + $state.org_name + $(if ($null -ne $state.PSObject.Properties['org_name_ar'] -and $state.org_name_ar -ne '') { ' / ' + $state.org_name_ar } else { '' })) }
    if ($null -ne $state.PSObject.Properties['owner_email']) { Say ('  owner:     ' + $state.owner_email) }
    if ($null -ne $state.PSObject.Properties['installed_at']) { Say ('  installed: ' + $state.installed_at) }
  }

  $docker = Find-Docker
  $ready = $false
  if ($docker -eq '') {
    Say '  docker:    not found on this machine'
  }
  else {
    $server = & $docker info --format '{{.ServerVersion}}' 2>&1
    if ($LASTEXITCODE -ne 0) {
      Say '  docker:    installed, and not answering (Docker Desktop is not running)'
    }
    else {
      Say ('  docker:    engine ' + (($server | Out-String).Trim()))
      $composeArgs = @('-f', (Join-Path $script:RepoRoot 'deploy\compose.yaml'))
      if ($mode -eq 'clinic') { $composeArgs += @('-f', (Join-Path $script:RepoRoot 'deploy\compose.local.yaml')) }
      $composeArgs += @('--profile', 'local-services', '--env-file', $EnvFile)
      Say '  containers:'
      $ps = & $docker @('compose') @composeArgs @('ps') 2>&1
      foreach ($line in $ps) { Say ('    ' + $line) }
      $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
      if ($null -ne $curl) {
        $healthArgv = @(Get-HealthCheckArgv -Url ('https://' + $name + '/health/ready'))
        $health = & $curl.Source @healthArgv 2>&1
        $healthCode = $LASTEXITCODE
        if ($healthCode -eq 0) {
          $ready = $true
          Say ('  health:    ' + (($health | Out-String).Trim()))
        }
        else {
          Say ('  health:    https://' + $name + '/health/ready did not answer: ' + (Get-HealthCheckFailure -ExitCode $healthCode -Output ($health | Out-String)))
        }
      }
      else {
        Say '  health:    curl.exe is not on this machine, so this report cannot ask'
      }
    }
  }

  $task = Get-ScheduledTask -TaskName 'Clinic System - start' -ErrorAction SilentlyContinue
  if ($null -eq $task) { Say '  start-up:  no scheduled task (the clinic starts by hand)' }
  else { Say ('  start-up:  ' + $task.TaskName + ' (' + $task.State + ')') }

  $record = Join-Path $env:ProgramData 'ClinicInstaller\installation-record.md'
  Say ('  record:    ' + $record + $(if (Test-Path -LiteralPath $record) { '' } else { ' (not written yet)' }))
  Say ('  logs:      ' + $script:LogDir)
  return $ready
}

# ---- Administrator, before anything is written ----------------------------------------------------------------

if (-not (Test-Admin) -and -not $CheckOnly) {
  Write-Host 'This installs a certificate authority into the machine store and writes the hosts file, so it needs Administrator.'
  Write-Host 'Asking for it now - the same script runs again in the elevated window, and this one waits for it.'
  $relaunch = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  if ($Clinic) { $relaunch += '-Clinic' }
  if ($Demo) { $relaunch += '-Demo' }
  if ($PSBoundParameters.ContainsKey('Name')) { $relaunch += @('-Name', $Name) }
  if ($PSBoundParameters.ContainsKey('Country')) { $relaunch += @('-Country', $Country) }
  if ($PSBoundParameters.ContainsKey('Currency')) { $relaunch += @('-Currency', $Currency) }
  if ($PSBoundParameters.ContainsKey('Timezone')) { $relaunch += @('-Timezone', $Timezone) }
  # The log path the caller asked for is the one they will look for, and the elevated window is the only one that installs.
  if ($LogPath -ne '') { $relaunch += @('-LogPath', ('"' + $LogPath + '"')) }
  try {
    $child = Start-Process -FilePath 'powershell.exe' -ArgumentList $relaunch -Verb RunAs -PassThru -Wait
  }
  catch {
    Write-Host 'Administrator rights were not given, and this installer will not half-install without them.' -ForegroundColor Red
    exit 1
  }
  exit $child.ExitCode
}

Start-Log -Requested $LogPath

Say ''
Say 'clinic installer'
Say ("  mode:      " + $script:Mode + $(if ($script:Mode -eq 'demo') { '  (no backups)' } else { '  (with backups)' }))
Say ("  name:      " + $Name)
Say ("  repository:" + " " + $script:RepoRoot)
Say ("  log:       " + $script:LogFile)
Say ("  running as Administrator: " + (Test-Admin))
if ($script:Mode -eq 'demo') {
  Say '  A demo installation has no backups and no backup key. It is not what a clinic runs; it is what fits on one machine today.'
}

# ---- 1. this machine -----------------------------------------------------------------------------------------

Head 1 'This machine'
Expect 'Windows 10 build 19044 or newer (or Windows 11), 64-bit, virtualization on, WSL2 present, Git for Windows, 8 GB free on C:.'

$os = [Environment]::OSVersion.Version
$caption = ''
try { $caption = (Get-CimInstance Win32_OperatingSystem -ErrorAction Stop).Caption } catch { $caption = '(unknown edition)' }
Say ("  " + $caption + " " + $os.Major + "." + $os.Minor + "." + $os.Build)
Say ("  64-bit: " + [Environment]::Is64BitOperatingSystem)
if (-not [Environment]::Is64BitOperatingSystem) {
  Fail 1 'a 64-bit Windows' 'a 32-bit Windows' 'Docker Desktop needs 64-bit Windows; this machine cannot run the stack.'
}
if ($os.Major -lt 10 -or ($os.Major -eq 10 -and $os.Build -lt 18362)) {
  Fail 1 'Windows 10 build 18362 or newer (19044 or newer for Docker Desktop''s WSL2 backend)' ("build " + $os.Major + "." + $os.Minor + "." + $os.Build) 'Update Windows, then run this again.'
}
if ($os.Major -eq 10 -and $os.Build -lt 19044) {
  Say '  warning: below build 19044. Docker Desktop may refuse its WSL2 backend; updating Windows first is the shorter path.'
}

$computer = Get-CimInstance Win32_ComputerSystem
$ramGb = [math]::Round($computer.TotalPhysicalMemory / 1GB, 1)
Say ("  memory: " + $ramGb + " GB")
if ($ramGb -lt 8) { Say '  warning: under 8 GB. Docker Desktop and the stack will run, slowly.' }

$freeGb = 0
try {
  $drive = Get-PSDrive -Name ($env:SystemDrive.TrimEnd(':')) -ErrorAction Stop
  $freeGb = [math]::Round($drive.Free / 1GB, 1)
}
catch { $freeGb = 0 }
Say ("  free on " + $env:SystemDrive + " " + $freeGb + " GB")
if ($freeGb -lt 6) {
  Fail 1 'at least 6 GB free on the system drive' ($freeGb.ToString() + ' GB free') 'The images and the database need room; free space or move Docker Desktop''s disk image.'
}
if ($freeGb -lt 12) { Say '  warning: under 12 GB free. Enough for the demo; a clinic with documents needs more.' }

$hypervisor = $false
try { $hypervisor = [bool]$computer.HypervisorPresent } catch { $hypervisor = $false }
$firmware = $false
try {
  $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
  $firmware = [bool]$cpu.VirtualizationFirmwareEnabled
}
catch { $firmware = $false }
Say ("  hypervisor running: " + $hypervisor + "; virtualization enabled in firmware: " + $firmware)
if (-not $hypervisor -and -not $firmware) {
  Fail 1 'virtualization enabled (Hyper-V present, or VT-x/AMD-V enabled in the firmware)' 'both are off' 'Enable virtualization in the BIOS/UEFI (usually called VT-x, AMD-V, or SVM), save, and run this again.'
}

$wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
if ($null -eq $wsl) {
  Fail 1 'WSL2 present (wsl.exe answers)' 'wsl.exe is not installed' 'In an Administrator PowerShell: wsl --install   (then restart Windows and run this again).'
}
$wslStatus = Invoke-Native -Exe 'wsl.exe' -ArgList @('--status')
if ($wslStatus.Code -ne 0) {
  Fail 1 'wsl --status answers' ('exit code ' + $wslStatus.Code) 'Run, in an Administrator PowerShell: wsl --install   (then restart Windows and run this again).'
}

$bashCandidates = New-Object System.Collections.ArrayList
foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
  if ($null -ne $base -and $base -ne '') { [void]$bashCandidates.Add((Join-Path $base 'Git\bin\bash.exe')) }
}
foreach ($candidate in $bashCandidates) {
  if (Test-Path -LiteralPath $candidate) { $script:Bash = $candidate; break }
}
if ($script:Bash -eq '') {
  $found = Get-Command bash.exe -ErrorAction SilentlyContinue
  if ($null -ne $found) { $script:Bash = $found.Source }
}
Say ("  Git Bash: " + $(if ($script:Bash -eq '') { 'not found' } else { $script:Bash }))
if ($script:Bash -eq '') {
  Fail 1 'Git for Windows installed (bash.exe)' 'bash.exe is not on this machine' 'Install Git for Windows from https://git-scm.com/download/win (the defaults are fine), then run this again. deploy/local/start.sh is a shell script and needs it.'
}

# Ports 80 and 443 are the two the web server publishes. A machine that already has something on them is a machine where the stack comes up
# and the browser reaches the other program, so this is answered here rather than diagnosed later from a failed step.
$envFileKnown = Test-Path -LiteralPath (Join-Path $script:RepoRoot 'deploy\.env')
$busy = @()
foreach ($port in @(80, 443)) {
  $connection = $null
  try { $connection = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction Stop | Select-Object -First 1 }
  catch { $connection = $null }
  if ($null -ne $connection) {
    $owner = 'a process this account cannot name'
    try { $owner = (Get-Process -Id $connection.OwningProcess -ErrorAction Stop).ProcessName } catch { $owner = 'a process this account cannot name' }
    $busy += ($port.ToString() + ' held by ' + $owner)
  }
}
if ($busy.Count -eq 0) {
  Say '  ports 80 and 443: free'
}
else {
  Say ('  ports 80 and 443: ' + ($busy -join '; '))
  if (-not $envFileKnown) {
    Fail 1 'ports 80 and 443 free' ($busy -join '; ') 'Stop that program (IIS, a VPN client and an old web server are the usual ones) and run this again. The clinic serves HTTPS on 443.'
  }
  Say '  an installation already exists, so this is expected to be Docker itself - continuing'
}

$script:Version = 'unknown'
$git = Get-Command git.exe -ErrorAction SilentlyContinue
if ($null -ne $git) {
  $rev = & $git.Source -C $script:RepoRoot rev-parse --short HEAD 2>&1
  if ($LASTEXITCODE -eq 0) { $script:Version = (($rev | Out-String).Trim()) }
}
Say ('  version: ' + $script:Version)

$required = @('deploy\compose.yaml', 'deploy\env.local.example', 'deploy\local\start.sh', 'deploy\local\trust-root.sh')
foreach ($relative in $required) {
  $full = Join-Path $script:RepoRoot $relative
  if (-not (Test-Path -LiteralPath $full)) {
    Fail 1 ('the repository checkout to be complete (' + $relative + ' present)') ($full + ' is missing') 'Run this from a clone of the repository: git clone https://github.com/Abdelrahman1atef/clinic_system, then run the script from that clone''s deploy\windows folder.'
  }
}
Say '  the repository files this needs are all present'

if ($CheckOnly) {
  Say ''
  Say 'CheckOnly: nothing was changed. The only file it wrote is the log above.'
  $envFileNow = Join-Path $script:RepoRoot 'deploy\.env'
  if (Test-Path -LiteralPath $envFileNow) {
    $healthy = Show-InstallationState -EnvFile $envFileNow
    Say ''
    if ($healthy) {
      Say 'The clinic is running and answers /health/ready.'
      exit 0
    }
    Say 'The clinic is installed and not answering /health/ready. Its log is above; deploy\windows\start-clinic.ps1 starts it by hand.'
    exit 1
  }
  Say 'There is no installation on this machine yet. Run again without -CheckOnly to install one.'
  exit 0
}

# ---- 2. Docker Desktop ---------------------------------------------------------------------------------------

Head 2 'Docker Desktop is installed and running'
Expect 'docker info answers with a server version, and docker compose answers with a version.'

$script:Docker = Find-Docker
Say ("  docker: " + $(if ($script:Docker -eq '') { 'not found' } else { $script:Docker }))
if ($script:Docker -eq '') {
  Fail 2 'Docker Desktop installed' 'docker.exe is not on this machine' 'Install Docker Desktop from https://www.docker.com/products/docker-desktop/ (choose the WSL2 backend), start it once, then run this again.'
}

$info = Invoke-Native -Exe $script:Docker -ArgList @('info', '--format', '{{.ServerVersion}}')
if ($info.Code -ne 0) {
  Say '  Docker is installed but not answering. Starting Docker Desktop and waiting for it (up to 3 minutes)...'
  $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if ($CheckOnly) {
    Say '  CheckOnly: not starting Docker Desktop. Start it, then run this again.'
    exit 0
  }
  if (Test-Path -LiteralPath $desktop) { Start-Process -FilePath $desktop | Out-Null }
  $started = $false
  for ($attempt = 1; $attempt -le 36; $attempt++) {
    Start-Sleep -Seconds 5
    $info = Invoke-Native -Exe $script:Docker -ArgList @('info', '--format', '{{.ServerVersion}}')
    if ($info.Code -eq 0) { $started = $true; break }
  }
  if (-not $started) {
    Fail 2 'docker info answers with a server version' ('docker info still fails after 3 minutes (exit code ' + $info.Code + ')') 'Open Docker Desktop, wait until it says the engine is running, and run this again. If it shows an error, that error is the thing to fix.'
  }
}
Say ("  Docker engine " + $info.Output.Trim())
$composeVersion = Invoke-Native -Exe $script:Docker -ArgList @('compose', 'version')
if ($composeVersion.Code -ne 0) {
  Fail 2 'docker compose answers with a version' ('exit code ' + $composeVersion.Code) 'Docker Desktop ships the compose plugin; updating Docker Desktop restores it.'
}

# ---- 3. the installation's files -----------------------------------------------------------------------------

Head 3 'The installation''s own files'
Expect 'deploy/.env exists, every placeholder replaced, and its secrets are never regenerated by a later run - and that it is an installation at all, not the e2e suite''s throwaway stack.'


# ---- the installation this run is for: mode and name, decided here, before the hosts line and the stack depend on either ----------
# The defect this exists for: the hosts line was added for `-Name` first, and only afterwards did the installer read an existing
# `deploy/.env` and adopt whatever name was there - so any other name was going to fail start.sh's hosts check, and a loopback address was
# refused outright, which is a value the installer could see the script would reject. One place decides, and the rest read it.

$envFile = Join-Path $script:RepoRoot 'deploy\.env'
$resolution = Resolve-Installation -EnvFile $envFile -Requested $Name
$script:Mode = $resolution.Mode
$Name = $resolution.Name
if ($resolution.Existing) {
  Say ('  an installation already exists (' + $envFile + '); it is a ' + $script:Mode + ' installation and its secrets are not touched')
}
if ($resolution.Corrected) {
  Say ('  ' + $envFile + ' named the clinic "' + $resolution.Previous + '", which start.sh refuses (a loopback address cannot carry a')
  Say ('  certificate or a cookie). CLIENT_URL is now https://' + $Name + '; the file as it was is kept at ' + $resolution.Backup)
}
elseif ($resolution.Existing -and $resolution.Previous -ne '' -and $resolution.Previous -ne $Name) {
  Say ('  the installation is served on ' + $resolution.Previous + ', not ' + $Name + '; using ' + $resolution.Previous)
}

# The invariant, asserted rather than assumed: whatever was decided above, the name this run hands to start.sh is one start.sh accepts.
if (Test-LoopbackName -Name $Name) {
  Fail 3 'the clinic''s address not to be a loopback address' ('"' + $Name + '"') 'start.sh refuses it, so this run would fail at step 5 with a message about the name. Report this line with the log.'
}


$startScript = 'deploy/local/start.sh'
if (Test-Path -LiteralPath $envFile) {
  # The mode and the name were decided above, so this step only says what it is leaving alone.
  Say ('  using the installation that is already here (' + $envFile + '); its secrets are not regenerated - a new .env over an existing')
  Say '  database is a clinic that cannot reach its own data'
}
else {
  Say ('  no installation yet; deploy/local/start.sh creates ' + $envFile + ' and its secrets')
  if ($script:Mode -eq 'clinic') {
    # The clinic path needs two media, and the installer finds what is there rather than asking for a path nobody can type.
    $removable = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' | ForEach-Object { $_.DeviceID })
    $fixed = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID })
    $system = $env:SystemDrive
    $other = @($fixed | Where-Object { $_ -ne $system })
    Say ('  removable drives: ' + $(if ($removable.Count -eq 0) { 'none' } else { $removable -join ', ' }))
    Say ('  drives other than ' + $system + ': ' + $(if ($other.Count -eq 0) { 'none' } else { $other -join ', ' }))
    if ($removable.Count -eq 0) {
      Fail 4 'a USB stick for the backup key (AGE_KEY_OUT)' 'no removable drive is attached' 'Plug in a USB stick and run this again. A clinic installation keeps the key that opens its backups off this machine, and the installer will not put it on the disk the backups exist to survive. (For a demo with no backups, run without -Clinic.)'
    }
    if ($other.Count -eq 0) {
      Fail 4 'a backup disk that is not the system disk (BACKUP_TARGET_DIR)' ('no drive other than ' + $system + ' is attached') 'Attach a second disk (a USB hard disk, or a second partition on another physical disk) and run this again.'
    }
    $keyDir = Join-Path ($removable[0] + '\') 'clinic-key'
    $backupDir = Join-Path ($other[0] + '\') 'clinic-backup'
    if (-not (Test-Path -LiteralPath $keyDir)) { New-Item -ItemType Directory -Path $keyDir -Force | Out-Null }
    if (-not (Test-Path -LiteralPath $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }
    $env:AGE_KEY_OUT = (Join-Path $keyDir 'clinic-age.key')
    $env:BACKUP_TARGET_DIR = $backupDir
    Say ('  backup key will be written to: ' + $env:AGE_KEY_OUT + '  (the only copy - copy it to a second stick and keep them apart)')
    Say ('  backup target:                  ' + $env:BACKUP_TARGET_DIR)
  }
  Cmd ('bash ' + $startScript + ' --' + $script:Mode + ' --init ' + $Name)
  $init = Invoke-Native -Exe $script:Bash -ArgList @('-c', ($startScript + ' --' + $script:Mode + ' --init ' + $Name)) -WorkDir $script:RepoRoot
  if ($init.Code -ne 0) {
    Fail 4 'start.sh --init creates deploy/.env with real secrets' ('exit code ' + $init.Code) 'The lines above say which guard refused. Fix that, then run this again - a refused --init leaves no half-installation behind.'
  }
  if (-not (Test-Path -LiteralPath $envFile)) {
    Fail 4 ('deploy/.env to exist after --init') 'the file is not there' 'The output above is what start.sh said. Send the log with it: either a guard refused without saying so, or the file landed somewhere other than deploy/.env.'
  }
  # Read the file back: the placeholders are what makes an installation start and then refuse every write.
  $placeholders = @(Select-String -LiteralPath $envFile -Pattern '^[A-Z0-9_]+=.*GENERATE_ME')
  if ($placeholders.Count -gt 0) {
    Fail 4 'no GENERATE_ME placeholder left in deploy/.env' ($placeholders.Count.ToString() + ' line(s) still hold one') 'Delete deploy/.env and run this again; a placeholder secret is an installation that starts and then fails on every write.'
  }
  Say '  deploy/.env written, no placeholder left'
  if ($script:Mode -eq 'clinic') {
    Write-State @{ key_media = $env:AGE_KEY_OUT; backup_target = $env:BACKUP_TARGET_DIR }
  }
}

# ---- 4. the clinic's name in the hosts file ------------------------------------------------------------------

Head 4 'The clinic''s name resolves on this machine'
Expect ("a line naming " + $Name + " in the hosts file, so the browser reaches this machine by name - the API refuses a loopback address.")

$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
Say ("  hosts file: " + $hostsPath)
$hostsLines = @(Get-Content -LiteralPath $hostsPath -ErrorAction SilentlyContinue)
$pattern = '^\s*[0-9a-fA-F:\.]+\s+' + [regex]::Escape($Name) + '(\s|$)'
$present = $false
foreach ($line in $hostsLines) {
  if ($line -match $pattern) { $present = $true; break }
}
if ($present) {
  Say ("  " + $Name + " is already in the hosts file; nothing to add")
}
else {
  $backup = Join-Path $script:LogDir ('hosts-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
  Copy-Item -LiteralPath $hostsPath -Destination $backup -Force
  Say ("  adding one line to the hosts file. The original is copied to: " + $backup)
  Say ("      " + "127.0.0.1 " + $Name)
  Add-Content -LiteralPath $hostsPath -Value '' -Encoding ASCII
  Add-Content -LiteralPath $hostsPath -Value ('# clinic installation ' + (Get-Date -Format 'yyyy-MM-dd') + ' - added by deploy\windows\install-clinic.ps1') -Encoding ASCII
  Add-Content -LiteralPath $hostsPath -Value ('127.0.0.1 ' + $Name) -Encoding ASCII
  # Read it back: a write that is only announced is how a hosts file ends up unchanged with a green installer.
  $reread = @(Get-Content -LiteralPath $hostsPath)
  $found = $false
  foreach ($line in $reread) { if ($line -match $pattern) { $found = $true; break } }
  if (-not $found) {
    Fail 4 ("the line 127.0.0.1 " + $Name + " in " + $hostsPath) 'the file was written and the line is not in it' ('Add it by hand in Notepad run as Administrator, then run this again. The original is at ' + $backup)
  }
  Say ("  to undo this later: delete the two lines starting with '# clinic installation' and '127.0.0.1 " + $Name + "' from " + $hostsPath + ", or restore " + $backup)
}

# ---- 5. the stack ---------------------------------------------------------------------------------------------

Head 5 'The stack comes up'
Expect 'the API and the web server run, the migrations apply, and the run stops at the certificate step if the root is not trusted yet.'
Say '  this builds the images from this checkout on every run: the first one takes 5 to 20 minutes (the log is written as it goes), and a'
Say '  later run reuses the build cache and takes seconds - that is what makes running this again the update.'
Cmd ('bash ' + $startScript + ' --' + $script:Mode + ' ' + $Name)

$up = Invoke-Native -Exe $script:Bash -ArgList @('-c', ($startScript + ' --' + $script:Mode + ' ' + $Name)) -WorkDir $script:RepoRoot
$trustPending = $false
if ($up.Code -eq 0) {
  Say '  the stack is up and HTTPS answered'
}
elseif ($up.Output -match 'not trust' -or $up.Output -match 'NOT in this machine') {
  $trustPending = $true
  Say '  the stack is up; the run stopped at the certificate step, which is the next step here'
}
else {
  $tail = ($up.Output -split "`n" | Select-Object -Last 25) -join "`n"
  Fail 5 'the stack comes up and start.sh reaches its certificate step' ('exit code ' + $up.Code) ('Read the last lines above. The step number in start.sh''s own output (1/6 to 6/6) says which part failed. The log has everything: ' + $script:LogFile + "`n" + $tail)
}

# ---- 6. the certificate --------------------------------------------------------------------------------------

Head 6 'This machine trusts the clinic''s certificate authority'
Expect 'Caddy''s local root exported, added to the Windows Root store, and the second addstore is a no-op.'

$crt = Join-Path $script:RepoRoot 'clinic-local-ca.crt'
Cmd 'bash deploy/local/trust-root.sh --print-only'
$export = Invoke-Native -Exe $script:Bash -ArgList @('-c', 'deploy/local/trust-root.sh --print-only') -WorkDir $script:RepoRoot
if ($export.Code -ne 0 -or -not (Test-Path -LiteralPath $crt)) {
  Fail 6 'the local root is exported to clinic-local-ca.crt' ('exit code ' + $export.Code + '; file present: ' + (Test-Path -LiteralPath $crt)) 'Caddy creates the root on its first start. Check the web container is running: docker compose -f deploy/compose.yaml --env-file deploy/.env logs web'
}
$size = (Get-Item -LiteralPath $crt).Length
if ($size -lt 100) {
  Fail 6 'clinic-local-ca.crt to be a certificate' ('the file is ' + $size + ' bytes') 'The export wrote something that is not a certificate. Check the web container is running and its /data volume holds the root.'
}
Say ('  exported ' + $crt + ' (' + $size + ' bytes)')

$certutil = Get-Command certutil.exe -ErrorAction SilentlyContinue
if ($null -eq $certutil) {
  Fail 6 'certutil.exe present (it ships with Windows)' 'certutil.exe not found' 'certutil is part of Windows; this looks like a restricted image. Add the root to the Root store by hand and run this again.'
}
Cmd ('certutil -addstore -f Root "' + $crt + '"   (twice: the second run is the idempotency check)')
for ($round = 1; $round -le 2; $round++) {
  $add = Invoke-Native -Exe $certutil.Source -ArgList @('-addstore', '-f', 'Root', $crt)
  if ($add.Code -ne 0) {
    Fail 6 'certutil adds the root to the Root store' ('round ' + $round + ' exited ' + $add.Code) 'The output above is certutil''s own reason. A policy that blocks certificate installation is the usual one; the certificate is at ' + $crt
  }
}
Say '  the root is in the machine''s Root store'

# ---- 7. HTTPS answers -----------------------------------------------------------------------------------------

Head 7 'HTTPS answers, with a certificate this machine trusts'
Expect ('start.sh reaches 6/6, and curl without -k answers https://' + $Name + '/health/ready')
Cmd ('bash ' + $startScript + ' --' + $script:Mode + ' ' + $Name)
$verify = Invoke-Native -Exe $script:Bash -ArgList @('-c', ($startScript + ' --' + $script:Mode + ' ' + $Name)) -WorkDir $script:RepoRoot
if ($verify.Code -ne 0 -or $verify.Output -notmatch '6/6') {
  Fail 7 'start.sh reaches 6/6 - HTTPS answers with a certificate chained to the local root' ('exit code ' + $verify.Code) 'The last lines above name the step that failed. If the certificate is in the store and this still fails, restart the browser and try https://' + $Name + ' by hand.'
}

$curl = Get-Command curl.exe -ErrorAction SilentlyContinue
if ($null -eq $curl) {
  Say '  curl.exe is not on this machine (Windows 10 1803 and newer ship it); skipping the host-side check - start.sh proved it from inside the container'
}
else {
  # 079 (#545): `--ssl-no-revoke` switches off the revocation check and nothing else, so a root this machine does not trust still fails here - with 60
  # rather than 35. Without it, an offline clinic's own installation refused at this step because Schannel could not reach a CRL, and the failure was
  # reported as an untrusted certificate, which sends the operator into the trust step for a fault that is not there.
  $healthArgv = @(Get-HealthCheckArgv -Url ('https://' + $Name + '/health/ready'))
  Cmd ('curl.exe ' + ($healthArgv -join ' '))
  $health = Invoke-Native -Exe $curl.Source -ArgList $healthArgv
  if ($health.Code -ne 0) {
    Fail 7 ('https://' + $Name + '/health/ready answers without -k') (Get-HealthCheckFailure -ExitCode $health.Code -Output $health.Output) ('The sentence above says which of the two this is, and they lead to different places. A chain this machine does not trust: open https://' + $Name + ' in Edge - if it loads without a warning the browser is fine and this check is the thing to report; Firefox keeps its own store. A TLS exchange that did not complete: the gateway''s own log is the next place to look.')
  }
  Say ('  ' + $health.Output.Trim())
}

# ---- 8. the first clinic ---------------------------------------------------------------------------------------

Head 8 'The clinic and its Owner'
Expect 'the clinic''s names, the Owner''s e-mail and a password, and the names reaching the container unchanged.'

$state = Read-State
$bootstrapped = $false
if ($null -ne $state -and $null -ne $state.PSObject.Properties['bootstrapped'] -and $state.bootstrapped -eq $true) {
  $bootstrapped = $true
}

# A demo has a name it can be given by pressing Enter; a clinic installation is the real one, and its name and its Owner's address are
# required. The same four questions either way.
$ownerEmail = 'owner@demo.clinic.test'
$orgName = 'Demo Clinic'
$orgNameAr = ''
if ($script:Mode -eq 'clinic') {
  $ownerEmail = ''
  $orgName = ''
}
if ($null -ne $state) {
  if ($null -ne $state.PSObject.Properties['owner_email'] -and $state.owner_email -ne '') { $ownerEmail = $state.owner_email }
  if ($null -ne $state.PSObject.Properties['org_name'] -and $state.org_name -ne '') { $orgName = $state.org_name }
  if ($null -ne $state.PSObject.Properties['org_name_ar'] -and $state.org_name_ar -ne '') { $orgNameAr = $state.org_name_ar }
}

if ($bootstrapped) {
  Say ('  a clinic and its Owner already exist (recorded ' + $state.installed_at + '); nothing to create')
  Say ('  ' + $orgName + ' - sign in at https://' + $Name + ' as ' + $ownerEmail)
}
else {
  Say '  Answer four questions. Enter keeps the value in brackets.'
  $orgName = Ask -Question 'clinic name in English' -Default $orgName -Required
  $orgNameAr = Ask -Question 'clinic name in Arabic, if it has one' -Default $orgNameAr
  if ($orgNameAr -ne '') {
    Say '  (if the console shows boxes instead of Arabic letters, the characters are still right - the check below proves it)'
  }
  $ownerEmail = Ask -Question 'Owner e-mail' -Default $ownerEmail -Required
  while ($ownerEmail -notmatch '@' -or $ownerEmail -notmatch '\.') {
    Say '  that is not an e-mail address: it needs a name, an @ and a domain.'
    $ownerEmail = Ask -Question 'Owner e-mail' -Default ''
  }
  Say ('  country: ' + $Country + ' - the time zone and the currency come from it unless -Timezone or -Currency is given')
  Say '  the password is typed here, never on a command line, and never written to the log'

  $composeArgs = @('-f', (Join-Path $script:RepoRoot 'deploy\compose.yaml'))
  if ($script:Mode -eq 'clinic') { $composeArgs += @('-f', (Join-Path $script:RepoRoot 'deploy\compose.local.yaml')) }
  $composeArgs += @('--profile', 'local-services', '--env-file', (Join-Path $script:RepoRoot 'deploy\.env'))

  # The names travel in a file, not on a command line: a command line crosses the console code page, the Docker CLI and `docker compose exec`
  # before it reaches the process that writes them down, and one mis-decoded byte is a clinic whose name is unreadable in the app.
  $argsFile = Join-Path $env:TEMP ('clinic-bootstrap-' + [guid]::NewGuid().ToString('N') + '.json')
  $arguments = [ordered]@{
    orgName = $orgName
    ownerEmail = $ownerEmail
    country = $Country
    branchName = 'Main'
    ownerIsProvider = $true
  }
  if ($orgNameAr -ne '') { $arguments['orgNameAr'] = $orgNameAr }
  if ($Currency -ne '') { $arguments['currency'] = $Currency }
  if ($Timezone -ne '') { $arguments['timezone'] = $Timezone }
  $argumentsJson = $arguments | ConvertTo-Json
  # UTF-8 without a byte order mark: the process that reads it parses JSON, and a BOM is a parse error it would report as a bad file.
  [System.IO.File]::WriteAllText($argsFile, $argumentsJson, (New-Object System.Text.UTF8Encoding($false)))

  $created = $false
  try {
    Cmd 'docker compose ... cp <arguments file> api:/tmp/bootstrap-args.json'
    $copy = Invoke-Native -Exe $script:Docker -ArgList (@('compose') + $composeArgs + @('cp', $argsFile, 'api:/tmp/bootstrap-args.json')) -WorkDir $script:RepoRoot
    if ($copy.Code -ne 0) {
      Fail 8 'the arguments file reaches the api container' ('docker compose cp exited ' + $copy.Code) 'The api container must be running: it is the same container that answered /health/ready.'
    }

    # What arrived, before anything is written: the two names as UTF-8 hex, which is ASCII and therefore the same string in every code page.
    Cmd 'docker compose ... exec -T -e BOOTSTRAP_ARGS_FILE=... api node dist/cli/bootstrap.js --check-args'
    $check = Invoke-Native -Exe $script:Docker -ArgList (@('compose') + $composeArgs + @('exec', '-T', '-e', 'BOOTSTRAP_ARGS_FILE=/tmp/bootstrap-args.json', 'api', 'node', 'dist/cli/bootstrap.js', '--check-args')) -WorkDir $script:RepoRoot
    if ($check.Code -ne 0) {
      Fail 8 'bootstrap --check-args answers with what it parsed' ('exit code ' + $check.Code) 'The container could not read the arguments file. The lines above are its reason.'
    }
    $jsonLine = ($check.Output -split "`n" | Where-Object { $_.Trim().StartsWith('{') } | Select-Object -First 1)
    if ($null -eq $jsonLine) {
      Fail 8 'bootstrap --check-args to print one JSON line' 'no JSON in its output' 'The output above is what it printed instead. Send the log with it.'
    }
    $parsed = $jsonLine.Trim() | ConvertFrom-Json
    $mismatch = @()
    if ($parsed.orgNameHex -ne (Get-Utf8Hex $orgName)) { $mismatch += ('the English name (typed ' + (Get-Utf8Hex $orgName) + ', arrived ' + $parsed.orgNameHex + ')') }
    if ($parsed.orgNameArHex -ne (Get-Utf8Hex $orgNameAr)) { $mismatch += ('the Arabic name (typed ' + (Get-Utf8Hex $orgNameAr) + ', arrived ' + $parsed.orgNameArHex + ')') }
    if ($parsed.ownerEmail -ne $ownerEmail.ToLowerInvariant()) { $mismatch += ('the Owner e-mail (typed ' + $ownerEmail + ', arrived ' + $parsed.ownerEmail + ')') }
    if ($mismatch.Count -gt 0) {
      Fail 8 'the names that reached the container to be the ones you typed' ($mismatch -join '; ') 'The installer will not create a clinic under a name you did not type. Send the log: the two hex strings are the whole diagnosis.'
    }
    Say '  the names reached the container byte for byte'
    Say ('  country ' + $parsed.country + ', time zone ' + $parsed.timezone + ', currency ' + $parsed.currency)

    for ($attempt = 1; $attempt -le 3; $attempt++) {
      $secure = Read-Host -AsSecureString ('  password for ' + $ownerEmail + ' (8+ characters, upper, lower and a digit)')
      $again = Read-Host -AsSecureString '  the same password again'
      $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
      $plainAgain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($again))
      if ($plain -ne $plainAgain) {
        Say '  the two passwords are different; asking again'
        $plain = ''
        $plainAgain = ''
        continue
      }
      $passwordFile = Join-Path $env:TEMP ('clinic-owner-' + [guid]::NewGuid().ToString('N') + '.txt')
      # UTF-8 without a byte order mark: the CLI reads this file as utf8 and trims it, so a BOM would become the first character of the
      # password and the Owner would be unable to sign in with what they typed.
      [System.IO.File]::WriteAllText($passwordFile, $plain, (New-Object System.Text.UTF8Encoding($false)))
      $plain = ''
      $plainAgain = ''
      try {
        Cmd 'docker compose ... cp <password file> api:/tmp/owner-password'
        $copyPassword = Invoke-Native -Exe $script:Docker -ArgList (@('compose') + $composeArgs + @('cp', $passwordFile, 'api:/tmp/owner-password')) -WorkDir $script:RepoRoot
        if ($copyPassword.Code -ne 0) {
          Fail 8 'the password file reaches the api container' ('docker compose cp exited ' + $copyPassword.Code) 'The api container must be running: this is the same container that answered /health/ready.'
        }
        Cmd 'docker compose ... exec -e BOOTSTRAP_ARGS_FILE=... -e OWNER_PASSWORD_FILE=... api node dist/cli/bootstrap.js'
        $result = Invoke-Native -Exe $script:Docker -ArgList (@('compose') + $composeArgs + @(
          'exec', '-T', '-e', 'BOOTSTRAP_ARGS_FILE=/tmp/bootstrap-args.json', '-e', 'OWNER_PASSWORD_FILE=/tmp/owner-password', 'api',
          'node', 'dist/cli/bootstrap.js'
        )) -WorkDir $script:RepoRoot
        if ($result.Output -match 'bootstrap complete') {
          $created = $true
        }
        elseif ($result.Output -match 'already has an active Owner') {
          Say '  this installation already has a clinic and an Owner; nothing to create'
          $created = $true
        }
        else {
          Say '  the clinic was not created. The line above starting with "bootstrap refused:" is the reason - a password that is too weak or'
          Say '  too well known is the usual one. Asking again.'
        }
      }
      finally {
        Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
        Invoke-Native -Exe $script:Docker -ArgList (@('compose') + $composeArgs + @('exec', '-T', 'api', 'rm', '-f', '/tmp/owner-password')) | Out-Null
      }
      if ($created) { break }
    }
    if (-not $created) {
      Fail 8 'a clinic and its Owner created' 'three attempts, none accepted' 'The refusal line above says why. Run this script again when you have a password that fits, or create the clinic by hand: docs/operations/first-day-setup.md'
    }
  }
  finally {
    Remove-Item -LiteralPath $argsFile -Force -ErrorAction SilentlyContinue
    Invoke-Native -Exe $script:Docker -ArgList (@('compose') + $composeArgs + @('exec', '-T', 'api', 'rm', '-f', '/tmp/bootstrap-args.json')) | Out-Null
  }

  Write-State @{
    installed_at = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    mode = $script:Mode
    name = $Name
    org_name = $orgName
    org_name_ar = $orgNameAr
    owner_email = $ownerEmail
    country = $Country
    bootstrapped = $true
    log_path = $script:LogFile
  }
  Say '  the clinic is created, and its Owner can sign in'
}

# ---- 9. coming back after a reboot --------------------------------------------------------------------------

Head 9 'The clinic comes back after a reboot'
Expect 'a scheduled task that starts the stack when this user signs in, waits for /health/ready, and writes a log if it does not.'

$taskName = 'Clinic System - start'
$bootScript = Join-Path $script:RepoRoot 'deploy\windows\start-clinic.ps1'
if (-not (Test-Path -LiteralPath $bootScript)) {
  Fail 9 'deploy\windows\start-clinic.ps1 to exist' ($bootScript + ' is missing') 'The repository checkout is incomplete: pull it again.'
}
$user = $env:USERDOMAIN + '\' + $env:USERNAME
Cmd ('Register-ScheduledTask -TaskName "' + $taskName + '" -Trigger (AtLogOn ' + $user + ') -RunLevel Highest')
try {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $bootScript + '"')
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
  $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  # -Force: registering again replaces the task instead of failing, which is what a second run of this installer must do.
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Starts the clinic stack and waits for /health/ready. Installed by deploy\windows\install-clinic.ps1.' -Force -ErrorAction Stop | Out-Null
}
catch {
  Fail 9 'the scheduled task to be registered' ($_.Exception.Message) 'Registering a task needs Administrator, which this window is. If a policy blocks it, the clinic still starts by hand: powershell -ExecutionPolicy Bypass -File deploy\windows\start-clinic.ps1'
}
# Read it back: a registration that is only announced is the same defect as a hosts line that is only announced.
$registered = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($null -eq $registered) {
  Fail 9 ('the task "' + $taskName + '" to exist after registering it') 'Get-ScheduledTask does not list it' 'Send the log: the registration reported success and the task is not there.'
}
Say ('  task: ' + $registered.TaskName + ' (' + $registered.State + '), at sign-in of ' + $user)
Say '  Docker Desktop needs a signed-in user: on a machine nobody signs in to, turn on automatic sign-in for this account, or the clinic'
Say '  waits at the login screen. There is no Windows service mode for Linux containers, and this installer will not pretend otherwise.'

# ---- 10. the installation record ------------------------------------------------------------------------------

Head 10 'The installation record, what is running, and what is not'

$recordFile = Join-Path $env:ProgramData 'ClinicInstaller\installation-record.md'
$stateNow = Read-State
$ownerNow = $ownerEmail
$orgNow = $orgName
$orgNowAr = $orgNameAr
$keyNow = ''
$targetNow = ''
if ($null -ne $stateNow) {
  if ($null -ne $stateNow.PSObject.Properties['owner_email']) { $ownerNow = $stateNow.owner_email }
  if ($null -ne $stateNow.PSObject.Properties['org_name'] -and $stateNow.org_name -ne '') { $orgNow = $stateNow.org_name }
  if ($null -ne $stateNow.PSObject.Properties['org_name_ar'] -and $stateNow.org_name_ar -ne '') { $orgNowAr = $stateNow.org_name_ar }
  if ($null -ne $stateNow.PSObject.Properties['key_media']) { $keyNow = $stateNow.key_media }
  if ($null -ne $stateNow.PSObject.Properties['backup_target']) { $targetNow = $stateNow.backup_target }
}
if ($targetNow -eq '') { $targetNow = Get-EnvValue -File (Join-Path $script:RepoRoot 'deploy\.env') -Key 'BACKUP_TARGET_DIR' }

# Which PostgreSQL this installation runs, read out of the compose file it installs from rather than remembered. A support call that has to guess the
# server major guesses wrong, and the guess matters: a data volume written by 15 cannot be opened by 16, so the answer is the difference between a
# one-line fix and a Postgres error nobody can read.
$postgresNow = 'not read from deploy\compose.yaml'
$composePath = Join-Path $script:RepoRoot 'deploy\compose.yaml'
if (Test-Path -LiteralPath $composePath) {
  $composeText = [System.IO.File]::ReadAllText($composePath)
  if ($composeText -match 'postgres:(\d+(?:\.\d+)?)-alpine') { $postgresNow = 'PostgreSQL ' + $Matches[1] + ' (postgres:' + $Matches[1] + '-alpine)' }
}

$record = @()
$record += '# This installation'
$record += ''
$record += ('Written by deploy\windows\install-clinic.ps1 on ' + (Get-Date -Format 'yyyy-MM-dd HH:mm') + '. Running the installer again updates this file; do not edit it by hand.')
$record += ''
$record += '## What is here'
$record += ''
$record += ('- Clinic: ' + $orgNow)
if ($orgNowAr -ne '') { $record += ('- Clinic, in Arabic: ' + $orgNowAr) }
$record += ('- Address: https://' + $Name)
$record += ('- Owner sign-in: ' + $ownerNow)
$record += ('- Installation kind: ' + $script:Mode + $(if ($script:Mode -eq 'demo') { ' (no backups)' } else { ' (backups encrypted to the key below)' }))
$record += ('- Version installed: ' + $script:Version)
$record += ('- Database: ' + $postgresNow)
$record += ('- The installation''s files: deploy\.env (its secrets, never committed), deploy\secrets\platform-master-key.json')
$record += ''
$record += '## The machine'
$record += ''
$record += ('- ' + $caption + ' ' + $os.Major + '.' + $os.Minor + '.' + $os.Build + ', ' + $ramGb + ' GB memory')
$record += ('- Docker engine ' + $info.Output.Trim())
$record += ('- Git Bash: ' + $script:Bash)
$record += ''
$record += '## Backups'
$record += ''
if ($script:Mode -eq 'demo') {
  $record += '- **None.** This is a demo installation: no backup key, no backup disk, and the backup service is not running.'
  $record += '- A clinic installation is the one with backups: install with -Clinic, a USB stick for the key and a second disk for the target.'
}
else {
  $record += ('- The backup key is on: ' + $keyNow + ' - the only copy that opens the backups. Keep a second copy, somewhere else.')
  $record += ('- The backup target is: ' + $targetNow)
  $record += '- Prove a key opens the newest backup with deploy\backup\check-key.sh before you need it (docs/operations/local-backup-keys.md).'
}
$record += ''
$record += '## Coming back after a reboot'
$record += ''
$record += ('- Scheduled task "' + $taskName + '": runs when ' + $user + ' signs in, starts Docker Desktop if it is not running, starts the')
$record += '  stack, and waits for /health/ready (up to 10 minutes). Its log is in this folder, named boot-<date>.log.'
$record += '- Docker Desktop has no Windows service mode for Linux containers, so the machine must sign this user in. For a clinic nobody sits'
$record += '  at, turn on automatic sign-in for this account.'
$record += '- To start it by hand: powershell -ExecutionPolicy Bypass -File deploy\windows\start-clinic.ps1'
$record += ''
$record += '## Updates'
$record += ''
$record += '- **Manual.** There is no auto-update. Pull the newer version and run deploy\\windows\\install-clinic.ps1 again: it rebuilds the images'
$record += '  from that checkout, restarts the containers, applies the migrations, and keeps deploy\\.env, the database and the'
$record += '  documents, and creates nothing twice.'
$record += ''
$record += '## Undoing the hosts line'
$record += ''
$record += ('- The installer added a comment line starting with "# clinic installation" and the line "127.0.0.1 ' + $Name + '" to')
$record += '  C:\Windows\System32\drivers\etc\hosts. Delete both, or restore the hosts-backup-<date>.txt file from this folder.'
$record += ''
$record += '## A replacement machine'
$record += ''
$record += '1. Windows, Docker Desktop (WSL2 backend) and Git for Windows, as on this one.'
$record += '2. Clone the repository and check out the version named above.'
$record += '3. Copy deploy\.env and deploy\secrets\ from this machine, or restore the most recent backup.'
$record += '4. Run deploy\windows\install-clinic.ps1 - it recognises the existing installation and touches no secret.'
$record += '5. Restore the database and the documents: docs/operations/backup-restore.md.'
if ($script:Mode -eq 'clinic') {
  $record += ''
  $record += 'The backup key is the only thing that opens those backups. Without it the dumps are unreadable, whatever else survives.'
}
$record += ''
$record += '## If something goes wrong'
$record += ''
$record += '- This folder holds every log: install-<date>.log (this installer, with the step that failed) and boot-<date>.log (the start-up).'
$record += '- The run sheet for the same installation by hand: deploy\local\README.md'
$record += ''

$recordDir = Split-Path -Parent $recordFile
if (-not (Test-Path -LiteralPath $recordDir)) { New-Item -ItemType Directory -Path $recordDir -Force | Out-Null }
[System.IO.File]::WriteAllText($recordFile, ($record -join "`r`n") + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
if (-not (Test-Path -LiteralPath $recordFile)) {
  Fail 10 'the installation record to be written' ($recordFile + ' is not there') 'Send the log: the folder may not be writable by this account.'
}
Say ('  the installation record: ' + $recordFile)

Say ''
Say ('  The clinic:      https://' + $Name)
Say ('  Sign in as:      ' + $ownerNow)
Say ('  Start-up task:   ' + $taskName + ' (at sign-in of ' + $user + ')')
Say ('  Record:          ' + $recordFile)
Say ('  Log:             ' + $script:LogFile)
Say ''
Say '  To stop it:      docker compose -f deploy\compose.yaml --profile local-services --env-file deploy\.env stop'
Say '  To start again:  powershell -ExecutionPolicy Bypass -File deploy\windows\install-clinic.ps1'
Say ''
if ($script:Mode -eq 'demo') {
  Say '  This is a DEMO installation: there are no backups. No key, no backup disk, and the backup service is not running. A clinic'
  Say '  installation refuses to run without a key on removable media and a backup disk; when you have them, install with -Clinic.'
}
else {
  Say '  This is a clinic installation: backups are encrypted to the key on your USB stick. Keep two copies in two places - the key that'
  Say '  opens the backups must not live on this machine.'
}
Say '  Not done in this version: the installer is not signed (Windows will warn about an unknown publisher), there is no auto-update, and'
Say '  the installer text does not yet cover a per-customer domain.'
Say ''
Say ('  If something goes wrong, send this file: ' + $script:LogFile)
Say ''
exit 0
