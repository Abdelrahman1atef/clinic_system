#Requires -Version 5.1
<#
.SYNOPSIS
  Refuse to install without an administrator's token, before anything is created.

.DESCRIPTION
  079 (#741 follow-up). The setup has refused an unelevated run since #741: `RequireSetupElevation` in `desktop\installer\installer.nsh` reads the
  process token in `customInit`, shows the localised sentence and leaves with error level 5. The two entry points that are **not** the setup did not:

    - `install-host.ps1`, which the payload's own documentation tells a person to run "from the payload directory, in an elevated PowerShell";
    - `native-stack.ps1`, which the CI lanes and the repair path run directly.

  Run either from a normal shell and step 1 creates the tree and then fails on a permission - the reason in a log, after the machine has been changed.
  That is the report #741 came from, one entry point over.

  One definition, called by both, before the first directory is made. A refusal that left a tree behind would be the half-applied state wearing a
  different hat, so the call sits above every write in both scripts and `test-install-elevation.ps1` asserts that by line number.

  The exit code is 14, not the 3 the checkout wrappers use: in `native-stack.ps1` the exit code **is** the step number, so 3 there reads as "stopped
  at step 3, the secrets", and `install-host.ps1` already uses 3 for a missing answers file. 14 is the next code neither of them spends.

  `-Elevated` exists so the refusal can be run in a test without a second Windows session: the product passes nothing and the token is read.
#>

<#
  Whether this process holds an administrator's token. `WindowsPrincipal.IsInRole` and not `UserInfo::GetAccountType`: that answers whether the
  *account* is an administrator, and an administrator's filtered token carries the group deny-only - the exact case this has to catch. The same
  distinction `installer.nsh` makes with `TokenElevation`.
#>
function Test-InstallElevated {
  $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
  return (New-Object System.Security.Principal.WindowsPrincipal($identity)).IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
}

<#
  Refuse, or return true. The three lines a person reads name the action rather than a setting: "run as administrator" is something to do to a file,
  which is why the sentence says which click to use instead - the same reasoning as the setup's own box.
#>
function Assert-InstallElevation {
  param(
    [string]$EntryPoint = 'this installer',
    # Only a test passes this. $null means "read the token", which is what every caller in the product does.
    $Elevated = $null
  )
  $isElevated = $false
  if ($null -ne $Elevated) { $isElevated = [bool]$Elevated } else { $isElevated = Test-InstallElevated }
  if ($isElevated) { return $true }
  Write-Host ''
  Write-Host ('not elevated: ' + $EntryPoint + ' installs Windows services, writes under C:\Program Files and C:\ProgramData and edits the hosts file, and Windows allows none of that without an administrator.')
  Write-Host 'Nothing has been created or changed on this computer.'
  Write-Host 'Close this window, then run it again as administrator: right-click the file you started and choose "Run as administrator".'
  Write-Host ''
  exit 14
}
