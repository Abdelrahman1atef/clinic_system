#Requires -Version 5.1
<#
.SYNOPSIS
  Create the "Reset the administrator password" shortcut, and make Windows run it elevated.

.DESCRIPTION
  079 (#531). `reset-admin.ps1` refuses to run without administrator rights, so the shortcut that opens it has to ask for them. A shortcut's
  "Run as administrator" flag is not something `WScript.Shell` can set: the COM object that creates shortcuts has no property for it, and a shortcut
  built with it alone opens a window that fails at the first thing it tries to do.

  The flag is one bit in the shortcut's own file - `RunAsUser`, bit 0x2000 of the LinkFlags word at offset 0x14 - and this sets it in the bytes, then
  **reads the file back** and asserts it is set. Written and verified, because a shortcut that looks right in the Start menu and is not elevated is the
  same defect as a service that prints the account from its XML while running as another one.

  Exit codes: 0 the shortcut exists and is elevated; 1 it could not be made so (and the reason is printed).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File new-elevated-shortcut.ps1 `
    -Path "C:\ProgramData\Microsoft\Windows\Start Menu\Programs\KelanCare\Reset the administrator password.lnk" `
    -Target "powershell.exe" -Arguments "-NoProfile -ExecutionPolicy Bypass -File `"C:\Program Files\KelanCare\Host\app\reset-admin.ps1`""
#>
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [Parameter(Mandatory = $true)][string]$Target,
  [string]$Arguments = '',
  [string]$Description = 'Reset the KelanCare administrator password with the recovery code',
  [string]$WorkingDirectory = ''
)

$ErrorActionPreference = 'Stop'

$RunAsUser = 0x2000
$LinkFlagsOffset = 0x14

$directory = Split-Path -Parent $Path
if (-not (Test-Path -LiteralPath $directory)) { $null = New-Item -ItemType Directory -Path $directory -Force }

# The shortcut itself, through the only supported interface there is.
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortCut($Path)
$shortcut.TargetPath = $Target
if ($Arguments -ne '') { $shortcut.Arguments = $Arguments }
if ($WorkingDirectory -ne '') { $shortcut.WorkingDirectory = $WorkingDirectory }
$shortcut.Description = $Description
$shortcut.IconLocation = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe,0"
$shortcut.Save()

# And the flag the COM object cannot set.
$bytes = [System.IO.File]::ReadAllBytes($Path)
if ($bytes.Length -lt ($LinkFlagsOffset + 4)) { Write-Host ('the shortcut at ' + $Path + ' is too short to carry its flags: it was not created'); exit 1 }
$flags = [System.BitConverter]::ToUInt32($bytes, $LinkFlagsOffset)
$flags = $flags -bor $RunAsUser
$patched = [System.BitConverter]::GetBytes([uint32]$flags)
[Array]::Copy($patched, 0, $bytes, $LinkFlagsOffset, 4)
[System.IO.File]::WriteAllBytes($Path, $bytes)

# Read back what is on the disk, not what was intended: this is the assertion the whole file exists for.
$written = [System.IO.File]::ReadAllBytes($Path)
$writtenFlags = [System.BitConverter]::ToUInt32($written, $LinkFlagsOffset)
if (($writtenFlags -band $RunAsUser) -eq 0) {
  Write-Host ('the shortcut at ' + $Path + ' does not ask Windows for administrator rights: the flag did not survive being written (LinkFlags 0x' + $writtenFlags.ToString('X') + ')')
  exit 1
}

# The target too: a shortcut that runs something other than the reset tool is elevated and useless.
$check = $shell.CreateShortCut($Path)
if ($check.TargetPath -ne $Target) {
  Write-Host ('the shortcut runs ' + $check.TargetPath + ' instead of ' + $Target)
  exit 1
}

Write-Host ('the shortcut is elevated and runs ' + $Target + ' (LinkFlags 0x' + $writtenFlags.ToString('X') + ')')
exit 0
