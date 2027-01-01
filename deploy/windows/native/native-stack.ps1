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
    2  the binaries       the EDB archive, verified by digest and unpacked into C:\ProgramData\Kelancare\Host\pgsql (with a bound, because 324 MB that prints nothing reads
                          as a hang), with pgAdmin and StackBuilder removed from it, plus the three executables the recovery service runs from
                          Host\bin: age (with age-keygen), rclone and WinSW, each pinned to a release tag and verified by digest
    3  the secrets        `deploy/local/start.sh --init --init-only` writes them, into Configuration and Secrets rather than into a checkout,
                          and then every connection string and every path in the file is rewritten for this machine
    4  the cluster        initdb in ProgramData\Database, UTF-8, SCRAM, with the owner password the .env already carries
    5  configuration      the port, the loopback listen address, and a log directory that makes a failed start readable
    6  the service        `pg_ctl register` (the documented Windows service path), the ACL the account needs, and a wait
    7  the program,       the API and the runtime are copied into Host\app and Host\node before anything runs them - the payload is a download the
       then the schema   installer deletes, so no service is pointed at it - then `db-roles` and `prisma migrate deploy`, run natively unchanged
    8  the API and the      `clinic-api` and `clinic-worker` as WinSW services, each running `node dist/server.js` from the installation with the .env and its own
       worker             PROCESS_ROLE - the HTTP tier and the schedulers in two processes - with the accounts' permissions granted once the
                          services exist, and /health/ready and the worker's /health waited for
    9  the gateway        Caddy, pinned by digest, as the `clinic-gateway` service: the clinic's name in the hosts file, the built app served from
                          the installation, HTTPS on 443 certified by Caddy's own authority, and the elevated trust step - the same
                          `desktop/installer/trust-root.ps1` the installer runs, generated with this address - then /health/ready and the app
                          fetched with the certificate verified, and the Root store read back against the record the trust step wrote

  What it deliberately does not do yet: backups and the recovery service (`deploy/windows/recovery/` installs that one), updates, repair and
  rollback. Each extends this script rather than replacing it.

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
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  # Not mandatory at the parameter: `-ServicesOnly` repairs permissions and touches no archive, and a repair that demands a 324 MB zip the machine does
  # not have is a repair nobody runs. Step 2 checks it before it is used, which is where an empty value has to fail.
  [string]$PostgresZip = '',
  [int]$PostgresPort = 5433,
  [string]$ServiceName = 'kelancare-postgres',
  [string]$ServiceAccount = 'NT AUTHORITY\NetworkService',
  # Only a named account with a password needs one; the built-in accounts (NetworkService, LocalSystem) do not, and `-P` is omitted for them.
  [string]$ServicePassword = '',
  [int]$ApiPort = 5000,
  [int]$TimeoutSeconds = 300,
  [int]$ExpandTimeoutSeconds = 900,
  # The account running the install, which may write Uploads and Logs while it works. It is not the account the services run as: those are the
  # virtual accounts `NT SERVICE\clinic-api` and `NT SERVICE\clinic-worker`, and they are granted in step 8, after they exist - `icacls` cannot
  # map an account the service control manager has not created yet.
  [string[]]$ApiAccounts = @($env:USERNAME),
  [string[]]$RecoveryAccounts = @($env:USERNAME),
  [string]$ApiServiceName = 'clinic-api',
  [string]$WorkerServiceName = 'clinic-worker',
  [string]$GatewayServiceName = 'clinic-gateway',
  # The port the worker answers its own /health on. The API's port is -ApiPort; a worker has no routes, so a port it can be asked about is the only
  # answer it gives.
  [string]$WorkerHealthPort = '5001',
  # The address this installation serves, compiled into the desktop shell at build time (desktop/address.md) and written into the hosts file here.
  # `clinic.local` is what deploy/env.local.example sets as CLIENT_URL and what deploy/local/start.sh prints as the hosts line, so the shell and the
  # installation agree by construction rather than by a second decision.
  [string]$ClinicAddress = 'https://clinic.local',
  # The built clinic app the gateway serves. Empty means client\dist in this tree; the installer passes the copy its payload carries.
  [string]$ClientDist = '',
  # The trust step, which is the installer's own script rather than a second copy of it: the template is generated with -ClinicAddress and run here,
  # because this is the elevated moment the decision names. A failure never fails the install.
  [string]$TrustScript = '',
  # Caddy, pinned by version and by the digest of the archive: the same release deploy/web.Dockerfile pins and the desktop proof runs.
  [string]$CaddyVersion = '2.11.9',
  [string]$CaddyUrl = 'https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_windows_amd64.zip',
  [string]$CaddyZipSha256 = 'ad93112d335ee687100c4c9f11bced16ca590377976b7fe7883882b9e797e472',
  # The payload's own copies of the pinned binaries. Empty means "download them from the release tags below", which is what a run from a checkout
  # does; the installer passes the directory its payload carries and each file is still checked against the same digest, so a payload with a
  # tampered binary fails here exactly as a tampered download would.
  [string]$BinariesDir = '',
  # node.exe: the services and the migration CLIs run with this one. Empty means the PATH; the installer passes the runtime its payload carries,
  # because a clinic's machine has no Node.js installed and is not going to get one.
  [string]$NodeExe = '',
  # bash.exe: `deploy/local/start.sh` writes the installation's secrets and is a shell script. Empty means Git for Windows in its usual place or on
  # the PATH; the installer passes the copy its payload carries.
  [string]$BashPath = '',
  # Stage the binaries and stop, after step 2. It is what the payload build needs: one table of pinned releases, one verification, so the binaries
  # in the installer are the binaries this script would have downloaded. Pass -InstallRoot and -DataRoot a scratch directory with it - step 1
  # creates the tree before step 2 runs.
  [switch]$BinariesOnly,
  # age and WinSW live in Host\bin for the recovery service. The age version is a key-format decision and it belongs to the backup owner: v1.4.0
  # generates post-quantum keys by default, and a key it writes cannot be read by the 1.3 binary the Docker backup image carries. Pinned to 1.3.2
  # so one installation's keys stay readable on both paths until that decision is taken deliberately.
  [string]$AgeVersion = 'v1.3.2',
  [string]$WinSwVersion = 'v2.15.0',
  [string]$RcloneVersion = 'v1.76.1',
  # The archive this installer was built and tested against, by content. A version number in a filename is a claim; this is the file. If you
  # downloaded a different EDB build, pass the digest of the file you have - and know that you are then installing a build nobody has run.
  # Empty means the pinned value in `deploy\windows\setup\archive-digest.ps1`, which is the one copy the build and the workflows load too.
  [string]$PostgresZipSha256 = '',
  # 079 (the upload blocker of 2026-12-23): re-apply the permissions on the shared directories and stop. The repair path for a clinic whose services
  # cannot write where they must - after a re-run that stopped between step 1 and step 8, or after another script replaced a set it did not compose.
  # It needs the services to exist and changes nothing else: no tree, no cluster, no service definition, no restart.
  [switch]$ServicesOnly,
  # 079 (T030): stop before the schema. The update apply replaces the files and then migrates in a phase of its own, because its journal has to name
  # `migrating` before anything migrates - and a migration that happens as a side effect of the replacement cannot be journalled that way. Nothing
  # else changes: without this switch step 7 runs exactly what it always ran, through `schema.ps1`.
  [switch]$NoSchema,
  # 079 (T030): register the services and do not start them. `-NoSchema` alone was not enough, and the reason is the whole point of the fence: an
  # apply that stopped the clinic, replaced the files and let the setup start it again would run the migrations against a clinic that is answering -
  # the state the fence exists to prevent - and would run the new program against the old schema while it did it. With this switch the setup installs
  # the definitions, the accounts, the grants and the gateway's configuration, and the apply's own `starting` and `ready` phases do the rest, in the
  # order its journal names.
  [switch]$NoStart
)

# 079 (#340): every read of a variable that was never set is an error on the line that made it, not a silent `$null` forty lines later.
#
# This cost three CI cycles: step 9 wrote `CLINIC_CADDY_DATA=` + `$caddyData` while `$caddyData` was assigned ninety lines further down, so the
# envfile carried an empty value, Caddy loaded it, and `storage file_system` had no root - an error that reads exactly like "the variable never
# arrived". Strict mode names the read instead: `The variable '$caddyData' cannot be retrieved because it has not been set.` Every other failure
# this script has had was louder than that one, which is why this is the last place the class could hide.
#
# `Latest` rather than `2.0`: it also refuses a property that does not exist and an index outside an array, which are the same mistake one step
# further from the variable - reading something that is not there and getting `$null` instead of an answer. The trap below turns any of them into
# a step number and a stack trace.
Set-StrictMode -Version Latest

$ErrorActionPreference = 'Stop'

# 079 (#419): the digest's value is pinned once, in `deploy\windows\setup\archive-digest.ps1` - the same file `build-payload.ps1` and the four Windows
# workflows load. This script keeps its own comparison and its own words, because the person reading it is at a clinic and the useful advice there is
# "pass -PostgresZipSha256 <what you have>", not the build's "do not unpack it". One value, two audiences; a second copy of the number is what drifts.
. (Join-Path $PSScriptRoot '..\setup\archive-digest.ps1')
# The one definition of who may write the shared directories, shared with the recovery installer: see `instance-acl.ps1` for what went wrong when each
# script wrote its own.
. (Join-Path $PSScriptRoot 'instance-acl.ps1')
# 079 (#741 follow-up): the refusal to install without an administrator's token, one definition shared with `install-host.ps1`. The setup already
# refuses in `customInit`; these two entry points are the ones a person or a lane reaches without it, and both began step 1 before this existed.
. (Join-Path $PSScriptRoot 'assert-install-elevation.ps1')
# 079 (#1034): the grant the restore's fence needs lives on the service objects, so it is written by the step that creates them.
. (Join-Path $PSScriptRoot '..\recovery\service-control.ps1')
# 079 (T030): the schema order, in one file, because the update apply runs the same five commands in a phase of its own (`schema.ps1`).
. (Join-Path $PSScriptRoot 'schema.ps1')
# 079 (#1070): who a service is actually running as, read from its process - shared with the update apply, which starts the services the installation
# registered and, before this, asked nothing about the account it started them under.
. (Join-Path $PSScriptRoot '..\setup\service-account.ps1')
if ($PostgresZipSha256 -eq '') { $PostgresZipSha256 = Get-PostgresZipPin }
$script:Total = 10
$script:Step = 1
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

# A digest that needs no module. `Get-FileHash` lives in `Microsoft.PowerShell.Utility`, which autoloads only when `PSModulePath` is usable - and a
# PowerShell started by an installer's `nsExec` inherits an environment where it was not: the first install from the setup died at step 2 with
# "The term 'Get-FileHash' is not recognized" while the same script ran perfectly from a normal shell. A hash function that needs no module cannot fail
# this way again, and every digest in this script goes through this one.
function Get-FileDigest {
  param([string]$Path)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($Path)
  try { $bytes = $sha.ComputeHash($stream) } finally { $stream.Dispose(); $sha.Dispose() }
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

# An extraction that needs no module either: `Expand-Archive` is in `Microsoft.PowerShell.Archive`, the same trap as `Get-FileHash`. The archive is a
# zip and .NET can open a zip without PowerShell's module loader being in a fit state.
function Expand-ZipArchive {
  param([string]$Path, [string]$Destination)
  try { [void][System.Reflection.Assembly]::LoadWithPartialName('System.IO.Compression.FileSystem') } catch { }
  [System.IO.Compression.ZipFile]::ExtractToDirectory($Path, $Destination)
}

function Head {
  param([int]$Number, [string]$Text)
  $script:Step = $Number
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
  # A set with no principal in it is not a set. `icacls` would be handed `/grant` with nothing after it, process no file and exit non-zero - the same
  # malformed command as a `/remove:g` with no principal, and the same "Successfully processed 0 files" back (#741).
  $Grant = @($Grant | Where-Object { $_ -ne '' -and -not $_.StartsWith(':') })
  if ($Grant.Count -eq 0) { throw ('no principal was named for ' + $Path + ', so there is no set to write') }
  $icaclsArgs = @($Path, '/inheritance:r')
  $first = $true
  foreach ($entry in $Grant) {
    if ($first) { $icaclsArgs += '/grant:r' } else { $icaclsArgs += '/grant' }
    $icaclsArgs += $entry
    $first = $false
  }
  $result = Invoke-Native -Exe 'icacls.exe' -ArgList $icaclsArgs -Quiet
  if ($result.Code -ne 0) { throw ('icacls ' + $Path + ' failed: ' + $result.Output) }
  # Read back rather than assumed: the exit code says a command ran, and this says the directory holds the set that was asked for (#741).
  Assert-AclGrants -Path $Path -Grant $Grant -RequireProtected
}

# The Secrets directory's one ACL, written in one place because it has two callers: the API and the worker are granted read before they start
# (step 8), and the gateway joins the same set when it exists (step 9). A grant written twice is a grant that a later step wipes - `Set-DirectoryAcl`
# removes inheritance and replaces the set, so every caller has to name everything that should survive.
function Set-SecretsAcl {
  param([string]$Path, [string[]]$ReadAccounts)
  $grants = @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'), ($env:USERNAME + ':(OI)(CI)F'))
  foreach ($account in $ReadAccounts) { $grants += ($account + ':(OI)(CI)R') }
  Set-DirectoryAcl -Path $Path -Grant $grants
}

# A virtual service account is resolvable a moment after the service control manager creates it, not at the instant `install` returns. `icacls`
# does not wait, and its refusal is about the name rather than about the directory - "No mapping between account names and security IDs was done" -
# which reads like a permissions problem and is a race. This is the wait, bounded, with the name in the message if it never resolves.
function Wait-Account {
  param([string]$Name, [int]$Seconds = 60)
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $account = New-Object System.Security.Principal.NTAccount($Name)
      $sid = $account.Translate([System.Security.Principal.SecurityIdentifier])
      return $sid.Value
    }
    catch {
      Start-Sleep -Milliseconds 500
    }
  }
  throw ('the account ' + $Name + ' did not resolve within ' + $Seconds + ' seconds: the service exists, its virtual account does not')
}

