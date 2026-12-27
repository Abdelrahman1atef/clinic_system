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

  #527: the same command seeds the branch's price list, and a seeding failure does not fail the install - the clinic and its Owner exist either way.
  On exit 0 this script therefore leaves one more line, about the price list, in `%TEMP%\kelancare-price-list.txt`, in UTF-16LE for the installer to read,
  and appends it to its own result file. The installer puts it in `kelancare-setup-result.txt`. A silent install (`/S`) is the case this exists for: it
  shows nobody a console, and an empty price list found weeks later by a receptionist is exactly what this line is meant to prevent.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File create-owner.ps1 `
    -ValuesFile "$env:TEMP\kelancare-clinic.txt" -PasswordFile "$env:TEMP\kelancare-owner-password.txt" `
    -NodeExe "C:\Program Files\KelanCare\Host\node\node.exe" `
    -BootstrapScript "C:\Program Files\KelanCare\Host\app\dist\cli\bootstrap.js" `
    -EnvFile "C:\ProgramData\Kelancare\Configuration\.env"
#>
param(
  [Parameter(Mandatory = $true)][string]$ValuesFile,
  [Parameter(Mandatory = $true)][string]$PasswordFile,
  [Parameter(Mandatory = $true)][string]$NodeExe,
  [Parameter(Mandatory = $true)][string]$BootstrapScript,
  # #920: appoint an Owner on a clinic that already exists, instead of creating a clinic.
  #
  # The situation: the clinic is on this machine, its database answers that it has no active Owner, and the account the clinic was installed for is not in
  # its users table. Creating the clinic again is not the answer - `bootstrap` refuses on the branch code before it reaches a user - and nothing else the
  # product ships can produce an Owner. This runs `dist\cli\appoint-owner.js`, which does exactly that and nothing else: it refuses if any active Owner
  # exists, writes the account through the product's own creation path, and records the repair in the clinic's audit trail.
  [switch]$AppointOwner,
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

# The reader for a values file the installer wrote, whatever encoding it used. It lives in its own file so the shipped reader is the one a test drives -
# a test that calls a copy of it proves nothing about the code the installer runs. It has to sit beside this script in the installed product; the
# `extraResources` entry in `desktop/package.json` is what puts it there, and a case in `deploy/windows/setup/test-clinic-values.ps1` fails if that
# entry is ever dropped, because the failure it would cause is a setup that cannot create a clinic at all.
. (Join-Path $PSScriptRoot 'read-values.ps1')

# JSON by hand, with the two characters that can break it escaped: a name with a quotation mark must not be a setup that fails with "not valid JSON".
function Get-JsonString([string]$Value) {
  $escaped = $Value.Replace('\', '\\').Replace('"', '\"').Replace("`t", '\t').Replace("`r", '').Replace("`n", '')
  return '"' + $escaped + '"'
}

function Write-Result([string]$Line) {
  try { [System.IO.File]::WriteAllText($ResultFile, $Line + "`r`n", (New-Object System.Text.UTF8Encoding($false))) } catch { }
  Write-Host $Line
}

function Add-Result([string]$Line) {
  try { [System.IO.File]::AppendAllText($ResultFile, $Line + "`r`n", (New-Object System.Text.UTF8Encoding($false))) } catch { }
  Write-Host $Line
}

# #527: the price list is seeded by the same command that creates the clinic, and it deliberately does not fail the install when it cannot be - so a
# seeding failure leaves a clinic that works with an empty price list, and the setup says it succeeded. The line below is the only thing that can
# carry that fact out of this script on the path where everything else worked. It goes into a file of its own rather than the result file, because the
# installer appends the result file's story itself and a second writer to one file is how a line gets lost; the installer reads this file and puts the
# line in `kelancare-setup-result.txt`, which is the file a clinic sends us under `/S`, where nobody ever sees a console.
$PriceListFile = Join-Path $env:TEMP 'kelancare-price-list.txt'
try { Remove-Item -LiteralPath $PriceListFile -Force -ErrorAction SilentlyContinue } catch { }

function Set-PriceListLine([string]$Line) {
  # UTF-16LE without a byte order mark, which is what the installer reads with `FileReadUTF16LE`; an ANSI read would turn an Arabic word in a message
  # into mojibake in exactly the file somebody has to read.
  try { [System.IO.File]::WriteAllText($PriceListFile, $Line, (New-Object System.Text.UnicodeEncoding($false, $false))) } catch { }
}

# #527: the one line about the price list that this run has to say, or an empty string when there is nothing to say. It is a function so the same
# sentence is written to the result file and to the file the installer reads, instead of two spellings that drift.
function Get-PriceListLine($Report, [string]$PriceListError) {
  if ($PriceListError -ne '') {
    return 'the price list was not seeded (' + $PriceListError + '): run seed-services.js on this installation to fill it'
  }
  $added = -1
  $present = -1
  if ($Report -ne $null -and $Report.PSObject.Properties['servicesAdded']) { $added = [int]$Report.servicesAdded }
  if ($Report -ne $null -and $Report.PSObject.Properties['servicesPresent']) { $present = [int]$Report.servicesPresent }
  # A CLI that says nothing about the price list says nothing: this line is news or it is absent, never a guess about an older report.
  if ($added -eq -1 -and $present -eq -1) { return '' }
  if ($added -eq 0 -and $present -eq 0) {
    return 'the price list was not seeded and nothing was already there: run seed-services.js on this installation to check it'
  }
  return 'the price list: ' + $added + ' services seeded, ' + $present + ' already present'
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
# 079 (specialty at setup): the sixth line is the specialty's slug. A values file written by a setup older than this line has five, and a clinic with no
# specialty recorded would run every module - so an absent or empty one is the default this product has always had, never an empty argument.
$specialty = 'dentistry'
if ($lines.Length -gt 5 -and $lines[5].Trim() -ne '') { $specialty = $lines[5].Trim() }
$password = (Read-TextFile $PasswordFile).TrimEnd("`r", "`n")

if ($AppointOwner) {
  # #920: an appointment needs the address and the password, and nothing else - the clinic's name is a fact about a clinic that already exists.
  if ($ownerEmail -eq '' -or $password -eq '') {
    Write-Result 'could not appoint an Owner: the address or the password arrived empty'
    exit 3
  }
}
elseif ($orgName -eq '' -or $ownerEmail -eq '' -or $password -eq '') {
  Write-Result 'could not create the clinic: the name, the e-mail or the password arrived empty'
  exit 3
}

# #920: the appoint path runs a different command with a different argument shape, so it is chosen here rather than branched at the invocation: one
# `$cliScript` and one `$cliArgs`, so the run block below has a single call and a single error path.
$cliScript = $BootstrapScript
$cliArgs = @()
if ($AppointOwner) {
  $cliScript = Join-Path (Split-Path -Parent $BootstrapScript) 'appoint-owner.js'
  if (-not (Test-Path -LiteralPath $cliScript)) {
    Write-Result ('could not appoint an Owner: ' + $cliScript + ' is not in this installation, so this build cannot repair a clinic without one')
    exit 3
  }
  if ($ownerEmail -eq '') {
    Write-Result 'could not appoint an Owner: no address was given, and an Owner nobody can name is not an Owner'
    exit 3
  }
  $cliArgs = @('--owner-email', $ownerEmail)
  if ($ownerName -ne '') { $cliArgs += @('--owner-first-name', $ownerName) }
}

$json = '{"orgName":' + (Get-JsonString $orgName) +
        ',"orgNameAr":' + (Get-JsonString $orgNameAr) +
        ',"country":' + (Get-JsonString $country) +
        ',"specialty":' + (Get-JsonString $specialty) +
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
    if ($AppointOwner) {
      $output = & $NodeExe ("--env-file=" + $EnvFile) $cliScript @cliArgs 2>&1 | ForEach-Object { "$_" }
    }
    else {
      $output = & $NodeExe ("--env-file=" + $EnvFile) $cliScript ("--report-file=" + $ReportFile) 2>&1 | ForEach-Object { "$_" }
    }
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

if ($AppointOwner) {
  if ($code -eq 0) {
    # The command's own line, which says the clinic and whether the account was created or promoted - the two facts a support reader needs.
    $said = (@($output | Where-Object { $_ -match '^owner appointed:' }) | Select-Object -First 1)
    if ($said) { Write-Result ([string]$said) } else { Write-Result ('an Owner was appointed for ' + $ownerEmail + ' on the clinic this machine already had') }
    exit 0
  }
  Write-Result ('the clinic on this machine has no active Owner, and appointing one was refused: ' + $text)
  exit 1
}

if ($code -eq 0 -and $report -ne $null -and $report.ok -eq $true) {
  Write-Result ('the clinic ' + $orgName + ' was created, and its Owner signs in as ' + $ownerEmail)
  # #527: what the same command did about the price list. A warning, never a reason to report the install as failed: the clinic exists and its Owner
  # can sign in, and the fix is one command.
  $priceListError = ''
  if ($report.PSObject.Properties['servicesError'] -and $report.servicesError) { $priceListError = [string]$report.servicesError }
  $priceListLine = Get-PriceListLine $report $priceListError
  if ($priceListLine -ne '') {
    Set-PriceListLine $priceListLine
    Add-Result $priceListLine
  }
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
