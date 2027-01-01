#Requires -Version 5.1
<#
.SYNOPSIS
  The case for the marker that tells the API a backup service is installed here - and the account that has to be able to open it.

.DESCRIPTION
  The 2026-12-31 audit (`deploy\windows\install-artefacts.md`, row 13a). `install-recovery-service.ps1` wrote `Recovery\installed.json` and the API read
  it through `RECOVERY_INSTALLED_FILE` to answer "is a backup service installed on this machine". `Recovery` is the service's own directory -
  administrators, SYSTEM, the service, the installing account - and the API is granted nothing on it, so `fs.existsSync` answered *false* for a file it
  may not stat and every installation reported `not-installed` on a machine whose service was registered and running. `assert-clinic-ready.ps1` then
  fails the install and tells the operator to restart the API, which changes nothing, because the cause is an access list.

  The fix is the marker inside `Recovery\published`, the one directory under `Recovery` the API is already granted read on: the entry is inherited, and
  the next script that writes a set cannot drop it by forgetting it.

  Two halves, because the file installs a Windows service and cannot be run for a unit test:

    1. **the source** - the marker is under `published`, the `.env` key is set from that same variable, the write is followed by a read-back of the
       API accounts' read, and the old location is only ever removed;
    2. **the check itself** - a temporary directory with the shape of `published` and a file written inside it, and the read-back asked of it. The
       control is the half that makes this worth running: the same file, in a directory that grants the reader nothing, has to **fail** the same
       read-back. A check that cannot fail certifies whatever it is pointed at, which is how the marker at the root of `Recovery` passed every check
       the installation made.

  No administrator is needed: the temporary directories are the caller's own. Exits 0 when every case holds, 1 otherwise.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File deploy\windows\recovery\test-install-marker.ps1

.EXAMPLE
  # the fail-proof: against the file as it was, the first case names the line
  powershell -NoProfile -ExecutionPolicy Bypass -File test-install-marker.ps1 -Path <a copy with `Join-Path $recoveryDir 'installed.json'` in it>
#>
param(
  [string]$Path = (Join-Path $PSScriptRoot 'install-recovery-service.ps1'),
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) }
  else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

if (-not (Test-Path -LiteralPath $Path)) { throw ('there is no installer to read at ' + $Path) }
$lines = @(Get-Content -LiteralPath $Path)
Write-Host ('reading ' + $Path + ' (' + $lines.Count + ' lines)')

# --- 1. the source --------------------------------------------------------------------------------------------------------------------------
$markerAssignment = -1
$markerText = ''
$envKeyLine = -1
$writeLine = -1
$readBackLine = -1
$staleWriteLine = -1
$staleRemoveLine = -1
for ($i = 0; $i -lt $lines.Count; $i++) {
  $line = $lines[$i]
  $number = $i + 1
  if ($line -match '^\s*\$installedMarker\s*=') { $markerAssignment = $number; $markerText = $line.Trim() }
  if ($line -match 'RECOVERY_INSTALLED_FILE') { $envKeyLine = $number }
  if ($line -match 'WriteAllText\(\$installedMarker') { $writeLine = $number }
  if ($line -match 'Assert-AclGrants\s+-Path\s+\$installedMarker') { $readBackLine = $number }
  if ($line -match 'WriteAllText\(\$staleMarker') { $staleWriteLine = $number }
  if ($line -match 'Remove-Item\s+-LiteralPath\s+\$staleMarker') { $staleRemoveLine = $number }
}

# The control for the parser: a case that cannot see the line it is about is green for the wrong reason.
Check 'the installer still assigns $installedMarker' ($markerAssignment -gt 0) 'no line assigns $installedMarker, so every case below is about nothing'

Check 'the marker is under published, the directory the API may read' ($markerText -match '\$publishedDir') ('it is assigned "' + $markerText + '"; a marker under $recoveryDir is a file the API may not stat, and it reads as no backup service at all')

