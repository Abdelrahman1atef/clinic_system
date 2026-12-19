#Requires -Version 5.1
<#
.SYNOPSIS
  The native Windows stack, brought up without Docker: PostgreSQL as a service, the schema, and the API answering /health/ready.

.DESCRIPTION
  079 (WP-06). This is the first piece of the native installation, written so the Windows CI job can run it: every step below is a step the
  installer will perform on a clinic's machine, in the same order, with the same paths, and nothing here needs Docker.

  What it does, and what each step proves:

    1  the tree           C:\Program Files\Kelancare\Host and C:\ProgramData\Kelancare\*, the layout `windows-layout.ts` asserts against the plan
    2  PostgreSQL         the EDB binaries unpacked under Host\pgsql - no installer, no pgAdmin, no StackBuilder
    3  initdb             a cluster in ProgramData\Database, UTF-8, SCRAM authentication
    4  configuration      the port, the loopback listen address, and a log directory that makes a failed start readable
    5  the service        `pg_ctl register` (the documented Windows service path), a non-administrator account, the ACL it needs, and a wait
    6  the secrets        `deploy/local/start.sh --init --init-only`: the same file, the same placeholders, the same master key as every other
                          installation - and no second implementation of the list
    7  the schema         `db-roles` then `prisma migrate deploy`, both of which run natively unchanged
    8  the API            `node dist/server.js` with the .env, waiting for /health/ready, which checks the database, the session store and the
                          upload directory

  What it deliberately does not do yet: install the three Windows services (WinSW), Caddy, backups, updates. Those are the next pieces, and
  each of them extends this script rather than replacing it.

  It is safe to run twice: the tree is created idempotently, an existing cluster is not re-initialised, an existing .env is never overwritten
  (start.sh refuses), and an existing service is started rather than re-registered.

.PARAMETER PostgresZip
  The EDB Windows binaries zip, already downloaded. The CI job downloads it; a person running this by hand can too.

.PARAMETER PostgresPort
  Default 5433, not 5432: a machine may already run a PostgreSQL on 5432, and a CI runner often does. A clinic installation uses 5432.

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
  [int]$ApiPort = 5000,
  [int]$TimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
