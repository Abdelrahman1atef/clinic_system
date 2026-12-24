#Requires -Version 5.1
<#
.SYNOPSIS
  Drops sharp's WebAssembly fallback from a payload, and proves the native path still holds.

.DESCRIPTION
  079 (#566). sharp ships one optional package per platform, and `@img/sharp-wasm32`, its fallback for runtimes that provide multi-threaded Wasm
  through Workers (sharp's install page, section "WebAssembly"). The wasm package declares no `os` and no `cpu`, in its own package.json or in the
  lockfile entry, so npm treats it as compatible everywhere and installs it into a Windows payload - where the native prebuilt binary is what loads
  and the wasm is never read. On the tree measured for #518 it is 8.85 MiB of a 29.13 MiB increase.

  What makes removing it safe is the check that runs after it, not the reasoning before it: the libvips DLLs and the addon are still in the payload,
  `@img/sharp-wasm32` is gone, and the payload's own node.exe loads sharp with the fallback absent. Any of those false stops the build.

  The whole function is conditional on `node_modules\sharp`. A branch whose server does not depend on sharp has no fallback to prune and no native
  binary to check, and a build that failed there would be failing over a package the payload never had. When sharp is absent it says so in the build
  log rather than passing in silence.

  Whether the server depends on it is read from the payload's own `package.json`, not from the folder being absent (#541). A server that declares sharp
  and a payload that does not hold it is not the case above: it is the build that ships and fails at a clinic's first photo, so it stops here.

  Paths are built with Join-Path one segment at a time, so the same file works on Windows and on a POSIX host - the test in `test-sharp-prune.ps1`
  runs on both, and a path with a backslash in it would make that test prove something other than what Windows does.
#>
function Invoke-SharpPrune {
  param(
    [Parameter(Mandatory = $true)][string]$NodeModules,
    [Parameter(Mandatory = $true)][string]$NodeExe,
    [Parameter(Mandatory = $true)][string]$WorkingDirectory
  )

  $sharpDir = Join-Path $NodeModules 'sharp'
  if (-not (Test-Path -LiteralPath $sharpDir)) {
    # Read with `-ErrorAction Stop`: a payload whose package.json cannot be read cannot answer the question, and "no" would be a guess.
    $manifestPath = Join-Path $WorkingDirectory 'package.json'
    $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json
    foreach ($section in @('dependencies', 'optionalDependencies')) {
      $listed = $manifest.PSObject.Properties[$section]
      if ($null -ne $listed -and $null -ne $listed.Value.PSObject.Properties['sharp']) {
        throw ('the server declares sharp in ' + $section + ' (' + $manifestPath + ') and it is not in the payload: ' + $sharpDir)
      }
    }
    Write-Host '    - sharp is not a dependency of this build: no WebAssembly fallback to prune, and no native binary to check'
    return [pscustomobject]@{ SharpPresent = $false; Pruned = $false; PrunedBytes = 0 }
  }

  $imgDir = Join-Path $NodeModules '@img'
  $nativeDir = Join-Path $imgDir 'sharp-win32-x64'
  $wasmDir = Join-Path $imgDir 'sharp-wasm32'

  $pruned = $false
  $prunedBytes = 0
  if (Test-Path -LiteralPath $wasmDir) {
    $prunedBytes = [int64]((Get-ChildItem -LiteralPath $wasmDir -Recurse -File -ErrorAction SilentlyContinue |
      Measure-Object -Property Length -Sum).Sum)
    Remove-Item -LiteralPath $wasmDir -Recurse -Force
    $pruned = $true
    Write-Host ('    - @img/sharp-wasm32 removed (' + [math]::Round($prunedBytes / 1MB) + ' MB): sharp''s WebAssembly fallback, which a Windows payload never loads')
  }
  if (Test-Path -LiteralPath $wasmDir) {
    throw ('@img/sharp-wasm32 is still in the payload after the prune: ' + $wasmDir)
  }

  # The native path, checked after the prune rather than assumed: an npm or sharp upgrade that moved the binaries has to fail this build, not ship.
  if (-not (Test-Path -LiteralPath $nativeDir)) {
    throw ('sharp is in the payload but its Windows binary package is not: ' + $nativeDir)
  }
  $nativeLib = Join-Path $nativeDir 'lib'
  if (-not (Test-Path -LiteralPath $nativeLib)) {
    throw ('the Windows sharp package carries no lib directory: ' + $nativeLib)
  }
  $dlls = @(Get-ChildItem -LiteralPath $nativeLib -File -Filter 'libvips*.dll' -ErrorAction SilentlyContinue)
  if ($dlls.Count -eq 0) {
    throw ('the Windows sharp package carries no libvips DLL: ' + $nativeLib)
  }
  $addons = @(Get-ChildItem -LiteralPath $nativeLib -File -Filter '*.node' -ErrorAction SilentlyContinue)
  if ($addons.Count -eq 0) {
    throw ('the Windows sharp package carries no addon: ' + $nativeLib)
  }
  Write-Host ('    - native sharp kept: ' + (($dlls.Name) -join ', ') + ', ' + (($addons.Name) -join ', '))

  # And the payload's own node has to load it. `require('sharp')` with the fallback gone is the claim; a build that never ran it would be asserting
  # it. Node resolves from the working directory, so the check runs where the services run.
  $nativePreference = Get-Variable -Name PSNativeCommandUseErrorActionPreference -ValueOnly -ErrorAction SilentlyContinue
  $code = -1
  $output = ''
  try {
    if ($null -ne $nativePreference) { $PSNativeCommandUseErrorActionPreference = $false }
    Push-Location -LiteralPath $WorkingDirectory
    try {
      $output = ((& $NodeExe -e "const s = require('sharp'); console.log('sharp ' + s.versions.vips)" 2>&1 |
        ForEach-Object { [string]$_ }) -join ' ')
      $code = $LASTEXITCODE
    } finally {
      Pop-Location
    }
  } finally {
    if ($null -ne $nativePreference) { $PSNativeCommandUseErrorActionPreference = $nativePreference }
  }
  if ($code -ne 0) {
    throw ('the payload''s node could not load sharp once @img/sharp-wasm32 was gone (exit ' + $code + '): ' + $output)
  }
  Write-Host ('    - the payload''s node loads sharp without the fallback: ' + $output)

  return [pscustomobject]@{ SharpPresent = $true; Pruned = $pruned; PrunedBytes = $prunedBytes }
}