# A grant added to whatever a directory already has, for the one case where removing inheritance would be a regression: `Host` inherits from
# Program Files, and the recovery service's own account reads age and rclone out of `Host\bin` without this script granting it. Adding is the right
# shape there; replacing the set is right for the data directories, where the point is that only the named accounts can read them.
# The account a service's process is **actually** running as, and the comparison against the virtual account it is defined for: both live in
# `deploy\windows\setup\service-account.ps1`, dot-sourced at the top of this file, because the update apply starts these same services and has to hold
# them to the same answer (`Test-RunningAccount`). It was defined here until #1070.

function Add-DirectoryGrant {
  param([string]$Path, [string[]]$Grant)
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $Grant = @($Grant | Where-Object { $_ -ne '' -and -not $_.StartsWith(':') })
  if ($Grant.Count -eq 0) { return }
  $icaclsArgs = @($Path, '/grant')
  foreach ($entry in $Grant) { $icaclsArgs += $entry }
  $result = Invoke-Native -Exe 'icacls.exe' -ArgList $icaclsArgs -Quiet
  if ($result.Code -ne 0) { throw ('icacls ' + $Path + ' failed: ' + $result.Output) }
  # Added, so what is asserted is that the entries arrived - not that the directory holds only them.
  Assert-AclGrants -Path $Path -Grant $Grant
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

# The GET, through .NET rather than `Invoke-WebRequest`: same reason as `Get-FileDigest`. `Invoke-WebRequest` lives in `Microsoft.PowerShell.Utility`, and
# step 8 waits on this for both services - the one place a module that did not load would look like an API that never came up.
# What a failed request means, decided away from the catch that caught it so it can be tested without provoking a network failure of one particular
# kind. The property read is the point: `$_.Exception.Response` is only a property of a `System.Net.WebException`, and reading it off anything else is
# itself an error - which, under `$ErrorActionPreference = 'Stop'`, escapes the catch and kills the step. That is what happened in step 8 of the native
# stack: the readiness wait lost its race with the API's start, the failure arrived wrapped, and the wait died instead of retrying. `-as` never throws.
function Get-HttpFailure {
  param([System.Management.Automation.ErrorRecord]$Record)
  $exception = $Record.Exception
  $web = $exception -as [System.Net.WebException]
  if ($null -eq $web -and $null -ne $exception.InnerException) {
    $web = $exception.InnerException -as [System.Net.WebException]
  }
  if ($null -eq $web) {
    # Not a network failure this function understands. Fatal, so the caller fails at once naming it, rather than retrying to its deadline and then
    # blaming the service for never answering.
    return @{ Status = 0; Body = $exception.Message; Fatal = $true }
  }
  $status = 0
  $body = $web.Message
  if ($null -ne $web.Response) {
    $status = [int]$web.Response.StatusCode
    # A 503 is the API saying which dependency is not ready, which is worth printing once.
    try {
      $reader = New-Object System.IO.StreamReader($web.Response.GetResponseStream())
      $body = $reader.ReadToEnd()
      $reader.Dispose()
    }
    catch { }
  }
  return @{ Status = $status; Body = $body; Fatal = $false }
}

# The one place a request is built. It is a function so that a case can hand the wait a failure of a kind a network will not produce on demand: the
# failure that killed step 8 arrived wrapped, and no closed port reproduces that reliably.
function New-HttpRequest {
  param([string]$Url, [int]$TimeoutSeconds = 10)
  $request = [System.Net.WebRequest]::Create($Url)
  $request.Timeout = $TimeoutSeconds * 1000
  $request.Method = 'GET'
  return $request
}

function Invoke-HttpGet {
  param([string]$Url, [int]$TimeoutSeconds = 10)
  $request = New-HttpRequest -Url $Url -TimeoutSeconds $TimeoutSeconds
  try {
    $response = $request.GetResponse()
    $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
    try { $body = $reader.ReadToEnd() } finally { $reader.Dispose(); $response.Dispose() }
    return @{ Ok = $true; Status = 200; Body = $body }
  }
  catch {
    $failure = Get-HttpFailure $_
    return @{ Ok = $false; Status = $failure.Status; Body = $failure.Body; Fatal = $failure.Fatal }
  }
}

function Wait-Http {
  param([string]$Url, [int]$Seconds)
  $deadline = (Get-Date).AddSeconds($Seconds)
  $last = 'no answer'
  while ((Get-Date) -lt $deadline) {
    $answer = Invoke-HttpGet -Url $Url
    if ($answer.Ok) { return @{ Ok = $true; Body = $answer.Body } }
    # A failure that is not a network failure is not going to be fixed by waiting: report it now, with its own words.
    if ($answer.Fatal) { return @{ Ok = $false; Body = $answer.Body } }
    $last = if ($answer.Status -gt 0) { 'HTTP ' + $answer.Status + ' ' + $answer.Body } else { $answer.Body }
    Start-Sleep -Seconds 3
  }
  return @{ Ok = $false; Body = $last }
}

# An error no step caught still has to name its step. Without this, a terminating error inside a step exits 1 - and 1 is step 1, the installation
# tree - so a failure in step 2 reads as "stopped at step 1 of 9" with nothing about what actually threw. That is exactly what the setup did on its
# first run from an installer: `install-host.ps1 exit: 1`, the log ending at the step 2 banner, and no message anywhere.
trap {
  $message = $_.Exception.Message
  $where = $_.ScriptStackTrace
  Fail ([int]$script:Step) ('an error no step expected: ' + $message) $where
}

# ---------------------------------------------------------------------------------------------------------------- the run

Say ('native stack: repo ' + $script:RepoRoot)
Say ('              install ' + $InstallRoot)
Say ('              data    ' + $DataRoot)
Say ('              port    ' + $PostgresPort + ' (PostgreSQL), ' + $ApiPort + ' (API)')
Say ('              API as  ' + ($ApiAccounts -join ', '))

$hostDir = Join-Path $InstallRoot 'Host'
# Before the first directory is made, and before any mode below writes anything: step 1 creates the tree and then writes permissions on it, so an
# unelevated run changed the machine and then failed with the reason in a log. `-ServicesOnly` and `-BinariesOnly` write too, so the check is above
# the mode branches rather than inside step 1.
Assert-InstallElevation -EntryPoint 'native-stack.ps1'
# The program: the API and the runtime that runs it, inside the installation. Everything the services are pointed at lives under -InstallRoot - the
# binaries in Host\bin, the app in Host\web, the gateway's Caddyfile in Host\gateway - and these two were the exception, pointed at whatever
# directory they were unpacked into. A payload is a download: the installer deletes it once it is done, and a service that runs from it stops.
$programDir = Join-Path $hostDir 'app'
$runtimeDir = Join-Path $hostDir 'node'
$databaseDir = Join-Path $DataRoot 'Database'
$uploadsDir = Join-Path $DataRoot 'Uploads'
$configurationDir = Join-Path $DataRoot 'Configuration'
$secretsDir = Join-Path $DataRoot 'Secrets'
$logsDir = Join-Path $DataRoot 'Logs'
$recoveryDir = Join-Path $DataRoot 'Recovery'
$backupsDir = Join-Path $DataRoot 'Backups'
$envFile = Join-Path $configurationDir '.env'
$masterKey = Join-Path $secretsDir 'platform-master-key.json'

# 079: the repair path, before anything is created or replaced. It reads the accounts off the machine's own services, so it repairs a clinic that
# already has one rather than deciding who the services are.
if ($ServicesOnly) {
  Head 8 'the shared directories, given the permissions the services need'
  try {
    $repaired = Repair-ServicePermissions -DataRoot $DataRoot -InstallerAccount $env:USERNAME -RequireApi -Say { param($text) Say $text }
  }
  catch {
    Fail 8 'the shared directories to be given their permissions' ($_.Exception.Message) 'The permissions are read back after they are written, so the line above names the principal that did not match. "Access is denied" is the elevation; "No mapping between account names and security IDs" is a service whose account is not registered yet, and step 8 installs it.'
  }
  Say ''
  Say ('repaired: ' + $DataRoot + '\{Uploads,Uploads\images,Logs,Configuration} for ' + (@($repaired.ApiAccounts) -join ', '))
  # 079 (#1034): and the fence's right, which this path used to leave behind. `-ServicesOnly` is the documented repair, and the right the restore needs
  # lives on the service objects, not on a directory - so a repair that only walked the directories left a machine whose every restore refused with
  # writers-running while the installer's own error text told the operator to run exactly this. Both instructions were true about the directories and
  # silent about the service objects, which is the same shape as the defect this PR exists for.
  try {
    $repairedFence = Grant-ServiceControl -Services @($GatewayServiceName, $ApiServiceName, $WorkerServiceName) -Account 'NT SERVICE\clinic-recovery'
    Say ('repaired: ' + (($repairedFence | ForEach-Object { $_.Service + ' ' + $_.Rights }) -join ', ') + ' for NT SERVICE\clinic-recovery')
  }
  catch {
    Fail 8 'the recovery account to be able to query, stop and start the clinic''s services' ($_.Exception.Message) 'The restore stops these three while it replaces the database. sc sdset needs an administrator.'
  }
  Say '    the services were not restarted and nothing was re-created: run this, then ask the clinic for the upload that failed'
  exit 0
}

# 1 - the tree, and who may write each part of it
#
# What a failed run of this step leaves behind, and why running it again is clean (#741): the tree, created and never deleted; the permissions on the
# directories it reached, each written as a whole set and read back; and nothing else - no cluster, no service, no file inside the tree. Every write here
# replaces a set that is complete on its own, so a second run writes the same sets over the first run's and fails only if the same thing is still wrong.
Head 1 'the installation tree'
foreach ($dir in @($hostDir, (Join-Path $DataRoot 'Host'), $databaseDir, $uploadsDir, $configurationDir, $secretsDir, $logsDir, $recoveryDir, $backupsDir)) {
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}
try {
  # The account doing the installing, named on the directories it has to work in. Not redundant beside Administrators: a process started from a
  # normal, non-elevated shell carries a filtered token in which BUILTIN\Administrators is deny-only, so an ACL that names Administrators grants
  # nothing to the person installing. That is how this step's first real run failed one step later - `initdb: error: could not create directory
  # "C:/ProgramData/Kelancare": File exists`, on a directory that was there all along and that the running user could not read.
  $installerAccount = $env:USERNAME
  # Never an empty name: a grant built from one is `:(OI)(CI)F`, a set entry with no principal, which `icacls` cannot write and which this step would
  # then report as the directory not having been given its permissions (#741). Windows itself knows the name of the account running this.
  if ($installerAccount -eq '') { $installerAccount = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name }
  if ($installerAccount -eq '') { throw 'the account running this script has no name to grant anything to: USERNAME is empty and Windows did not answer with one' }
  # The root: administrators and the system, inheriting down. **This set names no user** (#741 follow-up), and the difference is a design one rather
  # than a retry one: a clinic's machine is serviced by whoever is there that day, so a set naming `Administrator` (or `dr.ahmed`) names a local account
  # which may be gone next month - and a name that is later re-created for a different person would inherit full control of the clinic's data root. The
  # comment that used to stand here justified the entry by a filtered token in which `BUILTIN\Administrators` is deny-only, and that is the state
  # `assert-install-elevation.ps1` now refuses to start in: an elevated token has the group enabled, so `Administrators` is the whole of what the
  # installer needs. Every writer below has its own set: the database service on `Database`, the API and worker on `Uploads` and `Logs`, the recovery
  # service on `Recovery` and `Backups`, and the system on `Secrets`. A service that can write Secrets can rewrite its own keys.
  #
  # What this line names is that set. What the directory then holds is that set **plus the machine's built-in Administrator**, which `icacls` writes
  # itself: measured on a directory nothing else had touched, the same call comes back with three explicit entries - SYSTEM, Administrators and
  # `(A;OICI;FA;;;LA)` - and the data root after step 1 reads identically (#1019). So the claim here is "no account of a person's is named", not "nothing
  # else is on the directory", and the read-back is deliberately not given `-Only`, which would fail the install over that entry. The folder's owner is
  # whoever created it; nothing in this installer sets an owner. `test-install-retry.ps1` holds both halves: the root's set equals the same call's
  # result on a directory of its own, and an extra principal added to the root makes that comparison disagree until it is taken away.
  Set-DirectoryAcl -Path $DataRoot -Grant @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'))
  # The database: the account the PostgreSQL service runs as, and nobody who does not need it. Written as a variable rather than an `if` inside
  # the array, because parenthesised `if` is not PowerShell 5.1 - and 5.1 is what a clinic's machine has.
  $databaseAccount = $NETWORK_SERVICE
  if ($ServiceAccount -eq 'LocalSystem' -or $ServiceAccount -eq 'NT AUTHORITY\SYSTEM') { $databaseAccount = $SYSTEM }
  Set-DirectoryAcl -Path $databaseDir -Grant @(($databaseAccount + ':(OI)(CI)F'), ($installerAccount + ':(OI)(CI)F'))
  # The engine itself: it lives beside the data now, and the account the database service runs as has to be able to read and run it. Inheritable, so the
  # binaries the next step unpacks into this directory are covered without a second pass over 324 MB of files.
  # The recovery service runs `psql` and `pg_dump` out of this directory too, so it is granted read and run beside the database account.
  $engineGrants = @(($databaseAccount + ':(OI)(CI)RX'), ($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'), ($installerAccount + ':(OI)(CI)F'))
  foreach ($account in $RecoveryAccounts) { $engineGrants += ($account + ':(OI)(CI)RX') }
  Set-DirectoryAcl -Path (Join-Path $DataRoot 'Host') -Grant $engineGrants
  # The uploads, the logs and the configuration: the set comes from `instance-acl.ps1`, because this script, step 8 and the recovery installer all
  # write these three and a list written in each of them is a list that the last one wins.
  #
  # The service accounts are named here as well as in step 8 whenever the services already exist. They did not always: `-ApiAccounts` defaults to the
  # account running the install, so on a re-run this step replaced `Uploads` with the installing account and step 8 was what put the services back -
  # and a re-run that failed anywhere in between left a clinic whose API could not create a directory under `Uploads`, with nothing in the log to say
  # so. Naming them here costs a translation that returns empty on a first install and the account on every run after it.
  $sharedApi = @($ApiAccounts)
  foreach ($name in @($ApiServiceName, $WorkerServiceName)) {
    $sid = Get-RegisteredServiceSid -Name $name
    if ($sid -ne '') { $sharedApi += $sid }
  }
  $sharedRecovery = @($RecoveryAccounts)
  foreach ($name in @('clinic-recovery')) {
    $sid = Get-RegisteredServiceSid -Name $name
    if ($sid -ne '') { $sharedRecovery += $sid }
  }
  Set-InstanceDirectoryAcl -Path $uploadsDir -Directory 'Uploads' -ApiAccounts $sharedApi -RecoveryAccounts $sharedRecovery -InstallerAccount $installerAccount | Out-Null
  Set-InstanceDirectoryAcl -Path $logsDir -Directory 'Logs' -ApiAccounts $sharedApi -RecoveryAccounts $sharedRecovery -InstallerAccount $installerAccount | Out-Null
  Set-InstanceDirectoryAcl -Path $configurationDir -Directory 'Configuration' -ApiAccounts $sharedApi -RecoveryAccounts $sharedRecovery -InstallerAccount $installerAccount | Out-Null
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
  Fail 1 'the data directory to be given its permissions' ($_.Exception.Message) 'The permissions are read back after they are written, so the line above names the path and the principal that did not match. "Access is denied" from icacls means this PowerShell holds no administrator token; "there is no" means the tree was not created. Running the setup again repeats this step and changes nothing else.'
}
Say ('    ' + $InstallRoot + '\Host')
Say ('    ' + $DataRoot + '\{Database,Uploads,Configuration,Secrets,Logs,Recovery,Backups}')
Say '    Database: the database service. Uploads, Logs: the account running this script now, and the API and worker services once step 8 has created them.'
Say ('    Configuration: the installer writes, the API reads. Secrets: the installer and the system only. The installer is ' + $env:USERNAME + '.')

# 2 - the binaries
Head 2 'the binaries'
if ($PostgresZip -eq '' -or -not (Test-Path -LiteralPath $PostgresZip)) {
  Fail 2 'the EDB binaries zip to exist' ('-PostgresZip is "' + $PostgresZip + '"') 'Download it from https://www.enterprisedb.com/download-postgresql-binaries and pass its path as -PostgresZip. An empty value binds no path at all, so this is checked before anything is done with it.'
}
# The database engine lives with the clinic's data, not with the program: `C:\ProgramData\Kelancare\Host\pgsql`. PostgreSQL on Windows reads its own
# path in the system code page - it re-executes itself, finds its siblings with stat() and works out its share directory from the path it was started with -
# so it cannot live in a folder whose path has Arabic in it, and the folder the clinic chooses may. Unconditional rather than conditional, because one
# behaviour is one install to keep green, and because the engine's lifetime is the data's lifetime: the data page already keeps or deletes that.
$pgParent = Join-Path $DataRoot 'Host'
$pgDir = Join-Path $pgParent 'pgsql'
$pgBin = Join-Path $pgDir 'bin'
if (-not (Test-Path -LiteralPath (Join-Path $pgBin 'initdb.exe'))) {
  # The file, not the name: 324 MB unpacked into Program Files on the strength of a filename is the same defect as a download checked by its size.
  $pgDigest = Get-FileDigest $PostgresZip
  if ($pgDigest -ne $PostgresZipSha256.ToLower()) {
    Fail 2 ('the PostgreSQL archive to be the one this installer was tested with') ('sha256 ' + $pgDigest + ' at ' + $PostgresZip) ('Expected ' + $PostgresZipSha256 + '. If you downloaded a different EDB build, pass -PostgresZipSha256 ' + $pgDigest + ' - and know that you are installing a build this installer has never been run against.')
  }
  $size = [math]::Round((Get-Item -LiteralPath $PostgresZip).Length / 1MB)
  Say ('    expanding ' + $PostgresZip + ' (' + $size + ' MB) - bounded at ' + $ExpandTimeoutSeconds + ' seconds')
  # A job with a bound, not a bare Expand-Archive: 324 MB unpacked by PowerShell 5.1 prints nothing while it works, so without a bound the only
  # thing that ends it is the job timeout, and the run reads as a hang instead of a failure with a step number.
  $started = Get-Date
  # A job so the expansion can be bounded, and a plain expansion when a job cannot be started at all: `Start-Job` needs to launch a second PowerShell,
  # and a process started by an installer's `nsExec` can inherit a job object that does not allow it. The bound is what this buys, and losing the
  # bound is better than losing the installation - the setup's own step is still on screen and the lane's timeout still applies. Either way the work
  # is done by .NET, not by `Expand-Archive`, for the reason `Get-FileDigest` exists.
  $job = $null
  try {
    $job = Start-Job -ScriptBlock {
      param($zip, $destination)
      try { [void][System.Reflection.Assembly]::LoadWithPartialName('System.IO.Compression.FileSystem') } catch { }
      [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $destination)
    } -ArgumentList $PostgresZip, $pgParent
  }
  catch {
    Say ('    a background job could not be started (' + $_.Exception.Message + '): expanding in this process instead')
    Expand-ZipArchive -Path $PostgresZip -Destination $pgParent
  }
  if ($job -ne $null) {
    if (-not (Wait-Job -Job $job -Timeout $ExpandTimeoutSeconds)) {
      Stop-Job -Job $job
      Remove-Job -Job $job -Force
      Fail 2 ('the archive to expand within ' + $ExpandTimeoutSeconds + ' seconds') ('it was still expanding after ' + $ExpandTimeoutSeconds + ' seconds') 'A larger bound, or more disk. The archive is 324 MB and the runner unpacks it with PowerShell 5.1.'
    }
    $expanded = Receive-Job -Job $job
    foreach ($line in $expanded) { Say ('    ' + $line) }
    Remove-Job -Job $job -Force
  }
  Say ('    expanded in ' + [math]::Round(((Get-Date) - $started).TotalSeconds) + ' seconds')
  # The archive carries one top-level directory named after the version; the tree the installer documents is the data root's `Host\pgsql`.
  if (-not (Test-Path -LiteralPath $pgBin)) {
    $inner = Get-ChildItem -LiteralPath $pgParent -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'bin\initdb.exe') } | Select-Object -First 1
    if ($inner -eq $null) { Fail 2 'the archive to contain bin\initdb.exe' ('nothing under ' + $pgParent) 'The zip is not the EDB binaries archive: it should hold a directory with bin\initdb.exe inside.' }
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
# The pin for one of a binary's companions. A row with a companion and no digest for it is a script defect rather than a machine's problem, so it
# stops here with the name of the file rather than comparing against $null and passing.
function Get-CompanionPin {
  param($Binary, [string]$File)
  if ($Binary.AlsoSha256 -eq $null -or -not $Binary.AlsoSha256.ContainsKey($File)) {
    throw ('no pinned digest for ' + $File + ', a companion of ' + $Binary.Name + ': add it to AlsoSha256 in the pinned table')
  }
  return $Binary.AlsoSha256[$File].ToLower()
}

$binDir = Join-Path $hostDir 'bin'
if (-not (Test-Path -LiteralPath $binDir)) { New-Item -ItemType Directory -Path $binDir -Force | Out-Null }
$pinned = @(
  # `AlsoSha256` is the digest of every companion, and it is not decoration: `age-keygen.exe` is the tool that makes the key the clinic's backups
  # are encrypted to, so a substituted one hands over every backup this installation ever writes. A companion that is only tested for existence is
  # a hole beside a pinned file - which is why each name in `Also` needs a digest here, and the loop below refuses a row that has one without it.
  @{ Name = 'age'; File = 'age.exe'; Also = @('age-keygen.exe'); AlsoSha256 = @{ 'age-keygen.exe' = '1549c7049be32695594bedd09bbd352a94b6013a9d5c43364f3c6cd7a09ab61c' }; Archive = $true; ArchiveSha256 = 'f48d8f8f9ebe903ab5027ed067652f2cc1db94bc206976430133b905dcd8e8c7'; FileSha256 = '2821a4ed191da07372acd302e5f6feae7a7985e285e1417765ebe74025af45f0'; Url = ('https://github.com/FiloSottile/age/releases/download/' + $AgeVersion + '/age-' + $AgeVersion + '-windows-amd64.zip') },
  @{ Name = 'rclone'; File = 'rclone.exe'; Also = @(); AlsoSha256 = @{}; Archive = $true; ArchiveSha256 = 'dd427474e0cdb8bf1461c742340c893f153ec7bede92e5c1c80659248ec1dfa8'; FileSha256 = 'a85e45ea173c71fba29698c784a2af6173a3baafc522e67b409c3de6c4ad80c7'; Url = ('https://github.com/rclone/rclone/releases/download/' + $RcloneVersion + '/rclone-' + $RcloneVersion + '-windows-amd64.zip') },
  @{ Name = 'WinSW'; File = 'WinSW.exe'; Also = @(); AlsoSha256 = @{}; Archive = $false; ArchiveSha256 = '224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a'; FileSha256 = '224bc2a25e9a7897cd465fa77e1e042d8fe317e48ab45c6f8ae1f15452f8f99a'; Url = ('https://github.com/winsw/winsw/releases/download/' + $WinSwVersion + '/WinSW-x64.exe') },
  # The gateway's binary, in the same table because it is the same kind of thing: a release asset, pinned by version and checked by content. It is
  # the release `deploy/web.Dockerfile` pins and the desktop proof runs, so a clinic and the runner are not two different gateways.
  @{ Name = 'caddy'; File = 'caddy.exe'; Also = @(); AlsoSha256 = @{}; Archive = $true; ArchiveSha256 = $CaddyZipSha256.ToLower(); FileSha256 = '2622e239c79df700b0eb92cbd950d1edee365e155a7859f358f0e55f002df591'; Url = $CaddyUrl }
)
foreach ($binary in $pinned) {
  $target = Join-Path $binDir $binary.File
  # A payload carries these files so the installation needs no network. They are copied only when they hash to the pin, so a payload with a
  # substituted binary fails here with the digest named - the same check a download gets, because it is the same question.
  if ($BinariesDir -ne '' -and (Test-Path -LiteralPath (Join-Path $BinariesDir $binary.File))) {
    $local = Join-Path $BinariesDir $binary.File
    $localDigest = Get-FileDigest $local
    if ($localDigest -ne $binary.FileSha256) {
      Fail 2 ($binary.Name + ' in the payload to be the pinned release') ('sha256 ' + $localDigest + ' at ' + $local) ('Expected ' + $binary.FileSha256 + '. Nothing was installed from it.')
    }
    Copy-Item -LiteralPath $local -Destination $target -Force
    foreach ($wanted in $binary.Also) {
      $companion = Join-Path $BinariesDir $wanted
      if (-not (Test-Path -LiteralPath $companion)) { Fail 2 ($wanted + ' beside ' + $binary.Name + ' in the payload') $companion 'The payload carries every file the release leaves behind, not only the one the digest names.' }
      $wantedPin = Get-CompanionPin $binary $wanted
      $companionDigest = Get-FileDigest $companion
      if ($companionDigest -ne $wantedPin) {
        Fail 2 ($wanted + ' in the payload to be the pinned release') ('sha256 ' + $companionDigest + ' at ' + $companion) ('Expected ' + $wantedPin + '. Nothing was installed from it. A companion of a pinned binary is as load-bearing as the binary.')
      }
      Copy-Item -LiteralPath $companion -Destination (Join-Path $binDir $wanted) -Force
    }
    Say ('    ' + $binary.Name + ' from the payload, at the pinned release')
    continue
  }
  if (Test-Path -LiteralPath $target) {
    $existing = Get-FileDigest $target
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
    # `WebClient` rather than `Invoke-WebRequest`, for the reason `Get-FileDigest` exists: this path runs when a caller has no -BinariesDir, and it must
    # not be the one place that depends on a module loading.
    (New-Object System.Net.WebClient).DownloadFile($binary.Url, $download)
  }
  catch {
    Fail 2 ($binary.Name + ' to download') ($_.Exception.Message) 'The URL is pinned to a release tag; a moved release is a change to this script, not to the machine.'
  }
  $downloaded = Get-FileDigest $download
  if ($downloaded -ne $binary.ArchiveSha256) {
    Remove-Item -LiteralPath $download -Force -ErrorAction SilentlyContinue
    Fail 2 ($binary.Name + ' to be the release it names') ('sha256 ' + $downloaded + ' from ' + $binary.Url) ('Expected ' + $binary.ArchiveSha256 + '. Nothing was installed from it. A release tag that now serves different bytes is a change to this script, not to the machine.')
  }
  if ($binary.Archive) {
    $zip = $download + '.zip'
    Move-Item -LiteralPath $download -Destination $zip -Force
    $unpacked = Join-Path $binDir ($binary.Name.ToLower() + '-unpacked')
    Expand-ZipArchive -Path $zip -Destination $unpacked
    # Every file this release has to leave behind: the executable the digest checks, and the ones that come with it. `age-keygen` is what creates
    # the backup key pair, and a service that can encrypt but not make a key is a service nobody can start.
    foreach ($wanted in (@($binary.File) + $binary.Also)) {
      $inner = Get-ChildItem -LiteralPath $unpacked -Recurse -Filter $wanted | Select-Object -First 1
      if ($inner -eq $null) { Fail 2 ($wanted + ' inside the ' + $binary.Name + ' archive') ('nothing named ' + $wanted + ' under ' + $unpacked) 'The pinned archive is not the release asset it names.' }
      Move-Item -LiteralPath $inner.FullName -Destination (Join-Path $binDir $wanted) -Force
      # Each file, not only the one the row is named after: the archive is checked by its own digest, so this is the extraction being checked, and
      # a companion that comes out of it is the same question as the executable.
      $expected = $binary.FileSha256
      if ($wanted -ne $binary.File) { $expected = Get-CompanionPin $binary $wanted }
      $movedDigest = Get-FileDigest (Join-Path $binDir $wanted)
      if ($movedDigest -ne $expected) {
        Fail 2 ($wanted + ' to be the pinned executable once extracted') ('sha256 ' + $movedDigest + ' at ' + (Join-Path $binDir $wanted)) ('Expected ' + $expected + '. The archive matched, so this is the extraction.')
      }
    }
    Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $unpacked -Recurse -Force -ErrorAction SilentlyContinue
  }
  else {
    Move-Item -LiteralPath $download -Destination $target -Force
  }
  # The installed file, hashed after it is in place: this is the same value the next run compares, so a run that says "installed" and a run that
  # says "already at the pinned release" are the same claim about the same bytes.
  $installed = Get-FileDigest $target
  if ($installed -ne $binary.FileSha256) {
    Fail 2 ($binary.Name + ' to be the pinned executable once installed') ('sha256 ' + $installed + ' at ' + $target) ('Expected ' + $binary.FileSha256 + '. The archive matched, so this is the extraction or the copy - not the release.')
  }
  Say ('    ' + $binary.Name + ' -> ' + $target + ' (' + [math]::Round((Get-Item -LiteralPath $target).Length / 1MB, 1) + ' MB, sha256 verified)')
}

# The payload build stops here: it needs the binaries this script verified, and nothing after this step can run on a build machine that has no
# installation to write to. Everything above has already run - the tree is created under -InstallRoot and -DataRoot, so pass it a scratch directory.
if ($BinariesOnly) {
  Say ''
  Say ('binaries staged in ' + $binDir + ': age, age-keygen, rclone, WinSW and caddy, each at the pinned release')
  Say ('log: ' + $script:LogFile)
  exit 0
}

# 3 - the secrets, in the tree rather than in a checkout
Head 3 'the installation secrets'
$bash = ''
# The payload's copy first: a clinic's machine has no Git for Windows, and the installer carries a portable one rather than installing another
# product to write a secrets file.
if ($BashPath -ne '' -and (Test-Path -LiteralPath $BashPath)) { $bash = $BashPath }
foreach ($candidate in @((Join-Path $env:ProgramFiles 'Git\bin\bash.exe'), (Join-Path $env:ProgramFiles 'Git\usr\bin\bash.exe'))) {
  if ($bash -ne '') { break }
  if (Test-Path -LiteralPath $candidate) { $bash = $candidate; break }
}
if ($bash -eq '') {
  $found = Get-Command bash.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $bash = $found.Source }
}
if ($bash -eq '') { Fail 3 'bash.exe to be found' ('-BashPath is "' + $BashPath + '" and nothing on the PATH answers') 'The installer carries a portable Git in its payload and passes -BashPath; a by-hand run needs Git for Windows, which is what deploy/windows/README.md names.' }
# The shell's own directory on the PATH before it is asked to run anything. `bash.exe` given a script does not read a profile, so it inherits this
# process's PATH - and `dirname`, `tr`, `grep`, `sed`, `awk`, `od`, `base64`, `chmod` and `openssl`, every one of which `start.sh` uses, live in the
# portable Git's `usr\bin` and nowhere else. Without this the payload's shell started, could not find `dirname`, computed `start.sh`'s root as empty
# and reported the installation's `deploy\env.local.example` as missing: one missing coreutil wearing two hats. The path is given in Windows form and
# the shell converts it, which works the same for the payload's copy and for Git for Windows.
$bashDir = Split-Path -Parent $bash
if ($env:PATH -notlike ('*' + $bashDir + '*')) { $env:PATH = $bashDir + ';' + $env:PATH }
$bashProbe = Invoke-Native -Exe $bash -ArgList @('-c', 'dirname /a/b && pwd') -Quiet
if ($bashProbe.Code -ne 0 -or $bashProbe.Output -notmatch '(?m)^/a$') {
  Fail 3 ('the shell to run what the installation carries it for') ('-BashPath is "' + $bash + '"; `bash -c ''dirname /a/b && pwd'' answered ' + $bashProbe.Code + ' with: ' + $bashProbe.Output) 'A shell that starts but cannot find dirname cannot write this installation''s secrets, and the failure would read as a missing deploy\env.local.example rather than as a missing coreutil.'
}
Say ('    ' + $bash + ' (dirname, pwd and the rest of usr\bin on its PATH)')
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
# 079 (#407, #414): a setting added to `deploy\env.local.example` after an installation was made never reaches that installation. The .env is written once
# and never overwritten - right for the secrets in it, wrong for the settings around them - so a machine installed before the challenge store moved to the
# database kept a .env with no `CHALLENGE_STORE`, `env.ts` defaulted to `redis`, and the second sign-in step answered 500 `RedisNotInProfileError` on a
# machine that has no Redis at all. Found on the owner's own machine on 2026-12-22; every future setting would hit the same wall, each looking like a
# different bug.
#
# Two functions, because the decision has to be made before anything is written: a merge that added four keys and then refused on the fifth would leave a
# half-migrated file the operator did not ask for. `Merge-MissingEnvKeys` only reports; `Write-EnvMerge` applies, and the caller applies only after every
# key has been accepted.
#
# The rules:
#   - a key the installation's .env does not have is added, with the template's line, and its name is printed;
#   - a key the file already has is never touched, whatever its value: the secrets in that file are the installation's, and losing one is unrecoverable;
#   - a key whose template value is a placeholder (`GENERATE_ME`, `REPLACE_ME`, `${...}`) is NOT copied - a placeholder is not a value, and writing one
#     would replace a missing setting with a broken one. It is named, and the step fails before a single byte is written, because the installer cannot
#     invent a generated secret.
function Merge-MissingEnvKeys {
  param([string]$Template, [string]$Target)
  $existing = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::Ordinal)
  foreach ($line in [System.IO.File]::ReadAllLines($Target)) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') { $null = $existing.Add($Matches[1]) }
  }
  $added = @()
  $needValue = @()
  $missing = @()
  foreach ($line in [System.IO.File]::ReadAllLines($Template)) {
    if ($line -notmatch '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') { continue }
    $key = $Matches[1]
    if ($existing.Contains($key)) { continue }
    if ($line -match 'GENERATE_ME|REPLACE_ME|\$\{') { $needValue += $key; continue }
    $missing += $line
    $added += $key
  }
  return @{ Added = $added; NeedValue = $needValue; Lines = $missing }
}

