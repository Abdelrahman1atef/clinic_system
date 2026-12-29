#Requires -Version 5.1
<#
.SYNOPSIS
  Proves that the fence's grant is read whole and replaced whole, and that the operator's probe says so when it cannot read it at all.

.DESCRIPTION
  079 (#1042, #1109). `service-control.ps1` reads and writes one account's ACEs in a service's security descriptor. It matched
  `(A;;RIGHTS;;;SID)`, once: an ACE that carries inheritance flags was neither read nor replaced, and a second ACE for the same account was never looked
  at. Windows grants the union of all of them, so a grant wider than the three rights could sit there while every check answered `LCRPWP`.

    1  the read       one ACE, an ACE with flags, two ACEs, an ACE that is only passed on to children, another account's ACE, and no ACE at all;
    2  the grant      after it the account has one ACE and it is the three rights, whatever was there before - and everybody else's ACEs are untouched;
    3  the probe      `assert-service-access.ps1` in a tree without `service-control.ps1` reports a finding and still prints its summary.

  Cases 1 and 2 run the shipped functions against stand-ins for `sc.exe` and `Get-Service`, and refuse to run if either is still Windows' own, so nothing
  here touches a service. `test-service-control.ps1` is the half that does, on a machine that is an administrator's.

.PARAMETER ProveItBites
  Runs the cases against a copy with one defect put back and requires the case that exists for it to fail.

.PARAMETER Mutant
  Which defect: `flags`, ACEs with flags are not matched; `first`, only the first ACE is read; `unguarded`, the probe loads the file without looking for it.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\recovery\test-service-grant.ps1
  powershell -ExecutionPolicy Bypass -File deploy\windows\recovery\test-service-grant.ps1 -ProveItBites -Mutant first
#>
param([switch]$ProveItBites, [ValidateSet('flags', 'first', 'unguarded')][string]$Mutant = 'flags')

$ErrorActionPreference = 'Stop'
$failures = 0
$failedCases = New-Object 'System.Collections.Generic.List[string]'
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$What, [bool]$Holds, [string]$Detail)
  if ($Holds) { Say ('  ok   ' + $What) }
  else { Say ('  FAIL ' + $What + ' - ' + $Detail); $script:failures = $script:failures + 1; $script:failedCases.Add($What) }
}

$windows = Split-Path -Parent $PSScriptRoot
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('service-grant-' + [System.Guid]::NewGuid().ToString('N'))
# A tree of its own, with the three files the probe is made of and nothing else: case 3 takes one away.
foreach ($directory in @('recovery', 'setup', 'native', 'data')) { New-Item -ItemType Directory -Path (Join-Path $scratch $directory) -Force | Out-Null }
$grantFile = Join-Path $scratch 'recovery\service-control.ps1'
$probeFile = Join-Path $scratch 'setup\assert-service-access.ps1'
Copy-Item -LiteralPath (Join-Path $windows 'recovery\service-control.ps1') -Destination $grantFile
Copy-Item -LiteralPath (Join-Path $windows 'setup\assert-service-access.ps1') -Destination $probeFile
Copy-Item -LiteralPath (Join-Path $windows 'native\instance-acl.ps1') -Destination (Join-Path $scratch 'native\instance-acl.ps1')

function Edit-Copy {
  param([string]$Path, [string]$Find, [string]$Put)
  $source = [System.IO.File]::ReadAllText($Path)
  $broken = $source.Replace($Find, $Put)
  if ($broken -ceq $source) { throw ((Split-Path -Leaf $Path) + ' no longer carries the line this mutant changes, so it would prove nothing: ' + $Find) }
  [System.IO.File]::WriteAllText($Path, $broken, (New-Object System.Text.UTF8Encoding($true)))
}

