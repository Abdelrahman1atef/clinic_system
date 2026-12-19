#Requires -Version 5.1
<#
.SYNOPSIS
  The stage lines `prove-recovery.ps1` prints, taken from the script and run rather than read.

.DESCRIPTION
  079 (WP-06). The proof went silent for 44 minutes at step 9 and nobody could say which stage it was in: the job log needed a token to read, and the
  proof printed no clock. `Head` now prints `--- N/7  <name>    [HH:mm:ss]`, and the stage that follows prints how long the previous one took, so a stall
  names its own stage in whatever output does survive.

  This is the case for that, and it runs the function rather than asserting its text:

    1. `Say` and `Head` are taken out of `prove-recovery.ps1` by their AST and defined here, with `$script:LogFile` pointed at a temporary file.
    2. `Head` is called twice. The first line of a stage carries a clock; the first stage carries no duration; the second call reports the first stage's
       duration; and every line reaches the log file, because the log is what survives the runner.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Proof = ''
)

$ErrorActionPreference = 'Stop'
if ($Proof -eq '') { $Proof = Join-Path $PSScriptRoot 'prove-recovery.ps1' }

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

# 1 - the two functions, from the script itself.
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Proof, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors -ne $null -and $parseErrors.Count -gt 0) {
  Say ('prove-recovery.ps1 does not parse: ' + $parseErrors[0].Message)
  exit 1
}

$extracted = @{}
foreach ($name in @('Say', 'Head')) {
  $found = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
  if ($found.Count -ne 1) {
    Say ('prove-recovery.ps1 defines ' + $name + ' ' + $found.Count + ' times; the proof needs exactly one')
    exit 1
  }
  $extracted[$name] = $found[0].Extent.Text
}

# 2 - run them, with the log file in a temporary tree.
$log = Join-Path ([System.IO.Path]::GetTempPath()) ('stages-' + [guid]::NewGuid().ToString('n') + '.log')
$script:LogFile = $log
$script:Total = 7
$script:StageStarted = $null
$script:StageNumber = 0
Invoke-Expression $extracted['Say']
Invoke-Expression $extracted['Head']

$captured = @()
$captured += (Head 1 'the key pair' 6>&1 | ForEach-Object { "$_" })
$captured += (Head 2 'the service' 6>&1 | ForEach-Object { "$_" })
$text = ($captured -join "`n")

$stageOne = @($captured | Where-Object { $_ -match '^--- 1/7' })
$stageTwo = @($captured | Where-Object { $_ -match '^--- 2/7' })
$durations = @($captured | Where-Object { $_ -match '\(stage \d+ took \d+s\)' })

Say 'the stage lines the proof prints'
Check 'a stage announces itself as N of the total' ($stageOne.Count -eq 1 -and $stageTwo.Count -eq 1) $text
Check 'a stage line carries the clock, so a stall has a time' ($stageOne.Count -eq 1 -and $stageOne[0] -match '\[\d\d:\d\d:\d\d\]') ($stageOne -join '')
$firstStage = [array]::IndexOf($captured, $stageOne[0])
$durationBefore = @($captured[0..($firstStage - 1)] | Where-Object { $_ -match '\(stage \d+ took' })
Check 'the first stage reports no duration, because there was no stage before it' ($durationBefore.Count -eq 0 -and $durations.Count -eq 1) ($durationBefore -join '')
Check 'the second stage says how long the first one took' ($durations.Count -eq 1 -and $text -match '\(stage 1 took \d+s\)') ($durations -join '')
Check 'every line reaches the log file, which is what survives the runner' ((Test-Path -LiteralPath $log) -and ((Get-Content -LiteralPath $log -Raw) -match '--- 2/7  the service')) $log
Check 'the stage name is printed as given, not shortened' ($stageTwo.Count -eq 1 -and $stageTwo[0] -match 'the service') ($stageTwo -join '')

Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue
if ($failures -gt 0) {
  Say ($failures.ToString() + ' case(s) failed')
  exit 1
}
Say 'every case held'
exit 0