function Write-EnvMerge {
  param([string]$Target, [string[]]$Lines)
  if ($Lines.Count -eq 0) { return }
  $text = [System.IO.File]::ReadAllText($Target)
  $newline = "`n"
  if ($text.Contains("`r`n")) { $newline = "`r`n" }
  if (-not $text.EndsWith("`n")) { $text += $newline }
  $text += ('# Added by the installer on ' + (Get-Date -Format 'yyyy-MM-dd') + ': settings this installation''s .env did not have. No value already in the file was changed.' + $newline)
  foreach ($line in $Lines) { $text += ($line + $newline) }
  [System.IO.File]::WriteAllText($Target, $text, (New-Object System.Text.UTF8Encoding($false)))
}

# The caller, as a function rather than five lines at the call site, because "a refusal writes nothing" has to be exercised rather than read: a case can
# drive this, and cannot drive a block of script. It returns the decision; the installer turns a refusal into `Fail 3`, which exits.
function Update-EnvFromTemplate {
  param([string]$Template, [string]$Target)
  $plan = Merge-MissingEnvKeys -Template $Template -Target $Target
  if ($plan.NeedValue.Count -gt 0) {
    # Nothing is written on this path. That is the whole contract: an operator who stops here has nothing to undo.
    return @{ Refused = $plan.NeedValue; Added = @() }
  }
  Write-EnvMerge -Target $Target -Lines $plan.Lines
  return @{ Refused = @(); Added = $plan.Added }
}

