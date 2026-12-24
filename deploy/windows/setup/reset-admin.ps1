#Requires -Version 5.1
<#
.SYNOPSIS
  Reset the clinic's Owner password at the machine, with the installation's own recovery code.

.DESCRIPTION
  079 (#531). This is the shortcut in the Start menu: an administrator at the machine, a code from the install summary, and a new password. Nothing here
  needs the internet, the API, or a vendor.

  What it does, and why in this order:

    1. **it refuses to run without elevation.** The reset writes to the installation's `.env`, reads an administrator-only file and changes a password in
       the clinic's database; every one of those needs the rights the shortcut asks Windows for. A run without them fails somewhere in the middle, which
       is the worst place for a password change to stop;
    2. it asks for the recovery code, hidden, and for the new password twice, hidden. **Neither goes on a command line**: a command line is readable by
       every process on the machine while it runs, so the code and the password are written to files that are deleted in a `finally`. The command line
       carries the paths and nothing else;
    3. `reset-admin-cli.js` decides everything else - whether the code is right, whether the file has been edited, the password rules, the sessions it
       ends, the audit rows, and the rotation;
    4. **the rotated file is restricted again.** The CLI writes the new code by renaming a temporary over the old file, so the new file carries the
       directory's inherited ACL and not the one the install set. This re-applies it and reads it back, and if it cannot, it removes the file and says
       so - the code printed above is then the only copy, which is a state a person can act on, unlike a code that is quietly readable by every account
       on the machine.

  Exit codes:
    0  the password was changed, a new code was written, and the file is administrators-only
    1  the reset was refused; the sentence above says why (a wrong code, an edited file, a missing file or one that cannot be read, a password the product
       refuses)
    3  the runtime or the CLI this needs is not there, or the settings file is there and cannot be read
    4  the new code could not be restricted to administrators, so the file was removed
    5  this was not run as an administrator

.EXAMPLE
  The shortcut runs this with no arguments. For a scripted run:
  powershell -NoProfile -ExecutionPolicy Bypass -File reset-admin.ps1 -Code "XXXX-XXXX-XXXX" -PasswordFile "$env:TEMP\new-password.txt"
#>
param(
  [string]$CodeFile = 'C:\ProgramData\Kelancare\Configuration\recovery-code.txt',
  # Empty means "the installation this file is in": `Host\bin\reset-admin.ps1` is two levels below the root the setup was told to use. A literal here
  # would be a shortcut to a path that does not exist on the machine that chose `D:\Clinic` - and the folder question is one the setup offers.
  [string]$InstallRoot = '',
  [string]$EnvFile = 'C:\ProgramData\Kelancare\Configuration\.env',
  [string]$NodeExe = '',
  [string]$CliScript = '',
  [string]$WorkDir = '',
  # Whose password. Empty means "the Owner the installation recorded in the code file", which is the ordinary case.
  [string]$Email = '',
  # For a scripted run, and for the tests. Omitted, both are asked for and hidden.
  [string]$Code = '',
  [string]$PasswordFile = ''
)

$ErrorActionPreference = 'Stop'

# Out of the installation folder before anything else. On an installation whose folder is Arabic, a child process started from it could not autoload
# `Microsoft.PowerShell.Security`, and this tool reads the ACL too. `$env:SystemRoot` is ASCII and always exists; nothing here uses a relative path.
Set-Location -LiteralPath $env:SystemRoot

function Say([string]$Text) { Write-Host $Text }
function Fail([int]$Code, [string]$Text) { Write-Host $Text; exit $Code }

# 1 - the rights this needs, checked before anything is read rather than discovered halfway through.
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object System.Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Fail 5 'this needs administrator rights: close this window and open "Reset the administrator password" from the KelanCare folder in the Start menu, which asks Windows for them'
}

if ($InstallRoot -eq '') {
  # `$PSScriptRoot` is `<root>\Host\bin`, so the root is two levels up. Derived rather than passed, because the shortcut runs this with no arguments.
  $InstallRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
}
if ($NodeExe -eq '') { $NodeExe = Join-Path $InstallRoot 'Host\node\node.exe' }
if ($CliScript -eq '') { $CliScript = Join-Path $InstallRoot 'Host\app\dist\recovery\reset-admin-cli.js' }
if ($WorkDir -eq '') { $WorkDir = Join-Path $InstallRoot 'Host\app' }

# Named, not discovered: on a clinic's machine there is no PATH to find them on, and a message that says "not found" for a file that is there is the
# sentence that cost a day of backups.
if (-not (Test-Path -LiteralPath $NodeExe)) { Fail 3 ('the clinic''s own node is not at ' + $NodeExe) }
if (-not (Test-Path -LiteralPath $CliScript)) { Fail 3 ('the reset command is not at ' + $CliScript) }
# Opened here, before anything is typed: node calls a settings file it may not read "not found", and exits 9, which is not one of the codes above (#641).
# Shared for writing, because a file that somebody else has open is still one node can read.
if (Test-Path -LiteralPath $EnvFile) {
  try { [System.IO.File]::Open($EnvFile, 'Open', 'Read', 'ReadWrite, Delete').Dispose() }
  catch { Fail 3 ('the clinic''s settings file is there but could not be read, so nothing was changed: ' + $EnvFile + ' (' + $_.Exception.GetBaseException().GetType().Name + ')') }
}

