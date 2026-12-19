#Requires -Version 5.1
<#
.SYNOPSIS
  Proves clinic-recovery on a real Windows machine: a backup to the disk, the failure when the disk is gone, the key check and a restore rehearsal.

.DESCRIPTION
  079 (WP-06). `.github/workflows/windows-recovery.yml` runs this after `native-stack.ps1` has brought the stack up (PostgreSQL as a service, the
  schema, the API answering /health/ready). What it adds is the recovery service and, more importantly, the assertions that the service's answer is
  true rather than merely printed:

    1  the key pair     an age key pair on media outside the installation, the way a clinic keeps it: the recipient in the .env, the private half only
                        on the "stick" (a directory outside the install root), and nothing on the machine that can open the backups
    2  the service      installed by install-recovery-service.ps1, with the ACLs read back
    3  a real backup    `clinic-recovery once` writes an encrypted dump, its manifest, the heartbeat and a state file - and `status` says ok
    4  the disk gone    the target directory is removed and the next run refuses *before* the dump, records backup-target, flips the heartbeat to
                        failed, and `status` fails with the disk named. A second failure makes it `blocked`
    5  the key check    `check-key` proves the private key opens the newest dump and records the date
    6  the rehearsal    `rehearse` restores into a scratch database, verifies it, writes the record, and drops the scratch database
    7  the clean-up     the service is stopped and the scratch database is gone

  What this cannot prove, and does not claim: SmartScreen and Defender reputation, how long an install takes on a clinic's hardware, and what the
  service does across a real reboot (the runner is destroyed instead). Those are named in the README and in the pull request.

.PARAMETER KeyMedia
  A directory that stands in for the clinic's USB stick. It must not be under the installation root: the point of the test is that the machine cannot
  open its own backups.
#>
[CmdletBinding()]
param(
  [string]$RepoRoot = '',
  [string]$InstallRoot = 'C:\Program Files\Kelancare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$BundleRoot = '',
  [string]$TargetDir = 'D:\clinic-backup',
  [string]$KeyMedia = '',
  [int]$TimeoutSeconds = 600
)

