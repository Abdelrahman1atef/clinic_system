#Requires -Version 5.1
<#
.SYNOPSIS
  The cases `create-backup-key.ps1` has to get right, run against the real script with a stand-in `age-keygen`.

.DESCRIPTION
  079 (#749). The step that creates the clinic's key pair is the one that decides whether backups can be encrypted at all, and every way it can be
  wrong is a way a clinic ends up with a service that runs and produces nothing:

    1  a key folder on the clinic data's own volume is refused - the key would be lost with the machine it protects;
    2  a key folder inside the data root is refused for the same reason, even when the volume check would not see it;
    3  a key that is already there is not replaced, because it is the only copy that opens the clinic's existing backups;
    4  a good run writes the pair, records the recipient and the key path in `.env`, and reads them back;
    5  a private key that appeared under the data root fails the run: the machine must not be able to read its own backups.

  `age-keygen` is a `.cmd` stand-in here, because this test is about the script's decisions and not about `age`. What it does not prove is `age`
  itself - the Windows recovery lane runs the real one.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\setup\test-create-backup-key.ps1
#>
[CmdletBinding()]
param(
  [string]$Script = '',
  # A folder on a volume other than the system drive, for the cases that need one. D: is the temporary disk on a Windows runner; on a machine with
  # one volume the two cases that need it are skipped and said so, rather than passed on a case that did not run.
  [string]$OtherVolume = 'D:\'
)

$ErrorActionPreference = 'Stop'
if ($Script -eq '') { $Script = Join-Path $PSScriptRoot 'create-backup-key.ps1' }
if (-not (Test-Path -LiteralPath $Script)) { Write-Host ('no script at ' + $Script); exit 1 }

$root = Join-Path $env:TEMP ('test-create-backup-key-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $root -Force | Out-Null
$failures = 0
$cases = 0

function Case-Failed {
  param([string]$Name, [string]$Detail)
  Write-Host ('FAIL  ' + $Name + ': ' + $Detail)
  $script:failures = $script:failures + 1
}

function Case-Ok {
  param([string]$Name, [string]$Detail)
  Write-Host ('ok    ' + $Name + ($(if ($Detail -ne '') { ' (' + $Detail + ')' } else { '' })))
}

# A stand-in for age-keygen: it writes a key file to the path after -o and prints the recipient the way age does. Nothing here needs a real key.
$stubDir = Join-Path $root 'stub'
New-Item -ItemType Directory -Path $stubDir -Force | Out-Null
$stub = Join-Path $stubDir 'age-keygen.cmd'
$stubText = @'
@echo off
if not "%1"=="-o" exit /b 2
> "%2" echo AGE-SECRET-KEY-1TESTTESTTESTTESTTESTTESTTESTTESTTESTTESTTESTTESTTEST
echo # public key: age1testtesttesttesttesttesttesttesttesttesttesttestte
exit /b 0
'@
[System.IO.File]::WriteAllText($stub, $stubText, (New-Object System.Text.ASCIIEncoding))

function New-Installation {
  param([string]$Name)
  $dataRoot = Join-Path $root $Name
  $configuration = Join-Path $dataRoot 'Configuration'
  New-Item -ItemType Directory -Path $configuration -Force | Out-Null
  $envFile = Join-Path $configuration '.env'
  [System.IO.File]::WriteAllText($envFile, "BACKUP_TARGET_DIR=`r`nBACKUP_AGE_RECIPIENT=`r`nRECOVERY_KEY_FILE=`r`n", (New-Object System.Text.UTF8Encoding($false)))
  return [pscustomobject]@{ DataRoot = $dataRoot; EnvFile = $envFile }
}

function Invoke-KeyStep {
  param([string[]]$Arguments)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $output = & powershell -NoProfile -ExecutionPolicy Bypass -File $Script @Arguments 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE
  $ErrorActionPreference = $previous
  return [pscustomobject]@{ Code = $code; Output = ($output -join "`n") }
}

function Get-EnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

$otherVolumeExists = $false
try {
  $otherVolumeExists = (Test-Path -LiteralPath $OtherVolume) -and (-not ([System.IO.Path]::GetPathRoot([System.IO.Path]::GetFullPath($OtherVolume)).ToUpperInvariant().StartsWith('C:')))
}
catch { $otherVolumeExists = $false }

# 1 - a key folder on the clinic data's own volume
$cases = $cases + 1
$installation = New-Installation 'same-volume'
# On the system drive, where the clinic's data is, and outside the data root so the volume rule is the one that answers.
$keyDir = Join-Path $root 'media-on-system-drive'
New-Item -ItemType Directory -Path $keyDir -Force | Out-Null
$result = Invoke-KeyStep @('-KeyDir', $keyDir, '-DataRoot', $installation.DataRoot, '-EnvFile', $installation.EnvFile, '-AgeKeygen', $stub)
if ($result.Code -ne 1 -or $result.Output -notmatch 'same device|volume') { Case-Failed 'a key folder on the data volume is refused' ('exit ' + $result.Code + ': ' + $result.Output) }
else { Case-Ok 'a key folder on the data volume is refused' ('exit 1') }

# 2 - a key folder inside the data root, on the data's volume too but caught by the directory rule
$cases = $cases + 1
$installation = New-Installation 'inside-data'
$keyDir = Join-Path $installation.DataRoot 'Recovery\keys'
New-Item -ItemType Directory -Path $keyDir -Force | Out-Null
$result = Invoke-KeyStep @('-KeyDir', $keyDir, '-DataRoot', $installation.DataRoot, '-EnvFile', $installation.EnvFile, '-AgeKeygen', $stub)
if ($result.Code -ne 1 -or $result.Output -notmatch 'inside') { Case-Failed 'a key folder inside the data root is refused' ('exit ' + $result.Code + ': ' + $result.Output) }
else { Case-Ok 'a key folder inside the data root is refused' ('exit 1') }

if (-not $otherVolumeExists) {
  Write-Host ('skip  the key media cases: this machine has no volume other than the system drive at ' + $OtherVolume)
}
else {
  $media = Join-Path $OtherVolume ('kelancare-key-media-' + (Get-Date -Format 'HHmmss'))
  New-Item -ItemType Directory -Path $media -Force | Out-Null

  # 3 - the tool is missing. On the key media, because the folder checks run before the tool check: a folder on the system drive is refused at step
  # 1 whatever else is wrong with the run, which is the order the script is meant to have.
  $cases = $cases + 1
  $installation = New-Installation 'no-tool'
  $missingMedia = Join-Path $media 'media-1'
  New-Item -ItemType Directory -Path $missingMedia -Force | Out-Null
  $result = Invoke-KeyStep @('-KeyDir', $missingMedia, '-DataRoot', $installation.DataRoot, '-EnvFile', $installation.EnvFile, '-AgeKeygen', (Join-Path $root 'nope\age-keygen.exe'))
  if ($result.Code -ne 2) { Case-Failed 'a missing age-keygen is named' ('exit ' + $result.Code + ': ' + $result.Output) }
  else { Case-Ok 'a missing age-keygen is named' ('exit 2') }

  # 4 - an existing key is not replaced
  $cases = $cases + 1
  $installation = New-Installation 'existing-key'
  [System.IO.File]::WriteAllText((Join-Path $media 'clinic-age.key'), "AGE-SECRET-KEY-1EXISTING`n", (New-Object System.Text.UTF8Encoding($false)))
  $result = Invoke-KeyStep @('-KeyDir', $media, '-DataRoot', $installation.DataRoot, '-EnvFile', $installation.EnvFile, '-AgeKeygen', $stub)
  $kept = ([System.IO.File]::ReadAllText((Join-Path $media 'clinic-age.key'))).Trim()
  if ($result.Code -ne 3 -or $kept -ne 'AGE-SECRET-KEY-1EXISTING') { Case-Failed 'an existing key is kept' ('exit ' + $result.Code + ', file ' + $kept) }
  else { Case-Ok 'an existing key is kept' ('exit 3') }
  Remove-Item -LiteralPath (Join-Path $media 'clinic-age.key') -Force

  # 5 - a good run: the pair on the media, the recipient and the key path in .env
  $cases = $cases + 1
  $installation = New-Installation 'good'
  $result = Invoke-KeyStep @('-KeyDir', $media, '-DataRoot', $installation.DataRoot, '-EnvFile', $installation.EnvFile, '-AgeKeygen', $stub)
  $recipient = Get-EnvValue -Path $installation.EnvFile -Key 'BACKUP_AGE_RECIPIENT'
  $keyPath = Get-EnvValue -Path $installation.EnvFile -Key 'RECOVERY_KEY_FILE'
  if ($result.Code -ne 0) { Case-Failed 'a good run records the recipient' ('exit ' + $result.Code + ': ' + $result.Output) }
  elseif ($recipient -notlike 'age1*') { Case-Failed 'a good run records the recipient' ('BACKUP_AGE_RECIPIENT reads "' + $recipient + '"') }
  elseif ($keyPath -ne (Join-Path $media 'clinic-age.key')) { Case-Failed 'a good run records the recipient' ('RECOVERY_KEY_FILE reads "' + $keyPath + '"') }
  elseif (-not (Test-Path -LiteralPath (Join-Path $media 'clinic-age.key'))) { Case-Failed 'a good run records the recipient' 'no key file was written' }
  else { Case-Ok 'a good run records the recipient' ('BACKUP_AGE_RECIPIENT ' + $recipient) }

  # 6 - a copy of the private key under the data root fails the run
  $cases = $cases + 1
  $installation = New-Installation 'leak'
  $stray = Join-Path $installation.DataRoot 'Secrets'
  New-Item -ItemType Directory -Path $stray -Force | Out-Null
  [System.IO.File]::WriteAllText((Join-Path $stray 'clinic-age.key'), "AGE-SECRET-KEY-1STRAY`n", (New-Object System.Text.UTF8Encoding($false)))
  Remove-Item -LiteralPath (Join-Path $media 'clinic-age.key') -Force -ErrorAction SilentlyContinue
  $result = Invoke-KeyStep @('-KeyDir', $media, '-DataRoot', $installation.DataRoot, '-EnvFile', $installation.EnvFile, '-AgeKeygen', $stub)
  if ($result.Code -ne 6) { Case-Failed 'a private key under the data root fails the run' ('exit ' + $result.Code + ': ' + $result.Output) }
  else { Case-Ok 'a private key under the data root fails the run' ('exit 6') }
}

Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
if ($failures -ne 0) {
  Write-Host ('test-create-backup-key: ' + $failures + ' of ' + $cases + ' cases failed')
  exit 1
}
Write-Host ('test-create-backup-key: ' + $cases + ' cases, all as expected')
exit 0
