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

$userName = $null
try {
  $key = Join-Path $WorkRoot 'identity.key'
  Set-Content -LiteralPath $key -Value 'not a real key' -Encoding ASCII

  # 1. The principal under test is an account made for this file, not the runner's own.
  #
  # The runner's account is an administrator, and Windows stamps a `CREATOR OWNER` rule onto a new file as an explicit `FullControl` ACE for whoever created
  # it - the same account the repair would grant to. Grading that file would grade the account's own creation ACE, and `icacls /grant <account>:R` merges
  # read into it rather than replacing it. A standard local user has no rule on the file at all, so every case below is about the grant and nothing else.
  $userName = 'clinic-acl-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
  # The password exists only in this process: it is never written to a file, printed, or passed to anything that logs, because this runs on a shared
  # runner whose output is published on the pull request. `New-LocalUser` refuses a password the policy rejects; the value is upper, lower, digit and
  # symbol by construction so the default policy accepts it.
  $password = ConvertTo-SecureString ('Acl!' + [Guid]::NewGuid().ToString('N') + 'aZ9') -AsPlainText -Force
  New-LocalUser -Name $userName -Password $password -PasswordNeverExpires -AccountNeverExpires -Description 'created by test-instance-acl.ps1, deleted by it' | Out-Null
  $created = Get-LocalUser -Name $userName -ErrorAction SilentlyContinue
  if ($null -eq $created) { throw ('the fixture could not create the account ' + $userName) }
  # The point of the account is that it has no inherited privilege, so that is asserted rather than assumed: `New-LocalUser` puts the account in Users,
  # and if that ever changes the cases below would grade an administrator's own access again. The group is named by SID (S-1-5-32-544) because the
  # group's name is localised on a clinic's Windows and the runner's is not.
  $admins = @(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue | Where-Object { $_.SID.Value -eq $created.SID.Value })
  Check 'the account under test is not an administrator' ($admins.Count -eq 0) ('it is in Administrators ' + $admins.Count + ' times')

  # The file is cut off its directory as well, so no inherited rule can appear for the account later.
  $cut = & icacls.exe $key /inheritance:r /grant:r '*S-1-5-18:(F)' 2>&1
  if ($LASTEXITCODE -ne 0) { throw ('the fixture could not cut the file off its directory: ' + (($cut | Out-String).Trim())) }
  $cutAcl = Get-Acl -LiteralPath $key
  $inherited = @($cutAcl.Access | Where-Object { $_.IsInherited })
  Check 'the fixture file inherits nothing, so what it allows is only what is written on it' (($cutAcl.AreAccessRulesProtected) -and ($inherited.Count -eq 0)) ('protected=' + $cutAcl.AreAccessRulesProtected + ', inherited rules=' + $inherited.Count)

  $testSid = $created.SID.Value
  $explicitFor = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and (-not $_.IsInherited) -and (SidOf $_) -eq $testSid })
  Check 'before the grant the file has no allow rule for the account' ($explicitFor.Count -eq 0) ('the file already allows it ' + $explicitFor.Count + ' times')

  # 2. The grant the repair makes.
  Grant-KeyFileReader -Path $key -Accounts @($userName)
  $rules = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and (-not $_.IsInherited) -and (SidOf $_) -eq $testSid })
  $rights = ($rules | ForEach-Object { $_.IdentityReference.Value + ':' + $_.FileSystemRights }) -join '; '
  # Read as a structure, not as `icacls` text: an earlier version of this file parsed the text, and the file's own path contains the account name, so it
  # graded the ACE printed beside the path instead of the account's.
  Check 'the grant puts one explicit allow rule for the account on the file itself' ($rules.Count -eq 1) ('the account has ' + $rules.Count + ' explicit allow rules, rights: ' + $rights)
  $read = [System.Security.AccessControl.FileSystemRights]::ReadData
  $write = [System.Security.AccessControl.FileSystemRights]::WriteData
  $allRead = ($rules.Count -ge 1)
  foreach ($rule in $rules) {
    if ((($rule.FileSystemRights -band $read) -eq 0) -or (($rule.FileSystemRights -band $write) -ne 0)) { $allRead = $false }
  }
  Check 'and it is read, not write' $allRead ('the rights are ' + $rights)

  # 3. Idempotent: the repair runs on every install and every update.
  Grant-KeyFileReader -Path $key -Accounts @($userName)
  $again = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and (-not $_.IsInherited) -and (SidOf $_) -eq $testSid })
  Check 'running it twice leaves one rule, not two' ($again.Count -eq 1) ('the ACL has ' + $again.Count + ' explicit allow rules for the account')

  # 4. A name that cannot be resolved is a failure, not a silent no-op.
  $threw = $false
  try { Grant-KeyFileReader -Path $key -Accounts @('NT SERVICE\this-service-does-not-exist') } catch { $threw = $true }
  Check 'an account that cannot be resolved throws instead of reporting success' $threw 'the call returned without throwing'
}
finally {
  # A leaked local account on a shared runner breaks an unrelated job later, so a cleanup that does not clean up is a failed case, not a warning.
  if ($null -ne $userName) {
    $removed = $true
    try { Remove-LocalUser -Name $userName -ErrorAction Stop } catch { $removed = $false }
    $left = Get-LocalUser -Name $userName -ErrorAction SilentlyContinue
    Check 'the account the fixture made is gone' ($removed -and ($null -eq $left)) ('Remove-LocalUser failed=' + (-not $removed) + ', the account still exists=' + ($null -ne $left))
  }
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
