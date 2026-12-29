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
    reach. If the machine is on a Public profile the rule is inert, and that is the answer, not a warning to click past.
  * **The record, so the uninstaller removes what this added and nothing else.** `C:\ProgramData\Kelancare\firewall-rule.json` names the rule by its
    display name. A rule a person added by hand is not this uninstaller's to change. One machine has one such rule, so it has one record, in one place:
    the uninstaller does not know an installation's data root, and a record kept there was one it could not find (#1077).

  **What is proved where.** `Get-ClinicFirewallRuleParameters` and `Test-ClinicFirewallRule` are pure functions and `test-firewall-rule.ps1` holds them
  without a firewall: no Public profile, the port, inbound, allow, TCP, and a read-back that fails when the rule is disabled or on Public. What only
  a machine can prove is that Windows accepted the rule - which is why `Add` reads it back and refuses on a mismatch instead of reporting success.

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
  param([int]$Port = 443, [string]$Name = 'KelanCare clinic')
  return [ordered]@{
    DisplayName = $Name
    Description = 'The clinic''s address: HTTPS on this machine, served to the machines on the clinic''s own network.'
    Direction = 'Inbound'
    Action = 'Allow'
    Protocol = 'TCP'
    LocalPort = $Port
    Profile = 'Domain,Private'
    Enabled = 'True'
  }
}

<#
  Whether a rule as Windows reports it is the rule this file wrote. `$Rule` is what `Get-NetFirewallRule` returns and `$PortFilter` what
  `Get-NetFirewallPortFilter` returns for it; both are passed in so this can be read from a fixture.

  Anything it cannot read is a failure, not a pass: a rule that is not there, or whose fields came back empty, is not a rule that allows the port.
#>
function Test-ClinicFirewallRule {
  param($Rule, $PortFilter, [int]$Port = 443, [string]$Name = 'KelanCare clinic')
  if ($null -eq $Rule) { return @{ Ok = $false; Problem = 'missing' } }
  if ([string]$Rule.DisplayName -ne $Name) { return @{ Ok = $false; Problem = ('display name is ' + [string]$Rule.DisplayName) } }
  if ([string]$Rule.Enabled -ne 'True') { return @{ Ok = $false; Problem = ('enabled is ' + [string]$Rule.Enabled) } }
  if ([string]$Rule.Direction -ne 'Inbound') { return @{ Ok = $false; Problem = ('direction is ' + [string]$Rule.Direction) } }
  if ([string]$Rule.Action -ne 'Allow') { return @{ Ok = $false; Problem = ('action is ' + [string]$Rule.Action) } }
  if ([string]$Rule.Profile -ne 'Domain, Private') { return @{ Ok = $false; Problem = ('profile is ' + [string]$Rule.Profile) } }
  if ($null -eq $PortFilter) { return @{ Ok = $false; Problem = 'no port filter' } }
  if ([string]$PortFilter.Protocol -ne 'TCP') { return @{ Ok = $false; Problem = ('protocol is ' + [string]$PortFilter.Protocol) } }
  # Windows reports a single port as a string and a range as an array; the rule this file writes is always one port.
  $localPort = @($PortFilter.LocalPort)[0]
  if ([string]$localPort -ne [string]$Port) { return @{ Ok = $false; Problem = ('local port is ' + [string]$localPort) } }
  return @{ Ok = $true; Problem = '' }
}

<#
  The rule as it is now, or `$null` when there is none. One name, one rule: a second rule with the same display name would be a second rule the
  read-back could pick the wrong one of, so a duplicate is removed by `Add` before it writes.
#>
function Get-ClinicFirewallRule {
  param([string]$Name = 'KelanCare clinic')
  $rules = @(Get-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue)
  if ($rules.Count -eq 0) { return $null }
  $rule = $rules[0]
  $filter = $null
  try { $filter = $rule | Get-NetFirewallPortFilter -ErrorAction Stop } catch { $filter = $null }
  return @{ Rule = $rule; PortFilter = $filter; Count = $rules.Count }
}

function Add-ClinicFirewallRule {
  param([int]$Port = 443, [string]$Name = 'KelanCare clinic')
  $existing = Get-ClinicFirewallRule -Name $Name
  if ($null -ne $existing) {
    # Idempotent rather than incremental: the rule this file writes is the whole of what it means, so a reinstall replaces it.
    Remove-NetFirewallRule -DisplayName $Name -ErrorAction SilentlyContinue
  }
  # Splatted from a hashtable: see `Get-ClinicFirewallRuleParameters` for why an array is the wrong shape here.
  $parameters = Get-ClinicFirewallRuleParameters -Port $Port -Name $Name
  $null = New-NetFirewallRule @parameters
  $read = Get-ClinicFirewallRule -Name $Name
  if ($null -eq $read) { throw ('Windows accepted the rule "' + $Name + '" and does not list it afterwards') }
  if ($read.Count -gt 1) { throw ('there are ' + $read.Count + ' rules named "' + $Name + '"; the read-back cannot say which one allows the port') }
  $test = Test-ClinicFirewallRule -Rule $read.Rule -PortFilter $read.PortFilter -Port $Port -Name $Name
  if (-not $test.Ok) { throw ('the rule "' + $Name + '" is there and is not the rule this file wrote: ' + $test.Problem) }
  $record = [ordered]@{
    name = $Name
    port = $Port
    profiles = 'Domain,Private'
    added_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  }
  $directory = Split-Path -Parent $script:RecordFile
  if (-not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
  [System.IO.File]::WriteAllText($script:RecordFile, (($record | ConvertTo-Json) + "`n"), (New-Object System.Text.UTF8Encoding($false)))
  Say ('firewall: "' + $Name + '" allows inbound TCP ' + $Port + ' on Domain and Private, read back from Windows')
  Say ('record: ' + $script:RecordFile)
}

function Remove-ClinicFirewallRule {
  if (-not (Test-Path -LiteralPath $script:RecordFile)) {
    Say ('no record at ' + $script:RecordFile + ': this installation added no firewall rule, so nothing was removed')
    return 3
  }
  $record = Get-Content -LiteralPath $script:RecordFile -Raw | ConvertFrom-Json
  $name = [string]$record.name
  if ([string]::IsNullOrWhiteSpace($name)) {
    Say ('the record at ' + $script:RecordFile + ' names no rule, so nothing was removed')
    return 3
  }
  $existing = Get-ClinicFirewallRule -Name $name
  if ($null -eq $existing) {
    # The rule is gone already - somebody removed it by hand, or an earlier uninstall did. The record is still this product's, so it goes.
    Remove-Item -LiteralPath $script:RecordFile -Force
    Say ('the rule "' + $name + '" was already gone; the record is removed')
    return 0
  }
  Remove-NetFirewallRule -DisplayName $name
  Remove-Item -LiteralPath $script:RecordFile -Force
  Say ('firewall: the rule "' + $name + '" is removed, and the record with it')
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
