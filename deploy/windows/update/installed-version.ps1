#Requires -Version 5.1
<#
.SYNOPSIS
  What version this installation is at, read the way the gate reads it.

.DESCRIPTION
  079 (#409). The gate (`server/src/cli/update/machine.ts`, `readInstalledVersion`) reads the version in one order, and the Windows proof needs the
  same answer to build its packages. It used to read `Host\app\package.json` instead, which is the server's: it says `1.0.0` on an installation of
  `0.1.0`, so the proof built packages for a version the gate would refuse and the table would fail for a reason that was not the gate.

  The order, and the reason for it, are the gate's:

    1. `<data>\Configuration\installation.json` - written by the setup when it installs, so it is a statement about *this machine*;
    2. the shell's `resources\app\package.json` - the electron-builder version, for an installation made before that record existed;
    3. and never the server's `package.json`, which is a different product's version.

  One place, so the two cannot disagree again: this file is dot-sourced by the proof, and `machine.ts` is the gate. `prove-update-gate.ps1` also asks
  the gate itself to name the version it read, so a drift between this file and the gate is a failing row rather than a quiet mismatch.

  Functions only, and nothing assigned at the top level: this file is dot-sourced, and a dot-sourced script runs in the caller's scope.
#>

function Get-InstalledVersion {
  param(
    [Parameter(Mandatory = $true)][string]$InstallRoot,
    [Parameter(Mandatory = $true)][string]$DataRoot
  )
  # `Host\app` is the program folder; the shell's `resources\app` is two levels up from it, which is the gate's arithmetic.
  $installationDir = Join-Path $InstallRoot 'Host\app'
  $candidates = @(
    (Join-Path $DataRoot 'Configuration\installation.json'),
    (Join-Path $installationDir '..\..\resources\app\package.json')
  )
  foreach ($file in $candidates) {
    if (-not (Test-Path -LiteralPath $file)) { continue }
    $parsed = $null
    try { $parsed = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json } catch {
      throw ('this installation''s ' + $file + ' is not readable JSON, so the version it is at cannot be read: ' + $_.Exception.Message)
    }
    $version = [string]$parsed.version
    if ($version -notmatch '^\d+\.\d+\.\d+$') {
      throw ('this installation''s ' + $file + ' carries no version this product can read: "' + $version + '"')
    }
    return [pscustomobject]@{ version = $version; source = (Resolve-Path -LiteralPath $file).Path }
  }
  throw ('this installation records no version: neither ' + $candidates[0] + ' nor the shell''s package.json is there')
}
