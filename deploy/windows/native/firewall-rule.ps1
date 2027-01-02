#Requires -Version 5.1
<#
.SYNOPSIS
  The one inbound rule the clinic needs, written by the installer and removed by the uninstaller - and the read-back that says it is really there.

.DESCRIPTION
  079 (T029, G19). A clinic's gateway serves the clinic's address on 443 on every interface, and Windows' default inbound policy blocks that port.
  Until this file existed, the installation opened nothing: a workstation on the same network could not reach the host at all, and the join failed
  for a reason that had nothing to do with the join. The Caddyfile's own comment admitted it - "a second port to open on a machine whose firewall
  this installation does not manage yet".

  Three decisions, each of them narrow on purpose:

  * **The port, not the program.** A rule scoped to `caddy.exe` breaks on every update that moves or replaces the binary, and the update replaces
    exactly that. The scope here is the clinic's own port on the clinic's own profiles.
  * **Domain and Private, never Public.** A clinic machine that joins a cafe's network must not become a clinic other people on that network can
    reach. If the machine is on a Public profile the rule is inert, and that is the answer - the rule is not widened. What the installation no longer
    does is stay silent about it: an inert rule and a broken clinic look the same from the other machine, so `Add` writes one line naming the Public
    interface when there is one, because the person who ran the installation is the only one who can mark the network Private or join the machine to
    the clinic's domain. The decision is unchanged; the silence is not.
  * **The record, so the uninstaller removes what this added and nothing else.** `C:\ProgramData\Kelancare\firewall-rule.json` names the rule by its
    display name. A rule a person added by hand is not this uninstaller's to change. One machine has one such rule, so it has one record, in one place:
    the uninstaller does not know an installation's data root, and a record kept there was one it could not find (#1077).

  **What is proved where.** `Get-ClinicFirewallRuleParameters` and `Test-ClinicFirewallRule` are pure functions and `test-firewall-rule.ps1` holds them
  without a firewall: no Public profile, the port, inbound, allow, TCP, and a read-back that fails when the rule is disabled or on Public. What only
  a machine can prove is that Windows accepted the rule - which is why `Add` reads it back and refuses on a mismatch instead of reporting success.

  **A second rule, since T029's name work (#1160).** A clinic publishes its own name on the clinic's network, and a workstation's query arrives as inbound
  UDP 5353 - a port Windows' default inbound policy blocks, exactly as it blocks 443. So this file writes two rules and removes both: the clinic's
  address on TCP 443, and the name lookup on UDP 5353. The second is narrower than the first in the one way that matters here: it accepts only from
  the machine's own local subnets, because a name lookup is a question a machine on the clinic's network asks and nobody else has a reason to.

  Both rules carry the same two decisions as before - Domain and Private, never the profile a cafe's network uses - and both are recorded in the one
  file the uninstaller reads, so an uninstall leaves nothing of either behind.

.PARAMETER Add
  Write the rule (idempotent: an earlier rule of the same name is removed first, so a reinstall does not stack them), read it back, record it.

.PARAMETER Remove
  The uninstaller's half: remove the rule the record names, then the record. No record means nothing of ours is there, which is exit 3 rather than
  a failure.

.PARAMETER Port
  The port the clinic serves on. 443 for every installation `native-stack.ps1` builds, which refuses an address that is not on 443.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File firewall-rule.ps1 -Add -Port 443
  powershell -ExecutionPolicy Bypass -File firewall-rule.ps1 -Remove
