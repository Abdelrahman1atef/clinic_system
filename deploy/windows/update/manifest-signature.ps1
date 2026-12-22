#Requires -Version 5.1
<#
.SYNOPSIS
  What a detached signature says about a manifest: nothing missing, nothing changed, and who signed it.

.DESCRIPTION
  079. A package carries `manifest.json` and `manifest.json.sig`, and the signature is detached: it holds the signer and the signature, and the content
  it covers is the file beside it.

  **The first version of this check decoded the signature on its own and asked it to verify.** A detached `SignedCms` decoded without its content has
  nothing to verify against, so `CheckSignature` threw "Invalid signature" for every package - a correctly signed one included - and the gate refused
  every update with "the update package's manifest does not match its signature". The Windows proof showed it as eleven failing rows all carrying that
  one sentence, and the same three lines reproduce it anywhere:

    OLD FORM  threw: Invalid signature.
    NEW FORM  verified, signer CN=probe
    EDITED    threw, as it must

  The fix is that the content goes into the `SignedCms` before `Decode`: that is what a detached signature is verified against.

  Functions only: this file is dot-sourced, and a dot-sourced script runs in the caller's scope.
#>

function Get-ManifestSignatureState {
  param(
    [Parameter(Mandatory = $true)][string]$ManifestPath,
    [Parameter(Mandatory = $true)][string]$SignaturePath
  )

  if (-not (Test-Path -LiteralPath $ManifestPath) -or -not (Test-Path -LiteralPath $SignaturePath)) {
    return [pscustomobject]@{ state = 'manifest-signature-missing'; thumbprint = '' }
  }

  try {
    # The manifest's own bytes, read once: the signature covers exactly what is on disk.
    $manifestBytes = [System.IO.File]::ReadAllBytes($ManifestPath)
    $content = New-Object System.Security.Cryptography.Pkcs.ContentInfo(, $manifestBytes)
    $cms = New-Object System.Security.Cryptography.Pkcs.SignedCms($content, $true)
    $cms.Decode([System.IO.File]::ReadAllBytes($SignaturePath))
    # `$true`: verify the signature over the content and do not build the chain. Trust here is the thumbprint comparison the CLI makes against
    # `update-trust.json`; a chain check would add a second, invisible authority to that decision.
    $cms.CheckSignature($true)
    if ($cms.SignerInfos.Count -gt 0) {
      $thumbprint = ''
      if ($null -ne $cms.SignerInfos[0].Certificate) {
        $thumbprint = [string]$cms.SignerInfos[0].Certificate.Thumbprint
      } elseif ($cms.Certificates.Count -gt 0) {
        # The certificate the signature carries, when the signer info does not surface it - which is the same 5.1 shape as the installer's, one layer
        # down. The signature has already verified against the content at this point; this only names who signed it.
        $thumbprint = [string]$cms.Certificates[0].Thumbprint
      }
      if ($thumbprint -ne '') { return [pscustomobject]@{ state = 'ok'; thumbprint = $thumbprint } }
      # Verified, and nobody named: not "missing" - the vocabulary has no word for it, so it says so rather than claiming the manifest is unsigned.
      return [pscustomobject]@{ state = 'manifest-signature-unattributed'; thumbprint = '' }
    }
    return [pscustomobject]@{ state = 'manifest-signature-missing'; thumbprint = '' }
  } catch {
    return [pscustomobject]@{ state = 'manifest-signature-mismatch'; thumbprint = '' }
  }
}
