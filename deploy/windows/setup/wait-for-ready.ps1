#Requires -Version 5.1
<#
.SYNOPSIS
  Wait until the clinic answers 200 on its readiness address, or fail with what it answered instead.

.DESCRIPTION
  079. The loop and the sentences are in `readiness-poll.ps1`, which a case drives without a network; this is the entry point the lanes call.

  Exit 0 when the clinic answered 200 within the deadline. Exit 1 otherwise, after printing the sentence that names the statuses it saw, how many times,
  and what a 503 or a 500 means there.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File wait-for-ready.ps1 -Url https://clinic.local/health/ready -TimeoutSeconds 120
#>
param(
  [string]$Url = 'https://clinic.local/health/ready',
  [int]$TimeoutSeconds = 180,
  [int]$IntervalSeconds = 3
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'readiness-poll.ps1')

$result = Wait-ForReady -Url $Url -TimeoutSeconds $TimeoutSeconds -IntervalSeconds $IntervalSeconds
if (-not $result.ok) { exit 1 }
exit 0
