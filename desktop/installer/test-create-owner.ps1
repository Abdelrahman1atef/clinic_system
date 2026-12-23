#Requires -Version 5.1
<#
.SYNOPSIS
  A seeding failure reaches the setup's result file: the clinic is created, the price list is not, and the file says so.

.DESCRIPTION
  #527. `bootstrap.js` now seeds the branch's price list, and a seeding failure deliberately does not fail the install - the clinic and its Owner exist
  either way, and a bootstrap that cannot roll back should not start failing late. That decision only holds if somebody can see it, and on a silent
  install (`/S`) nobody sees anything: `installer.nsh` prints its own success line and the child's output goes to a detail view no one opens. So
  `create-owner.ps1` reads `servicesError` out of the report the CLI wrote and leaves one line in `%TEMP%\kelancare-price-list.txt`, which the installer
  appends to `kelancare-setup-result.txt` - the file a clinic sends us.

  These cases drive the shipped `create-owner.ps1` against a stub runtime, so what is proved is the script the installer runs rather than a copy:

    1. a report carrying `servicesError` exits 0 (a warning, not an abort) and the result file names the failure and `seed-services.js`;
    2. the same line reaches `kelancare-price-list.txt`, which is the file the installer reads, in the encoding it reads it with;
    3. a successful seed is reported as numbers, not as a warning - the negative case, without which case 1 would pass on a script that always warns;
    4. a report that says nothing about the price list writes no file at all, so an older CLI cannot make the setup claim a failure that did not happen.

  A harness that dies on the first thing it finds reports nothing, which is the failure this file exists to catch in the installer. So every case is
  guarded, and a case that throws is a failed case with its reason rather than the end of the run: the summary at the bottom always prints.

  Exits 0 when every case holds, 1 otherwise. Needs a temporary directory and a way to run a child process; nothing else.
