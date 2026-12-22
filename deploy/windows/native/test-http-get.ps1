#Requires -Version 5.1
<#
.SYNOPSIS
  The readiness wait's failure handling, exercised with the failures it has to survive - including the one a network will not produce on demand.

.DESCRIPTION
  079 (WP-06). Step 8 of the native stack waits for the API and the worker with `Invoke-HttpGet` in a bounded loop. Its `catch` read
  `$_.Exception.Response` directly. `Response` is a property of `System.Net.WebException` and of nothing else, and under the `Set-StrictMode -Version
  Latest` the stack runs with, reading a property that is not there is an error. That error escaped the catch, so the wait died instead of retrying and
  the step reported "an error no step expected" about a service that was still starting.

  This file is only a case if it fails when the fix is reverted, so it is built for that:

    - it sets `Set-StrictMode -Version Latest` itself, because a case that runs the functions without the condition that produced the failure proves
      nothing about it: without StrictMode a missing property is `$null`, and the old catch would pass every case here;
    - `New-HttpRequest` is stubbed to hand `Invoke-HttpGet` a request whose `GetResponse()` throws something that is not a `WebException` - the shape
      that killed step 8, and one no closed port reproduces, because a refused connection is a `WebException` and the old code handled it fine;
    - `Get-HttpFailure` is then stubbed to prove `Invoke-HttpGet` routes to it, and to prove `Wait-Http` returns at once on a fatal answer instead of
      waiting out its deadline.

  Then the real functions are exercised against a closed loopback port and a real 503, so the ordinary paths stay covered too.

  Exits 0 when every case holds, 1 otherwise. No installation and no database: only a loopback port.
#>
param(
  [string]$Stack = '',
  # Revert the fix in a temporary copy of the stack and require that this file's own cases go red against it. Run in CI, so the claim "this case
  # reproduces the bug" is checked on every run instead of being asserted in a pull request.
  [switch]$ProveItBites
)

$ErrorActionPreference = 'Stop'

if ($ProveItBites) {
  if ($Stack -eq '') { $Stack = Join-Path $PSScriptRoot 'native-stack.ps1' }
  $original = [System.IO.File]::ReadAllText($Stack)
  $fixedCatch = @'
  catch {
    $failure = Get-HttpFailure $_
    return @{ Ok = $false; Status = $failure.Status; Body = $failure.Body; Fatal = $failure.Fatal }
  }
'@
  $brokenCatch = @'
  catch {
    $status = 0
    $body = $_.Exception.Message
    if ($_.Exception.Response -ne $null) {
      $status = [int]$_.Exception.Response.StatusCode
    }
    return @{ Ok = $false; Status = $status; Body = $body }
  }
'@
  if (-not $original.Contains($fixedCatch)) {
    Write-Host '  FAIL  the fix this case is about is not in the stack any more, so there is nothing to revert'
    exit 1
  }
  $mutated = $original.Replace($fixedCatch, $brokenCatch)
  $scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('native-stack-broken-' + [System.Guid]::NewGuid().ToString('N'))
  $mutatedPath = $scratch + '.ps1'
  $outPath = $scratch + '.out.txt'
  $errPath = $scratch + '.err.txt'
  [System.IO.File]::WriteAllText($mutatedPath, $mutated, (New-Object System.Text.UTF8Encoding($false)))
  try {
    # Start-Process, not `&`: the child's stderr must not become this script's error record, and `ExitCode` is the child's own. The first version of
    # this check used `&` and read `$LASTEXITCODE`, which reported 0 for a child that had thrown - the check then said "does not bite" about a case
    # that did.
    $child = Start-Process -FilePath 'powershell' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, '-Stack', $mutatedPath) -NoNewWindow -Wait -PassThru -RedirectStandardOutput $outPath -RedirectStandardError $errPath
    $code = $child.ExitCode
    $output = @()
    foreach ($path in @($outPath, $errPath)) {
      if (Test-Path -LiteralPath $path) { $output += @([System.IO.File]::ReadAllLines($path)) }
    }
  } finally {
    foreach ($path in @($mutatedPath, $outPath, $errPath)) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
  }
  $failed = @($output | Where-Object { ([string]$_) -like '*FAIL*' })
  # Three different sentences, because they mean three different things and a broken harness must never read as a proof:
  #   - the child produced no case output at all: the check could not run;
  #   - it ran and the case that discriminates still passed: the cases do not discriminate;
  #   - it ran and that case went red: this file is a case for the bug.
  $ranTheCases = @($output | Where-Object { ([string]$_) -like '*a port with nothing on it answers*' -or ([string]$_) -like '*the case file threw*' }).Count -gt 0
  if (-not $ranTheCases) {
    Write-Host '  FAIL  the bite check could not run: the child produced no case output'
    Write-Host ($output -join "`n")
    exit 1
  }
  # Any of the cases that the old catch breaks counts, and so does the trap: reverting the catch makes a closed port throw too, because a WebException
  # raised by `GetResponse()` arrives as a MethodInvocationException wrapping it - which is the whole bug. Requiring one particular case name made this
  # check report "does not discriminate" about a child that had plainly gone red.
  # A **case** line, never the trap: a child that starts and then dies for a reason that has nothing to do with the reverted catch - the listener's
  # port taken, a type missing - also prints "the case file threw", and reading that as proof would make a broken child look like a discriminating
  # case. The trap's line is printed below as evidence, and it is never what this decision rests on.
  $discriminated = @($failed | Where-Object {
      ([string]$_) -like '*FAIL  a non-WebException does not throw out of Invoke-HttpGet*' -or
      ([string]$_) -like '*FAIL  a port with nothing on it answers rather than throwing*'
    }).Count -gt 0
  if (-not $discriminated) {
    Write-Host ('  FAIL  the cases do not discriminate: the non-WebException case still passed against the catch that broke step 8 (child exit ' + $code + ')')
    Write-Host ($output -join "`n")
    exit 1
  }
  Write-Host ('  PASS  the cases go red against the catch that broke step 8 (' + $failed.Count + ' case(s))')
  foreach ($line in $failed) { Write-Host ('        ' + ([string]$line).Trim()) }
  exit 0
}

