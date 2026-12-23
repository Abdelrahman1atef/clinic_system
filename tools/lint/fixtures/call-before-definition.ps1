# The shape that killed an install at step 8: a top-level call to a function defined further down the same file.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Write-Step 'the first thing this script does'

function Write-Step {
  param([string] $Text)
  Write-Output $Text
}
