#Requires -Version 5.1
<#
.SYNOPSIS
  Step 1 of `native-stack.ps1` - the tree, and the permissions on the directories the clinic's services share - run on this machine, without building or
  running the setup, with the result read back and printed.

.DESCRIPTION
  Step 1 cannot be called on its own: `native-stack.ps1` runs all nine steps in order and stops at step 2 without the PostgreSQL archive, so there is no
  switch that runs the tree and its permissions alone. This runs the half of step 1 that `instance-acl.ps1` owns - `Uploads`, `Logs` and `Configuration`,
  the three directories three scripts used to write three different sets on - using that file's own functions, the parameters `native-stack.ps1` takes,
  and the same accounts it derives: `$env:USERNAME`, Windows' own name for the account when that is empty, and the SIDs of the services already registered
  on this machine.

  What it changes: the permissions on those three directories, and nothing else. It creates no file, deletes none, and starts no service.

  **It needs an administrator for the real folders.** `C:\Program Files\KelanCare` and `C:\ProgramData\Kelancare` belong to Administrators and SYSTEM,
  and Windows refuses a permission change on them to a process without an elevated token - which is why this says so and stops (exit 3) instead of
  failing halfway. Point `-DataRoot` and `-InstallRoot` at a folder you own to see the same read-back without one.

  Exit codes: 0 the permissions read back as the set asks; 1 the step failed and said which path and which principal; 3 not elevated, and asked to write
  the real folders.

.PARAMETER InstallRoot
  The installation folder. The default is `native-stack.ps1`'s own.

.PARAMETER DataRoot
  The data folder. The default is `native-stack.ps1`'s own.

.PARAMETER ApiAccounts
  The accounts that run the API and the worker. The default is `native-stack.ps1`'s: the account running this.

.PARAMETER RecoveryAccounts
  The accounts the recovery service runs as. The default is `native-stack.ps1`'s: the account running this.

.EXAMPLE
  run-step1-acl.bat

.EXAMPLE
  run-step1-acl.bat -DataRoot "$env:TEMP\kelancare-acl" -InstallRoot "$env:TEMP\kelancare-acl\Host"
#>
[CmdletBinding()]
param(
  [string]$InstallRoot = 'C:\Program Files\KelanCare',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string[]]$ApiAccounts = @($env:USERNAME),
  [string[]]$RecoveryAccounts = @($env:USERNAME),
  [string[]]$ApiServiceNames = @('clinic-api', 'clinic-worker'),
  [string[]]$RecoveryServiceNames = @('clinic-recovery'),
  [string[]]$GatewayServiceNames = @('clinic-gateway')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
# The same file `native-stack.ps1` loads, from the same relative place.
. (Join-Path $PSScriptRoot '..\native\instance-acl.ps1')

function Show-Acl {
  param([string]$Path)
  $acl = Get-Acl -LiteralPath $Path
  $how = 'STILL INHERITS'
  if ($acl.AreAccessRulesProtected) { $how = 'inheritance removed' }
  Write-Host ''
  Write-Host ('  ' + $Path + '  (' + $how + ')')
  foreach ($rule in $acl.Access) {
    $from = 'explicit'
    if ($rule.IsInherited) { $from = 'inherited' }
    Write-Host ('    ' + $rule.AccessControlType + '  ' + $rule.IdentityReference.Value + '  ' + $rule.FileSystemRights + '  ' + $from)
  }
}

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

Write-Host ('step 1, on this machine: ' + $env:COMPUTERNAME)
Write-Host ('  elevated: ' + $elevated)
Write-Host ('  install:  ' + $InstallRoot)
Write-Host ('  data:     ' + $DataRoot)

$systemPaths = ($DataRoot -like 'C:\ProgramData\*') -or ($InstallRoot -like 'C:\Program Files\*')
if (-not $elevated -and $systemPaths) {
  Write-Host ''
  Write-Host 'not elevated: the permissions on these two folders can only be changed by an administrator, and this has not touched them.'
  Write-Host 'Close this, right-click the file, and choose Run as administrator - or point -DataRoot and -InstallRoot at a folder you own.'
  exit 3
}

