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

.PARAMETER ProveItBites
  Runs the same cases against a copy of the script with one defect put back - the Public profile in the rule it writes - and requires them to fail.
  A case that has only ever passed has not been shown to notice anything; this is the same switch `test-gate-room.ps1` carries, for the same reason.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\test-firewall-rule.ps1
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\test-firewall-rule.ps1 -ProveItBites
#>
param([switch]$ProveItBites)

$ErrorActionPreference = 'Stop'

$script:target = Join-Path $PSScriptRoot 'firewall-rule.ps1'
$script:scratch = $null
if ($ProveItBites) {
  # The defect this file exists for, put back: a rule that also opens on the Public profile. The copy lives in %TEMP% and nothing else is written there.
  $script:scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('firewall-rule-' + [System.Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $script:scratch -Force | Out-Null
  $source = [System.IO.File]::ReadAllText($script:target)
  $broken = $source.Replace("Profile = 'Domain,Private'", "Profile = 'Domain,Private,Public'")
  if ($broken -ceq $source) { throw 'the script no longer writes the profile this copy mutates, so it would prove nothing' }
  $script:target = Join-Path $script:scratch 'firewall-rule.ps1'
  [System.IO.File]::WriteAllText($script:target, $broken, (New-Object System.Text.UTF8Encoding($true)))
}

try {
. $script:target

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

Say '1  the parameters the rule is written with'
$parameters = Get-ClinicFirewallRuleParameters -Port 443
# The shape first, because the shape is what broke: a cmdlet cannot be given an array of flags and values, so anything but a dictionary here fails on
# the machine with "A positional parameter cannot be found". The contents were right while the call was wrong, and a case that only read the contents
# passed anyway.
if ($parameters -isnot [System.Collections.IDictionary]) { Bad ('the parameters are a ' + $parameters.GetType().Name + ', not a dictionary a cmdlet can be splatted with') }
else { Ok 'a dictionary, which is what New-NetFirewallRule can be given' }
# Written out here on purpose: a check that takes its expected values from the file it checks agrees with a wrong value.
foreach ($pair in @(
    @{ Key = 'Direction'; Value = 'Inbound' },
    @{ Key = 'Action'; Value = 'Allow' },
    @{ Key = 'Protocol'; Value = 'TCP' },
    @{ Key = 'LocalPort'; Value = '443' },
    @{ Key = 'Profile'; Value = 'Domain,Private' },
    @{ Key = 'Enabled'; Value = 'True' }
  )) {
  if (-not $parameters.Contains($pair.Key)) { Bad ('the rule is written without ' + $pair.Key) }
  elseif ([string]$parameters[$pair.Key] -ne $pair.Value) { Bad ($pair.Key + ' is ' + [string]$parameters[$pair.Key] + ', not ' + $pair.Value) }
  else { Ok ($pair.Key + ' ' + $pair.Value) }
}
if (@($parameters.Values) -match 'Public') { Bad 'the rule names the Public profile' } else { Ok 'no Public profile anywhere in the rule' }
if ([string](Get-ClinicFirewallRuleParameters -Port 8443).LocalPort -ne '8443') { Bad 'the port is not the port given' } else { Ok 'the port is the one passed, not a constant' }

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

}
finally {
  if ($null -ne $script:scratch) { Remove-Item -LiteralPath $script:scratch -Recurse -Force -ErrorAction SilentlyContinue }
}

if ($ProveItBites) {
  # The other half of a case: it has to fail when the thing it checks is wrong. The mutant opens Public, and case 1 reads the profile the script itself
  # writes - so a run where nothing failed is a case that cannot see the defect.
  if ($failures -eq 0) {
    Say 'the cases passed against a rule that opens the Public profile: they cannot see the defect they exist for'
    exit 1
  }
  Say ('the cases bite: ' + $failures + ' refused against a rule that opens Public')
  exit 0
}

if ($failures -gt 0) {
  Say ('the firewall rule cannot be trusted: ' + $failures + ' finding(s)')
  exit 1
}
Say 'the clinic firewall rule is inbound TCP on the port given, Domain and Private only, and the read-back refuses every other shape'
exit 0
