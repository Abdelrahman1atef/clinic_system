#Requires -Version 5.1
<#
.SYNOPSIS
  The check that stops a setup on a clinic that cannot pair a machine or cannot see its backup service - driven against canned answers, including
  the two refusals it exists for.

.DESCRIPTION
  079. A check that has only ever been run against a healthy clinic proves nothing: the question is whether it says no when a piece is missing. So
  every case here answers as the clinic would, and the two that matter are the two the reported machine produced:

    1. both answered - the check passes;
    2. the pairing request refused with `errors.pairing_unavailable` - the check fails with 2, and its own words say the installation cannot pair;
    3. the backup status answered `not-installed` and the machine has the service, in **two layouts that are answered differently**. With the record
       outside `Recovery\published` - every installation made before #1247 - the account the API runs as cannot stat it, so that answer is the layout
       and the check passes (0). With the record inside `Recovery\published`, which the recovery installer grants the API read on, that answer is the
       grant not having taken, and the check refuses (5) and names the repair. The same answer with no service on the machine is 3, the real failure
       the installer's tenth step would have caused;
    4. the Owner's password refused - 1, because nothing was asked;
    5. no answer at all - 4;
    6. the settings name no record at all - 3, because the clinic reads the same line and would answer `not-installed` on a machine that has the
       service, and the path is not guessed here to paper over it;
    7. the setup itself calls it, after the Owner exists and before it says it is installed.

  And the two that are about the sign-in answer rather than about the clinic, because a canned answer in the wrong shape is how this check passed here
  and failed on a real installation on 2027-01-01: the pairing and backup questions carry the token the sign-in answered with, and a sign-in that answers
  200 without one is refused by the check itself with its own sentence, instead of being asked unauthenticated and answered `401 errors.unauthorized`.

  The transport is one function in the script, so this replaces it: no clinic, no HTTP server, and the answers are the ones a clinic gives.

  Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Check = '',
  [string]$Installer = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Check -eq '') { $Check = Join-Path $PSScriptRoot 'assert-clinic-ready.ps1' }
if ($Installer -eq '') { $Installer = Join-Path $PSScriptRoot '..\..\..\desktop\installer\installer.nsh' }
foreach ($file in @($Check, $Installer)) {
  if (-not (Test-Path -LiteralPath $file)) { Write-Host ('no ' + $file); exit 1 }
}
. $Check

$script:failures = 0
function Check([string]$Name, [bool]$Ok, [string]$Detail = '') {
  if ($Ok) { Write-Host ('ok    ' + $Name) }
  else { $script:failures++; Write-Host ('FAIL  ' + $Name + '  ' + $Detail) }
}

# The clinic, as a table of canned answers. `$script:answers` is keyed by method and path so a case reads as the exchange it is describing.
$script:answers = @{}
$script:seen = @()
# What each call carried, so a case can ask whether the session the sign-in opened was actually presented to the two questions.
$script:tokens = @()
function Invoke-ClinicApi {
  param([string]$Method, [string]$Uri, [string]$Body = '', [string]$Token = '', $Session = $null, [int]$TimeoutSeconds = 60)
  $path = ([uri]$Uri).AbsolutePath
  $script:seen += ($Method + ' ' + $path)
  $script:tokens += ($Method + ' ' + $path + ' ' + $Token)
  $key = $Method + ' ' + $path
  if (-not $script:answers.ContainsKey($key)) {
    return [pscustomobject]@{ Status = 0; Body = 'no answer was canned for ' + $key; Json = $null }
  }
  $canned = $script:answers[$key]
  $json = $null
  if ($canned.Body -ne '') { try { $json = $canned.Body | ConvertFrom-Json } catch { } }
  return [pscustomobject]@{ Status = $canned.Status; Body = $canned.Body; Json = $json }
}

# The machine's own answer about its backup service. **Only the Windows service is stubbed**: the record's path comes out of a real settings file the
# case writes, and the record itself is a real file on the disk, because the defect this guards is a path this script used to spell itself. A case that
# stubbed `Get-MachineBackupState` would agree with any path the script composed, which is exactly how the hardcoded one survived to a lane.
$script:service = $null
# `[CmdletBinding()]` so the script's own `-ErrorAction SilentlyContinue` binds: a plain function would refuse the common parameter, and the check
# would throw where it should be asking a question.
function Get-Service {
  [CmdletBinding()]
  param([string]$Name)
  return $script:service
}

