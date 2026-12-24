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
    -Target "C:\Program Files\KelanCare\Host\bin\reset-admin.cmd"
#>
param(
  # **Both paths arrive in a file when the installer calls this.** A command line crosses the console's code page on its way to a child process, and the
  # installation folder can be Arabic - `D:\Programing\عيادة النصر\KelanCare` is a path this product has already installed into - so a target passed as
  # an argument arrives truncated at its first space or with its letters replaced by question marks. That is the same lesson `create-owner.ps1` already
  # carries: the clinic's values go in a UTF-16 file for exactly this reason, and #431 was the Arabic name arriving as question marks.
  #
  # Two lines, UTF-16: the shortcut's path, then the file it opens.
  [string]$ValuesFile = '',
  [string]$Path = '',
  [string]$Target = '',
  [string]$Arguments = '',
  [string]$Description = 'Reset the KelanCare administrator password with the recovery code',
  [string]$WorkingDirectory = ''
)

$ErrorActionPreference = 'Stop'

# **Out of the installation folder before anything else.** Both failures on an Arabic installation happened in a child process whose current directory was
# that folder - a module autoload and a COM property set, which are two different mechanisms and share only that directory. `$env:SystemRoot` is ASCII, always
# exists, and is nobody's working data; nothing here reads or writes relative paths.
Set-Location -LiteralPath $env:SystemRoot
Write-Host ('working directory: ' + (Get-Location).Path)
Write-Host ('PSModulePath: ' + $env:PSModulePath)

if ($ValuesFile -ne '') {
  if (-not (Test-Path -LiteralPath $ValuesFile)) { Write-Host ('the values file is not there: ' + $ValuesFile); exit 1 }
  $lines = @(Get-Content -LiteralPath $ValuesFile -Encoding Unicode)
  if ($lines.Count -lt 2) { Write-Host ('the values file needs two lines - the shortcut path and the file it opens - and it has ' + $lines.Count); exit 1 }
  $Path = ([string]$lines[0]).Trim()
  $Target = ([string]$lines[1]).Trim()
}
if ($Path -eq '' -or $Target -eq '') { Write-Host 'a shortcut needs a path and a target: give -ValuesFile, or -Path and -Target'; exit 1 }

$RunAsUser = 0x2000
$LinkFlagsOffset = 0x14

$directory = Split-Path -Parent $Path
if (-not (Test-Path -LiteralPath $directory)) { $null = New-Item -ItemType Directory -Path $directory -Force }

# The shortcut itself, through the only supported interface there is.
# The value, before it is used: a COM property set that refuses a path says only "Value does not fall within the expected range", which is not a diagnosis.
# The length and the code points of the first few characters are, and they cost nothing when it works.
$codes = ''
foreach ($ch in $Target.ToCharArray()) { $codes += ([int][char]$ch).ToString('X4') + ' ' }
Write-Host ('target: ' + $Target)
Write-Host ('target length: ' + $Target.Length + '; code points: ' + $codes)
# **The code page, because the COM property set is the suspect and this is the measurement that confirms or kills it.** `WshShortcut`'s properties are
# marshalled through the process code page, and a machine whose system locale is not the one the folder is named in may not be able to represent the
# characters at all. The target's code points above say the value arrived intact; this says whether the object it is handed to can hold it.
$ansiCodePage = ''
try { $ansiCodePage = [string][System.Text.Encoding]::Default.CodePage } catch { $ansiCodePage = 'unreadable: ' + $_.Exception.Message }
$systemLocale = ''
try { $systemLocale = [System.Globalization.CultureInfo]::InstalledUICulture.Name } catch { $systemLocale = 'unreadable: ' + $_.Exception.Message }
Write-Host ('ANSI code page: ' + $ansiCodePage + '; system locale: ' + $systemLocale)

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortCut($Path)

# **The target, with a fallback rather than a single attempt.** On a machine whose system locale is not the folder's language, `TargetPath` answers
# `E_INVALIDARG` for a value that is provably correct - 60 characters, `D:\` at the front, real Arabic, no byte order mark - because the property is
# marshalled through the process code page. That is a hypothesis about WSH, not a measurement; the code page line above and the branch reported below are
# what turn it into one. The 8.3 short path is ASCII by definition, so it sidesteps the marshalling: the shortcut then works and its properties box shows
# `D:\PROGRA~1\...` instead of the folder's name, which is a trade worth taking over no shortcut at all.
$targetWritten = ''
$targetRefusal = ''
try { $shortcut.TargetPath = $Target; $targetWritten = $Target }
catch {
  $targetRefusal = $_.Exception.Message
  Write-Host ('the full target was refused: ' + $targetRefusal + ' - trying its 8.3 short path')
  $shortPath = ''
  try {
    $fso = New-Object -ComObject Scripting.FileSystemObject
    $shortPath = [string]$fso.GetFile($Target).ShortPath
  } catch { Write-Host ('the short path could not be read either: ' + $_.Exception.Message) }
  if ($shortPath -ne '' -and $shortPath -ne $Target) {
    Write-Host ('short path: ' + $shortPath)
    try { $shortcut.TargetPath = $shortPath; $targetWritten = $shortPath; Write-Host 'the shortcut is pointed at the short path' }
    catch { Write-Host ('the short path was refused too: ' + $_.Exception.Message) }
  }
}
if ($targetWritten -eq '') {
  # **Not a silent failure and not a dead install.** The tool is in `Host\bin` and runs by hand, so the clinic is not locked out; the installer turns this
  # exit code into a result-file line carrying this text and a modal that names the tool. Silence is the only answer that is not allowed here.
  Write-Host ('the shortcut was not written: WScript.Shell refused both the target and its short path. Target refused with: ' + $targetRefusal)
  exit 1
}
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
if ($check.TargetPath -ne $targetWritten) {
  Write-Host ('the shortcut runs ' + $check.TargetPath + ' instead of ' + $targetWritten)
  exit 1
}

Write-Host ('the shortcut is elevated and runs ' + $targetWritten + ' (LinkFlags 0x' + $writtenFlags.ToString('X') + ')')
exit 0
