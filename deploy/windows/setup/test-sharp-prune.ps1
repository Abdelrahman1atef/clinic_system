#Requires -Version 5.1
<#
.SYNOPSIS
  The sharp prune's own cases, including the one that must not fire: a payload with no sharp in it.

.DESCRIPTION
  079 (#566). `Invoke-SharpPrune` removes sharp's WebAssembly fallback from a payload and then proves the native path still holds. Two things about it
  are easy to get wrong and are the cases below:

    1. **It must do nothing when sharp is not in the payload.** The prune lands before the branch that adds sharp does, so on `master` there is no
       `node_modules\sharp`, no native package and nothing to prune. A guard that runs unconditionally fails that build for a package the payload
       never had, which is a worse outcome than the 8.85 MiB it was trying to save. **And only then** (#541): a server that declares sharp and a
       payload without it is the clinic whose first photo upload fails, so what the server declares decides, not what the folder happens to hold.
    2. **The check after the prune has to be able to fail.** A prune followed by a check that cannot fail is a comment. So the case where the
       payload's node cannot load sharp, and the cases where the DLLs or the addon are missing, each have to stop the build - and they are driven
       here with a stand-in executable and a temporary tree, not by reading the script.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory: no Node.js, no sharp, no network.
#>
param(
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

. (Join-Path $PSScriptRoot 'sharp-prune.ps1')

function Test-IsWindowsHost {
  $flag = Get-Variable -Name IsWindows -ValueOnly -ErrorAction SilentlyContinue
  if ($null -eq $flag) { return $true }   # Windows PowerShell 5.1 has no $IsWindows and only runs on Windows.
  return [bool]$flag
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) ('sharp-prune-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null

# A stand-in for the payload's node.exe: it prints what a working sharp would print, or fails with a chosen code, and nothing else.
function New-FakeNode {
  param([string]$Root, [int]$ExitCode = 0, [string]$Text = 'sharp 8.18.8')
  if (Test-IsWindowsHost) {
    $path = Join-Path $Root ('node-' + $ExitCode + '.cmd')
    $lines = @('@echo off')
    if ($Text -ne '') { $lines += ('echo ' + $Text) }
    $lines += ('exit /b ' + $ExitCode)
    Set-Content -LiteralPath $path -Value $lines -Encoding ASCII
  } else {
    $path = Join-Path $Root ('node-' + $ExitCode + '.sh')
    $lines = @('#!/bin/sh')
    if ($Text -ne '') { $lines += ('echo "' + $Text + '"') }
    $lines += ('exit ' + $ExitCode)
    Set-Content -LiteralPath $path -Value $lines -Encoding UTF8
    & chmod +x $path
  }
  return $path
}

# The payload's server folder, built to order. Every piece is optional so a case can leave exactly one of them out. `-Declared` names the section of the
# server's package.json that asks for sharp; without it the file is there, as it is in every payload, and asks for something else.
function New-Tree {
  param(
    [string]$Root,
    [string]$Declared = '',
    [switch]$Sharp,
    [switch]$Native,
    [switch]$Dlls,
    [switch]$Addon,
    [switch]$Wasm
  )
  $nodeModules = Join-Path $Root 'node_modules'
  New-Item -ItemType Directory -Path $nodeModules -Force | Out-Null
  $manifest = '{"name":"server","dependencies":{"express":"^5.0.0"}}'
  if ($Declared -ne '') { $manifest = '{"name":"server","' + $Declared + '":{"sharp":"^0.35.6"}}' }
  Set-Content -LiteralPath (Join-Path $Root 'package.json') -Value $manifest -Encoding UTF8
  if ($Sharp) {
    $dir = Join-Path $nodeModules 'sharp'
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $dir 'package.json') -Value '{"name":"sharp","version":"0.35.6"}' -Encoding UTF8
  }
  if ($Native) {
    $lib = Join-Path (Join-Path (Join-Path $nodeModules '@img') 'sharp-win32-x64') 'lib'
    New-Item -ItemType Directory -Path $lib -Force | Out-Null
    if ($Dlls) {
      Set-Content -LiteralPath (Join-Path $lib 'libvips-42.dll') -Value 'dll' -Encoding ASCII
      Set-Content -LiteralPath (Join-Path $lib 'libvips-cpp-8.18.8.dll') -Value 'dll' -Encoding ASCII
    }
    if ($Addon) {
      Set-Content -LiteralPath (Join-Path $lib 'sharp-win32-x64-0.35.6.node') -Value 'addon' -Encoding ASCII
    }
  }
  if ($Wasm) {
    $wasmLib = Join-Path (Join-Path (Join-Path $nodeModules '@img') 'sharp-wasm32') 'lib'
    New-Item -ItemType Directory -Path $wasmLib -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $wasmLib 'sharp.wasm') -Value ('x' * 4096) -Encoding ASCII
  }
  return $nodeModules
}

function Invoke-Prune {
  param([string]$NodeModules, [string]$NodeExe, [string]$WorkingDirectory = '')
  $outcome = @{ Threw = $false; Message = ''; Result = $null }
  try {
    $outcome.Result = Invoke-SharpPrune -NodeModules $NodeModules -NodeExe $NodeExe -WorkingDirectory $(if ($WorkingDirectory -eq '') { Split-Path -Parent $NodeModules } else { $WorkingDirectory })
  } catch {
    $outcome.Threw = $true
    $outcome.Message = $_.Exception.Message
  }
  return $outcome
}

try {
  $ok = New-FakeNode -Root $work -ExitCode 0
  $broken = New-FakeNode -Root $work -ExitCode 1 -Text 'Error: Cannot find module sharp'

  Write-Host 'a payload with no sharp in it'
  # The case that matters for the branch this lands on before #518 does: nothing to prune, nothing to check, and no failure.
  $noSharp = New-Tree -Root (Join-Path $work 'no-sharp')
  $outcome = Invoke-Prune -NodeModules $noSharp -NodeExe $broken
  Check 'does not throw' (-not $outcome.Threw) $outcome.Message
  Check 'reports that sharp is absent' ($outcome.Result.SharpPresent -eq $false) 'SharpPresent was not false'
  Check 'reports that nothing was pruned' ($outcome.Result.Pruned -eq $false) 'Pruned was not false'

  # #541: the same empty folder, on a server that declares sharp. The build used to say "sharp is not a dependency of this build" and go on.
  foreach ($section in @('dependencies', 'optionalDependencies')) {
    Write-Host ('a payload with no sharp in it, for a server that lists sharp in its ' + $section)
    $lost = New-Tree -Root (Join-Path $work ('lost-' + $section)) -Declared $section
    $outcome = Invoke-Prune -NodeModules $lost -NodeExe $ok
    Check 'stops the build' ($outcome.Threw) 'it did not throw'
    Check 'says the server declares it and the payload lacks it' ($outcome.Message -match 'declares sharp' -and $outcome.Message -match 'not in the payload') ('the message was: ' + $outcome.Message)
  }

  Write-Host 'a payload with no sharp in it, and no package.json to say whether it should be'
  $unknown = New-Tree -Root (Join-Path $work 'unknown')
  Remove-Item -LiteralPath (Join-Path (Split-Path -Parent $unknown) 'package.json') -Force
  $outcome = Invoke-Prune -NodeModules $unknown -NodeExe $ok
  Check 'stops the build rather than guessing' ($outcome.Threw) 'it did not throw'
  Check 'names the file it needed' ($outcome.Message -match 'package\.json') ('the message was: ' + $outcome.Message)

  Write-Host 'a payload with sharp, its native package and the fallback'
  $full = New-Tree -Root (Join-Path $work 'full') -Sharp -Native -Dlls -Addon -Wasm
  $outcome = Invoke-Prune -NodeModules $full -NodeExe $ok
  Check 'does not throw' (-not $outcome.Threw) $outcome.Message
  Check 'removes @img/sharp-wasm32' (-not (Test-Path -LiteralPath (Join-Path (Join-Path $full '@img') 'sharp-wasm32'))) 'the wasm directory is still there'
  $fullNativeLib = Join-Path (Join-Path (Join-Path $full '@img') 'sharp-win32-x64') 'lib'
  Check 'keeps the libvips DLL' (Test-Path -LiteralPath (Join-Path $fullNativeLib 'libvips-42.dll')) 'libvips-42.dll was removed'
  Check 'keeps the addon' ((@(Get-ChildItem -LiteralPath $fullNativeLib -Filter '*.node')).Count -eq 1) 'the addon was removed'
  Check 'reports the bytes it removed' ($outcome.Result.PrunedBytes -gt 0) ('PrunedBytes was ' + $outcome.Result.PrunedBytes)

  Write-Host 'the same payload a second time'
  # Idempotent: the fallback is already gone, and that is not a failure - a rebuild from a warm payload must not stop here.
  $outcome = Invoke-Prune -NodeModules $full -NodeExe $ok
  Check 'does not throw' (-not $outcome.Threw) $outcome.Message
  Check 'reports that it pruned nothing' ($outcome.Result.Pruned -eq $false) 'Pruned was true on the second run'

  Write-Host 'a payload whose node cannot load sharp'
  # The check is not decorative: with the fallback gone, a node that cannot load sharp stops the build.
  $noLoad = New-Tree -Root (Join-Path $work 'no-load') -Sharp -Native -Dlls -Addon -Wasm
  $outcome = Invoke-Prune -NodeModules $noLoad -NodeExe $broken
  Check 'stops the build' ($outcome.Threw) 'it did not throw'
  Check 'says what failed' ($outcome.Message -match 'could not load sharp') ('the message was: ' + $outcome.Message)

  Write-Host 'a payload with sharp but no libvips DLL'
  $noDll = New-Tree -Root (Join-Path $work 'no-dll') -Sharp -Native -Addon -Wasm
  $outcome = Invoke-Prune -NodeModules $noDll -NodeExe $ok
  Check 'stops the build' ($outcome.Threw) 'it did not throw'
  Check 'names the DLL' ($outcome.Message -match 'libvips') ('the message was: ' + $outcome.Message)

  Write-Host 'a payload with sharp but no addon'
  $noAddon = New-Tree -Root (Join-Path $work 'no-addon') -Sharp -Native -Dlls -Wasm
  $outcome = Invoke-Prune -NodeModules $noAddon -NodeExe $ok
  Check 'stops the build' ($outcome.Threw) 'it did not throw'
  Check 'names the addon' ($outcome.Message -match 'addon') ('the message was: ' + $outcome.Message)

  Write-Host 'a payload with sharp but no Windows binary package'
  $noNative = New-Tree -Root (Join-Path $work 'no-native') -Sharp -Wasm
  $outcome = Invoke-Prune -NodeModules $noNative -NodeExe $ok
  Check 'stops the build' ($outcome.Threw) 'it did not throw'
  Check 'names the package' ($outcome.Message -match 'sharp-win32-x64') ('the message was: ' + $outcome.Message)
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Write-Host ''
  Write-Host ($script:failures.ToString() + ' case(s) failed')
  exit 1
}
Write-Host ''
Write-Host 'every case holds'
exit 0
