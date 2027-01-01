#Requires -Version 5.1
<#
.SYNOPSIS
  The clinic's host, installed from the payload this file travels in: no Docker, no internet, one script.

.DESCRIPTION
  079 (WP-06, #153). This is the entry point a clinic's machine runs, and the payload around it is the whole of what the installation needs:

    bin\      age, age-keygen, rclone, WinSW and caddy, at the releases `deploy\windows\native\native-stack.ps1` pins, checked there against the
              same digests a download would be
    node\     the runtime the services run, because a clinic's machine has no Node.js
    git\      a portable Git, because `deploy/local/start.sh` writes the installation's secrets and is a shell script
    server\   the built API and the production dependencies it runs with
    client\   the built clinic app the gateway serves
    deploy\   the installation scripts themselves - this payload runs the same files the CI job runs, not a copy of their behaviour
    desktop\  the installer's trust step, so the same script trusts the machine's root here and in the desktop install
    postgresql-<version>-windows-x64-binaries.zip   the EDB archive the database service is unpacked from

  What it does is call `native-stack.ps1` with the payload's paths and its exit code: the nine steps, the same nine the Windows job runs on
  every pull request. A failure exits with the step number, which is what the installer shows and what the log file is named after.

  The payload is read and not depended on afterwards. The program and the runtime are copied into the installation (`Host\app`, `Host\node`) and
  every service points there, so this directory can be deleted once the install has finished - which is what the installer does, and what
  `.github/workflows/windows-setup.yml` does before it asks the clinic for its address.

  It must run as an administrator: the hosts file, the machine's Root store, the services and the Program Files tree all need it.

.EXAMPLE
  # from the payload directory, in an elevated PowerShell
  powershell -ExecutionPolicy Bypass -File install-host.ps1
#>
param(
  # Where the payload is. Empty means the directory this file is in, which is how the installer calls it.
  [string]$PayloadRoot = '',
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  # 079 (#373): the folder to install into, written by the installer as UTF-16 and read here. A path with an Arabic segment arrived through the console's
  # code page as `D:\Programing\????? ?????\KelanCare` - the directory the setup was told to use, mis-decoded, which then failed at step 4. The
  # clinic's own Arabic name already travels in a file for exactly this reason (`create-owner.ps1`); the installation folder travels the same way now, and a
  # file is read with the encoding it was written with rather than the one the console happens to be in.
  [string]$InstallRootFile = '',
  # The clinic's data root. The setup's backup page compares a destination against this folder's disk, and it reads the same fact from `CLINIC_ENV` in
  # `desktop/installer/installer.nsh` - `<this>\Configuration\.env`. If this default ever moves, that define moves with it, or the page accepts a
  # destination the service then refuses on every run.
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  # 079 (#749): the two answers the setup's backup page collects, and the two files it writes them into. A path can carry Arabic, so the files are the
  # product path (UTF-16, read by Read-TextFile below, exactly like the install folder); the plain parameters are for a run by hand and for CI.
  [string]$BackupTarget = '',
  [string]$BackupTargetFile = '',
  [string]$BackupKeyDir = '',
  [string]$BackupKeyDirFile = '',
  # Set only when the page's operator ticked the sentence about a copy on the clinic data's own disk. It is recorded in `.env` and read by
  # `deploy/backup/target-guard.sh`, which refuses a same-disk target that is not acknowledged here.
  [switch]$BackupTargetSameDevice,
  # The recovery service is part of the product; this exists for the one lane that installs the stack without it (`windows-native.yml`), which runs
  # native-stack.ps1 directly and never this file.
  [switch]$NoBackupService,
  # 079 (T030): replace the program and leave the schema alone. The update apply passes this (`/SKIPSCHEMA` from the setup), because it runs the
  # migrations in a phase of its own, after the journal has named it. Nothing else about this install changes.
  [switch]$NoSchema,
  # 079 (T030): register the services and do not start them (`/NOSTART` from the setup). An apply that stopped the clinic, replaced the files and let
  # the setup start it again would migrate a database behind a running clinic, with the new program on the old schema - so the starts and the
  # readiness waits belong to the apply's own phases, in the order its journal names.
  [switch]$NoStart,
  # The address this installation serves. It is the one the desktop shell was compiled with, so it is a fact about the build rather than a choice
  # made on this machine - the installer passes the same value the build used.
  [string]$ClinicAddress = 'https://clinic.local'
)

$ErrorActionPreference = 'Stop'

# Whether the person installing answered the backup question at all (#1142). An update answers nothing: it is a silent run with no backup page, no
# `-BackupTarget` and no file naming one, and everything it appears to know about the backup it read from the installation it is replacing. That
# distinction is the whole point - the recovery installer treats a destination as "somebody chose this", so an adopted one may not be passed to it as
# though it were an answer. It lives in a function so a case can drive it without installing anything.
function Test-BackupAnswerGiven {
  param([string]$BackupTarget, [string]$BackupTargetFile)
  return (-not [string]::IsNullOrWhiteSpace($BackupTarget)) -or (-not [string]::IsNullOrWhiteSpace($BackupTargetFile))
}

# Read a file the installer wrote, whatever encoding it used: UTF-16 when it says so with a byte order mark, UTF-8 otherwise. Nothing here needs a module.
# The same text as the other two copies (`desktop/installer/read-values.ps1` says why there are three); `test-clinic-values.ps1` fails when they differ.
function Read-TextFile([string]$Path) {
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) { return [System.Text.Encoding]::Unicode.GetString($bytes, 2, $bytes.Length - 2) }
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { return [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3) }
  # No mark: UTF-16 can still be recognised by its shape, because Latin text written that way has a zero in every odd byte. The installer writes the
  # mark now, so this is for a file written by something else that did not - and it is the check that would have caught the NULs the first time.
  if ($bytes.Length -ge 2 -and ($bytes.Length % 2) -eq 0) {
    $odd = 0
    for ($i = 1; $i -lt $bytes.Length; $i += 2) { if ($bytes[$i] -eq 0) { $odd++ } }
    if ($odd -eq ($bytes.Length / 2)) { return [System.Text.Encoding]::Unicode.GetString($bytes) }
  }
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  # A file that decodes to text with NULs in it is a file this cannot read. Handing back the text anyway is how a path full of NULs gets used for ten
  # minutes of work, or a clinic's name full of them is stored, before anything notices - so it answers null, and the caller says which file it was.
  if ($text.IndexOf([char]0) -ge 0) { return $null }
  return $text
}

