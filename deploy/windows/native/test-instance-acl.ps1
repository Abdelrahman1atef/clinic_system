#Requires -Version 5.1
<#
.SYNOPSIS
  The identity key file's grant, run against a real file on a real Windows machine.

.DESCRIPTION
  T031-03 / #1138. Everything else about this grant is tested one layer away: the TypeScript that writes the mint's own ACL, and a parser check on this
  file. Neither of those can see what `icacls` does to a file. This does: it makes a temp file, cuts it off its directory, grants the account with the
  function the repair calls, and reads the file's own ACL - not its directory's - to see whether the rule is there and what it allows.

  It grades the ACL, not the access. The account a runner has is an administrator, and an administrator can read a file whatever its ACL says, so an
  access-based before/after on this machine proves nothing about the grant. Access is proven on #1137, by the service account that has to do the restore.

  Off Windows it says so and exits 0: `icacls` does not exist there and the file's protection is its mode, which is a different claim.

  Exit codes: 0 every case holds, 1 a case failed, 2 the platform has no ACL to test.
#>
param(
  [string]$WorkRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# `$env:OS`, not `$IsWindows`: the lane runs this with Windows PowerShell 5.1, which has no `$IsWindows` at all, and under `Set-StrictMode` reading it
# is an error rather than `$null` - which is how this file failed its first run on the machine it exists for.
if ($env:OS -ne 'Windows_NT') {
  Write-Output 'the key file grant: skipped - this is not Windows, where the ACL exists'
  exit 0
}

. (Join-Path $PSScriptRoot 'instance-acl.ps1')

$script:failures = 0
function Check { param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Output ('  PASS  ' + $Name) } else { Write-Output ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

# The rule's account as a SID, so a rule written by name and a rule written by SID are the same rule to this file. An identity that cannot be translated
# (an orphaned SID from another machine) is its own string, so it never matches the account under test.
function SidOf { param($Rule)
  try { return $Rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { return [string]$Rule.IdentityReference.Value }
}

if ($WorkRoot -eq '') { $WorkRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('instance-acl-' + [Guid]::NewGuid().ToString('N')) }
New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null

try {
  $key = Join-Path $WorkRoot 'identity.key'
  Set-Content -LiteralPath $key -Value 'not a real key' -Encoding ASCII
  # The account under test is this process's own: a temp file cannot be granted to a service account that a runner may not have, and the mechanism -
  # `icacls /grant <account>:R`, additive, read back from the file - is the same for either.
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name

  # 1. The file the repair is responsible for: cut off its directory, with no rule for the account on it yet.
  #
  # What this file can and cannot prove, said once: it grades the ACL the repair writes, not the access that ACL produces. The account a runner has is an
  # administrator, and an administrator can read a file whatever its ACL says - the two earlier runs of this case proved that the hard way, first by
  # grading an inherited `FullControl` as if it were the grant, then by showing that removing a deny restored a read the grant had nothing to do with.
  # Access is proven where it actually matters: the restore on #1137, by the service account that has to do it. Here the claim is narrower and checkable:
  # the file carries an explicit, non-inherited allow rule for the account, with read rights and not write, and no rule at all before the grant.
  $cut = & icacls.exe $key /inheritance:r /grant:r '*S-1-5-18:(F)' 2>&1
  if ($LASTEXITCODE -ne 0) { throw ('the fixture could not cut the file off its directory: ' + (($cut | Out-String).Trim())) }
  $cutAcl = Get-Acl -LiteralPath $key
  $inherited = @($cutAcl.Access | Where-Object { $_.IsInherited })
  Check 'the fixture file inherits nothing, so what it allows is only what is written on it' (($cutAcl.AreAccessRulesProtected) -and ($inherited.Count -eq 0)) ('protected=' + $cutAcl.AreAccessRulesProtected + ', inherited rules=' + $inherited.Count)

  $meSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $explicitFor = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and (-not $_.IsInherited) -and (SidOf $_) -eq $meSid })
  Check 'before the grant the file has no allow rule for the account' ($explicitFor.Count -eq 0) ('the file already allows it ' + $explicitFor.Count + ' times')

  # 2. The grant the repair makes.
  Grant-KeyFileReader -Path $key -Accounts @($me)
  $rules = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and (-not $_.IsInherited) -and (SidOf $_) -eq $meSid })
  $rights = ($rules | ForEach-Object { $_.IdentityReference.Value + ':' + $_.FileSystemRights }) -join '; '
  # Read as a structure, not as `icacls` text: the first run of this file parsed the text, and the file's own path contains the account name, so it graded
  # the ACE printed beside the path instead of the account's.
  Check 'the grant puts one explicit allow rule for the account on the file itself' ($rules.Count -eq 1) ('the account has ' + $rules.Count + ' explicit allow rules, rights: ' + $rights)
  $read = [System.Security.AccessControl.FileSystemRights]::ReadData
  $write = [System.Security.AccessControl.FileSystemRights]::WriteData
  $allRead = ($rules.Count -ge 1)
  foreach ($rule in $rules) {
    if ((($rule.FileSystemRights -band $read) -eq 0) -or (($rule.FileSystemRights -band $write) -ne 0)) { $allRead = $false }
  }
  Check 'and it is read, not write' $allRead ('the rights are ' + $rights)

  # 3. Idempotent: the repair runs on every install and every update.
  Grant-KeyFileReader -Path $key -Accounts @($me)
  $again = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and (-not $_.IsInherited) -and (SidOf $_) -eq $meSid })
  Check 'running it twice leaves one rule, not two' ($again.Count -eq 1) ('the ACL has ' + $again.Count + ' explicit allow rules for the account')

  # 4. A name that cannot be resolved is a failure, not a silent no-op.
  $threw = $false
  try { Grant-KeyFileReader -Path $key -Accounts @('NT SERVICE\this-service-does-not-exist') } catch { $threw = $true }
  Check 'an account that cannot be resolved throws instead of reporting success' $threw 'the call returned without throwing'
}
finally {
  Remove-Item -LiteralPath $WorkRoot -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Write-Output ''
  Write-Output ('the key file grant: ' + $script:failures + ' case(s) failed')
  exit 1
}
Write-Output ''
Write-Output 'the key file grant: every case holds'
exit 0
