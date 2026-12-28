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
    2  the service      installed by install-recovery-service.ps1, with the ACLs read back - and, in the same step, assert-service-access.ps1 run while
                        all three services are running, which is the only moment the recovery account's negative rows can be performed
    3  the clinic       `dist/cli/bootstrap.js` creates an organisation, a branch and an owner the way a real installer does, then `clinic-recovery once`
                        writes an encrypted dump, its manifest, the heartbeat and a state file - and `status` says ok
    4  the disk gone    the target directory is removed and the next run refuses *before* the dump, records backup-target, flips the heartbeat to
                        failed, and `status` fails with the disk named. A second failure makes it `blocked`
    5  the key check    `check-key` proves the private key opens the newest dump and records the date
    6  the rehearsal    `rehearse` restores into a scratch database, verifies it, writes the record, and drops the scratch database
    7  a restore        a patient written after the backup, a restore request published the way the API publishes one, the swap, the row gone, the
                        clinic's users back, the kept copy openable, and the API answering on the restored database
    8  the clean-up     the service is stopped and the scratch database is gone

  What this cannot prove, and does not claim: SmartScreen and Defender reputation, how long an install takes on a clinic's hardware, and what the
  service does across a real reboot (the runner is destroyed instead). Those are named in the README and in the pull request.

.PARAMETER KeyMedia
  A directory that stands in for the clinic's USB stick. It must not be under the installation root: the point of the test is that the machine cannot
  open its own backups.
#>
[CmdletBinding()]
param(
  [string]$RepoRoot = '',
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$BundleRoot = '',
  [string]$TargetDir = 'D:\clinic-backup',
  [string]$KeyMedia = '',
  [int]$TimeoutSeconds = 600,
  # The deadline each child gets, in minutes, written into the installation's .env before anything runs. Ten and two rather than the clinic defaults of
  # 45 and 5: a bound is only right relative to what waits on it, and what waits on these is a CI job with a 75-minute budget that also has to prove a
  # restore. At 45 minutes the backup outlived the job and the job was the thing that failed, so nobody ever heard the child say what was wrong.
  [int]$BackupTimeoutMinutes = 10,
  [int]$RehearsalTimeoutMinutes = 10,
  [int]$KeyCheckTimeoutMinutes = 2,
  # T092: the restore's own bound, and the one that matters most on this runner. Stage 7 waits fifteen minutes for the service to file a record; if the
  # service is still restoring when that runs out, the stage fails with nothing in the record to read. Set below the wait, the service abandons the
  # restore itself, rolls it back and writes the refusal into the record - so a red job says what happened instead of going quiet. Ten minutes is twice
  # the longest restore this suite has seen and half the clinic default of 90, which was longer than the whole job.
  [int]$RestoreTimeoutMinutes = 10
)

$ErrorActionPreference = 'Stop'
$script:Total = 8
$script:Started = Get-Date
$script:StageStarted = $null
$script:StageNumber = 0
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

# Every stage announces itself with the clock, and the stage before it says how long it took. A proof that stalls is then a proof whose log names the stage
# it stalled in and how long it had been there - which is the question a 44-minute silence at step 9 could not answer from the outside. The log file is in
# $env:TEMP and the workflow posts its tail to the pull request, because this lane cannot read a job log without a token.
function Head {
  param([int]$Number, [string]$Text)
  if ($null -ne $script:StageStarted) {
    $took = [int]((Get-Date) - $script:StageStarted).TotalSeconds
    Say ('    (stage ' + $script:StageNumber + ' took ' + $took + 's)')
  }
  $script:StageStarted = Get-Date
  $script:StageNumber = $Number
  Say ''
  Say ('--- ' + $Number + '/' + $script:Total + '  ' + $Text + '    [' + (Get-Date -Format 'HH:mm:ss') + ']')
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

# The installation's `.env`, into this process's environment. The product's CLIs read their configuration from the environment the service runs with, and
# a proof that passed them one variable at a time would be a proof that keeps a second list of what the installation needs - and the day that list is
# short, the CLI fails on a variable the installation has. Values are set as they are read; nothing is rewritten.
function Import-DotEnv {
  param([string]$Path)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match '^\s*#' -or $line -match '^\s*$') { continue }
    if ($line -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
      $value = $Matches[2].Trim()
      if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
        $value = $value.Substring(1, $value.Length - 2)
      }
      Set-Item -Path ('Env:' + $Matches[1]) -Value $value
    }
  }
}

# The one door a connection string goes through before psql sees it on this side: the PowerShell twin of `libpqUrl` in
# `server/src/recovery/rehearsal.ts`, and of the stripping `backup.sh` and `restore.sh` already do. libpq refuses Prisma's query parameters outright -
# `invalid URI query parameter: schema` - and every `.env` this installation writes carries `?schema=public`, so a proof that handed psql the raw value
# would fail on a URL the product accepts, and worse, could pass a URL the product rejects. The list is the TypeScript's list, because two lists that
# drift are two answers to the same question.
function Get-LibpqUrl {
  param([string]$Url)
  # The list lives inside the function so the function is the whole rule: `test-cli-order.ps1` takes it out of this file by its AST and calls it, and a
  # rule that needs a second thing to be defined first is a rule the next copy of it will get wrong.
  $refused = @('schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout')
  $queryAt = $Url.IndexOf('?')
  if ($queryAt -lt 0) { return $Url }
  $base = $Url.Substring(0, $queryAt)
  $kept = @()
  foreach ($pair in $Url.Substring($queryAt + 1).Split('&')) {
    if ($pair -eq '') { continue }
    $name = $pair.Split('=')[0]
    if ($refused -contains $name) { continue }
    $kept += $pair
  }
  if ($kept.Count -eq 0) { return $base }
  return ($base + '?' + ($kept -join '&'))
}

# The psql call step 7 asks the database with, as a function for the same reason: two rules live in this argv, and a rule that stays in the line it was
# fixed in is the rule that comes back. psql takes its options before the database name, and a build whose getopt does not permute - the Windows one -
# ignores everything after it: a connection string first drops `-X`, `-tAc` and the query, and psql then reads its SQL from a closed stdin and exits
# having answered nothing. And the raw `DATABASE_MIGRATION_URL` carries `?schema=public`, which libpq refuses before it connects. So the options come
# first, the URL is the last argument, and it is the URL `Get-LibpqUrl` returns. `-w` as well, because a psql that waits for a password prompt waits.
function Get-RehearsalDatabases {
  param([string]$PsqlExe, [string]$OwnerUrl)
  $url = Get-LibpqUrl $OwnerUrl
  if ($url -eq '') { throw 'the owner connection string is empty' }
  $answer = Invoke-Native -Exe $PsqlExe -ArgList @('-X', '-q', '-w', '-tAc', "SELECT datname FROM pg_database WHERE datname LIKE 'clinic_rehearsal_%'", $url) -Quiet
  # The exit code is the difference between "no scratch database is left" and "psql never asked": a psql that cannot authenticate prints nothing on
  # stdout, and an unchecked answer would then read as a clean machine - a check that cannot fail, guarding the one thing step 7 exists for.
  if ($answer.Code -ne 0) {
    $said = @($answer.Output -split "`n" | Where-Object { $_.Trim() -ne '' }) | Select-Object -Last 1
    throw ('psql could not list the scratch databases (exit ' + $answer.Code + ')' + $(if ($null -ne $said) { ': ' + $said } else { '' }))
  }
  return $answer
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
  # The roots travel with every call. Without them the CLI defaults the installation to `C:\Program Files\Kelancare`, which on an installation
  # anywhere else is a directory that does not exist: the shell then runs with no `age.exe` and no `rclone.exe` on its PATH, and the first backup
  # fails inside `backup.sh` after `pg_dump` has already run. That is what the runner caught on the chosen non-system folder.
  return Invoke-Native -Exe 'node.exe' -ArgList (@($cli, $Command, '--bundle-root', $BundleRoot, '--install-root', $InstallRoot, '--data-root', $DataRoot) + $ArgList)
}

# The status, parsed, or a failure that names the step. Every assertion about the verdict reads `Json`, so a status that prints something other than JSON
# used to reach them as a null: the assertions failed, but with "the verdict to be ok" and an empty value - which reads like the service answered wrongly
# rather than like the proof could not read the answer at all.
function Get-RecoveryStatus {
  param([int]$Step)
  $result = Invoke-Recovery -Command 'status' -ArgList @('--json')
  $parsed = $null
  try {
    $parsed = $result.Output | ConvertFrom-Json
  }
  catch {
    Fail $Step '`clinic-recovery status --json` to print JSON' ($result.Output + ' (' + $_.Exception.Message + ')') 'A check that cannot read its answer is not a pass, and this is the answer four assertions below are made of.'
  }
  return [pscustomobject]@{ Code = $result.Code; Json = $parsed; Raw = $result.Output }
}

# Moved above the stages that use it: stage 3 asks the service to take a backup as itself, and PowerShell resolves a function only after the line that
# defines it has run. The body is unchanged.
function Publish-RecoveryRequest {
  # T092: a restore carries the two strings the service writes into `installation_states` and into its own record. The product publishes them from the
  # signed-in owner; the proof publishes them from here, because the point of the leg is the service's side of the boundary.
  param([string]$Operation, [string]$Value, [string]$Operator = '', [string]$Reason = '')
  $id = [guid]::NewGuid().ToString()
  $request = @{
    version = 1
    request_id = $id
    operation = $Operation
    value = $Value
    requested_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    requested_by = 'prove-recovery'
  }
  if ($Operator -ne '') { $request['operator'] = $Operator }
  if ($Reason -ne '') { $request['reason'] = $Reason }
  $request = $request | ConvertTo-Json -Compress
  $temporary = Join-Path $queue ($id + '.tmp')
  [System.IO.File]::WriteAllText($temporary, $request, (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $temporary -Destination (Join-Path $queue ($id + '.json'))
  return $id
}

# The clinic's own API, over the wire. Stage 7's last row asks the running product to save a document, so the proof needs a client rather than a
# reading of the filesystem: the clinic's report was a folder whose entries said the application could write and an application that answered EPERM
# on its first photo, and no `Get-Acl` can see the difference between those two. `System.Net.Http` and not `Invoke-WebRequest`, for one reason: the
# latter throws on a non-2xx answer and carries the body in an exception. A refusal is exactly what this row has to read, print and act on - the
# error key and the reference a person quotes - so a client that turns one into a throw hides the product's own sentence at the moment it matters.
function New-ApiClient {
  param([Parameter(Mandatory = $true)][string]$BaseAddress)
  Add-Type -AssemblyName System.Net.Http
  $client = [System.Net.Http.HttpClient]::new()
  $client.BaseAddress = [System.Uri]::new($BaseAddress)
  # Bounded: a proof that waits forever is a proof whose log ends at the request. The job has its own timeout and it takes the machine down with
  # the answer unread, which is how a stall reads as a mystery rather than as a slow API.
  $client.Timeout = [TimeSpan]::FromSeconds(60)
  return $client
}

# One request, one answer, never a throw. The status, the body, the parsed JSON and the raw bytes come back together, so every row below can print
# what the product actually said and assert on the part of it that means something.
function Send-ApiRequest {
  param(
    [Parameter(Mandatory = $true)]$Client,
    [Parameter(Mandatory = $true)][string]$Method,
    [Parameter(Mandatory = $true)][string]$Path,
    [string]$Token = '',
    $Content = $null
  )
  $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method), [System.Uri]::new($Client.BaseAddress, $Path))
  try {
    if ($Token -ne '') { $request.Headers.Authorization = [System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $Token) }
    if ($null -ne $Content) { $request.Content = $Content }
    $response = $Client.SendAsync($request).GetAwaiter().GetResult()
    try {
      $bytes = [byte[]]@()
      $body = ''
      $mediaType = ''
      if ($null -ne $response.Content) {
        $bytes = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
        $body = [System.Text.Encoding]::UTF8.GetString($bytes)
        if ($null -ne $response.Content.Headers.ContentType) { $mediaType = [string]$response.Content.Headers.ContentType.MediaType }
      }
      # An answer that is not JSON is not an error here: a refusal from before the routers (the recovered-installation freeze, a proxy's own 404)
      # is not the envelope, and the download is a photograph. So the parse is asked for only when the media type says JSON - a body of image bytes
      # that failed to parse would print a line of noise on every read-back, which is how a real warning gets ignored. And when a JSON answer does
      # not parse, the line goes to the log at the moment it happens rather than leaving a `null` for a later assertion to trip over.
      $json = $null
      if ($body -ne '' -and ($mediaType -eq 'application/json' -or $mediaType -like '*+json')) {
        try { $json = $body | ConvertFrom-Json }
        catch {
          $shown = $body
          if ($shown.Length -gt 200) { $shown = $shown.Substring(0, 200) + '...' }
          Say ('    the answer is not JSON, so it is kept as text: ' + $shown)
        }
      }
      return @{ Status = [int]$response.StatusCode; Body = $body; Json = $json; Bytes = $bytes; MediaType = $mediaType }
    }
    finally { $response.Dispose() }
  }
  finally { $request.Dispose() }
}

