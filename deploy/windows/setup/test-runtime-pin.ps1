#Requires -Version 5.1
<#
.SYNOPSIS
  The runtime pin's own cases, including the one the issue says an implementation must fail.

.DESCRIPTION
  079 (#497). The payload carries the `node.exe` a clinic's services execute, and until this pin existed nothing recorded it: the build copied whatever
  was on the PATH, printed the version, and stored nothing. A qualified runtime version was therefore qualified against nothing reproducible.

  These cases hold the three things the pin is for:

    1. the digest is checked, and a wrong one stops the build with both digests in the sentence;
    2. the version is checked against the same file, and a file that reports something else stops it too;
    3. **the acceptance test the issue names**: a payload whose record says one version and whose executable says another must fail. A check that compares
       the build's record with the build's own record can never disagree, and that is the easy way to implement this badly - so the disagreement is
       driven here with two values, not with two reads of one file.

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

. (Join-Path $PSScriptRoot 'runtime-pin.ps1')

$work = Join-Path ([System.IO.Path]::GetTempPath()) ('runtime-pin-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null

try {
  # A file whose digest is known, so the digest case does not depend on a download.
  $file = Join-Path $work 'node.exe'
  [System.IO.File]::WriteAllBytes($file, [System.Text.Encoding]::ASCII.GetBytes('not really node'))
  $digest = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()

  Say 'the digest is checked'
  $answer = Assert-NodeExe -Path $file -ExpectedSha256 $digest -ExpectedVersion 'v24.24.0' -ReportedVersion 'v24.24.0'
  Check 'the pinned digest and version pass' ($answer.sha256 -eq $digest) ('answered ' + $answer.sha256)
  $refused = $false
  $message = ''
  try { Assert-NodeExe -Path $file -ExpectedSha256 ('0' * 64) -ExpectedVersion 'v24.24.0' -ReportedVersion 'v24.24.0' | Out-Null } catch { $refused = $true; $message = $_.Exception.Message }
  Check 'a wrong digest is refused' $refused 'a wrong digest was accepted'
  Check 'and the sentence names both digests' ($message -match $digest -and $message -match ('0' * 64)) ('it said: ' + $message)
  Check 'and says not to ship it' ($message -match 'do not ship') ('it said: ' + $message)

  Say 'the version is checked against the same file'
  $refused = $false
  $message = ''
  try { Assert-NodeExe -Path $file -ExpectedSha256 $digest -ExpectedVersion 'v24.24.0' -ReportedVersion 'v24.12.0' | Out-Null } catch { $refused = $true; $message = $_.Exception.Message }
  Check 'the right bytes reporting another version are refused' $refused 'a version mismatch was accepted'
  Check 'and the sentence names both versions' ($message -match 'v24.12.0' -and $message -match 'v24.24.0') ('it said: ' + $message)

  Say 'the acceptance test: a record that says one version and an executable that says another'
  $refused = $false
  $message = ''
  try { Assert-InstalledNodeMatchesRecord -InstalledVersion 'v24.12.0' -RecordedVersion 'v24.24.0' -InstalledPath 'C:\Program Files\Kelan Care Server\Host\node\node.exe' | Out-Null } catch { $refused = $true; $message = $_.Exception.Message }
  Check 'the disagreement fails' $refused 'a runtime that differs from the record was accepted'
  Check 'and the sentence names both, and where' ($message -match 'v24.12.0' -and $message -match 'v24.24.0' -and $message -match 'node\\node.exe') ('it said: ' + $message)
  $same = Assert-InstalledNodeMatchesRecord -InstalledVersion ' v24.24.0 ' -RecordedVersion 'v24.24.0'
  Check 'agreement passes, and whitespace is not a difference' ($same -eq 'v24.24.0') ('answered ' + $same)

  Say 'the payload record is read, and a record with no digest is refused rather than trusted'
  $manifest = Join-Path $work 'manifest.json'
  [System.IO.File]::WriteAllText($manifest, '{"node":"v24.24.0","nodeSha256":"' + $digest + '"}', (New-Object System.Text.UTF8Encoding($false)))
  $record = Read-PayloadNodeRecord -ManifestPath $manifest
  Check 'the version and digest are read' ($record.version -eq 'v24.24.0' -and $record.sha256 -eq $digest) ('read ' + $record.version + ' / ' + $record.sha256)
  [System.IO.File]::WriteAllText($manifest, '{"node":"v24.24.0"}', (New-Object System.Text.UTF8Encoding($false)))
  $refused = $false
  $message = ''
  try { Read-PayloadNodeRecord -ManifestPath $manifest | Out-Null } catch { $refused = $true; $message = $_.Exception.Message }
  Check 'a payload built before the pin is refused, and says why' ($refused -and $message -match '#497') ('it said: ' + $message)

  Say 'the pin and .nvmrc name the same runtime'
  # `.nvmrc` writes `24.24.0` and node reports `v24.24.0`; the difference is the letter, not the runtime.
  $nvmrc = (Get-Content -LiteralPath (Join-Path $RepoRoot '.nvmrc') -Raw).Trim().TrimStart('v')
  $pinned = (Get-NodeExeVersion).Trim().TrimStart('v')
  Check '.nvmrc names the exact version the pin names' ($nvmrc -eq $pinned) ('.nvmrc says ' + $nvmrc + ', the pin says ' + $pinned)
  Check 'the pin is a sha256, not a placeholder' ((Get-NodeExePin) -match '^[0-9a-f]{64}$') ('it is ' + (Get-NodeExePin))

  Say 'every file the installation reaches for beside itself is in the payload'
  # The first payload built with this pin did not stage `runtime-pin.ps1`, and the installation died on a machine with nothing on it at
  # `D:\payload\runtime-pin.ps1 is not recognized` - the check was in the repo and absent from the thing a clinic runs. The installation reads those files
  # from its own folder, so the folder the build assembles is the folder this must hold for. Read as text, because the alternative is building a 700 MB
  # payload to find out.
  # Every statement in `install-host.ps1` that mentions `$PSScriptRoot`, and every file name that statement contains - however the path is spelled.
  # The first version of this case matched `Join-Path $PSScriptRoot 'x'` with single quotes only, which meant `Join-Path $PSScriptRoot "x"` and
  # `& "$PSScriptRoot\x.ps1"` were invisible to it: the next sibling someone adds is only caught if they happen to write it the way the one before was.
  # A guard that holds for the current spelling and not for the next one is the defect it was written to catch.
  $installHost = [System.IO.File]::ReadAllLines((Join-Path $PSScriptRoot 'install-host.ps1'))
  $buildScript = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'build-payload.ps1'))
  $named = New-Object 'System.Collections.Generic.List[string]'
  for ($i = 0; $i -lt $installHost.Count; $i++) {
    if ($installHost[$i] -notmatch '\$PSScriptRoot') { continue }
    # One statement, not one line: a `Join-Path` wrapped with a trailing backtick still names the file on the following line.
    $statement = $installHost[$i]
    while ($statement -match '`\s*$' -and ($i + 1) -lt $installHost.Count) {
      $i = $i + 1
      $statement = $statement + ' ' + $installHost[$i]
    }
    # A quoted bare name (`Join-Path ... 'x.ps1'`) and a path segment (`"$PSScriptRoot\x.ps1"`), because a file is named both ways in this tree.
    $patterns = @(
      '[''"]([^''"\\/]+\.[A-Za-z0-9]+)[''"]',
      '[\\/]([^\\/\s"'']+\.[A-Za-z0-9]+)'
    )
    foreach ($pattern in $patterns) {
      foreach ($m in [regex]::Matches($statement, $pattern)) {
        if (-not $named.Contains($m.Groups[1].Value)) { $named.Add($m.Groups[1].Value) }
      }
    }
  }
  $siblings = @($named | Sort-Object -Unique)
  Check 'the scan finds the file the installation reads from beside itself' ($siblings -contains 'runtime-pin.ps1') ('the scan found: ' + ($siblings -join ', ') + ' - and it has to find runtime-pin.ps1, or this case is holding nothing')
  foreach ($sibling in $siblings) {
    # Either quote on the staged name, for the same reason as above: a correctly staged file written with double quotes is not a missing one.
    $staged = $buildScript -match ("Copy-Item[^\r\n]*['`"]" + [regex]::Escape($sibling) + "['`"][^\r\n]*\`$payload")
    Check ($sibling + ' is staged into the payload') $staged ('build-payload.ps1 copies nothing named ' + $sibling + ' into the payload, so the installation that dot-sources it cannot run')
  }
}
finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Say ''
  Say ('the runtime pin: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the runtime pin: every case holds'
exit 0
