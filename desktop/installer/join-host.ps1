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
    3. the record     `<DataRoot>\clinic-address.json`, which `desktop/src/address.js` opens, ACL'd to SYSTEM and Administrators - the same two
                      accounts the rest of Configuration is written for, because this file decides which server the shell's one unverified read
                      is pointed at;
    4. the trust      `trust-root.ps1 -Address <address>`, the same script the host's own install runs, with the address the workstation was told
                      rather than the one compiled into the build.

  Exit codes name the step: 1 not an administrator, or the exchange could not be made at all; 2 the exchange refused the code; 3 the root served is
  not the root the code named; 4 the record could not be written or its permissions are not the two accounts; 5 the trust step refused. A failure
  after step 2 leaves the record as it was, because a record written for a root that was never accepted is a machine pointed at the wrong server.

.EXAMPLE
  # from an elevated PowerShell, with the code the Owner read off the host
  powershell -ExecutionPolicy Bypass -File join-host.ps1 -Address https://clinic.local -Code 4F2A9C31
#>
param(
  # The clinic's address, as the person installing this machine was told it. It is checked by `Test-JoinAddress` before any request is made.
  [Parameter(Mandatory = $true)][string]$Address,
  # The pairing code: short-lived, single use, and the only thing that says which clinic this machine is joining. It travels in a file when the
  # installer calls this (`-CodeFile`), for the reason every other secret in this product does: a command line is readable by every process on the
  # machine, and this one is a door key for ten minutes.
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
if ([string]::IsNullOrWhiteSpace($Code)) { Fail 1 'a pairing code' 'the code is empty; the Owner reads it off the host and it lasts ten minutes' }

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
    Fail 2 'the pairing exchange' ($detail + ' - the code lasts ten minutes, works once, and is read off the host by its Owner')
  }
  $clinicAddress = [string]$answer.data.address
  $fingerprint = [string]$answer.data.fingerprint
  if ([string]::IsNullOrWhiteSpace($clinicAddress) -or [string]::IsNullOrWhiteSpace($fingerprint)) {
    Fail 2 'an answer with an address and a fingerprint in it' ('the host answered without one: ' + ($answer | ConvertTo-Json -Compress -Depth 4))
  }
  # The host names the address this machine should open. It has to be the same clinic the person typed, or the record would point somewhere the
  # code was not minted for - and a host that answers with a different origin is a host this machine should not join.
  if ((Test-JoinAddress -Address $clinicAddress).Address -ne $address) {
    Fail 2 'the host to name the address it was joined at' ('the person was told ' + $address + ' and the host answered ' + $clinicAddress)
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
    Write-AddressRecord -Path $recordPath -Address $address -Fingerprint $served | Out-Null
  } catch {
    Fail 4 'the record to be written' ($recordPath + ': ' + $_.Exception.Message)
  }
  # The ACL, applied with the tool every other installation step uses, then read back rather than assumed: this file is a trust input, and a
  # record only Administrators and SYSTEM can rewrite is the whole reason the shell may read it.
  $icacls = & icacls $recordPath /inheritance:r /grant:r '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' 2>&1
  if ($LASTEXITCODE -ne 0) { Fail 4 'the record''s permissions to be set' (($icacls | Out-String).Trim()) }
  $principals = @((Get-Acl -LiteralPath $recordPath).Access | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique)
  $expected = @('NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators')
  foreach ($principal in $expected) {
    if (-not ($principals -contains $principal)) { Fail 4 'the record to be readable by exactly SYSTEM and Administrators' ('it names: ' + ($principals -join ', ')) }
  }
  if ($principals.Count -ne $expected.Count) { Fail 4 'the record to be readable by exactly SYSTEM and Administrators' ('it names: ' + ($principals -join ', ')) }
  Say ('    the address is recorded at ' + $recordPath + ' (' + ($principals -join ', ') + ')')

  # --- 4. the trust ------------------------------------------------------------------------------------------------------------------
  if (-not (Test-Path -LiteralPath $TrustRootScript)) { Fail 5 'the trust step to be where the installer staged it' $TrustRootScript }
  & $TrustRootScript -Address $address
  $trustExit = $LASTEXITCODE
  if ($trustExit -ne 0) { Fail 5 'the root to be trusted on this machine' ('trust-root.ps1 exited ' + $trustExit + '; the address is recorded, so running this file again finishes the job') }
} finally {
  # The unverified connection is closed by construction, not by every path through this block reaching the next line.
  [Net.ServicePointManager]::ServerCertificateValidationCallback = $null
}

Say ''
Say ('joined: this machine opens ' + $address + ', and the root it trusts is the one the code named')
exit 0
