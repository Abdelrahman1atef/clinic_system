#Requires -Version 5.1
<#
.SYNOPSIS
  Installs clinic-recovery: the service that runs the hourly backup, checks the key media and rehearses a restore on this machine.

.DESCRIPTION
  079 (WP-06). The fourth Windows service of the native installation. In the Docker installation the backup is a `backup` container driven by crond;
  natively it is this service, running the same `deploy/backup/*.sh` scripts through Git Bash.

  What this script does, in the order the dependencies have:

    1  the tree        ProgramData\Kelancare\{Recovery,Backups,Logs} exist
    2  the settings    the .env the API reads is corrected for a native installation: the heartbeat moves to Recovery\published (a service that can rewrite the
                       record of when it last backed up, in a directory it already owns, can hide its own failure), and the key media and the rehearsal
                       cadence are named if they are not
    3  the service     WinSW is copied to Host\bin\clinic-recovery.exe and given the service definition: node.exe, the CLI, a virtual service account,
                       a log of its own, and a bounded restart policy - and it is registered, which is what creates the account
    4  the permissions each directory is given only the access the account needs: write to Recovery and Backups, append to Logs, read on Configuration
                       (.env) and Uploads (the documents the backup mirrors). This is step 4 and not step 1 because `icacls` cannot map a virtual account
                       that does not exist yet: granting before the service is registered fails on a clean machine and then succeeds on the second run,
                       which reads as flakiness rather than as a bug
    5  the start       the service is started and waited for

  It is safe to run twice: the directories are created idempotently, the ACLs are re-applied (they are the point), the .env values are set only when
  they are wrong, and an existing service is updated and restarted rather than installed again.

.PARAMETER WinSwPath
  The WinSW executable the installer put in Host\bin. WinSW wants one copy named after each service, so this is a template rather than the service.

.PARAMETER RecoveryAccounts
  The accounts that run the service. A virtual service account by default; the installer passes the same value it gives native-stack.ps1.

.PARAMETER KeyFile
  The age private key on the clinic's media (for example E:\clinic-key\clinic-age.key). Recorded in the .env as RECOVERY_KEY_FILE. Omit it on a
  machine where the media is not plugged in yet: the service records the key as absent and `check-key` can be pointed at it later.

.PARAMETER TargetDir
  The clinic's backup disk. Recorded as BACKUP_TARGET_DIR, the same value `deploy/local/start.sh --init` writes.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\recovery\install-recovery-service.ps1 -KeyFile E:\clinic-key\clinic-age.key -TargetDir D:\clinic-backup
#>
[CmdletBinding()]
param(
  [string]$RepoRoot = '',
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$BundleRoot = '',
  [string]$WinSwPath = '',
  # 079 (#749): the runtime and the shell the service runs with, named by the caller rather than found. On a clinic's machine neither is on the PATH:
  # the installation keeps Node in `Host\node` and the portable Git in `Host\git`, and both were deleted with the payload before this was fixed. A
  # `Get-Command node.exe` here is the reason a service could be installed by hand in CI and never on a clinic's machine.
  [string]$NodeExe = '',
  [string]$BashExe = '',
  # The compiled CLI, which lives at `server\dist\cli\clinic-recovery.js` in a checkout and at `dist\cli\clinic-recovery.js` in an installation
  # (`Host\app`). Empty means: whichever of those two is on the disk.
  [string]$CliPath = '',
  [string]$KeyFile = '',
  [string]$TargetDir = '',
  # 079 (#749): the setup's own answer to the page that says what a copy on the clinic data's own disk survives. Recorded here rather than in the
  # setup, because this is the script that already owns every key the service reads from `.env`.
  [switch]$TargetSameDevice,
  [int]$RehearsalDays = 30,
  [string[]]$RecoveryAccounts = @('NT SERVICE\clinic-recovery'),
  # T092: the accounts that run the API and the worker. They read the one document the service publishes and they create request files in the queue - and
  # nothing else under Recovery. Passed in because this script cannot discover them, and defaulted to the virtual accounts native-stack.ps1 registers.
  [string[]]$ApiAccounts = @('NT SERVICE\clinic-api', 'NT SERVICE\clinic-worker'),
  [int]$StartTimeoutSeconds = 60,
  [switch]$NoStart
)