$script:workspace = Join-Path ([System.IO.Path]::GetTempPath()) ('clinic-ready-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $script:workspace -Force | Out-Null
$script:envFile = Join-Path $script:workspace 'Configuration\.env'

<# Writes the clinic's settings file the way `Set-DotEnvValue` does: `KEY=value`, unquoted, one per line. #>
function Write-Settings {
  param([hashtable]$Values)
  $directory = Split-Path -Parent $script:envFile
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
  $lines = @()
  foreach ($key in $Values.Keys) { $lines += ($key + '=' + $Values[$key]) }
  [System.IO.File]::WriteAllText($script:envFile, (($lines -join "`r`n") + "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
}

<#
  The record the recovery installer writes, at the path the settings name - and the settings name a path under this case's own temporary directory,
  which no composed path in the script could have guessed. That is the assertion: the check follows the setting, wherever it points.
#>
function Write-BackupRecord {
  param([string]$Relative = 'Recovery\published\installed.json')
  $marker = Join-Path $script:workspace $Relative
  New-Item -ItemType Directory -Path (Split-Path -Parent $marker) -Force | Out-Null
  [System.IO.File]::WriteAllText($marker, '{"version":1}', (New-Object System.Text.UTF8Encoding($false)))
  return $marker
}

# What the check said, captured so a case can assert on its own words and not only on its exit code.
$script:said = @()
function Say([string]$message) { $script:said += $message }

function Reset-Answers {
  $script:answers = @{}
  $script:seen = @()
  $script:tokens = @()
  $script:said = @()
  # The shape `buildSession` answers with: `data.token`, `data.expires_in`, `data.user`. The canned answer used to say `access_token`, a field this API
  # has never sent, and that is the whole of the 2027-01-01 red: the script read `data.access_token`, got '', presented no header, and the clinic answered
  # the pairing question with `401 errors.unauthorized`. A canned answer the product would not send cannot prove the script reads the product's answer.
  $script:answers['Post /api/v1/auth/login'] = @{ Status = 200; Body = '{"status":"success","message":"Signed in","data":{"token":"test-token","expires_in":900,"user":{"id":"u-1","email":"owner@elnasr.clinic"}}}' }
  $script:answers['Post /api/v1/pairing-codes'] = @{ Status = 201; Body = '{"data":{"code":"ABCD-1234","fingerprint":"AA:BB:CC"}}' }
  $script:answers['Get /api/v1/backups/status'] = @{ Status = 200; Body = '{"data":{"local":{"state":"ok","configured":true,"installed":true}}}' }
}

function Invoke-Case([string]$Address = 'http://clinic.local') {
  return (Invoke-ClinicReadyCheck -Address $Address -Email 'owner@elnasr.clinic' -Password 'Nasr-Clinic-2026' -PasswordFile '' -EnvFile $script:envFile -TimeoutSeconds 5)
}

# 1: both answered, on a machine that has the service and the record the settings name.
Reset-Answers
$script:service = [pscustomobject]@{ Status = 'Running' }
$recordPath = Write-BackupRecord
Write-Settings @{ RECOVERY_INSTALLED_FILE = $recordPath; LOCAL_CA_ROOT = (Join-Path $script:workspace 'Secrets\caddy\pki\authorities\local\root.crt') }
$healthy = Invoke-Case
Check 'a clinic that pairs and knows its backup service passes' ($healthy -eq 0) ('exit ' + $healthy)
Check 'it asked the clinic, in this order: sign in, pairing, backup status' (($script:seen -join ' | ') -eq 'Post /api/v1/auth/login | Post /api/v1/pairing-codes | Get /api/v1/backups/status') ($script:seen -join ' | ')
# The sign-in's token on both questions. Without this the check asks as nobody, and the clinic's 401 reads as a certificate defect.
$asked = @($script:tokens | Where-Object { $_ -notlike '*auth/login*' })
$missingToken = @($asked | Where-Object { -not $_.EndsWith(' test-token') })
Check 'both questions carried the token the sign-in answered with' (($asked.Count -eq 2) -and ($missingToken.Count -eq 0)) ($script:tokens -join ' | ')

# 1b: the sign-in answers, and carries no session token. The check must say so itself rather than ask the clinic as nobody.
Reset-Answers
$script:answers['Post /api/v1/auth/login'] = @{ Status = 200; Body = '{"status":"success","message":"Signed in","data":{"expires_in":900,"user":{"id":"u-1"}}}' }
$noToken = Invoke-Case
Check 'a sign-in that answers without a session token fails the check' ($noToken -eq 1) ('exit ' + $noToken)
Check 'and it says the answer carried no token, rather than sending the reader to the certificate' ((($script:said -join ' ') -match 'WITHOUT A SESSION TOKEN') -and (($script:said -join ' ') -notmatch 'certificate is the cause')) ($script:said -join ' / ')
Check 'and neither question was asked' (($script:seen -join ' | ') -eq 'Post /api/v1/auth/login') ($script:seen -join ' | ')

# 1c: the pairing question comes back 401 - the session was not accepted. That is not the certificate, and the check must not say it is.
Reset-Answers
$script:answers['Post /api/v1/pairing-codes'] = @{ Status = 401; Body = '{"status":"error","message":"Authentication required","reference":"P7RV77JQ"}' }
$unauthorized = Invoke-Case
Check 'a pairing question refused as unauthorized fails as a refusal of the Owner, not as a missing certificate' ($unauthorized -eq 1) ('exit ' + $unauthorized)
Check 'and its own words say the request was refused before the root was looked for' (($script:said -join ' ') -match 'This is not the certificate') ($script:said -join ' / ')

# 2: the pairing refusal - what the reported machine answered.
Reset-Answers
$script:answers['Post /api/v1/pairing-codes'] = @{ Status = 409; Body = '{"error":{"code":"errors.pairing_unavailable"}}' }
$noRoot = Invoke-Case
Check 'a clinic with no root certificate fails the check' ($noRoot -eq 2) ('exit ' + $noRoot)
Check 'and it never got as far as the backup question' (-not ($script:seen -contains 'Get /api/v1/backups/status'))

# 3a: the clinic cannot see its backup service, and the machine has one whose record sits outside `published` - the layout every installation made
# before #1247 has. It must be reported, and it must not refuse the installation.
Reset-Answers
$script:answers['Get /api/v1/backups/status'] = @{ Status = 200; Body = '{"data":{"local":{"state":"not-installed","configured":true,"installed":false}}}' }
$oldLayout = Write-BackupRecord -Relative 'Recovery\installed.json'
Write-Settings @{ RECOVERY_INSTALLED_FILE = $oldLayout }
$blind = Invoke-Case
Check 'a clinic that cannot see a backup service the machine has is reported, not refused' ($blind -eq 0) ('exit ' + $blind)
Check 'and it found the record at the path the settings named, under this case''s own temporary folder' (($script:said -join ' ') -match [regex]::Escape($oldLayout)) ($script:said -join ' / ')
Check 'and it says the record is outside published, so the clinic cannot stat it' (($script:said -join ' ') -match 'not inside Recovery') ($script:said -join ' / ')

# 3a2: the same answer on the newer layout - the record is in `published`, where the recovery installer grants the API read. That answer is a grant that
# did not take, and the installation must not finish on it: the check refuses with its own code and says what to repair.
Reset-Answers
$script:answers['Get /api/v1/backups/status'] = @{ Status = 200; Body = '{"data":{"local":{"state":"not-installed","configured":true,"installed":false}}}' }
$newLayout = Write-BackupRecord -Relative 'Recovery\published\installed.json'
Write-Settings @{ RECOVERY_INSTALLED_FILE = $newLayout }
$blindNew = Invoke-Case
Check 'a clinic that cannot see a record inside published fails the check' ($blindNew -eq 5) ('exit ' + $blindNew + ' / ' + ($script:said -join ' / '))
Check 'and its own words say the read did not take, and what repairs it' ((($script:said -join ' ') -match 'inside Recovery\\published') -and (($script:said -join ' ') -match 'not having taken')) ($script:said -join ' / ')

# 3b: the settings name a record and it is not there. That is a real failure: the installer's backup step did not finish.
Reset-Answers
$script:answers['Get /api/v1/backups/status'] = @{ Status = 200; Body = '{"data":{"local":{"state":"not-installed","configured":true,"installed":false}}}' }
Write-Settings @{ RECOVERY_INSTALLED_FILE = (Join-Path $script:workspace 'Recovery\published\not-written.json') }
$noRecord = Invoke-Case
Check 'a machine whose record the settings name and the disk does not have fails the check' ($noRecord -eq 3) ('exit ' + $noRecord)
Check 'and it quotes the path from the settings' (($script:said -join ' ') -match 'not-written\.json') ($script:said -join ' / ')

# 3c: no service at all. The installer's backup step did not finish.
$script:service = $null
$noBackup = Invoke-Case
Check 'a machine with no backup service at all fails the check' ($noBackup -eq 3) ('exit ' + $noBackup)
$script:service = [pscustomobject]@{ Status = 'Running' }

# 3d: the service is there and the settings name no record. The clinic reads the same line, so it cannot answer either - refused, and the sentence
# says the path is not guessed here. This is the case that would have caught a composed path: with no setting there is nothing to compose it from.
Reset-Answers
$script:answers['Get /api/v1/backups/status'] = @{ Status = 200; Body = '{"data":{"local":{"state":"not-installed","configured":true,"installed":false}}}' }
Write-Settings @{ LOCAL_CA_ROOT = (Join-Path $script:workspace 'root.crt') }
$noSetting = Invoke-Case
Check 'a machine whose settings name no backup record fails the check' ($noSetting -eq 3) ('exit ' + $noSetting)
Check 'and it says the settings name no record rather than looking at a path of its own' (($script:said -join ' ') -match 'DO NOT NAME ITS BACKUP RECORD') ($script:said -join ' / ')

# 3e: the whole point, stated once. The records above live under this case's own temporary folder, at paths no composed path in the script could have
# guessed - so a check that still spelled `Recovery\installed.json` would have failed every one of them with exit 3. That is the case that was missing
# when the hardcoded path reached a lane.
Check 'the machine half reads the record from the settings, not from a path spelled in the script' (($script:workspace -ne '') -and (Test-Path -LiteralPath $oldLayout) -and (($blind -eq 0))) ($oldLayout)

# 4: nothing was asked, because the Owner could not sign in.
Reset-Answers
$script:answers['Post /api/v1/auth/login'] = @{ Status = 401; Body = '{"error":{"code":"errors.invalid_credentials"}}' }
$noLogin = Invoke-Case
Check 'a sign-in that is refused fails the check without asking anything else' ($noLogin -eq 1) ('exit ' + $noLogin)
Check 'and nothing after the sign-in was asked' (($script:seen -join ' | ') -eq 'Post /api/v1/auth/login') ($script:seen -join ' | ')

# 5: the clinic did not answer at all.
$script:answers = @{}
$silent = Invoke-Case
Check 'a clinic that does not answer fails the check' ($silent -eq 4) ('exit ' + $silent)

# 6: the setup calls it, and the call is in the install path.
$installer = [System.IO.File]::ReadAllText($Installer)
Check 'the setup calls the check' ($installer -match 'Call AssertClinicReady')
Check 'the setup runs the script itself' ($installer -match 'assert-clinic-ready\.ps1')
Check 'the setup stops with its own code when the clinic is not ready' ($installer -match 'SetErrorLevel 15')
$ownerAt = $installer.IndexOf('Call CreateOwnerStep')
$readyAt = $installer.IndexOf('Call AssertClinicReady')
$recordAt = $installer.IndexOf('write-installation-record.ps1')
Check 'the check runs after the Owner exists' (($ownerAt -gt 0) -and ($readyAt -gt $ownerAt))
Check 'and before the version record that says this machine is installed' (($recordAt -gt 0) -and ($readyAt -lt $recordAt))

Remove-Item -LiteralPath $script:workspace -Recurse -Force -ErrorAction SilentlyContinue

if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'every case holds'
exit 0
