#Requires -Version 5.1
<#
.SYNOPSIS
  The argv `prove-recovery.ps1` actually builds, and what the real CLI does with it.

.DESCRIPTION
  079 (WP-06). The proof built `node <cli> --bundle-root <path> once`, and the CLI reads `argv[0]` as the command - so it answered `unknown argument:
  <path>` and the proof failed at step 3 while the service itself, whose definition writes `run --bundle-root`, worked. Two call sites had it wrong.

  This is the case for it, and it is deliberately two steps rather than one:

    1. `Invoke-Recovery` is taken out of `prove-recovery.ps1` and called with a stub `Invoke-Native` that captures the argv instead of running it. That is
       the array the script builds, not a copy of it - so a later edit that goes back to flag-first is caught here.
    2. The captured argv is handed to the real CLI. A correct order reaches the installation and stops at "no .env"; the wrong order is refused as an
       unknown argument. That is the parser's verdict on the script's own array, not an assertion about the text of either.

  Needs `server\dist\cli\clinic-recovery.js` (the workflow builds it first). Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Proof = '',
  [string]$Cli = '',
  [string]$Node = 'node.exe'
)

$ErrorActionPreference = 'Stop'
if ($Proof -eq '') { $Proof = Join-Path $PSScriptRoot 'prove-recovery.ps1' }
if ($Cli -eq '') { $Cli = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\server\dist\cli\clinic-recovery.js')).Path }

function Say {
  param([string]$Text)
  Write-Host $Text
}

if (-not (Test-Path -LiteralPath $Cli)) {
  Say ('the CLI is not built: ' + $Cli + ' - run npm ci and npm run build in server\ first')
  exit 1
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

# 1 - the array the script builds.
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Proof, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors -ne $null -and $parseErrors.Count -gt 0) {
  Say ('prove-recovery.ps1 does not parse: ' + $parseErrors[0].Message)
  exit 1
}
$functions = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-Recovery' }, $true)
if ($functions.Count -ne 1) {
  Say ('expected exactly one Invoke-Recovery in the proof, found ' + $functions.Count)
  exit 1
}

# The two variables the function reads from its script scope, and a stub that records the argv instead of running it.
$script:cli = $Cli
$script:BundleRoot = 'C:\bundle-for-the-order-case'
$script:captured = @()
function Invoke-Native {
  param([string]$Exe, [string[]]$ArgList, [string]$WorkDir = '', [switch]$Quiet)
  $script:captured = $ArgList
  return [pscustomobject]@{ Code = 0; Output = '' }
}
Invoke-Expression $functions[0].Extent.Text

Say 'the argv the proof builds'
Invoke-Recovery -Command 'once' | Out-Null
# Not `$argv`: that is PowerShell's own automatic variable, and assigning to it is a trap this case walked into once already.
$built = $script:captured
Check 'the file is first' ($built.Count -ge 4 -and $built[0] -eq $Cli) ($built -join ' ')
Check 'the command is second' ($built.Count -ge 2 -and $built[1] -eq 'once') ($built -join ' ')
Check 'the flags come after the command' ($built.Count -ge 4 -and $built[2] -eq '--bundle-root' -and $built[3] -eq 'C:\bundle-for-the-order-case') ($built -join ' ')

Say 'and what the real CLI does with it'
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  # The array already begins with the CLI's path: splatting it is the whole invocation, and passing $Cli again would hand the parser its own path as
  # the command.
  $output = & $Node @built 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE
}
finally {
  $ErrorActionPreference = $previous
}
$text = ($output -join "`n")
Check 'the CLI accepts the array the proof builds' ($code -ne 0 -and $text -match "installation's \.env is not readable") ('exit ' + $code + ': ' + $text.Trim())
Check 'it is not refused as an unknown argument' ($text -notmatch 'unknown argument') $text.Trim()

# The shape the defect had, for contrast: it must be refused, or this case proves nothing about the order.
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  $wrongOutput = & $Node $Cli '--bundle-root' 'C:\bundle-for-the-order-case' 'once' 2>&1 | ForEach-Object { "$_" }
  $wrongCode = $LASTEXITCODE
}
finally {
  $ErrorActionPreference = $previous
}
$wrongText = ($wrongOutput -join "`n")
Check 'a flag before the command is still refused' ($wrongCode -ne 0 -and $wrongText -match 'unknown argument') ('exit ' + $wrongCode + ': ' + $wrongText.Trim())

Say ''
if ($failures -gt 0) {
  Say ('FAILED: ' + $failures + ' case(s)')
  exit 1
}
Say 'PASSED: the proof puts the command first, and the CLI agrees.'
exit 0
