#Requires -Version 5.1
<#
.SYNOPSIS
  The native Windows stack, brought up without Docker: PostgreSQL as a service, the schema, and the API answering /health/ready.

.DESCRIPTION
  079 (WP-06). This is the first piece of the native installation, written so the Windows CI job can run it: every step below is a step the
  installer will perform on a clinic's machine, in the same order, with the same paths, and nothing here needs Docker.

    1  the tree           C:\Program Files\Kelancare\Host and C:\ProgramData\Kelancare\*, the layout `windows-layout.ts` asserts against the plan,
                          with a permission per directory: the database service reaches Database, the API accounts reach Uploads and Logs, the
                          recovery accounts reach Recovery and Backups, and Configuration and Secrets are the installer's and the system's
    2  the binaries       the EDB archive, verified by digest and unpacked under Host\pgsql (with a bound, because 324 MB that prints nothing reads
                          as a hang), with pgAdmin and StackBuilder removed from it, plus the three executables the recovery service runs from
                          Host\bin: age (with age-keygen), rclone and WinSW, each pinned to a release tag and verified by digest
    3  the secrets        `deploy/local/start.sh --init --init-only` writes them, into Configuration and Secrets rather than into a checkout,
                          and then every connection string and every path in the file is rewritten for this machine
    4  the cluster        initdb in ProgramData\Database, UTF-8, SCRAM, with the owner password the .env already carries
    5  configuration      the port, the loopback listen address, and a log directory that makes a failed start readable
    6  the service        `pg_ctl register` (the documented Windows service path), the ACL the account needs, and a wait
    7  the schema         `db-roles` then `prisma migrate deploy`, both of which run natively unchanged
    8  the API            `node dist/server.js` with the .env, waiting for /health/ready, which checks the database, the session store and the
                          upload directory

  What it deliberately does not do yet: install the three Windows services (WinSW), Caddy, backups, updates. Those are the next pieces, and each
  of them extends this script rather than replacing it.

  It is safe to run twice: the tree is created idempotently, an existing cluster is not re-initialised, an existing .env is never overwritten
  (start.sh refuses), and an existing service is started rather than re-registered.

.PARAMETER PostgresZip
  The EDB Windows binaries zip, already downloaded. The CI job downloads it; a person running this by hand can too.

.PARAMETER PostgresPort
  Default 5433, not 5432: a machine may already run a PostgreSQL on 5432, and a CI runner often does. A clinic installation uses 5432.

.PARAMETER ApiAccounts
  The identities that run the API and the worker, and therefore read the .env and write the uploads. Until WinSW installs them as services, that
  is the account running this script; the installer passes `NT SERVICE\clinic-api` and `NT SERVICE\clinic-worker` instead.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\native-stack.ps1 -PostgresZip C:\pg\postgresql-16-windows-x64-binaries.zip
#>
[CmdletBinding()]
param(
  [string]$RepoRoot = '',
  [string]$InstallRoot = 'C:\Program Files\Kelancare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [Parameter(Mandatory = $true)][string]$PostgresZip,
  [int]$PostgresPort = 5433,
  [string]$ServiceName = 'kelancare-postgres',
  [string]$ServiceAccount = 'NT AUTHORITY\NetworkService',
  # Only a named account with a password needs one; the built-in accounts (NetworkService, LocalSystem) do not, and `-P` is omitted for them.
  [string]$ServicePassword = '',
  [int]$ApiPort = 5000,
  [int]$TimeoutSeconds = 300,
  [int]$ExpandTimeoutSeconds = 900,
  [string[]]$ApiAccounts = @($env:USERNAME),
  [string[]]$RecoveryAccounts = @($env:USERNAME),
  # age and WinSW live in Host\bin for the recovery service. The age version is a key-format decision and it belongs to the backup owner: v1.4.0
  # generates post-quantum keys by default, and a key it writes cannot be read by the 1.3 binary the Docker backup image carries. Pinned to 1.3.2
  # so one installation's keys stay readable on both paths until that decision is taken deliberately.
  [string]$AgeVersion = 'v1.3.2',
  [string]$WinSwVersion = 'v2.15.0',
  [string]$RcloneVersion = 'v1.76.1',
  # The archive this installer was built and tested against, by content. A version number in a filename is a claim; this is the file. If you
  # downloaded a different EDB build, pass the digest of the file you have - and know that you are then installing a build nobody has run.
  [string]$PostgresZipSha256 = '3761aee1252a2083679020b5dc79c75df2d567eea708a2cbb9f6ff5402e27101'
)

