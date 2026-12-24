#Requires -Version 5.1
<#
.SYNOPSIS
  The installation record: it carries the clinic the setup was given, and it never carries the password.

.DESCRIPTION
  079 (#434). The setup destroyed the values it was given. The clinic's four answers went into `%TEMP%`, the clinic was created from them, and the folder
  went with them; the record the setup leaves on the machine held `version` and `installed_at` and nothing else. So when a value came out wrong - an
  Arabic name that reached the database as question marks (#431) - there was nothing on the machine to repair it from, and the only surviving copy was
  in the head of the person who typed it.

  These cases drive the real script, `write-installation-record.ps1`, the way `installer.nsh` calls it: a values file written the way the setup writes it
  (UTF-16LE with a byte order mark, one value per line), a version, and a data folder. They assert what a person would go looking for afterwards:

    1. the record carries the clinic's four answers, character for character, including a mixed-script Arabic name and a name with a quotation mark;
    2. the record still carries `version` and `installed_at`, is UTF-8 with no byte order mark, and is JSON the update gate can parse;
    3. a values file that is missing, or that has no name or no Owner e-mail, is refused and writes nothing - the record on the machine is the previous
       one, not a claim about an install that did not happen;
    4. the password is never in the record, even when one is handed in a fifth line;
    5. `installer.nsh` passes the values file, and writes it UTF-16 with a byte order mark rather than through `FileWrite`, which converts to the system
       code page.

  Case 1 fails against the script as it was before this change: `-ClinicValuesFile` did not exist, so nothing could be recorded at all.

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

$recordScript = Join-Path $PSScriptRoot 'write-installation-record.ps1'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('installation-record-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null

# The values file exactly as `installer.nsh` writes it: a byte order mark by hand, then UTF-16LE, one value per line, CRLF. Built here with the same
# bytes rather than with `Out-File`, because the encoding is the thing being tested.
function New-ValuesFile {
  param([string]$Path, [string[]]$Lines)
  $text = ($Lines -join "`r`n") + "`r`n"
  $bytes = New-Object System.Collections.Generic.List[byte]
  $bytes.AddRange([System.Text.Encoding]::Unicode.GetPreamble())
  $bytes.AddRange([System.Text.Encoding]::Unicode.GetBytes($text))
  [System.IO.File]::WriteAllBytes($Path, $bytes.ToArray())
}

# Read the record as UTF-8 explicitly. `Get-Content` without `-Encoding` decodes a file with no byte order mark in the system code page on Windows
# PowerShell 5.1, which turned this test's reading of a correct record into mojibake - the same mistake the script's own read-back had.
function Read-Record {
  param([string]$DataRoot)
  $path = Join-Path $DataRoot 'Configuration\installation.json'
  return [System.IO.File]::ReadAllText($path, (New-Object System.Text.UTF8Encoding($false)))
}

try {
  # 1. The values survive. A mixed-script name and a name with a quotation mark, because a record that only round-trips ASCII is the record we had.
  Say 'the clinic the setup was given is in the record'
  $dataRoot = Join-Path $work 'case1'
  $values = Join-Path $work 'clinic-1.txt'
  $nameEn = 'Example Dental Clinic'
  $nameAr = 'عيادة النصر للأسنان - Dr. Ädel'
  $ownerEmail = 'owner@example.com'
  New-ValuesFile -Path $values -Lines @($nameEn, $nameAr, 'EG', $ownerEmail)
  # The reason a call failed is kept and reported: a catch that swallows the message turns "the script refused" and "the script has no such parameter"
  # into the same case, and the first CI run of this file proved it - the failure said only that the values file was not taken, not why.
  $wrote = $true
  $why = ''
  try { & $recordScript -Version '0.1.0' -DataRoot $dataRoot -ClinicValuesFile $values | Out-Null } catch { $wrote = $false; $why = $_.Exception.Message }
  Check 'the script takes the values file at all' $wrote ('the record script did not take the clinic values: ' + $why)
  $parsed = $null
  if ($wrote) { $parsed = (Read-Record $dataRoot) | ConvertFrom-Json } else { $parsed = '{"clinic":{}}' | ConvertFrom-Json }
  # Ordinal, and deliberately the same comparison `test-clinic-values.ps1` uses for the reader: `-ceq` on strings is culture-sensitive and treats a byte
  # order mark as ignorable, so a value that came back with one in front would pass. The exposure is smaller here - this parses JSON written without a
  # mark - but two cases in one change disagreeing about how to compare a string is how the next person picks the wrong one.
  Check 'the English name is recorded exactly' ([string]::Equals([string]$parsed.clinic.name, $nameEn, [System.StringComparison]::Ordinal)) ('recorded "' + $parsed.clinic.name + '"')
  Check 'the Arabic name is recorded exactly' ([string]::Equals([string]$parsed.clinic.name_ar, $nameAr, [System.StringComparison]::Ordinal)) ('recorded "' + $parsed.clinic.name_ar + '"')
  # Whether the file holds literal Arabic or `\uXXXX` escapes is a formatting detail, not a property of the record: .NET Framework's `ConvertTo-Json`
  # escapes non-ASCII and .NET 7+ writes it literally, and both parse to the same string. Every comparison here is on the parsed value for that reason -
  # a case that read the raw text would fail on a platform where the record is correct, and would tempt the next reader to "fix" working output.
  $rawRecord = Read-Record $dataRoot
  Check 'the record parses back to the name, whatever escape form the writer chose' ([string]::Equals([string](($rawRecord | ConvertFrom-Json).clinic.name_ar), $nameAr, [System.StringComparison]::Ordinal)) ('raw text holds escapes: ' + [bool]($rawRecord -match '\\u[0-9a-fA-F]{4}'))
  Check 'the country is recorded' ([string]::Equals([string]$parsed.clinic.country, 'EG', [System.StringComparison]::Ordinal)) ('recorded "' + $parsed.clinic.country + '"')
  Check 'the Owner e-mail is recorded' ([string]::Equals([string]$parsed.clinic.owner_email, $ownerEmail, [System.StringComparison]::Ordinal)) ('recorded "' + $parsed.clinic.owner_email + '"')
  Check 'the version and the time are still there' ([string]$parsed.version -eq '0.1.0' -and [string]$parsed.installed_at -ne '') 'version or installed_at missing'

  # 2. A name that would break JSON if it were pasted together by hand.
  Say 'a name with a quotation mark and a backslash is still JSON'
  $dataRoot = Join-Path $work 'case2'
  $values = Join-Path $work 'clinic-2.txt'
  $awkward = 'Clinic "Al Noor" \ Sons'
  New-ValuesFile -Path $values -Lines @($awkward, 'عيادة', 'SA', 'owner2@example.com')
  & $recordScript -Version '0.1.0' -DataRoot $dataRoot -ClinicValuesFile $values | Out-Null
  $parsed = (Read-Record $dataRoot) | ConvertFrom-Json
  Check 'a quotation mark survives the record' ([string]::Equals([string]$parsed.clinic.name, $awkward, [System.StringComparison]::Ordinal)) ('recorded "' + $parsed.clinic.name + '"')

  # 3. The record is what the gate reads: UTF-8, no byte order mark, parseable.
  Say 'the record is the JSON the update gate reads'
  $path = Join-Path $dataRoot 'Configuration\installation.json'
  $first = [System.IO.File]::ReadAllBytes($path)[0]
  Check 'no byte order mark' ($first -ne 0xEF) ('the file starts with 0x' + $first.ToString('X2'))
  Check 'the gate can parse it' ($null -ne ($parsed.version)) 'version did not parse'
  Check 'the clinic is an object the gate can ignore' ($parsed.clinic -is [pscustomobject]) 'clinic is not an object'

  # 4. The password is not in it, even when one is handed in the fifth line.
  Say 'the password never reaches the record'
  $dataRoot = Join-Path $work 'case4'
  $values = Join-Path $work 'clinic-4.txt'
  $secret = 'Sup3rSecret-NotARecord!'
  New-ValuesFile -Path $values -Lines @('Example Dental Clinic', 'عيادة', 'EG', 'owner@example.com', $secret)
  & $recordScript -Version '0.1.0' -DataRoot $dataRoot -ClinicValuesFile $values | Out-Null
  $raw = Read-Record $dataRoot
  Check 'the password is not in the record' (-not $raw.Contains($secret)) 'the record contains the password it was handed'
  Check 'the record does not mention a password at all' (-not ($raw -match '(?i)password')) 'the word password appears in the record'

  # 5. A setup that created no clinic passes no file: the record keeps the shape it had, and the gate still reads it.
  Say 'an install with no clinic still writes the record it used to'
  $dataRoot = Join-Path $work 'case5'
  & $recordScript -Version '0.1.0' -DataRoot $dataRoot | Out-Null
  $parsed = (Read-Record $dataRoot) | ConvertFrom-Json
  Check 'version is written' ([string]$parsed.version -eq '0.1.0') 'no version'
  Check 'no clinic section is invented' ($parsed.PSObject.Properties.Name -notcontains 'clinic') 'a clinic section appeared with no clinic'

  # 6. A values file that is not there, or that has no name, is refused and writes nothing.
  Say 'a values file that cannot be trusted writes nothing'
  $dataRoot = Join-Path $work 'case6'
  & $recordScript -Version '0.1.0' -DataRoot $dataRoot | Out-Null
  $before = Read-Record $dataRoot
  $missing = Join-Path $work 'not-here.txt'
  $refused = $false
  try { & $recordScript -Version '0.2.0' -DataRoot $dataRoot -ClinicValuesFile $missing | Out-Null } catch { $refused = $true }
  Check 'a missing values file is refused' $refused 'the script accepted a file that is not there'
  Check 'the previous record is untouched' ((Read-Record $dataRoot) -eq $before) 'the record changed after a refused write'
  $empty = Join-Path $work 'clinic-6.txt'
  New-ValuesFile -Path $empty -Lines @('', '', 'EG', '')
  $refused = $false
  try { & $recordScript -Version '0.2.0' -DataRoot $dataRoot -ClinicValuesFile $empty | Out-Null } catch { $refused = $true }
  Check 'a values file with no name or e-mail is refused' $refused 'the script wrote a record for a clinic with no name'
  # #482: UTF-16 with its mark lost. Read as UTF-8 it is the same letters with a NUL between them, which is a name like any other to everything after this.
  $unmarked = Join-Path $work 'clinic-6b.txt'
  [System.IO.File]::WriteAllBytes($unmarked, [System.Text.Encoding]::Unicode.GetBytes("Example Dental Clinic`r`nعيادة`r`nEG`r`nowner@example.com`r`n"))
  $why = 'it was accepted'
  try { & $recordScript -Version '0.2.0' -DataRoot $dataRoot -ClinicValuesFile $unmarked | Out-Null } catch { $why = $_.Exception.Message }
  Check 'a values file in an encoding it cannot read is refused, by name' ($why.Contains('clinic-6b.txt') -and $why.Contains('not in an encoding this can read')) $why
  Check 'and the previous record is still untouched' ((Read-Record $dataRoot) -eq $before) 'the record changed after a refused write'

  # 7. The wiring: the setup passes the file, and writes it UTF-16 with a byte order mark rather than through FileWrite.
  Say 'installer.nsh passes the values, in the encoding the reader expects'
  $installer = Get-Content -LiteralPath (Join-Path $RepoRoot 'desktop\installer\installer.nsh') -Raw
  Check 'the record script is given the values file' ($installer -match 'write-installation-record\.ps1" -Version "\$\{VERSION\}" -ClinicValuesFile') 'the call passes no values file'
  $writer = [regex]::Match($installer, '(?s)StrCpy \$R7 "\$TEMP\\kelancare-record\.txt".*?FileClose \$R8')
  Check 'the values file is written by the setup' $writer.Success 'no writer for the record values'
  if ($writer.Success) {
    Check 'it writes a byte order mark by hand' ($writer.Value -match 'FileWriteByte \$R8 0xFF' -and $writer.Value -match 'FileWriteByte \$R8 0xFE') 'no byte order mark'
    Check 'it writes UTF-16, not the system code page' ($writer.Value -match 'FileWriteUTF16LE \$R8' -and -not ($writer.Value -match '(?m)^\s*FileWrite \$R8')) 'a value is written with FileWrite'
  }
}
finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Say ''
  Say ('the installation record: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the installation record: every case holds'
exit 0
