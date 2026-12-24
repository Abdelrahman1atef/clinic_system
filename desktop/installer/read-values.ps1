#Requires -Version 5.1
<#
.SYNOPSIS
  Read a values file the setup wrote, whatever encoding it used.

.DESCRIPTION
  The setup writes the clinic's answers to a file rather than passing them on a command line, because a command line crosses the console's code page and
  one mis-decoded byte is a clinic whose Arabic name is unreadable (#431). This is the reader for that file, in its own file so a test can drive the
  reader that ships rather than a copy of it: a test that calls a copy proves nothing about the code the installer runs.

  The cases, in order:

    1. UTF-16LE with a byte order mark - what `installer.nsh` writes, with the two bytes put there by hand because `FileWriteUTF16LE` writes no mark of
       its own;
    2. UTF-8 with a byte order mark - a values file prepared by a deployment tool;
    3. UTF-16LE with no mark, when every character is Latin and the shape says so;
    4. anything else, read as UTF-8 - and null when that leaves NULs in the text, because it was then not UTF-8 either.

  `Read-TextFile` is the only function here, and `create-owner.ps1` loads this file with `. $PSScriptRoot\read-values.ps1`. That dot-source is why this
  file has to sit beside `create-owner.ps1` in the installed product: `desktop/package.json` copies both into `resources\`, and a case in
  `deploy/windows/setup/test-clinic-values.ps1` fails if that copy is ever dropped, because the failure it would cause is a setup that cannot create a
  clinic at all.

  #482: the same function is written out in `install-host.ps1` and `write-installation-record.ps1`. They run from `resources\payload`, where this file is
  not, so each carries its own - and the case above fails when the three are not the same text. A correction goes into all of them.
#>

function Read-TextFile([string]$Path) {
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) { return [System.Text.Encoding]::Unicode.GetString($bytes, 2, $bytes.Length - 2) }
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { return [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3) }
  # No mark: UTF-16 can still be recognised by its shape, because Latin text written that way has a zero in every odd byte. The installer writes the
  # mark now, so this is for a file written by something else that did not - and it is the check that would have caught the NULs the first time.
  if ($bytes.Length -ge 2 -and ($bytes.Length % 2) -eq 0) {
    $odd = 0
    for ($i = 1; $i -lt $bytes.Length; $i += 2) { if ($bytes[$i] -eq 0) { $odd++ } }
    if ($odd -eq ($bytes.Length / 2)) { return [System.Text.Encoding]::Unicode.GetString($bytes) }
  }
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  # A file that decodes to text with NULs in it is a file this cannot read. Handing back the text anyway is how a path full of NULs gets used for ten
  # minutes of work, or a clinic's name full of them is stored, before anything notices - so it answers null, and the caller says which file it was.
  if ($text.IndexOf([char]0) -ge 0) { return $null }
  return $text
}