try {
  if ($ProveItBites) {
    if ($Mutant -eq 'flags') { Edit-Copy -Path $grantFile -Find '\(A;([A-Z]*);' -Put '\(A;();' }
    if ($Mutant -eq 'first') { Edit-Copy -Path $grantFile -Find 'foreach ($ace in (Get-AccountAces -Sddl $sddl -Sid $sid)) {' -Put 'foreach ($ace in @(Get-AccountAces -Sddl $sddl -Sid $sid | Select-Object -First 1)) {' }
    if ($Mutant -eq 'unguarded') { Edit-Copy -Path $probeFile -Find 'if (-not (Test-Path -LiteralPath $serviceControl)) {' -Put 'if ($false) {' }
  }

  . $grantFile

  # One service, and its descriptor as a string: what `sc.exe` would have read and written.
  $machine = @{ Sddl = '' }
  function sc.exe {
    if ($args[0] -eq 'sdshow') { $global:LASTEXITCODE = 0; return $machine.Sddl }
    if ($args[0] -eq 'sdset') { $machine.Sddl = [string]$args[2]; $global:LASTEXITCODE = 0; return '[SC] SetServiceObjectSecurity SUCCESS' }
    $global:LASTEXITCODE = 87
    return ('this stand-in does not know ' + ($args -join ' '))
  }
  function Get-Service { [CmdletBinding()] param([string]$Name) return [pscustomobject]@{ Name = $Name } }
  $real = @(@('sc.exe', 'Get-Service') | Where-Object { (Get-Command -Name $_ | Select-Object -First 1).CommandType -ne 'Function' })
  if ($real.Count -gt 0) { throw ('these cases would have reached this machine''s own services through ' + ($real -join ', ')) }

  $account = 'NT SERVICE\clinic-recovery'
  $sid = Resolve-ServiceAccountSid $account
  $other = Resolve-ServiceAccountSid 'NT SERVICE\clinic-api'
  # 0x34 is written here rather than read from the file under test: query status 0x4, start 0x10, stop 0x20. Full control is GA, 0x10000000.
  $three = 0x34
  $full = 0x10000000
  $before = 'D:(D;;DC;;;WD)(A;;CCLCSWRPWPDTLOCRRC;;;SY)(A;CI;LCRP;;;' + $other + ')'
  $after = 'S:(AU;FA;CCDCLCSWRPWPDTLOCRSDRCWDWO;;;WD)'

  Say '1  the read is the union of what the account is granted'
  foreach ($case in @(
      @{ Name = 'the grant as this product writes it'; Aces = '(A;;LCRPWP;;;SID)'; Mask = $three },
      @{ Name = 'the same rights in an ACE with flags'; Aces = '(A;OICI;LCRPWP;;;SID)'; Mask = $three },
      @{ Name = 'full control in a second ACE'; Aces = '(A;;LCRPWP;;;SID)(A;;GA;;;SID)'; Mask = ($three -bor $full) },
      @{ Name = 'full control in a second ACE with flags'; Aces = '(A;;LCRPWP;;;SID)(A;CI;GA;;;SID)'; Mask = ($three -bor $full) },
      @{ Name = 'the three rights split over two ACEs'; Aces = '(A;;LC;;;SID)(A;CI;RPWP;;;SID)'; Mask = $three },
      @{ Name = 'an ACE that is only for children grants nothing here'; Aces = '(A;CIIO;LCRPWP;;;SID)'; Mask = 0 },
      @{ Name = 'and CIOI is not that flag, though its letters contain it'; Aces = '(A;CIOI;LCRPWP;;;SID)'; Mask = $three },
      @{ Name = 'no ACE for the account'; Aces = ''; Mask = 0 }
    )) {
    $machine.Sddl = $before + $case.Aces.Replace('SID', $sid) + $after
    $read = 'nothing: it threw'
    try { $read = Get-ServiceControlMask -Name 'clinic-gateway' -Account $account } catch { $read = 'an exception: ' + $_.Exception.Message }
    Check $case.Name ([string]$read -eq [string]$case.Mask) ('read ' + $read + ', and Windows grants ' + $case.Mask)
  }
  # `sc.exe` writes a mask it has no letters for as a number. This file does not translate one, so it has to stop on it: "nothing" would be an answer.
  $machine.Sddl = $before + '(A;;0x1f03ff;;;' + $sid + ')' + $after
  $said = ''
  try { $said = 'read ' + (Get-ServiceControlMask -Name 'clinic-gateway' -Account $account) } catch { $said = 'refused: ' + $_.Exception.Message }
  Check 'rights written as a number are refused, not read as nothing' ($said -match '^refused: .*0x1f03ff') $said

  Say '2  the grant leaves one ACE for the account, and it is the three rights'
  foreach ($case in @(
      @{ Name = 'nothing there before'; Aces = '' },
      @{ Name = 'the grant already there'; Aces = '(A;;LCRPWP;;;SID)' },
      @{ Name = 'full control without flags'; Aces = '(A;;GA;;;SID)' },
      @{ Name = 'full control with flags'; Aces = '(A;CI;GA;;;SID)' },
      @{ Name = 'full control in rights written as a number'; Aces = '(A;;0xf03ff;;;SID)' },
      @{ Name = 'three ACEs of three shapes'; Aces = '(A;;LC;;;SID)(A;CI;GA;;;SID)(A;CIIO;GA;;;SID)' }
    )) {
    $machine.Sddl = $before + $case.Aces.Replace('SID', $sid) + $after
    $said = ''
    try { $null = Grant-ServiceControl -Services @('clinic-gateway') -Account $account } catch { $said = $_.Exception.Message }
    # Counted in the descriptor itself, by SID and nothing else, so this does not rest on the reader the grant uses.
    $mine = @([regex]::Matches($machine.Sddl, '\([^()]*' + [regex]::Escape($sid) + '[^()]*\)') | ForEach-Object { $_.Value.Replace($sid, 'SID') })
    Check ('replaced: ' + $case.Name) ($said -eq '' -and ($mine -join '') -eq '(A;;LCRPWP;;;SID)') ('the account now has ' + ($mine -join '') + ' ' + $said)
    $rest = $machine.Sddl.Replace('(A;;LCRPWP;;;' + $sid + ')', '')
    Check ('and nobody else''s ACE moved: ' + $case.Name) ($rest -eq ($before + $after)) ('the rest of the descriptor is ' + $rest)
  }

  Say '3  the probe says it cannot read the grant, instead of stopping'
  # Three services every Windows has, in the clinic's three places: with none installed the probe stops long before the grant, and this case would be
  # about that. `-SkipWriteProbe` keeps it to reading. What it finds out about the three is not this case's business - it reads the lines about the file.
  function Invoke-Probe {
    $summary = $env:GITHUB_STEP_SUMMARY
    $env:GITHUB_STEP_SUMMARY = ''
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      $lines = @(& powershell -NoProfile -ExecutionPolicy Bypass -File $probeFile -DataRoot (Join-Path $scratch 'data') -SkipWriteProbe -ApiServiceNames 'EventLog' -GatewayServiceNames 'Dnscache' -RecoveryServiceNames 'Schedule' 2>&1 | ForEach-Object { "$_" })
      return [pscustomobject]@{
        Code    = $LASTEXITCODE
        Missing = @($lines | Where-Object { $_ -match '^\s+FAIL  ' -and $_ -match 'service-control\.ps1 is not' }).Count
        Asked   = @($lines | Where-Object { $_ -match 'NT SERVICE\\Schedule may (not |query, )?stop and start (EventLog|Dnscache)' }).Count
        Closing = @($lines | Where-Object { $_ -match '^the services cannot reach what they need: \d+ finding' }).Count
        Last    = [string]($lines | Select-Object -Last 1)
      }
    }
    finally { $ErrorActionPreference = $previous; $env:GITHUB_STEP_SUMMARY = $summary }
  }
  $with = Invoke-Probe
  Check 'with the file, the probe reaches the grant and asks about it' ($with.Asked -eq 2 -and $with.Missing -eq 0) ('rows about the grant: ' + $with.Asked + ', lines about a missing file: ' + $with.Missing + ', the last line was: ' + $with.Last)
  Remove-Item -LiteralPath $grantFile -Force
  $without = Invoke-Probe
  Check 'the missing file is a finding' ($without.Missing -eq 1) ('lines that say so: ' + $without.Missing + ', the last line was: ' + $without.Last)
  Check 'and the summary is still printed' ($without.Closing -eq 1 -and $without.Code -eq 1) ('exit ' + $without.Code + ', summary lines ' + $without.Closing)
}
finally { Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue }

if ($ProveItBites) {
  $expected = 'the same rights in an ACE with flags'
  if ($Mutant -eq 'first') { $expected = 'full control in a second ACE' }
  if ($Mutant -eq 'unguarded') { $expected = 'the missing file is a finding' }
  if (-not $failedCases.Contains($expected)) {
    Say ('the cases do not see the defect "' + $Mutant + '" they exist for: ' + $failures + ' failed, and none of them is "' + $expected + '"')
    exit 1
  }
  Say ('the cases bite: ' + $failures + ' failed against the mutant "' + $Mutant + '", including "' + $expected + '"')
  exit 0
}
if ($failures -gt 0) { Say ($failures.ToString() + ' case(s) failed'); exit 1 }
Say 'the grant is read whole and replaced whole, and the probe reports a machine it cannot ask'
exit 0
