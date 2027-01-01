#Requires -Version 5.1
<#
.SYNOPSIS
  The API's access to the clinic's own root certificate: granted on the certificate and never on the gateway's private key, granted on a machine whose
  gateway has only just issued one, and refused with its own answer when there is no certificate yet.

.DESCRIPTION
  079. Two ways to fix the reported defect wrongly, and one way to leave it unfixed on the machine that needs it most:

    - not granting at all, which is the defect: the API answers every pairing request with "this installation has no root of its own to hand a machine";
    - granting the API the whole `caddy` tree, which hands it the authority's private key;
    - granting only when the certificate happens to be there already, which is never true on a fresh machine - the gateway issues its authority when
      the trust step fetches `/local-ca.crt`, so a grant placed before that is skipped on exactly the install that has served nothing.

  Cases:

    1. on a tree with a certificate, the grant lands on the certificate and the principal does **not** appear in the key's access list at all. The
       principal is `NT AUTHORITY\NETWORK SERVICE`, which owns nothing here: the tree belongs to whoever runs this case, so an inherited entry can never
       be mistaken for a grant this script wrote (a widened `(OI)(CI)` would put `NETWORK SERVICE:(I)(RX)` on the key, and that fails the case);
    2. on a tree with no certificate - the fresh machine before the trust step - the script exits 2 and writes nothing, so the caller can say why
       instead of finishing on a clinic that cannot pair;
    3. `native-stack.ps1` calls it after the trust step and after the wait for the clinic to answer with the certificate verified, passes `-Wait` when
       it started the services, and treats exit 2 as a failure of the step rather than as something to ignore.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Grant = '',
  [string]$NativeStack = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Grant -eq '') { $Grant = Join-Path $PSScriptRoot 'grant-local-ca.ps1' }
if ($NativeStack -eq '') { $NativeStack = Join-Path $PSScriptRoot '..\native\native-stack.ps1' }
foreach ($file in @($Grant, $NativeStack)) {
  if (-not (Test-Path -LiteralPath $file)) { Write-Host ('no ' + $file); exit 1 }
}

$script:failures = 0
function Check([string]$Name, [bool]$Ok, [string]$Detail = '') {
  if ($Ok) { Write-Host ('ok    ' + $Name) }
  else { $script:failures++; Write-Host ('FAIL  ' + $Name + '  ' + $Detail) }
}

# A principal that owns nothing in the temporary tree: the account running this case is the owner, and `NETWORK SERVICE` is not it, is not a group it
# belongs to for the purposes of an explicit grant, and resolves on every Windows installation. By SID, so a machine whose display language names it
# differently still writes the same entry.
$otherSid = 'S-1-5-20'
$otherName = 'NETWORK SERVICE'

function New-Tree([string]$Root, [bool]$WithCertificate) {
  $local = Join-Path (Join-Path (Join-Path (Join-Path $Root 'caddy') 'pki') 'authorities') 'local'
  New-Item -ItemType Directory -Path $local -Force | Out-Null
  if ($WithCertificate) {
    [System.IO.File]::WriteAllText((Join-Path $local 'root.crt'), 'not a real certificate; this case is about access, not about X.509')
  }
  [System.IO.File]::WriteAllText((Join-Path $local 'root.key'), 'not a real key, and it must stay closed to the API')
  return (Join-Path $Root 'caddy')
}

# 1: a tree with a certificate.
$withCert = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-ca-' + [guid]::NewGuid().ToString('n'))
$caddy = New-Tree -Root $withCert -WithCertificate $true
try {
  & powershell -NoProfile -ExecutionPolicy Bypass -File $Grant -CaddyData $caddy -ApiSid $otherSid -TimeoutSeconds 5 | Out-Host
  $code = $LASTEXITCODE
  Check 'the grant is written and read back' ($code -eq 0) ('exit ' + $code)
  $localDir = Join-Path (Join-Path (Join-Path $caddy 'pki') 'authorities') 'local'
  $certificateAcl = (& icacls.exe (Join-Path $localDir 'root.crt')) -join "`n"
  $keyAcl = (& icacls.exe (Join-Path $localDir 'root.key')) -join "`n"
  Check 'the certificate carries the principal' ($certificateAcl -match $otherName) $certificateAcl
  # The one that matters: not "the entry is not (RX)" but "the principal is not in this file's access list at all". A widened grant on the directory
  # shows up here as an inherited entry, and an inherited entry is the API being able to read the authority's private key.
  Check 'the private key does not carry the principal at all' (-not ($keyAcl -match $otherName)) $keyAcl
}
finally {
  & icacls.exe $caddy /reset /t /c | Out-Null
  Remove-Item -LiteralPath $withCert -Recurse -Force -ErrorAction SilentlyContinue
}

# 2: a tree with no certificate - a gateway that has not issued one yet.
$withoutCert = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-ca-' + [guid]::NewGuid().ToString('n'))
$caddy = New-Tree -Root $withoutCert -WithCertificate $false
try {
  & powershell -NoProfile -ExecutionPolicy Bypass -File $Grant -CaddyData $caddy -ApiSid $otherSid -TimeoutSeconds 2 | Out-Host
  $code = $LASTEXITCODE
  Check 'a machine with no certificate yet is answered as that, not as a grant' ($code -eq 2) ('exit ' + $code)
  $localDir = Join-Path (Join-Path (Join-Path $caddy 'pki') 'authorities') 'local'
  $keyAcl = (& icacls.exe (Join-Path $localDir 'root.key')) -join "`n"
  Check 'and nothing was granted on the way out' (-not ($keyAcl -match $otherName)) $keyAcl
}
finally {
  & icacls.exe $caddy /reset /t /c | Out-Null
  Remove-Item -LiteralPath $withoutCert -Recurse -Force -ErrorAction SilentlyContinue
}

# 3: where the installation calls it, and what it does with each answer.
$text = [System.IO.File]::ReadAllText($NativeStack)
$callAt = $text.IndexOf('grant-local-ca.ps1')
$trustAt = $text.IndexOf('$verified = Wait-Http')
Check 'native-stack calls the grant' ($callAt -gt 0)
Check 'the grant is after the wait that makes the gateway issue its certificate' (($trustAt -gt 0) -and ($callAt -gt $trustAt))
Check 'a run that started the services waits for the certificate' ($text -match "\`$grantArguments \+= '-Wait'")
Check 'no certificate after that wait fails the step rather than being skipped' ($text -match '\$grant\.Code -eq 2' -and $text -match 'Fail 9')
Check 'a run that started nothing (-NoStart) says so instead of failing' ($text -match '\$grant\.Code -eq 2 -and \$NoStart')

if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'every case holds'
exit 0