# 2 - whose password. The file records it at install time; a file that cannot be parsed is left to the CLI, which has the sentence for that.
if ($Email -eq '' -and (Test-Path -LiteralPath $CodeFile)) {
  try {
    $recorded = Get-Content -LiteralPath $CodeFile -Raw | ConvertFrom-Json
    if ($recorded.owner_email) { $Email = [string]$recorded.owner_email }
  } catch {
    # An unreadable file is the CLI's to describe; this only fills in a name when it can.
  }
}

Say ''
Say 'KelanCare - reset the administrator password'
Say ('  the clinic is in ' + $InstallRoot)
Say ('  the recovery code is in ' + $CodeFile)
Say ''

if ($Code -eq '') {
  $secureCode = Read-Host -AsSecureString 'The recovery code from the install summary'
  $Code = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto([System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureCode))
}
if ($Code -eq '') { Fail 1 'no recovery code was typed, so nothing was changed' }

$temporaryPassword = $PasswordFile
$createdPasswordFile = $false
if ($temporaryPassword -eq '') {
  $first = Read-Host -AsSecureString ('The new password for ' + $(if ($Email -ne '') { $Email } else { 'the Owner' }))
  $again = Read-Host -AsSecureString 'The new password again'
  $plain = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto([System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($first))
  $repeat = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto([System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($again))
  if ($plain -ne $repeat) { Fail 1 'the two passwords are not the same, so nothing was changed' }
  if ($plain -eq '') { Fail 1 'no password was typed, so nothing was changed' }
  # A file rather than an argument: a password on a command line is visible to every process on the machine while it runs.
  $temporaryPassword = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-reset-' + [Guid]::NewGuid().ToString('N') + '.txt')
  [System.IO.File]::WriteAllText($temporaryPassword, $plain, (New-Object System.Text.UTF8Encoding($false)))
  $createdPasswordFile = $true
}

# The code, in a file for the same reason the password is: a command line is readable by every process on the machine while it runs, and this one carries
# the two things that must not be read.
$temporaryCode = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-reset-code-' + [Guid]::NewGuid().ToString('N') + '.txt')
[System.IO.File]::WriteAllText($temporaryCode, $Code, (New-Object System.Text.UTF8Encoding($false)))

$nodeArguments = @()
if (Test-Path -LiteralPath $EnvFile) { $nodeArguments += @('--env-file', $EnvFile) }
$nodeArguments += @($CliScript, 'reset')
# Left out when there is none, never passed empty: Windows PowerShell 5.1 drops an empty argument, and `--email` would then take the next flag as its value.
if ($Email -ne '') { $nodeArguments += @('--email', $Email) }
$nodeArguments += @('--recovery-file', $CodeFile, '--code-value-file', $temporaryCode, '--password-file', $temporaryPassword)

$previous = Get-Location
try {
  if (Test-Path -LiteralPath $WorkDir) { Set-Location -LiteralPath $WorkDir }
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $output = & $NodeExe @nodeArguments 2>&1 | ForEach-Object { "$_" } }
  finally { $ErrorActionPreference = $previousPreference }
  # Read after the `finally`: a stale code would be a refusal reported as a success.
  $code = $LASTEXITCODE
} finally {
  Set-Location -LiteralPath $previous
  # The password and the code exist on this disk only while the command runs. A `finally` so a refusal leaves neither behind.
  if ($createdPasswordFile) { Remove-Item -LiteralPath $temporaryPassword -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $temporaryCode -Force -ErrorAction SilentlyContinue
  Remove-Item Env:\OWNER_PASSWORD_FILE -ErrorAction SilentlyContinue
}

foreach ($line in @($output)) { Say ([string]$line) }

if ($code -ne 0) { exit $code }

# 4 - the rotation wrote a new file, and a new file carries the directory's ACL until something replaces it.
. (Join-Path $PSScriptRoot 'recovery-code-acl.ps1')
if (Test-Path -LiteralPath $CodeFile) {
  $aclResult = Set-RecoveryCodeAclToAdministrators -Path $CodeFile
  if (-not $aclResult.Ok) {
    Remove-Item -LiteralPath $CodeFile -Force -ErrorAction SilentlyContinue
    Fail 4 ('the new code was written but could not be restricted to administrators (' + ($aclResult.Bad -join '; ') + '), so the file was removed. The code printed above is the only copy - write it down now; if it is lost, the way back in is a restore from backup')
  }
  Say ('the new code is readable by administrators only (' + ($aclResult.Found -join ', ') + ')')
}
Say 'the shortcut in the Start menu runs this again if the password is ever lost again'
exit 0
