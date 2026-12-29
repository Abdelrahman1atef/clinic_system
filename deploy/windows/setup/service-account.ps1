#Requires -Version 5.1
<#
.SYNOPSIS
  The account a clinic service is actually running as, read from its process - one definition, for the installation and for the update.

.DESCRIPTION
  079 (#1070). Step 8 of `native-stack.ps1` starts each service and reads back the account its process is running as, refusing when it is not the
  virtual account the service is defined for. That check lived in `native-stack.ps1` and only ran when the installation started the services itself -
  and the update apply passes `-NoStart`, so the path that replaces the service definitions and then starts them had no such check at all.

  The account is exactly the fact that failed silently once already: WinSW's `<serviceaccount>` did not reach the service control manager on a clean
  machine, services defined for `NT SERVICE\clinic-api` ran as LocalSystem, every ACL written for the virtual account named an account nothing ran as,
  and the installation reported success because nothing asked.

  So the answer is here, in a file both callers dot-source, rather than copied into the second one.

  The account is read from the process's own token, not from `StartName`: `StartName` is what the SCM will use at the next start, and the two disagree
  exactly when a service was configured after it started. A line that reports the configuration while the process runs as something else is the defect
  this exists to catch.

  Nothing here writes or decides anything: the caller prints its own sentence and stops its own step, because a failed step in an installation and a
  failed phase in an update are two different reports.
#>

# The account a service's process is **actually** running as, read from the process's own token - not from `StartName`, which is what the SCM will use at
# the next start. Empty when the process, or its owner, cannot be read: that is a fact the caller has to report, not an exception to throw from a helper.
function Get-RunningAccount {
  param([Parameter(Mandatory = $true)][string]$Name)
  $svc = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $Name + "'") -ErrorAction SilentlyContinue
  if ($null -eq $svc -or $svc.ProcessId -le 0) { return '' }
  $proc = Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $svc.ProcessId) -ErrorAction SilentlyContinue
  if ($null -eq $proc) { return '' }
  $owner = Invoke-CimMethod -InputObject $proc -MethodName GetOwner -ErrorAction SilentlyContinue
  if ($null -eq $owner -or $owner.ReturnValue -ne 0) { return '' }
  return ($owner.Domain + '\' + $owner.User)
}

# The account a clinic writer service must run as: the virtual service account its own name names. Here rather than in the two callers, because the
# installation and the update have to hold a service to the same answer, and two copies of `NT SERVICE\` is two places for it to drift.
function Get-ServiceAccount {
  param([Parameter(Mandatory = $true)][string]$Name)
  return ('NT SERVICE\' + $Name)
}

# The read-back and the comparison in one call, so a caller cannot read the account and then forget to compare it. `Read` is whether the process could
# be read at all - an unreadable process is not a mismatch, and a caller that reports the two the same way tells a person the wrong thing.
function Test-RunningAccount {
  param([Parameter(Mandatory = $true)][string]$Name)
  $expected = Get-ServiceAccount -Name $Name
  $running = Get-RunningAccount -Name $Name
  return [pscustomobject]@{
    Name     = $Name
    Expected = $expected
    Running  = $running
    Read     = ($running -ne '')
    Matches  = (($running -ne '') -and [string]::Equals($running, $expected, [System.StringComparison]::OrdinalIgnoreCase))
  }
}