# The condition the failure happened under. Without it the old catch passes every case below.
Set-StrictMode -Version Latest
if ($Stack -eq '') { $Stack = Join-Path $PSScriptRoot 'native-stack.ps1' }

# An unexpected throw is a failed case, and it has to say so with its own words: under StrictMode the case for the old catch throws inside a `Check`,
# and a case that dies without a line is indistinguishable from one that never ran.
trap {
  Write-Host ('  FAIL  the case file threw: ' + $_.Exception.Message)
  exit 1
}

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) {
    Write-Host ('  PASS  ' + $Name)
  } else {
    Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail)
    $script:failures = $script:failures + 1
  }
}

if (-not (Test-Path -LiteralPath $Stack)) {
  Say ('the native stack script is not there: ' + $Stack)
  exit 1
}

$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Stack, [ref]$tokens, [ref]$parseErrors)
if ($null -ne $parseErrors -and $parseErrors.Count -gt 0) {
  Say ('native-stack.ps1 does not parse: ' + $parseErrors[0].Message)
  exit 1
}

foreach ($name in @('New-HttpRequest', 'Get-HttpFailure', 'Invoke-HttpGet', 'Wait-Http')) {
  $found = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
  if ($found.Count -ne 1) {
    Say ('expected exactly one ' + $name + ' in native-stack.ps1, found ' + $found.Count)
    exit 1
  }
  Invoke-Expression $found[0].Extent.Text
}

$closedPort = 57999
$closedUrl = 'http://127.0.0.1:' + $closedPort + '/health/ready'

Say 'the ordinary failures, with the real functions'
# 1 - nothing listening: a WebException with no response. Not fatal - the service may simply not be up yet.
$answer = $null
$threw = $false
try { $answer = Invoke-HttpGet -Url $closedUrl -TimeoutSeconds 3 } catch { $threw = $true }
Check 'a port with nothing on it answers rather than throwing' (-not $threw) 'the call threw'
Check 'and the answer is a failure the wait can retry' ($null -ne $answer -and $answer.Ok -eq $false -and $answer.Fatal -eq $false) ('got ' + ($answer | ConvertTo-Json -Compress))

