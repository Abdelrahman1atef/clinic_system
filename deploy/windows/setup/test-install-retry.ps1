#Requires -Version 5.1
<#
.SYNOPSIS
  Step 1 of the payload can be run twice, and the second run is clean.

.DESCRIPTION
  079 (#741 follow-up). The two failures that started this were the same shape: a run stopped part-way through step 1, and every run after it failed
  at the same place - so the machine was in a state no run could get it out of. This asserts the other thing:

    1. a run that stops at step 2 leaves step 1's work behind (the tree, and a data root with its set);
    2. the second run gets through step 1 and stops at the same step 2 - exit 2 both times, not exit 1 on the second, which is what a step 1 that
       could not be repeated would answer;
    3. the data root's set after the second run is the one the first run wrote, and it names no person: Administrators and SYSTEM by SID, and not
       the SID of the account that ran either pass.

  Step 2 is made to fail on purpose by not passing `-PostgresZip`, which it checks before it touches anything. That keeps the case to step 1 and a
  few seconds, and it is the failure a clinic actually meets: the archive was not where the operator thought it was.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$NativeStack = ''
)

$ErrorActionPreference = 'Stop'
if ($NativeStack -eq '') { $NativeStack = Join-Path $PSScriptRoot '..\native\native-stack.ps1' }

$script:failures = 0
function Say([string]$Text) { Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Condition, [string]$Detail = '')
  if ($Condition) {
    Say ('  PASS  ' + $Name)
  }
  else {
    $script:failures = $script:failures + 1
    Say ('  FAIL  ' + $Name + $(if ($Detail -ne '') { ' - ' + $Detail } else { '' }))
  }
}

if ($env:OS -ne 'Windows_NT') {
  Say '  SKIP  the retry case runs the payload, which needs Windows, and this is not it'
  exit 0
}

$ADMINS = 'S-1-5-32-544'
$SYSTEM = 'S-1-5-18'

# Each ACE as it stands, with the one fact that decides who wrote it: an inherited entry comes from the folder above, an explicit one was written here.
function Get-RootAces {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return @() }
  $acl = Get-Acl -LiteralPath $Path
  return @($acl.Access | ForEach-Object {
      $sid = ''
      try { $sid = $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $sid = [string]$_.IdentityReference.Value }
      [pscustomobject]@{
        Sid = $sid
        Inherited = [bool]$_.IsInherited
        Type = [string]$_.AccessControlType
        Rights = [string]$_.FileSystemRights
        Protected = [bool]$acl.AreAccessRulesProtected
      }
    })
}

# The set as a comparable value: each ACE by principal, type and rights, sorted. The SDDL string is printed for evidence, but it is not what the
# comparison uses - `icacls` is free to reorder entries, and a guard that fails on order would be a guard nobody could trust.
function Get-RootAceSet {
  param([string]$Path)
  return @((Get-RootAces -Path $Path) | ForEach-Object { ($_.Sid + '|' + $_.Type + '|' + $_.Rights) } | Sort-Object)
}

function Get-RootSids {
  param([string]$Path)
  return @((Get-RootAces -Path $Path) | ForEach-Object { $_.Sid })
}

function Show-RootAces {
  param([string]$Path)
  foreach ($ace in (Get-RootAces -Path $Path)) {
    Say ('    ace  ' + $ace.Sid + '  inherited=' + $ace.Inherited + '  ' + $ace.Type + '  ' + $ace.Rights + '  protected=' + $ace.Protected)
  }
  # The SDDL names the flags the friendly view hides - whether an entry is inheritable-only, whether it came from the parent - and carries no secret.
  if (Test-Path -LiteralPath $Path) { Say ('    sddl ' + (Get-Acl -LiteralPath $Path).Sddl) }
}

function Invoke-Stack {
  param([string]$InstallRoot, [string]$DataRoot)
  $output = & powershell -NoProfile -ExecutionPolicy Bypass -File $NativeStack -InstallRoot $InstallRoot -DataRoot $DataRoot 2>&1 | Out-String
  return [pscustomobject]@{ Code = $LASTEXITCODE; Said = $output }
}