if ($InstallRootFile -ne '') {
  if (-not (Test-Path -LiteralPath $InstallRootFile)) { Write-Host ('the folder to install into was not written: ' + $InstallRootFile); exit 3 }
  $fromFile = Read-TextFile $InstallRootFile
  if ($null -eq $fromFile) { Write-Host ('the file naming the folder to install into could not be read: ' + $InstallRootFile); exit 3 }
  $fromFile = $fromFile.Trim()
  if ($fromFile -eq '') { Write-Host ('the file naming the folder to install into is empty: ' + $InstallRootFile); exit 3 }
  $InstallRoot = $fromFile
}
# The module path, set before anything else, because it is the cause of a whole class of failure here rather than one cmdlet at a time: a PowerShell
# started by an installer's `nsExec` inherits an environment whose `PSModulePath` does not point at the modules that ship with Windows PowerShell, so
# `Get-FileHash` was "not recognized" at step 2 and `Get-Acl` "could not be loaded" at step 3 - the same fact, discovered twice, at forty minutes a
# time. Both directories are named rather than inherited: the engine's own modules, and the ones Windows PowerShell 5.1 ships.
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + ';' + (Join-Path $env:SystemRoot 'system32\WindowsPowerShell\v1.0\Modules')
# A transcript, because this runs inside a silent installer where there is nothing on screen: the log is the only account of what happened, and the
# Windows lane prints it when the clinic does not come up. It is written before anything is checked, so a pre-flight failure leaves one too.
$setupLog = Join-Path $env:TEMP 'kelancare-setup.log'
try { Start-Transcript -Path $setupLog -Force | Out-Null } catch { }
function Stop-SetupLog { try { Stop-Transcript | Out-Null } catch { } }
# The payload is the directory this script is in. The installer passes it too, and on a path with an Arabic segment that argument arrives mis-decoded - so a
# passed root that is not a directory here is the argument, not the payload, and the script's own location is the answer: a path a script can see for itself
# does not cross a code page.
if ($PayloadRoot -eq '' -or -not (Test-Path -LiteralPath $PayloadRoot -PathType Container)) { $PayloadRoot = $PSScriptRoot }
$PayloadRoot = (Resolve-Path -LiteralPath $PayloadRoot).Path

function Say([string] $message) { Write-Host $message }
# The nine steps are exit codes 1 to 9, and the installer reads the code as the step it stopped at. A payload missing a piece never reached step 1,
# so it gets its own code and its own sentence: "stopped at step 1" would name the installation tree rather than the file that is not there. There
# is deliberately no `exit 1` in this file - the only failures before the steps are these, and the only code 1 that reaches the installer is
# native-stack's own step 1.
function Fail-Preflight([string] $what, [string] $detail) {
  Say ''
  Say ('FAILED before the first step: ' + $what)
  Say ('  ' + $detail)
  Say ('  payload: ' + $PayloadRoot)
  Say '  This is a fault in the payload, not in this machine: nothing was changed.'
  Say ('  log: ' + $setupLog)
  Stop-SetupLog
  exit 10
}

Say ('the clinic, from the payload in ' + $PayloadRoot)

