#Requires -Version 5.1
<#
.SYNOPSIS
  The proof's room rows can go red (#436).

.DESCRIPTION
  Two halves:

    1. the verdict, on the answers the gate really gives: an acceptance and a real 2 GB refusal prove a measurement, a 0 does not;
    2. the gate itself, asked for its room against a fake installation in a temporary folder. It stops at "the Node runtime is missing", which is after
       it has written what it measured - and that is all these cases read. `-ProveItBites` runs the same half against a copy of the gate with the defect
       #436 describes put back, and requires the verdict to refuse it.

  Nothing outside the temporary folder is written, `%TEMP%` included: the gate is started with its own.

  Exits 0 when every case holds, 1 otherwise.
#>
param([switch]$ProveItBites)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'gate-room.ps1')

$script:failures = 0
function Check-Case {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$supplied = [int64]53687091200
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('gate-room-' + [System.Guid]::NewGuid().ToString('N'))
$dataRoot = Join-Path $scratch 'Data'
$installRoot = Join-Path $scratch 'Install'
$package = Join-Path $scratch 'Package'
$childTemp = Join-Path $scratch 'Temp'
$roomFile = Join-Path $childTemp 'kelancare-gate-room.txt'

function Get-RoomFrom([string]$Gate, [int64]$FreeBytes) {
  if (Test-Path -LiteralPath $roomFile) { Remove-Item -LiteralPath $roomFile -Force }
  $before = $env:TEMP
  try {
    $env:TEMP = $childTemp
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $Gate, '-Package', $package, '-InstallRoot', $installRoot, '-DataRoot', $dataRoot)
    if ($FreeBytes -ge 0) { $arguments += @('-FreeBytes', [string]$FreeBytes) }
    $output = & powershell @arguments
    $code = $LASTEXITCODE
  } finally {
    $env:TEMP = $before
  }
  $text = (@($output) | ForEach-Object { [string]$_ }) -join "`n"
  # The gate has to have come as far as the decision, or the cases below would be reading some earlier refusal.
  Check-Case 'the gate went past the measurement' ($code -eq 3 -and $text -match 'the Node runtime is missing') ('exit ' + $code + ': ' + $text)
  return (Read-GateRoom $roomFile)
}

try {
  foreach ($dir in @((Join-Path $dataRoot 'Host\pgsql\bin'), (Join-Path $dataRoot 'Configuration'), $installRoot, $package, $childTemp)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }

  if (-not $ProveItBites) {
    $accepted = 'ACCEPTED  kelancare 0.2.0 can be applied to this installation'
    $zero = 'REFUSED  this machine has 0 GB free, and the update needs 6 GB'
    $small = 'REFUSED  this machine has 2 GB free, and the update needs 6 GB'
    $blind = 'REFUSED  this machine cannot say how much room it has on the drive holding C:\Data, so it cannot tell whether the update fits'
    function Room([int64]$asked, [int64]$measured, [string]$target) { return @{ supplied = $asked; measured = $measured; target = $target; line = 'a line' } }
    $cases = @(
      @{ name = 'an acceptance on a measured disk proves it'; code = 0; text = $accepted; room = (Room -1 24479997952 'C:\Data'); proves = $true },
      @{ name = 'a real 2 GB refusal proves it'; code = 3; text = $small; room = (Room -1 2147483648 'C:\Data'); proves = $true },
      @{ name = 'a 0 GB refusal does not (#436)'; code = 3; text = $zero; room = (Room -1 0 'C:\Data'); proves = $false },
      @{ name = 'an acceptance with nothing measured does not'; code = 0; text = $accepted; room = (Room -1 0 'C:\Data'); proves = $false },
      @{ name = 'a figure lost after the measurement does not'; code = 3; text = $zero; room = (Room -1 24479997952 'C:\Data'); proves = $false },
      @{ name = 'a gate that cannot say does not'; code = 3; text = $blind; room = $null; proves = $false },
      @{ name = 'a gate that left no line does not'; code = 0; text = $accepted; room = $null; proves = $false },
      @{ name = 'a figure somebody supplied does not'; code = 0; text = $accepted; room = (Room 1 1 'C:\Data'); proves = $false },
      @{ name = 'the room on the package''s drive does not'; code = 0; text = $accepted; room = (Room -1 24479997952 'E:\Package'); proves = $false },
      @{ name = 'another refusal does not'; code = 4; text = 'REFUSED  the update package carries no signature'; room = (Room -1 24479997952 'C:\Data'); proves = $false }
    )
    foreach ($case in $cases) {
      $fault = Get-MeasuredRoomFault -Code $case.code -Text $case.text -Room $case.room -DataRoot 'C:\Data'
      Check-Case $case.name (($fault -eq '') -eq $case.proves) ('fault: "' + $fault + '"')
    }
  }

  # The database client the gate asks for the applied migrations. It answers one name; nothing here is about the database.
  Add-Type -OutputType ConsoleApplication -OutputAssembly (Join-Path $dataRoot 'Host\pgsql\bin\psql.exe') -TypeDefinition 'public static class Psql { public static int Main() { System.Console.WriteLine("20260101000000_init"); return 0; } }'
  [System.IO.File]::WriteAllText((Join-Path $dataRoot 'Configuration\.env'), 'DATABASE_URL=postgresql://nobody@127.0.0.1:1/none')

  $gate = Join-Path $PSScriptRoot 'verify-update.ps1'
  if ($ProveItBites) {
    # The defect: a local named like the parameter. PowerShell names ignore case, so `$freeBytes = $null` wipes `$FreeBytes`.
    $source = [System.IO.File]::ReadAllText($gate)
    $broken = $source.Replace('$freeSpaceBytes', '$freeBytes')
    if ($broken -ceq $source) { throw 'the gate no longer has the variable this copy renames, so it proves nothing' }
    $gate = Join-Path $scratch 'verify-update.ps1'
    [System.IO.File]::WriteAllText($gate, $broken, (New-Object System.Text.UTF8Encoding($true)))
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'manifest-signature.ps1') -Destination $scratch
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'psql-query.ps1') -Destination $scratch
  }

  $measured = Get-RoomFrom $gate -1
  # The sentence the program answers for that figure, as `server/src/cli/update/machine.ts` writes it. What is under test is whether the row believes it.
  $answer = 'this machine has 0 GB free, and the update needs 6 GB'; $answerCode = 3
  if ($null -ne $measured -and $measured.measured -ge 6GB) { $answer = 'ACCEPTED'; $answerCode = 0 }
  elseif ($null -ne $measured -and $measured.measured -ge 1GB) { $answer = 'this machine has 1 GB free, and the update needs 6 GB' }
  $measuredFault = Get-MeasuredRoomFault -Code $answerCode -Text $answer -Room $measured -DataRoot $dataRoot
  $given = Get-RoomFrom $gate $supplied
  $givenFault = Get-SuppliedRoomFault -Supplied $supplied -Room $given

  if ($ProveItBites) {
    Check-Case 'the old defect fails the row that measures' ($measuredFault -match 'measured nothing|handed a figure') ('fault: "' + $measuredFault + '"')
    Check-Case 'the old defect fails the row that supplies' ($givenFault -ne '') 'no fault'
    Write-Host ('        measured: ' + $measuredFault)
    Write-Host ('        supplied: ' + $givenFault)
  } else {
    Check-Case 'the gate measures the installation''s volume' ($measuredFault -eq '') $measuredFault
    Check-Case 'the gate uses the figure it is given' ($givenFault -eq '') $givenFault
  }
} finally {
  Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'a row that nothing was measured for cannot pass'
exit 0
