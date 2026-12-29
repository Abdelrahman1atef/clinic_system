#Requires -Version 5.1
<#
  079 (WP-06 slice 2, #1071): the real apply driver, with a delay in front of one phase, so a lane can kill an apply *inside* that phase rather than
  hoping to win a race with a fast one.

  This is a test harness and says so: it adds a sleep and then calls `apply-update.ps1` for the same phase with the same package. It exists because the
  property worth proving - an apply that was interrupted refuses the next attempt and names the phase it stopped in - cannot be proved by killing a
  process at an arbitrary moment. `migrating` on a real installation is a handful of schema commands, and a lane that polled the journal and then killed
  the process would either miss the phase or kill it after it finished, and both of those would pass while proving nothing.

  The delay is placed *before* the phase's own work, which is exactly where the journal has already said `started` for that phase and nothing of the
  phase has run yet: the state the CLI is meant to find on the next attempt.

  Parameters are the driver's own - a positional phase and `-Package` - plus `-DelaySeconds` and `-RealDriver`. Nothing else is added, because the CLI
  passes the phase and the package and would break on anything else.
#>
param(
  [Parameter(Position = 0)][string]$Phase = '',
  [string]$Package = '',
  [int]$DelaySeconds = 120,
  [string]$RealDriver = ''
)

$ErrorActionPreference = 'Stop'

if ($RealDriver -eq '') { $RealDriver = Join-Path $PSScriptRoot 'apply-update.ps1' }
if (-not (Test-Path -LiteralPath $RealDriver)) {
  Write-Host ('FAILED  ' + $Phase + ': the real driver is not there: ' + $RealDriver)
  exit 1
}

if ($Phase -eq 'migrating') {
  Write-Host ('HOLDING  migrating: sleeping ' + $DelaySeconds + 's before the phase runs, so the lane can stop this process inside it')
  Start-Sleep -Seconds $DelaySeconds
}

& powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $RealDriver $Phase -Package $Package
exit $LASTEXITCODE
