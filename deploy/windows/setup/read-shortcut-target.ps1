#Requires -Version 5.1
<#
.SYNOPSIS
  Print the target a shortcut opens, reading it as a wide string.

.DESCRIPTION
  079 (#531). `WScript.Shell`'s `TargetPath` goes through the process ANSI code page in both directions: on a machine whose code page is 1252 - measured,
  `ANSI code page: 1252; system locale: en-US` - it cannot write a shortcut to a folder with an Arabic name, and it cannot read one back either. It answers
  with a string of `?`, which is not an answer.

  This is the reader for the other direction. `IShellLinkW::GetPath` takes a wide buffer and does not care what the code page is, so a check that compares
  the installed shortcut's target with the installed tool sees the two strings it is comparing.

  **The answer goes to a file when `-OutFile` is given**, because a caller that captures this script's output is reading it through the same console code
  page: the Arabic target would arrive at the caller as `?` even though this script read it correctly. That is the same reason the installer passes the
  clinic's values in a file.

  Exit codes: 0 the target was read; 1 it could not be (and the reason is printed).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File read-shortcut-target.ps1 `
    -Path "C:\ProgramData\Microsoft\Windows\Start Menu\Programs\KelanCare\Reset the administrator password.lnk" `
    -OutFile "$env:TEMP\kelancare-link-target.txt"
#>
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$OutFile = ''
)

$ErrorActionPreference = 'Stop'

# The two interfaces, declared as far as the methods this file calls. `IShellLinkW`'s first method is `GetPath`, and `IPersistFile`'s third is `Load`, so a
# partial declaration is still the right vtable: COM dispatch reads the slots from the top, and nothing here skips a slot.
$source = @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class ShortcutTargetReader
{
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0000010b-0000-0000-C000-000000000046")]
    private interface IPersistFile
    {
        void GetClassID(out Guid pClassID);
        void IsDirty();
        void Load([MarshalAs(UnmanagedType.LPWStr)] string pszFileName, uint dwMode);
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

if (-not (Test-Path -LiteralPath $Path)) { Write-Host ('there is no shortcut at ' + $Path); exit 1 }

$target = ''
try {
  Add-Type -TypeDefinition $source -Language CSharp -ErrorAction Stop
  $target = [ShortcutTargetReader]::Read($Path)
} catch {
  Write-Host ('the shortcut at ' + $Path + ' could not be read: ' + $_.Exception.Message)
  exit 1
}

if ($OutFile -ne '') {
  try { [System.IO.File]::WriteAllText($OutFile, $target, (New-Object System.Text.UTF8Encoding($false))) }
  catch { Write-Host ('the target was read but could not be written to ' + $OutFile + ': ' + $_.Exception.Message); exit 1 }
}

Write-Host ('the shortcut opens ' + $target)
exit 0
