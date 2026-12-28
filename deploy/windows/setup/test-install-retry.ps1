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
  $probeAcl = & icacls.exe $probe /inheritance:r '/grant:r' '*S-1-5-32-544:(OI)(CI)F' '/grant' '*S-1-5-18:(OI)(CI)F' 2>&1
  Say '  the same call on a directory of its own:'
  Show-RootAces -Path $probe
  $probeExplicit = @((Get-RootAces -Path $probe) | Where-Object { -not $_.Inherited } | ForEach-Object { $_.Sid })
  Check 'the two principals the set names are there' (($probeExplicit -contains $ADMINS) -and ($probeExplicit -contains $SYSTEM)) ($probeExplicit -join ', ')
  Check 'and nothing else is written by that call' ($probeExplicit.Count -eq 2) ('explicit: ' + ($probeExplicit -join ', ') + ' | icacls said: ' + ((@($probeAcl) -join ' ') -replace '\s+', ' '))
}
finally {
  try { Remove-Item -LiteralPath $probe -Recurse -Force } catch { Say ('  note  the probe folder stayed behind: ' + $_.Exception.Message) }
}

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('retry-' + [guid]::NewGuid().ToString('n'))
$installRoot = Join-Path $scratch 'Program Files\KelanCare'
$dataRoot = Join-Path $scratch 'ProgramData\Kelancare'
$ownSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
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
# The explicit entries are what step 1 wrote; an inherited one would be the folder above's doing and the ACL is protected, so this is the whole set.
Check 'and whose explicit entries name no person' (-not ($explicitFirst -contains $ownSid)) ('explicit: ' + ($explicitFirst -join ', ') + ' | all: ' + ($afterFirst -join ', '))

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
Check 'and still names no person' (-not ($explicitSecond -contains $ownSid)) ('explicit: ' + ($explicitSecond -join ', ') + ' | all: ' + ($afterSecond -join ', '))

try { Remove-Item -LiteralPath $scratch -Recurse -Force } catch { Say ('  note  the scratch folder stayed behind: ' + $_.Exception.Message) }

Say ''
if ($script:failures -eq 0) {
  Say 'a run that stops in step 1 can be run again, and the second run is clean'
  exit 0
}
Say ($script:failures.ToString() + ' case(s) failed')
exit 1