# A JSON call: the sign-in, the first-run set-password step and the chooser all take one.
function Invoke-ApiJson {
  param($Client, [string]$Method, [string]$Path, [string]$Token = '', $Body = $null)
  $content = $null
  if ($null -ne $Body) {
    $content = [System.Net.Http.StringContent]::new(($Body | ConvertTo-Json -Compress), [System.Text.Encoding]::UTF8, 'application/json')
  }
  try { return Send-ApiRequest -Client $Client -Method $Method -Path $Path -Token $Token -Content $content }
  finally { if ($null -ne $content) { $content.Dispose() } }
}

# The document upload: the field name `file` and the text fields beside it, exactly as `document.upload.ts` declares them - one file, memory storage,
# the signature check reading the bytes. The multipart boundary is the framework's, because a boundary this script composed would be a boundary the
# API has to agree with, and the two would drift silently.
function Invoke-ApiUpload {
  param($Client, [string]$Path, [string]$Token, [hashtable]$Fields, [string]$FileName, [byte[]]$Bytes, [string]$MimeType)
  $content = [System.Net.Http.MultipartFormDataContent]::new()
  try {
    foreach ($name in @($Fields.Keys | Sort-Object)) {
      $content.Add([System.Net.Http.StringContent]::new([string]$Fields[$name], [System.Text.Encoding]::UTF8), [string]$name)
    }
    $file = [System.Net.Http.ByteArrayContent]::new($Bytes)
    $file.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse($MimeType)
    $content.Add($file, 'file', $FileName)
    return Send-ApiRequest -Client $Client -Method 'POST' -Path $Path -Token $Token -Content $content
  }
  finally { $content.Dispose() }
}

# The bytes on disk, the bytes the clinic uploaded and the bytes it serves back, compared whole. A length check alone passes a file of zeros the
# right size, and the file this row is about is a photo whose first three bytes are the only part the signature check ever looked at.
function Test-SameBytes {
  param([byte[]]$Left, [byte[]]$Right)
  if ($null -eq $Left -or $null -eq $Right) { return $false }
  if ($Left.Length -ne $Right.Length) { return $false }
  return ([System.Convert]::ToBase64String($Left) -eq [System.Convert]::ToBase64String($Right))
}


# ---------------------------------------------------------------------------------------------------------------- the run

Say ('clinic-recovery proof: install ' + $InstallRoot)
Say ('                      data    ' + $DataRoot)
Say ('                      target  ' + $TargetDir)
Say ('                      keys    ' + $KeyMedia)

$envFile = Join-Path $DataRoot 'Configuration\.env'
$hostBin = Join-Path $InstallRoot 'Host\bin'
$cli = Join-Path $BundleRoot 'server\dist\cli\clinic-recovery.js'
$bootstrapCli = Join-Path $BundleRoot 'server\dist\cli\bootstrap.js'
$recoveryDir = Join-Path $DataRoot 'Recovery'
# The queue the product writes requests into and the service answers into. Set here because stage 3 asks the service for a backup, and
# `Publish-RecoveryRequest` writes into `$queue`.
$queue = Join-Path $recoveryDir 'requests'
$resultsDir = Join-Path $queue 'results'
# #956: under `published`, the directory the API is granted read on, so readiness can read what this proof checks here.
$heartbeat = Join-Path (Join-Path $recoveryDir 'published') 'backup-heartbeat'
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
# `-ErrorAction SilentlyContinue` here made the one check that matters most pass when it could not run: a scan that hit a directory it could not read
# returned nothing, and nothing reads as "the key is only on the stick". It stops now, and a scan that cannot run is a failure that says so.
$hostCopy = $null
try {
  $hostCopy = Get-ChildItem -Path $DataRoot, $InstallRoot -Recurse -Filter '*age.key' -ErrorAction Stop | Select-Object -First 1
}
catch {
  Fail 1 'the installation to be searchable for a copy of the key' ($_.Exception.Message) 'This is the check that says the private half is only on the clinic''s stick; a search that cannot run is not evidence of that.'
}
if ($hostCopy -ne $null) {
  Fail 1 'no copy of the private key under the installation' $hostCopy.FullName 'The private half belongs on the clinic''s media only. This is the check start.sh --init makes too.'
}
Say ('    recipient ' + $recipient)
Say ('    private   ' + $keyFile + ' (outside the installation, as the clinic''s stick is)')

# The deadlines, before anything that has one. Written into the .env rather than passed on a command line, because the CLI reads them from there and so
# does the service: one file, one answer for both, and the proof states the number it is running under instead of assuming the default.
Say ''
Say ('    bounds:  backup ' + $BackupTimeoutMinutes + ' min, rehearsal ' + $RehearsalTimeoutMinutes + ' min, key check ' + $KeyCheckTimeoutMinutes + ' min, restore ' + $RestoreTimeoutMinutes + ' min')
Set-DotEnvValue -Path $envFile -Key 'RECOVERY_BACKUP_TIMEOUT_MINUTES' -Value ([string]$BackupTimeoutMinutes)
Set-DotEnvValue -Path $envFile -Key 'RECOVERY_REHEARSAL_TIMEOUT_MINUTES' -Value ([string]$RehearsalTimeoutMinutes)
Set-DotEnvValue -Path $envFile -Key 'RECOVERY_KEY_CHECK_TIMEOUT_MINUTES' -Value ([string]$KeyCheckTimeoutMinutes)
# T092: the restore's bound, set below the fifteen minutes stage 7 waits, so a hang is the service's refusal in the record rather than the stage's
# timeout with nothing to read. `server/src/recovery/config.ts` reads this key; the clinic default is 90, which is longer than this whole job.
Set-DotEnvValue -Path $envFile -Key 'RECOVERY_RESTORE_TIMEOUT_MINUTES' -Value ([string]$RestoreTimeoutMinutes)

# 2 - the service, installed
Head 2 'the service'
$install = Invoke-Native -Exe 'powershell.exe' -ArgList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'install-recovery-service.ps1'), '-RepoRoot', $RepoRoot, '-BundleRoot', $BundleRoot, '-InstallRoot', $InstallRoot, '-DataRoot', $DataRoot, '-KeyFile', $keyFile, '-TargetDir', $TargetDir)
if ($install.Code -ne 0) {
  Fail 2 'install-recovery-service.ps1 to succeed' ('it exited ' + $install.Code) 'Its own output above names the step that failed.'
}
$service = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
if ($service -eq $null) { Fail 2 'the clinic-recovery service to exist' 'no such service' 'WinSW installs it; the output above is WinSW''s own.' }
Say ('    clinic-recovery: ' + $service.Status)

# The key media, readable by the account that reads it. This sits after the install and not beside the key in stage 1, because the account it names is a
# service SID: `NT SERVICE\clinic-recovery` cannot be mapped to a SID until the service exists, and stage 1 would fail with ERROR_NONE_MAPPED (1332) for a
# reason that has nothing to do with the key. It is still before stage 3 takes any backup, so the first run the service attempts already has it.
# The leg's second run refused the restore with `key-absent`, and the product was right: the media is `%TEMP%\clinic-key-media` on the runner, which
# inherits the runner user's profile ACL, so the CLI could read the key and the service could not. A clinic's key stick is readable by the account that
# reads it; this is that right, which a runner does not have by accident.
$grant = Invoke-Native -Exe 'icacls.exe' -ArgList @($KeyMedia, '/grant', 'NT SERVICE\clinic-recovery:(OI)(CI)(RX)', '/T', '/C')
if ($grant.Code -ne 0) {
  Fail 2 'the recovery service to be able to read the key media' ('icacls exited ' + $grant.Code + ': ' + $grant.Output) 'In a clinic this right is the stick''s own ACL, set when the media was formatted; on a runner it is this grant, and every service-side use of the key depends on it.'
}
Say ('    the recovery service can read the key media: ' + $KeyMedia)
$recoveryAcl = Get-Acl -LiteralPath $recoveryDir
if (-not $recoveryAcl.AreAccessRulesProtected) {
  Fail 2 'Recovery to have its inherited permissions removed' 'it still inherits them' 'A directory that inherits a grant is one somebody else controls.'
}
Say ('    Recovery ACL: ' + (($recoveryAcl.Access | ForEach-Object { $_.IdentityReference.Value }) -join ', '))

# 079 (the upload blocker of 2026-12-23). The probe runs here, and this is the only moment it can be complete. The recovery installer has just replaced
# the ACL on `Uploads`, `Logs` and `Configuration`, and all three services are running - the stack started the API and the worker, and the step above
# started this one - so the negative rows can be performed rather than reasoned about: a directory the recovery account is refused under `Uploads`, and
# the `.env` it opens as itself. Left to the end of the job, as it was, step 7 has stopped the service and those two rows cannot run at all, which is
# how a probe reported nothing about the one account it was there to check.
if ($service.Status -ne 'Running') {
  Fail 2 'clinic-recovery to be running while its access is proved' ([string]$service.Status) 'The write probe borrows the running service''s own token, so a stopped service means its negative row is never performed - and a row that is never performed cannot fail.'
}
$access = Invoke-Native -Exe 'powershell.exe' -ArgList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot '..\setup\assert-service-access.ps1'), '-DataRoot', $DataRoot, '-ProbeDocumentsSwap')
if ($access.Code -ne 0) {
  Fail 2 'every service, as the account it runs as, to reach what the product needs' ('the probe exited ' + $access.Code) 'Its rows are above, and each names the service, the account, the directory and the right. This is the moment the recovery install has just written those ACLs.'
}

# 079 (#1034): the one permission in this file that is not a file or a folder ACL, and the one the restore cannot run without. The restore runs inside
# this service, as `NT SERVICE\clinic-recovery`, and stops the clinic's three services before it renames the database and starts them again afterwards.
# A virtual service account holds no such right by default - the default service DACL grants NT AUTHORITY\SERVICE query status and nothing else - so the
# first Windows run of the restore proof met exactly that split: the query answered and `sc stop` was refused at OpenService with "Access is denied",
# and every restore on a real installation refused with `writers-running`. `assert-service-access.ps1` above cannot see this: it reads file and folder
# ACLs, and this is a service object's own descriptor. So it is read back here, from the service, and the rights are compared exactly rather than
# "an ACE exists" - a grant that widens to SERVICE_ALL_ACCESS must not pass a proof written for three rights.
. (Join-Path $PSScriptRoot 'service-control.ps1')
# The account is read from the installed service rather than assumed: the grant this reads is for whatever account the service really runs as, and a
# proof that guesses the account is not evidence about the one the machine uses.
$recoveryAccount = 'NT SERVICE\clinic-recovery'
try {
  $installedRecovery = Get-CimInstance -ClassName Win32_Service -Filter "Name='clinic-recovery'" -ErrorAction Stop
  if ($null -ne $installedRecovery -and [string]$installedRecovery.StartName -ne '') { $recoveryAccount = [string]$installedRecovery.StartName }
}
catch { Fail 2 'the account clinic-recovery is installed to run as' ($_.Exception.Message) 'The right below is read for that account; a service that cannot say which account it uses cannot be checked for it.' }
$writers = @('clinic-gateway', 'clinic-api', 'clinic-worker')
foreach ($writer in $writers) {
  $mask = -1
  try { $mask = Get-ServiceControlMask -Name $writer -Account $recoveryAccount }
  catch { Fail 2 ('the security descriptor of ' + $writer + ' to be readable') ($_.Exception.Message) 'sc sdshow needs an administrator. A descriptor this proof cannot read is not evidence that the right is there.' }
  # The expectation is a literal, not the grant's constant: a check that takes its expected value from the thing it checks agrees with a wrong value.
  # SERVICE_QUERY_STATUS 0x0004 | SERVICE_START 0x0010 | SERVICE_STOP 0x0020 = 0x34.
  if ($mask -ne 0x34) {
    Fail 2 ($recoveryAccount + ' to be able to query, stop and start ' + $writer) ('the descriptor grants ' + (Format-ServiceRights $mask)) 'The restore stops these three services and starts them again; without stop and start on this object every restore refuses with writers-running and the clinic cannot be restored at all. native-stack.ps1 grants it with sc sdset; a service reinstalled since has the default descriptor again.'
  }
}
Say ('    ' + $recoveryAccount + ' can query, stop and start ' + ($writers -join ', ') + ' (LCRPWP)')

# 079 (#1034): and the row has to be shown to be able to fail. A probe service is created, granted FullControl, and the same read has to refuse it;
# then the three rights are applied and the same read has to accept it. Without the first half the row above is a check that has only ever seen the
# good state, which is not evidence that it would notice the bad one.
$fenceCase = Invoke-Native -Exe 'powershell.exe' -ArgList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'test-service-control.ps1'), '-Account', $recoveryAccount)
if ($fenceCase.Code -ne 0) {
  Fail 2 'the grant row to refuse a FullControl service and accept the three rights' ('the probe exited ' + $fenceCase.Code) 'Its rows are above: the first grants the probe service FullControl and requires the read to refuse it, the second applies the three rights and requires the read to accept it.'
}

