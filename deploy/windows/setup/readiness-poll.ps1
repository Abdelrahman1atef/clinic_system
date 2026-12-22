#Requires -Version 5.1
<#
.SYNOPSIS
  The polling loop behind `wait-for-ready.ps1`, as a function so a case can drive it.

.DESCRIPTION
  079. Every Windows lane restarts the services and asks `/health/ready`. Asking once read the first answer as the verdict: `-TimeoutSec` bounds a
  request, it does not retry a status, so a clinic whose API was `Running` while its database connection was still being made answered `503` and the
  lane went red for a race the check created. That is #411 one layer out - the product waits for readiness and the harness that checks it did not.

  `Wait-ForReady` polls until 200 or a deadline, counts what it saw, and on failure says which statuses came back, how many times, and what the last
  answer was. `503` and `500` are told apart in the sentence: the first is the API up and its database not, the second is the API itself failing.

  `-Probe` exists so the loop can be driven without a network: it is one scriptblock returning a status code, and the default is the HTTP request the
  lanes make. The loop is what has the defects, and the loop is what a case can then watch fail.

  Functions only: this file is dot-sourced.
#>

function Wait-ForReady {
  param(
    [string]$Url = 'https://clinic.local/health/ready',
    [int]$TimeoutSeconds = 180,
    [int]$IntervalSeconds = 3,
    # Returns the HTTP status as an int, and 0 when nothing answered. A probe that threw would put the mapping from "an exception" to "a status" in the
    # loop, where a case cannot drive it without inventing exceptions that carry responses; here the mapping is one place, in the default probe below,
    # and the loop only ever reads a number.
    [scriptblock]$Probe = {
      param($address)
      try {
        $response = Invoke-WebRequest -Uri $address -UseBasicParsing -TimeoutSec 20
        return [int]$response.StatusCode
      } catch {
        # Windows PowerShell 5.1 turns any non-2xx answer into an exception; the status is on the response, and its absence means nothing answered.
        if ($null -ne $_.Exception -and $null -ne $_.Exception.PSObject.Properties['Response'] -and $null -ne $_.Exception.Response) {
          try { return [int]$_.Exception.Response.StatusCode } catch { return 0 }
        }
        return 0
      }
    }
  )

  $started = Get-Date
  $deadline = $started.AddSeconds($TimeoutSeconds)
  $counts = [ordered]@{}
  $lastStatus = ''
  $lastAt = $started
  $attempts = 0

  function Record([string]$status) {
    if ($counts.Contains($status)) { $counts[$status] = $counts[$status] + 1 } else { $counts[$status] = 1 }
  }

  while ($true) {
    $attempts = $attempts + 1
    $code = 0
    try { $code = [int](& $Probe $Url) } catch { $code = 0 }
    $status = 'no answer'
    if ($code -ne 0) { $status = [string]$code }

    if ($status -eq '200') {
      $elapsed = [int]((Get-Date) - $started).TotalSeconds
      Write-Host ($Url + ' answered 200 after ' + $elapsed + ' second(s) and ' + $attempts + ' attempt(s)')
      return [pscustomobject]@{ ok = $true; status = '200'; attempts = $attempts; elapsed = $elapsed }
    }

    Record $status
    if ($status -ne $lastStatus) {
      Write-Host ('  ' + (Get-Date).ToString('HH:mm:ss') + '  ' + $status)
      $lastStatus = $status
    }
    $lastAt = Get-Date

    if ((Get-Date) -ge $deadline) {
      # Nothing answered at all is its own sentence, and the likeliest one in the field: services not started, a port closed, a name that does not
      # resolve, TLS refused. "it answered no answer x6" reads like a fault in the message rather than in the clinic.
      if ($counts.Count -eq 1 -and $counts.Contains('no answer')) {
        $sentence = 'the clinic never answered on ' + $Url + ' within ' + $TimeoutSeconds + ' second(s) over ' + $attempts + ' attempt(s): nothing answered at all - the service is not listening, or the name does not resolve'
        Write-Host ('FAILED  ' + $sentence)
        return [pscustomobject]@{ ok = $false; status = 'no answer'; attempts = $attempts; sentence = $sentence }
      }
      $seen = @()
      foreach ($key in $counts.Keys) { $seen += ($key + ' x' + $counts[$key]) }
      $detail = 'it answered ' + ($seen -join ', ') + '; the last answer was ' + $lastAt.ToString('HH:mm:ss') + ' and the deadline was ' + $deadline.ToString('HH:mm:ss')
      if ($counts.Contains('503') -and -not $counts.Contains('500')) {
        $detail = $detail + '. A 503 means the API is up and its database connection is not: the service is Running and not yet serving'
      }
      if ($counts.Contains('500')) {
        $detail = $detail + '. A 500 means the API itself is failing, not that it is still starting'
      }
      $sentence = 'the clinic never answered 200 on ' + $Url + ' within ' + $TimeoutSeconds + ' second(s) over ' + $attempts + ' attempt(s): ' + $detail
      Write-Host ('FAILED  ' + $sentence)
      return [pscustomobject]@{ ok = $false; status = $status; attempts = $attempts; sentence = $sentence }
    }

    Start-Sleep -Seconds $IntervalSeconds
  }
}
