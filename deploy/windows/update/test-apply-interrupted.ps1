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

# The delay, from the environment when the lane sets one. The CLI invokes this file the way it invokes the real driver - a phase and `-Package`, and
# nothing else - so the lane cannot pass `-DelaySeconds`, and a lane stuck with the 120-second default could only assert the marker was absent while the
# survivor was still asleep: green, and the property absent. Twenty seconds is still far longer than the poll interval and than a fast `migrating`, so
# the kill still lands inside the phase.
if ($env:KELANCARE_INTERRUPT_DELAY) { $DelaySeconds = [int]$env:KELANCARE_INTERRUPT_DELAY }

# The marker, when the lane sets one, is written after the delay and before the phase's own work. It arrives in the environment rather than as a
# parameter because the CLI invokes this file the way it invokes the real driver - a phase and `-Package`, and nothing else - so a parameter the CLI does
# not pass would be a parameter that is never set. A lane that kills this process inside the phase asserts this file never appears: without it, a child
# that survived the kill and finished the phase looks exactly like a clean interruption, which is the one state the product must never reach.
$Marker = [string]$env:KELANCARE_INTERRUPT_MARKER

$ErrorActionPreference = 'Stop'

# The real driver this harness delegates to. Named by the environment when a lane wants a different one; it arrives there rather than as a parameter for the
# same reason the delay does - the CLI passes this file a phase and `-Package`, and nothing else.
#
# #1096 removed the per-phase redirect this file used to carry (`KELANCARE_REAL_DRIVER_REPLACING`, which swapped the driver for `replacing` only). It existed
# for one experiment - replace the installer's ancestry and see whether the apply's CLI still died - and the experiment answered that it did. The architecture
# replaced the question: `replacing` now starts the phases after itself in a process of its own, so no harness needs to rearrange that phase to ask anything.
if ($env:KELANCARE_REAL_DRIVER) { $RealDriver = $env:KELANCARE_REAL_DRIVER }
if ($RealDriver -eq '') { $RealDriver = Join-Path $PSScriptRoot 'apply-update.ps1' }
$PhaseDriver = $RealDriver
if (-not (Test-Path -LiteralPath $RealDriver)) {
  Write-Host ('FAILED  ' + $Phase + ': the real driver is not there: ' + $RealDriver)
  exit 1
}

if ($Phase -eq 'migrating') {
  Write-Host ('HOLDING  migrating: sleeping ' + $DelaySeconds + 's before the phase runs, so the lane can stop this process inside it')
  Start-Sleep -Seconds $DelaySeconds
  if ($Marker -ne '') {
    # Reaching this line means the delay finished and the phase is about to run. If the lane killed the tree this file is never written, and its absence
    # is the evidence that nothing survived to finish the phase.
    [System.IO.File]::WriteAllText($Marker, 'the delay finished, so this process survived the kill and is about to run migrating')
    Write-Host ('SURVIVED  the delay finished and the marker was written to ' + $Marker)
  }
}

# The handover reaches the real driver through the environment, which this harness inherits and passes on: the task `replacing` must start, and the journal
# the phases are recorded in. Nothing here reads them, and nothing here decides whether a handover happens - the driver does, and the CLI reads what it wrote.
& powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $PhaseDriver $Phase -Package $Package
exit $LASTEXITCODE