# 3 - a clinic, and a real backup of it
# The service's own backup, asked for the way the product asks for one: a `backup_now` request in the queue the API writes to. The service claims it, runs
# the tick as itself - not as the runner, which is what every other backup in this file does - and answers with the attempt it ran. Everything asserted
# here is read from what the service produced, never from what it was asked to do.
#
# This is a function because it is asked for twice: the first run uploads the synthetic document, and the second uploads the same one again. A replace is
# the case that matters - rclone writes `x.partial` and renames it over `x.age`, which needs delete on the file it replaces - and it is the case a fresh
# file name per run hides completely. That gap is how the service's own backups could fail on every run after the first while this leg stayed green.
function Invoke-ServiceBackup {
  param([string]$What)
  try {
    $dumpsBefore = @(Get-ChildItem -LiteralPath $hourly -Filter '*.dump.age' -ErrorAction Stop | Select-Object -ExpandProperty Name)
  }
  catch {
    Fail 3 'the hourly directory to be listable before the service is asked' ($_.Exception.Message) 'The set of names before and after is the evidence that the service wrote a dump; a directory this proof cannot list is not evidence of anything, and stage 3 has already proved a dump is in it.'
  }
  $request = Publish-RecoveryRequest -Operation 'backup_now' -Value '' -Operator 'prove-recovery@clinic.example' -Reason ('the CI leg: ' + $What)
  $deadline = (Get-Date).AddMinutes(5)
  $answer = $null
  $resultFile = Join-Path $resultsDir ($request + '.json')
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 5
    if (-not (Test-Path -LiteralPath $resultFile)) { continue }
    try { $answer = Get-Content -LiteralPath $resultFile -Raw | ConvertFrom-Json }
    catch { Say ('    ' + $resultFile + ' is there but not readable yet: ' + $_.Exception.Message); continue }
    if ($null -ne $answer) { break }
  }
  if ($null -eq $answer) {
    Fail 3 ('the service to answer the backup it was asked for (' + $What + ')') ('no result for ' + $request + ' in ' + $resultsDir) 'The service claims requests between runs and writes a result for each. No result means it never claimed it: read its log, and Recovery\requests for the file.'
  }
  if ($answer.state -ne 'applied' -or [string]$answer.detail -notlike '*success*') {
    # The summary line is not enough to act on, and the first run of this assertion proved it: it said `upload-document, documents: 0`, which is the same
    # sentence whether the account could not read a document or could not write the target. So a failure here carries the service's own log and the ACL of
    # the directory the run died in, because those two answers are the whole diagnosis and neither is in the summary.
    $evidence = ''
    $logsDir = Join-Path $DataRoot 'Logs'
    foreach ($name in @('clinic-recovery.err.log', 'clinic-recovery.out.log', 'clinic-recovery.log')) {
      $logFile = Join-Path $logsDir $name
      if (Test-Path -LiteralPath $logFile) {
        $evidence = $evidence + "`n--- " + $logFile + " (last 40 lines) ---`n" + ((Get-Content -LiteralPath $logFile -Tail 40) -join "`n")
      }
    }
    if ($evidence -eq '') { $evidence = "`n(no service log under " + $logsDir + ")" }
    $filesDir = Join-Path $TargetDir 'files'
    $aclText = 'the files directory does not exist yet'
    if (Test-Path -LiteralPath $filesDir) { $aclText = (Invoke-Native -Exe 'icacls.exe' -ArgList @($filesDir) -Quiet).Output }
    # The state file, read directly: `Get-RecoveryStatus` fails the step when it cannot parse its answer, and a failure path must not be able to fail.
    $stateText = '(no state file at ' + $stateFile + ')'
    if (Test-Path -LiteralPath $stateFile) { $stateText = (Get-Content -LiteralPath $stateFile -Raw) }
    Fail 3 ('the run the service performed to have succeeded (' + $What + ')') ([string]$answer.state + ' / ' + [string]$answer.detail) ('The result is at ' + $resultsDir + '. The service''s log and the ACL of ' + $filesDir + ' follow, because a run that dies on a document after uploading the dump is either the account or the fixture, and the summary line cannot say which.' + $evidence + "`n--- icacls " + $filesDir + " ---`n" + $aclText + "`n--- state ---`n" + $stateText)
  }
  $dumpsAfter = @(Get-ChildItem -LiteralPath $hourly -Filter '*.dump.age' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
  $newDumps = @($dumpsAfter | Where-Object { $dumpsBefore -notcontains $_ })
  if ($newDumps.Count -lt 1) {
    Fail 3 ('a backup the service wrote by itself (' + $What + ')') ('before: [' + ($dumpsBefore -join ', ') + '] after: [' + ($dumpsAfter -join ', ') + ']') 'Nothing was run on the command line between the request and this check, so the only process that could have written one is the service.'
  }
  $beat = Get-Content -LiteralPath $heartbeat -Raw | ConvertFrom-Json
  if ($beat.outcome -ne 'success') { Fail 3 ('the heartbeat of the service''s run to say success (' + $What + ')') ($beat | ConvertTo-Json -Compress) 'The service writes the heartbeat after every attempt it performs.' }
  # The attempt id is not in the heartbeat. The service writes `{outcome, finished_at, reason, documents}` there - the file's age is what `/health/ready`
  # reads, and it overwrites the shell's version of the file a moment after the run - so comparing ids against it compares against nothing. The id lives
  # in the record the service keeps: the state file's `last_attempt`. Found the hard way: this assertion read the heartbeat and got an empty string.
  $attemptRecord = Get-RecoveryStatus -Step 3
  $recordedAttempt = [string]$attemptRecord.Json.state.last_attempt.attempt_id
  if ($recordedAttempt -ne [string]$answer.attempt_id) {
    Fail 3 ('the record to name the attempt the service answered with (' + $What + ')') ('state ' + $recordedAttempt + ', result ' + [string]$answer.attempt_id) 'Two different attempt ids mean the dump and the answer came from different runs, and the record is what an operator reads.'
  }
  return $newDumps
}

Head 3 'a clinic, created by the product, and two real backups of it: one from the CLI, one from the service'
# T092: the installation has no clinic until somebody makes one, and on this runner nothing does - `native-stack.ps1` brings up PostgreSQL, the schema
# and the API, and stops there. The restore leg then had nothing to restore and no user to come back, and the honest fix is the product's own creation
# path, not an INSERT: `dist/cli/bootstrap.js` is what a real installer runs, so what the backup contains is a clinic a real installation would have. A
# hand-seeded organisation would make the proof pass while testing this file's SQL instead of the product's.
Import-DotEnv -Path $envFile
$ownerPasswordFile = Join-Path $env:TEMP ('proof-owner-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.txt')
# The password is generated here and kept in a variable, not only in the file the bootstrap reads: stage 7 signs in as this owner through the API,
# and the clinic's first sign-in is the set-password step - so this variable is the only thing on the machine that can take it. A row that made a
# second password would be signing in with one the clinic does not have, and a row that printed it would put a clinic's credential in a CI log that
# outlives the machine.
$ownerPassword = [guid]::NewGuid().ToString('N') + 'Aa1!'
$ownerEmail = 'proof-owner@clinic.example'
[System.IO.File]::WriteAllText($ownerPasswordFile, $ownerPassword, (New-Object System.Text.UTF8Encoding($false)))
$env:OWNER_PASSWORD_FILE = $ownerPasswordFile
Say '    creating the clinic with the product''s own bootstrap (dist/cli/bootstrap.js)'
$bootstrap = Invoke-Native -Exe 'node.exe' -ArgList @($bootstrapCli, '--org-name', 'Proof Clinic', '--country', 'EG', '--owner-email', $ownerEmail, '--branch-name', 'Main')
Remove-Item -LiteralPath $ownerPasswordFile -Force -ErrorAction SilentlyContinue
Remove-Item -Path 'Env:OWNER_PASSWORD_FILE' -ErrorAction SilentlyContinue
if ($bootstrap.Code -ne 0) {
  Fail 3 'the product''s bootstrap to create a clinic' ('exit ' + $bootstrap.Code) 'Its own output is above. Without a clinic there is nothing for a backup to contain and nothing for a restore to bring back, so the restore leg would be proving an empty database.'
}
Say '    the clinic exists: an organisation, a branch and an owner'

# 079 (the upload blocker of 2026-12-23): a file in the uploads, put there before the backup, so that the run has to read it as the recovery service and
# the restore has to put it back. Without it this proof backed up an empty directory and could not tell a backup that took the patient's photos from one
# that silently skipped them - which is what an `(OI)R` grant on `Uploads` does to every file in a subdirectory, because `OI` inherits to files and not
# to containers. Synthetic content, no patient data, removed in step 7.
$syntheticDir = Join-Path (Join-Path $DataRoot 'Uploads') 'images\synthetic'
$syntheticName = 'roundtrip-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.jpg'
if (-not (Test-Path -LiteralPath $syntheticDir)) { New-Item -ItemType Directory -Path $syntheticDir -Force | Out-Null }
$syntheticFile = Join-Path $syntheticDir $syntheticName
[System.IO.File]::WriteAllBytes($syntheticFile, [byte[]](0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0xFF, 0xD9))
Say ('    a synthetic upload to prove the round trip: ' + $syntheticFile)
# #960: the prune, on a real target with more copies than the clinic keeps. Twenty-six older copies are written below the run's own stamp, so the run's
# copy is the newest and what the policy removes is this fixture - it can never touch the artifact stage 7 restores. The unit tests prove the policy; this
# proves the service called it on a tick, which is the difference between a function and a working product. The stamps are deliberately from January 2025:
# they are older than everything this proof writes, so "oldest first" has an unambiguous meaning.
$hourly = Join-Path $TargetDir 'hourly'
if (-not (Test-Path -LiteralPath $hourly)) { New-Item -ItemType Directory -Path $hourly -Force | Out-Null }
$seedBase = New-Object System.DateTime(2025, 1, 1, 0, 0, 0, [System.DateTimeKind]::Utc)
for ($seed = 0; $seed -lt 26; $seed++) {
  $seedStamp = $seedBase.AddHours($seed).ToString('yyyyMMddTHHmmssZ')
  [System.IO.File]::WriteAllBytes((Join-Path $hourly ($seedStamp + '.dump.age')), [byte[]](1..64))
  [System.IO.File]::WriteAllText((Join-Path $hourly ($seedStamp + '.manifest.json.age')), '{}')
}
Say ('    seeded 26 older copies in the target, so the prune has something to remove: ' + $hourly)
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
# The newest, not the first by name: the retention fixture below seeds copies with January 2025 stamps, so the first by name is a fixture and the run's own
# artifact is the last. Reporting the fixture as this run's dump would be a sentence about the wrong file.
$newestDump = $dumps | Sort-Object Name -Descending | Select-Object -First 1
Say ('    ' + $newestDump.Name + ' (' + [math]::Round($newestDump.Length / 1KB) + ' KB)')
if (-not (Test-Path -LiteralPath $heartbeat)) { Fail 3 'the heartbeat the service writes' $heartbeat 'The service writes it after every attempt; its absence means the service did not run the tick.' }
$beat = Get-Content -LiteralPath $heartbeat -Raw | ConvertFrom-Json
if ($beat.outcome -ne 'success') { Fail 3 'the heartbeat to say success' ($beat | ConvertTo-Json -Compress) 'The service records what the run did; a failed outcome here is the run disagreeing with its exit code.' }
Say ('    heartbeat: ' + (Get-Content -LiteralPath $heartbeat -Raw).Trim())
$status = Get-RecoveryStatus -Step 3
if ($status.Code -ne 0) { Fail 3 '`clinic-recovery status` to exit 0 after a good backup' ('exit ' + $status.Code + ': ' + $status.Raw) 'The state file is at ' + $stateFile + '.' }
if ($status.Json.verdict -ne 'ok') { Fail 3 'the verdict to be ok' $status.Json.verdict 'The service answered something other than ok after a successful run.' }

