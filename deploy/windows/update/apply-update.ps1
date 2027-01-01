#Requires -Version 5.1
<#
.SYNOPSIS
  The platform half of `kelancare-update apply`: one phase per invocation, and nothing else.

.DESCRIPTION
  079 (WP-06 slice 2, T030). `server/src/cli/update/apply.ts` owns the order and the journal: it writes the phase into the journal *before* it runs,
  and a phase that answers non-zero stops the apply there, with the phase named. This file is what runs the phase. It is called once per phase, by
  `kelancare-update apply --driver <this file>`:

    powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File apply-update.ps1 <phase> -Package <package directory>

  Six phases, one thing each:

    backing_up  a backup of this machine, taken while the clinic is still answering, through `clinic-recovery once` - the recovery service's own
                backup, not a second implementation of one
    stopping    the fence: `kelancare-update fence`, which is `windowsWriters` from `server/src/recovery/writers.ts` - the answer the restore
                already relies on, so "is this clinic stopped" has one meaning on this machine
    replacing   the package's own installer, silently, with `/SKIPSCHEMA` and `/NOSTART`: the files and the service definitions are replaced, and
                the schema and the starts are left to the phases that follow
    migrating   the five commands in `deploy/windows/native/schema.ps1` - the same order the installer runs, in the phase the journal names first
    starting    the clinic's services, started and waited for, and the account each writer's process is actually running as
    ready       the installed version the configuration now reports, and /health/ready through the clinic's own address

  Exit codes: 0 the phase did its job; 1 the phase failed, and the line it printed says what it found; 2 the driver was called wrongly, which is a
  defect in the caller rather than in the machine. Nothing here decides whether an update may be applied - the gate did that. The journal's owner is
  `apply.ts`, and the one line this file writes is its own phase's `done`, immediately before it exits: the phase that finished is recorded by the
  process that finished it, because the process that would have written the line after it is the one that can be gone (#1096).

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
  powershell -NoProfile -ExecutionPolicy Bypass -File apply-update.ps1 migrating -Package C:\ProgramData\Kelancare\Updates\0.3.0
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)][string]$Phase = '',
  # `kelancare-update apply` passes this as `-Package <dir>`, which is a parameter PowerShell binds by name and nothing else reads. The CLI's own
  # flags are spelled `--package`; the driver's are not, because a double-dash token's meaning is the host parser's business and this file cannot
  # check that here.
  [string]$Package = '',
  [string]$InstallRoot = 'C:\Program Files\Kelancare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [int]$TimeoutSeconds = 300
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

# The certificate the gateway serves, trusted by this machine (#1096). The update's own install could not do this: the uninstaller it runs removes the
# root this product installed, and the installer's trust step fetches the root from the clinic over HTTPS - which the fence holds down for the whole of
# `replacing`. So on `9b268af9` the machine ended up trusting nothing while the gateway served a new authority, and `ready` asked a certificate it did
# not trust to answer 101 times. The step now runs here, in `ready`, before the poll, and it reads the root from the gateway's own storage: a trust step
# that asks the endpoint to vouch for itself is circular, and it is the reason the installer's version cannot work while the clinic is stopped.
#
# The decision is a function of three values and nothing else, so it can be executed without a store: what the gateway's storage holds, what the record
# says this product installed, and what the store already trusts.
function Get-ClinicTrustPlan {
  param([string]$ServedThumbprint, [string]$RecordedThumbprint, [string[]]$TrustedThumbprints = @())
  $served = ([string]$ServedThumbprint).ToUpperInvariant()
  $recorded = ([string]$RecordedThumbprint).ToUpperInvariant()
  $trusted = @($TrustedThumbprints | ForEach-Object { ([string]$_).ToUpperInvariant() })
  if ($served -eq '') {
    return [pscustomobject]@{ ok = $false; add = $false; remove = @(); write = $false; reason = 'the gateway storage holds no root certificate' }
  }
  $add = -not ($trusted -contains $served)
  # One authority, never two: the record names the one this product installed, and a record naming a different root that the store still holds is a
  # machine that would go on trusting a clinic that no longer exists. The same rule as the installer's, applied to the root the gateway serves now.
  $remove = @()
  if ($recorded -ne '' -and $recorded -ne $served -and ($trusted -contains $recorded)) { $remove = @($recorded) }
  $write = $recorded -ne $served
  $reason = if ($add) { "the root the gateway serves was not in this machine's store" }
    elseif ($remove.Count -gt 0) { 'the root the gateway serves is in the store, and the record named an authority it no longer serves' }
    elseif ($write) { 'the root the gateway serves is in the store, and the record did not name it' }
    else { 'the root the gateway serves is in the store and the record names it' }
  return [pscustomobject]@{ ok = $true; add = $add; remove = $remove; write = $write; reason = $reason }
}

