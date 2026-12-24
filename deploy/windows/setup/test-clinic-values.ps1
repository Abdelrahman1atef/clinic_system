#Requires -Version 5.1
<#
.SYNOPSIS
  The clinic's values survive the trip: a mixed-script Arabic name read back character for character, through the reader that ships.

.DESCRIPTION
  079 (#431). The setup wrote the clinic's answers with `FileWrite`, which converts to the system code page even in a Unicode installer. On a machine whose
  ANSI code page cannot represent Arabic, `عيادة النصر للأسنان` became one `?` per character before PowerShell or Postgres ever saw it, and the app
  rendered question marks in the top bar while everything else was Arabic. `da85efc6` (#433) changed both writers to `FileWriteUTF16LE` with a byte order
  mark written by hand.

  A fix with no case is a fix that comes back. These cases drive the reader the installer actually runs - `desktop/installer/read-values.ps1`, loaded by
  `create-owner.ps1` - rather than a copy of it, so what is proved here is the shipped code:

    1. the file the setup writes (UTF-16LE with a byte order mark) gives back the name exactly, mixed script and all;
    2. the two other encodings a values file can arrive in are read as what they are, not as UTF-16 nonsense;
    3. the same name written the old way - through the ANSI code page - does not survive, which is the defect, and is why the writer's encoding is
       load-bearing rather than a detail;
    4. the reader ships beside the script that loads it: `desktop/package.json` copies both into `resources\`, and `create-owner.ps1` dot-sources the file
       rather than carrying its own copy;
    5. #482: the same reader is written out in two scripts that ship inside the payload, where this file is not. They have to be the same text: one of the
       three was once corrected on its own, and the other two went on handing back a name full of NULs.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory.
#>
param(
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$reader = Join-Path $RepoRoot 'desktop\installer\read-values.ps1'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('clinic-values-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null

# The shipped reader, loaded the way `create-owner.ps1` loads it.
. $reader

$nameEn = 'Example Dental Clinic'
$nameAr = 'عيادة النصر للأسنان'
$mixed = 'عيادة النصر للأسنان - Dr. Ädel ß'

try {
  # 1. What the setup writes.
  Say 'the file the setup writes gives back the Arabic name exactly'
  $path = Join-Path $work 'values-utf16.txt'
  $text = (@($nameEn, $mixed, 'EG', 'owner@example.com') -join "`r`n") + "`r`n"
  $bytes = New-Object System.Collections.Generic.List[byte]
  $bytes.AddRange([System.Text.Encoding]::Unicode.GetPreamble())
  $bytes.AddRange([System.Text.Encoding]::Unicode.GetBytes($text))
  [System.IO.File]::WriteAllBytes($path, $bytes.ToArray())
  $lines = (Read-TextFile $path) -split "`r?`n"
  # Ordinal, not `-ceq`: PowerShell's string equality is culture-sensitive, and a culture-sensitive compare treats a byte order mark as ignorable - so a
  # reader that left the mark on the front of the first value would pass `-ceq` and fail this. The mark is exactly what a wrong reader gets wrong.
  Check 'the Arabic name is exact' ([string]::Equals($lines[1], $mixed, [System.StringComparison]::Ordinal)) ('read "' + $lines[1] + '"')
  Check 'the English name is exact' ([string]::Equals($lines[0], $nameEn, [System.StringComparison]::Ordinal)) ('read "' + $lines[0] + '"')

  # 2. The other encodings a values file can arrive in.
  Say 'a UTF-8 values file is read as UTF-8, with and without a byte order mark'
  $path = Join-Path $work 'values-utf8-bom.txt'
  [System.IO.File]::WriteAllBytes($path, [byte[]](@(0xEF, 0xBB, 0xBF) + [System.Text.Encoding]::UTF8.GetBytes($text)))
  Check 'UTF-8 with a byte order mark' ([string]::Equals(((Read-TextFile $path) -split "`r?`n")[1], $mixed, [System.StringComparison]::Ordinal)) 'the value came back wrong'
  $path = Join-Path $work 'values-utf8.txt'
  [System.IO.File]::WriteAllBytes($path, [System.Text.Encoding]::UTF8.GetBytes($text))
  Check 'UTF-8 without a byte order mark' ([string]::Equals(((Read-TextFile $path) -split "`r?`n")[1], $mixed, [System.StringComparison]::Ordinal)) 'the value came back wrong'

  # 3. The defect. `FileWrite` converts to the system code page; on a 1252 machine an Arabic name becomes one question mark per character. This is the
  #    file the setup used to write, and it is here so the case above is a proof and not a coincidence.
  Say 'the old writer destroys the name, which is why the encoding is load-bearing'
  # A name of Arabic letters only, because that is the signature the defect leaves: `FileWrite` on a 1252 machine turns each Arabic character into one
  # question mark, so a name of N characters is stored as N question marks. A mixed name keeps its Latin letters and only its Arabic ones go, which is a
  # different observation and would make this case prove less than it says.
  # The bytes are built by hand rather than through `[System.Text.Encoding]::GetEncoding(1252)`, because that encoder does not mean the same thing on
  # both platforms this runs on: on .NET (Linux) it substitutes `?` for an Arabic character, and on .NET Framework (the Windows runner) its best-fit
  # mapping does something else entirely - the first version of this case asserted the substitution and failed in CI with the name intact and doubled.
  # What `FileWrite` produces on the affected machine is one `?` per character the ANSI code page cannot carry, and that is what is written here.
  $path = Join-Path $work 'values-ansi.txt'
  $ansiBytes = New-Object System.Collections.Generic.List[byte]
  foreach ($character in $nameAr.ToCharArray()) {
    if ([int]$character -lt 128) { $ansiBytes.Add([byte][int]$character) } else { $ansiBytes.Add(0x3F) }
  }
  $ansiBytes.AddRange([System.Text.Encoding]::ASCII.GetBytes("`r`n"))
  [System.IO.File]::WriteAllBytes($path, $ansiBytes.ToArray())
  $oldLines = (Read-TextFile $path) -split "`r?`n"
  Check 'the ANSI form does not survive' (-not [string]::Equals($oldLines[0], $nameAr, [System.StringComparison]::Ordinal)) 'the ANSI form came back intact, so this case cannot tell the two writers apart'
  # One question mark per character the code page cannot carry. The spaces survive - 1252 has them - so the count is of the letters, and the length is
  # the same length as the name, which is what a support reader sees in the database.
  $marks = @($oldLines[0].ToCharArray() | Where-Object { $_ -eq '?' }).Count
  $letters = @($nameAr.ToCharArray() | Where-Object { [int]$_ -gt 127 }).Count
  Check 'it is question marks, one per character' ($oldLines[0].Length -eq $nameAr.Length -and $marks -eq $letters) ('read "' + $oldLines[0] + '": ' + $marks + ' marks for ' + $letters + ' letters, ' + $oldLines[0].Length + ' characters for ' + $nameAr.Length)

  # The writer puts the mark there by hand, so a file without one is a file somebody else wrote, or a writer that lost it.
  Say 'UTF-16 with no byte order mark is read by its shape, or refused - never handed back full of NULs'
  $path = Join-Path $work 'values-utf16-nomark.txt'
  [System.IO.File]::WriteAllBytes($path, [System.Text.Encoding]::Unicode.GetBytes($text.Replace($mixed, 'Al Nasr')))
  Check 'Latin text is read as what it is' ([string]::Equals((@((Read-TextFile $path) -split "`r?`n"))[0], $nameEn, [System.StringComparison]::Ordinal)) 'the value came back wrong'
  [System.IO.File]::WriteAllBytes($path, [System.Text.Encoding]::Unicode.GetBytes($text))
  Check 'a file that cannot be told apart is refused' ($null -eq (Read-TextFile $path)) 'text with NULs in it was handed back as the clinic''s name'

  # 4. The reader ships with the script that loads it.
  Say 'the reader is shipped beside create-owner.ps1'
  $package = Get-Content -LiteralPath (Join-Path $RepoRoot 'desktop\package.json') -Raw | ConvertFrom-Json
  $froms = @($package.build.extraResources | ForEach-Object { $_.from })
  Check 'read-values.ps1 is copied into the installed product' ($froms -contains 'installer/read-values.ps1') 'desktop/package.json does not copy it'
  Check 'create-owner.ps1 is still copied' ($froms -contains 'installer/create-owner.ps1') 'create-owner.ps1 is not copied'
  $creator = Get-Content -LiteralPath (Join-Path $RepoRoot 'desktop\installer\create-owner.ps1') -Raw
  Check 'create-owner.ps1 loads the shared reader' ($creator -match "\.\s*\(Join-Path \`$PSScriptRoot 'read-values\.ps1'\)") 'create-owner.ps1 does not dot-source read-values.ps1'
  Check 'create-owner.ps1 carries no copy of the reader' (-not ($creator -match 'function Read-TextFile')) 'a second copy of the reader is back in create-owner.ps1'

  # 5. One reader, wherever it is written out. Compared as text, so a correction made in one place fails here until it is made in the others, and counted, so
  #    a new copy is one this knows about.
  Say 'every copy of the reader is the same reader'
  $copies = @{}
  foreach ($folder in @('desktop\installer', 'deploy\windows')) {
    foreach ($file in @(Get-ChildItem -LiteralPath (Join-Path $RepoRoot $folder) -Filter '*.ps1' -Recurse)) {
      $source = [System.IO.File]::ReadAllText($file.FullName).Replace("`r`n", "`n")
      $found = [regex]::Match($source, '(?ms)^function Read-TextFile\b.*?^\}')
      if ($found.Success) { $copies[$file.Name] = $found.Value }
    }
  }
  $names = @($copies.Keys | Sort-Object)
  Check 'the copies are the three that are known' (($names -join ', ') -eq 'install-host.ps1, read-values.ps1, write-installation-record.ps1') ($names -join ', ')
  foreach ($name in $names) {
    Check ($name + ' carries the same reader as read-values.ps1') ([string]::Equals($copies[$name], $copies['read-values.ps1'], [System.StringComparison]::Ordinal)) 'the two are different text'
  }
}
finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Say ''
  Say ('the clinic values: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the clinic values: every case holds'
exit 0