$ErrorActionPreference = 'Stop'
$script:Total = 8
$script:LogFile = Join-Path $env:TEMP ('native-stack-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$script:RepoRoot = $RepoRoot

# The well-known SIDs, because a Windows machine may name its built-in groups in any language and `icacls` accepts the SID everywhere.
$ADMINS = '*S-1-5-32-544'
$SYSTEM = '*S-1-5-18'
$NETWORK_SERVICE = '*S-1-5-20'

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

# A program, its arguments as argv (never a shell string), and both streams captured. `-Quiet` for a probe whose answer is its exit code.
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

# A file's or a directory's permission, said once: inheritance removed, then the named principals and nobody else. `-Grant` takes
# `principal:rights` pairs, where rights are F (full), M (modify) or R (read). Not `$args`: that is PowerShell's own automatic variable.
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

# What the ACL actually says, read back rather than assumed: the inheritance is gone, and nobody who was not named can read it.
function Assert-AclClosed {
  param([string]$Path, [string]$Step, [string]$Description)
  $acl = Get-Acl -LiteralPath $Path
  if (-not $acl.AreAccessRulesProtected) {
    Fail $Step ($Description + ' to have inherited permissions removed') ($Path + ' still inherits its permissions') 'An inherited grant is a grant somebody else controls; the installer sets the whole set explicitly.'
  }
  foreach ($rule in $acl.Access) {
    if ($rule.IdentityReference.Value -match '(Everyone|BUILTIN\\Users)$') {
      Fail $Step ($Description + ' to be readable only by the accounts named') ($rule.IdentityReference.Value + ' has ' + $rule.FileSystemRights + ' on ' + $Path) 'A file holding secrets that Everyone can read is the defect this check exists for.'
    }
  }
}

# Git Bash cannot see a Windows path. Handed `C:\ProgramData\Kelancare\Configuration\.env`, its `sed` and `chmod` treat the backslashes as escapes
# and report a file that does not exist - while the shell's own `>` redirection beside them writes the file correctly, because bash translates a
# path it is given as a word. That is how this failed on its first real run: the .env was created, then `sed -i` could not rename over it ("Invalid
# cross-device link") and `chmod` could not find it. Everything handed to bash is converted here.
function ConvertTo-PosixPath {
  param([string]$Path)
  if ($Path -match '^([A-Za-z]):(.*)$') {
    return ('/' + $Matches[1].ToLowerInvariant() + ($Matches[2] -replace '\\', '/'))
  }
  return ($Path -replace '\\', '/')
}

# The .env as process variables, for the two CLIs that read the environment rather than a file.
function Import-DotEnv {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { throw ($Path + ' does not exist') }
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    $trimmed = $line.Trim()
    if ($trimmed -eq '' -or $trimmed.StartsWith('#')) { continue }
    $split = $trimmed.IndexOf('=')
    if ($split -lt 1) { continue }
    [System.Environment]::SetEnvironmentVariable($trimmed.Substring(0, $split).Trim(), $trimmed.Substring($split + 1).Trim(), 'Process')
  }
}

function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

# One key, rewritten in place. No end anchor: .NET's multiline `$` does not match before the `\r` of a CRLF file, so a pattern ending in `$`
# matches nothing there and the change silently does not happen. The replacement is an evaluator, not a string, because `$` is special in a
# replacement and a password is a value. Both rules are the ones the Docker installer learned the hard way.
function Set-DotEnvValue {
  param([string]$Path, [string]$Key, [string]$Value)
  $raw = [System.IO.File]::ReadAllText($Path)
  $pattern = '(?im)^' + [regex]::Escape($Key) + '=[^\r\n]*'
  if (-not [regex]::IsMatch($raw, $pattern)) { throw ($Key + ' is not in ' + $Path) }
  $updated = [regex]::Replace($raw, $pattern, { param($match) $Key + '=' + $Value })
  [System.IO.File]::WriteAllText($Path, $updated, (New-Object System.Text.UTF8Encoding($false)))
  $check = Get-DotEnvValue -Path $Path -Key $Key
  if ($check -ne $Value) { throw ($Key + ' reads "' + $check + '" after being set to "' + $Value + '"') }
}

# Every connection string in the file, found rather than listed. The list of `DATABASE_*` keys is not a fact about this installation: #302 added
# `DATABASE_QUEUE_URL` to the example, and a rewrite that names four keys leaves the fifth pointing at the compose service - which fails as a queue
# that cannot start, three steps away from the line that caused it. So: every value that starts `postgresql://`, host and port replaced, password
# left alone (the passwords in the file are the ones the roles were created with; only the host was ever a fact about Docker).
function Update-DatabaseUrls {
  param([string]$Path, [string]$HostName, [int]$Port)
  $raw = [System.IO.File]::ReadAllText($Path)
  $found = [regex]::Matches($raw, '(?im)^([A-Z0-9_]+)=postgresql://[^\r\n]*')
  $rewritten = @()
  foreach ($match in $found) {
    $key = $match.Groups[1].Value
    $value = Get-DotEnvValue -Path $Path -Key $key
    $parts = [regex]::Match($value, '^(postgresql://[^:]+:[^@]*@)([^/]+)(/.*)$')
    if (-not $parts.Success) { throw ($key + ' is not a postgresql:// URL: ' + ($value -replace ':[^:@]+@', ':***@')) }
    $newValue = $parts.Groups[1].Value + $HostName + ':' + $Port + $parts.Groups[3].Value
    Set-DotEnvValue -Path $Path -Key $key -Value $newValue
    $rewritten += $key
    Say ('    ' + $key + ' -> ' + ($newValue -replace ':[^:@]+@', ':***@'))
  }
  # The set rewritten must equal the set present: a connection string this function could not parse is a step that would fail later with a message
  # about something else.
  $after = [regex]::Matches([System.IO.File]::ReadAllText($Path), '(?im)^([A-Z0-9_]+)=postgresql://[^\r\n]*')
  if ($after.Count -ne $found.Count) { throw ('the file holds ' + $after.Count + ' connection strings after the rewrite and ' + $found.Count + ' before it') }
  return $rewritten
}

