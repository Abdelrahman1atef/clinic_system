#Requires -Version 5.1
<#
.SYNOPSIS
  Proves that the clinic's firewall rule is the rule this product means - and that the read-back refuses the shapes that are not.

.DESCRIPTION
  079 (T029, G19). The installation writes one inbound rule and then reads it back; a read-back that has only ever been run against a rule it wrote
  has not been shown to notice anything. This drives `Test-ClinicFirewallRule` through both answers with fixtures, so the four ways the rule could be
  wrong are each refused here rather than on a clinic's network:

    1  the arguments       no Public profile, the port given, inbound, allow, TCP - read as values, with the expectations written as literals here
                           rather than imported from the file they check;
    2  a rule on Public    refused. A clinic machine on a cafe's network must not become a clinic that network can reach;
    3  a disabled rule     refused. "The rule was added" and "the rule is there and allows the port" are different claims;
    4  the wrong port      refused;
    5  the wrong direction or action   refused;
    6  the rule as written accepted    the control: without it, every case above could be passing because the check refuses everything.

  It touches no firewall: `Get-NetFirewallRule` is never called here. What only a machine can prove is that Windows accepted the rule, and
  `firewall-rule.ps1 -Add` reads it back and refuses on a mismatch for exactly that reason.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\test-firewall-rule.ps1
#>
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'firewall-rule.ps1')

$failures = 0

function Say { param([string]$Text) Write-Host $Text }
function Bad {
  param([string]$Text)
  $script:failures = $script:failures + 1
  Say ('  FAIL ' + $Text)
}
function Ok { param([string]$Text) Say ('  ok   ' + $Text) }

function Fixture {
  param([string]$Enabled = 'True', [string]$Direction = 'Inbound', [string]$Action = 'Allow', [string]$Profile = 'Domain, Private', [string]$Protocol = 'TCP', [string]$LocalPort = '443')
  return @{
    Rule = [pscustomobject]@{ DisplayName = 'KelanCare clinic'; Enabled = $Enabled; Direction = $Direction; Action = $Action; Profile = $Profile }
    PortFilter = [pscustomobject]@{ Protocol = $Protocol; LocalPort = $LocalPort }
  }
}

Say '1  the arguments the rule is written with'
$arguments = Get-ClinicFirewallRuleArgs -Port 443
# Written out here on purpose: a check that takes its expected values from the file it checks agrees with a wrong value.
foreach ($pair in @(
    @{ Flag = '-Direction'; Value = 'Inbound' },
    @{ Flag = '-Action'; Value = 'Allow' },
    @{ Flag = '-Protocol'; Value = 'TCP' },
    @{ Flag = '-LocalPort'; Value = '443' },
    @{ Flag = '-Profile'; Value = 'Domain,Private' },
    @{ Flag = '-Enabled'; Value = 'True' }
  )) {
  $index = [array]::IndexOf($arguments, $pair.Flag)
  if ($index -lt 0) { Bad ('the rule is written without ' + $pair.Flag) }
  elseif ([string]$arguments[$index + 1] -ne $pair.Value) { Bad ($pair.Flag + ' is ' + [string]$arguments[$index + 1] + ', not ' + $pair.Value) }
  else { Ok ($pair.Flag + ' ' + $pair.Value) }
}
if (@($arguments) -match 'Public') { Bad 'the rule names the Public profile' } else { Ok 'no Public profile anywhere in the rule' }
$portArgument = Get-ClinicFirewallRuleArgs -Port 8443
$portIndex = [array]::IndexOf($portArgument, '-LocalPort')
if ([string]$portArgument[$portIndex + 1] -ne '8443') { Bad 'the port argument is not the port given' } else { Ok 'the port is the one passed, not a constant' }

Say '2  a rule on the Public profile is refused'
$fixture = Fixture -Profile 'Public'
$result = Test-ClinicFirewallRule -Rule $fixture.Rule -PortFilter $fixture.PortFilter
if ($result.Ok) { Bad 'a rule on Public was accepted' } else { Ok ('refused: ' + $result.Problem) }

Say '3  a disabled rule is refused'
$fixture = Fixture -Enabled 'False'
$result = Test-ClinicFirewallRule -Rule $fixture.Rule -PortFilter $fixture.PortFilter
if ($result.Ok) { Bad 'a disabled rule was accepted' } else { Ok ('refused: ' + $result.Problem) }

Say '4  the wrong port is refused'
$fixture = Fixture -LocalPort '8443'
$result = Test-ClinicFirewallRule -Rule $fixture.Rule -PortFilter $fixture.PortFilter
if ($result.Ok) { Bad 'a rule for another port was accepted' } else { Ok ('refused: ' + $result.Problem) }

Say '5  the wrong direction or action is refused'
$fixture = Fixture -Direction 'Outbound'
$result = Test-ClinicFirewallRule -Rule $fixture.Rule -PortFilter $fixture.PortFilter
if ($result.Ok) { Bad 'an outbound rule was accepted' } else { Ok ('refused: ' + $result.Problem) }
$fixture = Fixture -Action 'Block'
$result = Test-ClinicFirewallRule -Rule $fixture.Rule -PortFilter $fixture.PortFilter
if ($result.Ok) { Bad 'a blocking rule was accepted' } else { Ok ('refused: ' + $result.Problem) }

Say '6  the rule as this file writes it is accepted'
$fixture = Fixture
$result = Test-ClinicFirewallRule -Rule $fixture.Rule -PortFilter $fixture.PortFilter
if (-not $result.Ok) { Bad ('the rule this file writes was refused: ' + $result.Problem) } else { Ok 'accepted, which is what makes the four refusals mean something' }

Say '7  no rule at all is refused'
$result = Test-ClinicFirewallRule -Rule $null -PortFilter $null
if ($result.Ok) { Bad 'a missing rule was accepted' } else { Ok ('refused: ' + $result.Problem) }

if ($failures -gt 0) {
  Say ('the firewall rule cannot be trusted: ' + $failures + ' finding(s)')
  exit 1
}
Say 'the clinic firewall rule is inbound TCP on the port given, Domain and Private only, and the read-back refuses every other shape'
exit 0