# 079 (#741 follow-up): the refusal comes before the payload is read and before anything is written. The setup refuses an unelevated run in its own
# `customInit` with a localised box; this file is the entry point that a person reaches by following its own instructions - "from the payload
# directory, in an elevated PowerShell" - and it had no check, so step 1 created the tree and then failed on a permission with the reason in a log.
# One definition, shared with `native-stack.ps1`, and the call sits above every write in both: a refusal that left a tree behind would be the
# half-applied state wearing a different hat. Exit 14, because 1-9 are the steps, 10 is a payload fault, 11 and 12 are the backup answers, and 3 is
# already "the answers file is missing" three lines above. 15 is the clinic that did not come back with the settings this run wrote: the services
# were restarted and the check that they are newer than the .env still failed, which is the half-ready clinic this file refuses to finish on.
# The elevation check is reached through the payload root, not beside this file: `build-payload.ps1` copies `install-host.ps1` to the payload's
# root, so `$PSScriptRoot` there is that root and `..\native\` points above it, at nothing. Every other file this script reaches for is named
# under `$PayloadRoot` for the same reason.
# #1121: looked for first, because it is loaded before the list below is read. Loading a file that is not there ended this script with 1, which the setup
# reads as "stopped at step 1 of 9".
$elevationCheck = Join-Path $PayloadRoot 'deploy\windows\native\assert-install-elevation.ps1'
if (-not (Test-Path -LiteralPath $elevationCheck)) { Fail-Preflight 'the check that refuses to install without an administrator in the payload' ($elevationCheck + ' is not there') }
. $elevationCheck
Assert-InstallElevation -EntryPoint 'install-host.ps1'

