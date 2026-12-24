#Requires -Version 5.1
<#
.SYNOPSIS
  Did the gate really measure the room, or does its answer only read as if it had?

.DESCRIPTION
  #436. The proof's A11b row is the only one that runs the gate's own measurement, and it used to read the gate's sentence alone. The defect it exists
  for made the gate measure 0 bytes, the gate then said "this machine has 0 GB free, and the update needs 6 GB", and the row took that for a real
  refusal and passed. So the row reads the figure instead, from the line the gate leaves in `%TEMP%\kelancare-gate-room.txt`.

  A small disk is not a fault: a machine that really has 2 GB is refused, and that refusal is a measurement.

  Functions only, and nothing assigned at the top level: this file is dot-sourced by the proof and by `test-gate-room.ps1`.
#>

# The gate's line, `supplied=<n> measured=<n> target=<path>`, or $null when there is none or it does not read as one.
function Read-GateRoom {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  $line = [System.IO.File]::ReadAllText($Path).Trim()
  if ($line -notmatch '^supplied=(-?\d+) measured=(\d*) target=(.*)$') { return $null }
  $measured = [int64]0
  if ($Matches[2] -ne '') { $measured = [int64]$Matches[2] }
  return @{ supplied = [int64]$Matches[1]; measured = $measured; target = $Matches[3].Trim(); line = $line }
}

# Why this answer does not prove a measurement, or '' when it does.
function Get-MeasuredRoomFault {
  param([int]$Code, [string]$Text, $Room, [string]$DataRoot)
  if ($Text -match 'cannot say how much room') { return 'the gate could not measure the room' }
  if ($null -eq $Room) { return 'the gate left no line saying what it measured' }
  if ($Room.supplied -ge 0) { return ('the gate was handed a figure instead of measuring one: ' + $Room.line) }
  if ($Room.measured -le 0) { return ('the gate measured nothing: ' + $Room.line) }
  if ($Text -match 'has 0 GB free') { return ('the gate measured room and then answered for 0 GB: ' + $Room.line) }
  # The installation's volume, not the package's: a package on a small stick says nothing about the disk the new files go to.
  if ($Room.target -ne $DataRoot) { return ('the gate measured another place than ' + $DataRoot + ': ' + $Room.line) }
  if ($Code -eq 0) { return '' }
  if ($Code -eq 3 -and $Text -match 'GB free, and the update needs \d+ GB') { return '' }
  return ('expected ACCEPTED or a real room refusal, got exit ' + $Code)
}

# Why this answer does not come from the figure the row supplied, or '' when it does.
function Get-SuppliedRoomFault {
  param([int64]$Supplied, $Room)
  if ($null -eq $Room) { return 'the gate left no line saying what it used' }
  if ($Room.supplied -ne $Supplied) { return ('the figure did not reach the gate: ' + $Room.line) }
  if ($Room.measured -ne $Supplied) { return ('the gate lost the figure it was given: ' + $Room.line) }
  return ''
}
