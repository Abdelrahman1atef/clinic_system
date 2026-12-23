#Requires -Version 5.1
<#
.SYNOPSIS
  Bring the clinic back up after a reboot, and prove it answers.

.DESCRIPTION
  Registered as a scheduled task by install-clinic.ps1, so it runs when the installing user signs in. It starts Docker Desktop if it is not
  running, starts the stack, and waits for /health/ready within a bound - then exits 0. A machine that comes back from a reboot is a machine
  whose clinic is running, or a log that says why not.

  It does nothing destructive: no `down`, no volume removal, no image rebuild. `docker compose up -d` starts what is missing and leaves
  what is running alone.

  The bound matters. Docker Desktop on WSL2 needs a signed-in session and takes a minute or two to answer after a reboot; the wait here is
  bounded so a machine whose Docker never comes up writes a log entry that says so instead of hanging in the task scheduler forever.

.PARAMETER TimeoutSeconds
  How long to wait for /health/ready after the stack is up. Default 600.

.PARAMETER LogPath
  Where to append. Default: %ProgramData%\ClinicInstaller\logs\boot-<date>.log

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\start-clinic.ps1
#>
[CmdletBinding()]
param(
  [int]$TimeoutSeconds = 600,
  [string]$LogPath = ''
)

$ErrorActionPreference = 'Continue'

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
# 079 (#545): the arguments the clinic's own health check runs with, and the sentence a failure prints - the same helper the installer's check uses, so
# the two cannot disagree about `--ssl-no-revoke` or about what a failure means.
. (Join-Path $PSScriptRoot 'setup\health-check.ps1')
$script:LogFile = $LogPath
if ($script:LogFile -eq '') {
  $dir = Join-Path $env:ProgramData 'ClinicInstaller\logs'
  try {
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  }
  catch { $dir = $env:TEMP }
  $script:LogFile = Join-Path $dir ('boot-' + (Get-Date -Format 'yyyyMMdd') + '.log')
}

function Say {
  param([string]$Text = '')
  $line = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $Text
  Write-Host $line
  Add-Content -LiteralPath $script:LogFile -Value $line -Encoding ASCII -ErrorAction SilentlyContinue
}

function Fail {
  param([int]$Code, [string]$Text)
  Say ('FAILED: ' + $Text)
  Say ('log: ' + $script:LogFile)
  exit $Code
}

Say 'start-clinic: bringing the clinic up'

$envFile = Join-Path $script:RepoRoot 'deploy\.env'
if (-not (Test-Path -LiteralPath $envFile)) {
  Fail 2 ('there is no installation on this machine (' + $envFile + ' is missing). Run deploy\windows\install-clinic.ps1 first.')
}

function Get-EnvValue {
  param([string]$File, [string]$Key)
  $hit = Select-String -LiteralPath $File -Pattern ('^' + [regex]::Escape($Key) + '=(.*)$') -List
  if ($null -eq $hit) { return '' }
  return $hit.Matches[0].Groups[1].Value.Trim()
}

$name = 'clinic.local'
$clientUrl = Get-EnvValue -File $envFile -Key 'CLIENT_URL'
if ($clientUrl -ne '') {
  $name = ($clientUrl -replace '^https?://', '') -replace '[:/].*$', ''
}
$mode = 'demo'
if ((Get-EnvValue -File $envFile -Key 'BACKUP_AGE_RECIPIENT') -like 'age1*') { $mode = 'clinic' }
Say ('installation: ' + $name + ' (' + $mode + ')')

$docker = ''
$dockerCommand = Get-Command docker.exe -ErrorAction SilentlyContinue
if ($null -ne $dockerCommand) { $docker = $dockerCommand.Source }
if ($docker -eq '' -and $null -ne $env:ProgramFiles -and $env:ProgramFiles -ne '') {
  $candidate = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'
  if (Test-Path -LiteralPath $candidate) { $docker = $candidate }
}
if ($docker -eq '') {
  Fail 3 'Docker Desktop is not installed on this machine; the clinic cannot start without it.'
}

# Docker Desktop is a per-user program, not a Windows service: after a reboot it is running only if this user signed in and it started.
$engineUp = $false
for ($attempt = 1; $attempt -le 24; $attempt++) {
  $info = & $docker info --format '{{.ServerVersion}}' 2>&1
  if ($LASTEXITCODE -eq 0) { $engineUp = $true; break }
  if ($attempt -eq 1) {
    Say 'Docker Desktop is not answering yet; starting it if it is installed and waiting (up to 2 minutes)'
    $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path -LiteralPath $desktop) { Start-Process -FilePath $desktop | Out-Null }
  }
  Start-Sleep -Seconds 5
}
if (-not $engineUp) {
  Fail 4 'Docker Desktop did not answer within 2 minutes of sign-in. Open it once, wait for it to say the engine is running, and the clinic will start on the next sign-in - or run this script by hand.'
}
Say ('Docker engine ' + (($info | Out-String).Trim()))

$composeArgs = @('-f', (Join-Path $script:RepoRoot 'deploy\compose.yaml'))
if ($mode -eq 'clinic') { $composeArgs += @('-f', (Join-Path $script:RepoRoot 'deploy\compose.local.yaml')) }
$composeArgs += @('--profile', 'local-services', '--env-file', $envFile)

$services = @('migrate', 'api', 'web')
if ($mode -eq 'clinic') { $services += 'backup' }
Say ('starting: docker compose ... up -d ' + ($services -join ' '))
$savedLocation = (Get-Location).Path
Set-Location -LiteralPath $script:RepoRoot
try {
  $up = & $docker @('compose') @composeArgs @('up', '-d') @services 2>&1
  $upCode = $LASTEXITCODE
}
finally {
  Set-Location -LiteralPath $savedLocation
}
foreach ($line in $up) { Say ('  ' + $line) }
if ($upCode -ne 0) {
  Fail 5 ('docker compose up exited ' + $upCode + '. The lines above are its reason.')
}

$curl = Get-Command curl.exe -ErrorAction SilentlyContinue
if ($null -eq $curl) {
  Fail 6 'curl.exe is not on this machine, so the clinic cannot be proved to answer. Windows 10 1803 and newer ship it.'
}

Say ('waiting up to ' + $TimeoutSeconds + 's for https://' + $name + '/health/ready')
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$ready = $false
$last = ''
$lastCode = 0
$healthArgv = @(Get-HealthCheckArgv -Url ('https://' + $name + '/health/ready'))
while ((Get-Date) -lt $deadline) {
  $body = & $curl.Source @healthArgv 2>&1
  $code = $LASTEXITCODE
  if ($code -eq 0) { $ready = $true; $last = (($body | Out-String).Trim()); break }
  $last = (($body | Out-String).Trim())
  $lastCode = $code
  Start-Sleep -Seconds 10
}
if (-not $ready) {
  # 079 (#545): the sentence names which failure it is, because "did not answer" sent the operator to the trust step whether or not the certificate was
  # the problem. A machine that cannot reach a CRL - every offline clinic - got there on a good certificate.
  $why = ('https://' + $name + '/health/ready did not answer within ' + $TimeoutSeconds + 's')
  if ($lastCode -ne 0) { $why = $why + '. ' + (Get-HealthCheckFailure -ExitCode $lastCode -Output $last) }
  else { $why = $why + ', and no attempt completed' }
  Fail 7 $why
}
Say ('ready: ' + $last)
Say 'the clinic is up'
exit 0