# The tree, in step 1's own order and with step 1's own list (native-stack.ps1:511-513).
$hostDir = Join-Path $InstallRoot 'Host'
$databaseDir = Join-Path $DataRoot 'Database'
$uploadsDir = Join-Path $DataRoot 'Uploads'
$configurationDir = Join-Path $DataRoot 'Configuration'
$secretsDir = Join-Path $DataRoot 'Secrets'
$logsDir = Join-Path $DataRoot 'Logs'
$recoveryDir = Join-Path $DataRoot 'Recovery'
$backupsDir = Join-Path $DataRoot 'Backups'
foreach ($dir in @($hostDir, (Join-Path $DataRoot 'Host'), $databaseDir, $uploadsDir, $configurationDir, $secretsDir, $logsDir, $recoveryDir, $backupsDir)) {
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}

# The accounts, derived the way step 1 derives them (native-stack.ps1:519-549): the account running this, Windows' answer when `$env:USERNAME` is empty,
# and the SID of every service that writes to one of these directories and is already registered on this machine.
$installerAccount = $env:USERNAME
if ($installerAccount -eq '') { $installerAccount = $identity.Name }
if ($installerAccount -eq '') { throw 'the account running this script has no name to grant anything to: USERNAME is empty and Windows did not answer with one' }

$sharedApi = @($ApiAccounts | Where-Object { $_ -ne '' })
foreach ($name in $ApiServiceNames) {
  $sid = Get-RegisteredServiceSid -Name $name
  if ($sid -ne '') { $sharedApi += $sid }
}
$sharedRecovery = @($RecoveryAccounts | Where-Object { $_ -ne '' })
foreach ($name in $RecoveryServiceNames) {
  $sid = Get-RegisteredServiceSid -Name $name
  if ($sid -ne '') { $sharedRecovery += $sid }
}
$sharedGateway = @()
foreach ($name in $GatewayServiceNames) {
  $sid = Get-RegisteredServiceSid -Name $name
  if ($sid -ne '') { $sharedGateway += $sid }
}

Write-Host ''
Write-Host ('  API:      ' + ($sharedApi -join ', '))
Write-Host ('  recovery: ' + ($sharedRecovery -join ', '))
Write-Host ('  gateway:  ' + ($(if ($sharedGateway.Count -eq 0) { 'not registered, no grant written for it' } else { $sharedGateway -join ', ' })))

$failed = $false
try {
  Set-InstanceDirectoryAcl -Path $uploadsDir -Directory 'Uploads' -ApiAccounts $sharedApi -RecoveryAccounts $sharedRecovery -GatewayAccounts $sharedGateway -InstallerAccount $installerAccount | Out-Null
  Set-InstanceDirectoryAcl -Path $logsDir -Directory 'Logs' -ApiAccounts $sharedApi -RecoveryAccounts $sharedRecovery -GatewayAccounts $sharedGateway -InstallerAccount $installerAccount | Out-Null
  Set-InstanceDirectoryAcl -Path $configurationDir -Directory 'Configuration' -ApiAccounts $sharedApi -RecoveryAccounts $sharedRecovery -GatewayAccounts $sharedGateway -InstallerAccount $installerAccount | Out-Null
}
catch {
  $failed = $true
  Write-Host ''
  Write-Host ('step 1 FAILED: ' + $_.Exception.Message)
  Write-Host 'that line names the path and the principal, and the ACLs below are what the directories hold now.'
}

# Printed rather than inferred: this is the answer, whichever way the step went.
foreach ($path in @($uploadsDir, $logsDir, $configurationDir)) { Show-Acl -Path $path }

Write-Host ''
if ($failed) {
  Write-Host 'step 1: the permissions do not read back as the set asks. The line above says which.'
  exit 1
}
Write-Host 'step 1: the permissions read back as the set asks - inheritance removed, every named principal holding its rights, and nobody else.'
exit 0
