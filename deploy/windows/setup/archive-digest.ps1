#Requires -Version 5.1
<#
.SYNOPSIS
  The PostgreSQL archive this repo pins, and the one check that every build loads.

.DESCRIPTION
  079 (#419). The database binaries are the one artefact we ship to clinics that we did not build ourselves. The build used to check only that the file
  was larger than 100 MB, which passes for a truncated download, a different version, and for whatever a host decides to serve instead.

  This file is the single copy: one digest, one comparison, one sentence. `deploy\windows\setup\build-payload.ps1` and the four Windows workflows that
  fetch the archive all dot-source it and call `Assert-ArchiveDigest`. A copy in each of them would be five copies that can drift, and the drift is
  invisible - each copy would still pass its own comparison.

  What the pin buys: the same bytes as the day it was pinned. It does not establish that the vendor's release was sound; that is the signing question
  in #419.

  The value was taken by downloading the archive from the vendor's own URL and hashing it, with its size compared against the host's `content-length`
  (both 324,093,756, so the file is complete). EDB does not publish a digest for the portable binaries zip, so this is pinned to the artefact the
  builds have been shipping, cross-checked for completeness, not against a vendor-published digest.

.EXAMPLE
  . .\deploy\windows\setup\archive-digest.ps1
  $digest = Assert-ArchiveDigest -Path $zip -Expected (Get-PostgresZipPin) -What 'the PostgreSQL archive'
#>

# 079 (#419): the values are functions, not variables. This file is dot-sourced, and a dot-sourced script runs in the caller's scope - so a
# top-level `$PostgresZipSha256 = ...` here would overwrite the `-PostgresZipSha256` a caller passed, and the override that `native-stack.ps1`
# documents for a clinic operator ("pass -PostgresZipSha256 <the digest you have>") would change nothing. Functions cannot do that.
function Get-PostgresZipPin { return '3761aee1252a2083679020b5dc79c75df2d567eea708a2cbb9f6ff5402e27101' }
function Get-PostgresZipUrl { return 'https://get.enterprisedb.com/postgresql/postgresql-16.11-1-windows-x64-binaries.zip' }

function Assert-ArchiveDigest {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Expected,
    [string]$What = 'the archive'
  )
  $digest = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($digest -ne $Expected.ToLowerInvariant()) {
    throw ($What + ' is not the release this build pins: sha256 ' + $digest + ' at ' + $Path + ', expected ' + $Expected + '. A truncated download, a different version, or a host serving something else - do not unpack it.')
  }
  # Returned so the caller logs the digest it actually found, not the one it hoped for.
  return $digest
}