if (Test-Path -LiteralPath $envFile) {
  $envTemplate = Join-Path $script:RepoRoot 'deploy\env.local.example'
  if (Test-Path -LiteralPath $envTemplate) {
    $merge = Update-EnvFromTemplate -Template $envTemplate -Target $envFile
    if ($merge.Refused.Count -gt 0) {
      $names = ($merge.Refused -join ', ')
      Fail 3 ('the .env to carry ' + $names) ('missing from ' + $envFile + '; nothing in that file was changed') ('This version of the setup cannot generate ' + $names + ' for you, and a value of GENERATE_ME in deploy\env.local.example means the file expects a real secret. Add the missing line by hand - the template beside it says what the setting is for - and run the setup again. If you do not have that value, contact support and quote exactly: ' + $names + '.')
    }
    if ($merge.Added.Count -gt 0) {
      Say ('    .env: added ' + $merge.Added.Count + ' setting(s) this installation did not have: ' + ($merge.Added -join ', '))
    } else {
      Say '    .env: every setting this version knows about was already in it'
    }
  } else {
    # Said out loud rather than skipped: a payload without the template cannot bring an older installation up to date, and a silent skip is exactly how
    # #414 came back as a mystery on a clinic's machine.
    Say ('    .env: the template is not in this payload (' + $envTemplate + '), so no missing setting was added. An installation made before a setting existed keeps its old .env.')
  }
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
# is the native one's. It sits under Recovery rather than Logs because it is the record a dead scheduler must not be able to hide - and in `published`
# rather than at the root of Recovery because that is the one directory under Recovery the API is granted read on (#956). The API reads this file to
# answer readiness, so a grant it cannot have before the file exists would leave every installation reporting the backup as unreadable until someone
# reinstalled. The service's own directories stay closed to the API.
Set-DotEnvValue -Path $envFile -Key 'BACKUP_HEARTBEAT_FILE' -Value (Join-Path (Join-Path $recoveryDir 'published') 'backup-heartbeat')
# 079: the root this clinic serves, as a path the API can read. A pairing code carries this certificate's SHA-256 fingerprint and the joining machine
# compares it with what it is actually served (`server/src/modules/device/device.fingerprint.ts`), so an installation that never sets this key refuses
# every code it mints with `errors.pairing_unavailable` - the answer a hosted installation gives on purpose, and the one an installed clinic must not give.
# It is written here, with the rest of the settings, and not in step 9 beside the gateway's storage root: `clinic-api` and `clinic-worker` are started in
# step 8 as `node --env-file=<this file>`, Node reads that file once at process start, and a key written after that start is a key the running clinic
# never has. That is exactly how a host installation came to serve, sign in, and refuse to pair a machine while its certificate sat on the disk. Caddy's
# layout under the storage root is `pki/authorities/local/root.crt`, which is also the file the Caddyfile serves at /local-ca.crt. The certificate itself
# appears when the gateway first starts, and the API reads the file when a code is minted rather than when it boots, so a path written before the file
# exists is correct. The key is declared empty in `deploy/env.local.example`, which is what `start.sh --init` writes this .env from: `Set-DotEnvValue`
# replaces a line and refuses to invent one, so a key nothing declares is a step that throws rather than a key that appears.
$caddyData = Join-Path $secretsDir 'caddy'
$localCaRoot = Join-Path (Join-Path (Join-Path $caddyData 'pki') 'authorities') (Join-Path 'local' 'root.crt')
Set-DotEnvValue -Path $envFile -Key 'LOCAL_CA_ROOT' -Value $localCaRoot
Say ('    LOCAL_CA_ROOT            -> ' + $localCaRoot)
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
  Fail 3 'the .env to be readable only by the accounts that need it' ($_.Exception.Message) 'The entries are read back after they are written, so the line above names the principal that did not match. "Access is denied" from icacls means this PowerShell holds no administrator token.'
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
  # The password file lives under Secrets rather than the temporary folder, which is named after the account and can have Arabic in it too: every
  # argument on this command line has to be ASCII for the same reason argv[0] does. It is deleted as soon as initdb has read it.
  $passwordFile = Join-Path $secretsDir ('pg-superuser-' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.txt')
  [System.IO.File]::WriteAllText($passwordFile, $ownerPassword)
  try {
    # Started by its full path in the launch directory, which is always ASCII: initdb works out where its own share directory is from the path it was
    # started with, so a bare name is not enough - `initdb: error: file "/share/postgres.bki" does not exist` is what an empty prefix looks like.
    $init = Invoke-Native -Exe (Join-Path $pgBin 'initdb.exe') -ArgList @('-D', $databaseDir, '-U', 'postgres', ('--pwfile=' + $passwordFile), '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C')
  }
  finally {
    Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
  }
  if ($init.Code -ne 0) {
    # "could not create directory <parent>: File exists" is initdb failing to read the parent, not failing to create the child - the message is
    # about a directory that is there. The cause is a permission on the parent, and the ACL that names Administrators does not reach a filtered
    # token, which is why step 1 names the installing account as well.
    Fail 4 ('initdb to create a cluster in ' + $databaseDir) ('exit ' + $init.Code + ' - see the lines above; a "could not create directory ... File exists" naming ' + $DataRoot + ' is a permission on that directory rather than on the cluster') 'The message above is initdb''s own. A data directory with content in it, a path the current user cannot write, or a parent whose ACL does not reach the account running this, are the causes. A folder whose path has characters outside the system''s ANSI code page is a fourth: initdb starts itself again with a restricted token, and "invalid binary ... No such file or directory" is that second process not finding its own program file.'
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

# 7 - the program, then the database and its roles
Head 7 'the program, the database and its roles'
# The runtime and the program, once, before anything that runs node: the services, the three migration CLIs and the API all use these paths, and
# everything after this point uses the installed copies rather than where they came from. A payload carries the runtime because a clinic's machine
# has no Node.js on it, and `npx` is not a way to run Prisma without npm.
$runtimeSource = $NodeExe
if ($runtimeSource -eq '' -or -not (Test-Path -LiteralPath $runtimeSource)) {
  $found = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($found -ne $null) { $runtimeSource = $found.Source }
}
if ($runtimeSource -eq '' -or -not (Test-Path -LiteralPath $runtimeSource)) {
  Fail 7 'node.exe, the runtime the services run' ('not found: -NodeExe is "' + $NodeExe + '" and the PATH has none') 'The installer carries the Node runtime in its payload and passes -NodeExe; a by-hand run needs Node.js on the PATH.'
}
$serverSource = Join-Path $script:RepoRoot 'server'
if (-not (Test-Path -LiteralPath (Join-Path $serverSource 'dist\server.js'))) {
  Fail 7 'server\dist to be built' (Join-Path $serverSource 'dist\server.js') 'Run npm ci and npm run build in server\ first: the services run the compiled output, not ts-node.'
}
if (-not (Test-Path -LiteralPath (Join-Path $serverSource 'node_modules'))) {
  Fail 7 'the server''s dependencies' (Join-Path $serverSource 'node_modules') 'Run npm ci in server\ first: the installation carries the production dependencies with it and has no npm to install them with.'
}

# On a reinstall these are running from the copy that is about to be replaced, and a file in use cannot be overwritten: stop them, and say so,
# rather than failing on a locked file with a message about a path.
#
# `clinic-recovery` is in this list because its program is `Host\app\dist\cli\clinic-recovery.js` - the same tree the two services above run from, and
# the one this step mirrors. It was the only service left out, and the update path showed what that costs: the service kept running (and being restarted
# by its own failure actions) while the installer replaced the program under it, and its error log for that run holds `Cannot find module
# 'C:\Program Files\KelanCare\Host\app\dist\cli\clinic-recovery.js'`. It is stopped here, and step 10 of `install-host.ps1` re-registers and starts it.
foreach ($name in @($ApiServiceName, $WorkerServiceName, 'clinic-recovery')) {
  $running = Get-Service -Name $name -ErrorAction SilentlyContinue
  if ($running -ne $null -and $running.Status -ne 'Stopped') {
    Say ('    stopping ' + $name + ' (' + $running.Status + ') to replace the program it runs')
    Invoke-Native -Exe 'sc.exe' -ArgList @('stop', $name) -Quiet | Out-Null
    for ($waited = 0; $waited -lt 30; $waited++) {
      Start-Sleep -Seconds 1
      $running = Get-Service -Name $name -ErrorAction SilentlyContinue
      if ($running -eq $null -or $running.Status -eq 'Stopped') { break }
    }
    if ($running -ne $null -and $running.Status -ne 'Stopped') {
      Fail 7 ($name + ' to stop before its files are replaced') ('it is still ' + $running.Status + ' after 30 seconds') 'Stop the service and run this again; a service whose files are replaced while it runs keeps the old ones.'
    }
  }
}

# `robocopy` rather than `Copy-Item -Recurse`: a production node_modules is tens of thousands of files, and this is the one copier on a clinic's
# Windows that does a tree that size in one pass. Exit codes below 8 are success - 1 means files were copied.
New-Item -ItemType Directory -Path $programDir -Force | Out-Null
New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
foreach ($item in @('dist', 'prisma', 'node_modules')) {
  $from = Join-Path $serverSource $item
  if (-not (Test-Path -LiteralPath $from)) {
    Fail 7 ($item + ' in the server being installed') $from 'The payload carries dist, prisma and node_modules; a tree without one of them is not installable.'
  }
  $into = Join-Path $programDir $item
  New-Item -ItemType Directory -Path $into -Force | Out-Null
  # A mirror, not a merge: an upgrade that left the previous version's files beside the new ones is an installation nobody can account for.
  $copy = Invoke-Native -Exe 'robocopy' -ArgList @($from, $into, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/R:1', '/W:1') -Quiet
  if ($copy.Code -ge 8) {
    Fail 7 ($item + ' to be copied into ' + $into) ('robocopy exited ' + $copy.Code + "`n" + $copy.Output) 'The message above is robocopy''s own; a file in use by a running service is the usual cause.'
  }
}
foreach ($file in @('package.json', 'package-lock.json')) {
  $from = Join-Path $serverSource $file
  if (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination (Join-Path $programDir $file) -Force }
}
Copy-Item -LiteralPath $runtimeSource -Destination (Join-Path $runtimeDir 'node.exe') -Force
# From here on, the installed copies. Nothing below this line may reach back into the payload for the program or the runtime.
$nodeExePath = Join-Path $runtimeDir 'node.exe'
$serverDir = $programDir
Say ('    the program -> ' + $programDir + ' (dist, prisma, node_modules)')
Say ('    the runtime -> ' + $nodeExePath + ' (' + (& $nodeExePath --version) + ')')

# 079 (#409 review): what this machine is at, written by the thing that installed it. Every `package.json` in the tree is a build artefact of something
# else - the server's says 1.0.0, the shell's 0.1.0 - and neither is a statement about *this* installation. The update gate reads this record, and falls
# back to the shell's version only when it is absent (an installation made before this line existed). Reading the server's instead would make every
# correct update look older than the installation and be refused for ever.
# 079 (#409): the installation record is not written here. It used to be, gated on `resources\app\package.json` being there - and electron-builder
# packs the shell into `resources\app.asar`, so that directory never existed, the write was skipped with a line in the log, the install reported
# success, and the update gate found no version and refused every update. `installer.nsh` writes it at the end of a successful install, from the
# setup's own version, which is the one place that knows what was installed.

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
# The installed program, which is where the migrations and the API run from - not the tree they were copied out of.
if (-not (Test-Path -LiteralPath (Join-Path $serverDir 'dist\server.js'))) { Fail 7 'the program to be in the installation' (Join-Path $serverDir 'dist\server.js') 'The copy into Host\app did not land; the line above says whether robocopy refused it.' }
# The schema, in the one file that owns the order (`schema.ps1`): the roles, the migrations, the roles again, the queue schema, and the stock that has
# no shelf. The update apply runs the same five commands in a phase of its own, so this is the one copy of the order rather than the installer's copy
# and the update's copy - and `-NoSchema` is the apply's side of that: it replaces the files here and migrates where its journal says it will.
if ($NoSchema) {
  Say '    schema: not run here (-NoSchema): the update apply runs it as its own phase, and records it before it runs'
}
else {
  # `-EnvFile` as well as the import above: the schema step now guarantees its own environment, and passing the file is what keeps this call and the
  # update's call the same call.
  $schema = Invoke-ClinicSchema -NodeExe $nodeExePath -AppDir $serverDir -EnvFile $envFile -OnLine { param($line) Say ('    ' + $line) }
  if (-not $schema.Ok) {
    if ($schema.Failed -eq 'prisma') { Fail 7 'the Prisma CLI to be installed' $schema.Detail 'Run npm ci in server\ first: the migrations are applied by the CLI that is in its node_modules.' }
    if ($schema.Failed -eq 'roles') { Fail 7 'the roles to be created' ('db-roles exited ' + $schema.Code) 'The message above is db-roles'' own; it names the role and the statement.' }
    if ($schema.Failed -eq 'migrations') { Fail 7 'the migrations to apply' ('prisma migrate deploy exited ' + $schema.Code) 'The message above is Prisma''s own. A migration that needs an extension this PostgreSQL does not have is the usual cause.' }
    if ($schema.Failed -eq 'roles-again') { Fail 7 'the roles to be granted on the objects the migrations created' ('db-roles exited ' + $schema.Code) 'The second run is the one that grants on the tables; the first ran before they existed.' }
    if ($schema.Failed -eq 'queue-schema') { Fail 7 'the queue schema to be installed' ('queue-schema exited ' + $schema.Code) 'This runs as the migration owner, which is the role the default privileges are scoped to. A different role here leaves tables that app_queue cannot use.' }
    Fail 7 'the schema to be applied' ('an unhandled failure: ' + $schema.Failed) 'schema.ps1 answered with a command this script does not know, which is a defect in this file rather than in the machine.'
  }
  foreach ($warning in $schema.Warnings) { Say ('    WARNING: ' + $warning) }
}

# 8 - the API and the worker, as services
Head 8 'the API and the worker'
# The two Node services the plan names (`windows-layout.ts`, SERVICES). WinSW is the supervisor step 2 already put in Host\bin; an API in a
# foreground process dies with the window that started it, which is what this step replaces. The difference between the two services is the whole of
# the definition: `PROCESS_ROLE=api` runs the HTTP tier and no scheduler, `PROCESS_ROLE=worker` runs the queue and the schedulers and no routes.
# One installation, two processes, so a scheduler that fails does not take sign-in with it and a restart of one is not a restart of both.
$winsw = Join-Path $hostDir 'bin\WinSW.exe'
if (-not (Test-Path -LiteralPath $winsw)) { Fail 8 'WinSW in Host\bin' $winsw 'Step 2 downloads it and verifies its digest; its absence means step 2 did not complete.' }
# `$serverDir` and `$nodeExePath` are the installed copies, set once above the schema step: the two service definitions point at the installation,
# and the payload they were installed from may be gone by the time they start.
if (-not (Test-Path -LiteralPath (Join-Path $serverDir 'dist\server.js'))) { Fail 8 'the program in the installation' (Join-Path $serverDir 'dist\server.js') 'Step 7 copies it into Host\app; its absence means that copy did not land.' }

$services = @(
  @{ Name = $ApiServiceName; Display = 'KelanCare API'; Description = 'The clinic''s API: sign-in, patients, appointments, invoices - everything the app asks for.'; Role = 'api'; Port = 0 },
  @{ Name = $WorkerServiceName; Display = 'KelanCare worker'; Description = 'The clinic''s background work: the queue, the schedulers and the jobs they run.'; Role = 'worker'; Port = [int]$WorkerHealthPort }
)
foreach ($service in $services) {
  $serviceExe = Join-Path $hostDir ('bin\' + $service.Name + '.exe')
  $serviceXml = Join-Path $hostDir ('bin\' + $service.Name + '.xml')
  $serviceAccount = 'NT SERVICE\' + $service.Name
  try { Copy-Item -LiteralPath $winsw -Destination $serviceExe -Force }
  catch { Fail 8 ('WinSW to be copied to ' + $service.Name) ($_.Exception.Message) 'The file may be running: stop the service before reinstalling it.' }
  # The role is the service's own, in its own environment: a clinic that runs one process for both would start the schedulers twice, and two
  # schedulers on one installation is two of every job.
  # The restart chain below is not decoration: the worker's first act at boot is to claim its responsibilities, and a
  # claim is a 60 s lease that a killed process leaves behind. Two restarts at 10 s and 30 s land inside that lease, so a
  # worker that died on a refused claim used to die again twice and then stop being restarted at all - the clinic kept
  # working, and every background job quietly stopped. The third restart at 120 s is past the lease, and the process
  # itself now waits the lease out (`claimWaitMs`) instead of exiting on the first refusal.
  $envLines = '  <env name="PROCESS_ROLE" value="' + $service.Role + '"/>'
  if ($service.Port -gt 0) { $envLines = $envLines + "`n" + '  <env name="WORKER_HEALTH_PORT" value="' + $service.Port + '"/>' }
  $xml = @"
<service>
  <id>$($service.Name)</id>
  <name>$($service.Display)</name>
  <description>$($service.Description)</description>
  <executable>$nodeExePath</executable>
  <arguments>--env-file="$envFile" "dist/server.js"</arguments>
  <workingdirectory>$serverDir</workingdirectory>
$envLines
  <serviceaccount>
    <username>$serviceAccount</username>
    <allowservicelogon>true</allowservicelogon>
  </serviceaccount>
  <logpath>$logsDir</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>5120</sizeThreshold>
    <keepFiles>4</keepFiles>
  </log>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <onfailure action="restart" delay="120 sec"/>
  <onfailure action="none"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>30 sec</stoptimeout>
  <startmode>Automatic</startmode>
</service>
"@
  [System.IO.File]::WriteAllText($serviceXml, $xml, (New-Object System.Text.UTF8Encoding($false)))
  Say ('    ' + $serviceXml)
  Say ('    ' + $service.Name + ' runs as ' + $serviceAccount + ', ' + $service.Role)
  $existing = Get-Service -Name $service.Name -ErrorAction SilentlyContinue
  if ($existing -ne $null) {
    Say ('    ' + $service.Name + ' already exists: stopping it to update the definition')
    Invoke-Native -Exe 'sc.exe' -ArgList @('stop', $service.Name) -Quiet | Out-Null
    Start-Sleep -Seconds 2
    $uninstall = Invoke-Native -Exe $serviceExe -ArgList @('uninstall') -Quiet
    if ($uninstall.Code -ne 0) { Say ('    uninstall said: ' + $uninstall.Output) }
    Start-Sleep -Seconds 2
  }
  $install = Invoke-Native -Exe $serviceExe -ArgList @('install')
  if ($install.Code -ne 0) {
    Fail 8 ('the ' + $service.Name + ' service to be installed') ($service.Name + '.exe install exited ' + $install.Code) 'The message above is WinSW''s own. A service with this name that could not be removed, or a missing .NET Framework, are the two usual causes.'
  }
  $registered = Get-Service -Name $service.Name -ErrorAction SilentlyContinue
  if ($registered -eq $null) { Fail 8 ('the ' + $service.Name + ' service to exist after install') 'no such service' 'The account it runs as cannot be granted anything until the service exists, so this stops here rather than failing at the next step.' }
  # 079 (the upload blocker of 2026-12-23): the account the service was actually registered with, read back rather than assumed from the XML above. A
  # clinic's services were defined for `NT SERVICE\clinic-api` and ran as LocalSystem, so every ACL written for them named an account nothing ran as -
  # and the installation reported success, because nothing asked.
  # Set, then read back: WinSW's `<serviceaccount>` did not reach the service control manager on the clean machine, and a definition that describes an
  # account the service does not run as is the defect this whole change is about.
  try { $null = Set-ServiceLogonAccount -Name $service.Name -Account $serviceAccount }
  catch { Fail 8 ('the ' + $service.Name + ' service to log on as ' + $serviceAccount) ($_.Exception.Message) ('The definition WinSW was given is ' + $serviceXml + '.') }
  Say ('    ' + $service.Name + ': ' + $registered.Status + ', log on as ' + $serviceAccount)
}

# The accounts exist now, and only now: `icacls` cannot map a virtual account that has not been registered, so a grant in step 1 would fail on a
# clean machine and succeed on the second run - which reads as flakiness rather than as a bug. The recovery service learned this the same way.
try {
  # The SID the wait returns is the account. `icacls` is given it as `*S-1-5-...` rather than the name, because the name lookup is the thing that
  # failed twice: .NET's translation resolving `NT SERVICE\clinic-gateway` does not mean `icacls` will, and a grant that names the account is a
  # grant that depends on a second lookup agreeing with the first.
  $readGrants = @()
  foreach ($service in $services) {
    $sid = Wait-Account -Name ('NT SERVICE\' + $service.Name)
    $readGrants += ('*' + $sid)
  }
  # `Uploads` (and its `images` directory), `Logs` and `Configuration`, from the one definition in `instance-acl.ps1`. The same function is the
  # `-ServicesOnly` repair path and the recovery installer's step 4, which is the point: the set that is written last is the set that names everybody.
  $shared = Repair-ServicePermissions -DataRoot $DataRoot -InstallerAccount $env:USERNAME -RequireApi -Say { param($text) Say $text }
  # The .env is read and never written, and its entries are the shared definition's: it is a file with inheritance removed, so a grant on the folder
  # beside it does not reach it, and every service that must read it has to be named on the file itself. A service that can rewrite the file it was
  # started with can change its own database password.
  $envGrant = Set-InstanceDirectoryAcl -Path $envFile -Directory 'EnvFile' -ApiAccounts $readGrants -RecoveryAccounts @($shared.RecoveryAccounts) -InstallerAccount $env:USERNAME
  Say ('    .env: ' + ($envGrant -join ', '))
  Set-SecretsAcl -Path $secretsDir -ReadAccounts $readGrants
  # The program and the runtime, here rather than with the gateway's grants in step 9: both are inside Program Files now, a Program Files directory
  # grants a virtual service account nothing, and this step starts the services a few lines below. A grant that arrives after the first start arrives
  # too late - the API would exit on a file it cannot read, and the failure would read as a health check that never answered.
  $programRead = @()
  foreach ($account in $readGrants) { $programRead += ($account + ':(OI)(CI)RX') }
  Add-DirectoryGrant -Path $programDir -Grant $programRead
  Add-DirectoryGrant -Path $runtimeDir -Grant $programRead
}
catch {
  Fail 8 'the services to be given the access they need' ($_.Exception.Message) 'The permissions are read back after they are written, so the line above names the principal that did not match. "Access is denied" from icacls means this PowerShell holds no administrator token.'
}
$serviceNames = @($services | ForEach-Object { 'NT SERVICE\' + $_.Name })
Say ('    Uploads, Logs: ' + ($serviceNames -join ', '))
Say ('    Configuration\.env, Secrets: read only for the same accounts')

if (-not $NoStart) {
  foreach ($service in $services) {
    $start = Invoke-Native -Exe 'sc.exe' -ArgList @('start', $service.Name) -Quiet
    # 1056 is `sc` saying the service is already running, which is not a failure: this script is safe to run twice.
    if ($start.Code -ne 0 -and $start.Output -notmatch '1056') {
      Fail 8 ('the ' + $service.Name + ' service to start') ($start.Output) ('The service''s own log is in ' + $logsDir + '.')
    }
    # And what it is running as, from the process. The account is set before this start, so the two should agree - and a row that reports what the SCM
    # holds while the process runs as something else is exactly what this change exists to stop saying.
    $account = Test-RunningAccount -Name $service.Name
    if (-not $account.Read) { Fail 8 ('the ' + $service.Name + ' service to say which account it runs as') 'its process, or that process''s owner, could not be read' 'The SCM holds ' + $account.Expected + '; a process keeps the token it started with, so a start after the set is what makes them agree.' }
    if (-not $account.Matches) {
      Fail 8 ('the ' + $service.Name + ' service to run as ' + $account.Expected) ('it is running as ' + $account.Running) 'The account is set on the service and the process is running as another: every ACL written for the virtual account names an account nothing runs as.'
    }
    Say ('    ' + $service.Name + ' is running as ' + $account.Running)
  }
  $ready = Wait-Http -Url ('http://127.0.0.1:' + $ApiPort + '/health/ready') -Seconds $TimeoutSeconds
  if (-not $ready.Ok) {
    $out = ''
    foreach ($name in @($ApiServiceName, $WorkerServiceName)) {
      foreach ($suffix in @('.out.log', '.err.log')) {
        $path = Join-Path $logsDir ($name + $suffix)
        if (Test-Path -LiteralPath $path) { $out = $out + "`n--- " + $path + "`n" + [System.IO.File]::ReadAllText($path) }
      }
    }
    Fail 8 ('/health/ready to answer 200 on http://127.0.0.1:' + $ApiPort) ($ready.Body) ('The services'' own output is above and in ' + $logsDir + '. The endpoint names the dependency that is not ready.' + $out)
  }
  Say ('    ' + $ready.Body)
  # The worker answers for itself, on its own port: a worker that started but could not open the queue would otherwise be a service in the Running
  # state and nothing behind it.
  $workerReady = Wait-Http -Url ('http://127.0.0.1:' + $WorkerHealthPort + '/health') -Seconds $TimeoutSeconds
  if (-not $workerReady.Ok) {
    Fail 8 ('the worker to answer /health on 127.0.0.1:' + $WorkerHealthPort) ($workerReady.Body) ('Its log is in ' + $logsDir + '. A queue role that cannot open the queue exits rather than serving.')
  }
  Say ('    the worker answers /health on 127.0.0.1:' + $WorkerHealthPort)
}
else {
  Say '    the services are registered and left stopped (-NoStart): the update apply starts them in the phase its journal names'
}

# 9 - the gateway: the clinic's name, the app, and HTTPS this machine trusts
Head 9 'the gateway'
$addressUri = $null
try { $addressUri = [uri]$ClinicAddress } catch { $addressUri = $null }
if ($addressUri -eq $null -or $addressUri.Scheme -ne 'https' -or $addressUri.Host -eq '') {
  Fail 9 'the clinic address to be an https address with a host' ($ClinicAddress) 'The API refuses a non-https CLIENT_URL and a loopback name, so an installation has to serve a name over https. Pass -ClinicAddress.'
}
$clinicHost = $addressUri.Host
$clinicPort = $addressUri.Port
if ($clinicPort -ne 443) { Fail 9 'the clinic address to be served on 443' ($ClinicAddress) 'The gateway binds 443 for the clinic name; another port is a second port to open on a machine whose firewall this installation does not manage.' }

# The binary step 2 installed and verified, with the release named: Caddy is in the pinned table beside age, rclone and WinSW, because it is the
# same kind of thing - a release asset this installation carries rather than one it fetches from the internet at install time.
$gatewayDir = Join-Path $hostDir 'gateway'
if (-not (Test-Path -LiteralPath $gatewayDir)) { New-Item -ItemType Directory -Path $gatewayDir -Force | Out-Null }
$caddyExe = Join-Path $binDir 'caddy.exe'
if (-not (Test-Path -LiteralPath $caddyExe)) { Fail 9 'caddy.exe in Host\bin' $caddyExe 'Step 2 installs and verifies it; its absence means step 2 did not complete.' }
Say ('    ' + $caddyExe + ' (Caddy ' + $CaddyVersion + ')')

# The app the gateway serves, copied into the installation rather than served from a checkout: an installation that serves a folder the person
# installing it happens to have is an installation that stops working when that folder moves.
$siteRoot = Join-Path $hostDir 'web'
if ($ClientDist -eq '') { $ClientDist = Join-Path $script:RepoRoot 'client\dist' }
if (-not (Test-Path -LiteralPath (Join-Path $ClientDist 'index.html'))) {
  Fail 9 'the built clinic app' (Join-Path $ClientDist 'index.html') 'Run `npm ci` at the repository root and `npm run build -w client`: the gateway serves the built app, not the sources.'
}
if (Test-Path -LiteralPath $siteRoot) { Remove-Item -LiteralPath $siteRoot -Recurse -Force }
New-Item -ItemType Directory -Path $siteRoot -Force | Out-Null
Copy-Item -Path (Join-Path $ClientDist '*') -Destination $siteRoot -Recurse -Force
Say ('    ' + $siteRoot + ' (from ' + $ClientDist + ')')

# The gateway's own state: its authority and the certificates it issued. The authority's private key is key material, so it lives under Secrets and
# is granted to the gateway account alone - a clinic whose gateway key is readable by the API is a key that can sign for the clinic's address.


# The name, in the hosts file. It is not cosmetic: the API refuses a loopback CLIENT_URL because a passkey's relying party needs a stable name, so an
# installation that does not resolve its name cannot start at all. Written once and read back, like every other claim this script makes.
$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$hostsLine = '127.0.0.1 ' + $clinicHost
$hostsText = [System.IO.File]::ReadAllText($hostsPath)
if ($hostsText -notmatch ('(?im)^\s*[0-9\.]+\s+' + [regex]::Escape($clinicHost) + '\s*$')) {
  try { [System.IO.File]::AppendAllText($hostsPath, "`r`n" + $hostsLine + "`r`n") }
  catch { Fail 9 ('the name ' + $clinicHost + ' to be added to this machine') ($_.Exception.Message) ('The file is ' + $hostsPath + '. Writing it needs an administrator.') }
  Say ('    added to the hosts file: ' + $hostsLine)
}
else { Say ('    the hosts file already resolves ' + $clinicHost) }
if (-not ([System.IO.File]::ReadAllText($hostsPath) -match ('(?im)^\s*[0-9\.]+\s+' + [regex]::Escape($clinicHost) + '\s*$'))) {
  Fail 9 ('the name ' + $clinicHost + ' to resolve on this machine') 'the hosts file does not hold the line after it was written' ('The file is ' + $hostsPath + '. Adding a line there needs an administrator.')
}

# The gateway's configuration, and the service that runs it. The Caddyfile comes from the tree rather than from a string in this script, so the file
# that a person can read and diff is the file the service runs.
$caddyfileSource = Join-Path $script:RepoRoot 'deploy\windows\native\Caddyfile'
if (-not (Test-Path -LiteralPath $caddyfileSource)) { Fail 9 'the gateway configuration' $caddyfileSource 'It is deploy\windows\native\Caddyfile in this tree; a payload carries it.' }
$caddyfile = Join-Path $gatewayDir 'Caddyfile'
Copy-Item -LiteralPath $caddyfileSource -Destination $caddyfile -Force
# The four values the Caddyfile reads as {$PLACEHOLDERS}, written to a file Caddy is told to load - not left to the service manager to pass.
# WinSW's <env> entries did not reach the process: `caddy adapt` answered "missing root path" at the storage line, which is what the Caddyfile says
# when the placeholder is empty. `--envfile` is Caddy's own flag and it is the same four lines on every machine.
# The gateway's own state, created here rather than with its grants below: its path is one of the four values written into clinic.env, and a value
# written before it is assigned is an empty value in a file Caddy reads - which is the failure this step had, twice, for two different reasons.
$caddyData = Join-Path $secretsDir 'caddy'
if (-not (Test-Path -LiteralPath $caddyData)) { New-Item -ItemType Directory -Path $caddyData -Force | Out-Null }
# `LOCAL_CA_ROOT` - the path under this storage root that the API reads - is written in step 3 with the rest of the settings, because the API and the
# worker load that file once, when step 8 starts them: a key written here would reach the file and never the running clinic. This step still creates the
# directory the path points into, before the gateway's own grants below name it.
$gatewayEnv = Join-Path $gatewayDir 'clinic.env'
$envBody = @(
  'CLINIC_HOST=' + $clinicHost
  'CLINIC_API_PORT=' + $ApiPort
  'CLINIC_CADDY_DATA=' + $caddyData
  'CLINIC_SITE_ROOT=' + $siteRoot
) -join "`r`n"
[System.IO.File]::WriteAllText($gatewayEnv, $envBody + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
Say ('    ' + $gatewayEnv)
$gatewayExe = Join-Path $hostDir ('bin\' + $GatewayServiceName + '.exe')
$gatewayXml = Join-Path $hostDir ('bin\' + $GatewayServiceName + '.xml')
$gatewayAccount = 'NT SERVICE\' + $GatewayServiceName
try { Copy-Item -LiteralPath $winsw -Destination $gatewayExe -Force }
catch { Fail 9 ('WinSW to be copied to ' + $GatewayServiceName) ($_.Exception.Message) 'The file may be running: stop the service before reinstalling it.' }
$gatewayXmlText = @"
<service>
  <id>$GatewayServiceName</id>
  <name>KelanCare gateway</name>
  <description>The clinic's address: HTTPS on this machine, certified by its own authority, serving the app and the API.</description>
  <executable>$caddyExe</executable>
  <arguments>run --config "$caddyfile" --adapter caddyfile --envfile "$gatewayEnv"</arguments>
  <workingdirectory>$gatewayDir</workingdirectory>
  <serviceaccount>
    <username>$gatewayAccount</username>
    <allowservicelogon>true</allowservicelogon>
  </serviceaccount>
  <logpath>$logsDir</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>5120</sizeThreshold>
    <keepFiles>4</keepFiles>
  </log>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <onfailure action="restart" delay="120 sec"/>
  <onfailure action="none"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>30 sec</stoptimeout>
  <startmode>Automatic</startmode>
</service>
"@
[System.IO.File]::WriteAllText($gatewayXml, $gatewayXmlText, (New-Object System.Text.UTF8Encoding($false)))
Say ('    ' + $gatewayXml + ':')
foreach ($line in @(Get-Content -LiteralPath $gatewayXml -TotalCount 14)) { Say ('      ' + $line) }
$existingGateway = Get-Service -Name $GatewayServiceName -ErrorAction SilentlyContinue
if ($existingGateway -ne $null) {
  Say ('    ' + $GatewayServiceName + ' already exists: stopping it to update the definition')
  Invoke-Native -Exe 'sc.exe' -ArgList @('stop', $GatewayServiceName) -Quiet | Out-Null
  Start-Sleep -Seconds 2
  $gatewayUninstall = Invoke-Native -Exe $gatewayExe -ArgList @('uninstall') -Quiet
  if ($gatewayUninstall.Code -ne 0) { Say ('    uninstall said: ' + $gatewayUninstall.Output) }
  Start-Sleep -Seconds 2
}
$gatewayInstall = Invoke-Native -Exe $gatewayExe -ArgList @('install')
if ($gatewayInstall.Code -ne 0) {
  Fail 9 ('the ' + $GatewayServiceName + ' service to be installed') ($GatewayServiceName + '.exe install exited ' + $gatewayInstall.Code) 'The message above is WinSW''s own. A service with this name that could not be removed, or a missing .NET Framework, are the two usual causes.'
}
# The gateway's own state, and the grants it needs - here, after the service is installed, because registering it is what creates the virtual
# account, and after waiting for that account to resolve, because the SCM creates it a moment after `install` returns rather than during it. `icacls` cannot map an account the service control manager has not made yet, and it says so as "No mapping between account names and
# security IDs was done" on the directory that holds every secret this installation has. That is how the first run of this step failed.
try {
  # By SID, as in step 8: the account that was waited for is the one that is granted, and no name is looked up a second time by a tool that may
  # disagree with the one that resolved it.
  $apiSid = Wait-Account -Name ('NT SERVICE\' + $ApiServiceName)
  $workerSid = Wait-Account -Name ('NT SERVICE\' + $WorkerServiceName)
  $gatewaySid = Wait-Account -Name ('NT SERVICE\' + $GatewayServiceName)
  Set-SecretsAcl -Path $secretsDir -ReadAccounts @(('*' + $apiSid), ('*' + $workerSid), ('*' + $gatewaySid))
  Set-DirectoryAcl -Path $caddyData -Grant @(($ADMINS + ':(OI)(CI)F'), ($SYSTEM + ':(OI)(CI)F'), ($env:USERNAME + ':(OI)(CI)F'), ('*' + $gatewaySid + ':(OI)(CI)M'))
}
catch {
  Fail 9 'the gateway to be given the access its own state needs' ($_.Exception.Message) 'icacls needs to run as an administrator to change these.'
}

# The shared set is written once more now that the gateway's account is real. Step 8 wrote it before this service existed, and the set is complete by
# rule rather than incremental - so without this line a `-ServicesOnly` repair would drop the gateway out of `Logs` again. That is the one directory it
# needs: WinSW opens `clinic-gateway.wrapper.log` there before Caddy exists, and an account with no entry is a gateway that starts during the install
# and does not start on the reboot after it.
$null = Repair-ServicePermissions -DataRoot $DataRoot -InstallerAccount $env:USERNAME -Say { param($text) Say $text }

# What the three services have to read, granted explicitly rather than assumed: a virtual service account is not `Users`, and a Program Files
# directory that inherits its permissions grants a service nothing by default. The gateway reads the app it serves and its own configuration; the
# API and the worker read the tree they run from and the supervisor they are started by. Added, not set: `Host` inherits from Program Files, and the
# recovery service's account already reads age and rclone from `Host\bin` on that inheritance.
try {
  $gatewayRead = @('*' + $gatewaySid + ':(OI)(CI)RX')
  $runtimeRead = @(('*' + $apiSid + ':(OI)(CI)RX'), ('*' + $workerSid + ':(OI)(CI)RX'))
  Add-DirectoryGrant -Path $siteRoot -Grant $gatewayRead
  Add-DirectoryGrant -Path $gatewayDir -Grant $gatewayRead
  Add-DirectoryGrant -Path $binDir -Grant (@($gatewayRead) + $runtimeRead)
  # `Host\app` and `Host\node` are not here: step 8 grants the API and the worker read on both before it starts them, which is the only place that
  # can - the accounts do not exist before that step installs the services.
}
catch {
  Fail 9 'the services to be able to read what they run' ($_.Exception.Message) 'icacls needs to run as an administrator to change these.'
}

# 079 (T029, G19): the one inbound rule the clinic needs, and the read-back that says it is really there. Windows' default inbound policy blocks 443,
# so without this a workstation on the same network cannot reach the host at all - the join would fail for a reason that has nothing to do with the
# join. It sits before the gateway's start rather than beside it, so that the update path - which registers the services and does not start them - still
# leaves the clinic reachable: an update replaces the service definitions, and a rule that only an install writes is a rule an update can lose.
# A failure here fails the step rather than warning: a clinic nobody can reach is not an installed clinic.
$firewallScript = Join-Path $PSScriptRoot 'firewall-rule.ps1'
if (-not (Test-Path -LiteralPath $firewallScript)) { Fail 9 'the clinic''s firewall rule to be written' $firewallScript 'It is deploy\windows\native\firewall-rule.ps1 in this tree; a payload carries it.' }
$firewall = Invoke-Native -Exe 'powershell' -ArgList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $firewallScript, '-Add', '-Port', [string]$clinicPort)
if ($firewall.Code -ne 0) {
  Fail 9 ('the clinic''s firewall rule for port ' + $clinicPort) ('firewall-rule.ps1 exited ' + $firewall.Code) ('The line above says what Windows answered. The rule is inbound TCP on Domain and Private only; a machine whose firewall policy is managed elsewhere refuses it, and the clinic is then reachable only from itself.')
}

# **The account first, then the start.** This block used to start the gateway and set its account afterwards, and a process keeps the token it started
# with - so the gateway ran as `NT AUTHORITY\SYSTEM` for a whole install while the line under it reported the account the XML asked for. The `Logs` grant
# is written for `NT SERVICE\clinic-gateway`, and SYSTEM was the account that opened the wrapper log: the check that exists to catch a missing grant was
# satisfied by an account that never uses it.
try { $null = Set-ServiceLogonAccount -Name $GatewayServiceName -Account $gatewayAccount }
catch { Fail 9 ('the ' + $GatewayServiceName + ' service to log on as ' + $gatewayAccount) ($_.Exception.Message) ('The definition WinSW was given is ' + $gatewayXml + '.') }

# A service that is already running keeps the old token, so it is stopped before the start below: without this the set above changes the configuration
# and nothing else, which is precisely how the two came apart.
$current = Get-Service -Name $GatewayServiceName -ErrorAction SilentlyContinue
if ($null -ne $current -and $current.Status -ne 'Stopped') {
  $null = Invoke-Native -Exe 'sc.exe' -ArgList @('stop', $GatewayServiceName) -Quiet
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Service -Name $GatewayServiceName).Status -ne 'Stopped' -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
}

if (-not $NoStart) {
  $gatewayStart = Invoke-Native -Exe 'sc.exe' -ArgList @('start', $GatewayServiceName) -Quiet
  if ($gatewayStart.Code -ne 0 -and $gatewayStart.Output -notmatch '1056') {
    Fail 9 ('the ' + $GatewayServiceName + ' service to start') ($gatewayStart.Output) ('Its own log is in ' + $logsDir + '. Port 443 already taken, and a Caddyfile that does not parse, are the two usual causes.')
  }

  # Read back from the process, not from the service: `StartName` is what the SCM will use at the next start, and the process's own token is what is
  # running now. The line says both, because they are two different facts.
  $gatewayRead = Test-RunningAccount -Name $GatewayServiceName
  if (-not $gatewayRead.Read) {
    Fail 9 ('the ' + $GatewayServiceName + ' service to say which account it runs as') 'its process, or that process''s owner, could not be read' ('The SCM holds ' + $gatewayAccount + '.')
  }
  if (-not $gatewayRead.Matches) {
    Fail 9 ('the ' + $GatewayServiceName + ' service to run as ' + $gatewayAccount) ('it is running as ' + $gatewayRead.Running) 'The account is set on the service and the process is running as another: every ACL written for the virtual account names an account nothing runs as.'
  }
  Say ('    ' + $GatewayServiceName + ' is running as ' + $gatewayRead.Running + ', and the SCM holds ' + $gatewayAccount)
}
else {
  Say '    the gateway is registered and left stopped (-NoStart): the update apply starts it in the phase its journal names'
}

# 079 (#1034): the right the restore's fence depends on, granted here because this is the step that creates the objects it lives on. The restore runs
# inside `clinic-recovery` and stops these three before it renames the database and starts them again; a virtual service account holds no such right by
# default, and the first Windows run of the restore proof met exactly that - `sc query` answered and `sc stop` was refused with "Access is denied".
#
# Here and not in the recovery installer, for two reasons. It is re-granted on every run, and `-ServicesOnly` uninstalls and reinstalls these two
# services: a fresh service object carries the default descriptor, so a grant written only at recovery-install time is silently removed by the
# documented repair. And the account is a service SID derived from its name, so the recovery service does not have to exist yet for it to be named.
try {
  $fence = Grant-ServiceControl -Services @($GatewayServiceName, $ApiServiceName, $WorkerServiceName) -Account 'NT SERVICE\clinic-recovery'
  foreach ($row in $fence) { Say ('    ' + $row.Service + ': ' + $row.Rights + ' for NT SERVICE\clinic-recovery (' + $row.Sid + ')') }
}
catch {
  Fail 9 'the recovery account to be able to query, stop and start the clinic''s services' ($_.Exception.Message) 'The restore stops these three while it replaces the database and starts them again afterwards. Without this right every restore refuses with writers-running and the clinic cannot be restored at all. sc sdset needs an administrator.'
}

# The trust step, run here because this is the elevated moment the decision names - and the same script the installer carries, not a second copy of
# it: the template is generated with this address and run. A failure here never fails the install: a clinic with the product and no certificate can
# be helped, a clinic with no product cannot. The app's own page offers the button.
$trustCode = 'not run: no trust script in the tree'
$trustSource = $TrustScript
if ($trustSource -eq '') { $trustSource = Join-Path $script:RepoRoot 'desktop\installer\trust-root.ps1.in' }
if (-not (Test-Path -LiteralPath $trustSource)) {
  Say ('    no trust script at ' + $trustSource + ': the install continues, and the shell''s own page offers the certificate')
}
else {
  $trustGenerated = Join-Path $gatewayDir 'trust-root.ps1'
  $trustText = [System.IO.File]::ReadAllText($trustSource) -replace '@@CLINIC_ADDRESS@@', $ClinicAddress
  [System.IO.File]::WriteAllText($trustGenerated, $trustText, (New-Object System.Text.UTF8Encoding($false)))
  $trust = Invoke-Native -Exe 'powershell' -ArgList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $trustGenerated)
  $trustCode = [string]$trust.Code
  if ($trust.Code -ne 0) {
    Say ('    the trust step exited ' + $trust.Code + ' (0 = trusted, 1 = could not read or add, 2 = not a certificate): the install continues, and the shell''s page offers the button')
  }
}

# HTTPS with verification ON - the one assertion that covers the chain, the store and the gateway together. A request that skipped verification
# would pass against a certificate nobody trusts, which is the state this step exists to leave behind.
if (-not $NoStart) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $clinicUrl = 'https://' + $clinicHost + '/health/ready'
  $verified = Wait-Http -Url $clinicUrl -Seconds $TimeoutSeconds
  if (-not $verified.Ok) {
    $gatewayLog = Join-Path $logsDir ($GatewayServiceName + '.out.log')
    $gatewayErr = Join-Path $logsDir ($GatewayServiceName + '.err.log')
    $detail = ''
    foreach ($path in @($gatewayLog, $gatewayErr)) {
      if (Test-Path -LiteralPath $path) { $detail = $detail + "`n--- " + $path + "`n" + [System.IO.File]::ReadAllText($path) }
    }
    Fail 9 ($clinicUrl + ' to answer 200 with the certificate verified') ($verified.Body) ('The gateway''s own output is above. A certificate the machine does not trust fails here even though the gateway is running: the trust step above exited ' + $trustCode + '.' + $detail)
  }
  Say ('    ' + $clinicUrl + ' answers with the certificate verified')
  $app = Wait-Http -Url ('https://' + $clinicHost + '/') -Seconds $TimeoutSeconds
  if (-not $app.Ok) { Fail 9 ('the clinic app to be served at https://' + $clinicHost + '/') ($app.Body) ('The gateway serves ' + $siteRoot + '; a missing index.html there is the usual cause.') }
  Say ('    the app is served at https://' + $clinicHost + '/')
}
else {
  Say '    readiness is not checked here (-NoStart): the update apply checks it after the schema, in its own phase'
}

# 079 (T029, G19): the API may read the clinic's own root certificate, and nothing else in the gateway's tree.
#
# `root.crt` lives inside the gateway's storage root, and that directory is written above with the gateway's account and nobody else - it has to be,
# because the authority's private key is in the same tree. The API is a different account (`NT SERVICE\clinic-api`) and it opens this one file to
# answer a pairing code. With no grant it gets EACCES, `rootFingerprint()` catches that, and the screen says the installation has no root - the
# sentence a hosted installation gives on purpose - on a machine that has the certificate and an administrator can open it. That cost a clinic an
# afternoon: check the file (it is there), restart the service (it comes back), same sentence.
#
# **After the trust step, and after the wait for the clinic to answer with the certificate verified.** That fetch of `<address>/local-ca.crt` is what
# makes a fresh gateway issue its authority, so this is the first moment the certificate is certain to exist - a grant placed earlier would be skipped
# on exactly the machine that has never served anything, and the install would then stop at its last step with a clinic that cannot pair.
# `grant-local-ca.ps1` owns what is granted: read and traverse on the four directories, read on the certificate alone, and deliberately nothing on the
# private key beside it.
$grantScript = Join-Path (Join-Path $script:RepoRoot 'deploy\windows\setup') 'grant-local-ca.ps1'
if (-not (Test-Path -LiteralPath $grantScript)) { Fail 9 'the step that lets the API read the clinic''s own root certificate' $grantScript 'It is deploy\windows\setup\grant-local-ca.ps1 in this tree; a payload carries it.' }
$grantArguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $grantScript, '-CaddyData', $caddyData, '-ApiSid', $apiSid, '-TimeoutSeconds', "$TimeoutSeconds")
if (-not $NoStart) { $grantArguments += '-Wait' }
$grant = Invoke-Native -Exe 'powershell' -ArgList $grantArguments
foreach ($line in ([string]$grant.Output -split "`n")) { if ($line.Trim() -ne '') { Say ('    ' + $line.TrimEnd()) } }
if ($grant.Code -ne 0) {
  if ($grant.Code -eq 2 -and $NoStart) {
    Say '    the gateway has not issued its root yet: the update apply starts it, and this grant is written the next time this step runs'
  } elseif ($grant.Code -eq 2) {
    Fail 9 'the clinic to have issued the root certificate a machine has to trust' ('no certificate at ' + (Join-Path (Join-Path (Join-Path $caddyData 'pki') 'authorities') 'local\root.crt')) ('The gateway is running and has not written one, so this clinic cannot pair a second machine. Its own log is ' + (Join-Path $logsDir ($GatewayServiceName + '.out.log')) + '.')
  } else {
    Fail 9 'the API to be allowed to read the clinic''s own root certificate' ([string]$grant.Output) 'Without that access the API answers every pairing request with "this installation has no root of its own to hand a machine", on a machine that has one.'
  }
}

# What the machine now trusts, read from the record the trust step wrote and then from the store - the record alone would only say what the step
# believed. The two have to agree, and the record has to name this address.
$markerFile = Join-Path $DataRoot 'trusted-root.json'
if (Test-Path -LiteralPath $markerFile) {
  $record = (Get-Content -LiteralPath $markerFile -Raw) | ConvertFrom-Json
  if ($record.address -ne $ClinicAddress) { Fail 9 'the trust record to name this installation''s address' ($record.address) ('The record is ' + $markerFile + '.') }
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
  $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
  try {
    $held = $false
    foreach ($certificate in $store.Certificates) { if ($certificate.Thumbprint -eq $record.thumbprint) { $held = $true } }
  }
  finally { $store.Close() }
  if (-not $held) { Fail 9 ('the machine''s Root store to hold ' + $record.thumbprint) 'the record names it and the store does not' ('The record is ' + $markerFile + '. A trust step that wrote a record without the store holding the root is the failure this check exists for.') }
  # And the record has to be one a person can open. The reader is the desktop app, which runs as whoever signed in - not as this process, and not as
  # an administrator - so `trust-root.ps1` gives the record a read entry for `BUILTIN\Users`. This asks the file whether the entry is there, because
  # a record no person can open is the app reporting "the installer recorded nothing" on a machine where every check here passed.
  try { Assert-AclGrants -Path $markerFile -Grant @('*S-1-5-32-545:R') -Because ' - the desktop app reads this record as the user who signed in' }
  catch { Fail 9 'the trust record to be readable by the account the desktop app runs as' ($_.Exception.Message) ('The record is ' + $markerFile + '. `trust-root.ps1` gives it a read entry for BUILTIN\Users, and an installation whose record no person can open shows the clinic "the installer recorded nothing" on its own screen.') }
  Say ('    the machine trusts ' + $record.thumbprint + ' (' + $record.sha256 + '), and the record is readable by the account the app runs as')
}
else {
  Say ('    no trust record at ' + $markerFile + ': the certificate was not installed, and the shell''s page offers the button')
}
# 10 - this installation's identity (T031-02, #1138)
# The row in `installation_identities` is what tells a restore which computer the clinic came from, and until now nothing on Windows ever wrote it:
# `installation-mint` was called from the backup drill and from nowhere else, so every clinic carried an empty table into its backups and activation
# refused the restored copy for a reason that was true.
#
# It is minted here, once, after the database and its roles exist and after the services are registered, so the key's directory can be granted to the
# account that will read it. Two properties decide the shape:
#   - the key lives with the clinic's DATA, not with the program: an update replaces the program and must not mint a second identity, and an uninstall
#     that keeps the data keeps the key (the uninstall rule is recorded on the issue);
#   - the mint is idempotent by the DATA, not by the file: an installation that already has a row is left alone, so an upgrade never mints a second
#     identity and a restore of a backup that carries one keeps the identity it was taken under.
Head 10 "this installation''s identity"
$identityDir = Join-Path $DataRoot 'keys'
$identityKey = Join-Path $identityDir 'identity.key'
if (-not (Test-Path -LiteralPath $identityDir)) { New-Item -ItemType Directory -Path $identityDir -Force | Out-Null }
# Who may read it is `instance-acl.ps1`'s answer, not this step's: one place that says who can read instance files, and the same set the recovery
# installer applies once its own service exists. Here the recovery account may not exist yet - a service SID cannot be resolved before the service
# object does, which is why `install-recovery-service.ps1` repairs this directory after it registers - so the set is written for the accounts that are
# real now, and the repair adds the last one. No grant for `clinic-api`: nothing that runs under it reads this file (see the `Keys` case).
$null = Set-InstanceDirectoryAcl -Path $identityDir -Directory 'Keys' -InstallerAccount $installerAccount
# The mint decides its own connection - the bypass role, from the environment it already loads - so this step names no connection key: a script that names
# them by hand is how one of them gets missed (#302), and `Update-DatabaseUrls` above is the one place they are rewritten.
#
# Its exit codes are the contract these sentences come from, and it is the component that can tell the four states apart:
#   0 minted   3 identity and key both present   4 key without a row   5 row without a key
$identityMint = Invoke-Native -Exe $nodeExePath -ArgList @((Join-Path $serverDir 'dist\cli\installation-mint.js'), $identityKey)
switch ($identityMint.Code) {
  0 {
    Say ('    ' + ([string]$identityMint.Output).Trim())
    Say ('    the key: ' + $identityKey + ' - with the clinic''s data, not with the program it can be replaced under')
  }
  3 {
    Say ('    this installation already has an identity, and its key is at ' + $identityKey + ': nothing was minted, and both halves were checked rather than assumed')
  }
  4 {
    Fail 10 "the identity key at $identityKey to belong to this database" ($identityMint.Output) 'The database was replaced under a key that was minted for it, or a mint wrote the key and failed before its row committed. This step cannot tell those apart, so the key has been left untouched rather than overwritten. If it is not this database''s key, move it aside deliberately and run the setup again.'
  }
  5 {
    # Not a reason to stop the install. Nothing reads the key while the clinic runs - the mint and `verify-restore` are its only readers - so this machine
    # works today; what it cannot do is prove itself in a restore. A warning that stopped an install over a file nothing has used yet would take a working
    # machine down for the wrong reason. Making it visible to the person who takes backups is #1157.
    Say ''
    Say '    WARNING  this installation records an identity whose key is not on this machine.'
    Say ('             expected at: ' + $identityKey)
    Say '             A restore that lost its key leaves exactly this state. The clinic runs; a restore of its own backup cannot prove which computer'
    Say '             it came from until the key is recovered. Keep this line with the installation''s records.'
    Say ''
  }
  default {
    Fail 10 "this installation''s identity" ($identityMint.Output) ('installation-mint writes the key at ' + $identityKey + ' and the row in the database the installer just created. A clinic with no identity cannot have its restores told apart from a move.')
  }
}

# The directory and the permissions it actually carries, read back rather than described. A support call about the key should start from what the machine
# says, not from what this script intended.
$identityAcl = Invoke-Native -Exe 'icacls.exe' -ArgList @($identityDir) -Quiet
Say ('    the keys directory: ' + $identityDir)
Say ('    its permissions: ' + ((($identityAcl.Output -split "`n") | Where-Object { $_.Trim() -ne '' } | Select-Object -First 6) -join ' | '))

Say ''
if ($NoStart) {
  # The same sentence, without the claim it cannot make: nothing here started, so nothing here answers.
  Say 'native stack: the database, the API, the worker and the gateway are registered as services on this machine, and they are stopped (-NoStart).'
}
else {
  Say 'native stack: the database, the API, the worker and the gateway are services on this machine, and the clinic answers on its own address over HTTPS the machine trusts.'
}
Say ('    the clinic: ' + $ClinicAddress)
Say ('log: ' + $script:LogFile)
exit 0