# #960: the scheduled tick pruned the target and the published status says what it removed and why. Twenty-seven copies went in (26 seeded and this run's
# own) and the clinic keeps 24, so three are gone - and the record has to name them, or an operator cannot tell a cap that ran from one that never did.
# The record is read from the product's own answer (`clinic-recovery status --json`, already in `$status.Json`) and not from `published\status.json`.
# The published document is written by the running service's loop; `once` updates the state the status command reads, so the file can lag a by-hand run by
# one tick. Reading the file here made this case fail on a machine where the prune had just removed four copies, which is the wrong kind of red.
$publishedStatus = $status.Json
$keptHourly = @(Get-ChildItem -LiteralPath $hourly -Filter '*.dump.age').Count
if ($keptHourly -gt 24) {
  Fail 3 'the run to prune the target to the clinic''s count' (($keptHourly) + ' hourly copies are still there, and the clinic keeps 24') 'The retention decision runs in the same tick that took this backup. 27 copies going in and 27 coming out means the tick never called it.'
}
$retention = $publishedStatus.retention
if ($null -eq $retention) { Fail 3 'the status to carry the retention record' ('the answer has no `retention` field: ' + ($publishedStatus | ConvertTo-Json -Compress -Depth 3)) 'The service records the count, the dates kept and every removal, and the status answer carries the same record; without it a build does not say what the disk keeps.' }
$removed = @($retention.removed)
if ($removed.Count -lt 1) { Fail 3 'the status to name what the prune removed' ($retention | ConvertTo-Json -Compress) 'Three copies were beyond the count, so a record with no removals is the service disagreeing with its own disk.' }
$byCount = @($removed | Where-Object { $_.reason -eq 'count' })
if ($byCount.Count -lt 1) { Fail 3 'at least one removal to say its reason was the count' (($removed | ForEach-Object { $_.reason }) -join ', ') 'A removal without a reason is the thing this replaces: `rclone delete --min-age` could not say why.' }
Say ('    the clinic keeps ' + $retention.counts.hourly + ' hourly and ' + $retention.counts.daily + ' daily; the prune removed ' + $removed.Count + ' (' + $byCount[0].reason + '): ' + $byCount[0].path + ' at ' + $byCount[0].removed_at)
Say ('    status: ' + $status.Json.verdict)

# The service's own backups: the first uploads the synthetic document, the second uploads the same document again and has to replace it.
$firstDump = Invoke-ServiceBackup -What 'the first backup, which uploads the synthetic document'
Say ('    the service took a backup as itself: ' + ($firstDump -join ', '))
$secondDump = Invoke-ServiceBackup -What 'a second backup of the same document, which has to replace the copy already on the disk'
Say ('    and a second one, replacing the document it already uploaded: ' + ($secondDump -join ', '))
# One copy on the disk, not two: a replace that silently writes beside the old file is a mirror that is really a pile, and retention would spend its life
# deleting duplicates of the same document.
$uploaded = @(Get-ChildItem -LiteralPath (Join-Path $TargetDir 'files') -Recurse -Filter ($syntheticName + '.age') -ErrorAction SilentlyContinue)
if ($uploaded.Count -ne 1) {
  Fail 3 'one encrypted copy of the document on the disk after two backups' ([string]$uploaded.Count + ' copies') 'Two runs uploaded the same document. One copy means the second replaced the first, which is what rclone does when the account may delete the file it replaces; two means the account may create but not replace, and every nightly backup after the first would fail on a real clinic.'
}
Say ('    one copy of the document on the disk, written by the second run: ' + $uploaded[0].FullName)
$serviceStatus = Get-RecoveryStatus -Step 3
if ($serviceStatus.Json.verdict -ne 'ok') { Fail 3 'the status after the service''s own backups to read ok' $serviceStatus.Json.verdict 'The record of the runs the service performed is the thing an operator reads.' }
Say ('    status: ' + $serviceStatus.Json.verdict)


# 4 - the disk that is not there, which is the failure a clinic never notices by itself
Head 4 'the disk gone'
# The disk is moved aside, not deleted. A detached disk comes back with its contents; deleting the directory deleted the dump and the manifest that steps 5
# and 6 then ask the key and the rehearsal to open, so this proof failed its own later steps by removing their evidence. The Docker drill has no
# disk-gone stage (`rehearse-local.sh` never detaches the target), so this order is exercised here and nowhere else - do not simplify it back to a delete.
$targetAside = $TargetDir + '.detached'
if (Test-Path -LiteralPath $targetAside) { Remove-Item -LiteralPath $targetAside -Recurse -Force }
Move-Item -LiteralPath $TargetDir -Destination $targetAside -Force
if (Test-Path -LiteralPath $TargetDir) { Fail 4 'the target to be gone while the disk is out' $TargetDir 'A run that still finds its disk is not the case this step exists for.' }
$missing = Invoke-Recovery -Command 'once'
if ($missing.Code -eq 0) {
  Fail 4 'a run to fail when the target is not there' 'it exited 0' 'A backup written to a directory that is not the clinic''s disk is the false success T071-01 exists for.'
}
Say ('    once: exit ' + $missing.Code)
$failedBeat = Get-Content -LiteralPath $heartbeat -Raw | ConvertFrom-Json
if ($failedBeat.outcome -ne 'failed') { Fail 4 'the heartbeat to say failed' ($failedBeat | ConvertTo-Json -Compress) 'A failed run that leaves a success heartbeat is a clinic told its data is safe when it is not.' }
if ($failedBeat.reason -ne 'backup-target') { Fail 4 'the reason to be backup-target' $failedBeat.reason 'The shell names its own refusal; the service carries it through rather than paraphrasing it.' }
Say ('    heartbeat: outcome=' + $failedBeat.outcome + ' reason=' + $failedBeat.reason)
$failing = Get-RecoveryStatus -Step 4
if ($failing.Code -eq 0) { Fail 4 'status to fail when the last run failed' 'it exited 0' 'A status that passes on a broken machine is the answer this service exists not to give.' }
if (($failing.Json.verdict -ne 'failing') -and ($failing.Json.verdict -ne 'blocked')) {
  Fail 4 'the verdict to be failing or blocked' $failing.Json.verdict 'The state file is at ' + $stateFile + '.'
}
Say ('    status: ' + $failing.Json.verdict)
$second = Invoke-Recovery -Command 'once'
$blocked = Get-RecoveryStatus -Step 4
if ($blocked.Json.verdict -ne 'blocked') { Fail 4 'two failures in a row to read as blocked' $blocked.Json.verdict 'One missed hour is a hiccup; two is a disk that is not there, and the answer has to say so.' }
Say ('    status after the second failure: ' + $blocked.Json.verdict)
# The disk comes back the way a disk comes back: with what was on it.
Move-Item -LiteralPath $targetAside -Destination $TargetDir -Force
$restored = @(Get-ChildItem -LiteralPath (Join-Path $TargetDir 'hourly') -Filter '*.dump.age' -ErrorAction SilentlyContinue)
if ($restored.Count -lt 1) { Fail 4 'the dump to be on the disk when it comes back' $TargetDir 'Steps 5 and 6 open this backup; a target that comes back empty is a disk that lost its data.' }
Say ('    the disk is back with ' + $restored.Count + ' dump(s)')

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
$rehearse = Invoke-Recovery -Command 'rehearse'
if ($rehearse.Code -ne 0) { Fail 6 'a restore into a scratch database to verify' ('exit ' + $rehearse.Code + ': ' + $rehearse.Output) 'The rehearsal writes the restore output into its log; the record says which objective failed.' }
$rehearsal = (Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json).rehearsal
if ($rehearsal.outcome -ne 'passed') { Fail 6 'the rehearsal to be recorded as passed' $rehearsal.outcome 'The state is at ' + $stateFile + '.' }
if (-not (Test-Path -LiteralPath $rehearsal.record_path)) { Fail 6 'the record to be written' $rehearsal.record_path 'A rehearsal whose result exists only in a JSON file is not evidence a person can keep.' }
$record = Get-Content -LiteralPath $rehearsal.record_path -Raw
if ($record -notmatch '\*\*Result: PASSED\*\*') { Fail 6 'the record to say PASSED' $record 'The recorder renders NOT MEASURED for a row nobody judged, and that is a failure of the rehearsal, not of the backup.' }
# The round trip itself: the file written in step 3 has to have come back. `verify-restore` compares the manifest's storage keys against what the restore
# put on disk, and reports the count it could not find; anything but zero is a backup that does not contain the clinic's uploads.
if ($record -notmatch 'none reported') { Fail 6 'the restored files to contain every upload the manifest lists' 'the record reports files it could not find' ('The synthetic file from step 3 was ' + $syntheticFile + '. A backup that cannot read a subdirectory of Uploads omits it silently; this row is where that becomes visible.') }
Say '    the restore holds every upload the manifest listed, the synthetic file among them'
Say ('    record: ' + $rehearsal.record_path)
Say ('    restored in ' + $rehearsal.restore_seconds + 's, newest dump ' + $rehearsal.rpo_seconds + 's old')


# T092: the identity the service actually runs as, and a destination change only it can apply.
#
# The service definition names an account; that is what was configured. The status document carries the account the process asked itself for at startup,
# so this compares the fact with the intent. Then it publishes a destination request from THIS process - the runner's own account, not the service's -
# and waits for the service to apply it. It can only be applied if `target-guard.sh` ran inside the service process, so a green row here is evidence
# about the identity rather than about the script. Every restore test before this one ran as SYSTEM, which proves nothing about the identity the product
# uses; this is the same rule applied to the destination.
$published = Join-Path $recoveryDir 'published\status.json'
$queue = Join-Path $recoveryDir 'requests'
$publishedDeadline = (Get-Date).AddSeconds(60)
while (-not (Test-Path -LiteralPath $published) -and (Get-Date) -lt $publishedDeadline) { Start-Sleep -Seconds 1 }
if (-not (Test-Path -LiteralPath $published)) {
  Fail 6 'the service to publish its status document' ('no file at ' + $published) 'The service writes it at startup and after every attempt; a missing file means it never started, or cannot write its own directory.'
}
$document = Get-Content -LiteralPath $published -Raw | ConvertFrom-Json
if ($document.service.account -ne 'NT SERVICE\clinic-recovery') {
  Fail 6 'the service to report the account it is actually running as' ([string]$document.service.account) 'The status document carries the account the process read from its own identity. Anything else means the service is not running as the account the definition names, which is the failure this row exists for.'
}
Say ('    the service runs as ' + $document.service.account + ', read from the process itself')

$second = $TargetDir + '-second'
if (-not (Test-Path -LiteralPath $second)) { New-Item -ItemType Directory -Path $second -Force | Out-Null }
$firstId = Publish-RecoveryRequest -Operation 'set_destination' -Value $second
$appliedDeadline = (Get-Date).AddSeconds(120)
$appliedPath = ''
while ((Get-Date) -lt $appliedDeadline) {
  Start-Sleep -Seconds 2
  if (-not (Test-Path -LiteralPath $published)) { continue }
  $current = Get-Content -LiteralPath $published -Raw | ConvertFrom-Json
  if ($null -ne $current.settings -and $current.settings.path -eq $second) { $appliedPath = $current.settings.path; break }
}
if ($appliedPath -ne $second) {
  Fail 6 'the service to apply a destination change published from outside it' ([string]$appliedPath) 'The request is a file in Recovery\requests; the service claims it between runs, validates the destination with target-guard.sh under its own identity, and writes its settings document. A request that is never applied means one of those three did not happen - read Recovery\logs and the service log.'
}
Say ('    a destination published from outside was applied by the service: ' + $appliedPath)
$revertId = Publish-RecoveryRequest -Operation 'set_destination' -Value $TargetDir
$revertDeadline = (Get-Date).AddSeconds(120)
$reverted = ''
while ((Get-Date) -lt $revertDeadline) {
  Start-Sleep -Seconds 2
  if (-not (Test-Path -LiteralPath $published)) { continue }
  $current = Get-Content -LiteralPath $published -Raw | ConvertFrom-Json
  if ($null -ne $current.settings -and $current.settings.path -eq $TargetDir) { $reverted = $current.settings.path; break }
}
if ($reverted -ne $TargetDir) {
  Fail 6 'the destination to be put back after the proof' ([string]$reverted) 'The proof changed the clinic''s destination to prove the change works; leaving it changed would make every later step write to a directory this job made up.'
}
Say ('    the destination was put back to ' + $reverted)


# 7 - a restore from a backup the product made
#
# T092 (#600). The rehearsal proves a backup can be read. This proves the other half: that a clinic which loses its data gets it back through the
# product's own path - a request in Recovery\requests, the service doing the swap, and the clinic answering afterwards - and that the row written after
# the backup is gone, which is the only honest way to show a restore restored something rather than left everything alone.
Head 7 'a restore from a backup the product made'
$ownerUrl = Get-LibpqUrl (Get-DotEnvValue $envFile 'DATABASE_MIGRATION_URL')
$bypassUrl = Get-LibpqUrl (Get-DotEnvValue $envFile 'DATABASE_BYPASS_URL')
if ($ownerUrl -eq '' -or $bypassUrl -eq '') {
  Fail 7 'the owner and bypass connection strings in the installation''s .env' ('owner=' + $ownerUrl + ' bypass=' + $bypassUrl) 'The restore runs on the owner connection; without it nothing can be swapped.'
}
$psqlCandidates = @((Join-Path $DataRoot 'Host\pgsql\bin\psql.exe'), (Join-Path $hostBin '..\pgsql\bin\psql.exe'))
$psqlExe = $psqlCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($null -eq $psqlExe -or -not (Test-Path -LiteralPath $psqlExe)) {
  Fail 7 'psql.exe to ask the database about the restore' ([string]$psqlExe) 'Without it this leg cannot check its own result, and a check that cannot run is not a pass.'
}

