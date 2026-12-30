#Requires -Version 5.1
<#
.SYNOPSIS
  The identity key file's grant, run against a real file on a real Windows machine.

.DESCRIPTION
  T031-03 / #1138. Everything else about this grant is tested one layer away: the TypeScript that writes the mint's own ACL, and a parser check on this
  file. Neither of those can see what `icacls` does to a file. This does: it makes a temp file, takes the account away, grants it back with the function
  the repair calls, and reads the file's own ACL - not its directory's - to see whether the entry is there.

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

if ($WorkRoot -eq '') { $WorkRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('instance-acl-' + [Guid]::NewGuid().ToString('N')) }
New-Item -ItemType Directory -Path $WorkRoot -Force | Out-Null

try {
  $key = Join-Path $WorkRoot 'identity.key'
  Set-Content -LiteralPath $key -Value 'not a real key' -Encoding ASCII
  # The account under test is this process's own: a temp file cannot be granted to a service account that a runner may not have, and the mechanism -
  # `icacls /grant <account>:R`, additive, read back from the file - is the same for either.
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name

  # 1. Start from a file this account genuinely cannot read, and prove it by reading it.
  #
  # Removing a grant is not enough on a runner: the account running the job is an administrator, and an administrator can read a file whose ACL never
  # mentioned it - so "the entry is absent" would be true while the file was still readable, and the case would prove nothing about access. An explicit
  # deny is the one thing that stops the read, so the fixture starts there and the first assertion is that the read FAILS.
  & icacls.exe $key /inheritance:r /grant:r '*S-1-5-18:(F)' | Out-Null
  & icacls.exe $key /deny ($me + ':(R)') | Out-Null
  $blocked = $false
  try { $null = Get-Content -LiteralPath $key -Raw -ErrorAction Stop } catch { $blocked = $true }
  Check 'the fixture starts from a file this account cannot read' $blocked 'the read succeeded, so the case would prove nothing about access'

  # The deny goes before the grant, or the grant would be there and the read would still fail - a deny beats an allow, which is why it cannot be left in
  # place while the grant is tested.
  & icacls.exe $key /remove:d $me | Out-Null

  # 2. The grant the repair makes, and the read it exists for.
  Grant-KeyFileReader -Path $key -Accounts @($me)
  $readable = $false
  try { $null = Get-Content -LiteralPath $key -Raw -ErrorAction Stop; $readable = $true } catch { $readable = $false }
  Check 'after the grant the account can read the file it could not read before' $readable 'the file is still refused after the grant'
  # Read the file's ACL as a structure, not as `icacls` text.
  #
  # The first run of this file read the text and picked the wrong line: `icacls` prints the file's path, and this file lives under `C:\Users\<account>\`,
  # so the path line contained the account name and the case graded the ACE that happened to sit beside it - `NT AUTHORITY\SYSTEM:(F)`. The grant was
  # correct and the check called it a failure. Parsing the printed text is the same mistake this whole change exists to remove.
  $rules = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -eq $me })
  $rights = ($rules | ForEach-Object { $_.IdentityReference.Value + ':' + $_.FileSystemRights }) -join '; '
  Check 'the grant puts a read entry for the account on the file itself' ($rules.Count -ge 1) ('the account has no allow entry, rules: ' + $rights)
  $read = [System.Security.AccessControl.FileSystemRights]::ReadData
  $write = [System.Security.AccessControl.FileSystemRights]::WriteData
  $allRead = ($rules.Count -ge 1)
  foreach ($rule in $rules) {
    if ((($rule.FileSystemRights -band $read) -eq 0) -or (($rule.FileSystemRights -band $write) -ne 0)) { $allRead = $false }
  }
  Check 'and it is read, not write' $allRead ('the rights are ' + $rights)

  # 3. Idempotent: the repair runs on every install and every update.
  Grant-KeyFileReader -Path $key -Accounts @($me)
  $again = @((Get-Acl -LiteralPath $key).Access | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -eq $me })
  Check 'running it twice leaves one entry, not two' ($again.Count -eq 1) ('the ACL has ' + $again.Count + ' entries for the account')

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