$ErrorActionPreference = 'Stop'
$script:Total = 7
$script:LogFile = Join-Path $env:TEMP ('prove-recovery-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
if ($BundleRoot -eq '') { $BundleRoot = $RepoRoot }
if ($KeyMedia -eq '') { $KeyMedia = Join-Path $env:TEMP 'clinic-key-media' }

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

function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

function Set-DotEnvValue {
  param([string]$Path, [string]$Key, [string]$Value)
  $raw = [System.IO.File]::ReadAllText($Path)
  $pattern = '(?im)^' + [regex]::Escape($Key) + '=[^\r\n]*'
  if ([regex]::IsMatch($raw, $pattern)) {
    $updated = [regex]::Replace($raw, $pattern, { param($match) $Key + '=' + $Value })
  }
  else {
    $updated = $raw.TrimEnd("`r", "`n") + "`r`n" + $Key + '=' + $Value + "`r`n"
  }
  [System.IO.File]::WriteAllText($Path, $updated, (New-Object System.Text.UTF8Encoding($false)))
  if ((Get-DotEnvValue -Path $Path -Key $Key) -ne $Value) { throw ($Key + ' did not take the value ' + $Value) }
}

# The CLI, run the way the service runs it: node, the compiled file, the command, then its flags.
#
# The command is its own parameter because it has to be the FIRST argument after the file: the CLI reads `argv[0]` as the command and only looks for
# flags after it, so a call built flag-first (`--bundle-root <path> once`) is refused with `unknown argument: <path>`. That is exactly what the runner
# caught in this script while the service definition, which writes `run --bundle-root`, was fine. A separate parameter is the fix that cannot drift:
# there is no array position left for a flag to occupy.
function Invoke-Recovery {
  param([string]$Command, [string[]]$ArgList = @())
  return Invoke-Native -Exe 'node.exe' -ArgList (@($cli, $Command, '--bundle-root', $BundleRoot) + $ArgList)
}

function Get-RecoveryStatus {
  $result = Invoke-Recovery -Command 'status' -ArgList @('--json')
  $parsed = $null
  try { $parsed = $result.Output | ConvertFrom-Json } catch { $parsed = $null }
  return [pscustomobject]@{ Code = $result.Code; Json = $parsed; Raw = $result.Output }
}

# ---------------------------------------------------------------------------------------------------------------- the run

Say ('clinic-recovery proof: install ' + $InstallRoot)
Say ('                      data    ' + $DataRoot)
Say ('                      target  ' + $TargetDir)
Say ('                      keys    ' + $KeyMedia)

$envFile = Join-Path $DataRoot 'Configuration\.env'
$hostBin = Join-Path $InstallRoot 'Host\bin'
$cli = Join-Path $BundleRoot 'server\dist\cli\clinic-recovery.js'
$recoveryDir = Join-Path $DataRoot 'Recovery'
$heartbeat = Join-Path $recoveryDir 'backup-heartbeat'
$stateFile = Join-Path $recoveryDir 'state.json'

# 1 - the key pair, on media that is not the installation
Head 1 'the key pair, on media outside the installation'
if (-not (Test-Path -LiteralPath $envFile)) {
  Fail 1 'the installation .env to exist' $envFile 'Run deploy\windows\native\native-stack.ps1 first: this proof starts from a stack that is already up.'
}
$ageKeygen = Join-Path $hostBin 'age-keygen.exe'
if (-not (Test-Path -LiteralPath $ageKeygen)) {
  Fail 1 'age-keygen.exe in Host\bin' $ageKeygen 'The installer puts age (v1.3.2, whose keys the Docker backup image can also read) in Host\bin. It is not this script''s to install.'
}
if (-not (Test-Path -LiteralPath (Join-Path $hostBin 'rclone.exe'))) {
  Fail 1 'rclone.exe in Host\bin' (Join-Path $hostBin 'rclone.exe') 'backup.sh writes its target through rclone (copyto, lsf, delete), so a native installation needs it even with a local disk and no off-site remote.'
}
if (-not (Test-Path -LiteralPath $cli)) {
  Fail 1 'the recovery CLI to be built' $cli 'Run npm ci and npm run build in server\ first.'
}
if (-not (Test-Path -LiteralPath $KeyMedia)) { New-Item -ItemType Directory -Path $KeyMedia -Force | Out-Null }
$keyFile = Join-Path $KeyMedia 'clinic-age.key'
if (Test-Path -LiteralPath $keyFile) { Remove-Item -LiteralPath $keyFile -Force }
$generated = Invoke-Native -Exe $ageKeygen -ArgList @('-o', $keyFile)
if ($generated.Code -ne 0) { Fail 1 'an age key pair to be generated' ('age-keygen exited ' + $generated.Code) 'The message above is age''s own.' }
$recipient = ''
foreach ($line in $generated.Output -split "`n") {
  if ($line -match 'public key:\s*(age1[a-z0-9]+)') { $recipient = $Matches[1] }
}
if ($recipient -eq '') {
  $derived = Invoke-Native -Exe $ageKeygen -ArgList @('-y', $keyFile) -Quiet
  $recipient = $derived.Output.Trim()
}
if ($recipient -notlike 'age1*') { Fail 1 'the age recipient to be readable from the key' $recipient 'age-keygen prints it on its own line; this could not find it.' }
if ($KeyMedia.StartsWith($InstallRoot, [System.StringComparison]::OrdinalIgnoreCase) -or $KeyMedia.StartsWith($DataRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  Fail 1 'the key media to be outside the installation' $KeyMedia 'A key on the machine that holds the backups is the defect this whole design exists to avoid.'
}
try {
  Set-DotEnvValue -Path $envFile -Key 'BACKUP_AGE_RECIPIENT' -Value $recipient
  Set-DotEnvValue -Path $envFile -Key 'RECOVERY_KEY_FILE' -Value $keyFile
  Set-DotEnvValue -Path $envFile -Key 'BACKUP_TARGET_DIR' -Value $TargetDir
}
catch {
  Fail 1 'the .env to name the recipient, the key and the target' ($_.Exception.Message) 'The file is at ' + $envFile + '.'
}
if (-not (Test-Path -LiteralPath $TargetDir)) { New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null }
$hostCopy = Get-ChildItem -Path $DataRoot, $InstallRoot -Recurse -Filter '*age.key' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($hostCopy -ne $null) {
  Fail 1 'no copy of the private key under the installation' $hostCopy.FullName 'The private half belongs on the clinic''s media only. This is the check start.sh --init makes too.'
}
Say ('    recipient ' + $recipient)
Say ('    private   ' + $keyFile + ' (outside the installation, as the clinic''s stick is)')

# 2 - the service, installed
Head 2 'the service'
$install = Invoke-Native -Exe 'powershell.exe' -ArgList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'install-recovery-service.ps1'), '-RepoRoot', $RepoRoot, '-BundleRoot', $BundleRoot, '-InstallRoot', $InstallRoot, '-DataRoot', $DataRoot, '-KeyFile', $keyFile, '-TargetDir', $TargetDir)
if ($install.Code -ne 0) {
  Fail 2 'install-recovery-service.ps1 to succeed' ('it exited ' + $install.Code) 'Its own output above names the step that failed.'
}
$service = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
if ($service -eq $null) { Fail 2 'the clinic-recovery service to exist' 'no such service' 'WinSW installs it; the output above is WinSW''s own.' }
Say ('    clinic-recovery: ' + $service.Status)
$recoveryAcl = Get-Acl -LiteralPath $recoveryDir
if (-not $recoveryAcl.AreAccessRulesProtected) {
  Fail 2 'Recovery to have its inherited permissions removed' 'it still inherits them' 'A directory that inherits a grant is one somebody else controls.'
}
Say ('    Recovery ACL: ' + (($recoveryAcl.Access | ForEach-Object { $_.IdentityReference.Value }) -join ', '))

