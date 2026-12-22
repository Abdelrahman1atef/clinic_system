#Requires -Version 5.1
<#
.SYNOPSIS
  Create the clinic and its Owner from the answers the setup collected, with the clinic's own runtime - no npm, no Docker, no internet.

.DESCRIPTION
  079 (WP-06). `bootstrap.js` is the one command that creates a clinic's first organisation, its main branch and its Owner, and until this file existed the
  Windows setup installed a clinic nobody could sign in to: the services came up, the app loaded, and the login screen had no account behind it. The Docker
  installer has run this step since 026 (`deploy/windows/install-clinic.ps1`, step 8); this is the same step for the installation that carries its own
  runtime.

  The values arrive in a file, not on a command line: a command line crosses the console's code page on its way here, and one mis-decoded byte is a clinic
  whose Arabic name is unreadable. The file is what the installer writes (UTF-16), this reads it, and it hands the CLI the UTF-8 it expects - in the same
  two files the Docker installer uses, named by the environment variables the CLI already understands (`BOOTSTRAP_ARGS_FILE`, `OWNER_PASSWORD_FILE`).

  Exit codes, which are what the installer reports:
    0  the clinic and its Owner were created
    2  a clinic and its Owner already exist; nothing was created and nothing was changed
    1  `bootstrap.js` refused, and its own line says why (a weak password is the usual reason)
    3  the files or the runtime this needs are not there

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File create-owner.ps1 `
    -ValuesFile "$env:TEMP\kelancare-clinic.txt" -PasswordFile "$env:TEMP\kelancare-owner-password.txt" `
    -NodeExe "C:\Program Files\Kelancare\Host\node\node.exe" `
    -BootstrapScript "C:\Program Files\Kelancare\Host\app\dist\cli\bootstrap.js" `
    -EnvFile "C:\ProgramData\Kelancare\Configuration\.env"
#>
param(
  [Parameter(Mandatory = $true)][string]$ValuesFile,
  [Parameter(Mandatory = $true)][string]$PasswordFile,
  [Parameter(Mandatory = $true)][string]$NodeExe,
  [Parameter(Mandatory = $true)][string]$BootstrapScript,
  # The installation's `.env`, which the CLI needs exactly as the API does: `dotenv` reads the working directory, and the API itself is started with
  # `--env-file`. This passes the same file the same way, so the clinic is created against the database the installation actually uses.
  [Parameter(Mandatory = $true)][string]$EnvFile,
  # The directory the CLI runs from - `Host\app`, where its `node_modules` and `prisma` are.
  [string]$WorkDir = '',
  [string]$ResultFile = (Join-Path $env:TEMP 'kelancare-owner-result.txt'),
  # What `bootstrap.js` says it did, as JSON it wrote itself. Success is decided by the exit code and this file, never by reading the CLI's prose: a
  # log line that happens to contain a phrase is not an account of what happened, and this is the step that decides whether the setup says a clinic was
  # created.
  [string]$ReportFile = (Join-Path $env:TEMP 'kelancare-bootstrap-result.json')
)

$ErrorActionPreference = 'Stop'

# Read a file the installer wrote, whatever encoding it used: the installer is Unicode and writes UTF-16, a byte order mark says so, and an ANSI build
# is read as ANSI rather than as UTF-16 nonsense. Nothing here needs a module - this runs in the same kind of shell the installation does.
function Read-TextFile([string]$Path) {
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) { return [System.Text.Encoding]::Unicode.GetString($bytes, 2, $bytes.Length - 2) }
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { return [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3) }
  return [System.Text.Encoding]::UTF8.GetString($bytes)
}

