#Requires -Version 5.1
<#
.SYNOPSIS
  The pinned-archive check: right bytes pass, wrong bytes stop the build with a sentence a person can act on.

.DESCRIPTION
  079 (#419). The PostgreSQL binaries are the one artefact we ship to clinics that we did not build ourselves, and until this change the build checked
  only that the file was larger than 100 MB. A wrong pin stops every Windows build, so the failing path is the one that has to be watched going red once
  rather than assumed - that is what this file is for. `Assert-ArchiveDigest` is taken out of `build-payload.ps1` by its AST, so what is exercised is the
  build's own function.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory.
#>
param(
  [string]$Builder = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Builder -eq '') { $Builder = Join-Path $PSScriptRoot 'build-payload.ps1' }

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Builder, [ref]$tokens, [ref]$parseErrors)
if ($null -ne $parseErrors -and $parseErrors.Count -gt 0) {
  Say ('build-payload.ps1 does not parse: ' + $parseErrors[0].Message)
  exit 1
}
$found = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-ArchiveDigest' }, $true)
if ($found.Count -ne 1) {
  Say ('expected exactly one Assert-ArchiveDigest in build-payload.ps1, found ' + $found.Count)
  exit 1
}
Invoke-Expression $found[0].Extent.Text

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('archive-digest-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch -Force | Out-Null
try {
  $file = Join-Path $scratch 'archive.zip'
  [System.IO.File]::WriteAllBytes($file, [System.Text.Encoding]::UTF8.GetBytes("the bytes of an archive`n"))
  $good = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLower()
  $bad = ('0' * 64)

  $threw = $false
  try { Assert-ArchiveDigest -Path $file -Expected $good -What 'the PostgreSQL archive' } catch { $threw = $true }
  Check 'the right bytes pass' (-not $threw) 'the check threw on the file it was given'

  $threw = $false
  $message = ''
  try { Assert-ArchiveDigest -Path $file -Expected $bad -What 'the PostgreSQL archive' } catch { $threw = $true; $message = $_.Exception.Message }
  Check 'the wrong bytes stop the build' $threw 'the check passed a file that does not match the pin'
  Check 'and the sentence names the digest it found' ($message -like ('*' + $good + '*')) ('said: ' + $message)
  Check 'and the digest it expected' ($message -like ('*' + $bad + '*')) ('said: ' + $message)
  Check 'and says not to unpack it' ($message -like '*do not unpack it*') ('said: ' + $message)
} finally {
  Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

Say ''
if ($script:failures -gt 0) { Say ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Say 'a pinned archive is checked, and a mismatch stops the build with both hashes in the sentence'
exit 0
