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
    {"version": "0.1.0", "installed_at": "2026-12-22T14:00:00Z"}

.PARAMETER Version
  The shell's version - the one a clinic would name, and the one electron-builder stamped into the setup. `installer.nsh` passes `${VERSION}`.

.PARAMETER DataRoot
  `C:\ProgramData\Kelancare` by default; the folder the installation's configuration lives in.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File write-installation-record.ps1 -Version 0.1.0
#>
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$DataRoot = 'C:\ProgramData\Kelancare'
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

$record = [ordered]@{
  version = $Version
  installed_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
}
$path = Join-Path $configurationDir 'installation.json'
# No byte order mark: the gate parses this as JSON, and a BOM makes `JSON.parse` fail on the first character.
[System.IO.File]::WriteAllText($path, ($record | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))

# Read back in a separate statement: an assertion that echoes what it wrote is not a read of the state.
$written = (Get-Content -LiteralPath $path -Raw | ConvertFrom-Json).version
if ([string]$written -ne $Version) {
  throw ('the installation record at ' + $path + ' says "' + $written + '" after writing "' + $Version + '"')
}
Write-Host ('installation record: ' + $path + ' (version ' + $written + ')')
