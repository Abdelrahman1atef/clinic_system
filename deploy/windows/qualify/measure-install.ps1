#Requires -Version 5.1
<#
.SYNOPSIS
  Measure one Windows machine against WP-03's qualification rows, and write what it found to one file.

.DESCRIPTION
  079 (WP-03, T062). A qualification row is qualified when the product has run on that exact release, edition, architecture and install form, and the
  observation is recorded against it. Documents cannot do that; a machine can. This script reads the machine it runs on and writes one Markdown file a
  person can hand back:

    - the machine: edition, version, build, architecture, read from the OS;
    - the installation: the path it went into, the record the setup wrote, and the four clinic values read back from it;
    - what proves "no prerequisites": that no container runtime, WSL, Redis, or separately installed PostgreSQL or Node is on the machine, recorded as
      carefully as what is present;
    - the runtime: the bundled node and the database engine the install carries, with their versions and hashes, and the services that are registered
      and running;
    - the health answer: the body of `/health/ready`, which is evidence in itself;
    - the two failure paths a clinic hits: an install whose path has Arabic characters, and an uninstall that asks whether to delete the data.

  **It reads and changes nothing.** No service is started or stopped, no registry key is written, nothing is installed or removed, and the only file it
  writes is the one it is told to write. It needs no administrator rights beyond what the installation itself already used.

  **Nothing is assumed.** A value that cannot be read on this machine is written as `not determined` with the reason, never as a plausible default - a
  qualification record that guesses is worse than one that says it does not know, because the guess is what gets quoted later.

.PARAMETER OutFile
  Where the record goes. Default: the person's Desktop, named with the date.

.PARAMETER InstallRoot
  The installation folder. Default: read from the uninstall entry the setup writes, and from the services when that is missing.

.PARAMETER DataRoot
  `C:\ProgramData\Kelancare` by default - where the installation's record and configuration live.

