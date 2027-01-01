#Requires -Version 5.1
<#
.SYNOPSIS
  The clinic, asked the two questions its own screens ask - can it hand a second machine a root to trust, and does it know that its backup service
  is installed - with a refusal for each that stops the installation.

.DESCRIPTION
  079. An installation is not "done" because its files are on disk and its services are Running. The two pieces that make a machine a *host* are
  written after the API and the worker have started, into the `.env` those two processes load once at startup (`node --env-file`):

    LOCAL_CA_ROOT             the gateway's own root, written by native-stack step 3, and read by the API when it mints a pairing code
    RECOVERY_INSTALLED_FILE   the marker the recovery installer writes, and read by the API when it answers the Clinic Data screen

  A process started before those lines existed never learns them, so the clinic serves, signs in, refuses to pair a machine and reports no backup
  service - on a machine where both are present. That is what this file is for: it asks the running API, as the Owner, the two questions the
  screens ask, and it fails the installation when either answer is the refusal.

  It is called from two places, and both calls have to be able to fail:

    - `desktop/installer/installer.nsh`, after the Owner exists and the certificate is trusted, before the setup says it is installed;
    - `.github/workflows/windows-installer.yml`, immediately after the setup has run and before anything restarts a service - the restart is what
      hid this defect for two releases.

  **What it asserts about the backup service, and what it only reports.** It asserts that the *machine* has one: `clinic-recovery` is registered and
  the record the installer writes is on the disk, at the path the clinic's own settings name. What it does with the *clinic's* answer depends on the
  layout, and it says which one it found: a record outside `Recovery\published` (everything before #1247) is one the API cannot stat, so a
  `not-installed` there is the layout and the check passes; a record inside `Recovery\published` is one the API is granted read on, so a
  `not-installed` there is a grant that did not take, and the check refuses the installation.

  **No path in here is spelled by this file.** The record the API reads and the certificate it mints a code from are both named in the clinic's own
  settings - `RECOVERY_INSTALLED_FILE` and `LOCAL_CA_ROOT` in the `.env` the API loads at startup - and those two lines are written by the scripts that
  own the files. `Recovery\installed.json` was the marker until #1247 moved it into `Recovery\published`; a check that spelled the path itself refused
  a healthy machine on the newer layout with "the record it writes when it is installed is not there", which is the same class of defect as the ones
  this whole stack closes, reintroduced inside the check that proves the stack works.

  Exit codes, which the caller turns into its own sentence:
    0  both answered as an installation should
    1  the Owner's authority was not there, so neither question was answered: the sign-in was refused, the sign-in answered without a session token,
       or the clinic did not accept the session it had just opened (`errors.unauthorized` / `errors.account_inactive` on the question itself)
    2  the clinic refused to mint a pairing code: it has no root certificate to register a machine with
    3  **the machine**'s backup service cannot be established: `clinic-recovery` is not registered, or the record it writes is not at the path the
       settings name, or the settings name no record at all - a configuration the clinic reads too, so it would answer `not-installed` as well. This
       is not a statement about what the clinic can see: an installation whose record sits outside `Recovery\published` reports `not-installed` on a
       healthy machine, and this check does not refuse an installation for that. See the note above the backup half
    4  the clinic did not answer at all
    5  the clinic cannot see a backup service this machine has, on the layout where it can read the record: the read the recovery installer grants did
       not take, which is the failure this check exists to catch rather than a layout to tolerate

  Dot-sourcing this file is how `test-assert-clinic-ready.ps1` drives it: the transport is one function, so a case replaces `Invoke-ClinicApi` and
  asks what the check does with a refusal, instead of needing a clinic.
#>
param(
  [string]$Address = 'https://clinic.local',
  [string]$Email = '',
  [string]$Password = '',
  # The setup keeps the Owner's password in a file, never in an argument list that a process list would show. Either this or -Password.
  [string]$PasswordFile = '',
  # The clinic's own settings file: the one the API loads at startup, and the only place the two paths this check asks about are written down. The
  # setup passes its own `${CLINIC_ENV}`; the default is the product's fixed root, for a run by hand.
  [string]$EnvFile = 'C:\ProgramData\Kelancare\Configuration\.env',
  [int]$TimeoutSeconds = 60
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Say([string] $message) { Write-Host $message }

<#
  One call to the clinic. Never throws: the status, the body and the parsed body are the answer, because a refusal is a case here rather than an
  error - the whole point of the file is to say which refusal it was.
#>
function Invoke-ClinicApi {
  param(
    [string]$Method,
    [string]$Uri,
    [string]$Body = '',
    # The session the sign-in opened, presented as the clinic reads it. See the note where it is first passed.
    [string]$Token = '',
    $Session = $null,
    [int]$TimeoutSeconds = 60
  )
  $result = [ordered]@{ Status = 0; Body = ''; Json = $null }
  try {
    $parameters = @{ Method = $Method; Uri = $Uri; TimeoutSec = $TimeoutSeconds; UseBasicParsing = $true; ErrorAction = 'Stop' }
    if ($Body -ne '') { $parameters['Body'] = $Body; $parameters['ContentType'] = 'application/json' }
    # `authenticate` reads the `Authorization: Bearer <token>` header and nothing else - the cookie the sign-in sets is the refresh cookie, and no
    # route accepts it in place of the header. So the token goes on the request here, named on the parameter that takes it, rather than into a
    # session object's header table where the next reader has to trust that the cmdlet merges it.
    if ($Token -ne '') { $parameters['Headers'] = @{ Authorization = 'Bearer ' + $Token } }
    if ($null -ne $Session) { $parameters['WebSession'] = $Session }
    $response = Invoke-WebRequest @parameters
    $result.Status = [int]$response.StatusCode
    $result.Body = [string]$response.Content
  }
  catch {
    try { $result.Status = [int]$_.Exception.Response.StatusCode } catch { $result.Status = 0 }
    try {
      $stream = $_.Exception.Response.GetResponseStream()
      if ($null -ne $stream) { $result.Body = (New-Object System.IO.StreamReader($stream)).ReadToEnd() }
    }
    catch { }
  }
  if ($result.Body -ne '') { try { $result.Json = $result.Body | ConvertFrom-Json } catch { } }
  return [pscustomobject]$result
}

<# The value at `data.<name>` in an answer, or '' - the API wraps every success in `data`. #>
function Get-AnswerValue {
  param($Answer, [string]$Name)
  if ($null -eq $Answer -or $null -eq $Answer.Json) { return '' }
  $body = $Answer.Json
  if (-not ($body.PSObject.Properties.Name -contains 'data')) { return '' }
  $data = $body.data
  if ($null -eq $data) { return '' }
  if (-not ($data.PSObject.Properties.Name -contains $Name)) { return '' }
  return [string]$data.$Name
}

<# One key out of the clinic's settings file, or '' - read the way the writers write it: `Set-DotEnvValue` writes `KEY=value`, unquoted, one per line. #>
function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  if ($Path -eq '' -or -not (Test-Path -LiteralPath $Path)) { return '' }
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

<#
  What the machine says about its backup service, asked directly: the Windows service, and the record the installer writes when it registers it. A
  function of its own so a case can drive a machine that has one and a machine that does not, without needing either.

  The record's path is **read, not spelled**: `install-recovery-service.ps1` writes the marker and then writes the path it wrote into
  `RECOVERY_INSTALLED_FILE`, which is the same line `local-recovery.ts` reads to answer the Clinic Data screen. A path composed here would agree with
  that line until the day the marker moved - which it did, from `Recovery\installed.json` to `Recovery\published\installed.json` in #1247.
#>
function Get-MachineBackupState {
  param([string]$EnvFile)
  $marker = Get-DotEnvValue -Path $EnvFile -Key 'RECOVERY_INSTALLED_FILE'
  $service = Get-Service -Name 'clinic-recovery' -ErrorAction SilentlyContinue
  $status = ''
  if ($null -ne $service) { $status = [string]$service.Status }
  return [pscustomobject]@{
    Service = $service
    Status = $status
    Marker = $marker
    # The settings named a record at all. False is not "no backup service": it is a configuration that cannot answer either way.
    Named = ($marker -ne '')
    MarkerThere = (($marker -ne '') -and (Test-Path -LiteralPath $marker))
  }
}

<#
  The check itself, as a function so a case can drive it: the Owner signs in, the clinic is asked for a pairing code and for its backup service,
  and the answer is the exit code the caller turns into a sentence.
#>
function Invoke-ClinicReadyCheck {
  param(
    [string]$Address,
    [string]$Email,
    [string]$Password,
    [string]$PasswordFile,
    [string]$EnvFile = 'C:\ProgramData\Kelancare\Configuration\.env',
    [int]$TimeoutSeconds
  )

  if ($Email -eq '') { Say 'assert-clinic-ready: no Owner address was given, so the clinic was not asked'; return 1 }
  if ($Password -eq '' -and $PasswordFile -ne '') {
    if (-not (Test-Path -LiteralPath $PasswordFile)) { Say ('assert-clinic-ready: the file naming the Owner''s password is not there: ' + $PasswordFile); return 1 }
    $Password = ([System.IO.File]::ReadAllText($PasswordFile)).Trim()
  }
  if ($Password -eq '') { Say 'assert-clinic-ready: no Owner password was given, so the clinic was not asked'; return 1 }

  $base = $Address.TrimEnd('/')

  # Windows PowerShell 5.1 asks for TLS 1.2 explicitly. The clinic's own root is trusted by this machine by the time the setup calls this (the
  # trust step runs first), so nothing here weakens the check.
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

  # 1. The Owner's own sign-in, over the clinic's address, exactly as the person at the screen does it. The answer carries the session's access token
  #    at `data.token` (see `buildSession` in `server/src/modules/auth/auth.service.ts`: `token`, `expires_in`, `user` - there is no `access_token`),
  #    and the two questions below carry it as `Authorization: Bearer`. The cookie this call also sets is the refresh cookie: it is kept for the shape
  #    of the exchange, and it opens no route.
  $session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  $login = Invoke-ClinicApi -Method 'Post' -Uri ($base + '/api/v1/auth/login') -Body (@{ identifier = $Email; password = $Password } | ConvertTo-Json -Compress) -Session $session -TimeoutSeconds $TimeoutSeconds
  if ($login.Status -eq 0) {
    Say ('assert-clinic-ready: the clinic did not answer at ' + $base + ': ' + $login.Body)
    return 4
  }
  if ($login.Status -lt 200 -or $login.Status -ge 300) {
    Say ('assert-clinic-ready: the Owner could not sign in at ' + $base + ' (HTTP ' + $login.Status + '): ' + $login.Body)
    return 1
  }
  $token = Get-AnswerValue -Answer $login -Name 'token'
  if ($token -eq '') {
    Say ''
    Say 'THE CLINIC SIGNED IN WITHOUT A SESSION TOKEN.'
    Say ('  The sign-in answered HTTP ' + $login.Status + ', and its answer carried nothing at data.token, so neither question below could be asked as the Owner:')
    Say ('  ' + $login.Body)
    Say '  This is the check failing to read the clinic, not the clinic refusing. Every authenticated route here is opened by the `Authorization: Bearer`'
    Say '  header, and the sign-in answer carries that token at `data.token`. A check that went on to ask anyway would be refused with a 401 that names'
    Say '  none of this.'
    return 1
  }
  Say ('assert-clinic-ready: signed in as ' + $Email)

  # 2. Can this installation hand another machine a root to trust? The screen's "Pair a machine" is this call.
  $code = Invoke-ClinicApi -Method 'Post' -Uri ($base + '/api/v1/pairing-codes') -Body '{}' -Token $token -Session $session -TimeoutSeconds $TimeoutSeconds
  if ($code.Status -eq 0) {
    Say ('assert-clinic-ready: the clinic did not answer the pairing request: ' + $code.Body)
    return 4
  }
  if ($code.Status -lt 200 -or $code.Status -ge 300) {
    Say ''
    Say 'THIS INSTALLATION CANNOT PAIR A SECOND MACHINE.'
    Say '  The clinic answered the request to mint a pairing code with a refusal:'
    Say ('  HTTP ' + $code.Status + ' ' + $code.Body)
    # The status says which family the refusal belongs to, and the families are repaired in different places. The certificate's own refusals are 409,
    # one sentence each for the four states `device.fingerprint.ts` tells apart. A 401 or a 403 is the clinic refusing the request before it looks for
    # a root at all: no session, an account that is not active, or no grant to write the clinic's settings. Pointing an operator at the certificate for
    # one of those costs a run - it is exactly what this check did on 2027-01-01, when the refusal was `errors.unauthorized` on a request that carried
    # no token, and its own words sent the reader to look at a certificate that was never opened.
    if ($code.Status -eq 401 -or $code.Status -eq 403) {
      Say '  This is not the certificate. The clinic refused the request itself, before it looked for a root, so what is missing is the Owner''s authority'
      Say '  on this call: the session the sign-in opened was not accepted, or the account does not hold the grant that mints a pairing code'
      Say '  (organization:write). The answer above says which.'
      return 1
    }
    # The certificate's own path is `LOCAL_CA_ROOT`, written by `native-stack.ps1` and read by `device.fingerprint.ts` - the same line the clinic
    # reads. It is quoted from the settings here rather than spelled, for the reason the backup record's path is.
    $caRoot = Get-DotEnvValue -Path $EnvFile -Key 'LOCAL_CA_ROOT'
    if ($caRoot -eq '') { $caRoot = '(no LOCAL_CA_ROOT in ' + $EnvFile + ')' }
    Say '  The certificate is the cause, and the answer above names which of the four states it is in:'
    Say ('  unset    no root of its own - a hosted clinic, or an installed one whose settings carry no LOCAL_CA_ROOT (' + $EnvFile + '). The repair is to')
    Say '           restart clinic-api once that line is written, which the install does itself.'
    Say '  missing  the setting is there and no file is: the gateway never issued a root, and the gateway''s own log says why.'
    Say ('  denied   the certificate is at ' + $caRoot + ' and the account the API runs as may not')
    Say '           read it. An administrator repairs that by granting `NT SERVICE\clinic-api` read on that one file - the private key beside it is not'
    Say '           needed, and a restart cannot help.'
    Say '  invalid  it is readable and it is not a certificate.'
    return 2
  }
  Say ('assert-clinic-ready: a pairing code was minted for root ' + (Get-AnswerValue -Answer $code -Name 'fingerprint'))

  # 3. Does this installation know about the backup service the installer registered? The Clinic Data screen's own call.
  $status = Invoke-ClinicApi -Method 'Get' -Uri ($base + '/api/v1/backups/status') -Token $token -Session $session -TimeoutSeconds $TimeoutSeconds
  if ($status.Status -eq 0) {
    Say ('assert-clinic-ready: the clinic did not answer the backup status request: ' + $status.Body)
    return 4
  }
  if ($status.Status -lt 200 -or $status.Status -ge 300) {
    Say ''
    Say 'THIS INSTALLATION CANNOT SAY WHETHER ITS BACKUPS ARE RUNNING.'
    Say ('  The clinic answered the backup status request with HTTP ' + $status.Status + ' ' + $status.Body)
    Say '  This is not a failed backup: the question itself was refused, so nothing is known about the backups.'
    return 3
  }
  $localState = ''
  if ($null -ne $status.Json -and ($status.Json.PSObject.Properties.Name -contains 'data') -and $null -ne $status.Json.data) {
    $data = $status.Json.data
    if ($data.PSObject.Properties.Name -contains 'local' -and $null -ne $data.local) {
      if ($data.local.PSObject.Properties.Name -contains 'state') { $localState = [string]$data.local.state }
    }
  }
  if ($localState -eq '') {
    Say ''
    Say 'THE CLINIC DID NOT SAY WHAT ITS BACKUP SERVICE IS.'
    Say '  The backup status answered without the local service section. That is not a failed backup and it is not a refusal; it means this check'
    Say '  cannot read the backup half from the clinic, so it asks the machine instead, below.'
  }
  if ($localState -eq 'not-installed' -or $localState -eq '') {
    # **Why this half asks the machine.** `serviceInstalled()` in `local-recovery.ts` is `fs.existsSync` on the record `RECOVERY_INSTALLED_FILE` names,
    # and that record's directory decides what the clinic can answer. Before #1247 it sat at the root of `Recovery`, which the recovery installer closes
    # to everyone but Administrators, SYSTEM, the service and the installing account - so the API's `existsSync` answered false and a registered,
    # running backup service read as "not installed" on every real installation. #1247 writes it into `Recovery\published`, which the API is granted
    # read on, so on that layout the clinic answers for itself and a `not-installed` here is a defect rather than a layout.
    #
    # This check cannot tell the two apart from the answer alone, so it reports the clinic's answer and decides on the machine's: the service has to be
    # registered, and the record has to be at the path the settings name. Refusing on the clinic's answer would refuse every installation made before
    # #1247; asserting nothing would pass a machine whose configuration names no record at all.
    $machine = Get-MachineBackupState -EnvFile $EnvFile
    if ($null -eq $machine.Service) {
      Say ''
      Say 'THIS MACHINE HAS NO BACKUP SERVICE.'
      Say '  The Windows service clinic-recovery is not registered on this machine.'
      Say '  Nothing is being backed up here. The installer''s backup step did not finish, and running the setup again retries it and keeps the clinic.'
      return 3
    }
    if (-not $machine.Named) {
      Say ''
      Say 'THE CLINIC''S SETTINGS DO NOT NAME ITS BACKUP RECORD.'
      Say ('  clinic-recovery is registered (' + $machine.Status + ') on this machine, and ' + $EnvFile + ' carries no RECOVERY_INSTALLED_FILE line.')
      Say '  The clinic reads that line to answer whether a backup service is installed, so without it the clinic answers "not installed" on a machine'
      Say '  that has one, and this check has no path to look at either. Running the setup again writes the line.'
      Say '  The path is not guessed here on purpose: the installer that writes the record is the only thing that knows where it is, and a path composed'
      Say '  in this file would agree with it until the day the record moved - which is what happened to the path this check used to spell.'
      return 3
    }
    if (-not $machine.MarkerThere) {
      Say ''
      Say 'THIS MACHINE HAS NO BACKUP SERVICE.'
      Say ('  clinic-recovery is registered (' + $machine.Status + '), and the record it writes when it is installed is not there: ' + $machine.Marker)
      Say '  That is the path the clinic''s own settings name (RECOVERY_INSTALLED_FILE), so the clinic would answer "not installed" too.'
      Say '  Nothing is being backed up here. The installer''s backup step did not finish, and running the setup again retries it and keeps the clinic.'
      return 3
    }
    $markerDirectory = Split-Path -Leaf (Split-Path -Parent $machine.Marker)
    Say ''
    Say ('  the clinic reports "' + $localState + '" for its backup service, and the machine says otherwise: clinic-recovery is ' + $machine.Status + ' and its record is at ' + $machine.Marker)
    if ($markerDirectory -eq 'published') {
      # **This one does not pass.** The record is inside the directory `install-recovery-service.ps1` grants the API read on (#1247,
      # `Add-DirectoryAcl -Path $publishedDir -Grant $apiRead`), and the clinic is running and answering. A `not-installed` here is not a layout this
      # check has to tolerate: it is that read not having taken, which is the same shape of failure the certificate half refuses. A host that cannot show
      # a machine its own backups is not a host, and an installation that finishes on that answer is the defect this file was written for.
      Say '  The record is inside Recovery\published, which the recovery installer grants the API read on, so this is not the old layout: it is that read'
      Say '  not having taken. The clinic is running, the record is where the settings say, and the clinic answers that there is no backup service here.'
      Say '  The repair is the recovery service''s own installer, which writes that grant and then asks the account whether it can open the file: running'
      Say '  the setup again reaches it and keeps the clinic.'
      return 5
    }
    Say '  The record is not inside Recovery\published, so the account the API runs as cannot stat it and the clinic cannot answer for itself. That is'
    Say '  the layout every installation made before #1247 has, and it is not a failed backup: this check does not refuse a clinic for it.'
    Say 'assert-clinic-ready: the backup service is installed on this machine, and the clinic cannot yet see it'
    return 0
  }
  Say 'assert-clinic-ready: both pieces are in place and the running clinic sees them'
  return 0
}

# Dot-sourcing this file is how a case drives the functions above; running it is how the installation asks the clinic.
if ($MyInvocation.InvocationName -ne '.') {
  exit (Invoke-ClinicReadyCheck -Address $Address -Email $Email -Password $Password -PasswordFile $PasswordFile -EnvFile $EnvFile -TimeoutSeconds $TimeoutSeconds)
}
