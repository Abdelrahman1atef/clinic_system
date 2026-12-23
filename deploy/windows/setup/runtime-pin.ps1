#Requires -Version 5.1
<#
.SYNOPSIS
  The Node runtime this repo ships, pinned by digest and by version, and the checks that hold it.

.DESCRIPTION
  079 (#497). The payload carries a `node.exe` copied from whatever the build machine had on its PATH - `actions/setup-node` resolving `.nvmrc`'s major,
  which is a major and nothing more - and nothing pinned or recorded it. Every other binary in the payload (the PostgreSQL archive, portable Git, Caddy,
  age, rclone, WinSW) is pinned by SHA-256 and checked when the payload is assembled. The runtime a clinic's services execute was the one file that was
  not.

  That made WP-03's exit condition unfalsifiable: "the runtime version T062 qualifies is the version a build carries" could not be checked, because
  nothing recorded what a build carried. Run `51311453499` carried v24.24.0; the only measured client machine ran 24.12.0, and nothing would have
  noticed if it had been something else again.

  Two checks, because a digest alone is not enough and a version alone is not enough:

    - `Assert-NodeExe` - the file the build is about to ship has the pinned digest **and** reports the pinned version. The digest is the bytes; the
      version is what a person reads in a log, and the two can disagree only if the pin is wrong, which is worth catching at build time;
    - `Assert-InstalledNodeMatchesRecord` - the runtime a clinic's machine actually runs matches what the payload's `manifest.json` recorded. This is the
      check whose acceptance test the issue names: a payload whose record says one version and whose executable says another must fail, or the check is
      comparing the build's record with the build's record and can never disagree.

  What the pin buys: the same bytes as the day they were pinned. It does not establish that the vendor's release was sound - that is the signing
  question, and it is not answered here.

  The digest is the vendor's own: `node.exe` from `https://nodejs.org/dist/v24.24.0/win-x64/node.exe`, hashed here and compared against the release's
  `SHASUMS256.txt`, which names the same value (`48d18928...cb38e`). `.nvmrc` names that exact version, so the executable `actions/setup-node` puts on the
  PATH is the file this pin names rather than whatever patch the runner had that day. When the runtime moves, `.nvmrc` and this file move in the same
  pull request - a digest changed on its own is a runtime nobody qualified.

.EXAMPLE
  . .\deploy\windows\setup\runtime-pin.ps1
  $node = Assert-NodeExe -Path (Join-Path $payload 'node\node.exe') -ExpectedSha256 (Get-NodeExePin) -ExpectedVersion (Get-NodeExeVersion)
#>

# Functions, not variables: this file is dot-sourced, and a dot-sourced script runs in the caller's scope - a top-level `$NodeExePin` here would
# overwrite a caller's variable of the same name.
function Get-NodeExePin { return '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e' }
function Get-NodeExeVersion { return 'v24.24.0' }

<#
  The digest and the version, together, on the file about to be shipped. `-ReportedVersion` exists so the comparison itself can be driven by a case
  without an executable that lies; when it is empty the file is asked for its version.
#>
function Assert-NodeExe {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$ExpectedSha256,
    [Parameter(Mandatory = $true)][string]$ExpectedVersion,
    [string]$ReportedVersion = ''
  )
  if (-not (Test-Path -LiteralPath $Path)) { throw ('the runtime this payload pins is not there: ' + $Path) }
  $digest = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($digest -ne $ExpectedSha256.ToLowerInvariant()) {
    throw ('the runtime is not the release this build pins: sha256 ' + $digest + ' at ' + $Path + ', expected ' + $ExpectedSha256 + '. A different Node, a truncated copy, or a build machine whose PATH changed - do not ship it.')
  }
  $version = $ReportedVersion
  if ($version -eq '') { $version = [string](& $Path --version 2>&1 | Select-Object -First 1) }
  $version = $version.Trim()
  if ($version -ne $ExpectedVersion) {
    throw ('the runtime at ' + $Path + ' reports ' + $version + ', and this build pins ' + $ExpectedVersion + '. The digest matched, so the pin and the file disagree about what the file is.')
  }
  return [pscustomobject]@{ path = $Path; sha256 = $digest; version = $version }
}

<#
  What a clinic's machine runs, against what the payload said it carried. Two values, compared, and a failure that names both - this is the check the
  issue's acceptance test is for. Nothing here reads the executable twice: the caller passes what it observed, so a case can pass a disagreement.
#>
function Assert-InstalledNodeMatchesRecord {
  param(
    [Parameter(Mandatory = $true)][string]$InstalledVersion,
    [Parameter(Mandatory = $true)][string]$RecordedVersion,
    [string]$InstalledPath = ''
  )
  $installed = $InstalledVersion.Trim()
  $recorded = $RecordedVersion.Trim()
  if ($installed -ne $recorded) {
    $where = ''
    if ($InstalledPath -ne '') { $where = ' at ' + $InstalledPath }
    throw ('this installation runs Node ' + $installed + $where + ', and the payload it was installed from recorded ' + $recorded + '. A runtime that differs from the one the build shipped is not the runtime that was qualified.')
  }
  return $installed
}

<#
  Reads the payload's own record - `manifest.json`, written by `build-payload.ps1` - and answers the version and digest it names. A record with no
  `nodeSha256` is a payload built before this pin existed: said plainly rather than treated as a match.
#>
function Read-PayloadNodeRecord {
  param([Parameter(Mandatory = $true)][string]$ManifestPath)
  if (-not (Test-Path -LiteralPath $ManifestPath)) { throw ('the payload carries no manifest: ' + $ManifestPath + ' is not there, so what it shipped is not recorded.') }
  $manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
  $version = ''
  if ($manifest.PSObject.Properties.Name -contains 'node') { $version = [string]$manifest.node }
  $digest = ''
  if ($manifest.PSObject.Properties.Name -contains 'nodeSha256') { $digest = [string]$manifest.nodeSha256 }
  if ($version -eq '') { throw ('the payload manifest at ' + $ManifestPath + ' records no Node version.') }
  if ($digest -eq '') { throw ('the payload manifest at ' + $ManifestPath + ' records no Node digest: it was built before the runtime was pinned (#497), so what it shipped cannot be checked.') }
  return [pscustomobject]@{ version = $version; sha256 = $digest }
}
