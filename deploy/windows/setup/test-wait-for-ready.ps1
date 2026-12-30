#Requires -Version 5.1
<#
.SYNOPSIS
  The readiness poll: a 503 that clears passes, one that never clears fails naming the status, and a 500 is told apart from a 503.

.DESCRIPTION
  079. The lanes restart the services and ask `/health/ready`; a single request read the first answer as the verdict, so a clinic whose API was up but
  whose database connection was not yet made went red for a race the check created. `readiness-poll.ps1` polls, and this drives that loop with a probe
  that answers a scripted sequence - the loop is what has the defect, and the loop is what is exercised here. The HTTP probe itself is one line and the
  lanes run it on every build.

  Three cases, each one a property the failure message depends on:

    1. 503, 503, 200 - passes, and the output shows both statuses;
    2. 503 forever - fails, naming 503, the deadline, and what a 503 means;
    3. 500 forever - fails, saying the API is failing rather than still starting;
    4. a refused certificate and a name that does not resolve are told apart from "nothing answered", and the sentence names which it was.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Poll = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Poll -eq '') { $Poll = Join-Path $PSScriptRoot 'readiness-poll.ps1' }
if (-not (Test-Path -LiteralPath $Poll)) { Write-Host ('no readiness-poll.ps1 at ' + $Poll); exit 1 }
. $Poll

$script:failures = 0
function Say([string]$text) { Write-Host $text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

# A probe that answers a scripted sequence and then repeats its last answer: the shape of a service that comes up, or one that never does. 0 is
# "nothing answered", which is what the default probe returns for a timeout.
function Invoke-WithStatuses([int[]]$Statuses, [int]$Timeout, [int]$Interval = 1) {
  $script:queue = $Statuses
  $script:index = 0
  $probe = {
    param($address)
    $i = [math]::Min($script:index, $script:queue.Count - 1)
    $script:index = $script:index + 1
    return [int]$script:queue[$i]
  }
  return (Wait-ForReady -Url 'https://clinic.local/health/ready' -TimeoutSeconds $Timeout -IntervalSeconds $Interval -Probe $probe)
}

Say '  (the probe answers the sequence, and the loop is the real one)'
$result = Invoke-WithStatuses @(503, 503, 200) 30 1
Check 'a 503 that clears passes' ($result.ok -eq $true) ('ok=' + $result.ok + ' status=' + $result.status)
Check 'and it took three attempts' ($result.attempts -eq 3) ('attempts=' + $result.attempts)

$result = Invoke-WithStatuses @(503) 5 1
Check 'a 503 that never clears fails' ($result.ok -eq $false) ('ok=' + $result.ok)
Check 'and the sentence names the status it kept getting' ($result.sentence -match '503') $result.sentence
Check 'and the deadline it hit' ($result.sentence -match 'within 5 second') $result.sentence
Check 'and says what a 503 means' ($result.sentence -match 'database') $result.sentence

$result = Invoke-WithStatuses @(500) 5 1
Check 'a 500 that never clears fails' ($result.ok -eq $false) ('ok=' + $result.ok)
Check 'and is not described as still starting' (-not ($result.sentence -match 'database connection is not')) $result.sentence
Check 'and says the API itself is failing' ($result.sentence -match 'API itself is failing') $result.sentence

$result = Invoke-WithStatuses @(0) 5 1
Check 'nothing answering at all fails' ($result.ok -eq $false) ('ok=' + $result.ok)
Check 'and the sentence says nothing answered, rather than "answered no answer"' ($result.sentence -match 'nothing answered at all') $result.sentence
Check 'and does not read like a fault in the message' (-not ($result.sentence -match 'answered no answer')) $result.sentence

# The two failures that never produce a response. The mapping walks the exception chain, so the wrapper here is a plain Exception carrying the inner
# exception Windows puts there: an AuthenticationException for a refused certificate ("The remote certificate is invalid according to the validation
# procedure"), a SocketException with HostNotFound for a name that does not resolve. The wrapper is built with the two-argument Exception constructor
# rather than a three-argument WebException, which Windows PowerShell 5.1 could not bind to an overload on the first head of this case.
$trustFailure = [System.Exception]::new(
  'The underlying connection was closed: Could not establish trust relationship for the SSL/TLS secure channel.',
  [System.Security.Authentication.AuthenticationException]::new('The remote certificate is invalid according to the validation procedure.'))
Check 'a refused certificate is not read as "no answer"' ((Get-ProbeFailureCode $trustFailure) -eq -1) ('code=' + (Get-ProbeFailureCode $trustFailure))
$nameFailure = [System.Exception]::new(
  'The remote name could not be resolved: ''clinic.local''',
  [System.Net.Sockets.SocketException]::new([int][System.Net.Sockets.SocketError]::HostNotFound))
Check 'a name that does not resolve is told apart from a refused certificate' ((Get-ProbeFailureCode $nameFailure) -eq -2) ('code=' + (Get-ProbeFailureCode $nameFailure))
$plainTimeout = [System.Exception]::new('The operation has timed out.')
Check 'a plain timeout is still "nothing answered"' ((Get-ProbeFailureCode $plainTimeout) -eq 0) ('code=' + (Get-ProbeFailureCode $plainTimeout))

$result = Invoke-WithStatuses @(-1) 5 1
Check 'a refused certificate fails' ($result.ok -eq $false) ('ok=' + $result.ok)
Check 'and the sentence names the certificate' ($result.sentence -match 'certificate was refused') $result.sentence
Check 'and says the socket answered' ($result.sentence -match 'socket answered') $result.sentence
Check 'and does not claim that nothing answered' (-not ($result.sentence -match 'nothing answered at all')) $result.sentence

$result = Invoke-WithStatuses @(-2) 5 1
Check 'a name that does not resolve fails' ($result.ok -eq $false) ('ok=' + $result.ok)
Check 'and the sentence says the name did not resolve' ($result.sentence -match 'name did not resolve') $result.sentence

Say ''
if ($script:failures -gt 0) { Say ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Say 'the readiness poll waits for 200, names what it saw, and tells a 503 from a 500'
exit 0
