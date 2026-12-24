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


# **A wide-string writer, because the wrapper's property is not wide.** `WScript.Shell`'s `TargetPath` goes through the process ANSI code page: on a machine
# whose code page is 1252 - measured, not assumed, on the run that produced `ANSI code page: 1252; system locale: en-US` - it refuses a target that is
# provably correct, 60 characters with real Arabic code points and no byte order mark. The interface underneath it, `IShellLinkW::SetPath`, takes a wide
# string and does not care what the code page is. This compiles only when the first route has already failed, so a machine where `WScript.Shell` works
# never pays for it and cannot be regressed by it.
$wideSource = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class WideShortcut
{
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
        void GetHotkey(out short pwHotkey);
        void SetHotkey(short wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, uint dwReserved);
        void Resolve(IntPtr hwnd, uint fFlags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
    private interface IPersistFile
    {
        void GetClassID(out Guid pClassID);
        void IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
        void Save([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, [MarshalAs(UnmanagedType.Bool)] bool fRemember);
        void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string pszFileName);
        void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string ppszFileName);
    }

    public static void Write(string linkPath, string target, string arguments, string workingDirectory, string description, string iconPath, int iconIndex)
    {
        var link = (IShellLinkW)new ShellLink();
        link.SetPath(target);
        if (!string.IsNullOrEmpty(arguments)) { link.SetArguments(arguments); }
        if (!string.IsNullOrEmpty(workingDirectory)) { link.SetWorkingDirectory(workingDirectory); }
        if (!string.IsNullOrEmpty(description)) { link.SetDescription(description); }
        if (!string.IsNullOrEmpty(iconPath)) { link.SetIconLocation(iconPath, iconIndex); }
        ((IPersistFile)link).Save(linkPath, true);
    }

    public static string Read(string linkPath)
    {
        var link = (IShellLinkW)new ShellLink();
        ((IPersistFile)link).Load(linkPath, 0);
        var buffer = new StringBuilder(1024);
        link.GetPath(buffer, buffer.Capacity, IntPtr.Zero, 0);
        return buffer.ToString();
    }
}
'@

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortCut($Path)

# **Which writer made the file, said out loud.** A shortcut that exists is not the same claim as a shortcut that points where it should, and after two
# routes the result file has to say which one did the work.
$route = ''
$targetRefusal = ''
$wideRefusal = ''

# Route one: the wrapper. It works wherever the target is representable in the process code page, which is most machines.
try {
  $shortcut.TargetPath = $Target
  if ($Arguments -ne '') { $shortcut.Arguments = $Arguments }
  if ($WorkingDirectory -ne '') { $shortcut.WorkingDirectory = $WorkingDirectory }
  $shortcut.Description = $Description
  $shortcut.IconLocation = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe,0"
  $shortcut.Save()
  $route = 'WScript.Shell'
} catch {
  $targetRefusal = $_.Exception.Message
  Write-Host ('WScript.Shell refused the target: ' + $targetRefusal + ' - trying the wide-string writer')

  # The 8.3 short path is measured here and **not** used as a route: on any volume with 8dot3 name generation disabled - the default on modern Windows -
  # `ShortPath` hands back the long path, so it is not a fallback at all. It cost a run to learn that. The line stays because a lookup that returns its own
  # input is worth reporting, not worth retrying.
  $shortPath = ''
  try { $shortPath = [string](New-Object -ComObject Scripting.FileSystemObject).GetFile($Target).ShortPath }
  catch { Write-Host ('the short path could not be read: ' + $_.Exception.Message) }
  if ($shortPath -eq '') { Write-Host 'short path: not readable, so it is not a route' }
  elseif ($shortPath -eq $Target) { Write-Host ('short path: ' + $shortPath + ' - the short path is the long path, so 8dot3 name generation is off on this volume; not a route') }
  else { Write-Host ('short path: ' + $shortPath + ' - available, but not used: the wide-string writer is the route that does not depend on the volume') }

  # Route two: the interface the wrapper wraps. **A compile that fails is a report, not a crash** - no compiler, a locked-down machine, a policy - so the
  # message goes into the line and the install still ends with the modal that names the tool.
  $wideReady = $false
  try { Add-Type -TypeDefinition $wideSource -Language CSharp -ErrorAction Stop; $wideReady = $true }
  catch { Write-Host ('the wide-string writer could not be compiled: ' + $_.Exception.Message) }
  if ($wideReady) {
    try {
      [WideShortcut]::Write($Path, $Target, $Arguments, $WorkingDirectory, $Description, "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe", 0)
      $route = 'IShellLinkW'
    } catch { $wideRefusal = $_.Exception.Message; Write-Host ('the wide-string writer refused it too: ' + $wideRefusal) }
  }
}

if ($route -eq '') {
  # **Not a silent failure and not a dead install.** The tool is in `Host\bin` and runs by hand, so the clinic is not locked out; the installer turns this
  # exit code into a result-file line carrying this text and a modal that names the tool. Silence is the only answer that is not allowed here.
  $why = 'WScript.Shell said: ' + $targetRefusal
  if ($wideRefusal -ne '') { $why += '; IShellLinkW said: ' + $wideRefusal }
  Write-Host ('the shortcut was not written: neither writer could point a shortcut at that path. ' + $why)
  exit 1
}
Write-Host ('the shortcut was written by ' + $route)

# And the flag the COM object cannot set. **Whichever route made the file**, the bit is in the bytes and it is read back from the disk: a shortcut that
# runs the tool without elevation is worse than no shortcut, because it fails at the first write and the operator concludes the code was wrong.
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

# The target too: a shortcut that runs something other than the reset tool is elevated and useless. Read back through the same route that wrote it, because
# the wrapper that cannot write a wide path cannot read one either.
$readBack = ''
if ($route -eq 'WScript.Shell') { $readBack = $shell.CreateShortCut($Path).TargetPath }
else { $readBack = [WideShortcut]::Read($Path) }
if ($readBack -ne $Target) {
  Write-Host ('the shortcut runs ' + $readBack + ' instead of ' + $Target)
  exit 1
}

Write-Host ('the shortcut is elevated and runs ' + $Target + ' (written by ' + $route + ', LinkFlags 0x' + $writtenFlags.ToString('X') + ')')
exit 0
