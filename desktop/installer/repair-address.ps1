#Requires -Version 5.1
<#
.SYNOPSIS
  Repair a workstation whose clinic has moved: find the clinic's name on the network, confirm it is the same clinic, and point this machine at it.

.DESCRIPTION
  079 (T029, WP-06). A workstation records the address of the host it joined and, when its own resolver could not answer for the clinic's name, one
  hosts line mapping that name to the host's address. Both are copies of an address DHCP can move, and when it moves the workstation keeps the
  copy: it opens nothing, says nothing useful, and the fix used to be a re-join with a fresh code.

  This is that repair, and the trust argument is the one the join already makes. The pairing code named the fingerprint of the root the host serves,
  and the record carries it; so the repair fetches the root from wherever the name now answers and refuses to write anything unless it is that same
  root. A name that answers with somebody else's certificate is not this clinic, and pointing the machine at it would hand a stranger the session.

  **The name is asked on the wire, not through the resolver.** A stale hosts line is read before any resolver, so asking this machine what the name
  answers would return the line's own stale address and report that everything is fine. `Test-ClinicNameResolves` sends the mDNS query itself,
  which is the only question that can discover that the clinic moved.

  **What it writes, and only that.** The copy that moves is the hosts line, and the line is rewritten when the record names the clinic by name.
  Nothing else on the machine is touched, and with `-Check` nothing is written at all.

  **A record that names an address cannot be repaired here, and says so.** There is no name in such a record to ask the network about - the only
  question this repair can ask - and the join never writes a hosts line for one (`Resolve-JoinHosts` answers "there is no name to map"). So the
  honest answer is that the machine needs a person: run the setup again and join the clinic by name. It is reported as its own outcome rather than
  as "nothing to repair", because one means the machine is fine and the other means somebody has to do something.

  Exit codes, because the shell acts on them: 0 repaired (or would be, with `-Check`), 2 refused - the name answers with a root this machine does
  not trust - 3 nothing to repair, and 4 this record cannot be repaired here and the machine needs a re-join.

.PARAMETER DataRoot
  Where the record and the hosts line's own record live. `C:\ProgramData\Kelancare` in an installation.

.PARAMETER Check
  Decide and say what would happen, write nothing.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File repair-address.ps1 -Check
  powershell -NoProfile -ExecutionPolicy Bypass -File repair-address.ps1
#>
[CmdletBinding()]
param(
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [switch]$Check
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'join-lib.ps1')

function Say {
  param([string]$Text)
  Write-Host $Text
}

<#
  What the repair should do, as a value - so every branch is a case in `test-join-host.ps1` on a machine with no network.

  `$RecordedHost` is what the record names: the clinic's name when it was joined by name, or an address when the host named an address. `$LineAddress`
  is the address the hosts line currently carries, empty when there is no line. `$OnTheWire` is what the clinic's name answers with now, empty when
  nothing answered. The two fingerprints are the root the record was accepted at and the root that answered now.

  Action:
    none      nothing answered on the wire, or the machine already points at where the clinic answers
    cannot    the record names an address, so there is no name to ask the network about; this needs a person and a re-join
    refused   the name answered with a root that is not the one this machine trusts: this is not the clinic, and nothing is written
    moved     the name answered with the root this machine trusts, at an address the machine does not have: rewrite the hosts line
#>
function Get-AddressRepairDecision {
  param(
    [string]$RecordedHost,
    [string]$LineAddress = '',
    [string]$OnTheWire = '',
    [string]$ExpectedFingerprint = '',
    [string]$ServedFingerprint = ''
  )
  $none = { param($reason) [pscustomobject]@{ Action = 'none'; From = ''; To = ''; Reason = $reason } }
  $cannot = { param($reason) [pscustomobject]@{ Action = 'cannot'; From = ''; To = ''; Reason = $reason } }
  $refused = { param($reason) [pscustomobject]@{ Action = 'refused'; From = ''; To = ''; Reason = $reason } }
  if ([string]::IsNullOrWhiteSpace($RecordedHost)) { return (& $none 'this machine records no clinic address') }
  # Before the wire is asked, and whatever it would say: an address is not a name, and `Test-ClinicNameResolves` on one sends an mDNS query for a name
  # whose labels are the octets. Nothing can answer it, so the question is never asked. The record has to be replaced by a join that names the clinic.
  if ($RecordedHost -match '^\d{1,3}(\.\d{1,3}){3}$') {
    return (& $cannot ('this machine recorded the clinic by address (' + $RecordedHost + '), so there is no name to ask the network about; run the setup again and join the clinic by name'))
  }
  if ([string]::IsNullOrWhiteSpace($OnTheWire)) { return (& $none ('the clinic''s name does not answer on this network; nothing to point this machine at')) }
  if ([string]::IsNullOrWhiteSpace($ExpectedFingerprint)) { return (& $refused 'the record names no root fingerprint, so there is nothing to confirm the clinic against') }
  if ([string]::IsNullOrWhiteSpace($ServedFingerprint)) { return (& $refused ('nothing at ' + $OnTheWire + ' answered with a certificate')) }
  if (-not (Test-FingerprintMatch -Served $ServedFingerprint -Expected $ExpectedFingerprint)) {
    return (& $refused ('the name now answers at ' + $OnTheWire + ' with a root this machine does not trust (served ' + $ServedFingerprint + ', the record holds ' + $ExpectedFingerprint + ')'))
  }
  # Where the machine points now: the line's address when there is a line, otherwise the record's own host when that is an address.
  $pointsAt = $LineAddress
  if ([string]::IsNullOrWhiteSpace($pointsAt) -and $RecordedHost -match '^\d{1,3}(\.\d{1,3}){3}$') { $pointsAt = $RecordedHost }
  if ($pointsAt -eq $OnTheWire) { return (& $none ('this machine already points at ' + $OnTheWire + ', which is where the clinic answers')) }
  $from = $pointsAt
  if ([string]::IsNullOrWhiteSpace($from)) { $from = 'nothing on this machine' }
  return [pscustomobject]@{ Action = 'moved'; From = $from; To = $OnTheWire; Reason = ('the clinic answers at ' + $OnTheWire + ' and presents the root this machine trusts') }
}

