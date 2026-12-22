#Requires -Version 5.1
<#
.SYNOPSIS
  What version this installation is at, read the way the gate reads it.

.DESCRIPTION
  079 (#409). The gate (`server/src/cli/update/machine.ts`, `readInstalledVersion`) reads the version in one order, and the Windows proof needs the
  same answer to build its packages. It used to read `Host\app\package.json` instead, which is the server's: it says `1.0.0` on an installation of
  `0.1.0`, so the proof built packages for a version the gate would refuse and the table would fail for a reason that was not the gate.

  The order, and the reason for it, are the gate's:

    one source: `<data>\Configuration\installation.json`, written by the setup at the end of a successful install. The fallback that used to sit
    here pointed at the shell's `resources\app\package.json`, which electron-builder never creates - it packs the shell into `resources\app.asar` -
    so the record and the fallback were both absent on every real installation and the gate refused every update.

  One place, so the two cannot disagree again: this file is dot-sourced by the proof, and `machine.ts` is the gate. `prove-update-gate.ps1` also asks
  the gate itself to name the version it read, so a drift between this file and the gate is a failing row rather than a quiet mismatch.

  Functions only, and nothing assigned at the top level: this file is dot-sourced, and a dot-sourced script runs in the caller's scope.
#>

function Get-InstalledVersion {
  param(
    [Parameter(Mandatory = $true)][string]$InstallRoot,
    [Parameter(Mandatory = $true)][string]$DataRoot
  )
  # One source: the record the setup writes at the end of a successful install. The fallback this function used to have pointed at the shell's
  # `resources\app\package.json`, and electron-builder does not create that directory - it packs the shell into `resources\app.asar` - so on every
  # real installation both were absent and the gate refused every update. A guess between package.json files is how that went wrong twice.
  $record = Join-Path $DataRoot 'Configuration\installation.json'
  if (-not (Test-Path -LiteralPath $record)) {
    throw ('this installation records no version: ' + $record + ' is not there. An installation made before the setup wrote that record gets one by running the setup once more.')
  }
  $parsed = $null
  try { $parsed = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json } catch {
    throw ('this installation''s ' + $record + ' is not readable JSON, so the version it is at cannot be read: ' + $_.Exception.Message)
  }
  $version = [string]$parsed.version
  if ($version -notmatch '^\d+\.\d+\.\d+$') {
    throw ('this installation''s ' + $record + ' carries no version this product can read: "' + $version + '"')
  }
  return [pscustomobject]@{ version = $version; source = (Resolve-Path -LiteralPath $record).Path }
}
