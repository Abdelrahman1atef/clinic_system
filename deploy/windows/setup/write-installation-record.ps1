#Requires -Version 5.1
<#
.SYNOPSIS
  Write what this installation is at, at the end of a successful install.

.DESCRIPTION
  079 (#409). The update gate reads one fact about the machine it is standing on: the version this installation is at. That fact has to be written by
  the thing that knows it - the setup - and it was not.

  It used to be written by `native-stack.ps1`, gated on the shell's `resources\app\package.json` being there. electron-builder does not create that
  directory: it packs the shell into `resources\app.asar`. So the write was skipped with a line in the log, the install reported success, and on every
  real installation the gate found no version and refused every update.

  This script is called by `installer.nsh` at the end of a successful install, after the payload is in place and the stack is installed, so a failed
  install leaves the previous record rather than claiming a version that is half-installed.

  It writes, and prints one line:

    C:\ProgramData\Kelancare\Configuration\installation.json
    {"version": "0.1.0", "installed_at": "2026-12-22T14:00:00Z",
     "clinic": {"name": "Example Dental Clinic", "name_ar": "\u0639\u064a\u0627\u062f\u0629", "country": "EG", "owner_email": "owner@example.com"}}

.PARAMETER Version
  The shell's version - the one a clinic would name, and the one electron-builder stamped into the setup. `installer.nsh` passes `${VERSION}`.

.PARAMETER DataRoot
  `C:\ProgramData\Kelancare` by default; the folder the installation's configuration lives in.

.PARAMETER ClinicValuesFile
  The four clinic answers the setup was given, in the same file shape `create-owner.ps1` reads: one value per line, in order - the name, the Arabic
  name, the country code, the Owner's e-mail - written UTF-16LE with a byte order mark. Optional: an install that created no clinic passes nothing and
  the record keeps the shape it had.

  079 (#434). The setup used to destroy the values it was given: they went into `%TEMP%`, the clinic was created from them, and the folder went with
  them. When a value came out wrong - an Arabic name that reached the database as question marks - there was nothing left on the machine to repair it
  from, and the only copy of the correct value was in the head of the person who typed it. This is where that copy now lives.

  The password is not in this file, is not read from it, and is not written to the record: it is a credential, not a record of what the clinic is.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File write-installation-record.ps1 -Version 0.1.0
#>
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$ClinicValuesFile = ''
)

$ErrorActionPreference = 'Stop'

# A record that names no version is worse than no record: the gate would read it and compare against nothing. Refusing here fails the install step that
# calls this, which is the loud place for it.
if ($Version -notmatch '^\d+\.\d+\.\d+$') {
  throw ('the setup asked for a version record of "' + $Version + '", which is not a version this product can read. Nothing was written.')
}

$configurationDir = Join-Path $DataRoot 'Configuration'
if (-not (Test-Path -LiteralPath $configurationDir)) {
  New-Item -ItemType Directory -Path $configurationDir -Force | Out-Null
}

# Read a file the setup wrote, whatever encoding it used - the same cases `create-owner.ps1` handles, because the two read the same file shape from the
# same writer.
# The same text as the other two copies (`desktop/installer/read-values.ps1` says why there are three); `test-clinic-values.ps1` fails when they differ.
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

$clinic = $null
if ($ClinicValuesFile -ne '') {
  if (-not (Test-Path -LiteralPath $ClinicValuesFile)) {
    throw ('the setup named ' + $ClinicValuesFile + ' as the clinic values to record, and it is not there. Nothing was written.')
  }
  $values = Read-TextFile $ClinicValuesFile
  if ($null -eq $values) { throw ('the clinic values in ' + $ClinicValuesFile + ' are not in an encoding this can read. Nothing was written.') }
  $lines = $values -split "`r?`n"
  # The first four lines, by position, exactly as `create-owner.ps1` reads them. A fifth line - which is where a password would be if anyone ever put one
  # here - is never read, so it cannot reach the record.
  $clinicName = ''
  $clinicNameAr = ''
  $clinicCountry = ''
  $clinicOwnerEmail = ''
  if ($lines.Length -gt 0) { $clinicName = $lines[0].Trim() }
  if ($lines.Length -gt 1) { $clinicNameAr = $lines[1].Trim() }
  if ($lines.Length -gt 2) { $clinicCountry = $lines[2].Trim() }
  if ($lines.Length -gt 3) { $clinicOwnerEmail = $lines[3].Trim() }
  # A record of an empty clinic is a record that lies about what was installed: the setup's own rule is that a clinic needs a name and an Owner e-mail,
  # so a values file without them is a setup fault and is refused here rather than written.
  if ($clinicName -eq '' -or $clinicOwnerEmail -eq '') {
    throw ('the clinic values in ' + $ClinicValuesFile + ' have no name or no Owner e-mail. Nothing was written.')
  }
  $clinic = [ordered]@{
    name = $clinicName
    name_ar = $clinicNameAr
    country = $clinicCountry
    owner_email = $clinicOwnerEmail
  }
}

$record = [ordered]@{
  version = $Version
  installed_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
}
if ($clinic -ne $null) { $record['clinic'] = $clinic }
$path = Join-Path $configurationDir 'installation.json'
# No byte order mark: the gate parses this as JSON, and a BOM makes `JSON.parse` fail on the first character.
[System.IO.File]::WriteAllText($path, ($record | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

# Read back in a separate statement: an assertion that echoes what it wrote is not a read of the state.
# Read through the same reader, not `Get-Content`: Windows PowerShell 5.1 decodes a file with no byte order mark in the system code page, so `Get-Content`
# on this UTF-8 file turned the Arabic name into mojibake and the check below compared a correct record against a wrong reading of it. The `version` check
# that was here before never noticed, because a version is ASCII. Read the bytes as UTF-8 and the record is what it is.
$raw = Read-TextFile $path
$parsed = $raw | ConvertFrom-Json
$written = $parsed.version
# Ordinal, not `-ne`: PowerShell's string comparison is case-insensitive, so `-ne` would pass a record that wrote "smile clinic" back for "Smile Clinic" -
# and this check exists to prove a character-for-character round trip. The cases in `test-installation-record.ps1` compare the same way, deliberately, so
# the product and its proof cannot drift apart.
if (-not [string]::Equals([string]$written, $Version, [System.StringComparison]::Ordinal)) {
  throw ('the installation record at ' + $path + ' says "' + $written + '" after writing "' + $Version + '"')
}
$writtenClinic = ''
if ($clinic -ne $null) {
  # Each value read back and compared, character for character: the whole point of this record is a value that came out wrong once, so a write that
  # quietly mangles one is exactly the failure it exists to prevent - and it would look like success from here without this.
  foreach ($key in @('name', 'name_ar', 'country', 'owner_email')) {
    $expected = [string]$clinic[$key]
    $actual = ''
    if ($parsed.PSObject.Properties.Name -contains 'clinic') { $actual = [string]$parsed.clinic.$key }
    if (-not [string]::Equals($actual, $expected, [System.StringComparison]::Ordinal)) {
      throw ('the installation record at ' + $path + ' holds "' + $actual + '" for the clinic ' + $key + ' after writing "' + $expected + '"')
    }
  }
  $writtenClinic = ', clinic ' + $parsed.clinic.name + ' (' + $parsed.clinic.country + ')'
}
# The password is never in this record. The setup does not pass it here and this script does not read a fifth line, so this can only fire on a change
# that put it back - which is the change this sentence exists to stop.
if ($raw -match '(?i)password') {
  throw ('the installation record at ' + $path + ' mentions a password. It must not: a credential is not a record of what the clinic is.')
}
Write-Host ('installation record: ' + $path + ' (version ' + $written + $writtenClinic + ')')
