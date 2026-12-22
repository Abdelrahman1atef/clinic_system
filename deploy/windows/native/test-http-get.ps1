#Requires -Version 5.1
<#
.SYNOPSIS
  The readiness wait's failure handling, exercised without waiting for a network to fail in one particular way.

.DESCRIPTION
  079 (WP-06). Step 8 of the native stack waits for the API and the worker with `Invoke-HttpGet` in a bounded loop. Its `catch` read
  `$_.Exception.Response` directly, which is a property of `System.Net.WebException` and of nothing else - and reading a missing property is itself an
  error. Under `$ErrorActionPreference = 'Stop'` that error escaped the `catch`, so the wait died instead of retrying and the step reported "an error no
  step expected" about a service that was still starting.

  This is the case for the fix, and it takes the three functions out of `native-stack.ps1` by their AST so that what is exercised is the script's own
  code, not a copy of it:

    1. `Get-HttpFailure` with an exception that is not a `WebException` - the shape that used to throw. It must answer, and answer `Fatal`, so the
       caller stops instead of retrying to its deadline.
    2. `Get-HttpFailure` with a `WebException` that carries no response - a refused connection. It must answer, and answer not-fatal, so the wait
       retries as it always meant to.
    3. `Invoke-HttpGet` against a port nothing is listening on: it must return `Ok = $false` rather than throw.
    4. `Invoke-HttpGet` against a real listener answering 503: the status and the body must come back, which is the path that prints "which dependency is
       not ready".
    5. `Wait-Http` against the closed port: it must return within its deadline rather than hang, and say what it last saw.

  Exits 0 when every case holds, 1 otherwise. No installation and no database: only a loopback port.
#>
param(
  [string]$Stack = ''
)

$ErrorActionPreference = 'Stop'
if ($Stack -eq '') { $Stack = Join-Path $PSScriptRoot 'native-stack.ps1' }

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

foreach ($name in @('Get-HttpFailure', 'Invoke-HttpGet', 'Wait-Http')) {
  $found = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)
  if ($found.Count -ne 1) {
    Say ('expected exactly one ' + $name + ' in native-stack.ps1, found ' + $found.Count)
    exit 1
  }
  Invoke-Expression $found[0].Extent.Text
}

Say 'what a failed request means'
# 1 - the shape that used to kill the step: an exception that is not a WebException, so `.Response` is not a property of it.
$record = New-Object System.Management.Automation.ErrorRecord((New-Object System.InvalidOperationException('the connection was closed unexpectedly')), 'http', 'NotSpecified', $null)
$threw = $false
$failure = $null
try { $failure = Get-HttpFailure $record } catch { $threw = $true }
Check 'an exception that is not a WebException does not throw out of the handler' (-not $threw) 'the call threw'
Check 'and is reported as fatal, so the wait stops instead of retrying to its deadline' ($null -ne $failure -and $failure.Fatal -eq $true) ('got ' + ($failure | ConvertTo-Json -Compress))
Check 'and carries the exception''s own words' ($null -ne $failure -and $failure.Body -like '*closed unexpectedly*') ('got ' + $failure.Body)

# 2 - a refused connection: a WebException with no response. Not fatal: the service may simply not be up yet.
$refused = New-Object System.Management.Automation.ErrorRecord((New-Object System.Net.WebException('Unable to connect to the remote server')), 'http', 'NotSpecified', $null)
$failure = Get-HttpFailure $refused
Check 'a refused connection is not fatal, so the wait retries as it meant to' ($failure.Fatal -eq $false) ('got ' + ($failure | ConvertTo-Json -Compress))
Check 'a refused connection carries no status' ($failure.Status -eq 0) ('got ' + $failure.Status)

Say 'the request itself'
# 3 - nothing listening.
$closedPort = 57999
$answer = $null
$threw = $false
try { $answer = Invoke-HttpGet -Url ('http://127.0.0.1:' + $closedPort + '/health/ready') -TimeoutSeconds 3 } catch { $threw = $true }
Check 'a port with nothing on it answers rather than throwing' (-not $threw) 'the call threw'
Check 'and the answer is a failure the wait can retry' ($null -ne $answer -and $answer.Ok -eq $false -and $answer.Fatal -eq $false) ('got ' + ($answer | ConvertTo-Json -Compress))

# 4 - a real 503, which is what the API answers while a dependency is still coming up. The listener runs in its own process: answering from a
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
# Long enough for the child to bind, short enough not to be the reason this file takes a minute.
Start-Sleep -Milliseconds 2000
$answer = $null
try { $answer = Invoke-HttpGet -Url ('http://127.0.0.1:' + $port + '/health/ready') -TimeoutSeconds 10 } catch { $answer = $null }
$null = Wait-Job -Job $job -Timeout 15
$jobOutput = @(Receive-Job -Job $job -ErrorAction SilentlyContinue)
Remove-Job -Job $job -Force -ErrorAction SilentlyContinue
Check 'a 503 comes back as a status, not as a thrown error' ($null -ne $answer -and $answer.Ok -eq $false -and $answer.Status -eq 503) ('got ' + ($answer | ConvertTo-Json -Compress) + ' / listener said: ' + ($jobOutput -join ' '))
Check 'and its body is kept, because it says which dependency is not ready' ($null -ne $answer -and $answer.Body -like '*redis is not ready*') ('got ' + $answer.Body)

Say 'the wait'
# 5 - bounded, and it says what it last saw.
$startedAt = Get-Date
$waited = Wait-Http -Url ('http://127.0.0.1:' + $closedPort + '/health/ready') -Seconds 4
$elapsed = ((Get-Date) - $startedAt).TotalSeconds
Check 'the wait returns a failure instead of hanging' ($waited.Ok -eq $false) ('got ' + ($waited | ConvertTo-Json -Compress))
Check 'and returns within its own deadline' ($elapsed -lt 15) ('took ' + [int]$elapsed + 's')

Say ''
if ($script:failures -gt 0) {
  Say ($script:failures.ToString() + ' case(s) failed')
  exit 1
}
Say 'the readiness wait survives a failure it does not recognise, and still retries the ones it does'
exit 0
