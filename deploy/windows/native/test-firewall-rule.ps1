#Requires -Version 5.1
<#
.SYNOPSIS
  Proves that the clinic's firewall rule is the rule this product means - and that the read-back refuses the shapes that are not.

.DESCRIPTION
  079 (T029, G19). The installation writes one inbound rule and then reads it back; a read-back that has only ever been run against a rule it wrote
  has not been shown to notice anything. This drives `Test-ClinicFirewallRule` through both answers with fixtures, so the four ways the rule could be
  wrong are each refused here rather than on a clinic's network:

    1  the arguments       no Public profile, the port given, inbound, allow, TCP - read as values, with the expectations written as literals here
                           rather than imported from the file they check. Then the same for the name lookup: inbound UDP 5353, Domain and Private, from
                           the local subnets only;
    2  a rule on Public    refused. A clinic machine on a cafe's network must not become a clinic that network can reach;
    3  a disabled rule     refused. "The rule was added" and "the rule is there and allows the port" are different claims;
    4  the wrong port      refused;
    5  the wrong direction or action   refused;
    6  the rule as written accepted    the control: without it, every case above could be passing because the check refuses everything;
    7  no rule at all      refused;
    8  add, then remove    the command `native-stack.ps1` runs, then the command the uninstaller runs, both read out of the files that run them. Both
                           rules and the record are gone afterwards, whatever data root the installation was given (#1077).

  It touches no firewall: case 8 runs the script against four stand-ins for the firewall cmdlets, and refuses to run at all if any of the four is still
  Windows' own. What only a machine can prove is that Windows accepted the rule, and `firewall-rule.ps1 -Add` reads it back and refuses on a mismatch
  for exactly that reason.

.PARAMETER ProveItBites
  Runs the same cases against a copy with one defect put back and requires the case that exists for it to fail. A case that has only ever passed has not
  been shown to notice anything; this is the same switch `test-gate-room.ps1` carries, for the same reason.

.PARAMETER Mutant
  Which defect: `public`, the Public profile in the rule it writes; `record`, the record kept under the installation's data root, which is where the
  uninstaller does not look (#1077); `silent`, the sentences written to the output of a function whose value is the exit code (#1107); or `mdns`,
  the name lookup written on another port, which is the rule a workstation's query never reaches.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\test-firewall-rule.ps1
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\test-firewall-rule.ps1 -ProveItBites
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\test-firewall-rule.ps1 -ProveItBites -Mutant record
  powershell -ExecutionPolicy Bypass -File deploy\windows\native\test-firewall-rule.ps1 -ProveItBites -Mutant silent
#>
param([switch]$ProveItBites, [ValidateSet('public', 'record', 'silent', 'mdns')][string]$Mutant = 'public')

$ErrorActionPreference = 'Stop'

$script:target = Join-Path $PSScriptRoot 'firewall-rule.ps1'
$script:nativeStack = Join-Path $PSScriptRoot 'native-stack.ps1'
$script:installer = Join-Path $PSScriptRoot '..\..\..\desktop\installer\installer.nsh'
# Everything this file writes is in here, and the `finally` below removes it.
$script:scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('firewall-rule-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $script:scratch -Force | Out-Null

function New-MutatedCopy {
  param([string]$Path, [string]$Find, [string]$Put)
  $source = [System.IO.File]::ReadAllText($Path)
  $broken = $source.Replace($Find, $Put)
  if ($broken -ceq $source) { throw ((Split-Path -Leaf $Path) + ' no longer carries the line this copy mutates, so it would prove nothing: ' + $Find) }
  $copy = Join-Path $script:scratch (Split-Path -Leaf $Path)
  [System.IO.File]::WriteAllText($copy, $broken, (New-Object System.Text.UTF8Encoding($true)))
  return $copy
}

if ($ProveItBites -and $Mutant -eq 'public') {
  # A rule that also opens on the Public profile.
  $script:target = New-MutatedCopy -Path $script:target -Find "Profile = 'Domain,Private'" -Put "Profile = 'Domain,Private,Public'"
}
if ($ProveItBites -and $Mutant -eq 'record') {
  # #1077 as it was: the installation hands the script its data root, and the script keeps its record there.
  $script:target = New-MutatedCopy -Path $script:target -Find '$script:RecordFile = ''C:\ProgramData\Kelancare\firewall-rule.json''' -Put '$script:RecordFile = Join-Path $DataRoot ''firewall-rule.json'''
  $script:target = New-MutatedCopy -Path $script:target -Find ('  [int]$Port = 443' + "`n" + ')') -Put ('  [int]$Port = 443, [string]$DataRoot = ''C:\ProgramData\Kelancare''' + "`n" + ')')
  $script:nativeStack = New-MutatedCopy -Path $script:nativeStack -Find '''-Add'', ''-Port'', [string]$clinicPort)' -Put '''-Add'', ''-Port'', [string]$clinicPort, ''-DataRoot'', $DataRoot)'
}if ($ProveItBites -and $Mutant -eq 'mdns') {
  # The name lookup on the wrong port: the rule is added, read back, recorded, and useless - a workstation's query arrives on 5353 and finds a closed door.
  $script:target = New-MutatedCopy -Path $script:target -Find '$script:NameRulePort = 5353' -Put '$script:NameRulePort = 5354'
}
if ($ProveItBites -and $Mutant -eq 'silent') {
  # #1107 as it was: `exit` is given the sentence and the number together, which is exit 0 and no sentence.
  $script:target = New-MutatedCopy -Path $script:target -Find 'Write-Host $Text' -Put 'Write-Output $Text'
}

try {
. $script:target

$failures = 0
# What the cases recorded, in a file rather than only in a variable. The proof at the end reads this file: `-ProveItBites` has to say whether the case the
# defect exists for actually failed, and that answer must not depend on a variable a function wrote from another scope. It lives beside the scratch
# folder, not inside it, because the `finally` empties the folder before the proof runs.
$script:failuresFile = $script:scratch + '-failures.txt'

# Each mutant's sentence, written once and used twice: by the case that fails and by the gate that asks whether it failed. Two copies of a sentence is how
# this gate spent three runs comparing "the uninstaller left **the** rule behind" with a case that writes "left **a** rule behind" - identical at a glance,
# identical for their first twelve characters, and never equal.
$script:caseText = @{
  public = 'the rule names the Public profile'
  record = 'the uninstaller left a rule behind for '
  silent = 'an uninstall with no record did not say so for '
  mdns = 'the name lookup is on 5353'
}
[System.IO.File]::WriteAllText($script:failuresFile, '', (New-Object System.Text.UTF8Encoding($false)))

function Say { param([string]$Text) Write-Host $Text }
# A recorded failure line, normalised the way the gate compares it. What it strips, and why: a leading byte-order mark and surrounding whitespace on the
# line. Both are artefacts of writing text to a file and reading it back, and neither is part of a case's name - a byte-order mark in front of the first
# line is invisible in a log and would make the first case of a run look like a different case.
function Normalise-CaseLine {
  param([string]$Text)
  return $Text.TrimStart([char]0xFEFF).Trim()
}
function Bad {
  param([string]$Text)
  $script:failures = $script:failures + 1
  [System.IO.File]::AppendAllText($script:failuresFile, $Text + "`n", (New-Object System.Text.UTF8Encoding($false)))
  Say ('  FAIL ' + $Text)
}
function Ok { param([string]$Text) Say ('  ok   ' + $Text) }

function Fixture {
  param([string]$Enabled = 'True', [string]$Direction = 'Inbound', [string]$Action = 'Allow', [string]$Profile = 'Domain, Private', [string]$Protocol = 'TCP', [string]$LocalPort = '443', [string]$Name = 'KelanCare clinic', [string]$RemoteAddress = 'Any')
  return @{
    Rule = [pscustomobject]@{ DisplayName = $Name; Enabled = $Enabled; Direction = $Direction; Action = $Action; Profile = $Profile }
    PortFilter = [pscustomobject]@{ Protocol = $Protocol; LocalPort = $LocalPort }
    AddressFilter = [pscustomobject]@{ RemoteAddress = $RemoteAddress }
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
if (@($parameters.Values) -match 'Public') { Bad $script:caseText.public } else { Ok 'no Public profile anywhere in the rule' }
if ([string](Get-ClinicFirewallRuleParameters -Port 8443).LocalPort -ne '8443') { Bad 'the port is not the port given' } else { Ok 'the port is the one passed, not a constant' }

Say '1b the parameters the name lookup is written with'
$lookup = Get-ClinicFirewallRuleParameters -Port 5353 -Protocol 'UDP' -Name 'KelanCare clinic name' -RemoteAddress 'LocalSubnet'
foreach ($pair in @(
    @{ Key = 'Direction'; Value = 'Inbound' },
    @{ Key = 'Action'; Value = 'Allow' },
    @{ Key = 'Protocol'; Value = 'UDP' },
    @{ Key = 'LocalPort'; Value = '5353' },
    @{ Key = 'Profile'; Value = 'Domain,Private' },
    @{ Key = 'RemoteAddress'; Value = 'LocalSubnet' },
    @{ Key = 'Enabled'; Value = 'True' }
  )) {
  if (-not $lookup.Contains($pair.Key)) { Bad ('the name lookup is written without ' + $pair.Key) }
  elseif ([string]$lookup[$pair.Key] -ne $pair.Value) { Bad ('the name lookup has ' + $pair.Key + ' ' + [string]$lookup[$pair.Key] + ', not ' + $pair.Value) }
  else { Ok ('the name lookup: ' + $pair.Key + ' ' + $pair.Value) }
}
if (@($lookup.Values) -match 'Public') { Bad 'the name lookup names the Public profile' } else { Ok 'no Public profile anywhere in the name lookup' }
# A workstation's query arrives on 5353 and nothing else, and the rule the installation writes takes its port from the script's own constant rather than
# from anything this case passes in - so the constant is what is read here.
if ([int]$script:NameRulePort -ne 5353) { Bad $script:caseText.mdns } else { Ok 'the name lookup is on 5353' }
# And the clinic's own address rule is not widened to the local subnets or moved off TCP by this: the two rules are separate permissions.
if ($parameters.Contains('RemoteAddress')) { Bad 'the clinic address rule is limited to a remote address it never was' } else { Ok 'the clinic address rule accepts from anywhere, as it did' }

Say '1c a machine on a Public network is told the rules are inert there'
# The rules stay Domain and Private; what is asserted here is that the installation says so when it is running on a network they do not cover. An
# inert rule and a clinic that does not answer look identical from the other machine, so silence is the failure this case exists for.
$profiles = @(
  [pscustomobject]@{ InterfaceAlias = 'Ethernet'; NetworkCategory = 'Public'; IPv4Connectivity = 'Internet' },
  [pscustomobject]@{ InterfaceAlias = 'vEthernet (WSL)'; NetworkCategory = 'Private'; IPv4Connectivity = 'LocalNetwork' }
)
$warning = Get-ClinicPublicProfileWarning -Profiles $profiles
if ($null -eq $warning) { Bad 'a machine on a Public network is not told that the rules are inert there' }
elseif ($warning -notmatch 'Ethernet') { Bad ('the warning does not name the interface it is about: ' + $warning) }
elseif ($warning -match 'vEthernet') { Bad ('the warning names an interface that is not Public: ' + $warning) }
else { Ok ('the Public interface is named, and only it: ' + $warning) }
# The control, so a warning that fires on everything cannot pass this section: a machine on Private alone is told nothing.
$privateOnly = @([pscustomobject]@{ InterfaceAlias = 'Ethernet'; NetworkCategory = 'Private'; IPv4Connectivity = 'Internet' })
if ($null -ne (Get-ClinicPublicProfileWarning -Profiles $privateOnly)) { Bad 'a machine on a Private network is warned anyway' } else { Ok 'a Private network is not warned about' }
# A Public profile with nothing connected is a cable that is not plugged in, not a clinic that cannot be reached.
$disconnected = @([pscustomobject]@{ InterfaceAlias = 'Wi-Fi'; NetworkCategory = 'Public'; IPv4Connectivity = 'Disconnected' })
if ($null -ne (Get-ClinicPublicProfileWarning -Profiles $disconnected)) { Bad 'a disconnected adapter on a Public profile is warned about' } else { Ok 'a disconnected adapter is not warned about' }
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

Say '6b the name lookup as this file writes it is accepted, and the shapes that are not it are refused'
$lookup = Fixture -Name 'KelanCare clinic name' -Protocol 'UDP' -LocalPort '5353' -RemoteAddress 'LocalSubnet'
$result = Test-ClinicFirewallRule -Rule $lookup.Rule -PortFilter $lookup.PortFilter -AddressFilter $lookup.AddressFilter -Port 5353 -Protocol 'UDP' -Name 'KelanCare clinic name' -RemoteAddress 'LocalSubnet'
if (-not $result.Ok) { Bad ('the name lookup this file writes was refused: ' + $result.Problem) } else { Ok 'accepted, so the refusals below mean something' }
# The scope is the whole reason this rule exists apart from the clinic's address: a name lookup open to the internet is a responder strangers can find.
$anywhere = Fixture -Name 'KelanCare clinic name' -Protocol 'UDP' -LocalPort '5353' -RemoteAddress 'Any'
$result = Test-ClinicFirewallRule -Rule $anywhere.Rule -PortFilter $anywhere.PortFilter -AddressFilter $anywhere.AddressFilter -Port 5353 -Protocol 'UDP' -Name 'KelanCare clinic name' -RemoteAddress 'LocalSubnet'
if ($result.Ok) { Bad 'a name lookup that accepts from anywhere was accepted' } else { Ok ('refused: ' + $result.Problem) }
# And the protocol: a TCP rule on 5353 allows nothing a workstation's query can use.
$tcp = Fixture -Name 'KelanCare clinic name' -Protocol 'TCP' -LocalPort '5353' -RemoteAddress 'LocalSubnet'
$result = Test-ClinicFirewallRule -Rule $tcp.Rule -PortFilter $tcp.PortFilter -AddressFilter $tcp.AddressFilter -Port 5353 -Protocol 'UDP' -Name 'KelanCare clinic name' -RemoteAddress 'LocalSubnet'
if ($result.Ok) { Bad 'a TCP rule on the name lookup port was accepted' } else { Ok ('refused: ' + $result.Problem) }

Say '7  no rule at all is refused'
$result = Test-ClinicFirewallRule -Rule $null -PortFilter $null
if ($result.Ok) { Bad 'a missing rule was accepted' } else { Ok ('refused: ' + $result.Problem) }

Say '8  the uninstaller removes the rule an installation added, whatever data root it was given'
# Four stand-ins, and one table for the firewall. A function wins over a cmdlet of the same name, and a script called from here sees it. The table is
# changed and never reassigned: inside a function, `$script:` is the script that is running, which here is the one under test.
$firewall = @{ Rules = @() }
function Get-NetFirewallRule { [CmdletBinding()] param([string]$DisplayName) return @($firewall.Rules | Where-Object { $_.DisplayName -eq $DisplayName }) }
function Get-NetFirewallPortFilter { [CmdletBinding()] param([Parameter(ValueFromPipeline = $true)]$Rule) process { return [pscustomobject]@{ Protocol = $Rule.Protocol; LocalPort = $Rule.LocalPort } } }
function Get-NetFirewallAddressFilter { [CmdletBinding()] param([Parameter(ValueFromPipeline = $true)]$Rule) process { return [pscustomobject]@{ RemoteAddress = $Rule.RemoteAddress } } }
function Remove-NetFirewallRule { [CmdletBinding()] param([string]$DisplayName) $firewall.Rules = @($firewall.Rules | Where-Object { $_.DisplayName -ne $DisplayName }) }
function New-NetFirewallRule {
  [CmdletBinding()]
  param([string]$DisplayName, [string]$Description, [string]$Direction, [string]$Action, [string]$Protocol, [string]$LocalPort, [string]$Profile, [string]$Enabled, [string]$RemoteAddress = '')
  # Windows takes `Domain,Private` and reports `Domain, Private`, which is the spelling the read-back expects; a rule written without a remote address
  # reports `Any`, which is what Windows means by the key being absent.
  $scope = 'Any'
  if (-not [string]::IsNullOrWhiteSpace($RemoteAddress)) { $scope = $RemoteAddress }
  $rule = [pscustomobject]@{ DisplayName = $DisplayName; Direction = $Direction; Action = $Action; Protocol = $Protocol; LocalPort = $LocalPort; Profile = $Profile.Replace(',', ', '); Enabled = $Enabled; RemoteAddress = $scope }
  $firewall.Rules = @($firewall.Rules) + $rule
  return $rule
}

# The two commands, read from the files that run them rather than written here: the defect was that the two callers disagreed, and a case that supplies
# both sides itself agrees with itself.
function Get-InstallArguments {
  param([string]$Path, [string]$DataRoot)
  $errors = $null; $tokens = $null
  $tree = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$errors)
  $calls = @($tree.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Invoke-Native' -and $node.Extent.Text.Contains('$firewallScript') }, $true))
  if ($calls.Count -ne 1) { throw ('native-stack.ps1 runs the firewall script ' + $calls.Count + ' times, and this case reads one call') }
  $list = $calls[0].Find({ param($node) $node -is [System.Management.Automation.Language.ArrayExpressionAst] }, $true)
  $firewallScript = 'firewall-rule.ps1'
  $clinicPort = 443
  $all = @(& ([scriptblock]::Create($list.Extent.Text)))
  return @($all[([array]::IndexOf($all, $firewallScript) + 1)..($all.Count - 1)])
}
function Get-UninstallArguments {
  param([string]$Path)
  $found = [regex]::Matches([System.IO.File]::ReadAllText($Path), 'resources\\firewall-rule\.ps1" (-Remove[^''\r\n]*)''')
  if ($found.Count -ne 1) { throw ('installer.nsh runs the firewall script ' + $found.Count + ' times, and this case reads one call') }
  return @($found[0].Groups[1].Value.Trim() -split ' +')
}
function Invoke-RuleScript {
  param([string]$Path, [string[]]$Arguments)
  $words = @($Arguments | ForEach-Object { if ($_ -match '^-[A-Za-z]+$') { $_ } else { "'" + $_.Replace("'", "''") + "'" } })
  # Both streams a person would see: what the script writes to its output, and what it writes to the host.
  $output = @(& ([scriptblock]::Create('& ''' + $Path.Replace("'", "''") + ''' ' + ($words -join ' '))) 6>&1)
  return [pscustomobject]@{ Code = $LASTEXITCODE; Output = ($output -join ' | ') }
}

$real = @(@('Get-NetFirewallRule', 'Get-NetFirewallPortFilter', 'Get-NetFirewallAddressFilter', 'New-NetFirewallRule', 'Remove-NetFirewallRule') | Where-Object { (Get-Command -Name $_).CommandType -ne 'Function' })
if ($real.Count -gt 0) { Bad ('this case would have reached the real firewall through ' + ($real -join ', ') + ', so it did not run') }
else {
  # The machine's `C:\ProgramData\Kelancare`, moved into the scratch folder: the only edit, and both commands run the same copy.
  $machine = Join-Path $script:scratch 'machine'
  $source = [System.IO.File]::ReadAllText($script:target)
  $runnable = Join-Path $script:scratch 'firewall-rule-run.ps1'
  [System.IO.File]::WriteAllText($runnable, $source.Replace('C:\ProgramData\Kelancare', $machine), (New-Object System.Text.UTF8Encoding($true)))
  $uninstall = Get-UninstallArguments -Path $script:installer
  foreach ($root in @(@{ Name = 'the default data root'; Path = $machine }, @{ Name = 'a data root on another disk'; Path = (Join-Path $script:scratch 'another disk\Kelancare') })) {
    # A rule somebody added by hand, there before and after: the uninstaller removes this product's and nothing else.
    $firewall.Rules = @([pscustomobject]@{ DisplayName = 'somebody else''s'; Direction = 'Inbound'; Action = 'Allow'; Protocol = 'TCP'; LocalPort = '8080'; Profile = 'Private'; Enabled = 'True'; RemoteAddress = 'Any' })
    $install = Get-InstallArguments -Path $script:nativeStack -DataRoot $root.Path
    $added = Invoke-RuleScript -Path $runnable -Arguments $install
    if ($added.Code -ne 0 -or @(Get-NetFirewallRule -DisplayName 'KelanCare clinic').Count -ne 1 -or @(Get-NetFirewallRule -DisplayName 'KelanCare clinic name').Count -ne 1) { Bad ($root.Name + ': the rules were not added: exit ' + $added.Code + ', ' + $added.Output); continue }
    $removed = Invoke-RuleScript -Path $runnable -Arguments $uninstall
    $left = @(Get-NetFirewallRule -DisplayName 'KelanCare clinic').Count
    $leftName = @(Get-NetFirewallRule -DisplayName 'KelanCare clinic name').Count
    if ($removed.Code -ne 0 -or $left -ne 0 -or $leftName -ne 0) { Bad ($script:caseText.record + $root.Name + ': exit ' + $removed.Code + ', rules left ' + $left + ' and ' + $leftName + ', ' + $removed.Output) }
    else { Ok ($root.Name + ': added by "' + ($install -join ' ') + '", removed by "' + ($uninstall -join ' ') + '"') }
    if (@(Get-NetFirewallRule -DisplayName 'somebody else''s').Count -ne 1) { Bad ($root.Name + ': a rule this product did not add was touched') }
    $records = @(Get-ChildItem -LiteralPath $script:scratch -Recurse -Filter 'firewall-rule.json')
    if ($records.Count -ne 0) { Bad ('a record outlived the rule for ' + $root.Name + ': ' + (($records | ForEach-Object { $_.FullName }) -join ', ')); $records | Remove-Item -Force }
    # The uninstaller prints this code with its meaning, so a removal that did nothing has to say so (#1107).
    if ($removed.Output -notmatch 'is removed') { Bad ('the removal did not say what it did for ' + $root.Name + ': "' + $removed.Output + '"') }
    $again = Invoke-RuleScript -Path $runnable -Arguments $uninstall
    if ($again.Code -ne 3 -or $again.Output -notmatch 'nothing was removed') { Bad ($script:caseText.silent + $root.Name + ': exit ' + $again.Code + ' and "' + $again.Output + '", where 3 and a sentence are what say there is nothing of ours') }
    else { Ok ($root.Name + ': a second uninstall exits 3 and says nothing was removed') }
  }
}

}
finally {
  Remove-Item -LiteralPath $script:scratch -Recurse -Force -ErrorAction SilentlyContinue
}

if ($ProveItBites) {
  # The other half of a case: it has to fail when the thing it checks is wrong, and it has to be the case the defect is for - a run that failed for some
  # other reason is an environment fault reported as a proof.
  $expected = $script:caseText.public
  if ($Mutant -eq 'record') { $expected = $script:caseText.record + 'a data root on another disk' }
  if ($Mutant -eq 'silent') { $expected = $script:caseText.silent + 'the default data root' }
  if ($Mutant -eq 'mdns') { $expected = $script:caseText.mdns }
  # The comparison, on both sides normalised the same way, and it is still a prefix of a whole recorded line: a case that failed for another reason does
  # not pass it. The file is read with a fresh handle - `AppendAllText` closes after every call - so there is nothing to flush and no writer open.
  $expectedNormalised = Normalise-CaseLine -Text $expected
  $recorded = @()
  if (Test-Path -LiteralPath $script:failuresFile) {
    $recorded = @([System.IO.File]::ReadAllText($script:failuresFile) -split "`r?`n" | ForEach-Object { Normalise-CaseLine -Text $_ } | Where-Object { $_ -ne '' })
  }
  $matched = $false
  # What was compared, not only what was printed: the collection, each line's own length, the phrase, and the verdict for each line. A gate that says
  # "none of them begins" has to be able to show which ones it looked at.
  Say ('gate: ' + $recorded.Count + ' recorded line(s), expecting a line that begins "' + $expectedNormalised + '" (' + $expectedNormalised.Length + ' characters)')
  for ($index = 0; $index -lt $recorded.Count; $index++) {
    $line = [string]$recorded[$index]
    $isMatch = $line.StartsWith($expectedNormalised, [System.StringComparison]::Ordinal)
    Say ('gate: line ' + $index + ', ' + $line.Length + ' characters, begins-with=' + $isMatch + ': "' + $line + '"')
    if ($isMatch) { $matched = $true; break }
  }
  if (-not $matched) {
    Say ('the cases do not see the defect "' + $Mutant + '" they exist for: ' + $failures + ' failed, and none of them begins "' + $expectedNormalised + '"')
    # Both sides, and then both sides as code points: an invisible difference is the one thing a printed line cannot show, and this is the last place a
    # comparison can be wrong without saying why.
    if ($recorded.Count -gt 0) {
      Say ('what they did record: ' + ($recorded -join ' | '))
      $first = [string]$recorded[0]
      $limit = [Math]::Min($expectedNormalised.Length, $first.Length)
      $difference = -1
      for ($i = 0; $i -lt $limit; $i++) {
        if ($expectedNormalised[$i] -ne $first[$i]) { $difference = $i; break }
      }
      if ($difference -ge 0) {
        Say ('the first difference is character ' + $difference + ': expected "' + $expectedNormalised.Substring($difference, [Math]::Min(20, $expectedNormalised.Length - $difference)) + '" (' + [int]$expectedNormalised[$difference] + '), recorded "' + $first.Substring($difference, [Math]::Min(20, $first.Length - $difference)) + '" (' + [int]$first[$difference] + ')')
      }
      else { Say ('the first ' + $limit + ' characters are identical, so the difference is length or nothing at all') }
    }
    Remove-Item -LiteralPath $script:failuresFile -Force -ErrorAction SilentlyContinue
    exit 1
  }
  Remove-Item -LiteralPath $script:failuresFile -Force -ErrorAction SilentlyContinue
  Say ('the cases bite: ' + $failures + ' failed against the mutant "' + $Mutant + '", including "' + $expected + '"')
  exit 0
}

Remove-Item -LiteralPath $script:failuresFile -Force -ErrorAction SilentlyContinue
if ($failures -gt 0) {
  Say ('the firewall rule cannot be trusted: ' + $failures + ' finding(s)')
  exit 1
}
Say 'the clinic firewall rule is inbound TCP on the port given, Domain and Private only; the read-back refuses every other shape, and the uninstaller removes it'
exit 0