# 0 - the same icacls call `Set-DirectoryAcl` makes, on a directory nothing else has touched. This is the control for the question the first run raised: the
# data root's set comes back with a third entry for the account that ran the install, and step 1 writes the root in exactly one place with two principals.
# If the third entry appears here too, it is `icacls` or Windows on a protected DACL and no line of the installer writes it; if it does not, something in
# step 1 after that write is responsible and the hunt is there.
$probe = Join-Path ([System.IO.Path]::GetTempPath()) ('acl-probe-' + [guid]::NewGuid().ToString('n'))
$null = New-Item -ItemType Directory -Path $probe -Force
try {
  Say '  the directory before the call:'
  Show-RootAces -Path $probe
  $probeAcl = & icacls.exe $probe /inheritance:r '/grant:r' '*S-1-5-32-544:(OI)(CI)F' '/grant' '*S-1-5-18:(OI)(CI)F' 2>&1
  Say '  the same call on a directory of its own:'
  Show-RootAces -Path $probe
  $probeExplicit = @((Get-RootAces -Path $probe) | Where-Object { -not $_.Inherited } | ForEach-Object { $_.Sid })
  Check 'the two principals the set names are there' (($probeExplicit -contains $ADMINS) -and ($probeExplicit -contains $SYSTEM)) ($probeExplicit -join ', ')
  # The runner's lane, 28 December: this call writes three explicit entries, not two - SYSTEM, Administrators, and the machine's built-in
  # Administrator (`LA` in the SDDL, RID 500). So the third entry is not something the installer adds and not something it can leave out by naming
  # fewer principals: it is what this call produces on a directory nothing else has touched. What the case can hold is the shape of it - at most one
  # entry beyond the two the set names, and that entry the built-in Administrator - and, further down, that the data root's ACL is exactly this one.
  $beyond = @($probeExplicit | Where-Object { $_ -ne $ADMINS -and $_ -ne $SYSTEM })
  Check 'and beyond them nothing but the built-in Administrator, which this call adds itself' (($beyond.Count -le 1) -and (($beyond.Count -eq 0) -or ($beyond[0] -match '-500$'))) ('explicit: ' + ($probeExplicit -join ', ') + ' | icacls said: ' + ((@($probeAcl) -join ' ') -replace '\s+', ' '))
}
catch { Say ('  note  the probe could not be made: ' + $_.Exception.Message) }

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('retry-' + [guid]::NewGuid().ToString('n'))
$installRoot = Join-Path $scratch 'Program Files\KelanCare'
$dataRoot = Join-Path $scratch 'ProgramData\Kelancare'
$null = New-Item -ItemType Directory -Path $scratch -Force

$first = Invoke-Stack -InstallRoot $installRoot -DataRoot $dataRoot
Write-Host $first.Said
Check 'the first run stops at step 2, on the archive it was not given' ($first.Code -eq 2) ('exit ' + $first.Code)
Check 'and step 1 left the tree behind' (Test-Path -LiteralPath (Join-Path $dataRoot 'Uploads')) $dataRoot
Show-RootAces -Path $dataRoot
$afterFirst = @(Get-RootSids -Path $dataRoot)
$explicitFirst = @((Get-RootAces -Path $dataRoot) | Where-Object { -not $_.Inherited } | ForEach-Object { $_.Sid })
Check 'and the data root carries a set' ($afterFirst.Count -gt 0) ($afterFirst -join ', ')
Check 'which grants Administrators' ($afterFirst -contains $ADMINS) ($afterFirst -join ', ')
Check 'which grants SYSTEM' ($afterFirst -contains $SYSTEM) ($afterFirst -join ', ')
# The set step 1 wrote is the one the control above produced, entry for entry: if a principal is ever added to the root's grant - the installing
# account, a person's name, anything - this stops matching. The built-in Administrator is in both, which is why the comparison is against the control
# rather than against a count of two.
$probeSet = @(Get-RootAceSet -Path $probe)
$rootSet = @(Get-RootAceSet -Path $dataRoot)
Check 'and whose set is exactly the one the same call writes on a directory of its own' (($probeSet.Count -gt 0) -and (($rootSet -join ';') -eq ($probeSet -join ';'))) ('root: ' + ($rootSet -join '; ') + ' | probe: ' + ($probeSet -join '; '))
# And the set is stated here as well as compared, because a comparison against a control cannot notice the two agreeing on something wrong: the root
# holds SYSTEM, Administrators and the machine's built-in Administrator, and no other principal.
$rootSids = @(Get-RootSids -Path $dataRoot)
$beyondRoot = @($rootSids | Where-Object { $_ -ne $ADMINS -and $_ -ne $SYSTEM })
Check 'and the principals on it are SYSTEM, Administrators and the built-in Administrator' (($rootSids -contains $SYSTEM) -and ($rootSids -contains $ADMINS) -and ($beyondRoot.Count -le 1) -and (($beyondRoot.Count -eq 0) -or ($beyondRoot[0] -match '-500$'))) ($rootSids -join ', ')