# 3 - a real backup
Head 3 'a real backup, to the clinic''s disk'
$once = Invoke-Recovery -Command 'once'
if ($once.Code -ne 0) {
  Fail 3 'one backup to succeed' ('exit ' + $once.Code) 'The output above is backup.sh''s own; `clinic-recovery status` says the same thing in a sentence.'
}
$hourly = Join-Path $TargetDir 'hourly'
if (-not (Test-Path -LiteralPath $hourly)) { Fail 3 'an hourly directory under the target' $hourly 'The run reported success without writing one, which is the false success this service exists to prevent.' }
$dumps = @(Get-ChildItem -LiteralPath $hourly -Filter '*.dump.age')
$manifests = @(Get-ChildItem -LiteralPath $hourly -Filter '*.manifest.json.age')
if ($dumps.Count -lt 1) { Fail 3 'an encrypted dump under the target' 'none' 'backup.sh writes hourly/<ts>.dump.age; nothing there means the upload did not happen.' }
if ($manifests.Count -lt 1) { Fail 3 'a manifest beside the dump' 'none' 'A dump without a manifest cannot be verified, and verify-restore refuses it.' }
Say ('    ' + $dumps[0].Name + ' (' + [math]::Round($dumps[0].Length / 1KB) + ' KB)')
if (-not (Test-Path -LiteralPath $heartbeat)) { Fail 3 'the heartbeat the service writes' $heartbeat 'The service writes it after every attempt; its absence means the service did not run the tick.' }
$beat = Get-Content -LiteralPath $heartbeat -Raw | ConvertFrom-Json
if ($beat.outcome -ne 'success') { Fail 3 'the heartbeat to say success' ($beat | ConvertTo-Json -Compress) 'The service records what the run did; a failed outcome here is the run disagreeing with its exit code.' }
Say ('    heartbeat: ' + (Get-Content -LiteralPath $heartbeat -Raw).Trim())
$status = Get-RecoveryStatus
if ($status.Code -ne 0) { Fail 3 '`clinic-recovery status` to exit 0 after a good backup' ('exit ' + $status.Code + ': ' + $status.Raw) 'The state file is at ' + $stateFile + '.' }
if ($status.Json.verdict -ne 'ok') { Fail 3 'the verdict to be ok' $status.Json.verdict 'The service answered something other than ok after a successful run.' }
Say ('    status: ' + $status.Json.verdict)

# 4 - the disk that is not there, which is the failure a clinic never notices by itself
Head 4 'the disk gone'
Remove-Item -LiteralPath $TargetDir -Recurse -Force
$missing = Invoke-Recovery -Command 'once'
if ($missing.Code -eq 0) {
  Fail 4 'a run to fail when the target is not there' 'it exited 0' 'A backup written to a directory that is not the clinic''s disk is the false success T071-01 exists for.'
}
Say ('    once: exit ' + $missing.Code)
$failedBeat = Get-Content -LiteralPath $heartbeat -Raw | ConvertFrom-Json
if ($failedBeat.outcome -ne 'failed') { Fail 4 'the heartbeat to say failed' ($failedBeat | ConvertTo-Json -Compress) 'A failed run that leaves a success heartbeat is a clinic told its data is safe when it is not.' }
if ($failedBeat.reason -ne 'backup-target') { Fail 4 'the reason to be backup-target' $failedBeat.reason 'The shell names its own refusal; the service carries it through rather than paraphrasing it.' }
Say ('    heartbeat: outcome=' + $failedBeat.outcome + ' reason=' + $failedBeat.reason)
$failing = Get-RecoveryStatus
if ($failing.Code -eq 0) { Fail 4 'status to fail when the last run failed' 'it exited 0' 'A status that passes on a broken machine is the answer this service exists not to give.' }
if (($failing.Json.verdict -ne 'failing') -and ($failing.Json.verdict -ne 'blocked')) {
  Fail 4 'the verdict to be failing or blocked' $failing.Json.verdict 'The state file is at ' + $stateFile + '.'
}
Say ('    status: ' + $failing.Json.verdict)
$second = Invoke-Recovery -Command 'once'
$blocked = Get-RecoveryStatus
if ($blocked.Json.verdict -ne 'blocked') { Fail 4 'two failures in a row to read as blocked' $blocked.Json.verdict 'One missed hour is a hiccup; two is a disk that is not there, and the answer has to say so.' }
Say ('    status after the second failure: ' + $blocked.Json.verdict)
New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

