#Requires -Version 5.1
<#
.SYNOPSIS
  Sign a manifest with the proof's own code, verify it with the gate's own code, in one process.

.DESCRIPTION
  079. That is the property the acceptance table assumed and never tested, and it is the one that broke: the proof signed a detached CMS and the gate
  decoded it without the content, so `CheckSignature` threw "Invalid signature" for every package, correctly signed ones included, and the gate refused
  every update with "the update package's manifest does not match its signature". Eleven rows carried that one sentence and A4/A5 "passed" because they
  expect a refusal.

  The cases:

    1. a detached signature over the manifest verifies, and names the signer;
    2. one byte changed in the manifest does not verify;
    3. a signature by a different certificate verifies (it is a signature, not a trust decision) and reports the other thumbprint - the CLI compares
       that thumbprint to the trust file, and that comparison is what refuses A3b;
    4. no signature file is "missing", not "mismatch".

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Check = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.Security
if ($Check -eq '') { $Check = Join-Path $PSScriptRoot 'manifest-signature.ps1' }
if (-not (Test-Path -LiteralPath $Check)) { Write-Host ('no manifest-signature.ps1 at ' + $Check); exit 1 }
. $Check

$script:failures = 0
function Say([string]$text) { Write-Host $text }
function Check-Case {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

function New-Cert([string]$subject) {
  $rsa = [System.Security.Cryptography.RSA]::Create(2048)
  $request = New-Object System.Security.Cryptography.X509Certificates.CertificateRequest(
    $subject, $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  return $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddDays(-1), [DateTimeOffset]::UtcNow.AddDays(1))
}

# The signing half, the same three lines the proof uses: a detached signature over the manifest's bytes.
function New-DetachedSignature([string]$manifestPath, [string]$signaturePath, $certificate) {
  $content = New-Object System.Security.Cryptography.Pkcs.ContentInfo(, [System.IO.File]::ReadAllBytes($manifestPath))
  $cms = New-Object System.Security.Cryptography.Pkcs.SignedCms($content, $true)
  $cms.ComputeSignature((New-Object System.Security.Cryptography.Pkcs.CmsSigner($certificate)))
  [System.IO.File]::WriteAllBytes($signaturePath, $cms.Encode())
}

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('manifest-signature-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch -Force | Out-Null
try {
  $manifest = Join-Path $scratch 'manifest.json'
  $signature = Join-Path $scratch 'manifest.json.sig'
  [System.IO.File]::WriteAllText($manifest, '{"product":"kelancare","version":"0.2.0"}', (New-Object System.Text.UTF8Encoding($false)))

  $trusted = New-Cert 'CN=the certificate this machine trusts'
  $other = New-Cert 'CN=a certificate it does not'

  New-DetachedSignature $manifest $signature $trusted
  $state = Get-ManifestSignatureState -ManifestPath $manifest -SignaturePath $signature
  Check-Case 'a detached signature over the manifest verifies' ($state.state -eq 'ok') ('state: ' + $state.state)
  Check-Case 'and names the signer' ($state.thumbprint -eq $trusted.Thumbprint) ('thumbprint: ' + $state.thumbprint)

  # One character, after the signature was made.
  [System.IO.File]::WriteAllText($manifest, '{"product":"kelancare","version":"0.2.1"}', (New-Object System.Text.UTF8Encoding($false)))
  $edited = Get-ManifestSignatureState -ManifestPath $manifest -SignaturePath $signature
  Check-Case 'a manifest changed after signing does not verify' ($edited.state -eq 'manifest-signature-mismatch') ('state: ' + $edited.state)
  [System.IO.File]::WriteAllText($manifest, '{"product":"kelancare","version":"0.2.0"}', (New-Object System.Text.UTF8Encoding($false)))

  # Signed by another key: still a signature. Whether it is *trusted* is the CLI's comparison of this thumbprint to `update-trust.json`, which is the
  # refusal A3b expects - so a check that returned "mismatch" here would make A3b pass for the wrong reason.
  New-DetachedSignature $manifest $signature $other
  $otherState = Get-ManifestSignatureState -ManifestPath $manifest -SignaturePath $signature
  Check-Case 'a signature by another certificate still verifies' ($otherState.state -eq 'ok') ('state: ' + $otherState.state)
  Check-Case 'and reports the other thumbprint, which is what the trust comparison refuses' ($otherState.thumbprint -eq $other.Thumbprint -and $otherState.thumbprint -ne $trusted.Thumbprint) ('thumbprint: ' + $otherState.thumbprint)

  Remove-Item -LiteralPath $signature -Force
  $missing = Get-ManifestSignatureState -ManifestPath $manifest -SignaturePath $signature
  Check-Case 'no signature file is "missing", not "mismatch"' ($missing.state -eq 'manifest-signature-missing') ('state: ' + $missing.state)
} finally {
  Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

Say ''
if ($script:failures -gt 0) { Say ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Say 'a detached signature verifies with the content beside it, an edited manifest does not, and the signer is named'
exit 0