# JSON by hand, with the two characters that can break it escaped: a name with a quotation mark must not be a setup that fails with "not valid JSON".
function Get-JsonString([string]$Value) {
  $escaped = $Value.Replace('\', '\\').Replace('"', '\"').Replace("`t", '\t').Replace("`r", '').Replace("`n", '')
  return '"' + $escaped + '"'
}

function Write-Result([string]$Line) {
  try { [System.IO.File]::WriteAllText($ResultFile, $Line + "`r`n", (New-Object System.Text.UTF8Encoding($false))) } catch { }
  Write-Host $Line
}

if ($WorkDir -eq '') { $WorkDir = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $BootstrapScript)) }
foreach ($path in @($ValuesFile, $PasswordFile, $NodeExe, $BootstrapScript, $EnvFile, $WorkDir)) {
  if (-not (Test-Path -LiteralPath $path)) {
    Write-Result ('could not create the clinic: ' + $path + ' is not there')
    exit 3
  }
}

$lines = (Read-TextFile $ValuesFile) -split "`r?`n"
$orgName = $lines[0].Trim()
$orgNameAr = ''
if ($lines.Length -gt 1) { $orgNameAr = $lines[1].Trim() }
$country = 'EG'
if ($lines.Length -gt 2 -and $lines[2].Trim() -ne '') { $country = $lines[2].Trim() }
$ownerEmail = ''
if ($lines.Length -gt 3) { $ownerEmail = $lines[3].Trim() }
# #450: the Owner's name, when the setup was given one. It is optional: a name nobody typed is left out of the arguments rather than passed as a blank
# one, so the clinic's Owner is created without a name and the app greets them without one until they set it under *Users*.
$ownerName = ''
if ($lines.Length -gt 4) { $ownerName = $lines[4].Trim() }
$password = (Read-TextFile $PasswordFile).TrimEnd("`r", "`n")

if ($orgName -eq '' -or $ownerEmail -eq '' -or $password -eq '') {
  Write-Result 'could not create the clinic: the name, the e-mail or the password arrived empty'
  exit 3
}

$json = '{"orgName":' + (Get-JsonString $orgName) +
        ',"orgNameAr":' + (Get-JsonString $orgNameAr) +
        ',"country":' + (Get-JsonString $country) +
        ',"branchName":"Main"' +
        ',"ownerEmail":' + (Get-JsonString $ownerEmail) +
        ',"ownerIsProvider":true' +
        $(if ($ownerName -ne '') { ',"ownerFirstName":' + (Get-JsonString $ownerName) } else { '' }) + '}'

$jsonFile = Join-Path $env:TEMP 'kelancare-bootstrap.json'
$passwordUtf8 = Join-Path $env:TEMP 'kelancare-owner-password.utf8.txt'
# UTF-8 without a byte order mark, which is what the CLI reads; the installer's own copy is removed below either way.
[System.IO.File]::WriteAllText($jsonFile, $json, (New-Object System.Text.UTF8Encoding($false)))
[System.IO.File]::WriteAllText($passwordUtf8, $password, (New-Object System.Text.UTF8Encoding($false)))
$password = ''

# 079 (#153): what this run was given, written before anything can hang. A child that never exits leaves no verdict, and the question that matters is
# whether the configuration reached it - so the file, its size and its key count are recorded first, where a timeout cannot erase them.
$envKeys = -1
$envBytes = -1
try {
  $envBytes = (Get-Item -LiteralPath $EnvFile -ErrorAction Stop).Length
  $envKeys = @(Get-Content -LiteralPath $EnvFile | Where-Object { $_ -match '^\s*[A-Za-z_][A-Za-z0-9_]*=' }).Count
} catch {
  $envKeys = -1
}
Write-Result ('the configuration this run was given: ' + $EnvFile + ', ' + $envBytes + ' bytes, ' + $envKeys + ' keys, QUEUE_DRIVER before the call = "' + $env:QUEUE_DRIVER + '"')

$saved = (Get-Location).Path
try {
  # A report from an earlier run must not be read as this run's: the file is this run's account or nothing.
  Remove-Item -LiteralPath $ReportFile -Force -ErrorAction SilentlyContinue
  $env:BOOTSTRAP_ARGS_FILE = $jsonFile
  $env:OWNER_PASSWORD_FILE = $passwordUtf8
  Set-Location -LiteralPath $WorkDir
  # Windows PowerShell 5.1 turns a native command's stderr into a *terminating* error while `$ErrorActionPreference` is 'Stop', and node writes a
  # one-line banner to stderr on every run ("injected env (N) from .env"). That killed this script at this line, before bootstrap was asked anything,
  # and the setup reported "bootstrap refused" for a command that had never run. The preference is relaxed for this one call and put back after it.
  $strict = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = & $NodeExe ("--env-file=" + $EnvFile) $BootstrapScript ("--report-file=" + $ReportFile) 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  }
  finally {
    $ErrorActionPreference = $strict
  }
  if ($null -eq $code) { $code = 1 }
}
finally {
  Set-Location -LiteralPath $saved
  Remove-Item Env:\BOOTSTRAP_ARGS_FILE -ErrorAction SilentlyContinue
  Remove-Item Env:\OWNER_PASSWORD_FILE -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $passwordUtf8 -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $jsonFile -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $PasswordFile -Force -ErrorAction SilentlyContinue
}

$text = ($output -join "`n")
foreach ($line in $output) { Write-Host ('    ' + $line) }

# What the CLI reported, as the JSON it wrote. A missing or unreadable report is a refusal even when the exit code was 0: a clinic that cannot be
# described is not a clinic this script will claim to have created.
$report = $null
try {
  if (Test-Path -LiteralPath $ReportFile) { $report = Get-Content -LiteralPath $ReportFile -Raw | ConvertFrom-Json }
} catch {
  $report = $null
}

if ($code -eq 0 -and $report -ne $null -and $report.ok -eq $true) {
  Write-Result ('the clinic ' + $orgName + ' was created, and its Owner signs in as ' + $ownerEmail)
  exit 0
}
if ($code -eq 2 -and $report -ne $null -and $report.alreadyExists -eq $true) {
  Write-Result ('a clinic and its Owner already exist on this computer; nothing was created. The Owner signs in as ' + $ownerEmail)
  exit 2
}
$reason = $null
if ($report -ne $null -and $report.refused) { $reason = $report.refused }
if (-not $reason) { $reason = ($output | Where-Object { $_ -match 'bootstrap refused' } | Select-Object -First 1) }
if (-not $reason) { $reason = $text.Trim() }
Write-Result ('the clinic was not created (bootstrap.js exited ' + $code + '): ' + $reason)
exit 1