# One read, with its exit code and its own words. `-Quiet` on a read whose answer is asserted is how this stage first failed with `org= branch=` and
# nothing else: an empty answer and a broken connection printed the same sentence, and neither said which had happened. A read that cannot say what went
# wrong is not evidence.
function Read-Scalar {
  param([string]$Url, [string]$Sql, [string]$What)
  $result = Invoke-Native -Exe $psqlExe -ArgList @('-X', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-tAc', $Sql, $Url) -Quiet
  if ($result.Code -ne 0) {
    Fail 7 ('the database to answer ' + $What) ('psql exit ' + $result.Code + ': ' + $result.Output) ('The connection string came from ' + $envFile + '; the statement was: ' + $Sql)
  }
  return $result.Output.Trim()
}

# The row that exists only after the backup. If it survives the restore, nothing was restored.
$afterId = [guid]::NewGuid().ToString()
$orgId = Read-Scalar -Url $ownerUrl -Sql 'SELECT id FROM organizations LIMIT 1' -What 'the organisation stage 3 created'
$branchId = Read-Scalar -Url $ownerUrl -Sql 'SELECT id FROM branches LIMIT 1' -What 'the branch stage 3 created'
if ($orgId -eq '' -or $branchId -eq '') {
  Fail 7 'an organisation and a branch to put the post-backup row under' ('org=' + $orgId + ' branch=' + $branchId) 'Stage 3 creates the clinic with dist/cli/bootstrap.js; an empty answer here means that step wrote nothing, or this leg is reading a different installation.'
}
$insertSql = "INSERT INTO patients (id, organization_id, branch_id, patient_number, first_name, last_name, phone, preferred_language, updated_at) VALUES ('$afterId', '$orgId', '$branchId', 'PROOF-AFTER', 'After', 'Backup', '+200000000000', 'en', now())"
$insert = Invoke-Native -Exe $psqlExe -ArgList @('-X', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-c', $insertSql, $ownerUrl) -Quiet
if ($insert.Code -ne 0) {
  Fail 7 'a patient row written after the backup' ('psql exit ' + $insert.Code + ': ' + $insert.Output) ('The restore leg needs a row the backup cannot contain; without it the assertion below would pass on a restore that did nothing. The statement was: ' + $insertSql)
}
$rowAfterBackup = Read-Scalar -Url $bypassUrl -Sql "SELECT count(*) FROM patients WHERE patient_number = 'PROOF-AFTER'" -What 'the post-backup row it just wrote'
if ($rowAfterBackup -ne '1') {
  Fail 7 'the post-backup row to be there before the restore' ([string]$rowAfterBackup) 'It was just inserted on the owner connection; reading it back as the bypass role proves the read the assertion below uses.'
}
Say '    a patient row written after the backup is present (PROOF-AFTER)'

$dumps = @(Get-ChildItem -LiteralPath (Join-Path $TargetDir 'hourly') -Filter '*.dump.age' -ErrorAction SilentlyContinue | Sort-Object Name)
if ($dumps.Count -eq 0) {
  Fail 7 'a backup in hourly\ to restore from' $TargetDir 'Step 3 wrote one; if it is gone, the restore leg has nothing to restore and that is the finding.'
}
$artifact = 'hourly/' + $dumps[$dumps.Count - 1].Name
Say ('    restoring ' + $artifact + ' through a request published the way the product publishes it')

$restoreRequest = Publish-RecoveryRequest -Operation 'restore' -Value $artifact -Operator 'prove-recovery@clinic.example' -Reason 'the CI restore leg: a real backup restored through the product'
$restoresDir = Join-Path $recoveryDir 'restores'
$restoreDeadline = (Get-Date).AddMinutes(15)
$restoreRecord = $null
$restoreFile = ''
while ((Get-Date) -lt $restoreDeadline) {
  Start-Sleep -Seconds 5
  if (-not (Test-Path -LiteralPath $restoresDir)) { continue }
  # Listed where a failure to list is a failure: a directory this loop cannot read is not a directory with no restore in it, and the silence would
  # turn "the records are unreadable" into "the service never claimed the request" - the wrong answer, from the same fifteen minutes.
  $restoreFiles = @()
  try { $restoreFiles = @(Get-ChildItem -LiteralPath $restoresDir -Filter '*.json' -ErrorAction Stop) }
  catch { Fail 7 'the restore records directory to be listable' ($_.Exception.Message) ('The service files every restore under ' + $restoresDir + '; a scan that cannot read it is not evidence that no record is there.') }
  foreach ($file in $restoreFiles) {
    $candidate = $null
    try { $candidate = Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json }
    catch { Say ('    ' + $file.FullName + ' is there but not readable yet: ' + $_.Exception.Message); continue }
    if ($null -ne $candidate -and $candidate.request_id -eq $restoreRequest) { $restoreRecord = $candidate; $restoreFile = $file.FullName; break }
  }
  if ($null -ne $restoreRecord) { break }
}
if ($null -eq $restoreRecord) {
  Fail 7 'the service to write a restore record for the request' ('no record for ' + $restoreRequest + ' in ' + $restoresDir) 'The service claims requests between runs and files every restore in Recovery\restores. No record means the request was never claimed: read the service log and Recovery\requests.'
}
if ($restoreRecord.phase -ne 'completed') {
  Fail 7 'the restore to complete' ([string]$restoreRecord.phase + ' / ' + [string]$restoreRecord.reason_code + ' / ' + [string]$restoreRecord.detail) ('The record is at ' + $restoresDir + ' and the next step it names is: ' + [string]$restoreRecord.next_step)
}
Say ('    the restore completed: ' + $restoreRecord.restore_id + ', backup taken ' + $restoreRecord.point_in_time + ', by ' + $restoreRecord.operator)

# The row written after the backup must be gone, and the clinic's own rows must still be there.
$after = Read-Scalar -Url $bypassUrl -Sql "SELECT count(*) FROM patients WHERE patient_number = 'PROOF-AFTER'" -What 'whether the post-backup row survived'
if ($after -ne '0') {
  Fail 7 'the post-backup row to be gone after the restore' ([string]$after) 'The backup was taken before that row existed. If it is still there, the live database was not replaced by the backup and the record above is wrong.'
}
$users = Read-Scalar -Url $bypassUrl -Sql 'SELECT count(*) FROM users' -What 'the users the restore brought back'
if ([int]$users -lt 1) {
  Fail 7 'the clinic''s own users to be back after the restore' ([string]$users) 'A restore that empties the user table is a clinic nobody can sign in to; this is the row that says the data came back.'
}
Say ('    the post-backup row is gone and ' + $users + ' user(s) came back')

# The copy the restore kept must be openable: a way back nobody can open is a file, not a way back.
$aside = [string]$restoreRecord.names.aside_database
if ($aside -eq '') {
  Fail 7 'the restore record to name the copy it kept' 'no aside_database' 'The record is what tells an operator where the previous data is; without the name there is nothing to put back.'
}
$asideBuilder = [System.UriBuilder]::new($ownerUrl)
$asideBuilder.Path = '/' + $aside
$asideAnswer = Invoke-Native -Exe $psqlExe -ArgList @('-X', '-q', '-w', '-tAc', 'SELECT 1', $asideBuilder.Uri.AbsoluteUri) -Quiet
if ($asideAnswer.Code -ne 0) {
  Fail 7 ('the kept copy ' + $aside + ' to accept connections') ('exit ' + $asideAnswer.Code + ': ' + $asideAnswer.Output) 'The write freeze is set on the live database and travels with it when it is renamed. The swap unfreezes the copy; if it did not, the way back is a database nobody can open.'
}
Say ('    the previous database is kept as ' + $aside + ' and accepts connections')

# The clinic answers again: the API on the restored database, not a 502 behind a gateway.
$port = Get-DotEnvValue $envFile 'PORT'
if ($port -eq '') { $port = '5000' }
$healthUrl = 'http://127.0.0.1:' + $port + '/health/ready'
$healthy = $false
$lastHealthError = 'no attempt was made'
# The answer, not just the refusal. A 503 from `/health/ready` carries the dependencies the API could not reach (`{"failing":["storage"]}`), and three
# minutes of "not answering yet" says nothing about which one - which is how a completed restore that left the clinic unable to store a document read as
# a generic timeout. The body is printed when it changes, so a stuck dependency is one line and not thirty-six.
$lastHealthBody = ''
$previousHealthBody = ''
$healthDeadline = (Get-Date).AddMinutes(3)
while ((Get-Date) -lt $healthDeadline) {
  try {
    $answer = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 10
    if ($answer.StatusCode -eq 200) { $healthy = $true; break }
    $lastHealthError = 'HTTP ' + [int]$answer.StatusCode
    $lastHealthBody = [string]$answer.Content
  }
  catch {
    # The refusal, not the silence: a clinic that never answers and a clinic whose API answers 500 for three minutes read the same in the assertion
    # below, and this is the one line that tells them apart. The body is kept too - a 503 from `/health/ready` names the dependencies it could not reach,
    # and three minutes of "not answering yet" says nothing about which one (run 52092757971: `failing:["storage"]`).
    $lastHealthError = $_.Exception.Message
    # `ErrorDetails` carries the response body on both PowerShell 5.1 and 7; the status comes off the response when there is one.
    $lastHealthBody = ''
    if ($null -ne $_.ErrorDetails -and $_.ErrorDetails.Message) { $lastHealthBody = [string]$_.ErrorDetails.Message }
    Say ('    the clinic is not answering yet: ' + $lastHealthError)
    if ($lastHealthBody -ne '' -and $lastHealthBody -ne $previousHealthBody) {
      Say ('      it said: ' + $lastHealthBody)
      $previousHealthBody = $lastHealthBody
    }
  }
  Start-Sleep -Seconds 5
}
if (-not $healthy) {
  $said = [string]$lastHealthError
  if ($lastHealthBody -ne '') { $said = $said + ' and it said: ' + $lastHealthBody }
  Fail 7 ('the clinic to answer on ' + $healthUrl + ' after the restore') ('no 200 within three minutes; last refusal: ' + $said) 'The restore activates the installation, so a clinic that does not answer is a restore that left it unusable. Read the API log and Recovery\restores for the record.'
}
$readyAt = (Get-Date).ToUniversalTime()
Say ('    the clinic answers on ' + $healthUrl + ' on the restored database')

# 079 (#1034): the fence's cost, measured on this machine rather than estimated. The restore record carries the two timestamps of the fence itself, and
# the answer above is the first moment the clinic could serve again - which is the number an operator cares about, and the one the PR quotes. Both are
# printed so the run carries them; a run that fences without recording it cannot measure its own downtime, so the absence of the steps is a failure.
# The record is written twice: `finish()` files it the moment the restore completes, and the `finally` adds `writers-started` once the services are
# running again and re-files it. The proof can read the file inside that window - it did, on the first run of this row, and failed a restore that had
# fenced correctly - so it waits for the second write rather than calling a restore that is still finishing one that never fenced.
$finalRecord = $restoreRecord
$recordDeadline = (Get-Date).AddSeconds(60)
while ((Get-Date) -lt $recordDeadline) {
  if ($restoreFile -ne '') {
    try { $finalRecord = Get-Content -LiteralPath $restoreFile -Raw | ConvertFrom-Json }
    catch {
      # Said rather than swallowed: a record this loop cannot read is why the steps below may be missing, and the sentence has to name that instead of
      # leaving a reader to guess whether the fence did not run or the file could not be opened.
      Say ('    the restore record could not be read while waiting for writers-started: ' + $_.Exception.Message + ' - judging the steps from the copy read earlier')
      $finalRecord = $restoreRecord
    }
  }
  if (@(@($finalRecord.steps) | Where-Object { $_.name -eq 'writers-started' }).Count -gt 0) { break }
  Start-Sleep -Seconds 2
}
$stoppedStep = @(@($finalRecord.steps) | Where-Object { $_.name -eq 'writers-stopped' } | Select-Object -First 1)
$startedStep = @(@($finalRecord.steps) | Where-Object { $_.name -eq 'writers-started' } | Select-Object -First 1)
# An empty array is not `$null`: `@(... | Select-Object -First 1)` gives one when nothing matched, so the guard has to ask the count. Without this a
# never-fenced restore died on a conversion error instead of the sentence naming the steps it did see.
if ($stoppedStep.Count -eq 0 -or $startedStep.Count -eq 0) {
  Fail 7 'the restore record to say when the clinic was stopped and started again' ('its steps are: ' + ((@($finalRecord.steps) | ForEach-Object { [string]$_.name }) -join ', ')) 'The fence is what keeps the API from holding a pool across the rename. A restore that ran without those two steps either did not fence or did not record it, and either way the downtime cannot be measured.'
}
$fenceSeconds = ([datetime]$startedStep.at - [datetime]$stoppedStep.at).TotalSeconds
$outageSeconds = ($readyAt - [datetime]$stoppedStep.at).TotalSeconds
# What is measured, and what is not, said in the line itself: the fence's own length is `writers-stopped` to `writers-started`, and the start verifies
# every service RUNNING before it records that step - so all three services are up at the fence number. The API's own health answer is the second
# number. The gateway's HTTP answer after activation is **not** measured here; nothing in this proof requests `https://clinic.local` after the restore,
# and claiming otherwise would be the kind of line this file exists to avoid.
Say ('  measured: the fence itself was ' + [math]::Round($fenceSeconds, 1) + 's (writers-stopped to writers-started, and the start verifies all three services RUNNING), and the API answered health again ' + [math]::Round($outageSeconds, 1) + 's after the stop; the gateway''s own HTTP answer after activation is not measured here')

# And the app can use the folder it was given. The deciding row is the readiness answer itself: its storage condition is `LocalFileStorage.ready()`, the
# API's own create-and-check against `UPLOAD_DIR` running as the API - which is why it went red this morning with `failing:["storage"]` and a green here is
# the product proving it can write, not a script describing the ACL. A 200 whose body still names `storage` would be the app saying the directory is
# unusable while the status line reads fine, so the body is read rather than the status code alone.
$healthAnswer = $null
try { $healthAnswer = $answer.Content | ConvertFrom-Json }
catch { Fail 7 'the readiness answer to be JSON' ([string]$answer.Content) 'This row reads the answer; a body that is not JSON cannot say whether the clinic can use its documents folder.' }
if ($null -ne $healthAnswer -and $null -ne $healthAnswer.error -and $null -ne $healthAnswer.error.failing -and (@($healthAnswer.error.failing) -contains 'storage')) {
  Fail 7 'the clinic to be able to use its documents folder' ('the readiness answer named: ' + (@($healthAnswer.error.failing) -join ', ')) 'The restore moved a directory into place that the API cannot write; the folder took the service''s permissions instead of the clinic''s.'
}
Say '    the clinic can use its documents folder (the readiness answer names no failing dependency)'

# And it can read the record of the last backup (#956). That file is written by the service into `Recovery\published`, the one directory under
# Recovery the API is granted read on, and until that grant was applied the answer here was `unreadable` with `open-failed:EPERM` on every native
# installation - a clinic that cannot tell whether it has backups. The body is the evidence: this is the API saying it opened the file itself, not a
# script describing an ACL.
# The record is at the top of the body on some answers and under `data` on others. The run of 2026-12-27 answered
# `{"status":"success","data":{"status":"ready","backup":{"state":"fresh","age_seconds":8,...}}}`, so it is read from either shape rather than from the
# one this row assumed first - the first version of it failed on a machine where the answer was exactly right, which is what a guessed shape buys.
$backupAnswer = $healthAnswer.backup
if ($null -eq $backupAnswer -and $null -ne $healthAnswer.data) { $backupAnswer = $healthAnswer.data.backup }
if ($null -eq $backupAnswer -or $null -eq $backupAnswer.state) {
  Fail 7 'the readiness answer to carry the backup record' ([string]$answer.Content) 'The API reports how fresh the last backup is on every installation with a heartbeat path; a body without it means the answer changed shape, and this row cannot be skipped into passing.'
}
if (@('fresh', 'stale') -notcontains [string]$backupAnswer.state) {
  Fail 7 'the API to read the record of the last backup' ([string]$backupAnswer.state + ' / ' + [string]$backupAnswer.reason) 'This proof runs backups before it restores, so the record exists and is recent. `unreadable` means the API opened a file it has no right to - the heartbeat sits in Recovery\published, the directory it is granted - and `not-configured` means the installation never named the file.'
}
Say ('    the clinic can read its backup record (' + [string]$backupAnswer.state + ', ' + [string]$backupAnswer.age_seconds + 's old)')

# And it can save a document, not merely answer. Run 52097131589 completed a restore and then answered `/health/ready` with `failing:["storage"]` for
# three minutes, because the directory that took the name carried the recovery service's entries and not the clinic's. The readiness answer above is the
# API's own write probe at the root of the folder; this row is the clinic's own path for a document - a signed-in owner, `POST /documents/upload`, a key
# three directories deep, the file on disk in the Uploads the restore put back, and the same bytes back through the API. That is the row the clinic's
# report was missing: an ACL whose entries said the app could write, and an app that answered EPERM on its first photo. A grant names an account; it
# does not say that a request from that account can create a directory inside the one it names, and the readiness probe creates its file at the root.
#
# The proof signs in AFTER the restore, which is the only order that works: the restore moves the installation's session epoch, so a token minted
# before it is refused by `authenticate` - and a row that reused one would be red about the epoch instead of about the folder.
$apiBase = 'http://127.0.0.1:' + $port + '/api/v1/'
$apiClient = New-ApiClient -BaseAddress $apiBase
# The directory the clinic configured, read from the installation's own .env rather than assumed: that is the folder the restore replaced, and a row
# that looked in `DataRoot\Uploads` because the installer puts it there would be right on this machine and wrong on the first installation that named
# another one. The fallback is the installer's own value, so an .env without the key still asks about the folder the product would write to.
$uploadsRoot = Get-DotEnvValue $envFile 'UPLOAD_DIR'
if ($uploadsRoot -eq '') { $uploadsRoot = Join-Path $DataRoot 'Uploads' }
Say ('    the clinic''s documents folder, as its .env names it: ' + $uploadsRoot)
# A JPEG by its first three bytes, which is all `detectFileType` reads, plus a tail so the file is not a two-byte answer. Synthetic content: no
# patient's photograph goes through a CI runner.
$uploadBytes = [byte[]](0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9)
$uploadName = 'proof-upload-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.jpg'
$uploadPatientId = ''
$uploadDocumentId = ''
$storedFile = ''
# Every document this row creates, so the clean-up removes what it made and not what it hoped it made. The negative leg below adds two more answers
# to this list - the one that must be refused, and the one that must succeed after the write is given back.
$uploadedDocuments = @()
# The account the installer grants the folder to, named once: the deny, the evidence and the clean-up all have to be about the same principal.
$apiAccount = 'NT SERVICE\clinic-api'

# The evidence a failed row carries, because the summary line cannot say which half of it is true: the directory's own entries, the account the API
# runs as, and - when the API answered with something other than a document - its body, which the caller prints beside this. The clinic's report was
# an ACL that said write and an upload that said EPERM, and a row that prints only the first half of that is a row nobody can act on.
function Get-UploadEvidence {
  param([string]$Path)
  $acl = 'the directory is not there'
  if (Test-Path -LiteralPath $Path) { $acl = (Invoke-Native -Exe 'icacls.exe' -ArgList @($Path) -Quiet).Output.Trim() }
  $apiService = Get-CimInstance -ClassName Win32_Service -Filter "Name='clinic-api'" -ErrorAction SilentlyContinue
  if ($null -eq $apiService) { $account = 'clinic-api is not registered on this machine' }
  else { $account = [string]$apiService.StartName }
  # And the application's own words. A 500 from the upload carries `Internal Server Error` and a reference and nothing else, so the reason it could
  # not write is only in its log - which is the same reason stage 3 reads the recovery service's log on a failed run rather than trusting the summary.
  $logsDir = Join-Path $DataRoot 'Logs'
  $apiLog = ''
  foreach ($name in @('clinic-api.err.log', 'clinic-api.out.log')) {
    $logFile = Join-Path $logsDir $name
    if (Test-Path -LiteralPath $logFile) { $apiLog = $apiLog + "`n--- " + $logFile + " (last 25 lines) ---`n" + ((Get-Content -LiteralPath $logFile -Tail 25) -join "`n") }
  }
  if ($apiLog -eq '') { $apiLog = "`n(no API log under " + $logsDir + ")" }
  return ("`n--- icacls " + $Path + " ---`n" + $acl + "`n--- the account clinic-api logs on as ---`n" + $account + $apiLog)
}

# The directories under the clinic's documents folder that carry a deny for one account, by name or by SID - the two shapes
# `install-recovery-service.ps1` compares, because `Get-Acl` hands back a SecurityIdentifier where `icacls` writes the name. **Recursive**, and that
# is the point: a deny written with `(OI)(CI)` lands on the children that already exist as well as on the directory, so removing it from the parent
# leaves a folder that still refuses the application - which is exactly what run 52237407947 did, with the re-upload answering 500 after the parent
# read clean. A deny left anywhere under here is a clinic that cannot save a document, so every caller fails on a non-empty answer rather than
# tidying it away.
function Get-DenyEntriesFor {
  param([string]$Path, [string]$Account, [int]$Step)
  $sid = ''
  try { $sid = (New-Object System.Security.Principal.NTAccount($Account)).Translate([System.Security.Principal.SecurityIdentifier]).Value }
  catch { Fail $Step ($Account + ' to be an account this machine can resolve') $_.Exception.Message 'The deny this stage writes names that account, so the check that it is gone cannot be asked without resolving it - and a check that cannot be asked is not a pass.' }
  $directories = @($Path)
  try { $directories = @($Path) + @(Get-ChildItem -LiteralPath $Path -Recurse -Directory -ErrorAction Stop | Select-Object -ExpandProperty FullName) }
  catch { Fail $Step ('every directory under ' + $Path + ' to be readable for the deny check') ($_.Exception.Message) 'A scan that cannot read part of the tree is not evidence that no deny is left in it.' }
  $found = @()
  foreach ($directory in $directories) {
    foreach ($entry in @((Get-Acl -LiteralPath $directory).Access)) {
      if ($entry.AccessControlType -ne 'Deny') { continue }
      if (($entry.IdentityReference.Value -eq $Account) -or ($entry.IdentityReference.Value -eq $sid)) { $found = @($found) + @($directory) }
    }
  }
  return $found
}

# The entries a directory carries for one account that are its own rather than inherited. The negative row below writes a deny on a directory and
# gives the write back by removing it, and that only works where the account has nothing of its own to lose - see the comment on the deny for the
# run that measured what happens otherwise. This is the pre-condition, asked before anything is written.
function Get-ExplicitEntriesFor {
  param([string]$Path, [string]$Account, [int]$Step)
  $sid = ''
  try { $sid = (New-Object System.Security.Principal.NTAccount($Account)).Translate([System.Security.Principal.SecurityIdentifier]).Value }
  catch { Fail $Step ($Account + ' to be an account this machine can resolve') $_.Exception.Message 'The deny this stage writes names that account, so the check on where it is safe to write it cannot be asked without resolving it.' }
  return @((Get-Acl -LiteralPath $Path).Access | Where-Object {
    if ($_.IsInherited) { return $false }
    ($_.IdentityReference.Value -eq $Account) -or ($_.IdentityReference.Value -eq $sid)
  })
}

$signIn = Invoke-ApiJson -Client $apiClient -Method 'POST' -Path 'auth/login' -Body @{ email = $ownerEmail; password = $ownerPassword }
Say ('    the clinic answered the sign-in with ' + $signIn.Status + ': ' + [string]$signIn.Json.message)
if ($signIn.Status -ne 200) {
  Fail 7 'the owner to be able to sign in through the clinic''s own API' ([string]$signIn.Status + ' ' + $signIn.Body) ('The clinic answers on ' + $healthUrl + ', so this is the sign-in itself. The account is ' + $ownerEmail + ', created by dist/cli/bootstrap.js in stage 3; the API''s own log under ' + (Join-Path $DataRoot 'Logs') + ' names the reason when the body does not.')
}
$signInData = $signIn.Json.data
if ($null -eq $signInData) {
  Fail 7 'the sign-in answer to carry a data object' $signIn.Body 'Every answer in this API is `{status, message, data}`; a body without `data` is not a sign-in answer, and a row that read it as one would assert on null.'
}

# The three first-run answers, and which of them this machine can produce. `password_change_required` is the one it makes: the bootstrap creates the
# owner with `must_change_password`, so the first sign-in is a single-use token for the set-password screen and no session at all - which is why the
# password is a variable. `factor_required` needs an enrolled second factor and a code to type, and a bootstrapped owner has neither; `choose_clinic`
# needs a person who belongs to more than one clinic, and this owner belongs to the one the bootstrap made. Neither of those two can be exercised on
# this runner, so each is a failure that names its branch rather than a step the row pretends to have taken.
if ($null -ne $signInData.password_change) {
  $chosenPassword = 'Proof-' + [guid]::NewGuid().ToString('N').Substring(0, 10) + 'Aa1!'
  Say ('    the first-run branch: a first-time password, so the sign-in is a set-password token and no session (' + [string]$signIn.Json.message + ')')
  $setPassword = Invoke-ApiJson -Client $apiClient -Method 'POST' -Path 'auth/reset-password' -Body @{ token = [string]$signInData.password_change.token; newPassword = $chosenPassword }
  Say ('    the clinic answered the set-password step with ' + $setPassword.Status + ': ' + [string]$setPassword.Json.message)
  if ($setPassword.Status -ne 200) {
    Fail 7 'the first-run set-password step to open the session' ([string]$setPassword.Status + ' ' + $setPassword.Body) 'The sign-in answered `password_change_required` and handed a single-use token for exactly this call. A refusal here is the clinic unable to take its own first password, and nothing below can run without the session it would have opened.'
  }
  $signInData = $setPassword.Json.data
  if ($null -eq $signInData) {
    Fail 7 'the set-password answer to carry the session' $setPassword.Body 'This row reads the token out of `data`; an answer without one leaves nothing to sign the upload with.'
  }
}
elseif ($null -ne $signInData.challenge) {
  Fail 7 'the owner to sign in with the password alone' ([string]$signInData.challenge + ' / ' + [string]$signIn.Json.message) 'The bootstrap creates an owner with no second factor, so this is the product asking for a code nobody on this machine can read. The row cannot take that step, and a row that skipped it would be asserting about a session it never had.'
}
elseif ($null -ne $signInData.choose) {
  Fail 7 'the owner to belong to the one clinic the bootstrap made' (($signInData.choose.memberships | ConvertTo-Json -Compress -Depth 4)) 'The chooser branch needs a person to pick a clinic between, and the account this proof creates belongs to one. Seeing this answer means the installation has more memberships than this row knows how to choose between.'
}
$apiToken = [string]$signInData.token
if ($apiToken -eq '') {
  Fail 7 'a session token to sign the upload with' ([string]$signIn.Json.message) 'The sign-in answered 200 without a token in `data`; every row below depends on it.'
}
Say ('    signed in as ' + $ownerEmail + ' (' + $apiToken.Length + '-character token, expires in ' + [string]$signInData.expires_in + 's)')

# The document needs a patient, and the restore brought back a clinic with none: the backup was taken of the clinic the bootstrap made, and the
# bootstrap makes no patient. The row is inserted on the owner connection the way this stage already writes its post-backup patient - the subject of
# this row is the file the API writes, not the patient, and a patient created through the API would be a second product path failing before the one
# under test.
$uploadPatientId = [guid]::NewGuid().ToString()
$patientSql = "INSERT INTO patients (id, organization_id, branch_id, patient_number, first_name, last_name, phone, preferred_language, updated_at) VALUES ('$uploadPatientId', '$orgId', '$branchId', 'PROOF-UPLOAD', 'Upload', 'Proof', '+200000000001', 'en', now())"
$patient = Invoke-Native -Exe $psqlExe -ArgList @('-X', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-c', $patientSql, $ownerUrl) -Quiet
if ($patient.Code -ne 0) {
  Fail 7 'a patient for the document to belong to' ('psql exit ' + $patient.Code + ': ' + $patient.Output) ('The statement was: ' + $patientSql)
}

# The clinic caches the installation state inside the process for thirty seconds (`installation-state.repository.ts`, CACHE_MS), so for up to half
# a minute after the restore's activation it still answers `errors.recovery_mode` to a write. Run 52235164994 is that window: the arm at 06:06:04,
# the restore recorded as completed at 06:06:11, and this upload refused at 06:06:13. That is a documented delay and not a refusal of the folder, so
# the row waits it out - but only that one code is tolerated and every other answer ends the wait, each refusal is printed rather than slept past,
# and a clinic that is still read-only when the deadline passes is the failure below with the last body it gave.
$upload = $null
$uploadDeadline = (Get-Date).AddSeconds(60)
$readOnly = 0
while ((Get-Date) -lt $uploadDeadline) {
  $upload = Invoke-ApiUpload -Client $apiClient -Path 'documents/upload' -Token $apiToken -Fields @{ patient_id = $uploadPatientId; category = 'other'; title = 'prove-recovery round trip' } -FileName $uploadName -Bytes $uploadBytes -MimeType 'image/jpeg'
  $refusalCode = ''
  if ($null -ne $upload.Json -and $null -ne $upload.Json.error) { $refusalCode = [string]$upload.Json.error.code }
  if (($upload.Status -ne 503) -or ($refusalCode -ne 'recovery_mode')) { break }
  $readOnly = $readOnly + 1
  Say ('    the clinic is still read-only in this process: ' + $upload.Body)
  Start-Sleep -Seconds 5
}
Say ('    the clinic answered the upload with ' + $upload.Status + ': ' + $upload.Body)
if ($readOnly -gt 0) {
  Say ('    it refused ' + $readOnly + ' time(s) with `recovery_mode` before the activation reached the running process, and then answered')
}
if ($upload.Status -ne 201) {
  Fail 7 'the clinic to save a document through its own API' ([string]$upload.Status + ' ' + $upload.Body) ('This is the clinic''s own upload path: POST /api/v1/documents/upload as ' + $ownerEmail + ' with a ' + $uploadBytes.Length + '-byte JPEG for patient ' + $uploadPatientId + '. The API writes it under ' + $uploadsRoot + ', three directories below it. A 503 `errors.recovery_mode` that never clears means the restore''s activation never reached this process; anything else is the folder or the account, and both follow.' + (Get-UploadEvidence -Path $uploadsRoot))
}
$uploadDocumentId = [string]$upload.Json.data.id
if ($uploadDocumentId -eq '') {
  Fail 7 'the upload answer to name the document' $upload.Body 'The row finds the file on disk by the id the product recorded; an answer without one leaves the assertion with nothing to look for.'
}

# The file on disk, found by the id the product recorded rather than by a path this script composed. `documentKey` builds
# `<organisation>/<patient>/<year>/<document><ext>`, and a row that recomposed that string would pass on a file the API wrote somewhere else - which
# is the class of row this one replaces.
$onDisk = @()
try { $onDisk = @(Get-ChildItem -LiteralPath $uploadsRoot -Recurse -File -Filter ($uploadDocumentId + '.*') -ErrorAction Stop) }
catch { Fail 7 'the restored Uploads to be searchable for the document' ($_.Exception.Message) ('A scan that cannot read ' + $uploadsRoot + ' is not evidence that the file is not there.' + (Get-UploadEvidence -Path $uploadsRoot)) }
if ($onDisk.Count -ne 1) {
  Fail 7 'the document to be on disk in the restored Uploads' ([string]$onDisk.Count + ' file(s) named ' + $uploadDocumentId + '.* under ' + $uploadsRoot) ('The API answered 201 and named document ' + $uploadDocumentId + '. A save that answers and writes nothing is the false success this row exists for.' + (Get-UploadEvidence -Path $uploadsRoot))
}
$storedFile = $onDisk[0].FullName
$storedBytes = [System.IO.File]::ReadAllBytes($storedFile)
if (-not (Test-SameBytes -Left $storedBytes -Right $uploadBytes)) {
  Fail 7 'the stored file to be the bytes the clinic uploaded' ($storedFile + ' is ' + $storedBytes.Length + ' bytes; the upload was ' + $uploadBytes.Length) 'The same length with different content is a file nobody notices until the photo will not open.'
}
# The record and the disk agree: the row the product wrote names the path this row just found, so the clinic can serve the file it saved.
$recordedPath = Read-Scalar -Url $ownerUrl -Sql "SELECT file_path FROM documents WHERE id = '$uploadDocumentId'" -What 'the path the document row records'
$expectedPath = Join-Path $uploadsRoot ($recordedPath -replace '/', '\')
if (-not $storedFile.Equals($expectedPath, [System.StringComparison]::OrdinalIgnoreCase)) {
  Fail 7 'the path the document row records to be the file on disk' ($recordedPath + ' / ' + $storedFile) ('The row names ' + $expectedPath + ' and the bytes are somewhere else, which is a document the clinic has saved and cannot serve.')
}
Say ('    the document is on disk in the restored Uploads: ' + $storedFile + ' (' + $storedBytes.Length + ' bytes)')
$uploadedDocuments = @($uploadedDocuments) + @(@{ Id = $uploadDocumentId; File = $storedFile })

# And the clinic can serve it back, which is the other half of the same question: a folder the API can write into and a read path that answers 500
# would leave a clinic with photographs it cannot open.
$readBack = Send-ApiRequest -Client $apiClient -Method 'GET' -Path ('documents/' + $uploadDocumentId + '/download') -Token $apiToken
Say ('    the clinic answered the read-back with ' + $readBack.Status + ' (' + $readBack.MediaType + ', ' + $readBack.Bytes.Length + ' bytes)')
if ($readBack.Status -ne 200) {
  Fail 7 'the clinic to read the document back through its own API' ([string]$readBack.Status + ' ' + $readBack.Body) ('The same document, the same session: GET /api/v1/documents/' + $uploadDocumentId + '/download. A refusal here is a clinic that saved a file it cannot serve, and the file on disk is ' + $storedFile + '.')
}
if ($readBack.MediaType -ne 'image/jpeg') {
  Fail 7 'the download to be served as the type the upload was' $readBack.MediaType 'The row stores the type the signature check detected; another one here is the clinic serving a file as something it is not.'
}
if (-not (Test-SameBytes -Left $readBack.Bytes -Right $uploadBytes)) {
  Fail 7 'the bytes the clinic reads back to be the bytes it saved' ($readBack.Bytes.Length + ' bytes, media type ' + $readBack.MediaType) ('The file on disk is ' + $storedFile + ' and holds the upload. Different bytes from the download means the clinic serves something other than what it stored.')
}
Say '    the clinic serves the same bytes back through its own API'

# The same row, made able to fail. The defect this row exists for was an ACL that said yes while the application said no, and a row that has only
# ever seen a writable folder cannot tell those two apart. So the write is taken away from the account the grant names and the same upload is asked
# for again: the answer has to be the clinic's own refusal, with its body, and then the write is given back and a third upload has to succeed. A row
# that proves it can fail and does not prove it can pass again would leave a clinic unable to save a document, which is worse than not asking.
#
# It sits last in the stage on purpose. A deny that is still there when a later assertion runs must not be able to turn a row that would have passed
# into a failure about something else, and the clean-up fails loudly if it finds the deny rather than removing it quietly.
#
# The deny goes on the organisation's own directory under `Uploads`, not on `Uploads` itself, and that is the whole difference between a row that
# gives the write back and one that does not. `icacls /deny` does not only add a deny entry: where the account already has an explicit grant, the
# grant comes back reduced by the denied rights. Run 52239557929 is that, measured - `Uploads` carried `clinic-api:(OI)(CI)(M)` before the deny, the
# upload wrote, and after the deny and its removal the same folder carried `clinic-api:(OI)(CI)(RX,D)` and the next upload answered EPERM. A
# directory whose grant is *inherited* has nothing of the account's own to rewrite: the deny is an explicit entry beside inherited allows, removing
# it returns the directory to pure inheritance, and the write comes back because the parent still grants it.
$orgDir = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $storedFile))
$orgOwn = @(Get-ExplicitEntriesFor -Path $orgDir -Account $apiAccount -Step 7)
if ($orgOwn.Count -ne 0) {
  Fail 7 'the directory the upload writes into to hold its grant by inheritance' ($orgDir + ' carries ' + $orgOwn.Count + ' entr(y/ies) of its own for ' + $apiAccount) ('The negative row takes the write away with a deny here and gives it back by removing that deny, which only restores the account if this directory owns no entry of its own - see the comment above for what that cost in run 52239557929. Move the deny to a directory that inherits.')
}
$denyGrant = $apiAccount + ':(OI)(CI)(W)'
$deny = Invoke-Native -Exe 'icacls.exe' -ArgList @($orgDir, '/deny', $denyGrant)
if ($deny.Code -ne 0) {
  Fail 7 ('the directory to be able to refuse ' + $apiAccount) ('icacls exit ' + $deny.Code + ': ' + $deny.Output) ('Without the deny there is no negative row, and a row that cannot fail is the row this one replaces. The directory is ' + $orgDir + '.' + (Get-UploadEvidence -Path $uploadsRoot))
}
Say ('    the write is denied to ' + $apiAccount + ' on ' + $orgDir + ', so the same upload has to be refused')
$refused = $null
try {
  $refused = Invoke-ApiUpload -Client $apiClient -Path 'documents/upload' -Token $apiToken -Fields @{ patient_id = $uploadPatientId; category = 'other'; title = 'prove-recovery refused round trip' } -FileName ('proof-upload-refused-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.jpg') -Bytes $uploadBytes -MimeType 'image/jpeg'
}
catch {
  Fail 7 'the clinic to answer the refused upload, rather than the client to throw' ($_.Exception.Message) 'The row has to read the clinic''s own answer and print its body; a client that throws has lost the sentence a person acts on, and that loss is itself worth knowing.'
}
Say ('    with the write denied the clinic answered ' + $refused.Status + ': ' + $refused.Body)
if ($refused.Status -eq 201) {
  Fail 7 ('the upload to be refused while ' + $apiAccount + ' cannot write the folder') ('201 Created: ' + $refused.Body) ('The deny is on ' + $orgDir + ' and the clinic saved a document anyway, which means it is not writing where this row looks - the defect in its other form: a document stored somewhere no backup takes.' + (Get-UploadEvidence -Path $uploadsRoot))
}
$givenBack = Invoke-Native -Exe 'icacls.exe' -ArgList @($orgDir, '/remove:d', $apiAccount, '/T', '/C')
if ($givenBack.Code -ne 0) {
  Fail 7 ('the deny to be removed from ' + $orgDir) ('icacls exit ' + $givenBack.Code + ': ' + $givenBack.Output) ('Every later run of this proof writes there as the clinic. Remove it by hand: icacls "' + $orgDir + '" /remove:d "' + $apiAccount + '" /T /C.' + (Get-UploadEvidence -Path $uploadsRoot))
}
# `/T` because a deny written with `(OI)(CI)` lands on the children that already exist as well, and those children are where the upload writes.
$leftBehind = @(Get-DenyEntriesFor -Path $uploadsRoot -Account $apiAccount -Step 7)
if ($leftBehind.Count -ne 0) {
  Fail 7 ('no deny to be left anywhere under ' + $uploadsRoot) ([string]$leftBehind.Count + ' director(ies) still deny ' + $apiAccount + ': ' + ($leftBehind -join ', ')) ('The removal above said nothing went wrong and a deny is still there. Remove it by hand: icacls "' + $orgDir + '" /remove:d "' + $apiAccount + '" /T /C.' + (Get-UploadEvidence -Path $uploadsRoot))
}
Say ('    the deny is gone, from ' + $orgDir + ' and every directory under it: no deny names ' + $apiAccount)
$again = $null
try {
  $again = Invoke-ApiUpload -Client $apiClient -Path 'documents/upload' -Token $apiToken -Fields @{ patient_id = $uploadPatientId; category = 'other'; title = 'prove-recovery round trip, after the write was given back' } -FileName ('proof-upload-again-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.jpg') -Bytes $uploadBytes -MimeType 'image/jpeg'
}
catch {
  Fail 7 'the clinic to answer the second upload, rather than the client to throw' ($_.Exception.Message) 'The write was given back a moment ago; a client that throws here has lost the clinic''s own answer about a folder that should be writable again.'
}
Say ('    with the write given back the clinic answered ' + $again.Status + ': ' + $again.Body)
if ($again.Status -ne 201) {
  Fail 7 'the clinic to save a document again once the write is given back' ([string]$again.Status + ' ' + $again.Body) ('A row that proves it can fail and does not prove it can pass again leaves a clinic unable to save a document. The deny was removed and the folder is ' + $uploadsRoot + '.' + (Get-UploadEvidence -Path $uploadsRoot))
}
$againDocumentId = [string]$again.Json.data.id
if ($againDocumentId -eq '') {
  Fail 7 'the second upload to name its document' $again.Body 'This row checks that one on disk too; an answer without an id leaves it with nothing to look for.'
}
$againFiles = @()
try { $againFiles = @(Get-ChildItem -LiteralPath $uploadsRoot -Recurse -File -Filter ($againDocumentId + '.*') -ErrorAction Stop) }
catch { Fail 7 'the folder to be searchable for the second document' ($_.Exception.Message) ('A scan that cannot read ' + $uploadsRoot + ' is not evidence that the file is not there.' + (Get-UploadEvidence -Path $uploadsRoot)) }
if ($againFiles.Count -ne 1) {
  Fail 7 'the second document to be on disk once the write is given back' ([string]$againFiles.Count + ' file(s) named ' + $againDocumentId + '.*') ('The clinic answered 201 after the deny was removed. A save that answers and writes nothing here would mean the first upload never depended on the folder at all.' + (Get-UploadEvidence -Path $uploadsRoot))
}
if (-not (Test-SameBytes -Left ([System.IO.File]::ReadAllBytes($againFiles[0].FullName)) -Right $uploadBytes)) {
  Fail 7 'the second document to be the bytes the clinic uploaded' $againFiles[0].FullName 'The same upload, the same bytes: a different file here is the clinic writing something other than what it was given.'
}
$uploadedDocuments = @($uploadedDocuments) + @(@{ Id = $againDocumentId; File = $againFiles[0].FullName })
Say ('    the clinic saved the same document again once the write was given back: ' + $againFiles[0].FullName)

# 8 - the clean-up
Head 8 'the clean-up'
# The synthetic upload from step 3 goes with the proof: it was never a patient's, and a clinic's Uploads is not a place to leave one.
if ($null -ne $syntheticFile -and (Test-Path -LiteralPath $syntheticFile)) { Remove-Item -LiteralPath $syntheticFile -Force }
if ($null -ne $syntheticDir -and (Test-Path -LiteralPath $syntheticDir) -and @(Get-ChildItem -LiteralPath $syntheticDir -Force).Count -eq 0) { Remove-Item -LiteralPath $syntheticDir -Force }
Say '    the synthetic upload is gone'
# The deny this stage writes is checked here too, and loudly: the row removes it before its last upload, so finding one means a run died between the
# two - and a clinic whose documents folder refuses its own application is not something a clean-up step tidies away.
$leftoverDeny = @(Get-DenyEntriesFor -Path $uploadsRoot -Account $apiAccount -Step 8)
if ($leftoverDeny.Count -ne 0) {
  Fail 8 ('no deny to be left anywhere under ' + $uploadsRoot) ([string]$leftoverDeny.Count + ' director(ies) still deny ' + $apiAccount + ': ' + ($leftoverDeny -join ', ')) ('The stage denies ' + $apiAccount + ' write to prove the row can fail, and removes it with `/T` before its last upload. Remove it by hand: icacls "' + $uploadsRoot + '" /remove:d "' + $apiAccount + '" /T /C.')
}
Say ('    no deny is left on the clinic''s documents folder')
# The documents this proof saved through the API go with it: the rows and then the files, so a removal that fails leaves a row naming a file rather
# than a file nothing accounts for. The directories the uploads created go too - the restored Uploads is the clinic's, and this row added three levels
# to it that were never in the backup.
if (@($uploadedDocuments).Count -gt 0) {
  $cleanupUrl = Get-LibpqUrl (Get-DotEnvValue $envFile 'DATABASE_MIGRATION_URL')
  $documentIds = @($uploadedDocuments | ForEach-Object { "'" + [string]$_.Id + "'" }) -join ', '
  $cleanupSql = "DELETE FROM documents WHERE id IN ($documentIds); DELETE FROM patients WHERE id = '$uploadPatientId'"
  $cleanup = Invoke-Native -Exe $psqlExe -ArgList @('-X', '-q', '-w', '-v', 'ON_ERROR_STOP=1', '-c', $cleanupSql, $cleanupUrl) -Quiet
  if ($cleanup.Code -ne 0) {
    Fail 8 'the proof''s own documents and patient to be removed' ('psql exit ' + $cleanup.Code + ': ' + $cleanup.Output) ('The statement was: ' + $cleanupSql)
  }
  foreach ($entry in $uploadedDocuments) {
    if (([string]$entry.File -ne '') -and (Test-Path -LiteralPath $entry.File)) { Remove-Item -LiteralPath $entry.File -Force }
  }
  # The year and the patient directory, if this row was all that was in them. `Uploads\<organisation>` stays: the restore made it.
  foreach ($level in @((Split-Path -Parent $storedFile), (Split-Path -Parent (Split-Path -Parent $storedFile)))) {
    if ($level -ne '' -and (Test-Path -LiteralPath $level) -and @(Get-ChildItem -LiteralPath $level -Force).Count -eq 0) { Remove-Item -LiteralPath $level -Force }
  }
  foreach ($entry in $uploadedDocuments) {
    if (([string]$entry.File -ne '') -and (Test-Path -LiteralPath $entry.File)) {
      Fail 8 'the documents the proof uploaded to be gone' ([string]$entry.File) 'The removals above said nothing went wrong; a file that is still there means one did not land, and a second run would find two documents where the clinic has one.'
    }
  }
  Say ('    the documents the clinic saved are gone from the Uploads and from the database: ' + (@($uploadedDocuments | ForEach-Object { [string]$_.Id }) -join ', '))
}
$stop = Invoke-Native -Exe 'sc.exe' -ArgList @('stop', 'clinic-recovery') -Quiet
# The stop is asserted, not printed. It used to be a `Say` of `$stopped.Status`, so a service that never stopped - or had already gone - printed an empty
# line and the step passed, which is the same shape as every other check fixed in this patch. Bounded, because `sc.exe stop` returns while the SCM is
# still `StopPending`: thirty seconds, then a failure that says what the last state was.
$stoppedStatus = ''
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  Start-Sleep -Seconds 1
  $stopped = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
  if ($null -eq $stopped) { $stoppedStatus = 'gone'; break }
  $stoppedStatus = [string]$stopped.Status
  if ($stoppedStatus -eq 'Stopped') { break }
}
if ($stoppedStatus -ne 'Stopped') {
  Fail 8 'the service to be stopped' $stoppedStatus 'A service left running holds the state file and the log open, and the clean-up assertions below are about a machine at rest.'
}
Say ('    clinic-recovery: ' + $stoppedStatus)
$scratch = @()
# Asked of the database itself, with the owner connection string the .env already holds, rather than of the port a second setting names.
$ownerUrl = Get-DotEnvValue -Path $envFile -Key 'DATABASE_MIGRATION_URL'
# The engine lives with the clinic's data now - PostgreSQL reads its own path in the system code page, so it cannot sit in a folder whose path has Arabic
# in it - and the install root is still checked for an installation made before that. The first one that exists is the one this asks.
$psqlCandidates = @((Join-Path $DataRoot 'Host\pgsql\bin\psql.exe'), (Join-Path $hostBin '..\pgsql\bin\psql.exe'))
$psqlExe = $psqlCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($null -eq $psqlExe) { $psqlExe = $psqlCandidates[0] }
# This path was `..\pgsql` plus a backspace plus `in\psql.exe` in the file for one revision, and the `catch` below turned "psql could not be found" into
# "there is no scratch database left behind" - a check that could not fail, guarding the one thing step 7 exists for. Both halves are fixed: the path is
# asserted before it is used, and a psql that cannot answer is a failure rather than an empty answer.
if (-not (Test-Path -LiteralPath $psqlExe)) {
  Fail 8 'psql.exe to ask the database about scratch databases' $psqlExe 'Without it this check cannot run, and a check that cannot run is not a pass.'
}
# This line put the connection string first and passed the raw `DATABASE_MIGRATION_URL` - both rules broken at once, in the last call site that predated
# them, and neither the shell rule nor the TypeScript one could reach it. The array is built by `Get-RehearsalDatabases` now, which
# `test-cli-order.ps1` takes out of this file and calls with a stub, so the order and the stripped URL are asserted rather than read.
$dbs = $null
try {
  $dbs = Get-RehearsalDatabases -PsqlExe $psqlExe -OwnerUrl $ownerUrl
} catch {
  Fail 8 'the database to answer whether a scratch database is left' ($_.Exception.Message) ('The owner connection string comes from ' + $envFile + ', and a check that cannot run is not a pass.')
}
if ($dbs.Output.Trim() -ne '') { $scratch = @($dbs.Output.Trim() -split "`n") }
if ($scratch.Count -gt 0) { Fail 8 'the scratch database to be dropped' ($scratch -join ', ') 'A rehearsal that leaves a copy of the clinic''s data behind is a second clinic on the clinic''s disk.' }
Say '    no scratch database left behind'
# Where the rehearsal actually writes, which is `Recovery\rehearsals\rehearsal-<random>` - `rehearsal.ts` makes it with `mkdtempSync` under
# `config.rehearsalDir`. This scan used to look in `Recovery` itself, one level up, so it could not have found a workspace even when one was there: a
# check that looks in the wrong directory is as vacuous as one that cannot run, and this one guards the documents decrypted in the clear.
$rehearsalDir = Join-Path $recoveryDir 'rehearsals'
if (-not (Test-Path -LiteralPath $rehearsalDir)) {
  Fail 8 'the rehearsal directory to exist' $rehearsalDir 'Step 6 recorded its rehearsal into it, so its absence means the rehearsal wrote somewhere else.'
}
$workspaces = @()
try {
  $workspaces = @(Get-ChildItem -LiteralPath $rehearsalDir -Directory -ErrorAction Stop | Where-Object { $_.Name -like 'rehearsal-*' })
}
catch {
  Fail 8 'the rehearsal directory to be searchable for a workspace' ($_.Exception.Message) 'It holds the documents decrypted in the clear, so a scan that cannot look is not evidence that none is left.'
}
if ($workspaces.Count -gt 0) { Fail 8 'the rehearsal workspace to be removed' ($workspaces[0].FullName) 'It holds the documents decrypted in the clear.' }
Say '    no decrypted workspace left behind'

Say ''
Say ('    (stage ' + $script:StageNumber + ' took ' + [int]((Get-Date) - $script:StageStarted).TotalSeconds + 's)')
Say 'clinic-recovery: a backup ran, the missing disk failed loudly, the key opened the newest dump, and a restore verified against the manifest.'
Say ('total: ' + [int]((Get-Date) - $script:Started).TotalSeconds + 's')
Say ('log: ' + $script:LogFile)
exit 0