#>
param(
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$script = Join-Path $RepoRoot 'desktop\installer\create-owner.ps1'
if (-not (Test-Path -LiteralPath $script)) { Write-Host ('FAIL  the script under test is not there: ' + $script); exit 1 }

$work = Join-Path ([System.IO.Path]::GetTempPath()) ('clinic-price-list-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null

# `create-owner.ps1` writes its line to `$env:TEMP`, which Windows always sets and a machine that is not Windows does not. Set for the child processes
# rather than assumed, so the same cases run where the product runs and where it is only being checked.
if (-not $env:TEMP) { $env:TEMP = [System.IO.Path]::GetTempPath() }

# Windows PowerShell 5.1 on a Windows runner, `pwsh` where that is the only one installed. The child has to be a separate process: `create-owner.ps1`
# ends with `exit`, which would end this file too.
$shell = Get-Command powershell -ErrorAction SilentlyContinue
if ($null -eq $shell) { $shell = Get-Command pwsh -ErrorAction SilentlyContinue }
if ($null -eq $shell) { Write-Host 'FAIL  no PowerShell to run the script under'; exit 1 }

$values = Join-Path $work 'clinic-values.txt'
$password = Join-Path $work 'owner-password.txt'
$envFile = Join-Path $work 'clinic.env'
$bootstrap = Join-Path $work 'bootstrap.js'
[System.IO.File]::WriteAllText($values, ("Example Dental Clinic`r`n`r`nSA`r`nowner@example.com`r`n`r`n"), (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::WriteAllText($envFile, "APP_ENV=production`r`n", (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::WriteAllText($bootstrap, "// stand-in for dist/cli/bootstrap.js`r`n", (New-Object System.Text.UTF8Encoding($false)))

$priceListFile = Join-Path ([System.IO.Path]::GetTempPath()) 'kelancare-price-list.txt'

# The stub runtime. `create-owner.ps1` runs the clinic's own node and hands it `--report-file=<path>`; the stand-in has to leave a report there. It does
# that by copying a file this script already wrote, not by echoing the JSON through a command line: a `.cmd` that echoes quotes, braces and colons is a
# quoting puzzle, and the first version of this harness lost the report to it and reported the installer broken. Both paths are written into the stub,
# so there is nothing to parse and nothing to escape.
function New-Stub {
  param([string]$SourceJson, [string]$ReportPath)
  $source = Join-Path $work ('report-' + [Guid]::NewGuid().ToString('N') + '.json')
  [System.IO.File]::WriteAllText($source, $SourceJson, (New-Object System.Text.UTF8Encoding($false)))
  if ([System.Environment]::OSVersion.Platform -eq 'Win32NT') {
    $stub = Join-Path $work ('stub-node-' + [Guid]::NewGuid().ToString('N') + '.cmd')
    @"
@echo off
copy /y "$source" "$ReportPath" >nul
exit /b 0
"@ | Set-Content -LiteralPath $stub -Encoding ASCII
  } else {
    $stub = Join-Path $work ('stub-node-' + [Guid]::NewGuid().ToString('N') + '.sh')
    @"
#!/bin/sh
cp "$source" "$ReportPath"
exit 0
"@ | Set-Content -LiteralPath $stub -Encoding UTF8
    & chmod +x $stub
  }
  return $stub
}

function Invoke-CreateOwner {
  param([string]$ReportJson)
  $result = Join-Path $work ('owner-result-' + [Guid]::NewGuid().ToString('N') + '.txt')
  $report = Join-Path $work ('bootstrap-report-' + [Guid]::NewGuid().ToString('N') + '.json')
  Remove-Item -LiteralPath $priceListFile -Force -ErrorAction SilentlyContinue
  # `create-owner.ps1` deletes the password file on every path, by design - it is a secret and the setup does not leave it behind. Each run gets its own.
  [System.IO.File]::WriteAllText($password, 'Tr0ub4dor-Strong!', (New-Object System.Text.UTF8Encoding($false)))
  $stub = New-Stub $ReportJson $report
  $output = & $shell.Source -NoProfile -ExecutionPolicy Bypass -File $script `
    -ValuesFile $values -PasswordFile $password -NodeExe $stub -BootstrapScript $bootstrap `
    -EnvFile $envFile -WorkDir $work -ResultFile $result -ReportFile $report 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE
  $text = ''
  if (Test-Path -LiteralPath $result) { $text = [System.IO.File]::ReadAllText($result) }
  $priceLine = ''
  if (Test-Path -LiteralPath $priceListFile) { $priceLine = [System.IO.File]::ReadAllText($priceListFile, [System.Text.Encoding]::Unicode) }
  return [pscustomobject]@{ Code = $code; Result = $text; PriceList = $priceLine; Output = ($output -join "`n") }
}

try {
  Say 'a seeding failure is reported, and it does not fail the install'
  $run = Invoke-CreateOwner '{"ok":true,"organization":"Example Dental Clinic","owner":"owner@example.com","servicesAdded":0,"servicesPresent":0,"servicesError":"service.category_not_found"}'
  Check 'create-owner exits 0 with a clinic that exists' ($run.Code -eq 0) ('exited ' + $run.Code + ': ' + $run.Output)
  Check 'the result file says the clinic was created' ($run.Result.Contains('was created')) ('the result file held: ' + $run.Result)
  Check 'the result file names the price list' ($run.Result.Contains('the price list was not seeded')) ('the result file held: ' + $run.Result)
  Check 'the result file carries the reason the CLI gave' ($run.Result.Contains('service.category_not_found')) ('the result file held: ' + $run.Result)
  Check 'the result file names the command that fixes it' ($run.Result.Contains('seed-services.js')) ('the result file held: ' + $run.Result)

  Say 'the same line reaches the file the installer reads'
  Check 'kelancare-price-list.txt holds the warning' ($run.PriceList.Contains('the price list was not seeded')) ('it held: "' + $run.PriceList + '"')
  # The installer reads this file with `FileReadUTF16LE`, so it has to be UTF-16LE without a byte order mark: an ANSI file read that way is mojibake,
  # and a mark on the front would arrive as the first character of the line. Read only when there is a file: a case that throws takes the rest of the
  # run with it, and a harness that dies on the first finding reports nothing.
  $bytes = @()
  if (Test-Path -LiteralPath $priceListFile) { $bytes = [System.IO.File]::ReadAllBytes($priceListFile) }
  # 't' then a zero byte: UTF-16LE, and no byte order mark in front of it.
  Check 'it is UTF-16LE without a byte order mark' ($bytes.Length -ge 2 -and $bytes[0] -eq 0x74 -and $bytes[1] -eq 0x00) ('the file was ' + $bytes.Length + ' bytes')

  Say 'a successful seed is reported as numbers, not as a warning'
  $ok = Invoke-CreateOwner '{"ok":true,"organization":"Example Dental Clinic","owner":"owner@example.com","servicesAdded":121,"servicesPresent":0,"servicesError":null}'
  Check 'it still exits 0' ($ok.Code -eq 0) ('exited ' + $ok.Code + ': ' + $ok.Output)
  Check 'it does not claim a failure' (-not $ok.Result.Contains('not seeded')) ('the result file held: ' + $ok.Result)
  Check 'it reports what was seeded' ($ok.Result.Contains('121 services seeded')) ('the result file held: ' + $ok.Result)

  Say 'a report that says nothing about the price list writes no line'
  $silent = Invoke-CreateOwner '{"ok":true,"organization":"Example Dental Clinic","owner":"owner@example.com"}'
  Check 'it exits 0' ($silent.Code -eq 0) ('exited ' + $silent.Code + ': ' + $silent.Output)
  Check 'no price list file is left behind' (-not (Test-Path -LiteralPath $priceListFile)) 'a file was written for a report that said nothing'
} catch {
  # A harness that stops at the first thing it finds is the defect it is meant to catch: the reason becomes a failed case and the summary still prints.
  Write-Host ('  FAIL  the run stopped before its last case - ' + $_.Exception.Message)
  $script:failures = $script:failures + 1
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $priceListFile -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Write-Host ('FAILED: ' + $script:failures + ' case(s)')
  exit 1
}
Write-Host 'all cases hold'
exit 0
