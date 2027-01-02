#Requires -Version 5.1
<#
.SYNOPSIS
  The machine that joins a clinic which was built somewhere else.

.DESCRIPTION
  T029 (079 WP-06), the pairing half, on the machine that joins. A workstation's setup is built once and installed on many machines, so the address
  it must open is the host's - and the person installing it is the only one who knows it, together with the pairing code the Owner reads off the
  host (`POST /api/v1/devices/join`, #1010).

  Four steps, and **nothing is written until the second one holds**:

    1. the exchange   the code and this machine's name go to `<address>/api/v1/devices/join`, and the answer carries the clinic's address and the
                      fingerprint of the root the host will serve;
    2. the check      the root is read from `<address>/local-ca.crt`, hashed, and compared with that fingerprint. A mismatch refuses the join here.
                      This is the whole trust argument for reading an address off a record: a name somebody typed proves nothing, and the
                      fingerprint is the one value in the exchange that a hijacked name cannot fake;
    3. the record     `<DataRoot>\clinic-address.json`, which `desktop/src/address.js` opens, writable by SYSTEM and Administrators - the same two
                      accounts the rest of Configuration is written for, because this file decides which server the shell's one unverified read
                      is pointed at - and by the account that ran the join, which owns the file, and readable by `Users`, because the shell that
                      opens it runs as the person using the machine (#1244);
    4. the trust      `trust-root.ps1 -Address <address>`, the same script the host's own install runs, with the address the workstation was told
                      rather than the one compiled into the build.

  Exit codes name the step: 1 not an administrator, or the exchange could not be made at all; 2 the exchange refused the code; 3 the root served is
  not the root the code named; 4 the record could not be written, or its permissions are not what the shell needs (writable by SYSTEM,
  Administrators and the account that ran the join, readable by Users); 5 the trust step refused. A failure after step 2 leaves the record as it was, because a record written for a
  root that was never accepted is a machine pointed at the wrong server.

.EXAMPLE
  # from an elevated PowerShell, with the code the Owner read off the host
  powershell -ExecutionPolicy Bypass -File join-host.ps1 -Address https://clinic.local -Code 4F2A9C31
#>
param(
  # The clinic's address, as the person installing this machine was told it. It is checked by `Test-JoinAddress` before any request is made.
  [Parameter(Mandatory = $true)][string]$Address,
  # The pairing code: short-lived, single use, and the only thing that says which clinic this machine is joining. It travels in a file when the
  # installer calls this (`-CodeFile`), for the reason every other secret in this product does: a command line is readable by every process on the
  # machine, and this one is a door key for 30 minutes.
  [string]$Code = '',
  [string]$CodeFile = '',
  # The name the host will list this machine under. The computer's own name by default, because that is what a person recognises in the list.
  [string]$MachineName = $env:COMPUTERNAME,
  # Where the record is written. The shell reads `<ProgramData>\KelanCare\clinic-address.json`; this default is that path.
  [string]$DataRoot = (Join-Path $env:ProgramData 'KelanCare'),
  # The trust step, as the installer stages it beside this file.
  [string]$TrustRootScript = (Join-Path $PSScriptRoot 'trust-root.ps1')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'join-lib.ps1')

function Say { param([string]$Text) Write-Output $Text }
function Fail { param([int]$Step, [string]$What, [string]$Detail) Say ('FAILED (' + $Step + '): ' + $What + ' - ' + $Detail); exit $Step }

# --- 0. an elevated run ---------------------------------------------------------------------------------------------------------------
# The machine's Root store and `%ProgramData%\KelanCare` both need an administrator, and a join that got as far as the record before finding that
# out would leave a workstation pointing at a clinic it does not trust. `IsInRole` rather than an account-type query, because a filtered
# administrator token reports the group as present-but-deny-only and the account type is what that query reads.
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Fail 1 'an elevated run' ('this process runs as ' + $identity.Name + ' and the machine''s Root store needs an administrator')
}

if ([string]::IsNullOrWhiteSpace($Code) -and -not [string]::IsNullOrWhiteSpace($CodeFile)) {
  if (-not (Test-Path -LiteralPath $CodeFile)) { Fail 1 'the pairing code file the installer wrote' ($CodeFile + ' is not there') }
  $Code = (Get-Content -LiteralPath $CodeFile -Raw).Trim()
}
$checked = Test-JoinAddress -Address $Address
if (-not $checked.Ok) { Fail 1 'an address this machine can join at' ($checked.Problem + ': "' + $Address + '"; it has to be an https origin, the same shape the build accepts') }
$address = $checked.Address
if ([string]::IsNullOrWhiteSpace($Code)) { Fail 1 'a pairing code' 'the code is empty; the Owner reads it off the host and it lasts 30 minutes' }

Say ('    joining the clinic at ' + $address + ' as "' + $MachineName + '"')

# --- the one connection this script cannot verify -------------------------------------------------------------------------------------
# The root being read is the one that would make the connection verifiable, so the request that fetches it - and the exchange that names it - run
# with certificate verification off, and the fingerprint is what stands in its place. The callback has to be a compiled method and not a
# scriptblock: Windows PowerShell 5.1 runs the TLS callback on a thread with no runspace, and a scriptblock there throws inside the handshake, so
# every attempt fails with a message about the connection rather than about trust. `trust-root.ps1` records the same two facts; this is the same
# mechanism, deliberately, so there is one way this product makes an unverified request.
if (-not ('ClinicJoinTrust' -as [type])) {
  try {
    Add-Type -TypeDefinition @'
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;

public static class ClinicJoinTrust {
  public static bool Accept(object sender, X509Certificate certificate, X509Chain chain, SslPolicyErrors errors) { return true; }
}
'@
  } catch {
    Fail 1 'the certificate callback to compile' ($_.Exception.Message + ' - without it no request can be made, and this is not the clinic''s server failing')
  }
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try {
  $accept = [System.Delegate]::CreateDelegate([System.Net.Security.RemoteCertificateValidationCallback], [ClinicJoinTrust].GetMethod('Accept'))
  [Net.ServicePointManager]::ServerCertificateValidationCallback = $accept
} catch {
  Fail 1 'the certificate callback to install' ($_.Exception.Message + ' - the type compiled, so this is the delegate, not the type')
}

try {
  # --- 1. the exchange ---------------------------------------------------------------------------------------------------------------
  $body = ConvertTo-Json @{ code = $Code; name = $MachineName } -Compress
  try {
    $answer = Invoke-RestMethod -Uri ($address + '/api/v1/devices/join') -Method Post -Body $body -ContentType 'application/json' -UseBasicParsing -TimeoutSec 15
  } catch {
    # A refusal and an unreachable server are different problems and read differently: the code's own refusal is a 409 with the product's message
    # in it, and anything else is the machine not reaching the address it was given.
    $detail = $_.Exception.Message
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $detail = $_.ErrorDetails.Message }
    Fail 2 'the pairing exchange' ($detail + ' - the code lasts 30 minutes, works once, and is read off the host by its Owner')
  }
  $clinicAddress = [string]$answer.data.address
  $fingerprint = [string]$answer.data.fingerprint
  if ([string]::IsNullOrWhiteSpace($clinicAddress) -or [string]::IsNullOrWhiteSpace($fingerprint)) {
    Fail 2 'an answer with an address and a fingerprint in it' ('the host answered without one: ' + ($answer | ConvertTo-Json -Compress -Depth 4))
  }
  # The host names the address this machine should open, and that is the address that gets recorded and trusted - never the one typed, because the
  # certificate the host serves is issued for the name the host names. This is not the trust check: that is the fingerprint two steps below, and it
  # stays fatal. A name somebody typed proves nothing, so the name is not what the join is held to; the root the code named is.
  $checkedClinic = Test-JoinAddress -Address $clinicAddress
  if (-not $checkedClinic.Ok) { Fail 2 'the host to name an address this machine can open' ($checkedClinic.Problem + ': "' + $clinicAddress + '"') }
  $clinicAddress = $checkedClinic.Address

  # --- 1b. the clinic's name has to resolve on this machine ---------------------------------------------------------------------------
  # A workstation is told the clinic's name, and the certificate it is served is issued for that name, so the name has to resolve here before
  # anything is recorded or trusted. What the person installing this machine knows is the host's address, not its name: when what they typed is an
  # address, this machine writes the one hosts line that makes the name work. When what they typed already is the name, nothing is written.
  $hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
  $hostsRecordPath = Join-Path $DataRoot 'hosts-entry.json'
  $hostsText = ''
  if (Test-Path -LiteralPath $hostsPath) { $hostsText = [System.IO.File]::ReadAllText($hostsPath) }
  # The clinic's name may already answer on this network by itself - Windows 10 and 11 resolve a single-label `.local` name with nothing installed - and
  # asking first is what keeps this machine from writing a copy of an address that can move. The copy is what goes stale; the answer is not (#1160).
  $clinicHost = Get-AddressHost -Address $clinicAddress
  # The clinic's rules are written for Domain and Private networks and are deliberately inert on a Public one, so a workstation on a Public network
  # joins and then cannot open the clinic. One line here, where a person can still act on it - and no change to what this machine does about it.
  $profileWarning = Get-ClinicPublicNetworkWarningHere
  if ($null -ne $profileWarning) { Say ('    warning: ' + $profileWarning) }
  # Two questions that look alike, and the second is the one that decides. `Test-ClinicNameResolves` asks the network over mDNS and says whether the
  # clinic is answering out there; `Test-ClinicNameResolvesByOs` asks this machine's own resolver and says whether a person can open it. A workstation
  # whose DNS client will not do mDNS - a policy, a Public network profile, a cached negative answer - gets a yes from the first and a no from the
  # second, and deciding on the first is a machine that joins, records the address, and then cannot open the clinic (#1160).
  $onTheWire = Test-ClinicNameResolves -Name $clinicHost
  if ($null -ne $onTheWire) { Say ('    the clinic''s name answers on this network by itself: ' + $clinicHost + ' is ' + $onTheWire) }
  $byItself = Test-ClinicNameResolvesByOs -Name $clinicHost
  if ($null -ne $byItself) { Say ('    this machine''s own resolver answers for the clinic''s name: ' + $clinicHost + ' is ' + $byItself) }
  elseif ($null -ne $onTheWire) { Say ('    the network answers for the clinic''s name and this machine''s resolver does not: the hosts line is written for that reason') }
  $decision = Resolve-JoinHosts -Typed $address -Clinic $clinicAddress -HostsText $hostsText -NameResolves ($null -ne $byItself)
  switch ($decision.Action) {
    'none' { Say ('    the address to open: ' + $clinicAddress + ' - ' + $decision.Reason) }
    'present' { Say ('    the name already resolves here and is left as it is: ' + $decision.Reason) }
    'conflict' { Fail 2 'the clinic''s name to point at the host this machine joined' $decision.Reason }
    'append' {
      try {
        $written = Add-JoinHostsLine -HostsPath $hostsPath -Line $decision.Line -RecordPath $hostsRecordPath
      } catch {
        Fail 2 'the hosts entry' ($hostsPath + ': ' + $_.Exception.Message)
      }
      Say ('    wrote one hosts line: ' + $written)
      Say ('    it resolves the clinic''s name to the address that was typed: ' + (Get-AddressHost -Address $address))
      # The name did not resolve a moment ago, and the resolver remembers a negative answer; drop it rather than wait for it to expire.
      try { Clear-DnsClientCache -ErrorAction Stop } catch { Say ('    the DNS cache could not be cleared: ' + $_.Exception.Message) }
    }
  }

  # --- 2. the check ------------------------------------------------------------------------------------------------------------------
  try {
    $response = Invoke-WebRequest -Uri ($address + '/local-ca.crt') -UseBasicParsing -TimeoutSec 15
  } catch {
    Fail 3 'the root to be read from ' ($address + '/local-ca.crt: ' + $_.Exception.Message)
  }
  $text = if ($response.Content -is [byte[]]) { [System.Text.Encoding]::ASCII.GetString($response.Content) } else { [string]$response.Content }
  $match = [regex]::Match($text, '-----BEGIN CERTIFICATE-----(?<body>[\s\S]*?)-----END CERTIFICATE-----')
  if (-not $match.Success) { Fail 3 'a certificate in the answer' ('the server answered ' + $response.RawContentLength + ' bytes with no PEM block in them') }
  $der = [Convert]::FromBase64String(($match.Groups['body'].Value -replace '\s', ''))
  $served = Get-Fingerprint256 -Der $der
  if (-not (Test-FingerprintMatch -Served $served -Expected $fingerprint)) {
    # The one refusal this whole step exists for. It names both values: a person comparing them by hand on the two machines is the last check
    # available, and it needs the numbers to compare.
    Fail 3 'the root served to be the root the code named' ('served ' + $served + ', the code named ' + $fingerprint + '; nothing has been written')
  }
  Say ('    the root matches the code: ' + $served)

  # --- 3. the record -----------------------------------------------------------------------------------------------------------------
  $recordPath = Join-Path $DataRoot 'clinic-address.json'
  try {
    Write-AddressRecord -Path $recordPath -Address $clinicAddress -Fingerprint $served | Out-Null
  } catch {
    Fail 4 'the record to be written' ($recordPath + ': ' + $_.Exception.Message)
  }
  # The permissions, applied with the tool every other installation step uses, then read back rather than assumed: this file is a trust input, and a
  # record only SYSTEM and Administrators can rewrite is the whole reason the shell may read it. It also has to be readable by `Users`, which is the
  # fix for #1244: the shell runs as the person using the machine, and the join's first version granted read to nobody but the two accounts that
  # never run a desktop app - so a workstation installed, and then died on launch with `EPERM` on a file its user could see.
  try {
    $granted = Set-AddressRecordAcl -Path $recordPath -Directory $DataRoot
  } catch {
    Fail 4 'the record''s permissions to be set' $_.Exception.Message
  }
  Say ('    the address is recorded at ' + $recordPath + ' (writable by ' + ($granted.Writers -join ', ') + ' and by the account that ran this (' + $granted.Runner + ', owner ' + $granted.Owner + '); readable by ' + ($granted.Readers -join ', ') + ')')

  # --- 4. the trust ------------------------------------------------------------------------------------------------------------------
  if (-not (Test-Path -LiteralPath $TrustRootScript)) { Fail 5 'the trust step to be where the installer staged it' $TrustRootScript }
  & $TrustRootScript -Address $clinicAddress
  $trustExit = $LASTEXITCODE
  if ($trustExit -ne 0) { Fail 5 'the root to be trusted on this machine' ('trust-root.ps1 exited ' + $trustExit + '; the address is recorded, so running this file again finishes the job') }
} finally {
  # The unverified connection is closed by construction, not by every path through this block reaching the next line.
  [Net.ServicePointManager]::ServerCertificateValidationCallback = $null
}

Say ''
Say ('joined: this machine opens ' + $clinicAddress + ', and the root it trusts is the one the code named')
exit 0