# Every piece is named before anything runs, because the alternative is a step that fails half way through with a message about a file nobody can
# find. The list is the payload's contract, and a payload missing one of these is a build that should not have shipped. #1083: it is held to what the
# installation names and to what the build removes by `payload-contract.test.ts`, and `test-preflight.ps1` takes each of these files away in turn.
$required = @(
  @{ Path = 'deploy\windows\native\native-stack.ps1'; What = 'the installation script' },
  @{ Path = 'deploy\windows\native\assert-install-elevation.ps1'; What = 'the check that refuses to install without an administrator' },
  @{ Path = 'deploy\windows\native\instance-acl.ps1'; What = 'the one definition of who may write the shared directories' },
  @{ Path = 'deploy\windows\native\schema.ps1'; What = 'the schema order' },
  @{ Path = 'deploy\windows\native\schema-step.ps1'; What = 'the schema step the restore runs on this machine' },
  @{ Path = 'deploy\windows\setup\archive-digest.ps1'; What = 'the pinned archive digest' },
  @{ Path = 'deploy\windows\setup\runtime-pin.ps1'; What = 'the Node runtime the payload records, and the comparison against the one it carries' },
  @{ Path = 'deploy\windows\setup\create-recovery-code.ps1'; What = 'the recovery code the setup writes once, out of the payload' },
  @{ Path = 'deploy\windows\setup\reset-admin.ps1'; What = 'the tool the setup copies into Host\bin for a forgotten password' },
  @{ Path = 'deploy\windows\setup\recovery-code-acl.ps1'; What = 'the grants that file needs, copied beside it' },
  @{ Path = 'deploy\windows\setup\new-elevated-shortcut.ps1'; What = 'the shortcut that opens it with the rights it needs' },
  @{ Path = 'deploy\windows\setup\write-installation-record.ps1'; What = 'the record of what this build installed' },
  @{ Path = 'deploy\windows\setup\service-account.ps1'; What = 'the account read-back the installation and the update both use' },
  @{ Path = 'deploy\windows\native\firewall-rule.ps1'; What = 'the clinic''s inbound firewall rule' },
  @{ Path = 'deploy\windows\native\Caddyfile'; What = 'the gateway configuration' },
  @{ Path = 'deploy\local\start.sh'; What = 'the secret generation' },
  @{ Path = 'desktop\installer\trust-root.ps1.in'; What = 'the trust step' },
  @{ Path = 'node\node.exe'; What = 'the Node runtime' },
  @{ Path = 'git\usr\bin\bash.exe'; What = 'the shell the secret generation runs in' },
  @{ Path = 'bin\WinSW.exe'; What = 'the service supervisor' },
  @{ Path = 'bin\caddy.exe'; What = 'the gateway' },
  @{ Path = 'bin\age.exe'; What = 'the backup encryption tool' },
  @{ Path = 'bin\age-keygen.exe'; What = 'the backup key generator' },
  @{ Path = 'bin\rclone.exe'; What = 'the tool the backup writes through' },
  @{ Path = 'deploy\windows\recovery\install-recovery-service.ps1'; What = 'the backup service installer' },
  @{ Path = 'deploy\windows\setup\assert-live-settings.ps1'; What = 'the check that the clinic is running the settings it was just given' },
  @{ Path = 'deploy\windows\setup\grant-local-ca.ps1'; What = 'the grant that lets the API read the clinic''s own root certificate' },
  @{ Path = 'deploy\windows\setup\assert-clinic-ready.ps1'; What = 'the check that the clinic can pair a machine and has its backup service' },
  @{ Path = 'deploy\windows\recovery\service-control.ps1'; What = 'the grant that lets the restore stop and start the clinic' },
  @{ Path = 'deploy\backup\backup.sh'; What = 'the backup the service runs' },
  @{ Path = 'deploy\windows\setup\create-backup-key.ps1'; What = 'the key step' },
  @{ Path = 'deploy\backup\check-key.sh'; What = 'the check of the clinic''s backup key' },
  @{ Path = 'deploy\backup\target-guard.sh'; What = 'the check of the backup destination' },
  @{ Path = 'deploy\backup\manifest.mjs'; What = 'the record written beside each backup' },
  @{ Path = 'deploy\backup\restore.sh'; What = 'the restore of the database' },
  @{ Path = 'deploy\backup\restore-documents.sh'; What = 'the restore of the clinic''s documents' },
  @{ Path = 'deploy\backup\rehearsal-record.sh'; What = 'the record of a rehearsed restore' },
  @{ Path = 'deploy\env.local.example'; What = 'the settings a new installation starts from' },
  @{ Path = 'deploy\windows\setup\reset-admin.cmd'; What = 'the file the forgotten-password shortcut opens' },
  @{ Path = 'server\dist\server.js'; What = 'the built API' },
  @{ Path = 'server\dist\cli\db-roles.js'; What = 'the step that creates the database roles' },
  @{ Path = 'server\dist\cli\queue-schema.js'; What = 'the step that creates the queue' },
  @{ Path = 'server\dist\cli\backfill-stock-allocations.js'; What = 'the step that places stock an older version left unplaced' },
  @{ Path = 'server\dist\cli\bootstrap.js'; What = 'the step that creates the clinic and its owner' },
  @{ Path = 'server\dist\cli\clinic-recovery.js'; What = 'the backup service itself' },
  @{ Path = 'server\dist\recovery\recovery-code-cli.js'; What = 'the program that makes the recovery code' },
  @{ Path = 'server\prisma\schema.prisma'; What = 'the database schema' },
  @{ Path = 'server\node_modules\prisma\build\index.js'; What = 'the tool that applies the migrations' },
  @{ Path = 'client\dist\index.html'; What = 'the built clinic app' },
  @{ Path = 'manifest.json'; What = 'the record of what this payload carries' }
)
foreach ($item in $required) {
  $full = Join-Path $PayloadRoot $item.Path
  if (-not (Test-Path -LiteralPath $full)) { Fail-Preflight ($item.What + ' in the payload') ($full + ' is not there') }
  Say ('    ' + $item.Path)
}
# 079 (#497): the runtime this installation will run, against the runtime the payload recorded. The check is a comparison of two values, so a payload
# whose record says one version and whose executable says another fails here rather than being qualified as if they agreed. A payload built before the
# pin existed has no digest in its record and is refused with a sentence that says so - an unrecorded runtime is the thing this exists to stop.
# The pin is part of the payload, so it is here; a payload assembled before it is not, and that is the pre-pin payload this refuses by name rather than
# dying on a missing command with the reason in a stack trace.
$pinScript = Join-Path $PSScriptRoot 'runtime-pin.ps1'
if (-not (Test-Path -LiteralPath $pinScript)) {
  Fail-Preflight 'the runtime pin' ($pinScript + ' is not in the payload, so it was built before the Node runtime was pinned (#497): it cannot say which runtime it ships, and this installation will not run one it cannot name.')
}
. $pinScript
# #1121: the two functions throw, and so does a manifest that is not JSON. Each is a fault in the payload, so each gets the payload's answer and not a 1.
$payloadManifest = Join-Path $PayloadRoot 'manifest.json'
try {
  $payloadNode = Read-PayloadNodeRecord -ManifestPath $payloadManifest
  $runningNode = [string](& (Join-Path $PayloadRoot 'node\node.exe') --version 2>&1 | Select-Object -First 1)
  Assert-InstalledNodeMatchesRecord -InstalledVersion $runningNode -RecordedVersion $payloadNode.version -InstalledPath (Join-Path $PayloadRoot 'node\node.exe') | Out-Null
}
catch { Fail-Preflight 'the record of what this payload carries' ($payloadManifest + ': ' + $_.Exception.Message) }
$nodeDigest = (Get-FileHash -LiteralPath (Join-Path $PayloadRoot 'node\node.exe') -Algorithm SHA256).Hash.ToLowerInvariant()
if ($nodeDigest -ne $payloadNode.sha256.ToLowerInvariant()) {
  Fail-Preflight 'the Node runtime in the payload' ('the payload records sha256 ' + $payloadNode.sha256 + ' for it, and the file is ' + $nodeDigest + '. The payload is not the one it says it is.')
}
Say ('    node ' + $runningNode + ' sha256 ' + $nodeDigest + ', as the payload recorded')

$postgres = Get-ChildItem -LiteralPath $PayloadRoot -Filter 'postgresql-*-windows-x64-binaries.zip' -File | Select-Object -First 1
if ($postgres -eq $null) { Fail-Preflight 'the PostgreSQL binaries archive in the payload' ('no postgresql-*-windows-x64-binaries.zip in ' + $PayloadRoot) }
Say ('    ' + $postgres.Name)