# The entry point, and only when this file is the program being run: `test-join-host.ps1` dot-sources it to reach the decision function above,
# and a script that ran its own repair on being dot-sourced would rewrite a machine's record because a test read it.
if ($MyInvocation.InvocationName -ne '.') {
  # --- the record ----------------------------------------------------------------------------------------------------------------
  $recordPath = Join-Path $DataRoot 'clinic-address.json'
  if (-not (Test-Path -LiteralPath $recordPath)) {
    Say 'repair: this machine records no clinic address, so there is nothing to repair'
    exit 3
  }
  $record = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
  $recordedAddress = [string]$record.address
  $expectedFingerprint = [string]$record.fingerprint
  $recordedHost = Get-AddressHost -Address $recordedAddress

  # --- the line, and what it currently says --------------------------------------------------------------------------------------
  $hostsRecordPath = Join-Path $DataRoot 'hosts-entry.json'
  $lineAddress = ''
  if (Test-Path -LiteralPath $hostsRecordPath) {
    try {
      $line = [string](Get-Content -LiteralPath $hostsRecordPath -Raw | ConvertFrom-Json).line
      $fields = @($line.Trim() -split '\s+' | Where-Object { $_ -ne '' })
      if ($fields.Count -ge 2) { $lineAddress = $fields[0] }
    } catch {
      $lineAddress = ''
    }
  }

  # --- where the clinic answers now, and which root it serves there --------------------------------------------------------------
  # An address is not a name, and the query below for one would go out for a name whose labels are the octets of that address. Nothing can answer it,
  # so it is not asked: the decision returns `cannot` for such a record without ever reaching the answer.
  $onTheWire = ''
  if ($recordedHost -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { $onTheWire = Test-ClinicNameResolves -Name $recordedHost }
  $servedFingerprint = ''
  if (-not [string]::IsNullOrWhiteSpace($onTheWire)) {
    # The root is fetched over the connection that root is meant to make trustworthy, so verification is off for this one request and the fingerprint
    # is what decides instead - the same argument, and the same shape, as the join's own check.
    $accept = [Net.Security.RemoteCertificateValidationCallback] { param($sender, $certificate, $chain, $errors) return $true }
    $previous = [Net.ServicePointManager]::ServerCertificateValidationCallback
    try {
      [Net.ServicePointManager]::ServerCertificateValidationCallback = $accept
      $response = Invoke-WebRequest -Uri ('https://' + $onTheWire + '/local-ca.crt') -UseBasicParsing -TimeoutSec 15
      $text = if ($response.Content -is [byte[]]) { [System.Text.Encoding]::ASCII.GetString($response.Content) } else { [string]$response.Content }
      $match = [regex]::Match($text, '-----BEGIN CERTIFICATE-----(?<body>[\s\S]*?)-----END CERTIFICATE-----')
      if ($match.Success) {
        $der = [Convert]::FromBase64String(($match.Groups['body'].Value -replace '\s', ''))
        $servedFingerprint = Get-Fingerprint256 -Der $der
      }
    } catch {
      $servedFingerprint = ''
    } finally {
      [Net.ServicePointManager]::ServerCertificateValidationCallback = $previous
    }
  }

  $decision = Get-AddressRepairDecision -RecordedHost $recordedHost -LineAddress $lineAddress -OnTheWire ([string]$onTheWire) -ExpectedFingerprint $expectedFingerprint -ServedFingerprint $servedFingerprint
  Say ('repair: ' + $decision.Reason)
  if ($decision.Action -eq 'refused') { exit 2 }
  if ($decision.Action -eq 'cannot') { exit 4 }
  if ($decision.Action -ne 'moved') { exit 3 }
  if ($Check) {
    Say ('repair: would point this machine at ' + $decision.To + ' (check only, nothing written)')
    exit 0
  }

  # --- write the copy that moved: the hosts line, which is the only copy a record that names the clinic by name has -------------------
  $hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
  try {
    if (Test-Path -LiteralPath $hostsRecordPath) { Remove-JoinHostsLine -RecordPath $hostsRecordPath | Out-Null }
    $written = Add-JoinHostsLine -HostsPath $hostsPath -Line ($decision.To + ' ' + $recordedHost) -RecordPath $hostsRecordPath
  } catch {
    Say ('repair: the hosts line could not be rewritten (' + $hostsPath + '): ' + $_.Exception.Message)
    exit 1
  }
  Say ('repair: the hosts line now maps ' + $recordedHost + ' to ' + $decision.To + ' instead of ' + $decision.From)
  Say ('repair: ' + $written)
  try { Clear-DnsClientCache -ErrorAction Stop } catch { Say ('repair: the DNS cache could not be cleared: ' + $_.Exception.Message) }
  Say ('repair: ' + $decision.From + ' -> ' + $decision.To + '; this machine now points at the clinic where it answers')
  exit 0

}
