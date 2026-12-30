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

<#
  The host part of an https origin, lowercased: what a hosts file maps and what a certificate has to name. `Test-JoinAddress` has already refused
  anything that is not an origin, so this only has to take the authority apart.
#>
function Get-AddressHost {
  param([string]$Address)
  return ([Uri]$Address).Host.ToLowerInvariant()
}

<#
  What this machine has to do for the clinic's name to resolve to the host it joined. A pure decision over three strings and the hosts file's own
  text, so `test-join-host.ps1` runs every case without an administrator, a hosts file or a network.

  The person installing a workstation knows the host's address, not its name. The host names its own address in the exchange, and the certificate
  it serves is issued for that name - so the name has to resolve here, and the one thing that makes it resolve without the technician editing a file
  at a customer site is one line in this machine's hosts file.

  Action:
    none      the address typed already is the clinic's own name - nothing is written (the address path is the fallback, never the default)
    present   the name is already mapped, to the address that was typed - left exactly as it is, whoever wrote it
    conflict  the name is already mapped to a different address - refused: this machine would end up trusting a root it did not reach
    append    nothing maps the name - one line, recorded so the uninstaller removes that line and only that line
#>
function Resolve-JoinHosts {
  param([string]$Typed, [string]$Clinic, [string]$HostsText = '')
  $typedHost = Get-AddressHost -Address $Typed
  $clinicHost = Get-AddressHost -Address $Clinic
  if ($typedHost -eq $clinicHost) {
    return [pscustomobject]@{ Action = 'none'; Line = ''; Reason = ('the address typed is the clinic''s own name (' + $clinicHost + ')') }
  }
  if ($clinicHost -match '^\d{1,3}(\.\d{1,3}){3}$') {
    return [pscustomobject]@{ Action = 'none'; Line = ''; Reason = ('the host names an address rather than a name (' + $clinicHost + '), so there is no name to map') }
  }
  foreach ($raw in ($HostsText -split "`r?`n")) {
    $line = $raw
    $hash = $line.IndexOf('#')
    if ($hash -ge 0) { $line = $line.Substring(0, $hash) }
    $fields = @($line.Trim() -split '\s+' | Where-Object { $_ -ne '' })
    if ($fields.Count -lt 2) { continue }
    for ($i = 1; $i -lt $fields.Count; $i++) {
      if ($fields[$i].ToLowerInvariant() -ne $clinicHost) { continue }
      if ($fields[0] -eq $typedHost) {
        return [pscustomobject]@{ Action = 'present'; Line = ''; Reason = ($clinicHost + ' is already mapped to ' + $typedHost + ' in the hosts file') }
      }
      return [pscustomobject]@{ Action = 'conflict'; Line = ''; Reason = ($clinicHost + ' is already mapped to ' + $fields[0] + ', and this machine joined the host at ' + $typedHost + '; remove that line and run this again') }
    }
  }
  return [pscustomobject]@{ Action = 'append'; Line = ($typedHost + ' ' + $clinicHost); Reason = ('nothing maps ' + $clinicHost + ' on this machine') }
}

<#
  Write that one line, and record it - the exact text, so the uninstaller removes that line and nothing else. The hosts file is appended to, never
  rewritten: every other line in it belongs to something else on this machine.
#>
function Add-JoinHostsLine {
  param([string]$HostsPath, [string]$Line, [string]$RecordPath, [datetime]$At = (Get-Date))
  $stamp = $At.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  $text = $Line + ' # KelanCare workstation join ' + $stamp
  $existing = ''
  if (Test-Path -LiteralPath $HostsPath) { $existing = [System.IO.File]::ReadAllText($HostsPath) }
  $separator = if ($existing -eq '' -or $existing.EndsWith("`n")) { '' } else { "`r`n" }
  [System.IO.File]::AppendAllText($HostsPath, $separator + $text + "`r`n")
  $directory = Split-Path -Parent $RecordPath
  if ($directory -and -not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $record = [ordered]@{ line = $text; hosts_path = $HostsPath; added_at = $stamp }
  [System.IO.File]::WriteAllText($RecordPath, ($record | ConvertTo-Json -Depth 3), $utf8)
  return $text
}

<#
  Remove the line this product wrote, and only that line: the record names it exactly, and a hosts file whose recorded line is no longer there is
  left alone rather than guessed at. Returns what it did, for the uninstaller's log.
#>
function Remove-JoinHostsLine {
  param([string]$RecordPath)
  if (-not (Test-Path -LiteralPath $RecordPath)) { return 'no hosts entry was recorded on this machine' }
  $record = Get-Content -LiteralPath $RecordPath -Raw | ConvertFrom-Json
  $hostsPath = [string]$record.hosts_path
  $line = [string]$record.line
  if (-not (Test-Path -LiteralPath $hostsPath)) {
    Remove-Item -LiteralPath $RecordPath -Force
    return ('the hosts file is already gone: ' + $hostsPath)
  }
  $text = [System.IO.File]::ReadAllText($hostsPath)
  $kept = New-Object System.Collections.Generic.List[string]
  $removed = 0
  foreach ($raw in ($text -split "`r?`n")) {
    if ($raw -eq $line) { $removed = $removed + 1; continue }
    $kept.Add($raw)
  }
  if ($removed -gt 0) { [System.IO.File]::WriteAllText($hostsPath, ($kept -join "`r`n")) }
  Remove-Item -LiteralPath $RecordPath -Force
  return ('removed ' + $removed + ' hosts line(s) from ' + $hostsPath)
}
