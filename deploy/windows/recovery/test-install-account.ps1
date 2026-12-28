<#
  079 (#1042): the recovery installer's own account, and only that one.

  `install-recovery-service.ps1` used one variable, `$account`, for the recovery account and then for each of the clinic's API accounts in a loop over
  `$ApiAccounts`. After that loop the name meant `NT SERVICE\clinic-worker`, and two things downstream read it: the installation marker
  (`Recovery\installed.json`, `account = $account`), and - on #1041 - the read-back that asks each service's descriptor whether the recovery account may
  stop and start it. The marker recorded the wrong account on every installation, and the read-back asked about an account that is not the fence's, which
  failed an install whose grant was correct.

  This is a static case, because the file installs a Windows service and cannot be run for a unit test. It reads the script as text and asserts the one
  property that was broken: the variable that means "the recovery account" is assigned from `$RecoveryAccounts` and is never re-bound by another loop.

  Run with `-Path` to point it at another copy - that is how the fail-proof below was taken, against the file as it was before the fix:

      powershell -File test-install-account.ps1 -Path <a copy with `foreach ($account in $ApiAccounts)` in it>

  and it exits 1 naming the line.
#>
param([string]$Path = (Join-Path $PSScriptRoot 'install-recovery-service.ps1'))

$ErrorActionPreference = 'Stop'
$script:failures = 0
function Check([string]$What, [bool]$Passed, [string]$Detail) {
  if ($Passed) { Write-Host ('  ok    ' + $What) }
  else { Write-Host ('  FAIL  ' + $What + ' - ' + $Detail); $script:failures++ }
}

if (-not (Test-Path -LiteralPath $Path)) { throw ('there is no installer to read at ' + $Path) }
$lines = @(Get-Content -LiteralPath $Path)
Write-Host ('reading ' + $Path + ' (' + $lines.Count + ' lines)')

# The assignment the marker depends on, and the control that says this parser found it: a case that cannot see the line it is about is green for the
# wrong reason, so the row below fails if the line is gone rather than passing quietly.
$assignments = @()
$rebound = @()
$marker = @()
for ($i = 0; $i -lt $lines.Count; $i++) {
  $line = $lines[$i]
  $number = $i + 1
  if ($line -match '^\s*\$account\s*=') { $assignments += [pscustomobject]@{ Number = $number; Text = $line.Trim() } }
  if ($line -match 'foreach\s*\(\s*\$account\b') { $rebound += [pscustomobject]@{ Number = $number; Text = $line.Trim() } }
  if ($line -match 'account\s*=\s*\$account\b') { $marker += [pscustomobject]@{ Number = $number; Text = $line.Trim() } }
}

Check 'the installer names the recovery account once' ($assignments.Count -eq 1) (($assignments | ForEach-Object { $_.Number.ToString() + ': ' + $_.Text }) -join '; ')
if ($assignments.Count -ge 1) {
  Check 'and it is the recovery account' ($assignments[0].Text -match '\$RecoveryAccounts\[0\]') ('line ' + $assignments[0].Number + ' reads: ' + $assignments[0].Text)
}
Check 'no loop re-binds it to another account' ($rebound.Count -eq 0) (($rebound | ForEach-Object { 'line ' + $_.Number + ': ' + $_.Text }) -join '; ')
Check 'the installation marker writes that account' ($marker.Count -ge 1) 'no line writes `account = $account`, so this case is not reading the marker it exists for'

# The loop it used to collide with is still there, under its own name - otherwise the rows above would be green on a file that had simply lost the loop.
$apiLoop = @()
for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match 'foreach\s*\(\s*\$apiAccount\s+in\s+\$ApiAccounts') { $apiLoop += ($i + 1) } }
Check 'the clinic accounts are still looped over, under their own name' ($apiLoop.Count -eq 1) ('foreach ($apiAccount in $ApiAccounts) is at ' + ($apiLoop -join ', '))

if ($script:failures -gt 0) { Write-Host ('FAILED: ' + $script:failures + ' finding(s)'); exit 1 }
Write-Host 'PASSED: the recovery account is the one the installer names, records and reads back.'
exit 0