# 2 - a real 503, which is what the API answers while a dependency is still coming up. The listener runs in its own process: answering from a
# background thread would need a runspace, and a job is the same thing with less pretending.
$port = 58001
$job = Start-Job -ScriptBlock {
  param($Port)
  $listener = New-Object System.Net.HttpListener
  $listener.Prefixes.Add(('http://127.0.0.1:' + $Port + '/'))
  $listener.Start()
  $context = $listener.GetContext()
  $bytes = [System.Text.Encoding]::UTF8.GetBytes('{"status":"redis is not ready"}')
  $context.Response.StatusCode = 503
  $context.Response.ContentLength64 = $bytes.Length
  $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  $context.Response.OutputStream.Close()
  $listener.Stop()
} -ArgumentList $port
Start-Sleep -Milliseconds 2000
$answer = $null
try { $answer = Invoke-HttpGet -Url ('http://127.0.0.1:' + $port + '/health/ready') -TimeoutSeconds 10 } catch { $answer = $null }
$null = Wait-Job -Job $job -Timeout 15
$jobOutput = @(Receive-Job -Job $job -ErrorAction SilentlyContinue)
Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
Check 'a 503 comes back as a status, not as a thrown error' ($null -ne $answer -and $answer.Ok -eq $false -and $answer.Status -eq 503) ('got ' + ($answer | ConvertTo-Json -Compress) + ' / listener said: ' + ($jobOutput -join ' '))
Check 'and its body is kept, because it says which dependency is not ready' ($null -ne $answer -and $answer.Body -like '*redis is not ready*') ('got ' + $answer.Body)

# 3 - the wait is bounded.
$startedAt = Get-Date
$waited = Wait-Http -Url $closedUrl -Seconds 4
$elapsed = ((Get-Date) - $startedAt).TotalSeconds
Check 'the wait returns a failure instead of hanging' ($waited.Ok -eq $false) ('got ' + ($waited | ConvertTo-Json -Compress))
Check 'and returns within its own deadline' ($elapsed -lt 15) ('took ' + [int]$elapsed + 's')

Say 'the failure that killed step 8: an exception that is not a WebException'
# The request is stubbed, because this failure is a wrapped one and a closed port will not produce it: `ConnectFailure` is a WebException, and the old
# code handled that path correctly. This is the shape that used to throw out of the catch.
function New-HttpRequest {
  param([string]$Url, [int]$TimeoutSeconds = 10)
  $fake = New-Object psobject
  $fake | Add-Member -MemberType ScriptMethod -Name GetResponse -Value { throw (New-Object System.InvalidOperationException('the connection was closed unexpectedly')) }
  return $fake
}

$answer = $null
$threw = $false
try { $answer = Invoke-HttpGet -Url $closedUrl -TimeoutSeconds 3 } catch { $threw = $true }
# With the old catch - `$_.Exception.Response` - this is the line that fails: under StrictMode the property read throws, and `Invoke-HttpGet` with it.
Check 'a non-WebException does not throw out of Invoke-HttpGet' (-not $threw) 'the call threw'
Check 'and is reported as fatal, so the wait stops instead of retrying to its deadline' ($null -ne $answer -and $answer.Fatal -eq $true) ('got ' + ($answer | ConvertTo-Json -Compress))
Check 'and carries the exception''s own words' ($null -ne $answer -and $answer.Body -like '*closed unexpectedly*') ('got ' + $answer.Body)

Say 'what the caller does with that answer'
# 4 - routing: Invoke-HttpGet must ask Get-HttpFailure, not decide for itself.
$script:seen = $null
function Get-HttpFailure {
  param([System.Management.Automation.ErrorRecord]$Record)
  $script:seen = $Record
  return @{ Status = 0; Body = 'from the stub'; Fatal = $false }
}
$answer = Invoke-HttpGet -Url $closedUrl -TimeoutSeconds 3
Check 'Invoke-HttpGet routes a failure through Get-HttpFailure' ($null -ne $script:seen) 'the stub was never called'
Check 'and passes its verdict on' ($null -ne $answer -and $answer.Body -eq 'from the stub' -and $answer.Fatal -eq $false) ('got ' + ($answer | ConvertTo-Json -Compress))

# 5 - a fatal answer ends the wait at once. A 30-second deadline and a five-second bar is the whole point: retrying a failure that will not change is
# what "fatal" exists to stop.
function Get-HttpFailure {
  param([System.Management.Automation.ErrorRecord]$Record)
  return @{ Status = 0; Body = 'fatal from the stub'; Fatal = $true }
}
$startedAt = Get-Date
$waited = Wait-Http -Url $closedUrl -Seconds 30
$elapsed = ((Get-Date) - $startedAt).TotalSeconds
Check 'a fatal answer ends the wait without retrying to the deadline' ($elapsed -lt 5) ('took ' + [int]$elapsed + 's of a 30s deadline')
Check 'and the wait reports it' ($waited.Ok -eq $false -and $waited.Body -like '*fatal from the stub*') ('got ' + ($waited | ConvertTo-Json -Compress))

Say ''
if ($script:failures -gt 0) {
  Say ($script:failures.ToString() + ' case(s) failed')
  exit 1
}
Say 'the readiness wait survives a failure it does not recognise, and still retries the ones it does'
exit 0
