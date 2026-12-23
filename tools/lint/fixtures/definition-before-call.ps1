# The same script with the definition first, which is what the check asks for.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-Step {
  param([string] $Text)
  Write-Output $Text
}

Write-Step 'the first thing this script does'
