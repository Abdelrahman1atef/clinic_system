#Requires -Version 5.1
<#
.SYNOPSIS
  The decision `ready` makes about the certificate, without a machine to make it on.

.DESCRIPTION
  079 (#1096). The update's own install strips the root this product installed - the uninstaller's `-Remove` deletes the record and removes the
  thumbprint from `LocalMachine\Root` - and the installer's trust step cannot put it back, because it fetches the root from the clinic over HTTPS while
  the fence holds the clinic down. On `9b268af9` the machine therefore ended an update trusting nothing while the gateway served a new authority, and
  `ready` spent 300 seconds asking a certificate it did not trust to answer.

  The fix runs the step in `ready`, before the poll, reading the root from the gateway's storage file rather than over the network. Its decision is
  `Get-ClinicTrustPlan` - three values in, one plan out - and this drives it directly: what the gateway serves, what the record says, what the store
  holds. No store, no services, no certificate: the arithmetic that decides whether the machine ends up trusting the clinic.

  Two properties are the ones that matter and each has a case: a served root the store does not hold is added and recorded, and a root the record names
  that the gateway no longer serves is removed - so a machine trusts one authority, not two. A machine with no record has nothing removed, because the
  record is the only thing that says this product installed a certificate at all; the installer's `-Remove` makes the same argument in the other
  direction.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Driver = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Driver -eq '') { $Driver = Join-Path $PSScriptRoot 'apply-update.ps1' }
if (-not (Test-Path -LiteralPath $Driver)) { Write-Host ('no apply-update.ps1 at ' + $Driver); exit 1 }

# The function, taken out of the driver by its syntax tree rather than by dot-sourcing the file: dot-sourcing runs the phase switch, and a case that
# needs a phase to run is not this case.
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath $Driver).Path, [ref]$tokens, [ref]$errors)
if ($errors -and $errors.Count -gt 0) {
  Write-Host ('apply-update.ps1 does not parse: ' + $errors[0].Message)
  exit 1
}
$definition = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-ClinicTrustPlan' }, $true)
if ($definition.Count -ne 1) { Write-Host ('the driver has ' + $definition.Count + ' Get-ClinicTrustPlan definitions, and this case needs exactly one'); exit 1 }
# Dot-sourced, not invoked: a scriptblock invoked with `&` defines the function in its own scope, and the cases below run in this one.
. ([scriptblock]::Create($definition[0].Extent.Text))

$script:failures = 0
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$served = '7C6DC90F01219EB6D8172F5E21510083B3D2C393'
$previous = 'ED9E2C236043186A71DB4FD7A68100B7A576CE12'

Write-Host '  (the driver''s own decision, driven with the values the machine gives it)'

$plan = Get-ClinicTrustPlan -ServedThumbprint $served -RecordedThumbprint '' -TrustedThumbprints @()
Check 'a served root the store does not hold is added' ($plan.ok -and $plan.add) ($plan | ConvertTo-Json -Compress)
Check 'and the record is written, so the next uninstall knows what to remove' ($plan.write) ($plan | ConvertTo-Json -Compress)
Check 'and nothing is removed: with no record there is nothing that says this product put a certificate there' ($plan.remove.Count -eq 0) ($plan.remove -join ',')

$plan = Get-ClinicTrustPlan -ServedThumbprint $served -RecordedThumbprint $previous -TrustedThumbprints @($previous)
Check 'a record naming an authority the store still holds is removed' ($plan.remove.Count -eq 1 -and $plan.remove[0] -eq $previous) ($plan.remove -join ',')
Check 'and the root the gateway serves is added' ($plan.add) ($plan | ConvertTo-Json -Compress)

$plan = Get-ClinicTrustPlan -ServedThumbprint $served -RecordedThumbprint $previous -TrustedThumbprints @($served, $previous)
Check 'one authority, not two: the one the gateway no longer serves is removed even when the new one is already trusted' ($plan.remove.Count -eq 1 -and $plan.remove[0] -eq $previous) ($plan.remove -join ',')
Check 'and nothing is added, because the served root is already in the store' (-not $plan.add) ($plan | ConvertTo-Json -Compress)

$plan = Get-ClinicTrustPlan -ServedThumbprint $served -RecordedThumbprint $previous -TrustedThumbprints @($served)
Check 'a record naming an authority the store does not hold removes nothing' ($plan.remove.Count -eq 0) ($plan.remove -join ',')
Check 'and the record is rewritten to name the served root' ($plan.write) ($plan | ConvertTo-Json -Compress)

$plan = Get-ClinicTrustPlan -ServedThumbprint $served -RecordedThumbprint $served -TrustedThumbprints @($served)
Check 'a machine that already trusts the served root and records it changes nothing' ((-not $plan.add) -and (-not $plan.write) -and $plan.remove.Count -eq 0) ($plan | ConvertTo-Json -Compress)
Check 'and says so in its own words' ($plan.reason -match 'the record names it') $plan.reason

$plan = Get-ClinicTrustPlan -ServedThumbprint $served.ToLowerInvariant() -RecordedThumbprint '' -TrustedThumbprints @($served)
Check 'the comparison is not case sensitive' (-not $plan.add) ($plan | ConvertTo-Json -Compress)

$plan = Get-ClinicTrustPlan -ServedThumbprint '' -RecordedThumbprint $previous -TrustedThumbprints @()
Check 'a gateway storage with no root is a refusal, not a pass' (-not $plan.ok) ($plan | ConvertTo-Json -Compress)
Check 'and the refusal says what is missing' ($plan.reason -match 'no root certificate') $plan.reason

Write-Host ''
if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'the trust plan adds what the gateway serves, removes the authority it no longer serves, and refuses when there is no root'
exit 0