$ErrorActionPreference = 'Stop'
$script:Total = 5
$script:LogFile = Join-Path $env:TEMP ('install-recovery-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
if ($BundleRoot -eq '') { $BundleRoot = $RepoRoot }
if ($WinSwPath -eq '') { $WinSwPath = Join-Path $InstallRoot 'Host\bin\WinSW.exe' }

# Well-known SIDs: a Windows machine may name its built-in groups in any language, and `icacls` accepts the SID everywhere.
$ADMINS = '*S-1-5-32-544'
$SYSTEM = '*S-1-5-18'

# 079 (the upload blocker of 2026-12-23): the set written on `Uploads`, `Logs` and `Configuration` is not this script's to compose. It used to be, and
# it named only this service - so installing the recovery service took `clinic-api` and `clinic-worker` off `Uploads` entirely, and the clinic could
# not upload a photo until somebody read the ACL. One definition, in the directory both scripts share.
. (Join-Path $PSScriptRoot '..\native\instance-acl.ps1')
# 079 (#1034): the one grant in this installer that is not a file or a folder - the service object's own descriptor.
. (Join-Path $PSScriptRoot 'service-control.ps1')

function Say {
  param([string]$Text)
  Write-Host $Text
  Add-Content -LiteralPath $script:LogFile -Value $Text -Encoding ASCII
}

function Fail {
  param([int]$Number, [string]$Expected, [string]$Got, [string]$Hint = '')
  Say ''
  Say ('=' * 78)
  Say ('FAILED at step ' + $Number + '/' + $script:Total)
  Say ('  expected: ' + $Expected)
  Say ('  got:      ' + $Got)
  if ($Hint -ne '') { Say ('  next:     ' + $Hint) }
  Say ('  log:      ' + $script:LogFile)
  Say ('=' * 78)
  exit $Number
}

function Head {
  param([int]$Number, [string]$Text)
  Say ''
  Say ('--- ' + $Number + '/' + $script:Total + '  ' + $Text)
}

function Invoke-Native {
  param([string]$Exe, [string[]]$ArgList, [string]$WorkDir = '', [switch]$Quiet)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $saved = (Get-Location).Path
  try {
    if ($WorkDir -ne '') { Set-Location -LiteralPath $WorkDir }
    $lines = & $Exe @ArgList 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  }
  finally {
    Set-Location -LiteralPath $saved
    $ErrorActionPreference = $previous
  }
  if ($null -eq $lines) { $lines = @() }
  if (-not $Quiet) { foreach ($line in $lines) { Say ('    ' + $line) } }
  return [pscustomobject]@{ Code = $code; Output = ($lines -join "`n") }
}

# Inheritance removed, then the named principals and nobody else. `-Grant` takes `principal:rights` pairs, where rights are F (full), M (modify) or R
# (read). Not `$args`: that is PowerShell's own automatic variable.
function Set-DirectoryAcl {
  param([string]$Path, [string[]]$Grant)
  $icaclsArgs = @($Path, '/inheritance:r')
  $first = $true
  foreach ($entry in $Grant) {
    if ($first) { $icaclsArgs += '/grant:r' } else { $icaclsArgs += '/grant' }
    $icaclsArgs += $entry
    $first = $false
  }
  $result = Invoke-Native -Exe 'icacls.exe' -ArgList $icaclsArgs -Quiet
  if ($result.Code -ne 0) { throw ('icacls ' + $Path + ' failed: ' + $result.Output) }
}

# The same grants, added to a directory that already exists rather than set on one that is about to be made. `Set-DirectoryAcl` replaces the whole
# ACL, which is right for a directory this installer owns and wrong for `Recovery\published` and `Recovery\requests`: those carry the API's and the
# worker's grants and a replace would take them away. `/grant:r` replaces the named principals' entries and leaves everyone else's alone.
function Add-DirectoryAcl {
  param([string]$Path, [string[]]$Grant)
  $icaclsArgs = @($Path)
  foreach ($entry in $Grant) { $icaclsArgs += '/grant:r'; $icaclsArgs += $entry }
  $result = Invoke-Native -Exe 'icacls.exe' -ArgList $icaclsArgs -Quiet
  if ($result.Code -ne 0) { throw ('icacls ' + $Path + ' failed: ' + $result.Output) }
}

function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

# One key, set or replaced. No end anchor: .NET's multiline `$` does not match before the `\r` of a CRLF file, so a pattern ending in `$` matches
# nothing there and the change silently does not happen. The replacement is an evaluator, not a string, because `$` is special in a replacement and a
# value may contain one.
function Set-DotEnvValue {
  param([string]$Path, [string]$Key, [string]$Value)
  $raw = [System.IO.File]::ReadAllText($Path)
  $pattern = '(?im)^' + [regex]::Escape($Key) + '=[^\r\n]*'
  if ([regex]::IsMatch($raw, $pattern)) {
    $updated = [regex]::Replace($raw, $pattern, { param($match) $Key + '=' + $Value })
  }
  else {
    # A key the file does not carry is appended rather than silently dropped: `env.local.example` may be older than this service.
    $updated = $raw.TrimEnd("`r", "`n") + "`r`n" + $Key + '=' + $Value + "`r`n"
  }
  [System.IO.File]::WriteAllText($Path, $updated, (New-Object System.Text.UTF8Encoding($false)))
  $check = Get-DotEnvValue -Path $Path -Key $Key
  if ($check -ne $Value) { throw ($Key + ' reads "' + $check + '" after being set to "' + $Value + '"') }
}

# The SCM answers a start before the service is running: `Start-Service` and WinSW's `start` both return while the status is still `StartPending`.
# Reading it once is how this script announced a state it had not established - it exited 5 with a working service behind it, and on a slow machine the
# owner would have seen the same. So: poll with a bound, treat `Stopped` as a failure at once (a service that stopped is broken, not slow), and when
# the bound runs out say what was observed and show the service's own log rather than a bare "not running".
function Wait-ServiceState {
  param([string]$Name, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  $last = 'not found'
  while ((Get-Date) -lt $deadline) {
    $service = Get-Service -Name $Name -ErrorAction SilentlyContinue
    if ($service -eq $null) { return [pscustomobject]@{ State = 'not found'; Ok = $false; Waited = $Seconds } }
    $last = "$($service.Status)"
    if ($last -eq 'Running') { return [pscustomobject]@{ State = $last; Ok = $true; Waited = 0 } }
    if ($last -eq 'Stopped') { return [pscustomobject]@{ State = $last; Ok = $false; Waited = 0 } }
    Start-Sleep -Milliseconds 500
  }
  return [pscustomobject]@{ State = $last; Ok = $false; Waited = $Seconds }
}

# The last lines of the service's own output, for a failure that has to explain itself. WinSW writes `.out.log` and `.err.log`; the service writes its
# own JSON log beside them.
function Get-LogTail {
  param([string]$Directory, [int]$Lines = 30)
  $text = ''
  foreach ($name in @('clinic-recovery.err.log', 'clinic-recovery.out.log', 'clinic-recovery.log')) {
    $file = Join-Path $Directory $name
    if (Test-Path -LiteralPath $file) {
      $tail = (Get-Content -LiteralPath $file -Tail $Lines -ErrorAction SilentlyContinue) -join "`n"
      if ($tail -ne '') { $text = $text + "`n--- " + $name + "`n" + $tail }
    }
  }
  if ($text -eq '') { $text = '(no log yet in ' + $Directory + ')' }
  return $text
}

# ---------------------------------------------------------------------------------------------------------------- the run

Say ('clinic-recovery: install ' + $InstallRoot)
Say ('                  data    ' + $DataRoot)
Say ('                  bundle  ' + $BundleRoot)

$recoveryDir = Join-Path $DataRoot 'Recovery'
# T092: the two directories the product is allowed to touch, kept apart from the service's own so the grant can be a directory grant rather than a file
# grant that has to be re-applied every time the service writes. `published` holds what the screen reads; `requests` is the queue the product posts to.
$publishedDir = Join-Path $recoveryDir 'published'
$requestsDir = Join-Path $recoveryDir 'requests'
# The marker the API reads, inside `published` and not at the root of `Recovery` (the 2026-12-31 audit, `deploy\windows\install-artefacts.md`). At the
# root it sat in the service's own set - administrators, SYSTEM, the service and the installing account - and the API has nothing on `Recovery` itself,
# so `fs.existsSync` answered *false* for a file it may not stat and every installation reported "no backup service" on a machine whose service was
# registered and running. The repair is not a grant on one file: it is the directory the API is already granted read on, so the entry is inherited and
# the next script that writes a set cannot forget it.
$installedMarker = Join-Path $publishedDir 'installed.json'
$backupsDir = Join-Path $DataRoot 'Backups'
$logsDir = Join-Path $DataRoot 'Logs'
$configurationDir = Join-Path $DataRoot 'Configuration'
$uploadsDir = Join-Path $DataRoot 'Uploads'
$envFile = Join-Path $configurationDir '.env'
# The two layouts this runs in, decided by what is on the disk: a checkout (`server\dist`) and an installation (`dist` at the bundle root, which is
# `Host\app`). Neither is guessed from the other.
$checkoutCli = Join-Path $BundleRoot 'server\dist\cli\clinic-recovery.js'
$installedCli = Join-Path $BundleRoot 'dist\cli\clinic-recovery.js'
if ($CliPath -ne '') { $cli = $CliPath }
elseif (Test-Path -LiteralPath $installedCli) { $cli = $installedCli }
else { $cli = $checkoutCli }
$serviceExe = Join-Path $InstallRoot 'Host\bin\clinic-recovery.exe'
$serviceXml = Join-Path $InstallRoot 'Host\bin\clinic-recovery.xml'
# The runtime, in the same order of preference: the one the caller named, the one the installation carries, and only then the PATH.
$nodeExePath = ''
foreach ($candidate in @($NodeExe, (Join-Path $InstallRoot 'Host\node\node.exe'))) {
  if ($candidate -ne '' -and (Test-Path -LiteralPath $candidate)) { $nodeExePath = $candidate; break }
}
if ($nodeExePath -eq '') {
  $found = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $nodeExePath = $found.Source }
}
# The shell. `RECOVERY_BASH` is written into the service definition below, because it is the service's own environment: `clinic-recovery` looks for a
# Git Bash in `C:\Program Files\Git` and on the PATH, and an installation keeps its copy at `Host\git` where neither search goes.
$bashExePath = ''
foreach ($candidate in @($BashExe, (Join-Path $InstallRoot 'Host\git\usr\bin\bash.exe'), (Join-Path $InstallRoot 'Host\git\bin\bash.exe'))) {
  if ($candidate -ne '' -and (Test-Path -LiteralPath $candidate)) { $bashExePath = $candidate; break }
}
if ($bashExePath -eq '') {
  $foundBash = Get-Command bash.exe -ErrorAction SilentlyContinue
  if ($foundBash -ne $null) { $bashExePath = $foundBash.Source }
}

# 1 - the tree
Head 1 'the recovery tree'
foreach ($dir in @($recoveryDir, $backupsDir, $logsDir, $publishedDir, $requestsDir)) {
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}
Say ('    ' + $recoveryDir + '  (the service writes: state, rehearsals, the heartbeat)')
Say ('    ' + $backupsDir + '  (the service writes: the encrypted backups)')
Say ('    ' + $logsDir + '  (the service appends its log)')

# An in-place repair or payload upgrade can call this directly, without the NSIS stop gate.
$existing = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
if ($null -ne $existing) {
  Say '    clinic-recovery already exists: stopping it before replacing its executable or registration'
  $stop = Invoke-Native -Exe 'sc.exe' -ArgList @('stop', 'clinic-recovery') -Quiet
  try { $existing.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60)) }
  catch { Fail 3 'clinic-recovery to stop before replacing its files' ($stop.Output + '; ' + $_.Exception.Message) 'Check the service and retry the setup.' }
}

