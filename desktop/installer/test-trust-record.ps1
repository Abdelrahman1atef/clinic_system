#Requires -Version 5.1
<#
.SYNOPSIS
  The case for the trust record the installer writes and the desktop app has to be able to read.

.DESCRIPTION
  The 2026-12-31 audit (`deploy\windows\install-artefacts.md`, row 18). `trust-root.ps1` writes `%ProgramData%\KelanCare\trusted-root.json` from an
  elevated install, and `desktop\src\ca.js` reads it as whoever signed in to the machine. The data root is written for Administrators and SYSTEM alone
  (`native-stack.ps1` step 1), so the record inherited nothing a person could use: the app's read was refused, `readMarker` caught it and answered
  "no record", and the clinic's screen said the installer had recorded nothing on a machine where it had. The app's own fallback install cannot record
  what it added either, so a root it puts in the store is one the uninstaller will not remove - the record is the only thing that says which
  certificate is this product's.

  The fix is a read entry for `BUILTIN\Users` on that one file, written by the script that writes the record, and read back by SID. Write is
  deliberately not granted, and this case holds that too: a record anybody could rewrite is a record that tells the uninstaller to remove whatever it
  names.

  Two halves, because the script needs an elevated store and a server to run:

    1. **the template** - the grant is there, it is a read and not more, it is written after the record (and not in the `-Remove` branch), and it is
       read back;
    2. **the grant itself, executed** - the exact string is taken out of the template, applied to a temporary file whose directory grants the reader
       nothing, and judged by the installation's own read-back (`Assert-AclGrants`). The control is the same file before the grant: the read-back has
       to refuse it, or the case above proves nothing.

  No administrator is needed. Exits 0 when every case holds, 1 otherwise.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File desktop\installer\test-trust-record.ps1
#>
param(
  [string]$Template = (Join-Path $PSScriptRoot 'trust-root.ps1.in'),
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) }
  else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

if (-not (Test-Path -LiteralPath $Template)) { throw ('there is no template to read at ' + $Template) }
$lines = @(Get-Content -LiteralPath $Template)
Write-Host ('reading ' + $Template + ' (' + $lines.Count + ' lines)')

# --- 1. the template ------------------------------------------------------------------------------------------------------------------------
$writeLine = -1
$grantLine = -1
$grantText = ''
$readBackLine = -1
$removeBranch = -1
$tooMuch = @()
for ($i = 0; $i -lt $lines.Count; $i++) {
  $line = $lines[$i]
  $number = $i + 1
  if ($line -match 'Set-Content -LiteralPath \$markerFile') { $writeLine = $number }
  if ($line -match 'icacls\.exe \$markerFile /grant') { $grantLine = $number; $grantText = $line.Trim() }
  if ($line -match 'S-1-5-32-545') {
    if ($line -match '\*S-1-5-32-545:\((F|M|W|RW|RX|MODIFY|FULL)\)') { $tooMuch += $number }
  }
  if ($line -match 'readable = \$false|\$sid -eq ''S-1-5-32-545''') { if ($readBackLine -lt 0) { $readBackLine = $number } }
  if ($line -match '^if \(\$Remove\)') { $removeBranch = $number }
}

# The control for the parser, so a case that cannot see its line is not green for the wrong reason.
Check 'the template still writes the record' ($writeLine -gt 0) 'no line writes $markerFile with Set-Content, so the cases below are about nothing'

Check 'the record is given a read entry for Users' (($grantLine -gt 0) -and ($grantText -match "'\*S-1-5-32-545:\(R\)'")) ('no grant of *S-1-5-32-545:(R) on $markerFile; the app reads this file as the user who signed in, and the data root grants that account nothing')

Check 'the grant is written after the record, not before it' ($grantLine -gt $writeLine) ('the grant is at line ' + $grantLine + ' and the record is written at line ' + $writeLine + '; a grant on a file that does not exist yet fails and the record is then written without it')

Check 'the grant is on the install path, not in the removal branch' ($grantLine -gt $removeBranch) ('the removal branch starts at line ' + $removeBranch + ' and the grant is at line ' + $grantLine + '; -Remove deletes the record and has nothing to grant')

Check 'nothing more than read is granted to Users' ($tooMuch.Count -eq 0) ('lines ' + ($tooMuch -join ', ') + ' grant more than read; the record tells the uninstaller which certificate to remove, so an account that can rewrite it chooses what leaves the store')

Check 'the grant is read back by SID' ($readBackLine -gt $grantLine) ('no read-back of S-1-5-32-545 after the grant; an icacls exit code says a command ran, not that the entry is there')

# --- 2. the grant itself, executed ----------------------------------------------------------------------------------------------------------
. (Join-Path $RepoRoot 'deploy\windows\native\instance-acl.ps1')

$match = [regex]::Match($grantText, "'(\*S-1-5-32-545:\(R\))'")
if (-not $match.Success) { throw 'the grant string could not be taken out of the template, so the case below would test a string this file invented' }
$entry = $match.Groups[1].Value
Write-Host ('  the entry under test: ' + $entry)

$me = '*' + ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
$work = Join-Path $env:TEMP ('kelancare-trust-record-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $work -Force | Out-Null
$record = Join-Path $work 'trusted-root.json'
try {
  # The shape of the data root: the caller's own account and nobody else, inheritance removed.
  $null = & icacls.exe $work '/inheritance:r' '/grant:r' ($me + ':(OI)(CI)F') 2>&1
  [System.IO.File]::WriteAllText($record, '{"address":"https://clinic.local"}', (New-Object System.Text.UTF8Encoding($false)))

  $refusedBefore = $false
  try { Assert-AclGrants -Path $record -Grant @($entry) } catch { $refusedBefore = $true }
  Check 'the read-back refuses the record before the grant (the control)' $refusedBefore 'the read-back passed for a record no person can open, so it cannot tell the two apart and the case below proves nothing'

  $null = & icacls.exe $record '/grant' $entry 2>&1
  $passedAfter = $true
  try { Assert-AclGrants -Path $record -Grant @($entry) } catch { $passedAfter = $false; $why = $_.Exception.Message }
  Check 'the read-back passes once the template''s own entry is applied' $passedAfter ('the entry ' + $entry + ' was applied and the installation''s read-back refused it: ' + $(if ($passedAfter) { '' } else { $why }))
}
finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($script:failures -gt 0) {
  Write-Host ('the trust record: ' + $script:failures + ' case(s) failed')
  exit 1
}
Write-Host 'the trust record: it carries a read entry for the account the app runs as, and the read-back can tell that from a record nobody can open'
exit 0