$script:Total = 8
$script:LogFile = Join-Path $env:TEMP ('native-stack-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$script:RepoRoot = $RepoRoot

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

# One key, rewritten in place. No end anchor: .NET's multiline `$` does not match before the `\r` of a CRLF file, so a pattern ending in `$`
# matches nothing there and the change silently does not happen (the same trap as the installer's CLIENT_URL correction).
function Set-DotEnvValue {
  param([string]$Path, [string]$Key, [string]$Value)
  $raw = [System.IO.File]::ReadAllText($Path)
  $pattern = '(?im)^' + [regex]::Escape($Key) + '=[^\r\n]*'
  if (-not [regex]::IsMatch($raw, $pattern)) { throw ($Key + ' is not in ' + $Path) }
  # A MatchEvaluator, not a replacement string: `$` is special in a replacement, and a password or a path is a value, not a pattern.
  $updated = [regex]::Replace($raw, $pattern, { param($match) $Key + '=' + $Value })
  [System.IO.File]::WriteAllText($Path, $updated, (New-Object System.Text.UTF8Encoding($false)))
  $check = Get-DotEnvValue -Path $Path -Key $Key
  if ($check -ne $Value) { throw ($Key + ' reads "' + $check + '" after being set to "' + $Value + '"') }
}

# One connection string, rebuilt rather than patched: the .env carries `postgres:5432` as the host and a password generated for the compose
# cluster, and both are wrong on a machine. Rebuilding from the parts means the user keeps its password from the .env and the owner gets the one
# initdb was given, which is the pair that actually matches the roles.
function Set-DatabaseUrl {
  param([string]$Path, [string]$Key, [string]$Password, [string]$HostName, [int]$Port)
  $value = Get-DotEnvValue -Path $Path -Key $Key
  $match = [regex]::Match($value, '^(postgresql://)([^:]+):([^@]*)@([^/]+)(/.*)$')
  if (-not $match.Success) { throw ($Key + ' is not a postgresql:// URL: ' + ($value -replace ':[^:@]+@', ':***@')) }
  $rebuilt = $match.Groups[1].Value + $match.Groups[2].Value + ':' + $Password + '@' + $HostName + ':' + $Port + $match.Groups[5].Value
  Set-DotEnvValue -Path $Path -Key $Key -Value $rebuilt
  return ($rebuilt -replace ':[^:@]+@', ':***@')
}

function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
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

# 1 - the tree
Head 1 'the installation tree'
$hostDir = Join-Path $InstallRoot 'Host'
$databaseDir = Join-Path $DataRoot 'Database'
foreach ($dir in @($hostDir, $databaseDir, (Join-Path $DataRoot 'Uploads'), (Join-Path $DataRoot 'Configuration'), (Join-Path $DataRoot 'Secrets'), (Join-Path $DataRoot 'Logs'))) {
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}
Say ('    ' + $InstallRoot + '\Host')
Say ('    ' + $DataRoot + '\{Database,Uploads,Configuration,Secrets,Logs}')

# 2 - the PostgreSQL binaries
Head 2 'PostgreSQL binaries'
if (-not (Test-Path -LiteralPath $PostgresZip)) { Fail 2 'the EDB binaries zip to exist' $PostgresZip 'Download it from https://www.enterprisedb.com/download-postgresql-binaries and pass its path as -PostgresZip.' }
$pgDir = Join-Path $hostDir 'pgsql'
$pgBin = Join-Path $pgDir 'bin'
if (-not (Test-Path -LiteralPath (Join-Path $pgBin 'initdb.exe'))) {
  Say ('    expanding ' + $PostgresZip)
  Expand-Archive -LiteralPath $PostgresZip -DestinationPath $hostDir -Force
  # The archive carries one top-level directory named after the version; the tree the installer documents is `Host\pgsql`.
  if (-not (Test-Path -LiteralPath $pgBin)) {
    $inner = Get-ChildItem -LiteralPath $hostDir -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin\initdb.exe') } | Select-Object -First 1
    if ($inner -eq $null) { Fail 2 'the archive to contain bin\initdb.exe' ('nothing under ' + $hostDir) 'The zip is not the EDB binaries archive: it should hold a directory with bin\initdb.exe inside.' }
    Move-Item -LiteralPath $inner.FullName -Destination $pgDir
  }
}
$initdb = Join-Path $pgBin 'initdb.exe'
if (-not (Test-Path -LiteralPath $initdb)) { Fail 2 'bin\initdb.exe under the install root' $pgBin 'The archive expanded somewhere unexpected; check its top-level directory.' }
Say ('    ' + $initdb)

# 3 - the cluster
Head 3 'the database cluster'
$ownerPasswordFile = Join-Path $DataRoot 'Configuration\owner-password.txt'
if (Test-Path -LiteralPath (Join-Path $databaseDir 'PG_VERSION')) {
  Say ('    ' + $databaseDir + ' already holds a cluster: not initialised again')
}
else {
  $passwordFile = Join-Path $env:TEMP ('pg-superuser-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.txt')
  # A password rather than trust: the owner connection in .env names one, and a cluster that accepts anything is not what a clinic gets.
  $ownerPassword = [guid]::NewGuid().ToString('N').Substring(0, 24)
  [System.IO.File]::WriteAllText($passwordFile, $ownerPassword)
  $init = Invoke-Native -Exe $initdb -ArgList @('-D', $databaseDir, '-U', 'postgres', ('--pwfile=' + $passwordFile), '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C')
  Remove-Item -LiteralPath $passwordFile -Force
  if ($init.Code -ne 0) { Fail 3 ('initdb to create a cluster in ' + $databaseDir) ('exit ' + $init.Code) 'The message above is initdb''s own. A data directory with content in it, or a path the current user cannot write, are the two usual causes.' }
  # The owner password the .env will carry. It is written by start.sh below as POSTGRES_PASSWORD; this file is how the two agree.
  [System.IO.File]::WriteAllText($ownerPasswordFile, $ownerPassword, (New-Object System.Text.UTF8Encoding($false)))
}
if (-not (Test-Path -LiteralPath $ownerPasswordFile)) { Fail 3 'the owner password to be on disk from the initdb run' $ownerPasswordFile ('Re-run with an empty ' + $databaseDir + ' so initdb runs again.') }
$ownerPassword = ([System.IO.File]::ReadAllText($ownerPasswordFile)).Trim()

# 4 - configuration
Head 4 'the server configuration'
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

# 5 - the service
Head 5 'the PostgreSQL service'
$aclName = 'NETWORK SERVICE'
if ($ServiceAccount -eq 'LocalSystem' -or $ServiceAccount -eq 'NT AUTHORITY\SYSTEM') { $aclName = 'SYSTEM' }
# The SID form (S-1-5-20 is NetworkService) works in every language Windows ships; the name form is the fallback.
$acl = Invoke-Native -Exe 'icacls.exe' -ArgList @($DataRoot, '/grant', '*S-1-5-20:(OI)(CI)F') -Quiet
if ($acl.Code -ne 0) {
  $acl = Invoke-Native -Exe 'icacls.exe' -ArgList @($DataRoot, '/grant', ($aclName + ':(OI)(CI)F')) -Quiet
  if ($acl.Code -ne 0) { Fail 5 ('the data directory to be writable by ' + $aclName) ($acl.Output) 'The service cannot start a cluster it cannot write; the ACL is the reason it would fail, so it is set before the service exists.' }
}
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existing -eq $null) {
  $register = Invoke-Native -Exe (Join-Path $pgBin 'pg_ctl.exe') -ArgList @('register', '-D', $databaseDir, '-N', $ServiceName, '-S', 'auto', '-U', $ServiceAccount, '-P', '')
  if ($register.Code -ne 0) { Fail 5 ('the PostgreSQL service ' + $ServiceName + ' to be registered') ('pg_ctl register exited ' + $register.Code) 'pg_ctl needs to run as an administrator to create a service.' }
}
else {
  Say ('    ' + $ServiceName + ' already exists: not registered again')
}
$start = Invoke-Native -Exe 'powershell.exe' -ArgList @('-NoProfile', '-Command', ('Start-Service -Name ' + $ServiceName)) -Quiet
if ($start.Code -ne 0) { Fail 5 ('the service ' + $ServiceName + ' to start') ($start.Output) ('Look at ' + (Join-Path $databaseDir 'log') + ' for the server''s own message.') }
if (-not (Wait-Postgres -BinDir $pgBin -Port $PostgresPort -Seconds $TimeoutSeconds)) {
  $logDir = Join-Path $databaseDir 'log'
  $log = ''
  if (Test-Path -LiteralPath $logDir) {
    $newest = Get-ChildItem -LiteralPath $logDir -File | Sort-Object LastWriteTime | Select-Object -Last 1
    if ($newest -ne $null) { $log = [System.IO.File]::ReadAllText($newest.FullName) }
  }
  Fail 5 ('PostgreSQL to answer on 127.0.0.1:' + $PostgresPort) ('no answer within ' + $TimeoutSeconds + ' seconds; the service is ' + (Get-Service -Name $ServiceName).Status) ('The server log is above and at ' + $logDir + '. A cluster owned by another account, or a port already taken, are the two usual causes.' + "`n" + $log)
}
Say ('    PostgreSQL answers on 127.0.0.1:' + $PostgresPort)

