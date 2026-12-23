#Requires -Version 5.1
<#
.SYNOPSIS
  The qualification record's own cases: what it must carry, and what it must never invent.

.DESCRIPTION
  079 (WP-03). `measure-install.ps1` produces the evidence a qualification row is recorded against, on a machine that is not a runner. These cases drive
  the functions that build that record, with facts supplied rather than measured, because a case that measured the machine it runs on would pass or fail
  for reasons outside the code:

    1. every field WP-03 §6 requires is in the record, read from the facts and not from the script's idea of what a machine has;
    2. a value that could not be read is written `not determined` with the reason - never a plausible default, which is the failure that makes a record
       worth less than no record;
    3. a value that was read is written as it is, character for character, including an Arabic name;
    4. an absence is recorded as carefully as a presence: a probe that answers "absent" says so, a probe that throws says `not determined` and not
       "absent", because a check that could not run is not evidence of absence;
    5. the record never claims a failure path was exercised when it was not.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory.
#>
param(
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$script = Join-Path $PSScriptRoot 'measure-install.ps1'
. $script

$work = Join-Path ([System.IO.Path]::GetTempPath()) ('qualify-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null

function New-Facts {
  param([string]$InstallRoot = 'C:\Program Files\Kelan Care Server', [hashtable]$Clinic = $null)
  if ($null -eq $Clinic) {
    $Clinic = @{ name = 'El Nasr Dental Clinic'; name_ar = 'عيادة النصر للأسنان'; country = 'EG'; owner_email = 'owner@elnasr.clinic' }
  }
  return @{
    measured_at = '2026-12-23T10:00:00Z'
    measured_by = 'owner'
    machine = [ordered]@{ product = 'Microsoft Windows 11 Home'; edition = '26H2 (Core)'; version = '10.0.26300'; build = '26300.10251'; architecture = '64-bit' }
    install = [ordered]@{ root = $InstallRoot; record = 'C:\ProgramData\Kelancare\Configuration\installation.json'; version = '0.1.0'; installed_at = '2026-12-23T09:00:00Z'; clinic = $Clinic }
    absence = @(
      [pscustomobject]@{ name = 'Docker'; state = 'absent'; detail = 'service, program folder or the docker command' }
      [pscustomobject]@{ name = 'Redis'; state = 'absent'; detail = 'service, redis-server command, or a listener on 6379' }
    )
    runtime = [ordered]@{
      node_version = 'v24.24.0'
      node = [pscustomobject]@{ path = 'C:\Program Files\Kelan Care Server\Host\node\node.exe'; bytes = 123; sha256 = 'ABC' }
      postgres_version = 'postgres (PostgreSQL) 16.11'
      postgres = [pscustomobject]@{ path = 'C:\Program Files\Kelan Care Server\Host\pgsql\bin\postgres.exe'; bytes = 456; sha256 = 'DEF' }
      tree_bytes = 1234567
      services = @([pscustomobject]@{ name = 'clinic-api'; state = 'Running'; path = '"C:\Program Files\Kelan Care Server\Host\node\node.exe"' })
    }
    health = @{ url = 'https://clinic.local/health/ready'; status = 200; body = '{"status":"ok"}' }
    failure_paths = [pscustomobject]@{
      arabic = [ordered]@{ exercised = 'no'; detail = 'this installation is at C:\Program Files\Kelan Care Server, which is all ASCII' }
      uninstall = [ordered]@{ exercised = 'not determined'; detail = 'not run: observing the uninstall prompt means uninstalling.' }
    }
  }
}

try {
  # 1. Every field the package requires, from the facts.
  Say 'the record carries what WP-03 section 6 requires'
  $record = New-QualificationRecord -Facts (New-Facts)
  foreach ($required in @('Microsoft Windows 11 Home', '26H2 (Core)', '10.0.26300', '26300.10251', '64-bit', 'C:\Program Files\Kelan Care Server', '0.1.0', '2026-12-23T09:00:00Z', 'v24.24.0', 'PostgreSQL) 16.11', '1234567', 'clinic-api', 'Running', 'HTTP 200', '{"status":"ok"}')) {
    Check ('the record carries "' + $required + '"') ($record.Contains($required)) 'the record does not carry it'
  }
  # 2. The clinic's values, character for character.
  Say 'the clinic values are written as they were read'
  Check 'the Arabic name is exact' ($record.Contains('عيادة النصر للأسنان')) 'the Arabic name is missing or altered'
  Check 'the Owner e-mail is exact' ($record.Contains('owner@elnasr.clinic')) 'the e-mail is missing or altered'

  # 3. Nothing is invented. A record whose fields are all "not determined" is a true record of a machine that could not be read.
  Say 'a value that could not be read is not determined, not a plausible default'
  $empty = New-Facts
  $empty.install.clinic = @{}
  $empty.install.version = 'not determined'
  $empty.runtime.node_version = 'not determined: C:\x\node.exe is not there'
  $empty.runtime.node = $null
  $empty.machine.product = 'not determined: Win32_OperatingSystem could not be read'
  $record = New-QualificationRecord -Facts $empty
  Check 'a missing clinic value says not determined' ($record.Contains('| Clinic name_ar | not determined |')) 'a missing value was filled in'
  Check 'a missing runtime says why' ($record.Contains('not determined: C:\x\node.exe is not there')) 'the reason is not in the record'
  Check 'no node.exe line is invented' (-not ($record -match 'node\.exe, [0-9]+ bytes')) 'a file line appeared with no file read'
  Check 'a machine that could not be read says so' ($record.Contains('not determined: Win32_OperatingSystem could not be read')) 'the machine section claims more than it read'

  # 4. Absence is evidence, and a check that could not run is not absence.
  Say 'an absence is recorded, and a probe that throws is not one'
  $facts = Get-AbsenceFacts -Probes @(
    @{ Name = 'Docker'; Detail = 'checked'; Check = { $false } }
    @{ Name = 'Redis'; Detail = 'checked'; Check = { $true } }
    @{ Name = 'WSL'; Detail = 'checked'; Check = { throw 'wsl.exe could not be asked' } }
  )
  Check 'absent is recorded as absent' ($facts[0].state -eq 'absent') ('state was ' + $facts[0].state)
  Check 'present is recorded as present' ($facts[1].state -eq 'present') ('state was ' + $facts[1].state)
  Check 'a probe that could not run is not determined' ($facts[2].state -eq 'not determined') ('state was ' + $facts[2].state)
  Check 'and the reason is kept' ($facts[2].detail -match 'could not be asked') ('detail was ' + $facts[2].detail)

  # 5. A failure path is never claimed as exercised when it was not.
  Say 'a failure path that was not exercised says so'
  $paths = Get-FailurePathFacts -Root 'C:\Program Files\Kelan Care Server'
  Check 'an ASCII install path is recorded as not exercised' ($paths.arabic.exercised -eq 'no') ('it says ' + $paths.arabic.exercised)
  Check 'the uninstall prompt is not claimed' ($paths.uninstall.exercised -eq 'not determined') ('it says ' + $paths.uninstall.exercised)
  $paths = Get-FailurePathFacts -Root 'D:\Programing\عيادة النصر\Kelan Care Server'
  Check 'a path with Arabic in it is recorded as exercised' ($paths.arabic.exercised -eq 'yes') ('it says ' + $paths.arabic.exercised)

  # 6. The record reads the setup's own file, and reads it as UTF-8.
  Say 'the installation record is read from the file the setup wrote'
  $dataRoot = Join-Path $work 'data'
  New-Item -ItemType Directory -Path (Join-Path $dataRoot 'Configuration') -Force | Out-Null
  $json = '{"version":"0.1.0","installed_at":"2026-12-23T09:00:00Z","clinic":{"name":"El Nasr Dental Clinic","name_ar":"عيادة النصر للأسنان","country":"EG","owner_email":"owner@elnasr.clinic"}}'
  [System.IO.File]::WriteAllText((Join-Path $dataRoot 'Configuration\installation.json'), $json, (New-Object System.Text.UTF8Encoding($false)))
  $install = Get-InstallFacts -Root 'C:\Program Files\Kelan Care Server' -Data $dataRoot
  Check 'the version is read' ($install.version -eq '0.1.0') ('read ' + $install.version)
  Check 'the Arabic name is read exactly' ([string]::Equals([string]$install.clinic['name_ar'], 'عيادة النصر للأسنان', [System.StringComparison]::Ordinal)) ('read ' + $install.clinic['name_ar'])
  $missing = Get-InstallFacts -Root 'C:\x' -Data (Join-Path $work 'nowhere')
  Check 'a missing record says not determined and why' ($missing.record -match 'not determined') ('said ' + $missing.record)
}
finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Say ''
  Say ('the qualification record: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the qualification record: every case holds'
exit 0