Check 'the settings key is set from the same variable' (($envKeyLine -gt 0) -and ($lines[$envKeyLine - 1] -match '-Value\s+\$installedMarker')) ('line ' + $envKeyLine + ' does not set RECOVERY_INSTALLED_FILE from $installedMarker, so the file written and the file read can drift apart')

Check 'the write is followed by a read-back of the API accounts read' (($readBackLine -gt $writeLine) -and ($writeLine -gt 0)) ('the marker is written at line ' + $writeLine + ' and asked of the ACL at line ' + $readBackLine + '; without the read-back the file existing is the only claim made about it')

Check 'the read-back names the accounts from $ApiAccounts' (($readBackLine -gt 0) -and (@($lines[([Math]::Max(0, $readBackLine - 6))..($readBackLine - 1)] | Where-Object { $_ -match 'ApiAccounts' }).Count -gt 0)) 'the read-back does not take its principals from $ApiAccounts, so it can agree with a set the API is not in'

Check 'the old location is removed and never written' (($staleRemoveLine -gt 0) -and ($staleWriteLine -lt 0)) ('removal at line ' + $staleRemoveLine + ', a write at line ' + $staleWriteLine + '; a second marker at the root of Recovery is the file this change is about')

# --- 2. the check itself --------------------------------------------------------------------------------------------------------------------
# The shipped read-back, run against a directory with the shape of `published` and one with the shape of `Recovery`. `BUILTIN\Users` stands in for the
# API's account: what the case proves is that a reader's entry comes from the directory the file is written in, and a virtual service account cannot be
# logged on to. The mechanism is the same one, which is why the stand-in is enough.
. (Join-Path $RepoRoot 'deploy\windows\native\instance-acl.ps1')

$reader = '*S-1-5-32-545'
$me = '*S-1-5-32-545'
try { $me = '*' + ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value) } catch { }
$work = Join-Path $env:TEMP ('kelancare-marker-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$published = Join-Path $work 'published'
$recovery = Join-Path $work 'Recovery'
New-Item -ItemType Directory -Path $published -Force | Out-Null
New-Item -ItemType Directory -Path $recovery -Force | Out-Null
try {
  # The shape of `published`: the API's read is inheritable, and the marker is written after it.
  $null = & icacls.exe $published '/grant' ($reader + ':(OI)(CI)R') 2>&1
  $inPublished = Join-Path $published 'installed.json'
  [System.IO.File]::WriteAllText($inPublished, '{"version":1}', (New-Object System.Text.UTF8Encoding($false)))
  $passed = $true
  try { Assert-AclGrants -Path $inPublished -Grant @($reader + ':R') } catch { $passed = $false; $why = $_.Exception.Message }
  Check 'a marker in published reads back as readable by its reader' $passed ('the read-back refused a file in a directory that grants the reader (OI)(CI)R: ' + $(if ($passed) { '' } else { $why }))

  # The control: the shape of `Recovery` - the caller's own account and nobody else - and the same read-back has to refuse.
  $null = & icacls.exe $recovery '/inheritance:r' '/grant:r' ($me + ':(OI)(CI)F') 2>&1
  $inRecovery = Join-Path $recovery 'installed.json'
  [System.IO.File]::WriteAllText($inRecovery, '{"version":1}', (New-Object System.Text.UTF8Encoding($false)))
  $refused = $false
  try { Assert-AclGrants -Path $inRecovery -Grant @($reader + ':R') } catch { $refused = $true }
  Check 'the same read-back refuses a marker outside published (the control)' $refused 'the read-back passed for a file in a directory that grants the reader nothing, so it cannot tell the two apart and the case above proves nothing'

  # And the file is really there in both, so the difference is the access list and not a missing file.
  Check 'both markers exist' ((Test-Path -LiteralPath $inPublished) -and (Test-Path -LiteralPath $inRecovery)) 'a file that was never written would make the control pass for the wrong reason'
}
finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($script:failures -gt 0) {
  Write-Host ('the install marker: ' + $script:failures + ' case(s) failed')
  exit 1
}
Write-Host 'the install marker: the marker is in the directory the API reads, and the read-back tells a file it can open from one it cannot'
exit 0
