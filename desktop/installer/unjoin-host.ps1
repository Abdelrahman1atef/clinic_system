#Requires -Version 5.1
<#
.SYNOPSIS
  Undo what a workstation's join wrote on this machine.

.DESCRIPTION
  T029 (079 WP-06), the pairing half, on the way out. A workstation's join writes one line into this machine's hosts file and records it; this removes
  that line - the exact text recorded, and nothing else - so an uninstalled workstation is not left with a name pointing at a clinic it no longer
  belongs to.

  It does not touch the address record, the trusted root or the installation: those belong to the uninstaller, which removes them whether or not this
  machine ever joined anything.

  Safe to run when nothing was recorded: it says so and exits 0. That is the case for the host itself, and for a workstation whose join failed before
  it wrote anything.
#>
param(
  [string]$DataRoot = (Join-Path $env:ProgramData 'KelanCare')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'join-lib.ps1')

$recordPath = Join-Path $DataRoot 'hosts-entry.json'
$result = Remove-JoinHostsLine -RecordPath $recordPath
Write-Output ('unjoin: ' + $result)
exit 0