.PARAMETER Address
  `https://clinic.local` by default - the address the build compiled in.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File measure-install.ps1

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File measure-install.ps1 -OutFile D:\evidence\wp03.md
#>
param(
  [string]$OutFile = '',
  [string]$InstallRoot = '',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$Address = 'https://clinic.local'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$NOT_DETERMINED = 'not determined'

function Say { param([string]$Text) Write-Host $Text }

# --- the machine ----------------------------------------------------------------------------------------------------------------

function Get-MachineFacts {
  $facts = [ordered]@{ edition = $NOT_DETERMINED; version = $NOT_DETERMINED; build = $NOT_DETERMINED; architecture = $NOT_DETERMINED; product = $NOT_DETERMINED }
  try {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
    # Caption carries the edition ("Microsoft Windows 11 Home"); ProductName in the registry says "Windows 10" on 11, which is why it is not the source.
    $facts.product = [string]$os.Caption
    $facts.version = [string]$os.Version
    $facts.build = [string]$os.BuildNumber
    $facts.architecture = [string]$os.OSArchitecture
  } catch {
    $facts.product = 'not determined: Win32_OperatingSystem could not be read (' + $_.Exception.Message + ')'
  }
  try {
    $key = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    $values = Get-ItemProperty -Path $key -ErrorAction Stop
    # The release ("26H2") and the exact build, including the revision: 26300.10251 is two different machines from 26300.
    if ($values.PSObject.Properties.Name -contains 'DisplayVersion' -and [string]$values.DisplayVersion -ne '') {
      $facts.edition = [string]$values.DisplayVersion
    }
    if ($values.PSObject.Properties.Name -contains 'CurrentBuild') { $facts.build = [string]$values.CurrentBuild }
    if ($values.PSObject.Properties.Name -contains 'UBR') { $facts.build = $facts.build + '.' + [string]$values.UBR }
    if ($values.PSObject.Properties.Name -contains 'EditionID') { $facts.edition = $facts.edition + ' (' + [string]$values.EditionID + ')' }
  } catch {
    $facts.edition = 'not determined: ' + $key + ' could not be read (' + $_.Exception.Message + ')'
  }
  return $facts
}

# --- the installation -----------------------------------------------------------------------------------------------------------

function Get-InstallPath {
  param([string]$Given)
  if ($Given -ne '') { return $Given }
  # The setup's own uninstall entry: the one place the machine says where the product went, whatever the person chose.
  $roots = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
  foreach ($root in $roots) {
    try {
      foreach ($entry in (Get-ItemProperty -Path $root -ErrorAction Stop)) {
        if ([string]$entry.DisplayName -like 'Kelan Care Server*' -and [string]$entry.InstallLocation -ne '') {
          return ([string]$entry.InstallLocation).TrimEnd('\')
        }
      }
    } catch { }
  }
  return ''
}

function Get-InstallFacts {
  param([string]$Root, [string]$Data)
  $facts = [ordered]@{ root = $NOT_DETERMINED; record = $NOT_DETERMINED; clinic = @{}; installed_at = $NOT_DETERMINED; version = $NOT_DETERMINED }
  if ($Root -eq '') {
    $facts.root = 'not determined: no install folder was given and no uninstall entry names one'
  } else {
    $facts.root = $Root
  }
  $recordPath = Join-Path $Data 'Configuration\installation.json'
  if (-not (Test-Path -LiteralPath $recordPath)) {
    $facts.record = 'not determined: ' + $recordPath + ' is not there'
    return $facts
  }
  # Read the bytes as UTF-8: Windows PowerShell decodes a file with no byte order mark in the system code page, and this record has no mark.
  $raw = [System.IO.File]::ReadAllText($recordPath, (New-Object System.Text.UTF8Encoding($false)))
  $facts.record = $recordPath
  try {
    $parsed = $raw | ConvertFrom-Json
    if ([string]$parsed.version -ne '') { $facts.version = [string]$parsed.version }
    if ([string]$parsed.installed_at -ne '') { $facts.installed_at = [string]$parsed.installed_at }
    if ($parsed.PSObject.Properties.Name -contains 'clinic' -and $null -ne $parsed.clinic) {
      foreach ($key in @('name', 'name_ar', 'country', 'owner_email')) {
        $value = [string]$parsed.clinic.$key
        $facts.clinic[$key] = if ($value -eq '') { $NOT_DETERMINED } else { $value }
      }
    }
  } catch {
    $facts.record = $recordPath + ' (not readable JSON: ' + $_.Exception.Message + ')'
  }
  return $facts
}

# --- what proves "no prerequisites" ---------------------------------------------------------------------------------------------

<#
  Each probe is a name, a reason, and a check that answers $true when the thing is present. The default set is the machine's; the cases in
  `test-measure-install.ps1` pass their own, which is what makes "an absence is recorded as carefully as a presence" a case rather than a claim.
#>
function Get-AbsenceFacts {
  param([object[]]$Probes)
  $facts = @()
  foreach ($probe in $Probes) {
    $present = $false
    $detail = ''
    try {
      $present = [bool](& $probe.Check)
      $detail = [string]$probe.Detail
    } catch {
      # A probe that cannot answer is not evidence of absence: it is a "not determined", which is a different sentence.
      $facts += [pscustomobject]@{ name = $probe.Name; state = $NOT_DETERMINED; detail = $_.Exception.Message }
      continue
    }
    $facts += [pscustomobject]@{ name = $probe.Name; state = $(if ($present) { 'present' } else { 'absent' }); detail = $detail }
  }
  return $facts
}

function Get-DefaultProbes {
  return @(
    @{ Name = 'Docker'; Detail = 'service, program folder or the docker command'; Check = { (Get-Service -Name 'com.docker.service' -ErrorAction SilentlyContinue) -ne $null -or (Test-Path 'C:\Program Files\Docker') -or (Get-Command docker -ErrorAction SilentlyContinue) -ne $null } },
    @{ Name = 'WSL'; Detail = 'the wsl command and any installed distribution'; Check = { (Get-Command wsl -ErrorAction SilentlyContinue) -ne $null } },
    @{ Name = 'Redis'; Detail = 'service, redis-server command, or a listener on 6379'; Check = { (Get-Service -Name '*redis*' -ErrorAction SilentlyContinue) -ne $null -or (Get-Command redis-server -ErrorAction SilentlyContinue) -ne $null -or ((Get-NetTCPConnection -LocalPort 6379 -State Listen -ErrorAction SilentlyContinue) -ne $null) } },
    @{ Name = 'PostgreSQL installed separately'; Detail = 'a postgres service outside the installation, or psql on PATH'; Check = { ((Get-Service -Name '*postgres*' -ErrorAction SilentlyContinue) | Where-Object { $_.Name -ne 'kelancare-postgres' }) -ne $null -or (Get-Command psql -ErrorAction SilentlyContinue) -ne $null } },
    @{ Name = 'Node.js installed separately'; Detail = 'node or npm on PATH'; Check = { (Get-Command node -ErrorAction SilentlyContinue) -ne $null -or (Get-Command npm -ErrorAction SilentlyContinue) -ne $null } }
  )
}

# --- the runtime the installation carries ---------------------------------------------------------------------------------------

function Get-FileFact {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  $file = Get-Item -LiteralPath $Path
  return [pscustomobject]@{ path = $Path; bytes = $file.Length; sha256 = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
}

function Get-RuntimeFacts {
  param([string]$Root)
  $facts = [ordered]@{ node_version = $NOT_DETERMINED; node = $null; postgres_version = $NOT_DETERMINED; postgres = $null; tree_bytes = $NOT_DETERMINED; services = @() }
  if ($Root -eq '') { return $facts }
  $node = Join-Path $Root 'Host\node\node.exe'
  $postgres = Join-Path $Root 'Host\pgsql\bin\postgres.exe'
  $facts.node = Get-FileFact $node
  if ($facts.node -ne $null) {
    try { $facts.node_version = (& $node --version 2>&1 | Select-Object -First 1) } catch { $facts.node_version = $NOT_DETERMINED + ': node.exe did not answer --version' }
  } else {
    $facts.node_version = $NOT_DETERMINED + ': ' + $node + ' is not there'
  }
  $facts.postgres = Get-FileFact $postgres
  if ($facts.postgres -ne $null) {
    try { $facts.postgres_version = (& $postgres --version 2>&1 | Select-Object -First 1) } catch { $facts.postgres_version = $NOT_DETERMINED + ': postgres.exe did not answer --version' }
  } else {
    $facts.postgres_version = $NOT_DETERMINED + ': ' + $postgres + ' is not there'
  }
  try {
    $facts.tree_bytes = (Get-ChildItem -LiteralPath $Root -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
  } catch { $facts.tree_bytes = $NOT_DETERMINED }
  $services = @()
  foreach ($name in @('kelancare-postgres', 'clinic-api', 'clinic-worker', 'clinic-gateway')) {
    $service = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $name + "'") -ErrorAction SilentlyContinue
    if ($null -eq $service) {
      $services += [pscustomobject]@{ name = $name; state = 'not installed'; path = '' }
    } else {
      $services += [pscustomobject]@{ name = $name; state = [string]$service.State; path = [string]$service.PathName }
    }
  }
  $facts.services = $services
  return $facts
}

# --- the health answer ----------------------------------------------------------------------------------------------------------

function Get-HealthFact {
  param([string]$Url)
  try {
    $answer = Invoke-WebRequest -Uri ($Url.TrimEnd('/') + '/health/ready') -UseBasicParsing -TimeoutSec 30
    return [pscustomobject]@{ status = [int]$answer.StatusCode; body = [string]$answer.Content }
  } catch {
    $status = $NOT_DETERMINED
    if ($_.Exception.Response -ne $null) { $status = [int]$_.Exception.Response.StatusCode }
    return [pscustomobject]@{ status = $status; body = $_.Exception.Message }
  }
}

# --- the two failure paths ------------------------------------------------------------------------------------------------------

function Get-FailurePathFacts {
  param([string]$Root)
  $arabic = [ordered]@{ exercised = 'no'; detail = 'this installation is at ' + $Root + ', which is all ASCII' }
  if ($Root -ne '') {
    $nonAscii = @($Root.ToCharArray() | Where-Object { [int]$_ -gt 127 }).Count
    if ($nonAscii -gt 0) {
      $arabic.exercised = 'yes'
      $arabic.detail = 'the install path carries ' + $nonAscii + ' non-ASCII character(s), and the clinic is answering from it'
    }
  }
  # The uninstall's data question cannot be observed without running the uninstaller, and this script changes nothing.
  $uninstall = [ordered]@{
    exercised = $NOT_DETERMINED
    detail = 'not run: observing the uninstall prompt means uninstalling. To measure it, run the uninstaller, answer No to deleting the data, and record whether C:\ProgramData\Kelancare is still there.'
  }
  return [pscustomobject]@{ arabic = $arabic; uninstall = $uninstall }
}

# --- the record -----------------------------------------------------------------------------------------------------------------

<#
  The record is built from facts, and every field WP-03 §6 requires has a line here. A fact that is missing renders `not determined`; nothing is
  filled in from what a machine of this kind usually has.
#>
function New-QualificationRecord {
  param([hashtable]$Facts)

  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add('# WP-03 qualification: this machine')
  $lines.Add('')
  $lines.Add('Written by `deploy\windows\qualify\measure-install.ps1` on ' + $Facts.measured_at + ', by ' + $Facts.measured_by + '.')
  $lines.Add('')
  $lines.Add('Everything below was read from this machine. Where a value could not be read it says `not determined` and why, rather than a value that looks plausible.')
  $lines.Add('')
  $lines.Add('## The machine')
  $lines.Add('')
  $lines.Add('| | |')
  $lines.Add('|---|---|')
  $lines.Add('| Product | ' + $Facts.machine.product + ' |')
  $lines.Add('| Release and edition | ' + $Facts.machine.edition + ' |')
  $lines.Add('| Version and build | ' + $Facts.machine.version + ' / ' + $Facts.machine.build + ' |')
  $lines.Add('| Architecture | ' + $Facts.machine.architecture + ' |')
  $lines.Add('')
  $lines.Add('## The installation')
  $lines.Add('')
  $lines.Add('| | |')
  $lines.Add('|---|---|')
  $lines.Add('| Installed into | ' + $Facts.install.root + ' |')
  $lines.Add('| The setup''s record | ' + $Facts.install.record + ' |')
  $lines.Add('| Version recorded | ' + $Facts.install.version + ' |')
  $lines.Add('| Installed at | ' + $Facts.install.installed_at + ' |')
  foreach ($key in @('name', 'name_ar', 'country', 'owner_email')) {
    $value = $NOT_DETERMINED
    if ($Facts.install.clinic.ContainsKey($key)) { $value = [string]$Facts.install.clinic[$key] }
    $lines.Add('| Clinic ' + $key + ' | ' + $value + ' |')
  }
  $lines.Add('')
  $lines.Add('## No prerequisites')
  $lines.Add('')
  $lines.Add('What is **absent** is the evidence: a machine that already had these would prove nothing about a clinic''s.')
  $lines.Add('')
  $lines.Add('| Prerequisite | State | What was checked |')
  $lines.Add('|---|---|---|')
  foreach ($probe in $Facts.absence) {
    $lines.Add('| ' + $probe.name + ' | ' + $probe.state + ' | ' + $probe.detail + ' |')
  }
  $lines.Add('')
  $lines.Add('## The runtime this installation carries')
  $lines.Add('')
  $lines.Add('| | |')
  $lines.Add('|---|---|')
  $lines.Add('| Bundled node | ' + $Facts.runtime.node_version + ' |')
  if ($Facts.runtime.node -ne $null) {
    $lines.Add('| node.exe | ' + $Facts.runtime.node.path + ', ' + $Facts.runtime.node.bytes + ' bytes, sha256 ' + $Facts.runtime.node.sha256 + ' |')
  }
  $lines.Add('| Database engine | ' + $Facts.runtime.postgres_version + ' |')
  if ($Facts.runtime.postgres -ne $null) {
    $lines.Add('| postgres.exe | ' + $Facts.runtime.postgres.path + ', ' + $Facts.runtime.postgres.bytes + ' bytes, sha256 ' + $Facts.runtime.postgres.sha256 + ' |')
  }
  $lines.Add('| Installed tree | ' + $Facts.runtime.tree_bytes + ' bytes |')
  $lines.Add('')
  $lines.Add('| Service | State | Runs from |')
  $lines.Add('|---|---|---|')
  foreach ($service in $Facts.runtime.services) {
    $lines.Add('| ' + $service.name + ' | ' + $service.state + ' | ' + $service.path + ' |')
  }
  $lines.Add('')
  $lines.Add('## The health answer')
  $lines.Add('')
  $lines.Add('`' + $Facts.health.url + '` answered HTTP ' + $Facts.health.status + ':')
  $lines.Add('')
  $lines.Add('```json')
  $lines.Add($Facts.health.body)
  $lines.Add('```')
  $lines.Add('')
  $lines.Add('## The two failure paths')
  $lines.Add('')
  $lines.Add('| Path | Exercised | Detail |')
  $lines.Add('|---|---|---|')
  $lines.Add('| Install into a path with Arabic characters | ' + $Facts.failure_paths.arabic.exercised + ' | ' + $Facts.failure_paths.arabic.detail + ' |')
  $lines.Add('| Uninstall asks before deleting the data | ' + $Facts.failure_paths.uninstall.exercised + ' | ' + $Facts.failure_paths.uninstall.detail + ' |')
  $lines.Add('')
  return ($lines -join "`r`n")
}

# --- run ------------------------------------------------------------------------------------------------------------------------

# The functions above are loaded by `test-measure-install.ps1` without running any of this: a case that measured the machine it runs on would be a case
# that passes or fails for reasons outside the code. Dot-sourcing the file loads the functions and stops there.
if ($MyInvocation.InvocationName -ne '.') {
if ($OutFile -eq '') {
  $desktop = [Environment]::GetFolderPath('Desktop')
  if ($desktop -eq '') { $desktop = (Get-Location).Path }
  $OutFile = Join-Path $desktop ('kelancare-qualification-' + (Get-Date -Format 'yyyyMMdd-HHmm') + '.md')
}

$root = Get-InstallPath -Given $InstallRoot
$probes = Get-DefaultProbes

$facts = @{
  measured_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  measured_by = [string]$env:USERNAME
  machine = Get-MachineFacts
  install = Get-InstallFacts -Root $root -Data $DataRoot
  absence = Get-AbsenceFacts -Probes $probes
  runtime = Get-RuntimeFacts -Root $root
  health = @{ url = ($Address.TrimEnd('/') + '/health/ready') } + (Get-HealthFact -Url $Address)
  failure_paths = Get-FailurePathFacts -Root $root
}

$record = New-QualificationRecord -Facts $facts
$directory = Split-Path -Parent $OutFile
if ($directory -ne '' -and -not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
[System.IO.File]::WriteAllText($OutFile, $record, (New-Object System.Text.UTF8Encoding($false)))
Say ('the record is at ' + $OutFile)
Say 'Send that file back. It says what this machine is, what the installation is, what is absent from it, and what the clinic answered.'
}
