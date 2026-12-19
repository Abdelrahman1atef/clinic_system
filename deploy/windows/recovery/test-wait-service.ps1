#Requires -Version 5.1
<#
.SYNOPSIS
  Runs `Wait-ServiceState` from the installer against a fake SCM: the poll, the fail-fast, and the bound.

.DESCRIPTION
  079 (WP-06). The installer announced a state it had not established: the SCM answers a start while the service is still `StartPending`, so reading
  `Get-Service` once exited 5 with a working service behind it. The fix is a bounded poll that treats `Stopped` as broken rather than slow, and this is
  the case for it - the real function, taken out of the real installer, against a `Get-Service` that answers whatever the sequence says.

  It is a PowerShell script and not a jest case because the function is PowerShell: a test in the Node suite could only read the script's text, and a
  text assertion about a loop is not a test of the loop. `windows-recovery.yml` runs this where PowerShell exists.

  Exits 0 when every case passes, 1 with the failing case named.
#>
param(
  [string]$Installer = ''
)

$ErrorActionPreference = 'Stop'
if ($Installer -eq '') { $Installer = Join-Path $PSScriptRoot 'install-recovery-service.ps1' }

function Say {
  param([string]$Text)
  Write-Host $Text
}

$failures = 0
function Check {
  param([string]$Name, [bool]$Condition, [string]$Detail = '')
  if ($Condition) {
    Say ('  PASS  ' + $Name)
  }
  else {
    $script:failures = $script:failures + 1
    Say ('  FAIL  ' + $Name + $(if ($Detail -ne '') { ' - ' + $Detail } else { '' }))
  }
}

# The function out of the installer, and nothing else: the rest of that script installs a service and cannot run here.
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Installer, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors -ne $null -and $parseErrors.Count -gt 0) {
  Say ('install-recovery-service.ps1 does not parse: ' + $parseErrors[0].Message)
  exit 1
}
$functions = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Wait-ServiceState' }, $true)
if ($functions.Count -ne 1) {
  Say ('expected exactly one Wait-ServiceState in the installer, found ' + $functions.Count)
  exit 1
}
Invoke-Expression $functions[0].Extent.Text
if (-not (Get-Command Wait-ServiceState -ErrorAction SilentlyContinue)) {
  Say 'Wait-ServiceState did not load from the installer'
  exit 1
}

# A Get-Service that answers the sequence. `$global:fakeForever` is for the case where the status never changes.
$global:fakeStatuses = @()
$global:fakeForever = ''
function global:Get-Service {
  [CmdletBinding()]
  param([string]$Name)
  if ($global:fakeForever -ne '') { return [pscustomobject]@{ Status = $global:fakeForever } }
  if ($global:fakeStatuses.Count -gt 0) {
    $next = $global:fakeStatuses[0]
    if ($global:fakeStatuses.Count -gt 1) { $global:fakeStatuses = @($global:fakeStatuses[1..($global:fakeStatuses.Count - 1)]) }
    return [pscustomobject]@{ Status = $next }
  }
  return [pscustomobject]@{ Status = 'Running' }
}

Say 'Wait-ServiceState against a fake SCM'

# 1 - the case the runner hit: StartPending, then Running.
$global:fakeStatuses = @('StartPending', 'StartPending', 'Running')
$global:fakeForever = ''
$result = Wait-ServiceState -Name 'clinic-recovery' -Seconds 30
Check 'StartPending twice and then Running is a pass' ($result.Ok -eq $true -and $result.State -eq 'Running') ('Ok=' + $result.Ok + ' State=' + $result.State)

# 2 - Stopped is broken, not slow: it must not wait out the bound.
$global:fakeStatuses = @()
$global:fakeForever = 'Stopped'
$started = Get-Date
$result = Wait-ServiceState -Name 'clinic-recovery' -Seconds 30
$elapsed = ((Get-Date) - $started).TotalSeconds
Check 'Stopped fails at once' ($result.Ok -eq $false -and $result.State -eq 'Stopped') ('Ok=' + $result.Ok + ' State=' + $result.State)
Check 'Stopped does not wait for the bound' ($elapsed -lt 5) ('waited ' + [math]::Round($elapsed, 1) + 's of a 30s bound')

# 3 - a status that never changes ends at the bound, and says what it last saw.
$global:fakeForever = 'StartPending'
$started = Get-Date
$result = Wait-ServiceState -Name 'clinic-recovery' -Seconds 2
$elapsed = ((Get-Date) - $started).TotalSeconds
Check 'a status that never changes ends at the bound' ($result.Ok -eq $false -and $result.State -eq 'StartPending') ('Ok=' + $result.Ok + ' State=' + $result.State)
Check 'the bound is the bound' ($elapsed -ge 2 -and $elapsed -lt 15) ('waited ' + [math]::Round($elapsed, 1) + 's of a 2s bound')

# 4 - a service that is not there at all is a failure with a state, not an exception.
$global:fakeStatuses = @()
$global:fakeForever = ''
function global:Get-Service {
  [CmdletBinding()]
  param([string]$Name)
  return $null
}
$result = Wait-ServiceState -Name 'clinic-recovery' -Seconds 5
Check 'a missing service is a failure with a state' ($result.Ok -eq $false -and $result.State -eq 'not found') ('Ok=' + $result.Ok + ' State=' + $result.State)

Say ''
if ($failures -gt 0) {
  Say ('FAILED: ' + $failures + ' case(s)')
  exit 1
}
Say 'PASSED: the installer waits for Running, fails fast on Stopped, and says what it last saw when the bound runs out.'
exit 0