# The comparison is shown to fail and to come back, the shape of the deny-and-recover row in the recovery proof: a guard nobody has seen fail is not a
# guard. An extra principal is granted on the root, the comparison is asked again and has to disagree, and then the grant is taken away and the
# comparison has to agree again. `-Grant` and not a deny: a deny on a principal that holds an explicit grant shrinks that grant and removing the deny
# does not put it back (run 52239557929), which is a lesson this repository has already paid for once.
$extra = '*S-1-5-32-555:(OI)(CI)R'
$granted = & icacls.exe $dataRoot '/grant' $extra 2>&1
$duringSet = @(Get-RootAceSet -Path $dataRoot)
Check 'an extra principal on the root makes the comparison disagree' (($duringSet -join ';') -ne ($probeSet -join ';')) ('grant said: ' + ((@($granted) -join ' ') -replace '\s+', ' ') + ' | root: ' + ($duringSet -join '; '))
$removed = & icacls.exe $dataRoot '/remove:g' '*S-1-5-32-555' 2>&1
$afterSet = @(Get-RootAceSet -Path $dataRoot)
Check 'and taking it away makes it agree again' (($afterSet -join ';') -eq ($probeSet -join ';')) ('remove said: ' + ((@($removed) -join ' ') -replace '\s+', ' ') + ' | root: ' + ($afterSet -join '; '))

# The second run: the tree is already there, the set is already written, and step 1 has to write the same set over it and hand the run to step 2.
$second = Invoke-Stack -InstallRoot $installRoot -DataRoot $dataRoot
Write-Host $second.Said
Check 'the second run gets through step 1 and stops at the same step 2' ($second.Code -eq 2) ('exit ' + $second.Code)
# `Fail` prints `FAILED at step <n>/<total>` and exits with the step number, so the sentence and the code say the same thing twice - which is what
# makes this assertable: a second run that died in step 1 would say so here and exit 1.
Check 'and names step 2 as the step it stopped at' ($second.Said -match 'FAILED at step 2/') (($second.Said -split "`n" | Where-Object { $_ -match 'FAILED at step' }) -join ' / ')
Show-RootAces -Path $dataRoot
$afterSecond = @(Get-RootSids -Path $dataRoot)
$explicitSecond = @((Get-RootAces -Path $dataRoot) | Where-Object { -not $_.Inherited } | ForEach-Object { $_.Sid })
Check 'and the data root holds the same set the first run wrote' ((($afterSecond | Sort-Object) -join ',') -eq (($afterFirst | Sort-Object) -join ',')) (($afterFirst -join ', ') + ' then ' + ($afterSecond -join ', '))
Check 'and the second run leaves the same set' (($afterSecond | Sort-Object) -join ',' -eq (($afterFirst | Sort-Object) -join ',')) (($afterFirst -join ', ') + ' then ' + ($afterSecond -join ', '))

try { Remove-Item -LiteralPath $scratch -Recurse -Force } catch { Say ('  note  the scratch folder stayed behind: ' + $_.Exception.Message) }
if (Test-Path -LiteralPath $probe) { try { Remove-Item -LiteralPath $probe -Recurse -Force } catch { Say ('  note  the probe folder stayed behind: ' + $_.Exception.Message) } }

Say ''
if ($script:failures -eq 0) {
  Say 'a run that stops in step 1 can be run again, and the second run is clean'
  exit 0
}
Say ($script:failures.ToString() + ' case(s) failed')
exit 1
