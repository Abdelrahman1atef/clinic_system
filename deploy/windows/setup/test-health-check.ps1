#Requires -Version 5.1
<#
.SYNOPSIS
  The clinic's own health check: the arguments it runs with, the two failures it must not confuse, and the fourth call site that must not appear.

.DESCRIPTION
  079 (#545). `curl: (35) ... CRYPT_E_NO_REVOCATION_CHECK` is not an untrusted root - that is 60 - and the product's own checks ran without
  `--ssl-no-revoke`, so a clinic that cannot reach a CRL had its own installation refuse at the last step and report the certificate. This drives the
  helper both scripts now use, and then reads both scripts as syntax trees to prove the helper is the only way they call `curl`.

  Five cases:

    1. the arguments carry `-fsS`, `--ssl-no-revoke` and the URL last, and never `-k` or `--insecure`;
    2. curl 35 with `CRYPT_E_NO_REVOCATION_CHECK` is described as a revocation check that could not be made, not as a chain this machine does not trust;
    3. curl 60 is described as a chain this machine does not trust, and not as revocation;
    4. the two sentences are different - the property the operator depends on, since they lead to two different places;
    5. every `curl` invocation in `install-clinic.ps1` and `start-clinic.ps1` splats an argv built by `Get-HealthCheckArgv`.

  Case 5 is the one that keeps this fixed. It is a scan of the invocations themselves, not of a comment: a fourth call site written the old way fails
  it, which is how the third one - the status report, which the issue did not name - was found.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Helper = '',
  [string]$Install = '',
  [string]$Start = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Helper -eq '') { $Helper = Join-Path $PSScriptRoot 'health-check.ps1' }
if ($Install -eq '') { $Install = Join-Path $PSScriptRoot '..\install-clinic.ps1' }
if ($Start -eq '') { $Start = Join-Path $PSScriptRoot '..\start-clinic.ps1' }
foreach ($file in @($Helper, $Install, $Start)) {
  if (-not (Test-Path -LiteralPath $file)) { Write-Host ('no ' + $file); exit 1 }
}
. $Helper

$script:failures = 0
function Say([string]$text) { Write-Host $text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail = '')
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

Say '  (the arguments, then the sentences)'
$argv = @(Get-HealthCheckArgv -Url 'https://clinic.local/health/ready')
Check 'the arguments fail on an HTTP error and stay quiet otherwise' ($argv -contains '-fsS') ($argv -join ' ')
Check 'and switch the revocation check off' ($argv -contains '--ssl-no-revoke') ($argv -join ' ')
Check 'and leave chain validation on' (-not ($argv -contains '-k') -and -not ($argv -contains '--insecure')) ($argv -join ' ')
Check 'and put the URL last, where curl reads it' ($argv[$argv.Count - 1] -eq 'https://clinic.local/health/ready') ($argv -join ' ')

# The owner's own words from his machine, and the two ways a certificate can fail under them.
$revocation = Get-HealthCheckFailure -ExitCode 35 -Output 'curl: (35) schannel: next InitializeSecurityContext failed: CRYPT_E_NO_REVOCATION_CHECK (0x80092012) - The revocation function was unable to check revocation for the certificate.'
$chain = Get-HealthCheckFailure -ExitCode 60 -Output 'curl: (60) schannel: SEC_E_UNTRUSTED_ROOT (0x80090325) - The certificate chain was issued by an authority that is not trusted.'

Check 'a revocation check that could not be made says so' ($revocation -match '(?i)revoked') $revocation
Check 'and does not call the certificate untrusted' (-not ($revocation -match '(?i)does not trust the certificate chain')) $revocation
Check 'and says the flag is why it should not happen' ($revocation -match '(?i)ssl-no-revoke') $revocation
Check 'a chain this machine does not trust says that instead' ($chain -match '(?i)does not trust the certificate chain') $chain
Check 'and does not call it a revocation failure' (-not ($chain -match '(?i)revoked')) $chain
Check 'and names the trust step as where to go' ($chain -match '(?i)Root store') $chain
Check 'the two sentences are different, so an operator is not sent to the same place for both' ($revocation -ne $chain) 'the two sentences are identical'

# A fourth call site is the thing this case exists for. `Get-CommandName` answers nothing for `& $curl.Source`, which is how these are written, so the
# invocation is recognised by what it says: the resolved curl path, or a bare `curl`/`curl.exe` at the start of a line.
function Get-CurlCallSites {
  param([string]$Path)
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath $Path).Path, [ref]$tokens, [ref]$errors)
  if ($errors.Count -gt 0) { throw ('does not parse: ' + $Path + ' - ' + $errors[0].Message) }
  return @($ast.FindAll({
        param($node)
        if (-not ($node -is [System.Management.Automation.Language.CommandAst])) { return $false }
        $text = $node.Extent.Text
        return (($text -match '(?i)\$curl\.Source') -or ($text -match '(?im)^\s*curl(\.exe)?\s'))
      }, $true))
}

foreach ($pair in @(@('install-clinic.ps1', $Install, 2), @('start-clinic.ps1', $Start, 1))) {
  $name = $pair[0]
  $sites = @(Get-CurlCallSites -Path $pair[1])
  Check ($name + ': the scan finds its curl invocations at all') ($sites.Count -ge $pair[2]) ('found ' + $sites.Count + ', expected at least ' + $pair[2])
  # `@healthArgv` where curl is invoked directly, `-ArgList $healthArgv` where it goes through the installer's own runner. Either way the array is the
  # helper's, which is what the next case proves.
  $built = @($sites | Where-Object { $_.Extent.Text -notmatch '(?i)@healthArgv' -and $_.Extent.Text -notmatch '(?i)-ArgList\s+\$healthArgv' })
  Check ($name + ': every one of them hands curl the helper''s argv') ($built.Count -eq 0) (($built | ForEach-Object { $_.Extent.Text.Trim() }) -join ' / ')
  # And the variable they splat is the helper's answer, not an array somebody wrote by hand: the flag is in one place or it is in none.
  $tokens2 = $null
  $errors2 = $null
  $assignments = @([System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath $pair[1]).Path, [ref]$tokens2, [ref]$errors2).FindAll({
        param($node)
        if (-not ($node -is [System.Management.Automation.Language.AssignmentStatementAst])) { return $false }
        return (($node.Left.Extent.Text -eq '$healthArgv') -and ($node.Right.Extent.Text -match '(?i)Get-HealthCheckArgv'))
      }, $true))
  Check ($name + ': and $healthArgv is what Get-HealthCheckArgv returned') ($assignments.Count -ge $pair[2]) ('found ' + $assignments.Count + ' assignment(s) from the helper')
}

Say ''
if ($script:failures -gt 0) { Say ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Say 'the health check runs with --ssl-no-revoke, tells a revocation failure from an untrusted chain, and has one way to be called'
exit 0
