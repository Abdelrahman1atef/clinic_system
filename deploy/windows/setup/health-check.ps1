#Requires -Version 5.1
<#
.SYNOPSIS
  The clinic's own health check - the arguments it runs with, and the two failures it must not confuse.

.DESCRIPTION
  079 (#545). The owner ran the qualification gate on his own Windows 11 machine and got:

    curl: (35) schannel: next InitializeSecurityContext failed: CRYPT_E_NO_REVOCATION_CHECK (0x80092012)

  That is not an untrusted root. An untrusted root is 60 (`SEC_E_UNTRUSTED_ROOT`). 35 with `CRYPT_E_NO_REVOCATION_CHECK` means the chain built and the
  certificate is trusted, but curl's Schannel backend demanded a revocation check and the certificate it was validating - the installation's own root -
  has no CRL and no OCSP responder to answer for it. On a machine that cannot reach a CRL, which for an offline clinic is every machine, a plain
  `curl.exe https://clinic.local/health/ready` cannot pass whatever the certificate says.

  The product did exactly that in its own checks: the installation's step 7 and the boot script both ran `curl.exe -fsS` and, on any non-zero exit,
  said the certificate was not trusted. So a clinic whose certificate was perfectly good would have its own installation refuse at the last step, with a
  diagnosis pointing at the trust step for a fault that is not there.

  Two functions, and each exists so there is one copy of a thing that was in three places:

    - `Get-HealthCheckArgv` builds the arguments. `--ssl-no-revoke` switches off the revocation check only: chain validation stays on, so a root this
      machine does not trust still fails, and it fails with 60 rather than 35. `-k` would have hidden both, which is why it is not here.
    - `Get-HealthCheckFailure` turns an exit code and curl's own words into a sentence that says which of the two happened. They send an operator to
      two different places - the trust step, or the gateway - so a message that does not tell them apart is worse than no message.
#>

<#
  The arguments every one of the product's own health checks runs with. The URL is last: curl takes its options before it, and an argument after the
  URL is not an option.

  A caller assigns this to a variable and splats it - `& $curl.Source @healthArgv` - because `@(Get-HealthCheckArgv -Url $u)` in argument position
  is an array expression, and how PowerShell hands an array to a native command is not something a check should depend on.
#>
function Get-HealthCheckArgv {
  param([Parameter(Mandatory = $true)][string]$Url)
  return @('-fsS', '--ssl-no-revoke', $Url)
}

<#
  Why the check did not pass, in the operator's terms. `$ExitCode` is curl's, `$Output` is what curl said - the call sites capture stderr into it, so
  the Schannel text is in there when there is one.

  The revocation branch is checked first and by its own text, because the code alone cannot tell it apart: Schannel reports it as 35, and 35 is also
  what an unhandled TLS failure gets. With `--ssl-no-revoke` in place this should not be reached at all, which is why the sentence says so instead of
  sending the reader to the trust step.
#>
function Get-HealthCheckFailure {
  param(
    [Parameter(Mandatory = $true)][int]$ExitCode,
    [string]$Output = ''
  )
  $text = (([string]$Output) -replace '\s+', ' ').Trim()
  if ($text -eq '') { $text = 'curl printed nothing' }
  if ($text -match '(?i)REVOCATION') {
    return ('the certificate is trusted and Windows could not check whether it had been revoked (curl ' + $ExitCode + ', CRYPT_E_NO_REVOCATION_CHECK). This check asks with --ssl-no-revoke precisely so that cannot fail it, so something else is refusing the chain: ' + $text)
  }
  if ($ExitCode -eq 60 -or $text -match '(?i)unable to get local issuer|self[- ]signed|untrusted root|CERT_E_UNTRUSTEDROOT|certificate is not trusted') {
    return ('this machine does not trust the certificate chain (curl ' + $ExitCode + ', the peer certificate cannot be authenticated against the roots this machine holds). That is the trust step, not the service: the clinic''s root has to be in the machine''s Root store. ' + $text)
  }
  if ($ExitCode -eq 35 -or $ExitCode -eq 56) {
    return ('curl did not complete a TLS exchange (curl ' + $ExitCode + '), and the certificate chain is not what it complained about: ' + $text)
  }
  return ('curl did not get an answer (curl ' + $ExitCode + '): ' + $text)
}