# What this payload actually holds, printed rather than assumed: the two lists the installer's lane needs side by side when the program does not land
# in the installation - this one, and what step 7 copies. One level deep, and the one file that matters named.
foreach ($piece in @('server', 'server\dist', 'client\dist', 'node', 'bin')) {
  $path = Join-Path $PayloadRoot $piece
  if (Test-Path -LiteralPath $path) {
    $count = @(Get-ChildItem -LiteralPath $path -Force).Count
    Say ('    ' + $piece + ': ' + $count + ' entries')
  }
  else { Say ('    ' + $piece + ': MISSING') }
}
$serverEntry = Join-Path $PayloadRoot 'server\dist\server.js'
Say ('    server\dist\server.js: ' + (Test-Path -LiteralPath $serverEntry))

# The modules the installation uses, loaded before step 1 rather than discovered at step 3: a pre-flight that names the module is the same shape as the
# payload check above, and it costs a second instead of a run.
foreach ($module in @('Microsoft.PowerShell.Security', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Management')) {
  try { Import-Module -Name $module -ErrorAction Stop }
  catch { Fail-Preflight ('the PowerShell module ' + $module) ($_.Exception.Message + ' The installation needs it and this shell cannot load it. PSModulePath is "' + $env:PSModulePath + '"; the modules are in $PSHOME\Modules and in ' + $env:SystemRoot + '\system32\WindowsPowerShell\v1.0\Modules.') }
}
Say ('    modules loaded: Microsoft.PowerShell.Security, Utility, Management (PSModulePath ' + $env:PSModulePath + ')')

$backupTargetValue = $BackupTarget
if ($BackupTargetFile -ne '') {
  if (-not (Test-Path -LiteralPath $BackupTargetFile)) { Say ('  the backup folder was not written: ' + $BackupTargetFile); Stop-SetupLog; exit 11 }
  $read = Read-TextFile $BackupTargetFile
  if ($null -eq $read) { Say ('  the file naming the backup folder could not be read: ' + $BackupTargetFile); Stop-SetupLog; exit 11 }
  $backupTargetValue = $read.Trim()
}
$backupKeyValue = $BackupKeyDir
if ($BackupKeyDirFile -ne '') {
  if (-not (Test-Path -LiteralPath $BackupKeyDirFile)) { Say ('  the key folder was not written: ' + $BackupKeyDirFile); Stop-SetupLog; exit 11 }
  $readKey = Read-TextFile $BackupKeyDirFile
  if ($null -eq $readKey) { Say ('  the file naming the key folder could not be read: ' + $BackupKeyDirFile); Stop-SetupLog; exit 11 }
  $backupKeyValue = $readKey.Trim()
}

# #916: the backup destination is a setting, not a precondition of installing the product - the page says so in its own words ("leave both empty to
# install without backups"), and the rest of this file already tolerates the empty case (the recovery service is installed and makes no backups until a
# recipient and a destination are in the .env). This block used to end the run with exit 13 when the page collected nothing, after every file had been
# written and after the wizard was gone, so the only way forward was the whole wizard again - the clinic page, the install folder and the backup answers -
# to fix one field. It now resolves the destination the installation is already using, carries on, and says which case this is.
if (-not $NoBackupService -and [string]::IsNullOrWhiteSpace($backupTargetValue)) {
  # A later Clinic Data selection is authoritative. Only use the older .env on installations that have no settings document yet.
  $activeTarget = ''
  $settingsFile = Join-Path $DataRoot 'Recovery\config.json'
  $envFile = Join-Path $DataRoot 'Configuration\.env'
  if (Test-Path -LiteralPath $settingsFile -PathType Leaf) {
    try {
      $settings = [IO.File]::ReadAllText($settingsFile) | ConvertFrom-Json
      if ($settings.version -eq 1 -and $settings.target -is [string]) { $activeTarget = $settings.target }
    }
    catch { Say ('  could not read the current backup settings: ' + $_.Exception.Message) }
  }
  elseif (Test-Path -LiteralPath $envFile -PathType Leaf) {
    foreach ($line in [IO.File]::ReadAllLines($envFile)) {
      if ($line -match '^BACKUP_TARGET_DIR=(.*)$') { $activeTarget = $Matches[1].Trim(); break }
    }
  }
  if (-not [string]::IsNullOrWhiteSpace($activeTarget)) {
    Say ('  backup destination already configured for this installation: ' + $activeTarget)
    $backupTargetValue = $activeTarget
  }
  else {
    Say '  no backup destination: the service is installed and makes no backups until one is set from the clinic''s screen (Clinic Data -> Backup service)'
  }
}

$nativeStack = Join-Path $PayloadRoot 'deploy\windows\native\native-stack.ps1'
$arguments = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $nativeStack,
  '-RepoRoot', $PayloadRoot,
  '-InstallRoot', $InstallRoot,
  '-DataRoot', $DataRoot,
  '-PostgresZip', $postgres.FullName,
  '-BinariesDir', (Join-Path $PayloadRoot 'bin'),
  '-NodeExe', (Join-Path $PayloadRoot 'node\node.exe'),
  '-BashPath', (Join-Path $PayloadRoot 'git\usr\bin\bash.exe'),
  '-ClientDist', (Join-Path $PayloadRoot 'client\dist'),
  '-TrustScript', (Join-Path $PayloadRoot 'desktop\installer\trust-root.ps1.in'),
  '-ClinicAddress', $ClinicAddress
)
if ($NoSchema) { $arguments += '-NoSchema' }
if ($NoStart) { $arguments += '-NoStart' }
Say ''
Say 'the nine steps the Windows job runs, on this machine:'
# Captured rather than left to the console: a child process writes straight to the console handle, and `Start-Transcript` does not record that - which is
# how a step failed with its message visible nowhere. Everything the nine steps say now goes through this file's own output, and therefore its transcript.
$native = & powershell @arguments 2>&1 | ForEach-Object { "$_" }
$code = $LASTEXITCODE
foreach ($line in $native) { Say ('    ' + $line) }
if ($code -ne 0) {
  Say ''
  Say ('FAILED at step ' + $code + ' - the step number is the exit code, and the log above says what it expected and what it found.')
  Say ('the installation is at ' + $InstallRoot + ', the data at ' + $DataRoot + ', the log in ' + $env:TEMP)
  Say ('  setup log: ' + $setupLog)
  Stop-SetupLog
  exit $code
}
# 10 - the backup service
#
# 079 (#749): the fourth service is part of the installation, not a second thing somebody remembers to run. Until this step existed, a machine
# installed from the setup had no `clinic-recovery`, so `/admin/clinic-data` said the service was not installed and nothing was backed up - on a
# product sold to clinics.
#
# What it needs, and none of it is on a clinic's machine until this puts it there:
#   - the shell: the service runs `deploy/backup/*.sh` through Git Bash, and the payload's portable Git was deleted with the payload;
#   - the bundle: `config.ts` resolves its scripts under `<bundleRoot>\deployackup` and its CLI under `<bundleRoot>\dist` once installed, so the
#     `deployackup` scripts are copied beside the program in `Hostpp`;
#   - the key: without an `age` recipient no backup can be encrypted, so the pair is generated onto the clinic's media when the setup was given one.