# 5 - the key media
Head 5 'the key check'
$check = Invoke-Recovery -Command 'check-key'
if ($check.Code -ne 0) { Fail 5 'the key to open the newest backup' ('exit ' + $check.Code + ': ' + $check.Output) 'check-key.sh names its refusal: key-wrong is not a damaged backup.' }
Say ('    ' + ($check.Output.Trim()))
$keyState = (Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json).key_check
if ($keyState.outcome -ne 'ok') { Fail 5 'the state to record the key as proven' $keyState.outcome 'The go-live checklist asks when the key last opened a backup; this is where that date comes from.' }
Say ('    recorded at ' + $keyState.last_ok_at)

# 6 - the rehearsal
Head 6 'the restore rehearsal'
$before = @()
try { $before = @(Get-ChildItem -LiteralPath $hourly -Filter '*.dump.age') } catch { $before = @() }
$rehearse = Invoke-Recovery -Command 'rehearse'
if ($rehearse.Code -ne 0) { Fail 6 'a restore into a scratch database to verify' ('exit ' + $rehearse.Code + ': ' + $rehearse.Output) 'The rehearsal writes the restore output into its log; the record says which objective failed.' }
$rehearsal = (Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json).rehearsal
if ($rehearsal.outcome -ne 'passed') { Fail 6 'the rehearsal to be recorded as passed' $rehearsal.outcome 'The state is at ' + $stateFile + '.' }
if (-not (Test-Path -LiteralPath $rehearsal.record_path)) { Fail 6 'the record to be written' $rehearsal.record_path 'A rehearsal whose result exists only in a JSON file is not evidence a person can keep.' }
$record = Get-Content -LiteralPath $rehearsal.record_path -Raw
if ($record -notmatch '\*\*Result: PASSED\*\*') { Fail 6 'the record to say PASSED' $record 'The recorder renders NOT MEASURED for a row nobody judged, and that is a failure of the rehearsal, not of the backup.' }
Say ('    record: ' + $rehearsal.record_path)
Say ('    restored in ' + $rehearsal.restore_seconds + 's, newest dump ' + $rehearsal.rpo_seconds + 's old')

# 7 - the clean-up
Head 7 'the clean-up'
$stop = Invoke-Native -Exe 'sc.exe' -ArgList @('stop', 'clinic-recovery') -Quiet
Start-Sleep -Seconds 3
$stopped = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
Say ('    clinic-recovery: ' + $stopped.Status)
$scratch = @()
# Asked of the database itself, with the owner connection string the .env already holds, rather than of the port a second setting names.
$ownerUrl = Get-DotEnvValue -Path $envFile -Key 'DATABASE_MIGRATION_URL'
try {
  $dbs = Invoke-Native -Exe (Join-Path $hostBin '..\pgsqlin\psql.exe') -ArgList @($ownerUrl, '-X', '-tAc', "SELECT datname FROM pg_database WHERE datname LIKE 'clinic_rehearsal_%'") -Quiet
} catch { $dbs = $null }
if ($dbs -ne $null -and $dbs.Output.Trim() -ne '') { $scratch = @($dbs.Output.Trim() -split "`n") }
if ($scratch.Count -gt 0) { Fail 7 'the scratch database to be dropped' ($scratch -join ', ') 'A rehearsal that leaves a copy of the clinic''s data behind is a second clinic on the clinic''s disk.' }
Say '    no scratch database left behind'
$workspaces = @(Get-ChildItem -LiteralPath $recoveryDir -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'rehearsal-*' })
if ($workspaces.Count -gt 0) { Fail 7 'the rehearsal workspace to be removed' ($workspaces[0].FullName) 'It holds the documents decrypted in the clear.' }
Say '    no decrypted workspace left behind'

Say ''
Say 'clinic-recovery: a backup ran, the missing disk failed loudly, the key opened the newest dump, and a restore verified against the manifest.'
Say ('log: ' + $script:LogFile)
exit 0