# 6 - the secrets
Head 6 'the installation secrets'
$bash = ''
foreach ($candidate in @((Join-Path $env:ProgramFiles 'Git\bin\bash.exe'), (Join-Path $env:ProgramFiles 'Git\usr\bin\bash.exe'))) {
  if (Test-Path -LiteralPath $candidate) { $bash = $candidate; break }
}
if ($bash -eq '') {
  $found = Get-Command bash.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $bash = $found.Source }
}
if ($bash -eq '') { Fail 6 'Git Bash to be installed' 'bash.exe was not found' 'The installer installs Git for Windows silently; for a by-hand run, install it first.' }
$envFile = Join-Path $script:RepoRoot 'deploy\.env'
if (Test-Path -LiteralPath $envFile) {
  Say ('    ' + $envFile + ' already exists: the installation''s secrets are kept')
}
else {
  $init = Invoke-Native -Exe $bash -ArgList @('deploy/local/start.sh', '--demo', '--init', '--init-only') -WorkDir $script:RepoRoot
  if ($init.Code -ne 0) { Fail 6 'start.sh --init --init-only to write deploy\.env' ('exit ' + $init.Code) 'The message above is start.sh''s own; it refuses rather than writing a half installation.' }
}
$masterKey = Join-Path $script:RepoRoot 'deploy\secrets\platform-master-key.json'
if (-not (Test-Path -LiteralPath $masterKey)) { Fail 6 'the master key beside the .env' $masterKey 'start.sh writes it with the secrets; its absence means the --init run did not complete.' }

# The .env is written for a container: three keys name paths that exist only inside one, and the four URLs name the compose service.
$uploadDir = Join-Path $DataRoot 'Uploads'
Set-DotEnvValue -Path $envFile -Key 'POSTGRES_PASSWORD' -Value $ownerPassword
# Each role keeps the password the .env generated for it; only the host, the port and the owner's password change, because those are the three
# that were facts about the compose stack rather than about the roles.
$urls = @(
  @{ Key = 'DATABASE_URL'; Password = (Get-DotEnvValue -Path $envFile -Key 'DB_APP_PASSWORD') },
  @{ Key = 'DATABASE_BYPASS_URL'; Password = (Get-DotEnvValue -Path $envFile -Key 'DB_BYPASS_PASSWORD') },
  @{ Key = 'DATABASE_MIGRATION_URL'; Password = $ownerPassword },
  @{ Key = 'DATABASE_SESSION_STORE_URL'; Password = (Get-DotEnvValue -Path $envFile -Key 'DB_STORE_PASSWORD') }
)
foreach ($url in $urls) {
  $shown = Set-DatabaseUrl -Path $envFile -Key $url.Key -Password $url.Password -HostName '127.0.0.1' -Port $PostgresPort
  Say ('    ' + $url.Key + ' -> ' + $shown)
}
Set-DotEnvValue -Path $envFile -Key 'PLATFORM_MASTER_KEY_FILE' -Value $masterKey
Set-DotEnvValue -Path $envFile -Key 'UPLOAD_DIR' -Value $uploadDir
Set-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE' -Value (Join-Path $DataRoot 'Logs\backup-last-success')
Set-DotEnvValue -Path $envFile -Key 'PORT' -Value "$ApiPort"
Say ('    PLATFORM_MASTER_KEY_FILE -> ' + $masterKey)
Say ('    UPLOAD_DIR               -> ' + $uploadDir)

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

# 8 - the API
Head 8 'the API'
$apiLog = Join-Path $DataRoot 'Logs\api.out.log'
$apiErr = Join-Path $DataRoot 'Logs\api.err.log'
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
