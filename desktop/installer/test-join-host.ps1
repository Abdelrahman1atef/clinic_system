#Requires -Version 5.1
<#
.SYNOPSIS
  The joining machine's cases: what an address may be, how a fingerprint is written, and when two of them are the same one.

.DESCRIPTION
  T029 (079 WP-06). `join-host.ps1` cannot be run in a lane that has no host to join, so the part that has to be right lives in `join-lib.ps1` and is
  run here: the address rules (the same ones the build applies), the fingerprint's shape and its agreement with the platform's own value, the
  comparison that carries the trust argument, and the record the shell reads.

  What this does not prove, said out loud: that a real host answers the exchange, that a real certificate is served, or that the callback compiles
  on a machine that has never run this product. Those are the Windows job's, and `join-host.ps1` is what it runs.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory.
#>
param(
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

. (Join-Path $PSScriptRoot 'join-lib.ps1')

$work = Join-Path ([System.IO.Path]::GetTempPath()) ('join-host-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
try {
  # --- the address ---------------------------------------------------------------------------------------------------------------
  foreach ($address in @('https://clinic.local', 'https://smile.kelancare.app', 'https://clinic.local:8443', '  https://clinic.local/  ')) {
    $checked = Test-JoinAddress -Address $address
    Check ('an https origin is accepted: ' + $address) ($checked.Ok -and $checked.Address -notmatch '/$') ('it answered ' + ($checked | ConvertTo-Json -Compress))
  }
  foreach ($case in @(
    @{ Value = ''; Problem = 'missing' },
    @{ Value = 'http://clinic.local'; Problem = 'not-an-https-origin' },
    @{ Value = 'https://clinic.local/app'; Problem = 'not-an-https-origin' },
    @{ Value = 'https://user:pw@clinic.local'; Problem = 'not-an-https-origin' },
    @{ Value = 'clinic.local'; Problem = 'not-an-https-origin' }
  )) {
    $checked = Test-JoinAddress -Address $case.Value
    Check ('refused with its own name: "' + $case.Value + '"') ((-not $checked.Ok) -and ($checked.Problem -eq $case.Problem)) ('it answered ' + ($checked | ConvertTo-Json -Compress))
  }

  # --- the fingerprint -----------------------------------------------------------------------------------------------------------
  # A certificate this test mints for itself, so the expected value comes from the platform rather than from the function under test.
  $certificate = New-SelfSignedCertificate -DnsName 'clinic.local' -CertStoreLocation 'Cert:\CurrentUser\My' -KeyExportPolicy Exportable -NotAfter (Get-Date).AddDays(1)
  try {
    $der = $certificate.GetRawCertData()
    $ours = Get-Fingerprint256 -Der $der
    $platform = ([System.Security.Cryptography.X509Certificates.X509Certificate2]::new($der)).GetCertHashString('SHA256')
    $platformColons = (($platform -split '(.{2})' | Where-Object { $_ -ne '' }) -join ':')
    Check 'the fingerprint is the platform''s own SHA-256, written with colons' ($ours -eq $platformColons) ('ours ' + $ours + ', the platform ' + $platformColons)
    Check 'it is upper-case, colon-separated pairs' (($ours -match '^[0-9A-F]{2}(:[0-9A-F]{2}){31}$')) ('it is ' + $ours)
    Check 'the same value with the colons removed is the same value' (Test-FingerprintMatch -Served $ours -Expected ($ours -replace ':', '')) 'the comparison refuses a value it should accept'
    Check 'and the same value in lower case is the same value' (Test-FingerprintMatch -Served $ours.ToLowerInvariant() -Expected $ours) 'the comparison is case-sensitive'
    Check 'a different certificate is not' (-not (Test-FingerprintMatch -Served $ours -Expected ($ours.Substring(0, $ours.Length - 2) + '00'))) 'a changed byte was accepted'
    Check 'a missing value is a refusal, not a pass' ((-not (Test-FingerprintMatch -Served '' -Expected $ours)) -and (-not (Test-FingerprintMatch -Served $ours -Expected ''))) 'an empty side was accepted'
  } finally {
    Remove-Item -LiteralPath ('Cert:\CurrentUser\My\' + $certificate.Thumbprint) -Force -ErrorAction SilentlyContinue
  }

  # --- the record ----------------------------------------------------------------------------------------------------------------
  $recordPath = Join-Path (Join-Path $work 'KelanCare') 'clinic-address.json'
  Write-AddressRecord -Path $recordPath -Address 'https://host.clinic.local' -Fingerprint 'AA:BB:CC' | Out-Null
  Check 'the record is written where the shell reads it' (Test-Path -LiteralPath $recordPath) $recordPath
  $bytes = [System.IO.File]::ReadAllBytes($recordPath)
  Check 'it carries no BOM, because the shell parses it with JSON.parse' (-not ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)) 'the file starts with a byte order mark'
  $record = Read-AddressRecord -Path $recordPath
  Check 'it holds the address the join accepted' ($record.address -eq 'https://host.clinic.local') ('it holds ' + $record.address)
  Check 'it holds the fingerprint it was accepted at' ($record.fingerprint -eq 'AA:BB:CC') ('it holds ' + $record.fingerprint)
  Check 'it holds when the machine joined' ($record.joined_at -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$') ('it holds ' + $record.joined_at)
  Check 'an absent record reads as none, not as an error' ($null -eq (Read-AddressRecord -Path (Join-Path $work 'nothing.json'))) 'reading a file that is not there threw'
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Say ''
  Say ('the joining machine: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the joining machine: every case holds'