if (-not $NoBackupService) {
  Say ''
  Say '10/10  the backup service'
  $deploySource = Join-Path $PayloadRoot 'deploy'
  $deployTarget = Join-Path (Join-Path $InstallRoot 'Host') 'app\deploy'
  $gitSource = Join-Path $PayloadRoot 'git'
  $gitTarget = Join-Path (Join-Path $InstallRoot 'Host') 'git'
  foreach ($tree in @(
      @{ From = $gitSource; To = $gitTarget; What = 'the shell the backup scripts run in' },
      @{ From = (Join-Path $deploySource 'backup'); To = (Join-Path $deployTarget 'backup'); What = 'the backup scripts' },
      # #1187: and the scripts the *restore* and the *update* run. `server/src/recovery/restore.ts` looks for `schema-step.ps1` at
      # `<appDir>\deploy\windows\native\schema-step.ps1` before anywhere else, and the update's phases look for `schema.ps1`, `instance-acl.ps1` and
      # `service-account.ps1` under the same folder. This step copied `deploy\backup` and nothing else of `deploy\`, so on an installed machine both
      # lookups found nothing and fell back to the payload - and the restore has no payload to fall back to. A Windows run on 2027-01-01 restored a
      # pre-update backup and refused it with `schema-step-missing`: the backup's data was put back only because the restore rolled itself back. The
      # whole tree travels, at the relative path every one of those lookups already names, so an installation carries the same scripts the payload does.
      @{ From = (Join-Path $deploySource 'windows'); To = (Join-Path $deployTarget 'windows'); What = 'the schema step and the scripts the update and the restore run' })) {
    if (-not (Test-Path -LiteralPath $tree.From)) {
      Say ('  ' + $tree.What + ' is not in the payload: ' + $tree.From)
      Say '  This is a fault in the payload, not in this machine. Nothing else was changed.'
      Stop-SetupLog
      exit 11
    }
    New-Item -ItemType Directory -Path $tree.To -Force | Out-Null
    # A mirror, so an upgrade leaves one copy of the scripts rather than the previous version's beside them.
    $copied = & robocopy $tree.From $tree.To /MIR /NFL /NDL /NJH /NJS /NP /R:1 /W:1 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ge 8) {
      Say ('  ' + $tree.What + ' could not be copied to ' + $tree.To + ': robocopy exited ' + $LASTEXITCODE)
      foreach ($line in $copied) { Say ('    ' + $line) }
      Stop-SetupLog
      exit 11
    }
    Say ('    ' + $tree.What + ' -> ' + $tree.To)
  }

  # And what the copy is for, read back rather than assumed: the restore looks for the schema step *in the installation* first, and it has no payload to
  # fall back to, so a mirror that copied nothing useful would be the same refusal with a green line above it. Two files, by the names the code that
  # looks for them uses.
  foreach ($needed in @('windows\native\schema-step.ps1', 'windows\native\schema.ps1')) {
    $landed = Join-Path $deployTarget $needed
    if (-not (Test-Path -LiteralPath $landed)) {
      Say ('  the installation did not receive ' + $needed + ': ' + $landed + ' is not there')
      Say '  The restore runs the schema step from the installation, and this one cannot find it. Nothing else was changed.'
      Stop-SetupLog
      exit 11
    }
  }
  Say ('    the installation''s own scripts: ' + (Join-Path $deployTarget 'windows\native') + ' (the restore''s schema step among them)')

  # An upgrade keeps the key it already has. `create-backup-key.ps1` refuses to replace one - it is the only copy that opens the clinic's existing
  # backups - so running it again on every setup would fail an upgrade that had nothing wrong with it. The recipient in `.env` and the key file it
  # names are the two facts that mean "this installation already has its key".
  $existingRecipient = ''
  $existingKeyFile = ''
  $envPath = Join-Path (Join-Path $DataRoot 'Configuration') '.env'
  if (Test-Path -LiteralPath $envPath) {
    foreach ($line in [System.IO.File]::ReadAllLines($envPath)) {
      if ($line -match '^BACKUP_AGE_RECIPIENT=(.*)$') { $existingRecipient = $Matches[1].Trim() }
      if ($line -match '^RECOVERY_KEY_FILE=(.*)$') { $existingKeyFile = $Matches[1].Trim() }
    }
  }
  # The two facts recorded in `.env`, and nothing about whether the media answers right now: a clinic that boots without its USB stick plugged in must
  # still be able to upgrade and encrypt backups using the public recipient. Testing the private key file instead failed the upgrade at exit 12, and the
  # page's both-or-neither rule leaves no way to work around it.
  $keyAlreadyInstalled = ($existingRecipient -like 'age1*') -and ($existingKeyFile -ne '')
  if ($keyAlreadyInstalled) {
    Say ('  this installation already has its key: ' + $existingKeyFile + ' (recipient ' + $existingRecipient + ')')
    if (Test-Path -LiteralPath $existingKeyFile) {
      Say '  the media is in the machine; nothing was generated and the key was not touched'
    }
    else {
      Say '  the key media is not in the machine. Backups still encrypt with the configured public recipient; restore and rehearsal need the private key on the media.'
    }
  }
  elseif ($backupKeyValue -ne '') {
    Say '  the clinic''s key media: ' + $backupKeyValue
    $keyArguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PayloadRoot 'deploy\windows\setup\create-backup-key.ps1'),
      '-KeyDir', $backupKeyValue, '-InstallRoot', $InstallRoot, '-DataRoot', $DataRoot, '-TargetDir', $backupTargetValue)
    $keyStep = & powershell @keyArguments 2>&1 | ForEach-Object { "$_" }
    $keyCode = $LASTEXITCODE
    foreach ($line in $keyStep) { Say ('    ' + $line) }
    if ($keyCode -ne 0) {
      Say ''
      Say ('FAILED at the key step (' + $keyCode + '): the backups have no recipient, so they would have nothing to encrypt to.')
      Say ('  setup log: ' + $setupLog)
      Stop-SetupLog
      exit 12
    }
  }
  else {
    Say '  no key media was given: the service is installed and makes no backups until an age recipient is in the .env'
  }

  $recoveryArguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PayloadRoot 'deploy\windows\recovery\install-recovery-service.ps1'),
    '-RepoRoot', $PayloadRoot, '-InstallRoot', $InstallRoot, '-DataRoot', $DataRoot,
    '-BundleRoot', (Join-Path (Join-Path $InstallRoot 'Host') 'app'),
    '-WinSwPath', (Join-Path $PayloadRoot 'bin\WinSW.exe'),
    '-NodeExe', (Join-Path (Join-Path $InstallRoot 'Host') 'node\node.exe'),
    '-BashExe', (Join-Path $gitTarget 'usr\bin\bash.exe'))
  # Only an answer reaches the recovery installer as a destination (#1142). `$backupTargetValue` is also what an update adopts from the installation it
  # replaces, and passing an adopted one made a run that answered nothing rewrite `BACKUP_TARGET_SAME_DEVICE` to empty - so the next backup refused with
  # "mount the backup disk and run again" and `backing_up` stopped the apply. Passing it only when it was given leaves the recovery installer's guard
  # meaning what its comment says: it is entered by a choice, never by a recollection.
  if ((Test-BackupAnswerGiven -BackupTarget $BackupTarget -BackupTargetFile $BackupTargetFile) -and $backupTargetValue -ne '') {
    $recoveryArguments += @('-TargetDir', $backupTargetValue)
  }
  if ($BackupTargetSameDevice) { $recoveryArguments += @('-TargetSameDevice') }
  # Windows PowerShell treats native stderr as an error record. With Stop it can end this pipeline before the transcript
  # prints the child's output and before the wrapper reports the service-step exit. Capture both streams before checking the code.
  $previousErrorAction = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $recovery = & powershell @recoveryArguments 2>&1 | ForEach-Object { "$_" }
    $recoveryCode = $LASTEXITCODE
  }
  finally { $ErrorActionPreference = $previousErrorAction }
  foreach ($line in $recovery) { Say ('    ' + $line) }
  if ($recoveryCode -ne 0) {
    Say ''
    Say ('FAILED at the backup service (' + $recoveryCode + '): clinic-recovery is the service that runs the backups, and it is not running.')
    Say ('  setup log: ' + $setupLog)
    Stop-SetupLog
    exit 11
  }
  Say '    clinic-recovery: installed, and the clinic''s backups are its own from here'
}