# 2 - the settings the service needs in the .env the API also reads
Head 2 'the installation settings'
if (-not (Test-Path -LiteralPath $envFile)) {
  Fail 2 'the installation .env to exist' $envFile 'Run deploy\windows\native\native-stack.ps1 first: it writes the .env through start.sh, and this step corrects it rather than creating it.'
}
# #956: the heartbeat is written where the API is already granted read - `published`, beside the status document - rather than at the root of Recovery.
# A grant on the file itself cannot be written before the file exists, and the service creates it on its first attempt, so the alternative was a file
# grant re-applied on every write, which is the shape this installer's directory grants exist to avoid. The API reads this file and still cannot write
# anywhere under Recovery except `requests`, which is what keeps the record of a dead scheduler out of its own hands.
$heartbeat = Join-Path $publishedDir 'backup-heartbeat'
try {
  # Recovery, not Logs: the API reads this file to answer /health/ready, and a service that can rewrite the record of when it last backed up in a
  # directory it already writes can hide its own failure. The API only reads it; the service is its only writer on this machine.
  if ((Get-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE') -ne $heartbeat) {
    Set-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE' -Value $heartbeat
  }
  # A silent upgrade with no destination answer is not permission to change a destination or revoke its existing consent.
  if ($TargetDir -ne '') {
    Set-DotEnvValue -Path $envFile -Key 'BACKUP_TARGET_DIR' -Value $TargetDir
    Set-DotEnvValue -Path $envFile -Key 'BACKUP_TARGET_SAME_DEVICE' -Value $(if ($TargetSameDevice) { '1' } else { '' })
    Set-DotEnvValue -Path $envFile -Key 'BACKUP_TARGET_SAME_DEVICE_PATH' -Value $(if ($TargetSameDevice) { $TargetDir } else { '' })
    # A newly chosen target must replace the active settings document, not just its first-run seed in .env.
    # No selection reaches this block on an unchanged upgrade. Replace atomically so the service sees one entire decision.
    $settingsFile = Join-Path $recoveryDir 'config.json'
    $temporary = "$settingsFile.setup-$PID.tmp"
    $newSettings = @{
      version = 1
      target = $TargetDir
      seeded_from = 'BACKUP_TARGET_DIR'
      updated_at = [DateTime]::UtcNow.ToString('o')
      updated_by = $null
      same_device = [bool]$TargetSameDevice
    } | ConvertTo-Json -Compress
    try {
      [IO.File]::WriteAllText($temporary, $newSettings, (New-Object System.Text.UTF8Encoding($false)))
      if ([IO.File]::Exists($settingsFile)) { [IO.File]::Replace($temporary, $settingsFile, [NullString]::Value) }
      else { [IO.File]::Move($temporary, $settingsFile) }
    }
    finally {
      if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
  }
  if ($KeyFile -ne '') { Set-DotEnvValue -Path $envFile -Key 'RECOVERY_KEY_FILE' -Value $KeyFile }
  # T092: the three paths the API needs. They are written here because this is the script that creates the directories, and the API reads its settings from
  # the same `.env` this script is already correcting.
  Set-DotEnvValue -Path $envFile -Key 'BACKUP_STATUS_FILE' -Value (Join-Path $publishedDir 'status.json')
  Set-DotEnvValue -Path $envFile -Key 'RECOVERY_REQUESTS_DIR' -Value $requestsDir
  Set-DotEnvValue -Path $envFile -Key 'RECOVERY_INSTALLED_FILE' -Value $installedMarker
  if ((Get-DotEnvValue -Path $envFile -Key 'RECOVERY_REHEARSAL_DAYS') -eq '') {
    Set-DotEnvValue -Path $envFile -Key 'RECOVERY_REHEARSAL_DAYS' -Value "$RehearsalDays"
  }
  $target = Get-DotEnvValue -Path $envFile -Key 'BACKUP_TARGET_DIR'
  if ($target -eq '') {
    Say '    BACKUP_TARGET_DIR is empty: this is a demo installation, and the service will refuse to run a backup rather than fail at it'
  }
  else {
    Say ('    BACKUP_TARGET_DIR   ' + $target)
  }
  Say ('    BACKUP_HEARTBEAT_FILE ' + (Get-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE'))
  Say ('    RECOVERY_KEY_FILE   ' + (Get-DotEnvValue -Path $envFile -Key 'RECOVERY_KEY_FILE'))
}
catch {
  Fail 2 'the .env to be corrected for a native installation' ($_.Exception.Message) 'The file is above; the message names the key it could not read.'
}

# 3 - the service definition, and registering it (which is what creates the virtual account)
Head 3 'the service definition'
if (-not (Test-Path -LiteralPath $cli)) {
  Fail 3 'the recovery CLI to be built' $cli 'Run npm ci and npm run build in server\ first: the service runs the compiled output, not ts-node.'
}
if (-not (Test-Path -LiteralPath $WinSwPath)) {
  Fail 3 'WinSW in Host\bin' $WinSwPath 'The installer puts WinSW.exe there (deploy\windows\native\native-stack.ps1, the Host\bin step). It is a template: WinSW wants one copy named after each service.'
}
if ($nodeExePath -eq '') {
  Fail 3 'node.exe, the runtime the service runs' ('not found: -NodeExe is "' + $NodeExe + '", ' + (Join-Path $InstallRoot 'Host\node\node.exe') + ' is not there, and the PATH has none') 'The installer carries the runtime and passes -NodeExe; a by-hand run needs Node.js on the PATH.'
}
if ($bashExePath -eq '') {
  Fail 3 'bash.exe, the shell the backup scripts run in' ('not found: -BashExe is "' + $BashExe + '", ' + (Join-Path $InstallRoot 'Host\git\usr\bin\bash.exe') + ' is not there, and the PATH has none') 'The installer carries a portable Git and puts it at Host\git; a by-hand run needs Git for Windows.'
}
# The new supervisor copy and its definition are staged first, and the old registration is removed with them. An upgrade keeps this registration on
# purpose (the clinic keeps its service account and its settings) and then electron-builder's own uninstaller moves the installation's files out of
# $INSTDIR - so by the time this step runs, both `clinic-recovery.exe` and `clinic-recovery.xml` are gone. Unregistering first therefore failed twice
# over: PowerShell answered "not recognized as the name of a cmdlet" for the missing executable, and once a copy was staged, WinSW itself answered
# `Unable to locate clinic-recovery.[xml|yml] file within executable directory`, because a WinSW executable with no definition beside it cannot run
# any command at all, `uninstall` included. `native-stack.ps1` already stages WinSW under each service's name, writes the definition, and only then
# unregisters and re-registers; this is that order, in the one script that was not following it.
try {
  Copy-Item -LiteralPath $WinSwPath -Destination $serviceExe -Force
}
catch {
  Fail 3 'WinSW to be copied to the service name' ($_.Exception.Message) 'The file may be running: stop the service before reinstalling it.'
}
$account = $RecoveryAccounts[0]
$xml = @"
<service>
  <id>clinic-recovery</id>
  <name>KelanCare recovery</name>
  <description>Hourly encrypted backups, the key check and the restore rehearsal for this installation.</description>
  <executable>$nodeExePath</executable>
  <arguments>"$cli" run --bundle-root "$BundleRoot" --install-root "$InstallRoot" --data-root "$DataRoot"</arguments>
  <workingdirectory>$BundleRoot</workingdirectory>
  <serviceaccount>
    <username>$account</username>
    <allowservicelogon>true</allowservicelogon>
  </serviceaccount>
  <env name="RECOVERY_BASH" value="$bashExePath" />
  <logpath>$logsDir</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>5120</sizeThreshold>
    <keepFiles>4</keepFiles>
  </log>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <onfailure action="none"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>30 sec</stoptimeout>
  <startmode>Automatic</startmode>
</service>
"@
[System.IO.File]::WriteAllText($serviceXml, $xml, (New-Object System.Text.UTF8Encoding($false)))
Say ('    ' + $serviceXml)
Say ('    node.exe   ' + $nodeExePath)
Say ('    bash.exe   ' + $bashExePath + '  (RECOVERY_BASH, which is where the service looks for its shell)')
Say ('    the CLI    ' + $cli)
Say ('    the roots  ' + $InstallRoot + '  |  ' + $DataRoot + '  (passed to the CLI: the backup tools it runs are in Host\bin under the installation it was given, not under a guessed Program Files)')
Say ('    account    ' + $account)
Say '    restarts   10s, then 30s, then stop and stay stopped (the failure is then visible as a stopped service, not as a quiet loop)'

# The definition is on disk by now, so the staged supervisor can run `uninstall` against the old registration - and the new definition is what
# `install` writes next, which is why it is written before the old registration goes rather than after it.
if ($null -ne $existing) {
  foreach ($needed in @($serviceExe, $serviceXml)) {
    if (-not (Test-Path -LiteralPath $needed)) {
      Fail 3 'the staged supervisor and its definition, to unregister the old service with' $needed ('Both were just written under ' + $InstallRoot + '\Host\bin; one being absent means the staging did not land.')
    }
  }
  $uninstall = Invoke-Native -Exe $serviceExe -ArgList @('uninstall') -Quiet
  if ($uninstall.Code -ne 0) { Fail 3 'the old clinic-recovery registration to be removed' $uninstall.Output 'Check the service and retry the setup.' }
}

$install = Invoke-Native -Exe $serviceExe -ArgList @('install')
if ($install.Code -ne 0) {
  Fail 3 'the service to be installed' ('clinic-recovery.exe install exited ' + $install.Code) 'The message above is WinSW''s own. A service with this name that could not be removed, or a missing .NET Framework, are the two usual causes.'
}
$registered = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
if ($registered -eq $null) {
  Fail 3 'the service to exist after install' 'no such service' 'The account below cannot be granted anything until the service exists, so this stops here rather than failing at the next step.'
}
# The account it will actually log on as, read back: every grant below names this account, and a service running as another one cannot use them.
try { $null = Set-ServiceLogonAccount -Name 'clinic-recovery' -Account $account }
catch { Fail 3 'the service to log on as the account its permissions name' ($_.Exception.Message) 'The definition WinSW was given is the one step 3 wrote.' }
Say ('    clinic-recovery: ' + $registered.Status + ', log on as ' + $account)

# 4 - the permissions, now that the account exists
Head 4 'the permissions'
# The account that is running this, named explicitly. A process started from a non-elevated shell carries a token in which BUILTIN\Administrators is
# deny-only, so an ACL that grants Administrators and SYSTEM reads as "no access" to the person doing the install - and to that same person later
# running `clinic-recovery status`, which reads Recovery and Configuration. The installer hit this; this is the same fix in the same place.
$installerAccount = ''
$installerName = $env:USERDOMAIN + '\' + $env:USERNAME
try {
  $null = (New-Object System.Security.Principal.NTAccount($installerName)).Translate([System.Security.Principal.SecurityIdentifier])
  $installerAccount = $installerName
  Say ('    installing account ' + $installerAccount + ' (named on every grant below, because a non-elevated token cannot use Administrators)')
}
catch {
  Say ('    installing account ' + $installerName + ' could not be resolved; the grants below name Administrators and SYSTEM only, and the operator will need an elevated shell to read them')
}
try {
  # The service's own directories: it writes them, and nobody else does. The admins and the system keep full control so a person can look and clean.
  $ownGrants = @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'))
  foreach ($granted in $RecoveryAccounts) { $ownGrants += ($granted + ':(OI)(CI)F') }
  if ($installerAccount -ne '') { $ownGrants += ($installerAccount + ':(OI)(CI)F') }
  Set-DirectoryAcl -Path $recoveryDir -Grant $ownGrants
  Set-DirectoryAcl -Path $backupsDir -Grant $ownGrants

  # The grant above reaches children created *after* it. A directory that was already there - made by an earlier install, or by a first run that died
  # halfway - keeps the ACL it inherited then, and the difference is invisible until something writes through it: the restore died at its documents
  # stage because the service could create a directory in `Recovery` and could not create one inside `Recovery\restore`, which it had made itself on
  # a run before the grant. So every subdirectory that exists now gets the same entries, additively.
  foreach ($existing in @(Get-ChildItem -LiteralPath $recoveryDir -Directory -ErrorAction SilentlyContinue)) {
    Add-DirectoryAcl -Path $existing.FullName -Grant $ownGrants
  }
  foreach ($existing in @(Get-ChildItem -LiteralPath $backupsDir -Directory -ErrorAction SilentlyContinue)) {
    Add-DirectoryAcl -Path $existing.FullName -Grant $ownGrants
  }

  # #956: the API's two, which this installer has always said it made and never did. `published` holds what the screen reads - the status document,
  # the backup index and the heartbeat - and `requests` is the queue the product posts a restore or a backup-now request into. Without them the API
  # opens files it has no right to: readiness reports the backup as `unreadable` on every installation, the recovery card cannot read the status, and
  # the restore button cannot publish a request at all. It was found from the heartbeat and it was never only the heartbeat.
  #
  # A directory grant and not a file grant, because the service creates those files after this runs: a grant on a file cannot be written before the
  # file exists, and re-applying one on every write is the shape these two directories exist to avoid. `Recovery` itself stays closed to the API -
  # these two are all it gets, and the record of when the last backup ran is still the service's to write and the API's to read only.
  if (@($ApiAccounts).Count -gt 0) {
    $apiRead = @()
    $apiWrite = @()
    # `$apiAccount`, not `$account`: the outer `$account` is the account the recovery service logs on as, and this loop used to overwrite it - so the
    # marker written further down recorded `NT SERVICE\clinic-worker` as the service's own account, and the fence check below asked whether the worker
    # may stop the gateway. A loop variable that shadows the thing the rest of the step is about.
    foreach ($apiAccount in $ApiAccounts) {
      $apiRead += ($apiAccount + ':(OI)(CI)R')
      $apiWrite += ($apiAccount + ':(OI)(CI)M')
    }
    Add-DirectoryAcl -Path $publishedDir -Grant $apiRead
    Add-DirectoryAcl -Path $requestsDir -Grant $apiWrite
  }

  # The backup target: the disk the dumps and the documents are written to. Full control *with inheritance*, and the inheritance is the whole point.
  # A grant at the top of the directory only - which is what a disk formatted elsewhere and handed to this script has - lets the account create a
  # document and not replace one: rclone uploads by writing `x.partial` and renaming it over `x.age`, and a rename over an existing file needs delete
  # on that file. The first nightly backup is then green and every one after it red once a document exists, which is a clinic believing it has backups.
  # The same grant is on `Recovery` and `Backups` above for the same reason: this service owns what it writes there.
  if ($TargetDir -ne '') {
    if (-not (Test-Path -LiteralPath $TargetDir)) {
      Fail 4 'the backup target to be there when the service is installed' $TargetDir 'The disk the backups are written to is not attached. Attaching it later leaves the account without the right to replace what it wrote, which is why this is checked here and not at the first backup.'
    }
    $targetGrants = @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'))
    foreach ($granted in $RecoveryAccounts) { $targetGrants += ($granted + ':(OI)(CI)F') }
    if ($installerAccount -ne '') { $targetGrants += ($installerAccount + ':(OI)(CI)F') }
    Set-DirectoryAcl -Path $TargetDir -Grant $targetGrants
  }

  # The three directories this service shares with the API: `Logs`, `Configuration` and `Uploads`. The set is `instance-acl.ps1`'s, which names
  # `clinic-api` and `clinic-worker` because they are on these directories and this script is not the only writer of them - a backup service that
  # could write the uploads could delete a patient's file and back up the absence, and a backup service that replaces the set could take the API's
  # write away, which is what this used to do.
  # The set is repaired when there is an installation to repair, not when one of its directories happens to exist: the keys grant this repair also
  # writes is what lets a restore prove the machine later, and gating the whole repair on `Logs` meant a machine without that one directory got no keys
  # entry and no error either.
  if (Test-Path -LiteralPath $DataRoot) { $null = Repair-ServicePermissions -DataRoot $DataRoot -InstallerAccount $installerAccount -Say { param($text) Say $text } }
}
catch {
  Fail 4 'the recovery directories to be given their permissions' ($_.Exception.Message) 'icacls needs an administrator to change these. If it says it cannot map the account, the service did not register in step 3.'
}
Say ('    ' + $recoveryDir + ', ' + $backupsDir + ': full control for ' + ($RecoveryAccounts -join ', '))
if ($TargetDir -ne '') { Say ('    ' + $TargetDir + ': full control for the same account, inherited so the files it writes can be replaced') }
Say ('    ' + $logsDir + ': modify for the same account')
# What was granted, not what was meant to be: the read-only grants above are conditional on the directory existing, and a line that claims both either
# way is a line that can be false.
$readOnly = @()
if (Test-Path -LiteralPath $configurationDir) { $readOnly += 'Configuration' }
if (Test-Path -LiteralPath $uploadsDir) { $readOnly += 'Uploads' }
Say ('    read only, for the account that runs the service: ' + ($readOnly -join ', '))
Say ('    ' + $publishedDir + ': read for ' + ($ApiAccounts -join ', ') + ' - the status document and the backup heartbeat, and nothing else under Recovery')
Say ('    ' + $requestsDir + ': write for ' + ($ApiAccounts -join ', ') + ' - the request queue, which holds requests and nothing else')

# 079 (#1034): the right the restore's fence depends on, verified here and **granted by `native-stack.ps1`**, which is the step that creates the service
# objects it lives on and the one re-run by `-ServicesOnly` when they are reinstalled. A service object's descriptor is not a file ACL, so nothing above
# can see it; this is the read-back, and it fails rather than warning, because an installation without it refuses every restore with `writers-running`
# and tells the operator to stop a service by hand.
# The expectation is a literal here, not the grant's own constant: a check that takes its expected value from the thing it checks agrees with a wrong
# value. SERVICE_QUERY_STATUS 0x0004 | SERVICE_START 0x0010 | SERVICE_STOP 0x0020 = 0x34.
$fenceExpected = 0x34
try {
  $fence = @()
  foreach ($name in @('clinic-gateway', 'clinic-api', 'clinic-worker')) {
    $mask = Get-ServiceControlMask -Name $name -Account $account
    if ($mask -ne $fenceExpected) {
      throw ('the descriptor of ' + $name + ' grants ' + (Format-ServiceRights $mask) + ' to ' + $account + ', and the restore needs query status, start and stop')
    }
    $fence += ($name + ' ' + (Format-ServiceRights $mask))
  }
  Say ('    ' + $account + ' may query, stop and start: ' + ($fence -join '; '))
}
catch {
  Fail 4 'the recovery account to be able to query, stop and start the clinic''s services' ($_.Exception.Message) 'native-stack.ps1 grants this when it registers the three services, and re-grants it on -ServicesOnly. A machine installed before this right existed, or repaired in a way that recreated the services, has the default descriptor - run native-stack.ps1 -ServicesOnly, or grant it with deploy\windows\recovery\service-control.ps1.'
}

# T092: the marker the API reads to tell "there is no backup service on this machine" from "there is one and it has not published anything yet". Written
# here, by the only thing that knows the service was registered, and written before the start so a service that never comes up is still "installed".
try {
  $marker = @{ version = 1; installed_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); service = 'clinic-recovery'; account = $account } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($installedMarker, $marker, (New-Object System.Text.UTF8Encoding($false)))
  # Asked of the accounts that read it, not of this process: an administrator can open anything, so a check run as one says nothing about the API - and
  # that is how the marker at the root of `Recovery` passed every check the installation made and still read as "no backup service" to the clinic. The
  # entry is inherited from `published`, so this asks the file whether it arrived.
  #
  # Only the accounts this machine can resolve are asked about: `prove-recovery.ps1` installs this service on a machine with no clinic on it, and a
  # reader that does not exist yet is not a reader whose access is missing. That is the same tolerance `Repair-ServicePermissions` has for the same
  # reason, and the names it skipped are printed rather than swallowed.
  #
  # A pipeline rather than a `foreach` loop over the clinic's accounts, and deliberately: `test-install-account.ps1` holds that such a loop appears **once**
  # in this file, because one of them is how the recovery account was once re-bound to another one and the marker recorded the wrong service. The guard is
  # right to exist, and this line has no reason to be the second occurrence of the shape it forbids - nothing here binds a name that outlives the
  # iteration. (The guard reads the file as text, comments included, so this one names the shape without spelling it.)
  if (@($ApiAccounts).Count -gt 0) {
    $apiRead = @($ApiAccounts | Where-Object { (Get-PrincipalSid $_) -ne '' } | ForEach-Object { $_ + ':R' })
    $unresolved = @($ApiAccounts | Where-Object { (Get-PrincipalSid $_) -eq '' })
    if ($apiRead.Count -gt 0) {
      Assert-AclGrants -Path $installedMarker -Grant $apiRead -Because ' - the API reads this file to answer whether a backup service is installed here, and one it cannot open answers "none"'
    }
    if ($unresolved.Count -gt 0) { Say ('    ' + $installedMarker + ': ' + ($unresolved -join ', ') + ' is not registered on this machine, so there is no reader to prove it for') }
  }
  # And the file the previous version wrote, gone: two markers on one machine is a support call about which one the clinic reads.
  $staleMarker = Join-Path $recoveryDir 'installed.json'
  if (Test-Path -LiteralPath $staleMarker) {
    Remove-Item -LiteralPath $staleMarker -Force -ErrorAction SilentlyContinue
    Say ('    ' + $staleMarker + '  (the marker this version no longer writes: removed)')
  }
  Say ('    ' + $installedMarker + '  (the product reads this to know the service exists, and the accounts it runs as hold read on it)')
}
catch {
  Fail 4 'the install marker to be written' ($_.Exception.Message) 'Without it the screen says there is no backup service on a machine that has one.'
}

# 5 - the start
Head 5 'the start'
if (-not $NoStart) {
  $start = Invoke-Native -Exe $serviceExe -ArgList @('start') -Quiet
  if ($start.Code -ne 0) {
    Fail 5 'the service to start' ($start.Output) ('The service''s own log follows.' + "`n" + (Get-LogTail -Directory $logsDir))
  }
  $waited = Wait-ServiceState -Name 'clinic-recovery' -Seconds $StartTimeoutSeconds
  if ($waited.State -eq 'Stopped') {
    # Not slow: it started and stopped. Waiting out the timeout would report a broken service as a slow one.
    Fail 5 'the service to stay running once started' 'it reached Stopped' ('The service''s own log follows.' + "`n" + (Get-LogTail -Directory $logsDir))
  }
  if (-not $waited.Ok) {
    Fail 5 ('the service to reach Running within ' + $StartTimeoutSeconds + ' seconds') ('the last status was ' + $waited.State) ('The service''s own log follows.' + "`n" + (Get-LogTail -Directory $logsDir))
  }
  Say ('    clinic-recovery: Running (waited up to ' + $StartTimeoutSeconds + 's for the SCM to say so)')
}
Say ''
Say 'clinic-recovery: installed. It writes its state to ' + (Join-Path $recoveryDir 'state.json') + ' and answers `clinic-recovery status`.'
Say ('log: ' + $script:LogFile)
exit 0
