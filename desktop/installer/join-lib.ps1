#Requires -Version 5.1
<#
.SYNOPSIS
  The three decisions the joining machine makes, as functions.

.DESCRIPTION
  T029 (079 WP-06), the pairing half. `join-host.ps1` is the entry point a person runs; this is the part that has to be right, and it is here rather
  than inline so that `test-join-host.ps1` can run it without a network, a certificate or an installation.

  The decision that carries the trust argument is `Test-FingerprintMatch`: the pairing code names the fingerprint of the root the host will serve,
  the joining machine reads the root it is actually served, and a mismatch refuses the join. Everything else here is shape and plumbing.
#>

<#
  What an address may be. The same rules the build applies to the address it compiles in (`scripts/address.mjs`), because a recorded address must
  not be a shape a build would have refused: https, an origin, no path, no credentials, no trailing slash.
#>
function Test-JoinAddress {
  param([string]$Address)
  if ([string]::IsNullOrWhiteSpace($Address)) { return @{ Ok = $false; Problem = 'missing'; Address = '' } }
  $trimmed = $Address.Trim().TrimEnd('/')
  if ($trimmed -notmatch '^https://[^/\s@]+$') { return @{ Ok = $false; Problem = 'not-an-https-origin'; Address = $trimmed } }
  return @{ Ok = $true; Problem = ''; Address = $trimmed }
}

<#
  The fingerprint as the host writes it: Node's `X509Certificate.fingerprint256` is upper-case hex pairs separated by colons, which is also what
  `openssl x509 -fingerprint -sha256` prints - so a person can read the two values side by side on the two machines when they want to.
#>
function Get-Fingerprint256 {
  param([byte[]]$Der)
  if ($null -eq $Der -or $Der.Length -eq 0) { throw 'Get-Fingerprint256 needs the certificate''s DER bytes' }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $hash = $sha.ComputeHash($Der) } finally { $sha.Dispose() }
  return (($hash | ForEach-Object { $_.ToString('X2') }) -join ':')
}

<#
  Whether the root served is the root the code named. Colons and case are the two ways one fingerprint is written down; a different value is a
  different certificate, and there is no third outcome - a value that is missing on either side is a refusal, not a pass.
#>
function Test-FingerprintMatch {
  param([string]$Served, [string]$Expected)
  if ([string]::IsNullOrWhiteSpace($Served) -or [string]::IsNullOrWhiteSpace($Expected)) { return $false }
  return (($Served -replace ':', '').ToUpperInvariant() -eq ($Expected -replace ':', '').ToUpperInvariant())
}

<#
  The record the shell reads (`desktop/src/address.js`): the address, the fingerprint it was accepted at, and when.

  Written with the two accounts the rest of `Configuration` is written for - SYSTEM and Administrators, no person - because this file is a trust
  input: whoever can rewrite it chooses which server the one unverified certificate read is pointed at. The ACL is applied by the caller with
  `icacls`, which is what the other installation steps use, and it is read back rather than assumed.
#>
function Write-AddressRecord {
  param([string]$Path, [string]$Address, [string]$Fingerprint, [datetime]$JoinedAt = (Get-Date))
  $directory = Split-Path -Parent $Path
  if (-not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
  $record = [ordered]@{ address = $Address; fingerprint = $Fingerprint; joined_at = $JoinedAt.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
  $json = ($record | ConvertTo-Json -Depth 3)
  # UTF-8 without a BOM: `JSON.parse` refuses a BOM, and the shell parses this with `JSON.parse`.
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $json, $utf8)
  return $json
}

function Read-AddressRecord {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  return (Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json)
}
