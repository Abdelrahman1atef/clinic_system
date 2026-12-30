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

  # 1. Start from a file that does not name it: the state the mint leaves, because `/inheritance:r` cut the directory's entry.
  $removed = & icacls.exe $key /remove:g $me 2>&1
  $before = (& icacls.exe $key | Out-String)
  Check 'the file starts without the entry, which is the state that failed the proof' (-not $before.Contains($me)) ('the ACL is ' + $before)

  # 2. The grant the repair makes.
  Grant-KeyFileReader -Path $key -Accounts @($me)
  $after = (& icacls.exe $key | Out-String)
  Check 'the grant puts a read entry for the account on the file itself' ($after.Contains($me)) ('the ACL is ' + $after)
  Check 'and it is read, not write' (($after -split "`r?`n" | Where-Object { $_.Contains($me) } | Select-Object -First 1) -match '\(R\)|\(RX\)') ('the entry reads ' + (($after -split "`r?`n" | Where-Object { $_.Contains($me) } | Select-Object -First 1)))

  # 3. Idempotent: the repair runs on every install and every update.
  Grant-KeyFileReader -Path $key -Accounts @($me)
  $again = (& icacls.exe $key | Out-String)
  $entries = @($again -split "`r?`n" | Where-Object { $_.Contains($me) })
  Check 'running it twice leaves one entry, not two' ($entries.Count -eq 1) ('the ACL has ' + $entries.Count + ' entries for the account')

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