function Wait-Postgres {
  param([string]$BinDir, [int]$Port, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $ready = Invoke-Native -Exe (Join-Path $BinDir 'pg_isready.exe') -ArgList @('-h', '127.0.0.1', '-p', "$Port", '-q') -Quiet
    if ($ready.Code -eq 0) { return $true }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Wait-Http {
  param([string]$Url, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  $last = 'no answer'
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 10
      if ($response.StatusCode -eq 200) { return @{ Ok = $true; Body = $response.Content } }
      $last = 'HTTP ' + $response.StatusCode
    }
    catch {
      $last = $_.Exception.Message
      # A 503 is the API saying which dependency is not ready, which is worth printing once.
      if ($_.Exception.Response -ne $null) {
        try {
          $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
          $last = 'HTTP ' + [int]$_.Exception.Response.StatusCode + ' ' + $reader.ReadToEnd()
        }
        catch { }
      }
    }
    Start-Sleep -Seconds 3
  }
  return @{ Ok = $false; Body = $last }
}

# ---------------------------------------------------------------------------------------------------------------- the run

Say ('native stack: repo ' + $script:RepoRoot)
Say ('              install ' + $InstallRoot)
Say ('              data    ' + $DataRoot)
Say ('              port    ' + $PostgresPort + ' (PostgreSQL), ' + $ApiPort + ' (API)')
Say ('              API as  ' + ($ApiAccounts -join ', '))

$hostDir = Join-Path $InstallRoot 'Host'
$databaseDir = Join-Path $DataRoot 'Database'
$uploadsDir = Join-Path $DataRoot 'Uploads'
$configurationDir = Join-Path $DataRoot 'Configuration'
$secretsDir = Join-Path $DataRoot 'Secrets'
$logsDir = Join-Path $DataRoot 'Logs'
$recoveryDir = Join-Path $DataRoot 'Recovery'
$backupsDir = Join-Path $DataRoot 'Backups'
$envFile = Join-Path $configurationDir '.env'
$masterKey = Join-Path $secretsDir 'platform-master-key.json'

# 1 - the tree, and who may write each part of it
Head 1 'the installation tree'
foreach ($dir in @($hostDir, $databaseDir, $uploadsDir, $configurationDir, $secretsDir, $logsDir, $recoveryDir, $backupsDir)) {
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}
try {
  # The account doing the installing, named on the directories it has to work in. Not redundant beside Administrators: a process started from a
  # normal, non-elevated shell carries a filtered token in which BUILTIN\Administrators is deny-only, so an ACL that names Administrators grants
  # nothing to the person installing. That is how this step's first real run failed one step later - `initdb: error: could not create directory
  # "C:/ProgramData/Kelancare": File exists`, on a directory that was there all along and that the running user could not read.
  $installerAccount = $env:USERNAME
  # The root: administrators, the system and the installer, inheriting down. A service that can write Secrets can rewrite its own keys.
  Set-DirectoryAcl -Path $DataRoot -Grant @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'), ($installerAccount + ':(OI)(CI)F'))
  # The database: the account the PostgreSQL service runs as, and nobody who does not need it. Written as a variable rather than an `if` inside
  # the array, because parenthesised `if` is not PowerShell 5.1 - and 5.1 is what a clinic's machine has.
  $databaseAccount = $NETWORK_SERVICE
  if ($ServiceAccount -eq 'LocalSystem' -or $ServiceAccount -eq 'NT AUTHORITY\SYSTEM') { $databaseAccount = $SYSTEM }
  Set-DirectoryAcl -Path $databaseDir -Grant @(($databaseAccount + ':(OI)(CI)F'), ($installerAccount + ':(OI)(CI)F'))
  # The uploads and the logs: the accounts that run the API and the worker.
  $apiGrants = @()
  foreach ($account in $ApiAccounts) { $apiGrants += ($account + ':(OI)(CI)M') }
  Set-DirectoryAcl -Path $uploadsDir -Grant $apiGrants
  Set-DirectoryAcl -Path $logsDir -Grant ($apiGrants + @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F')))
  # The configuration: the installer and the system write it, the API accounts read it, and the database service is not on the list at all.
  $configGrants = @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'), ($installerAccount + ':(OI)(CI)F'))
  foreach ($account in $ApiAccounts) { $configGrants += ($account + ':(OI)R') }
  Set-DirectoryAcl -Path $configurationDir -Grant $configGrants
  # The recovery service's two: its own state (the backup heartbeat among it) and the local backup target. Kept out of Logs, because a service that
  # can rewrite the record of when it last backed up can hide its own failure.
  $recoveryGrants = @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'))
  foreach ($account in $RecoveryAccounts) { $recoveryGrants += ($account + ':(OI)(CI)M') }
  Set-DirectoryAcl -Path $recoveryDir -Grant $recoveryGrants
  Set-DirectoryAcl -Path $backupsDir -Grant $recoveryGrants
  # The secrets: the installer and the system only. The API reads its master key through the path the .env names, and this piece does not need
  # to hand the directory itself to it - when the key must be readable by a service, that is a decision for the piece that installs the service.
  Set-DirectoryAcl -Path $secretsDir -Grant @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'), ($installerAccount + ':(OI)(CI)F'))
}
catch {
  Fail 1 'the data directory to be given its permissions' ($_.Exception.Message) 'icacls needs to run as an administrator to change these.'
}
Say ('    ' + $InstallRoot + '\Host')
Say ('    ' + $DataRoot + '\{Database,Uploads,Configuration,Secrets,Logs,Recovery,Backups}')
Say '    Database: the database service. Uploads, Logs: the API accounts. Recovery, Backups: the recovery accounts.'
Say ('    Configuration: the installer writes, the API reads. Secrets: the installer and the system only. The installer is ' + $env:USERNAME + '.')

# 2 - the binaries
Head 2 'the binaries'
if (-not (Test-Path -LiteralPath $PostgresZip)) { Fail 2 'the EDB binaries zip to exist' $PostgresZip 'Download it from https://www.enterprisedb.com/download-postgresql-binaries and pass its path as -PostgresZip.' }
$pgDir = Join-Path $hostDir 'pgsql'
$pgBin = Join-Path $pgDir 'bin'
if (-not (Test-Path -LiteralPath (Join-Path $pgBin 'initdb.exe'))) {
  # The file, not the name: 324 MB unpacked into Program Files on the strength of a filename is the same defect as a download checked by its size.
  $pgDigest = (Get-FileHash -LiteralPath $PostgresZip -Algorithm SHA256).Hash.ToLower()
  if ($pgDigest -ne $PostgresZipSha256.ToLower()) {
    Fail 2 ('the PostgreSQL archive to be the one this installer was tested with') ('sha256 ' + $pgDigest + ' at ' + $PostgresZip) ('Expected ' + $PostgresZipSha256 + '. If you downloaded a different EDB build, pass -PostgresZipSha256 ' + $pgDigest + ' - and know that you are installing a build this installer has never been run against.')
  }
  $size = [math]::Round((Get-Item -LiteralPath $PostgresZip).Length / 1MB)
  Say ('    expanding ' + $PostgresZip + ' (' + $size + ' MB) - bounded at ' + $ExpandTimeoutSeconds + ' seconds')
  # A job with a bound, not a bare Expand-Archive: 324 MB unpacked by PowerShell 5.1 prints nothing while it works, so without a bound the only
  # thing that ends it is the job timeout, and the run reads as a hang instead of a failure with a step number.
  $started = Get-Date
  $job = Start-Job -ScriptBlock { param($zip, $destination) Expand-Archive -LiteralPath $zip -DestinationPath $destination -Force } -ArgumentList $PostgresZip, $hostDir
  if (-not (Wait-Job -Job $job -Timeout $ExpandTimeoutSeconds)) {
    Stop-Job -Job $job
    Remove-Job -Job $job -Force
    Fail 2 ('the archive to expand within ' + $ExpandTimeoutSeconds + ' seconds') ('it was still expanding after ' + $ExpandTimeoutSeconds + ' seconds') 'A larger bound, or more disk. The archive is 324 MB and the runner unpacks it with PowerShell 5.1.'
  }
  $expanded = Receive-Job -Job $job
  foreach ($line in $expanded) { Say ('    ' + $line) }
  Remove-Job -Job $job -Force
  Say ('    expanded in ' + [math]::Round(((Get-Date) - $started).TotalSeconds) + ' seconds')
  # The archive carries one top-level directory named after the version; the tree the installer documents is `Host\pgsql`.
  if (-not (Test-Path -LiteralPath $pgBin)) {
    $inner = Get-ChildItem -LiteralPath $hostDir -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin\initdb.exe') } | Select-Object -First 1
    if ($inner -eq $null) { Fail 2 'the archive to contain bin\initdb.exe' ('nothing under ' + $hostDir) 'The zip is not the EDB binaries archive: it should hold a directory with bin\initdb.exe inside.' }
    Move-Item -LiteralPath $inner.FullName -Destination $pgDir
  }
  # The archive is a full EDB distribution: pgAdmin is 680 MB of its 840 and StackBuilder is a second updater with its own network path. Neither
  # is a server, both sit in Program Files under the name a clinic trusts, and the tree this installer documents does not have them.
  foreach ($unused in @('pgAdmin 4', 'StackBuilder', 'doc')) {
    $path = Join-Path $pgDir $unused
    if (Test-Path -LiteralPath $path) {
      Remove-Item -LiteralPath $path -Recurse -Force
      Say ('    removed ' + $unused + ' from ' + $pgDir)
    }
  }
}
$initdb = Join-Path $pgBin 'initdb.exe'
if (-not (Test-Path -LiteralPath $initdb)) { Fail 2 'bin\initdb.exe under the install root' $pgBin 'The archive expanded somewhere unexpected; check its top-level directory.' }
Say ('    ' + $initdb)

# The three executables the recovery service runs, in Host\bin so the installer and the services share one copy. Each is pinned to a release tag and
# verified by digest - the download, and then the file that ends up installed. A size floor was what this had first, and a size floor is not an
# identity: it passes an error page of the right size, and it cannot tell age 1.4.0 from 1.3.2, which is the one difference that matters here.
#
# `rclone` is here because `backup.sh` writes even a local target through it - `copyto` for the dump, the manifest and every document, `delete
# --min-age` for retention, `lsf -R` for the document scan - and `check-key.sh` reads through it. A clinic with no off-site remote still runs it,
# so it is not an optional tool that happens to be installed.
#
# `FileSha256` is the digest of the installed executable and it is also the version check: an existing file is kept only when it hashes to the pin,
# so an `-AgeVersion` bump replaces what is there instead of leaving the old one in place and reporting it as already installed.
$binDir = Join-Path $hostDir 'bin'
if (-not (Test-Path -LiteralPath $binDir)) { New-Item -ItemType Directory -Path $binDir -Force | Out-Null }
$pinned = @(
  @{ Name = 'age'; File = 'age.exe'; Also = @('age-keygen.exe'); Archive = $true; ArchiveSha256 = 'f48d8f8f9ebe903ab5027ed067652f2cc1db94bc206976430133b905dcd8e8c7'; FileSha256 = '2821a4ed191da07372acd302e5f6feae7a7985e285e1417765ebe74025af45f0'; Url = ('https://github.com/FiloSottile/age/releases/download/' + $AgeVersion + '/age-' + $AgeVersion + '-windows-amd64.zip') },
  @{ Name = 'rclone'; File = 'rclone.exe'; Also = @(); Archive = $true; ArchiveSha256 = 'dd427474e0cdb8bf1461c742340c893f153ec7bede92e5c1c80659248ec1dfa8'; FileSha256 = 'a85e45ea173c71fba29698c784a2af6173a3baafc522e67b409c3de6c4ad80c7'; Url = ('https://github.com/rclone/rclone/releases/download/' + $RcloneVersion + '/rclone-' + $RcloneVersion + '-windows-amd64.zip') },
  @{ Name = 'WinSW'; File = 'WinSW.exe'; Also = @(); Archive = $false; ArchiveSha256 = '224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a'; FileSha256 = '224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a'; Url = ('https://github.com/winsw/winsw/releases/download/' + $WinSwVersion + '/WinSW-x64.exe') }
)
foreach ($binary in $pinned) {
  $target = Join-Path $binDir $binary.File
  if (Test-Path -LiteralPath $target) {
    $existing = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLower()
    if ($existing -eq $binary.FileSha256) {
      Say ('    ' + $binary.Name + ' already in ' + $binDir + ', at the pinned release')
      continue
    }
    Say ('    ' + $binary.Name + ' in ' + $binDir + ' is not the pinned release (sha256 ' + $existing + '); replacing it')
    Remove-Item -LiteralPath $target -Force
  }
  Say ('    downloading ' + $binary.Name + ' from ' + $binary.Url)
  $download = $target + '.download'
  try {
    Invoke-WebRequest -Uri $binary.Url -OutFile $download -UseBasicParsing -TimeoutSec $ExpandTimeoutSeconds
  }
  catch {
    Fail 2 ($binary.Name + ' to download') ($_.Exception.Message) 'The URL is pinned to a release tag; a moved release is a change to this script, not to the machine.'
  }
  $downloaded = (Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash.ToLower()
  if ($downloaded -ne $binary.ArchiveSha256) {
    Remove-Item -LiteralPath $download -Force -ErrorAction SilentlyContinue
    Fail 2 ($binary.Name + ' to be the release it names') ('sha256 ' + $downloaded + ' from ' + $binary.Url) ('Expected ' + $binary.ArchiveSha256 + '. Nothing was installed from it. A release tag that now serves different bytes is a change to this script, not to the machine.')
  }
  if ($binary.Archive) {
    $zip = $download + '.zip'
    Move-Item -LiteralPath $download -Destination $zip -Force
    $unpacked = Join-Path $binDir ($binary.Name.ToLower() + '-unpacked')
    Expand-Archive -LiteralPath $zip -DestinationPath $unpacked -Force
    # Every file this release has to leave behind: the executable the digest checks, and the ones that come with it. `age-keygen` is what creates
    # the backup key pair, and a service that can encrypt but not make a key is a service nobody can start.
    foreach ($wanted in (@($binary.File) + $binary.Also)) {
      $inner = Get-ChildItem -LiteralPath $unpacked -Recurse -Filter $wanted | Select-Object -First 1
      if ($inner -eq $null) { Fail 2 ($wanted + ' inside the ' + $binary.Name + ' archive') ('nothing named ' + $wanted + ' under ' + $unpacked) 'The pinned archive is not the release asset it names.' }
      Move-Item -LiteralPath $inner.FullName -Destination (Join-Path $binDir $wanted) -Force
    }
    Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $unpacked -Recurse -Force -ErrorAction SilentlyContinue
  }
  else {
    Move-Item -LiteralPath $download -Destination $target -Force
  }
  # The installed file, hashed after it is in place: this is the same value the next run compares, so a run that says "installed" and a run that
  # says "already at the pinned release" are the same claim about the same bytes.
  $installed = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLower()
  if ($installed -ne $binary.FileSha256) {
    Fail 2 ($binary.Name + ' to be the pinned executable once installed') ('sha256 ' + $installed + ' at ' + $target) ('Expected ' + $binary.FileSha256 + '. The archive matched, so this is the extraction or the copy - not the release.')
  }
  Say ('    ' + $binary.Name + ' -> ' + $target + ' (' + [math]::Round((Get-Item -LiteralPath $target).Length / 1MB, 1) + ' MB, sha256 verified)')
}

# 3 - the secrets, in the tree rather than in a checkout
Head 3 'the installation secrets'
$bash = ''
foreach ($candidate in @((Join-Path $env:ProgramFiles 'Git\bin\bash.exe'), (Join-Path $env:ProgramFiles 'Git\usr\bin\bash.exe'))) {
  if (Test-Path -LiteralPath $candidate) { $bash = $candidate; break }
}
if ($bash -eq '') {
  $found = Get-Command bash.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $bash = $found.Source }
}
if ($bash -eq '') { Fail 3 'Git Bash to be installed' 'bash.exe was not found' 'The installer installs Git for Windows silently; for a by-hand run, install it first.' }
if (Test-Path -LiteralPath $envFile) {
  Say ('    ' + $envFile + ' already exists: the installation''s secrets are kept')
}
else {
  # `--demo` is hardcoded in this piece, and it means one thing: no backup key and no backup disk, which is the only mode that can be set up
  # without the clinic's key media. It is not a claim that a clinic installation is a demo - that is a decision for the piece that installs the
  # backup service, and `start.sh` writes the mode into the file it generates.
  Say '    start.sh --demo --init --init-only: the same .env, placeholders and master key as every installation (no backup key in this piece)'
  $env:CLINIC_ENV_FILE = ConvertTo-PosixPath $envFile
  $env:CLINIC_MASTER_KEY_FILE = ConvertTo-PosixPath $masterKey
  $init = Invoke-Native -Exe $bash -ArgList @('deploy/local/start.sh', '--demo', '--init', '--init-only') -WorkDir $script:RepoRoot
  if ($init.Code -ne 0) { Fail 3 'start.sh --init --init-only to write the installation''s .env' ('exit ' + $init.Code) 'The message above is start.sh''s own; it refuses rather than writing a half installation.' }
}
if (-not (Test-Path -LiteralPath $envFile)) { Fail 3 'the .env in the configuration directory' $envFile 'start.sh writes it where CLINIC_ENV_FILE says; its absence means the --init run did not complete.' }
if (-not (Test-Path -LiteralPath $masterKey)) { Fail 3 'the master key in the secrets directory' $masterKey 'start.sh writes it where CLINIC_MASTER_KEY_FILE says.' }

# The .env is written for a container. Every connection string names the compose service, and three keys name paths that exist only inside an
# image. Each is rewritten for this machine, and the connection strings are found rather than listed, so a key added to the example is covered
# without an edit here.
try {
  $urls = Update-DatabaseUrls -Path $envFile -HostName '127.0.0.1' -Port $PostgresPort
}
catch {
  Fail 3 'every connection string in the .env to be rewritten for this machine' ($_.Exception.Message) 'The file is above; the message names the key it could not read.'
}
if ($urls.Count -eq 0) { Fail 3 'at least one connection string to rewrite' 'the .env holds none' 'The file is not the one start.sh writes; check CLINIC_ENV_FILE.' }
Set-DotEnvValue -Path $envFile -Key 'PLATFORM_MASTER_KEY_FILE' -Value $masterKey
Set-DotEnvValue -Path $envFile -Key 'UPLOAD_DIR' -Value $uploadsDir
# The backup heartbeat: the recovery service writes it natively, `backup.sh` writes it inside the Docker image. One writer per installation, and this
# is the native one's. It sits in Recovery rather than Logs because it is the record a dead scheduler must not be able to hide.
Set-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE' -Value (Join-Path $recoveryDir 'backup-heartbeat')
Set-DotEnvValue -Path $envFile -Key 'PORT' -Value "$ApiPort"
Say ('    ' + $urls.Count + ' connection strings -> 127.0.0.1:' + $PostgresPort)
Say ('    PLATFORM_MASTER_KEY_FILE -> ' + $masterKey)
Say ('    UPLOAD_DIR               -> ' + $uploadsDir)

# The file now holds the postgres superuser password, the bypass password and the JWT secret, so its permission is part of the step rather than a
# detail of it. `chmod 600` under Git Bash on NTFS is a no-op - the file keeps whatever the volume gives it - so this is an ACL, and it is read
# back: administrators and the system write it, the API accounts read it, nobody inherits anything.
try {
  $envGrants = @(($ADMINS + ':F'), ($SYSTEM + ':F'))
  foreach ($account in $ApiAccounts) { $envGrants += ($account + ':R') }
  Set-DirectoryAcl -Path $envFile -Grant $envGrants
  Assert-AclClosed -Path $envFile -Step 3 -Description 'the .env'
}
catch {
  Fail 3 'the .env to be readable only by the accounts that need it' ($_.Exception.Message) 'icacls needs to run as an administrator to change a file permission.'
}
$envAcl = (Get-Acl -LiteralPath $envFile).Access | ForEach-Object { $_.IdentityReference.Value }
Say ('    .env permissions: ' + ($envAcl -join ', '))

# 4 - the cluster, with the owner password the file already carries
Head 4 'the database cluster'
$ownerPassword = Get-DotEnvValue -Path $envFile -Key 'POSTGRES_PASSWORD'
if ($ownerPassword -eq '' -or $ownerPassword -eq 'GENERATE_ME') { Fail 4 'the owner password in the .env' ('it reads "' + $ownerPassword + '"') 'start.sh generates it; an empty or placeholder value means the file is not the one it wrote.' }
if (Test-Path -LiteralPath (Join-Path $databaseDir 'PG_VERSION')) {
  Say ('    ' + $databaseDir + ' already holds a cluster: not initialised again')
}
else {
  $passwordFile = Join-Path $env:TEMP ('pg-superuser-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.txt')
  [System.IO.File]::WriteAllText($passwordFile, $ownerPassword)
  $init = Invoke-Native -Exe $initdb -ArgList @('-D', $databaseDir, '-U', 'postgres', ('--pwfile=' + $passwordFile), '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C')
  Remove-Item -LiteralPath $passwordFile -Force
  if ($init.Code -ne 0) {
    # "could not create directory <parent>: File exists" is initdb failing to read the parent, not failing to create the child - the message is
    # about a directory that is there. The cause is a permission on the parent, and the ACL that names Administrators does not reach a filtered
    # token, which is why step 1 names the installing account as well.
    Fail 4 ('initdb to create a cluster in ' + $databaseDir) ('exit ' + $init.Code + ' - see the lines above; a "could not create directory ... File exists" naming ' + $DataRoot + ' is a permission on that directory rather than on the cluster') 'The message above is initdb''s own. A data directory with content in it, a path the current user cannot write, or a parent whose ACL does not reach the account running this, are the causes.'
  }
}

# 5 - configuration
Head 5 'the server configuration'
$conf = Join-Path $databaseDir 'postgresql.conf'
$settings = @(
  ('port = ' + $PostgresPort),
  "listen_addresses = '127.0.0.1'",
  'logging_collector = on',
  "log_directory = 'log'",
  "log_filename = 'postgresql-%Y-%m-%d.log'",
  'log_min_messages = warning'
)
$current = [System.IO.File]::ReadAllText($conf)
if ($current -notmatch 'native-stack\.ps1') {
  $block = "`r`n# --- the clinic installation (native-stack.ps1) ---`r`n" + ($settings -join "`r`n") + "`r`n"
  [System.IO.File]::AppendAllText($conf, $block, (New-Object System.Text.UTF8Encoding($false)))
}
foreach ($setting in $settings) { Say ('    ' + $setting) }

# 6 - the service
Head 6 'the PostgreSQL service'
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing -eq $null) {
  # `-P` only when there is a password to give it. PowerShell 5.1 drops an empty argument while it builds a native command line, so `-P ''`
  # reached pg_ctl as a bare `-P` and it answered "option requires an argument -- P" - which is what step 6 failed with on the first run that
  # reached it. NetworkService, the default, has no password, so the flag is left out rather than passed empty.
  $registerArgs = @('register', '-D', $databaseDir, '-N', $ServiceName, '-S', 'auto', '-U', $ServiceAccount)
  if ($ServicePassword -ne '') { $registerArgs += @('-P', $ServicePassword) }
  $register = Invoke-Native -Exe (Join-Path $pgBin 'pg_ctl.exe') -ArgList $registerArgs
  if ($register.Code -ne 0) { Fail 6 ('the PostgreSQL service ' + $ServiceName + ' to be registered') ('pg_ctl register exited ' + $register.Code + ': ' + $register.Output) 'pg_ctl needs to run as an administrator to create a service. A "option requires an argument" here means the arguments were built wrong, not that the account was refused.' }
}
else {
  Say ('    ' + $ServiceName + ' already exists: not registered again')
}
$start = Invoke-Native -Exe 'powershell.exe' -ArgList @('-NoProfile', '-Command', ('Start-Service -Name ' + $ServiceName)) -Quiet
if ($start.Code -ne 0) { Fail 6 ('the service ' + $ServiceName + ' to start') ($start.Output) ('Look at ' + (Join-Path $databaseDir 'log') + ' for the server''s own message.') }
if (-not (Wait-Postgres -BinDir $pgBin -Port $PostgresPort -Seconds $TimeoutSeconds)) {
  $logDir = Join-Path $databaseDir 'log'
  $log = ''
  if (Test-Path -LiteralPath $logDir) {
    $newest = Get-ChildItem -LiteralPath $logDir -File | Sort-Object LastWriteTime | Select-Object -Last 1
    if ($newest -ne $null) { $log = [System.IO.File]::ReadAllText($newest.FullName) }
  }
  Fail 6 ('PostgreSQL to answer on 127.0.0.1:' + $PostgresPort) ('no answer within ' + $TimeoutSeconds + ' seconds; the service is ' + (Get-Service -Name $ServiceName).Status) ('The server log is above and at ' + $logDir + '. A cluster the service account cannot write, or a port already taken, are the two usual causes.' + "`n" + $log)
}
Say ('    PostgreSQL answers on 127.0.0.1:' + $PostgresPort)

# 7 - the schema
Head 7 'the database and its roles'
$env:PATH = $pgBin + ';' + $env:PATH
$env:PGPASSWORD = $ownerPassword
$exists = Invoke-Native -Exe (Join-Path $pgBin 'psql.exe') -ArgList @('-h', '127.0.0.1', '-p', "$PostgresPort", '-U', 'postgres', '-d', 'postgres', '-tAc', "SELECT 1 FROM pg_database WHERE datname = 'clinic_system'") -Quiet
if ($exists.Output.Trim() -ne '1') {
  $create = Invoke-Native -Exe (Join-Path $pgBin 'createdb.exe') -ArgList @('-h', '127.0.0.1', '-p', "$PostgresPort", '-U', 'postgres', 'clinic_system')
  if ($create.Code -ne 0) { Fail 7 'the clinic_system database to exist' ('createdb exited ' + $create.Code) 'The message above is createdb''s own.' }
  Say '    clinic_system created'
}
else {
  Say '    clinic_system already exists'
}
Import-DotEnv -Path $envFile
$serverDir = Join-Path $script:RepoRoot 'server'
if (-not (Test-Path -LiteralPath (Join-Path $serverDir 'dist\server.js'))) { Fail 7 'server\dist to be built' (Join-Path $serverDir 'dist\server.js') 'Run npm ci and npm run build in server\ first: the services run the compiled output, not ts-node.' }
$roles = Invoke-Native -Exe 'node.exe' -ArgList @('dist/cli/db-roles.js') -WorkDir $serverDir
if ($roles.Code -ne 0) { Fail 7 'the roles to be created' ('db-roles exited ' + $roles.Code) 'The message above is db-roles'' own; it names the role and the statement.' }
$migrate = Invoke-Native -Exe 'npx.cmd' -ArgList @('prisma', 'migrate', 'deploy') -WorkDir $serverDir
if ($migrate.Code -ne 0) { Fail 7 'the migrations to apply' ('prisma migrate deploy exited ' + $migrate.Code) 'The message above is Prisma''s own. A migration that needs an extension this PostgreSQL does not have is the usual cause.' }
# The same four steps the Docker installation runs, in the same order (`deploy/compose.yaml`, the migrate service): the roles, the migrations, the roles again
# for the objects the migrations just created, and the queue schema. The queue step is not optional and it is not the migration's: `20261219030000_queue_schema`
# creates the schema and grants it, but the tables inside it are pg-boss's own, created by `queue-schema.js` as the migration owner. Without it the API starts,
# connects, and then refuses - pg-boss's `check()` finds no installation and the server exits with "pg-boss is not installed", which is exactly how step 8
# failed the first time it ran against a database built this way.
$rolesAgain = Invoke-Native -Exe 'node.exe' -ArgList @('dist/cli/db-roles.js') -WorkDir $serverDir
if ($rolesAgain.Code -ne 0) { Fail 7 'the roles to be granted on the objects the migrations created' ('db-roles exited ' + $rolesAgain.Code) 'The second run is the one that grants on the tables; the first ran before they existed.' }
$queueSchema = Invoke-Native -Exe 'node.exe' -ArgList @('dist/cli/queue-schema.js') -WorkDir $serverDir
if ($queueSchema.Code -ne 0) { Fail 7 'the queue schema to be installed' ('queue-schema exited ' + $queueSchema.Code) 'This runs as the migration owner, which is the role the default privileges are scoped to. A different role here leaves tables that app_queue cannot use.' }

# 8 - the API
Head 8 'the API'
$apiLog = Join-Path $logsDir 'api.out.log'
$apiErr = Join-Path $logsDir 'api.err.log'
# The env file is quoted as one argument: a path with a space in it would otherwise arrive as two arguments.
$apiArgs = '--env-file="' + $envFile + '" dist/server.js'
$api = Start-Process -FilePath 'node.exe' -ArgumentList $apiArgs -WorkingDirectory $serverDir -PassThru -RedirectStandardOutput $apiLog -RedirectStandardError $apiErr
$ready = Wait-Http -Url ('http://127.0.0.1:' + $ApiPort + '/health/ready') -Seconds $TimeoutSeconds
if (-not $ready.Ok) {
  $out = ''
  if (Test-Path -LiteralPath $apiLog) { $out = [System.IO.File]::ReadAllText($apiLog) }
  $err = ''
  if (Test-Path -LiteralPath $apiErr) { $err = [System.IO.File]::ReadAllText($apiErr) }
  Stop-Process -Id $api.Id -Force -ErrorAction SilentlyContinue
  Fail 8 ('/health/ready to answer 200 on http://127.0.0.1:' + $ApiPort) ($ready.Body) ('The API''s own output is above and in ' + $apiLog + ' and ' + $apiErr + '. The endpoint names the dependency that is not ready.' + "`n" + $out + "`n" + $err)
}
Say ('    ' + $ready.Body)
Stop-Process -Id $api.Id -Force -ErrorAction SilentlyContinue
Say ''
Say 'native stack: the tree, the database service, the schema and the API all came up without Docker.'
Say ('log: ' + $script:LogFile)
exit 0