# 11 - the settings the services load, and the clinic that has to be seen to have loaded them
#
# 079. The ninth step starts `clinic-api` and `clinic-worker` as `node --env-file=<DataRoot>\Configuration\.env`, and Node reads that file once, at
# process start. Two things this installation needs are written after that start: the gateway's root (`LOCAL_CA_ROOT`, step 3 now, and the certificate
# itself when the gateway first runs) and the recovery service's three paths, written by step 10 above. A clinic whose API has never re-read the file
# therefore serves, signs in, refuses to pair a second machine with "no root certificate", and reports that no backup service is installed - on a
# machine where the certificate and the service are both there, and with every file and service check the installation makes agreeing that all is well.
# That is the half-ready clinic this step exists to make impossible: the restart is what puts the settings into the running processes, and the check is
# what makes that a fact rather than an intention. A clinic that does not come back, or one that is still older than its settings, stops the setup here.
if (-not $NoStart) {
  Say ''
  Say '11/11  the settings the services load'
  foreach ($name in @('clinic-api', 'clinic-worker')) {
    $service = Get-Service -Name $name -ErrorAction SilentlyContinue
    if ($null -eq $service) {
      Say ('  FAILED: the service ' + $name + ' is not registered on this machine, so the clinic cannot serve the settings it was just given.')
      Stop-SetupLog
      exit 15
    }
    try {
      Restart-Service -Name $name -Force -ErrorAction Stop
      (Get-Service -Name $name).WaitForStatus('Running', [TimeSpan]::FromSeconds(120))
      Say ('    ' + $name + ': restarted, so it is running the settings this installation wrote')
    }
    catch {
      Say ('  FAILED: the service ' + $name + ' did not restart: ' + $_.Exception.Message)
      Stop-SetupLog
      exit 15
    }
  }
  # The port the API listens on, read from the settings it just loaded rather than assumed: a second installation on the same machine is a different
  # port, and a check that guessed 3000 would ask somebody else's clinic.
  $apiPort = ''
  foreach ($line in [System.IO.File]::ReadAllLines((Join-Path (Join-Path $DataRoot 'Configuration') '.env'))) {
    if ($line -match '^PORT=(.*)$') { $apiPort = $Matches[1].Trim(); break }
  }
  if ($apiPort -eq '') {
    Say '  FAILED: the installation''s settings carry no PORT, so the clinic that was just restarted cannot be asked anything.'
    Stop-SetupLog
    exit 15
  }
  $liveCheck = Join-Path $PayloadRoot 'deploy\windows\setup\assert-live-settings.ps1'
  if (-not (Test-Path -LiteralPath $liveCheck)) {
    Say ('  FAILED: the check that the clinic loaded its settings is not in the payload: ' + $liveCheck)
    Stop-SetupLog
    exit 15
  }
  $liveArguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $liveCheck,
    '-EnvFile', (Join-Path (Join-Path $DataRoot 'Configuration') '.env'),
    # One string with a comma in it, because that is what `-File` hands a script: PowerShell does not build an array after `-File`, and the check
    # splits it back into names. Passing `-Services clinic-api -Services clinic-worker` would bind the second over the first.
    '-Services', 'clinic-api,clinic-worker',
    '-ReadyUrl', ('http://127.0.0.1:' + $apiPort + '/health/ready'),
    '-TimeoutSeconds', '180')
  $previousErrorAction = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $live = & powershell @liveArguments 2>&1 | ForEach-Object { "$_" }
    $liveCode = $LASTEXITCODE
  }
  finally { $ErrorActionPreference = $previousErrorAction }
  foreach ($line in $live) { Say ('    ' + $line) }
  if ($liveCode -ne 0) {
    Say ''
    Say 'FAILED: the clinic is running settings older than the installation, so it cannot pair a machine and does not know about its backups.'
    Say '  The clinic answers and signs in; what it cannot do is register another machine or take a backup, and the setup stops here rather than leaving it that way.'
    Say ('  setup log: ' + $setupLog)
    Stop-SetupLog
    exit 15
  }
}
# Not an `else`: the same statement, written so a reader of this file never has to know how PowerShell treats a newline before `else`.
if ($NoStart) {
  Say ''
  Say '11/11  the settings the services load: not checked (-NoStart)'
  Say '    this run registered the services and left them stopped, so there is no running clinic to ask. The run that starts them is the one'
  Say '    that proves the clinic can pair a machine and see its backup service; this one does not claim it.'
}

Say ''
Say ('the clinic is at ' + $ClinicAddress + ' on this machine.')
Say ('the payload in ' + $PayloadRoot + ' is no longer needed: the program and its runtime are in ' + $InstallRoot + ', and the services run from there.')
Say ('  setup log: ' + $setupLog)
Stop-SetupLog
exit 0
