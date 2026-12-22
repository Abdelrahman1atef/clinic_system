#Requires -Version 5.1
<#
.SYNOPSIS
  The pinned-archive check: right bytes pass, wrong bytes stop the build, and no workflow carries a copy that can drift.

.DESCRIPTION
  079 (#419). The PostgreSQL binaries are the one artefact we ship to clinics that we did not build ourselves, and until this change the build checked
  only that the file was larger than 100 MB. Two things are asserted here, because two things can go wrong:

    1. the check itself discriminates - the right bytes pass, the wrong bytes stop the build with a sentence naming both hashes. `Assert-ArchiveDigest`
       is loaded from `archive-digest.ps1`, the file the payload build and the four Windows workflows load, so what is driven is the real check;
    2. the four workflows and `build-payload.ps1` do not carry a copy of it. Five copies of a digest and a sentence is five things that can drift, and
       each copy would still pass its own comparison - so a copy is read here and goes red.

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

$shared = Join-Path $PSScriptRoot 'archive-digest.ps1'

# 3 - loading the shared file must not overwrite a value the caller passed. It is dot-sourced, and a dot-sourced script runs in the caller's scope,
# so a top-level `$PostgresZipSha256 = ...` in it would silently replace the `-PostgresZipSha256` a caller gave - which is exactly what happened in
# the first version of this change: `native-stack.ps1` tells a clinic operator to "pass -PostgresZipSha256 <the digest you have>", and passing it
# would have changed nothing while `native-stack.ps1`'s own `if ($PostgresZipSha256 -eq '')` fallback was already dead.
$passed = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
$PostgresZipSha256 = $passed
. $shared
Check 'a value the caller passed survives loading the shared file' ($PostgresZipSha256 -eq $passed) ('it became ' + $PostgresZipSha256 + ', the caller passed ' + $passed)

$tokens = $null
$errors = $null
$sharedAst = [System.Management.Automation.Language.Parser]::ParseFile($shared, [ref]$tokens, [ref]$errors)
if ($null -ne $errors -and $errors.Count -gt 0) {
  Check 'archive-digest.ps1 parses' $false $errors[0].Message
}
$topLevelAssignments = @($sharedAst.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.AssignmentStatementAst] })
Check 'the shared file assigns nothing at its top level, so it cannot clobber a caller' ($topLevelAssignments.Count -eq 0) ('it assigns: ' + (($topLevelAssignments | ForEach-Object { $_.Extent.Text }) -join ' | '))

$pinned = Get-PostgresZipPin
Check 'the shared file pins a sha256' ($pinned -match '^[0-9a-f]{64}$') ('archive-digest.ps1 pins: ' + $pinned)
Check 'and it pins an https url for the archive' ((Get-PostgresZipUrl) -match '^https://\S+\.zip$') ('the url is: ' + (Get-PostgresZipUrl))

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('archive-digest-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch -Force | Out-Null
try {
  $file = Join-Path $scratch 'archive.zip'
  [System.IO.File]::WriteAllBytes($file, [System.Text.Encoding]::UTF8.GetBytes("the bytes of an archive`n"))
  $good = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
  $bad = ('0' * 64)

  $threw = $false
  $returned = ''
  try { $returned = Assert-ArchiveDigest -Path $file -Expected $good -What 'the PostgreSQL archive' } catch { $threw = $true }
  Check 'the right bytes pass' (-not $threw) 'the check threw on the file it was given'
  Check 'and it returns the digest it found, for the log line' ($returned -eq $good) ('returned: ' + $returned)

  $threw = $false
  $message = ''
  try { Assert-ArchiveDigest -Path $file -Expected $bad -What 'the PostgreSQL archive' } catch { $threw = $true; $message = $_.Exception.Message }
  Check 'the wrong bytes stop the build' $threw 'the check passed a file that does not match the pin'
  Check 'and the sentence names the digest it found' ($message -like ('*' + $good + '*')) ('said: ' + $message)
  Check 'and the digest it expected' ($message -like ('*' + $bad + '*')) ('said: ' + $message)
  Check 'and says not to unpack it' ($message -like '*do not unpack it*') ('said: ' + $message)
  Check 'and names the archive it was checking' ($message -like '*the PostgreSQL archive*') ('said: ' + $message)
} finally {
  Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

# 2 - no second copy. A workflow that computes the digest itself is a copy that can drift, and its own comparison would still pass.
$consumers = @(
  'deploy\windows\setup\build-payload.ps1',
  'deploy\windows\native\native-stack.ps1',
  '.github\workflows\windows-installer.yml',
  '.github\workflows\windows-native.yml',
  '.github\workflows\windows-setup.yml',
  '.github\workflows\windows-recovery.yml'
)
foreach ($relative in $consumers) {
  # The list is written with Windows separators because that is where this runs; splitting on both means the same file can be checked from any box.
  $path = Join-Path $RepoRoot ($relative -replace '[\\/]', [System.IO.Path]::DirectorySeparatorChar)
  if (-not (Test-Path -LiteralPath $path)) { Check ($relative + ' exists') $false 'not found'; continue }
  $text = Get-Content -LiteralPath $path -Raw
  # The dot-source, not the filename: `archive-digest.ps1` is named in a comment above it in every consumer, so matching the word would pass with the
  # load deleted - and the load is the line whose absence makes the file inert.
  Check ($relative + ' loads the shared check') ($text -match '(?m)^\s*\.\s+\(Join-Path') 'it does not dot-source archive-digest.ps1'
  # The PostgreSQL pin itself, not any digest: `build-payload.ps1` legitimately pins the portable Git archive too, and that value is a different
  # decision with its own check. What must not be copied is this number.
  Check ($relative + ' carries no copy of the pinned digest') (-not ($text -match $pinned)) 'the pinned digest is written into this file; it lives in archive-digest.ps1 only'
  if ($relative -like '*.ps1' -and $relative -notlike '*build-payload.ps1') {
    Check ($relative + ' keeps its own install-time advice') ($text -match 'pass -PostgresZipSha256') 'the clinic-side message no longer tells a person what to do with a different archive'
  }
  if ($relative -like '*.yml') {
    Check ($relative + ' does not hash the archive itself') (-not ($text -match 'Get-FileHash[^\r\n]*\$zip')) 'it computes the archive digest inline instead of calling Assert-ArchiveDigest'
    Check ($relative + ' calls Assert-ArchiveDigest') ($text -match 'Assert-ArchiveDigest\s+-Path\s+\$zip') 'it loads the file but never checks the archive'
  }
}

Say ''
if ($script:failures -gt 0) { Say ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Say 'the pinned archive is checked by one check, a mismatch stops the build, and no workflow carries a copy'
exit 0