# The side of it that touches the machine: read the root, plan, then do only what the plan says, and read the store back before saying it worked.
function Confirm-ClinicTrust {
  param([string]$Address, [string]$RootFile, [string]$MarkerFile)
  if (-not (Test-Path -LiteralPath $RootFile)) {
    Stop-Phase ('the gateway holds no root certificate at ' + $RootFile + ', so this machine has nothing to trust for ' + $Address)
  }
  $served = ''
  try { $served = [string](New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($RootFile)).Thumbprint }
  catch { Stop-Phase ('the root at ' + $RootFile + ' could not be read: ' + $_.Exception.Message) }
  $recorded = ''
  if (Test-Path -LiteralPath $MarkerFile) {
    try { $recorded = [string](Get-Content -LiteralPath $MarkerFile -Raw | ConvertFrom-Json).thumbprint } catch { $recorded = '' }
  }
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')
  $plan = $null
  try {
    $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
    $trusted = @($store.Certificates | ForEach-Object { [string]$_.Thumbprint })
    $plan = Get-ClinicTrustPlan -ServedThumbprint $served -RecordedThumbprint $recorded -TrustedThumbprints $trusted
    if (-not $plan.ok) { Stop-Phase $plan.reason }
    foreach ($old in @($plan.remove)) {
      foreach ($certificate in @($store.Certificates | Where-Object { [string]$_.Thumbprint -eq $old })) { $store.Remove($certificate) }
      Say ('  removed ' + $old + ': the record named it, and the gateway does not serve it')
    }
    if ($plan.add) {
      $store.Add((New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($RootFile)))
      Say ('  added ' + $served + ' to LocalMachine\Root')
    }
    # Read back, because "it was added" is a claim and the store is the fact - the same rule this week has applied to every other step.
    if (@($store.Certificates | Where-Object { [string]$_.Thumbprint -eq $served }).Count -eq 0) {
      Stop-Phase ('the root ' + $served + ' was added to LocalMachine\Root and the store does not hold it')
    }
  } finally { $store.Close() }
  if ($plan.write) {
    $directory = Split-Path -Parent $MarkerFile
    if (-not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
    $record = [pscustomobject]@{ thumbprint = $served; address = $Address; trusted_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
    [System.IO.File]::WriteAllText($MarkerFile, ($record | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
    Say ('  recorded ' + $served + ' for ' + $Address + ' in ' + $MarkerFile)
  }
  Say ('OK  the certificate the gateway serves (' + $served + ') is trusted by this machine: ' + $plan.reason)
}

# The phase this process ran, recorded as done by the process that ran it, before it exits.
#
# The journal's owner is `apply.ts`: it writes `started` before it invokes this file and `done` after this file answers. That is one writer with one rule,
# and it is right up to the moment the owner is the thing that dies - which is what #1096 measured: `replacing` printed its own success line, the CLI
# process was gone before it could write the line after it, and a phase that had finished read as a phase that never finished. So the last step of a
# successful phase is this one: the same entry, written by the only process that knows the phase is over.
#
# It reconciles rather than competes: the caller re-reads the journal after this file exits and does not write a second `done` for the same phase.
function Complete-Phase {
  # `-Note` carries the one thing the journal cannot infer: what this phase handed to whom. The handover writes it here (#1096), and the CLI reads it to
  # decide whether the phases after `replacing` are its own to run.
  param([string]$Note = '')
  $file = $journalFile
  if (-not (Test-Path -LiteralPath $file)) { return }
  try {
    $journal = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    $entries = @($journal.entries)
    if ($entries.Count -eq 0) { return }
    $last = $entries[$entries.Count - 1]
    # Only the phase this process ran, and only while it is still open: anything else is somebody else's record.
    if ([string]$last.phase -ne $Phase -or [string]$last.state -ne 'started') { return }
    $entry = [ordered]@{
      phase = $Phase
      state = 'done'
      at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
      exit_code = 0
    }
    if ($Note -ne '') { $entry['note'] = $Note }
    $entries[$entries.Count - 1] = [pscustomobject]$entry
    $journal.entries = $entries
    # The same shape the owner writes: a temporary file in the same folder, then a rename, so a reader sees the old journal or the new one.
    $temporary = $file + '.tmp'
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($temporary, (($journal | ConvertTo-Json -Depth 6) + "`n"), $encoding)
    Move-Item -LiteralPath $temporary -Destination $file -Force
  } catch {
    # Not a failed phase: the work is done, and the caller records it if this could not. Said out loud so the journal's shape is never a surprise.
    Say ('note: ' + $Phase + ' finished but the journal could not be marked done (' + $_.Exception.Message + '); the caller records it instead')
  }
}

# The note on a `done` entry this phase already recorded, rewritten. Only the handover needs it, and for one reason: the entry has to exist before the
# successor starts - the successor's own precondition is that the journal says `replacing` finished - and what the successor did is only known afterwards.
function Set-PhaseNote {
  param([string]$Note = '')
  if (-not (Test-Path -LiteralPath $journalFile)) { return }
  try {
    $journal = Get-Content -LiteralPath $journalFile -Raw | ConvertFrom-Json
    $entries = @($journal.entries)
    if ($entries.Count -eq 0) { return }
    $last = $entries[$entries.Count - 1]
    # Only this phase's own entry, and only once it is finished: anything else is somebody else's record.
    if ([string]$last.phase -ne $Phase -or [string]$last.state -ne 'done') { return }
    $entry = [ordered]@{
      phase = $Phase
      state = 'done'
      at = [string]$last.at
      exit_code = 0
    }
    if ($Note -ne '') { $entry['note'] = $Note }
    $entries[$entries.Count - 1] = [pscustomobject]$entry
    $journal.entries = $entries
    $temporary = $journalFile + '.tmp'
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($temporary, (($journal | ConvertTo-Json -Depth 6) + "`n"), $encoding)
    Move-Item -LiteralPath $temporary -Destination $journalFile -Force
  } catch {
    Say ('note: ' + $Phase + ' could not rewrite its own note (' + $_.Exception.Message + ')')
  }
}

$packageDir = $Package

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

# The journal this apply writes, and the successor to start once the program has been replaced (#1096). Both arrive in the environment rather than as
# parameters, and that is not a shortcut: the driver that runs `replacing` is the *installed* program's, so a parameter this file grew would be a binding
# error on every machine updating from a version that predates it, while an environment variable an older driver ignores is simply a driver that does not
# hand over - which the CLI already answers for by carrying on in its own process.
$journalFile = [string]$env:KELANCARE_APPLY_JOURNAL
if ($journalFile -eq '') { $journalFile = Join-Path $DataRoot 'apply-journal.json' }
$ContinueTask = [string]$env:KELANCARE_CONTINUE_TASK
# What this phase did that the journal's own fields cannot say. Written by `Complete-Phase` into the `done` entry it records.
$PhaseNote = ''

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
    # Captured rather than left to the console, so the phase can tell two different facts apart: a backup that ran and failed, and a machine that was
    # never given a backup destination - which the setup permits, and which answers `not-configured` without running anything. Both stop the update, and
    # "the backup exited 1" is a sentence about a backup that did not happen. stdout only: a native command's stderr is an error record under `Stop`.
    # `--bundle-root` is stated here even though the program can find it: a caller that relies on a default it never says is how the program's
    # default was wrong for a whole release - the scheduled backup and the proof both pass the root, so nothing exercised it until an update ran
    # on a real installation and looked for `deploy\backup\backup.sh` one folder too high.
    $backupOutput = @(& $nodeExe $recovery 'once' '--bundle-root' $appDir '--env-file' $envFile '--data-root' $DataRoot '--install-root' $InstallRoot)
    $code = $LASTEXITCODE
    foreach ($line in $backupOutput) { Say ([string]$line) }
    if ($code -ne 0) {
      if ((@($backupOutput) -join "`n") -match 'not-configured') {
        Stop-Phase 'this installation has no backup destination, so it will not be stopped and replaced without one: set a destination from the clinic''s screen (Clinic Data, Backup service) and run the update again'
      }
      Stop-Phase ('the backup exited ' + $code + ', so nothing was stopped and nothing was replaced')
    }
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

    # And the backup service, which is not one of the fence's writers and cannot be: the restore runs *inside* `clinic-recovery` and calls that same
    # fence, so a list that named it would have the restore stop the process doing the restore. But its program is `Host\app\dist\cli\clinic-recovery.js`,
    # the tree the next phase replaces - so it is the one service the update used to leave running across the replacement, and the run that found this
    # shows what that costs. The installer's uninstaller stopped it; the failure actions on its own service object started it again against a program
    # that was no longer there (`Cannot find module 'C:\Program Files\KelanCare\Host\app\dist\cli\clinic-recovery.js'` in its error log); it stayed
    # dead from the last line it wrote before the replacement until `install-host.ps1` step 10 re-registered it five minutes later. A clinic with no
    # backup service for the length of every update, and a stopped one for good if the install had failed inside that window.
    #
    # Stopped here, before anything is removed, and started again by the `starting` phase, which is where every other service's state is restored.
    $recoveryService = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
    if ($null -eq $recoveryService) {
      Say 'OK  stopping: this machine has no clinic-recovery service, so there is none to stop'
    }
    else {
      if ($recoveryService.Status -ne 'Stopped') {
        & sc.exe stop clinic-recovery | ForEach-Object { Say ('    ' + [string]$_) }
        for ($waited = 0; $waited -lt 60; $waited++) {
          Start-Sleep -Seconds 1
          $recoveryService = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
          if ($recoveryService -eq $null -or $recoveryService.Status -eq 'Stopped') { break }
        }
        if ($recoveryService -ne $null -and $recoveryService.Status -ne 'Stopped') {
          Stop-Phase ('the backup service clinic-recovery is ' + $recoveryService.Status + ' after 60 seconds, and the next phase replaces the program it runs: stop it and run the update again')
        }
      }
      Say 'OK  stopping: clinic-recovery is stopped, so the program it runs is not replaced under a running process'
    }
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
    # `/SKIPSCHEMA` and `/NOSTART`: the schema and the starts are the next two phases, in the order the journal names them. Without `/NOSTART` the
    # setup would start the clinic again right after the fence stopped it, and the migration would run against a clinic that is answering.
    # The handover (#1096): the successor is started **here**, before the installer runs, and not after it.
    #
    # This is the whole point of the change. Starting it after the installer finished meant the start was issued by the process the installer ends, and the
    # lane measured what that costs: the journal stopped at `replacing/started`, every service was stopped, no continuation process existed, and the update
    # had nobody left to continue it. A successor that is already running when the installer starts does not care who ends what. It waits for the condition
    # the installer itself satisfies - the installation record reporting this package's version - and then records `replacing/done` and runs the rest.
    #
    # Nothing is started when the task cannot be started at all: the phase fails before the program is replaced, which is the only moment a failure is cheap.
    if ($ContinueTask -ne '') {
      Say ('starting the continuation ' + $ContinueTask + ' before the installer runs, because the process that runs the installer is the one being replaced')
      & schtasks /run /tn $ContinueTask | ForEach-Object { Say ([string]$_) }
      if ($LASTEXITCODE -ne 0) {
        $PhaseNote = 'the continuation task ' + $ContinueTask + ' could not be started, so nothing was replaced and the phases after replacing have not run: start it with "schtasks /run /tn ' + $ContinueTask + '", or run "kelancare-update apply --continue"'
        Say ('FAILED  replacing: ' + $PhaseNote)
        Stop-Phase $PhaseNote
      }
    }
    # `/D=` last and unquoted: NSIS reads the rest of the command line after it, and a quoted path with spaces is the documented way to make it fail.
    $arguments = '/S /SKIPSCHEMA /NOSTART /D=' + $InstallRoot
    $process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru
    if ($process.ExitCode -ne 0) {
      # The successor is already running and waiting. Removing the task does not stop the process that is already in the gate, and it must not: the gate
      # watches the journal too, sees the failure this line is about to write, and leaves the CLI to refuse. The task goes so it cannot fire again.
      if ($ContinueTask -ne '') { & schtasks /delete /tn $ContinueTask /f 2>&1 | Out-Null }
      Stop-Phase ('the installer exited ' + $process.ExitCode + ' while replacing the program, so the files are not the ones this package carries')
    }
    # The setup reports its own failures in a box and finishes rather than aborting, so its exit code is not the answer on its own: the version record
    # the configuration now reports is. A record that still names the old version is an installation that did not replace itself.
    $record = Join-Path $configurationDir 'installation.json'
    if (-not (Test-Path -LiteralPath $record)) { Stop-Phase ('the installation left no version record at ' + $record + ', so what it installed cannot be established') }
    $installed = [string](Get-Content -LiteralPath $record -Raw | ConvertFrom-Json).version
    if ($installed -ne $packageVersion) {
      if ($ContinueTask -ne '') { & schtasks /delete /tn $ContinueTask /f 2>&1 | Out-Null }
      Stop-Phase ('the installation reports version ' + $installed + ' and the package is ' + $packageVersion + ', so the replacement did not land')
    }
    # The handover (#1096). The phases after this one must not run in the process that replaced the program - that process is terminated at the moment the
    # installer's run ends, measured three times with the image, the folder and the ancestor relationship each eliminated.
    #
    # The successor is the writer of `replacing/done` now, not this file. It was started above, it waited for the version this file has just confirmed, and
    # it records the phase with a note naming itself before it runs anything. So what this file does is wait for that record and report it: writing the
    # entry here as well would be two writers for one transition, and a journal with two answers about the same phase is a record nobody can read.
    if ($ContinueTask -ne '') {
      # Proof rather than a claim. A task that was asked to run is not a task that did, so the handover is measured by what the successor wrote. The window
      # is generous because the successor has to see the new version record and start the program the replacement put there.
      $handoverStarted = Get-Date
      $handoverDeadline = $handoverStarted.AddSeconds(120)
      $handoverEntry = ''
      $handoverNote = ''
      while ((Get-Date) -lt $handoverDeadline) {
        Start-Sleep -Milliseconds 500
        if (-not (Test-Path -LiteralPath $journalFile)) { continue }
        try { $state = Get-Content -LiteralPath $journalFile -Raw | ConvertFrom-Json } catch { continue }
        $written = @($state.entries)
        if ($written.Count -eq 0) { continue }
        $latest = $written[$written.Count - 1]
        if ([string]$latest.phase -ne $Phase) {
          $handoverEntry = [string]$latest.phase + '/' + [string]$latest.state
          if ($null -ne $latest.PSObject.Properties['note']) { $handoverNote = [string]$latest.note }
          break
        }
      }
      if ($handoverEntry -eq '') {
        $PhaseNote = 'the continuation task ' + $ContinueTask + ' was started before the installer and recorded nothing in the journal within 120s of the installation reporting ' + $installed + ', so the phases after replacing are not running: read ' + (Join-Path (Split-Path -Parent $journalFile) 'apply-continue.log') + ', then run "kelancare-update apply --continue"'
        Say ('FAILED  replacing: ' + $PhaseNote)
        Set-PhaseNote -Note $PhaseNote
        exit 7
      }
      if ($handoverEntry -eq ([string]$Phase + '/failed')) {
        Say ('FAILED  replacing: ' + $handoverNote)
        Set-PhaseNote -Note $handoverNote
        exit 7
      }
      Say ('OK  the handover: ' + $handoverNote + ' (' + $handoverEntry + ' ' + [math]::Round(((Get-Date) - $handoverStarted).TotalSeconds, 1) + 's after the installation reported ' + $installed + ')')
    }
    Say ('OK  replacing: the program is ' + $installed + ', the services are registered and stopped, and the schema was left to the next phase')
  }

  'migrating' {
    # The same five commands the installer's step 7 runs, from the one file that owns their order. The installed copy is preferred: it came in with the
    # program that was just replaced, so the order is the new version's. The journal already says `migrating/started` before this file is even started,
    # which is why nothing here has to announce the phase - and why a machine that dies between the dot-source and the first command is still recorded
    # as being in `migrating` rather than as having finished `replacing`.
    $schema = Join-Path $appDir 'deploy\windows\native\schema.ps1'
    if (-not (Test-Path -LiteralPath $schema)) {
      $schema = Join-Path $PSScriptRoot '..\native\schema.ps1'
      Say ('note: the installation carries no schema step of its own; using ' + $schema)
    }
    if (-not (Test-Path -LiteralPath $schema)) { Stop-Phase ('there is no schema step to run: neither the installation nor ' + $PSScriptRoot + ' carries schema.ps1') }
    . $schema
    # The callback writes to the host and not to the pipeline. `Invoke-ClinicSchema` answers with an object, so a callback that used `Say` (which is
    # `Write-Output`, because `verify-update.ps1` captures this file's stdout) put its own lines into `$result`: the answer then arrived as an array and the
    # failure branch read a `Code` the first element does not have - "The property 'Code' cannot be found on this object", which is what this phase did the
    # first time it ever ran, in the lane. The installer's caller uses `Write-Host` for the same reason, and the lines still reach this file's stdout.
    # The installation's `.env`, because these five commands read the environment and not a file: the roles are created as the database owner from
    # `DATABASE_MIGRATION_URL`, and Prisma connects with `DATABASE_URL`. The first half inherits nothing from a setup and the second half runs from a
    # scheduled task, whose environment is the machine's - the lane's first `migrating` run failed there, with `roles failed with exit 1:
    # DATABASE_MIGRATION_URL (or --url) is required`.
    $result = Invoke-ClinicSchema -NodeExe $nodeExe -AppDir $appDir -EnvFile (Join-Path $configurationDir '.env') -OnLine { param($line) Write-Host $line }
    # And the answer is read as an answer: a shape this phase cannot read is named here, rather than surfacing as a missing property inside the failure path
    # of the thing that was supposed to report the failure.
    if (-not ($result -is [System.Management.Automation.PSCustomObject])) {
      Stop-Phase ('the schema step answered with something that is not an answer (' + (@($result) -join ' | ') + '), so this phase cannot say what it did')
    }
    if (-not $result.Ok) {
      Stop-Phase ($result.Failed + ' failed with exit ' + $result.Code + ': ' + $result.Detail)
    }
    foreach ($warning in $result.Warnings) { Say ('WARNING  migrating: ' + $warning) }
    Say 'OK  migrating: the roles, the migrations, the queue schema and the stock placement are done'
  }

  'starting' {
    # The instance's directories, given the installation's own answer for who may read them (#1138). An installation built before the keys grant
    # existed keeps an identity key its own recovery service cannot read, and a restore of its own backup then refuses to prove which machine it came
    # from - a failure the clinic only meets on the day it needs the backup. The repair is the same definition the installer applies, so this is not a
    # second opinion; it runs here because this phase is elevated and every service account exists by the time an update is applied. It is idempotent:
    # it writes the set and reads it back, so a machine that is already correct is left exactly as it is.
    $aclHelper = Join-Path $appDir 'deploy\windows\native\instance-acl.ps1'
    if (-not (Test-Path -LiteralPath $aclHelper)) { $aclHelper = Join-Path $PSScriptRoot '..\native\instance-acl.ps1' }
    if (-not (Test-Path -LiteralPath $aclHelper)) { Stop-Phase ('there is no instance-acl.ps1 to repair the instance directories with: neither the installation nor ' + $PSScriptRoot + ' carries it') }
    . $aclHelper
    $instanceRoot = Join-Path $env:ProgramData 'Kelancare'
    # The callback writes to the host, not to the pipeline, for the reason the schema phase above records: `Say` is `Write-Output`, so a callback built
    # on it puts the repair's own lines into the function's return value - and `$null =` then threw them away. The log of job 163473619480 shows what
    # that looked like: every directory the repair writes was reported by the function and not one of those lines reached the log. The lines are kept as
    # well, because the sentence below has to say what the repair reported rather than what the change was for.
    $repairLines = New-Object System.Collections.Generic.List[string]
    try {
      $null = Repair-ServicePermissions -DataRoot $instanceRoot -InstallerAccount '' -Say {
        param($text)
        $repairLines.Add($text)
        Write-Host ('    ' + $text)
      }
    }
    catch { Stop-Phase ('the instance directories could not be repaired: ' + $_.Exception.Message) }
    # What the repair reported, not what this file hoped for. On a machine that has not minted, or one whose recovery service is not registered, the
    # helper reports a skip for the key file - and a sentence that said "keys included" would be the one line an operator trusted and the one line that
    # was wrong.
    $keyLines = @($repairLines | Where-Object { $_ -match 'identity\.key' })
    if ($keyLines.Count -gt 0) {
      Say ('OK  the instance directories were repaired to the installation''s own set, the identity key file among them: ' + ($keyLines -join '; '))
    }
    else {
      Say ('OK  the instance directories were repaired to the installation''s own set; the identity key file was not among what the repair reported (' + $repairLines.Count + ' lines), so this machine has no minted key or no recovery service for it')
    }

    # The database first, because everything else needs it, then the three writers the fence stopped.
    $services = @('kelancare-postgres', 'clinic-api', 'clinic-worker', 'clinic-gateway')
    # The three the fence stopped, and the three whose definitions name a virtual account. `kelancare-postgres` is not one of them: its account is the
    # database's own, written by the PostgreSQL installer, so holding it to `NT SERVICE\kelancare-postgres` would fail every machine.
    $writers = @('clinic-api', 'clinic-worker', 'clinic-gateway')
    # The account a started service is actually running as, and the comparison against the virtual account it is defined for: the same file the
    # installation's step 8 reads it from (#1070). An update replaces the service definitions and then starts them, which is exactly when the account a
    # service runs under can differ from the one written for it. The installed copy is preferred: it came in with the program just replaced.
    $accountHelper = Join-Path $appDir 'deploy\windows\setup\service-account.ps1'
    if (-not (Test-Path -LiteralPath $accountHelper)) {
      $accountHelper = Join-Path $PSScriptRoot '..\setup\service-account.ps1'
      Say ('note: the installation carries no service-account.ps1 of its own; using ' + $accountHelper)
    }
    if (-not (Test-Path -LiteralPath $accountHelper)) { Stop-Phase ('there is no way to read back the account a service runs as: neither the installation nor ' + $PSScriptRoot + ' carries service-account.ps1') }
    . $accountHelper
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
      # And who it is running as, from the process rather than from the SCM's configuration: `replacing` rewrote the definitions, and a process keeps the
      # token it was started with. An installation that reported success while its services ran as LocalSystem is what step 8 exists to stop; this is the
      # same read-back on the path that lost it (#1070).
      if ($writers -contains $name) {
        $account = Test-RunningAccount -Name $name
        if (-not $account.Read) { Stop-Phase ('the ' + $name + ' service to say which account it runs as: its process, or that process''s owner, could not be read (the SCM holds ' + $account.Expected + ')') }
        if (-not $account.Matches) { Stop-Phase ('the ' + $name + ' service is running as ' + $account.Running + ' and its definition names ' + $account.Expected + ': every ACL written for the virtual account names an account nothing runs as') }
        Say ('    ' + $name + ': running as ' + $account.Running)
      }
      else { Say ('    ' + $name + ': running') }
    }
    # And the backup service the `stopping` phase stopped, once its program is the new one. It is the one service here a machine may legitimately not have
    # (a setup run without the backup service, and the lane that installs the stack without it), so its absence is a line rather than a refusal - but a
    # service that exists and does not come back up is a failure of this phase, because a clinic that updates and is left with no backups has lost
    # something the update took away.
    $recoveryService = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
    if ($null -eq $recoveryService) {
      Say '    clinic-recovery: not installed on this machine, so there is no backup service to start'
    }
    else {
      if ($recoveryService.Status -ne 'Running') {
        try { Start-Service -Name 'clinic-recovery' } catch { Stop-Phase ('the backup service clinic-recovery could not be started: ' + $_.Exception.Message) }
        while ($recoveryService.Status -ne 'Running' -and (Get-Date) -lt $deadline) {
          Start-Sleep -Seconds 2
          $recoveryService.Refresh()
        }
      }
      if ($recoveryService.Status -ne 'Running') { Stop-Phase ('the backup service clinic-recovery is ' + [string]$recoveryService.Status + ' after ' + $TimeoutSeconds + ' seconds, so this update leaves the clinic with no backups') }
      Say '    clinic-recovery: running'
    }
    # One check at the end, and it is not a wait and not a substitute for `ready`: a service that has already stopped by the time this phase finishes is
    # a contradiction between what this phase is about to report and what is true, and `OK  starting` for a service that died in the same second is the
    # same defect as a lane that reports success for a case it never ran. `ready` is still the phase that proves they serve - this only refuses to say
    # "started" about something that is not.
    foreach ($name in $services) {
      $after = Get-Service -Name $name -ErrorAction SilentlyContinue
      if ($null -eq $after) { Stop-Phase ('the service ' + $name + ' is gone at the end of the phase, so this machine does not have the clinic this phase was about to report as started') }
      if ($after.Status -ne 'Running') { Stop-Phase ('the service ' + $name + ' is ' + [string]$after.Status + ' at the end of the phase, so this machine does not have the clinic this phase was about to report as started') }
    }
    Say 'OK  starting: the database, the clinic''s three writer services and the backup service are running, each writer as the account its definition names'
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
    # Trust first, then poll (#1096). A clinic whose certificate this machine does not trust cannot be served, so it is not ready - and a poll against an
    # untrusted certificate spends 300 seconds failing to say so. The root comes from the gateway's storage on this disk, never from the clinic.
    $rootFile = Join-Path (Join-Path (Join-Path (Join-Path $DataRoot 'Secrets') 'caddy') 'pki\authorities\local') 'root.crt'
    if (Test-Path -LiteralPath $envFile) {
      foreach ($line in [System.IO.File]::ReadAllLines($envFile)) {
        if ($line -match '^LOCAL_CA_ROOT=(.+)$') { $rootFile = $Matches[1].Trim().Trim('"'); break }
      }
    }
    Confirm-ClinicTrust -Address $address -RootFile $rootFile -MarkerFile (Join-Path $DataRoot 'trusted-root.json')
    $url = $address.TrimEnd('/') + '/health/ready'
    $wait = Join-Path $PSScriptRoot '..\setup\wait-for-ready.ps1'
    if (-not (Test-Path -LiteralPath $wait)) { Stop-Phase ('the readiness check is not beside this driver: ' + $wait) }
    & powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $wait -Url $url -TimeoutSeconds $TimeoutSeconds
    $code = $LASTEXITCODE
    if ($code -ne 0) {
      # What the machine says about itself, before the verdict. The probe can only say that nothing answered, and "nothing answered" is the same sentence
      # for a gateway that never started, a gateway listening somewhere else, and a gateway up in front of an API that is down. Each of those is answered
      # by a different line below, and the run on `67b748f5` cost a diagnosis it should not have cost by printing none of them.
      Say '=== the services, as the machine reports them'
      foreach ($name in @('kelancare-postgres', 'clinic-api', 'clinic-worker', 'clinic-gateway')) {
        $service = Get-Service -Name $name -ErrorAction SilentlyContinue
        if ($null -eq $service) { Say ('  ' + $name + ': not installed'); continue }
        $startMode = 'unknown'
        try { $startMode = [string](Get-CimInstance Win32_Service -Filter ("Name='" + $name + "'")).StartMode } catch { $startMode = 'unreadable' }
        Say ('  ' + $name + ': ' + [string]$service.Status + ' (' + $startMode + ')')
      }
      Say '=== what is listening on 443'
      $listening = @()
      try { $listening = @(& netstat.exe -ano | Where-Object { [string]$_ -match ':443\s' }) } catch { $listening = @() }
      if ($listening.Count -eq 0) { Say '  (nothing is listening on 443)' }
      else { foreach ($line in $listening) { Say ('  ' + ([string]$line).Trim()) } }
      # The two logs that say why: the gateway's own, and the API's. Last 40 lines each, and the file name, so a reader can open the rest.
      $logsDir = Join-Path $DataRoot 'Logs'
      foreach ($pair in @(@('clinic-gateway', 'the gateway'), @('clinic-api', 'the API'))) {
        $found = @(Get-ChildItem -LiteralPath $logsDir -Filter ($pair[0] + '*') -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
        Say ('=== ' + $pair[1] + ' log, last 40 lines')
        if ($found.Count -eq 0) { Say ('  (no ' + $pair[0] + ' log in ' + $logsDir + ')') }
        else {
          Say ('  ' + $found[0].FullName)
          foreach ($line in @(Get-Content -LiteralPath $found[0].FullName -Tail 40)) { Say ('  ' + [string]$line) }
        }
      }
      # The name and the certificate, which is what is left once the socket is known to be up. A gateway listening on 443 that answers nothing at all is
      # either a name that no longer resolves to it or a handshake it will not complete, and the two are told apart by asking the socket directly: the
      # same request with the name forced onto the loopback address skips DNS, so an answer there and silence on the name is the hosts entry, and silence
      # on both is the handshake. `-k` because this probe is asking whether the socket answers, not whether the certificate is the one this machine trusts.
      Say '=== the name, as this machine resolves it'
      try {
        $addresses = @([System.Net.Dns]::GetHostAddresses('clinic.local') | ForEach-Object { $_.IPAddressToString })
        if ($addresses.Count -eq 0) { Say '  clinic.local resolves to nothing' } else { Say ('  clinic.local -> ' + ($addresses -join ', ')) }
      } catch { Say ('  clinic.local does not resolve: ' + $_.Exception.Message) }
      $hostsFile = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
      if (Test-Path -LiteralPath $hostsFile) {
        $named = @(Get-Content -LiteralPath $hostsFile | Where-Object { [string]$_ -match 'clinic\.local' })
        if ($named.Count -eq 0) { Say ('  the hosts file at ' + $hostsFile + ' has no clinic.local line') }
        else { foreach ($line in $named) { Say ('  hosts: ' + ([string]$line).Trim()) } }
      }
      Say '=== the socket, asked directly (the name forced onto 127.0.0.1, no DNS)'
      $direct = ''
      try {
        $direct = [string](& curl.exe -k -sS -o NUL -w '%{http_code}' --max-time 20 --resolve 'clinic.local:443:127.0.0.1' ('https://clinic.local' + '/health/ready') 2>&1)
      } catch { $direct = 'curl could not be run: ' + $_.Exception.Message }
      Say ('  https://clinic.local/health/ready resolved to 127.0.0.1 answered: ' + $direct)
      # The certificate chain, as three facts that tell the three failures apart: what this product recorded as the root it trusted, what the gateway's
      # storage holds now, and whether that thumbprint is in the machine's store. A re-created authority, a store entry that went missing, and a name
      # mismatch each read differently in these lines, and `curl -v` adds the served leaf's subject, issuer and the verify result without a callback
      # (a scriptblock callback throws on the TLS thread in Windows PowerShell 5.1, which is what runs this file).
      Say '=== the roots this machine knows about'
      $marker = Join-Path $DataRoot 'trusted-root.json'
      if (Test-Path -LiteralPath $marker) {
        try { Say ('  trusted-root.json records ' + [string](Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json).thumbprint) } catch { Say ('  trusted-root.json could not be read: ' + $_.Exception.Message) }
      } else { Say ('  there is no ' + $marker) }
      $servedRoot = Join-Path (Join-Path (Join-Path (Join-Path $DataRoot 'Secrets') 'caddy') 'pki\authorities\local') 'root.crt'
      if (Test-Path -LiteralPath $servedRoot) {
        $rootThumb = ''
        try { $rootThumb = (New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($servedRoot)).Thumbprint } catch { $rootThumb = 'unreadable: ' + $_.Exception.Message }
        Say ('  the gateway storage root ' + $servedRoot + ' is ' + $rootThumb)
        $inStore = @(Get-ChildItem -LiteralPath 'Cert:\LocalMachine\Root' -ErrorAction SilentlyContinue | Where-Object { $_.Thumbprint -eq $rootThumb })
        if ($inStore.Count -eq 0) { Say '  that root is NOT in LocalMachine\Root' } else { Say ('  that root is in LocalMachine\Root as ' + $inStore[0].Subject) }
      } else { Say ('  the gateway storage holds no root at ' + $servedRoot) }
      Say '=== the certificate the gateway serves'
      # A native command's stderr is an error record under `$ErrorActionPreference = 'Stop'`, and this file sets it. Piping curl's stderr into a variable
      # therefore threw on the first line curl wrote, and the block printed `curl could not be run` on two runs - a check that reported nothing and looked
      # like it ran. The output goes to a file and is read back, which is the same rule the apply's own log follows.
      $verboseFile = Join-Path ([System.IO.Path]::GetTempPath()) ('apply-cert-' + [guid]::NewGuid().ToString('N') + '.txt')
      try {
        $null = & curl.exe -v --max-time 20 --resolve 'clinic.local:443:127.0.0.1' ('https://clinic.local' + '/health/ready') 2> $verboseFile
        foreach ($line in @(Get-Content -LiteralPath $verboseFile -ErrorAction SilentlyContinue)) {
          if ([string]$line -match 'subject:|issuer:|expire date|SSL certificate|curl: \(|CN=') { Say ('  ' + ([string]$line).Trim()) }
        }
      } catch { Say ('  the verbose read of the certificate failed: ' + $_.Exception.Message) }
      finally { Remove-Item -LiteralPath $verboseFile -Force -ErrorAction SilentlyContinue }
      $tcp = $null
      try {
        $tcp = New-Object System.Net.Sockets.TcpClient('127.0.0.1', 443)
        $ssl = New-Object System.Net.Security.SslStream($tcp.GetStream())
        $ssl.AuthenticateAsClient('clinic.local')
        $leaf = $ssl.RemoteCertificate
        Say ('  the handshake completed for clinic.local; the certificate is ' + $leaf.Subject + ', issued by ' + $leaf.Issuer + ', valid to ' + $leaf.GetExpirationDateString())
        $ssl.Dispose()
      } catch { Say ('  the handshake for clinic.local did not complete: ' + $_.Exception.Message) }
      finally { if ($null -ne $tcp) { $tcp.Close() } }
      Stop-Phase ('the clinic did not answer ' + $url + ' within ' + $TimeoutSeconds + ' seconds (the statuses it saw are above)')
    }
    Say ('OK  ready: the clinic answers ' + $url + ' and reports version ' + $installed)
  }

  default {
    Say ('the apply driver does not know the phase ' + $Phase + ': backing_up, stopping, replacing, migrating, starting or ready')
    exit 2
  }
}

# The phase did its work. Record it here, then answer: the caller's own line is written by a process that may not survive to write it.
Complete-Phase -Note $PhaseNote

exit 0