#>
[CmdletBinding()]
param(
  [switch]$Add,
  [switch]$Remove,
  [int]$Port = 443
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# The display name is the rule's identity: it is what the record stores, what the read-back looks for, and what the uninstaller removes by. A name
# a person would recognise in `wf.msc` rather than a GUID, because the one time this matters a person is reading that list.
$script:RuleName = 'KelanCare clinic'
# The name lookup is a rule of its own: one Windows rule carries one protocol, and TCP 443 and UDP 5353 are not the same permission. The display name
# is deliberately not a prefix of the other one, so `Get-NetFirewallRule -DisplayName 'KelanCare clinic'` - which the installer's own proof reads -
# still finds exactly one rule and not two.
$script:NameRuleName = 'KelanCare clinic name'
$script:NameRulePort = 5353
# Not a parameter: whoever adds the rule and whoever removes it have to name the same file, and the uninstaller passes nothing (#1077).
$script:RecordFile = 'C:\ProgramData\Kelancare\firewall-rule.json'

# To the host, not to the output: `Remove-ClinicFirewallRule` returns the exit code, and a sentence in its output became part of that value - `exit` was
# given both, answered 0 and printed neither (#1107). A child process's host is its stdout, so the installer and the uninstaller still read every line.
function Say {
  param([string]$Text)
  Write-Host $Text
}

<#
  What `New-NetFirewallRule` is given, as a value rather than a call - so the shape can be asserted where there is no firewall, and so the profiles
  are a decision in one place.

  **A hashtable, not an array.** A cmdlet binds an array's elements as positional values, so `New-NetFirewallRule @('-DisplayName', $name, ...)` hands
  `-DisplayName` to the first positional parameter as the value it is being asked for - "A positional parameter cannot be found that accepts argument
  '-DisplayName'." Array splatting is the right form for a native executable (`& powershell @arguments`, which this tree uses elsewhere) and the wrong
  form for a cmdlet. The Windows lane said exactly that the first time this ran; the case below now asserts the object is a dictionary rather than
  only reading its contents, because the contents were right the whole time.

  `-Profile` takes one string: the list is comma-separated without spaces, which is the form the cmdlet's own help shows.
#>
function Get-ClinicFirewallRuleParameters {
  param(
    [int]$Port = 443,
    [string]$Name = 'KelanCare clinic',
    [string]$Protocol = 'TCP',
    [string]$RemoteAddress = '',
    [string]$Description = 'The clinic''s address: HTTPS on this machine, served to the machines on the clinic''s own network.'
  )
  $parameters = [ordered]@{
    DisplayName = $Name
    Description = $Description
    Direction = 'Inbound'
    Action = 'Allow'
    Protocol = $Protocol
    LocalPort = $Port
    Profile = 'Domain,Private'
    Enabled = 'True'
  }
  # Only the name lookup carries one, and it is written as a key rather than an empty value: `-RemoteAddress ''` is not "anywhere", it is an argument
  # Windows refuses. A rule without the key accepts from anywhere, which is why the key is added only where it is meant.
  if (-not [string]::IsNullOrWhiteSpace($RemoteAddress)) { $parameters['RemoteAddress'] = $RemoteAddress }
  return $parameters
}

<#
  Whether a rule as Windows reports it is the rule this file wrote. `$Rule` is what `Get-NetFirewallRule` returns and `$PortFilter` what
  `Get-NetFirewallPortFilter` returns for it; both are passed in so this can be read from a fixture.

  Anything it cannot read is a failure, not a pass: a rule that is not there, or whose fields came back empty, is not a rule that allows the port.
#>
function Test-ClinicFirewallRule {
  param($Rule, $PortFilter, [int]$Port = 443, [string]$Name = 'KelanCare clinic', [string]$Protocol = 'TCP', [string]$RemoteAddress = '', $AddressFilter = $null)
  if ($null -eq $Rule) { return @{ Ok = $false; Problem = 'missing' } }
  if ([string]$Rule.DisplayName -ne $Name) { return @{ Ok = $false; Problem = ('display name is ' + [string]$Rule.DisplayName) } }
  if ([string]$Rule.Enabled -ne 'True') { return @{ Ok = $false; Problem = ('enabled is ' + [string]$Rule.Enabled) } }
  if ([string]$Rule.Direction -ne 'Inbound') { return @{ Ok = $false; Problem = ('direction is ' + [string]$Rule.Direction) } }
  if ([string]$Rule.Action -ne 'Allow') { return @{ Ok = $false; Problem = ('action is ' + [string]$Rule.Action) } }
  if ([string]$Rule.Profile -ne 'Domain, Private') { return @{ Ok = $false; Problem = ('profile is ' + [string]$Rule.Profile) } }
  if ($null -eq $PortFilter) { return @{ Ok = $false; Problem = 'no port filter' } }
  if ([string]$PortFilter.Protocol -ne $Protocol) { return @{ Ok = $false; Problem = ('protocol is ' + [string]$PortFilter.Protocol) } }
  # Windows reports a single port as a string and a range as an array; the rule this file writes is always one port.
  $localPort = @($PortFilter.LocalPort)[0]
  if ([string]$localPort -ne [string]$Port) { return @{ Ok = $false; Problem = ('local port is ' + [string]$localPort) } }
  # A rule that names the name lookup's port and accepts from anywhere is not the rule this file writes: the narrower scope is the whole reason the
  # second rule exists, so it is read back rather than assumed.
  if (-not [string]::IsNullOrWhiteSpace($RemoteAddress)) {
    if ($null -eq $AddressFilter) { return @{ Ok = $false; Problem = 'no address filter' } }
    $reported = (@($AddressFilter.RemoteAddress) | Where-Object { $_ }) -join ','
    if ([string]$reported -ne $RemoteAddress) { return @{ Ok = $false; Problem = ('remote address is ' + [string]$reported) } }
  }
  return @{ Ok = $true; Problem = '' }
}

<#
  Whether this machine is on a network Windows calls Public, as one sentence for the installation's output - or `$null` when it is not.

  The rules this file writes are Domain and Private on purpose, so on a Public network they are inert, and an inert rule is indistinguishable from a
  clinic that does not answer: the installation says it opened the port and nothing on the network can reach it. The sentence changes nothing about the
  rule - widening it to Public is the decision this file refuses - and exists because the person running the installation can act on it.

  `$Profiles` is what `Get-NetConnectionProfile` returns, passed in rather than read here, so the sentence is asserted where there is no firewall.
#>
function Get-ClinicPublicProfileWarning {
  param($Profiles)
  $public = @($Profiles | Where-Object {
      $null -ne $_ -and
      [string]$_.NetworkCategory -eq 'Public' -and
      [string]$_.IPv4Connectivity -ne 'Disconnected'
    })
  if ($public.Count -eq 0) { return $null }
  $aliases = @($public | ForEach-Object { [string]$_.InterfaceAlias } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  $where = 'this machine'
  if ($aliases.Count -gt 0) { $where = ($aliases -join ', ') }
  return ('this machine is on a Public network profile (' + $where + '). The rules above apply on Domain and Private networks only, so on this network nothing reaches the clinic by address or by name: mark the network Private, or join this machine to the clinic''s domain')
}

<#
  The rule as it is now, or `$null` when there is none. One name, one rule: a second rule with the same display name would be a second rule the
  read-back could pick the wrong one of, so a duplicate is removed by `Add` before it writes.
#>
function Get-ClinicFirewallRule {
  param([string]$Name = 'KelanCare clinic')
  # `-DisplayName` takes a wildcard pattern, so the exact comparison is what makes "one rule per name" true rather than approximately true: two rules
  # whose names are near each other must not make the read-back guess which one it is looking at.
  $rules = @(Get-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue | Where-Object { [string]$_.DisplayName -ceq $Name })
  if ($rules.Count -eq 0) { return $null }
  $rule = $rules[0]
  $filter = $null
  try { $filter = $rule | Get-NetFirewallPortFilter -ErrorAction Stop } catch { $filter = $null }
  $addresses = $null
  try { $addresses = $rule | Get-NetFirewallAddressFilter -ErrorAction Stop } catch { $addresses = $null }
  return @{ Rule = $rule; PortFilter = $filter; AddressFilter = $addresses; Count = $rules.Count }
}

function Add-ClinicFirewallRule {
  param([int]$Port = 443, [string]$Name = 'KelanCare clinic')
  # The two rules this product owns, as values: the clinic's address, and the name a workstation resolves to find it. A new rule is a line here and a
  # case in `test-firewall-rule.ps1`; nothing else in this file grows.
  $specs = @(
    @{
      Name = $Name
      Port = $Port
      Protocol = 'TCP'
      RemoteAddress = ''
      Description = 'The clinic''s address: HTTPS on this machine, served to the machines on the clinic''s own network.'
    },
    @{
      Name = $script:NameRuleName
      Port = $script:NameRulePort
      Protocol = 'UDP'
      RemoteAddress = 'LocalSubnet'
      Description = 'The clinic''s name on the clinic''s own network: the name lookup a workstation makes to find this machine. Local subnets only.'
    }
  )
  $records = @()
  $written = @()
  try {
    foreach ($spec in $specs) {
      $existing = Get-ClinicFirewallRule -Name $spec.Name
      if ($null -ne $existing) {
        # Idempotent rather than incremental: the rule this file writes is the whole of what it means, so a reinstall replaces it.
        Remove-NetFirewallRule -DisplayName $spec.Name -ErrorAction SilentlyContinue
      }
      # Splatted from a hashtable: see `Get-ClinicFirewallRuleParameters` for why an array is the wrong shape here.
      $parameters = Get-ClinicFirewallRuleParameters -Port $spec.Port -Protocol $spec.Protocol -Name $spec.Name -RemoteAddress $spec.RemoteAddress -Description $spec.Description
      $null = New-NetFirewallRule @parameters
      $written = @($written) + $spec.Name
      $read = Get-ClinicFirewallRule -Name $spec.Name
      if ($null -eq $read) { throw ('Windows accepted the rule "' + $spec.Name + '" and does not list it afterwards') }
      if ($read.Count -gt 1) { throw ('there are ' + $read.Count + ' rules named "' + $spec.Name + '"; the read-back cannot say which one allows the port') }
      $test = Test-ClinicFirewallRule -Rule $read.Rule -PortFilter $read.PortFilter -AddressFilter $read.AddressFilter -Port $spec.Port -Protocol $spec.Protocol -Name $spec.Name -RemoteAddress $spec.RemoteAddress
      if (-not $test.Ok) { throw ('the rule "' + $spec.Name + '" is there and is not the rule this file wrote: ' + $test.Problem) }
      $scope = 'anywhere'
      if (-not [string]::IsNullOrWhiteSpace($spec.RemoteAddress)) { $scope = $spec.RemoteAddress }
      $records += [ordered]@{
        name = $spec.Name
        port = $spec.Port
        protocol = $spec.Protocol
        profiles = 'Domain,Private'
        remote_address = $scope
        added_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
      }
      Say ('firewall: "' + $spec.Name + '" allows inbound ' + $spec.Protocol + ' ' + $spec.Port + ' on Domain and Private from ' + $scope + ', read back from Windows')
    }
  }
  catch {
    # Half an installation is worse than none: a rule without a record is a rule the uninstaller cannot find, which is #1077 again in a new shape.
    foreach ($added in $written) { Remove-NetFirewallRule -DisplayName $added -ErrorAction SilentlyContinue }
    throw
  }
  # One record, one file, both rules: the uninstaller runs `-Remove` and nothing else, so everything it has to remove is named here.
  $record = [ordered]@{
    rules = $records
    added_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  }
  $directory = Split-Path -Parent $script:RecordFile
  if (-not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
  [System.IO.File]::WriteAllText($script:RecordFile, (($record | ConvertTo-Json -Depth 4) + "`n"), (New-Object System.Text.UTF8Encoding($false)))
  Say ('record: ' + $script:RecordFile)
  # One line, and only when it is true. A machine with no firewall cmdlet, or a network that cannot be read, says nothing extra: this is a sentence for
  # a person, and the rules are written either way.
  $profiles = @()
  try { $profiles = @(Get-NetConnectionProfile -ErrorAction Stop) } catch { $profiles = @() }
  $profileWarning = Get-ClinicPublicProfileWarning -Profiles $profiles
  if ($null -ne $profileWarning) { Say ('firewall: ' + $profileWarning) }
}

function Remove-ClinicFirewallRule {
  if (-not (Test-Path -LiteralPath $script:RecordFile)) {
    Say ('no record at ' + $script:RecordFile + ': this installation added no firewall rule, so nothing was removed')
    return 3
  }
  $record = Get-Content -LiteralPath $script:RecordFile -Raw | ConvertFrom-Json
  # A record written before the name lookup existed names one rule and no list. It is read as a one-rule list rather than refused: an installation
  # upgraded from that build still has to lose its rule.
  $names = @()
  if ($null -ne $record.PSObject.Properties['rules']) {
    $names = @($record.rules | ForEach-Object { [string]$_.name } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  }
  elseif (-not [string]::IsNullOrWhiteSpace([string]$record.name)) {
    $names = @([string]$record.name)
  }
  if ($names.Count -eq 0) {
    Say ('the record at ' + $script:RecordFile + ' names no rule, so nothing was removed')
    return 3
  }
  $removed = 0
  foreach ($name in $names) {
    $existing = Get-ClinicFirewallRule -Name $name
    if ($null -eq $existing) { continue }
    Remove-NetFirewallRule -DisplayName $name
    $removed = $removed + 1
    Say ('firewall: the rule "' + $name + '" is removed')
  }
  Remove-Item -LiteralPath $script:RecordFile -Force
  if ($removed -eq 0) {
    # The rules are gone already - somebody removed them by hand, or an earlier uninstall did. The record is still this product's, so it goes.
    Say ('the rules ' + ($names -join ', ') + ' were already gone; the record is removed')
    return 0
  }
  Say ('the record is removed with them: ' + $script:RecordFile)
  return 0
}

# The entry point, and only when this file is the program being run: `test-firewall-rule.ps1` dot-sources it to reach the two pure functions, and a
# script that ran its own command on being dot-sourced would have that test removing rules from whatever machine it ran on.
if ($MyInvocation.InvocationName -ne '.') {
  if ($Add -and $Remove) {
    Say 'the firewall rule is added or removed, not both'
    exit 1
  }
  if (-not $Add -and -not $Remove) {
    Say 'usage: firewall-rule.ps1 -Add [-Port 443] | -Remove'
    exit 1
  }

  try {
    if ($Add) {
      Add-ClinicFirewallRule -Port $Port
      exit 0
    }
    exit (Remove-ClinicFirewallRule)
  }
  catch {
    # One line and a code, never a stack trace: the installer's step and the uninstaller's line both print what this says.
    Say ('firewall: ' + $_.Exception.Message)
    exit 1
  }
}
