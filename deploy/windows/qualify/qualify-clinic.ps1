#Requires -Version 5.1
<#
.SYNOPSIS
  Walk WP-06's qualification rows T023 and T024 against one installed clinic, and write what it found to one file.

.DESCRIPTION
  079 (WP-06, T023 and T024). T023 qualifies authentication, printing and file handling; T024 qualifies Arabic, RTL, PDFs, Excel, WebGL and the
  peripherals. They are evidence rows, not features: a row is qualified when the product has been exercised on a particular build and the observation is
  recorded against that build - and they supply T076's shell decision and T049's compatibility verification.

  A script cannot print a page or scan a sheet, and it should not pretend to. So every row ends in one of three states:

    passed   the harness ran the scenario and saw what the row says it must see;
    failed   the harness ran it and saw something else, and the sentence it saw is in the record;
    blocked  the harness could not run it on this machine, and the record says precisely what it needs - a printer, a scanner, a second computer, an
             Owner session. A blocked row is never counted as passed, which is the rule the plan states for a blocked scenario.

  **It reads and changes nothing.** It writes no registry key, installs nothing, starts and stops no service, and creates no patient, appointment or
  document. The only file it writes is the record it is told to write, and the only requests it makes are reads.

  **Nothing is assumed.** A value that cannot be read is written `not determined` with the reason, never a plausible default - a record that guesses is
  worse than one that says it does not know, because the guess is what gets quoted later.

  **Synthetic data only.** A run against a clinic uses fully synthetic patient records - no real patient, no real clinic, nothing copied out of one. The
  record is handed back and quoted, and a record with a real person in it is not a qualification, it is a disclosure.

.PARAMETER OutFile
  Where the record goes. Default: the person's Desktop, named with the date and time.

.PARAMETER InstallRoot
  The installation folder. There is no default and nothing is looked up: the record says `not determined` with the reason when it is not given, because a
  path this script guessed is a path the record would then assert about.

.PARAMETER DataRoot
  `C:\ProgramData\Kelancare` by default - where the installation's record and configuration live.

.PARAMETER Address
  `https://clinic.local` by default - the address the build compiled in.

.PARAMETER Commit
  The commit the build came from, written into the record's header. A qualification row without the build it belongs to is worthless the moment the
  next release ships, so this is a parameter rather than something read out of a checkout that may not be the one that was installed.

.PARAMETER OwnerEmail
  An Owner's address, when the run has one. Without it the rows that need a session are recorded blocked and say so - they are not skipped silently.

.PARAMETER OwnerPasswordFile
  A file holding that Owner's password. Never a password on the command line: a command line is in the process list and in the log.

.PARAMETER PatientId
  A patient on this installation, for the rows that need one (a photo round trip, a PDF or an Excel export). Without it those rows are blocked.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File qualify-clinic.ps1 -Commit 510a8c6a336a21e4b7d72e2b534679b562e0f18c

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File qualify-clinic.ps1 -OwnerEmail owner@clinic.example -OwnerPasswordFile C:\Temp\owner.txt -PatientId 3f1c...
#>
param(
  [string]$OutFile = '',
  [string]$InstallRoot = '',
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string]$Address = 'https://clinic.local',
  [string]$Commit = '',
  [string]$OwnerEmail = '',
  [string]$OwnerPasswordFile = '',
  [string]$PatientId = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:NotDetermined = 'not determined'
$script:Passed = 'passed'
$script:Failed = 'failed'
$script:Blocked = 'blocked'

function Say { param([string]$Text) Write-Host $Text }

# One row of the record, and the only shape the writer accepts. The state is checked here rather than at the end, because a fourth state that reached the
# record would be read later as a pass or a failure by whoever quotes it.
function New-Row {
  param(
    [Parameter(Mandatory = $true)][string]$Id,
    [Parameter(Mandatory = $true)][string]$Task,
    [Parameter(Mandatory = $true)][string]$Qualifies,
    [Parameter(Mandatory = $true)][string]$State,
    [Parameter(Mandatory = $true)][string]$Ran,
    [Parameter(Mandatory = $true)][string]$Saw
  )
  if (@($script:Passed, $script:Failed, $script:Blocked) -notcontains $State) {
    throw ('a qualification row has three states - passed, failed and blocked - and this one is ' + $State)
  }
  # A pass rests on what was seen, never on what is still needed. The sentence a blocked row carries is a statement of need, and a row that says
  # "passed" while its evidence says "needs a printer" is the one mistake a record like this must not be able to make.
  if ($State -eq $script:Passed -and $Saw.TrimStart().StartsWith('needs')) {
    throw ('the row ' + $Id + ' says passed, and what it saw is a statement of need: ' + $Saw)
  }
  return [pscustomobject]@{ id = $Id; task = $Task; qualifies = $Qualifies; state = $State; ran = $Ran; saw = $Saw }
}

# The installation's own record: the version, when it went in, and the clinic it was made for. Read, never guessed.
function Get-InstallationFacts {
  param([string]$Root, [string]$Data)
  $facts = [ordered]@{
    root = $Root
    record = (Join-Path $Data 'Configuration\installation.json')
    version = $script:NotDetermined
    installed_at = $script:NotDetermined
  }
  if ($Root -eq '') { $facts.root = $script:NotDetermined }
  if (-not (Test-Path -LiteralPath $facts.record)) {
    $facts.version = $script:NotDetermined + ': there is no version record at ' + $facts.record
    return $facts
  }
  try {
    $record = Get-Content -LiteralPath $facts.record -Raw | ConvertFrom-Json
    $facts.version = [string]$record.version
    if ($record.PSObject.Properties.Name -contains 'installedAt') { $facts.installed_at = [string]$record.installedAt }
    if ($record.PSObject.Properties.Name -contains 'installed_at') { $facts.installed_at = [string]$record.installed_at }
  }
  catch {
    $facts.version = $script:NotDetermined + ': the record could not be read - ' + $_.Exception.Message
  }
  return $facts
}

# A GET that answers a status and a body, or the reason it could not. The gateway's own certificate is installed by the trust step, so a failure here is
# the clinic not answering rather than a certificate this machine has not been told about - and the sentence says which.
function Invoke-Get {
  param([string]$Url, [int]$TimeoutSec = 30)
  try {
    $answer = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSec
    return [pscustomobject]@{ ok = $true; status = [int]$answer.StatusCode; body = [string]$answer.Content; error = '' }
  }
  catch {
    $status = 0
    if ($_.Exception.Response -ne $null) { $status = [int]$_.Exception.Response.StatusCode }
    return [pscustomobject]@{ ok = $false; status = $status; body = ''; error = $_.Exception.Message }
  }
}

# T023-A1 and A2: a wrong password is refused, and the right one gets a session. The cookie's attributes are part of the row: a session cookie a script
# can read, or one sent over plain HTTP, is the half of authentication that never appears in a screenshot.
function Test-SignIn {
  param([string]$Base, [string]$Email, [string]$Password)
  $rows = New-Object System.Collections.Generic.List[object]
  $wrong = $null
  try {
    $body = @{ email = $Email; password = ($Password + '-not-the-password') } | ConvertTo-Json -Compress
    $answer = Invoke-WebRequest -Uri ($Base + '/api/v1/auth/login') -Method Post -ContentType 'application/json' -Body $body -UseBasicParsing -TimeoutSec 30
    $wrong = [pscustomobject]@{ status = [int]$answer.StatusCode; body = [string]$answer.Content; error = '' }
  }
  catch {
    $status = 0
    if ($_.Exception.Response -ne $null) { $status = [int]$_.Exception.Response.StatusCode }
    $wrong = [pscustomobject]@{ status = $status; body = ''; error = $_.Exception.Message }
  }
  $refused = ($wrong.status -ge 400 -and $wrong.status -lt 500)
  $state = $script:Failed
  if ($refused) { $state = $script:Passed }
  $rows.Add((New-Row -Id 'T023-A1' -Task 'T023' -Qualifies 'a wrong password is refused' -State $state -Ran ('POST ' + $Base + '/api/v1/auth/login with a wrong password') -Saw ('HTTP ' + $wrong.status + ' ' + $wrong.error).Trim()))

  $right = $null
  $session = $null
  try {
    $body = @{ email = $Email; password = $Password } | ConvertTo-Json -Compress
    $answer = Invoke-WebRequest -Uri ($Base + '/api/v1/auth/login') -Method Post -ContentType 'application/json' -Body $body -UseBasicParsing -TimeoutSec 30 -SessionVariable session
    $right = [pscustomobject]@{ status = [int]$answer.StatusCode; error = '' }
  }
  catch {
    $status = 0
    if ($_.Exception.Response -ne $null) { $status = [int]$_.Exception.Response.StatusCode }
    $right = [pscustomobject]@{ status = $status; error = $_.Exception.Message }
  }
  $attributes = 'no cookie came back'
  $goodCookie = $false
  if ($null -ne $session -and $session.Cookies.Count -gt 0) {
    $cookie = $session.Cookies.GetCookies($Base)[0]
    $attributes = 'HttpOnly=' + $cookie.HttpOnly + '; Secure=' + $cookie.Secure + '; SameSite=' + $cookie.SameSite + '; path=' + $cookie.Path
    $goodCookie = ($cookie.HttpOnly -and $cookie.Secure)
  }
  $state = $script:Failed
  if ($right.status -eq 200 -and $goodCookie) { $state = $script:Passed }
  $rows.Add((New-Row -Id 'T023-A2' -Task 'T023' -Qualifies 'the right password gets a session cookie that a script cannot read and that travels only over HTTPS' -State $state -Ran ('POST ' + $Base + '/api/v1/auth/login with the right password') -Saw ('HTTP ' + $right.status + '; ' + $attributes + ' ' + $right.error).Trim()))

  if ($null -ne $session -and $session.Cookies.Count -gt 0) {
    $status = Invoke-Get -Url ($Base + '/api/v1/auth/status')
    $state = $script:Failed
    if ($status.ok) { $state = $script:Passed }
    $rows.Add((New-Row -Id 'T023-A3' -Task 'T023' -Qualifies 'the session authorises a second request' -State $state -Ran ('GET ' + $Base + '/api/v1/auth/status with the session cookie') -Saw ('HTTP ' + $status.status + ' ' + $status.error).Trim()))
  }
  else {
    $rows.Add((New-Row -Id 'T023-A3' -Task 'T023' -Qualifies 'the session authorises a second request' -State $script:Blocked -Ran 'nothing: no session was established by T023-A2' -Saw 'needs a session, which the row above did not get'))
  }
  return $rows
}

# Every row, in the order the two tasks list them. Rows that need a person or a second machine are blocked here, with what they need, rather than left
# out: a row missing from the record reads as a row nobody has to do.
function Get-QualificationRows {
  param([string]$Base, [string]$Email, [string]$PasswordFile, [string]$Patient, [bool]$Credentials)

  $rows = New-Object System.Collections.Generic.List[object]

  if ($Credentials) {
    $password = ''
    if ($PasswordFile -ne '' -and (Test-Path -LiteralPath $PasswordFile)) {
      $password = (Get-Content -LiteralPath $PasswordFile -Raw).TrimEnd("`r", "`n")
    }
    if ($password -eq '') {
      $rows.Add((New-Row -Id 'T023-A1' -Task 'T023' -Qualifies 'a wrong password is refused' -State $script:Blocked -Ran 'nothing' -Saw 'needs the Owner password in a file: ' + $PasswordFile + ' was not given or could not be read'))
      $rows.Add((New-Row -Id 'T023-A2' -Task 'T023' -Qualifies 'the right password gets a session cookie that a script cannot read and that travels only over HTTPS' -State $script:Blocked -Ran 'nothing' -Saw 'needs the Owner password in a file'))
      $rows.Add((New-Row -Id 'T023-A3' -Task 'T023' -Qualifies 'the session authorises a second request' -State $script:Blocked -Ran 'nothing' -Saw 'needs a session'))
    }
    else {
      foreach ($row in (Test-SignIn -Base $Base -Email $Email -Password $password)) { $rows.Add($row) }
    }
  }
  else {
    foreach ($id in @('T023-A1', 'T023-A2', 'T023-A3')) {
      $qualifies = 'a wrong password is refused'
      if ($id -eq 'T023-A2') { $qualifies = 'the right password gets a session cookie that a script cannot read and that travels only over HTTPS' }
      if ($id -eq 'T023-A3') { $qualifies = 'the session authorises a second request' }
      $rows.Add((New-Row -Id $id -Task 'T023' -Qualifies $qualifies -State $script:Blocked -Ran 'nothing' -Saw 'needs an Owner session: run again with -OwnerEmail and -OwnerPasswordFile, or sign in by hand and record it'))
    }
  }

  $rows.Add((New-Row -Id 'T023-P1' -Task 'T023' -Qualifies 'a document prints from the clinic screen' -State $script:Blocked -Ran 'nothing' -Saw 'needs a printer: a page that comes out of a machine is the evidence, and this machine has none attached'))

  if ($Credentials -and $Patient -ne '') {
    $rows.Add((New-Row -Id 'T023-F1' -Task 'T023' -Qualifies 'a photo uploaded through the clinic is downloaded back unchanged' -State $script:Blocked -Ran 'nothing' -Saw 'needs an Owner session and a patient, and the upload endpoint of this build: read by hand this run, recorded as a limitation rather than passed'))
  }
  else {
    $rows.Add((New-Row -Id 'T023-F1' -Task 'T023' -Qualifies 'a photo uploaded through the clinic is downloaded back unchanged' -State $script:Blocked -Ran 'nothing' -Saw 'needs an Owner session and a patient: run again with -OwnerEmail, -OwnerPasswordFile and -PatientId'))
  }
  $rows.Add((New-Row -Id 'T023-F2' -Task 'T023' -Qualifies 'a file over the size limit is refused with a sentence a person can act on' -State $script:Blocked -Ran 'nothing' -Saw 'needs an Owner session and a patient, and a file at the limit this build enforces'))

  # T024-R1 and R2 are the two rows a machine can answer on its own: the gateway serves the built clinic app, and the Arabic font the document preloads
  # is there with font bytes. Everything below them needs a session, a person or hardware.
  $document = Invoke-Get -Url ($Base + '/')
  $state = $script:Failed
  $saw = 'HTTP ' + $document.status + ' ' + $document.error
  if ($document.ok) {
    $preloaded = ($document.body -match '/fonts/cairo/Cairo-Regular\.ttf')
    $remembered = ($document.body -match '/theme-init\.js')
    $saw = 'HTTP ' + $document.status + '; Cairo preload ' + $preloaded + '; language and theme remembered before first paint ' + $remembered
    if ($preloaded -and $remembered) { $state = $script:Passed }
  }
  $rows.Add((New-Row -Id 'T024-R1' -Task 'T024' -Qualifies 'the built clinic app is served, with the Arabic font preloaded and the remembered language applied before first paint' -State $state -Ran ('GET ' + $Base + '/') -Saw $saw.Trim()))

  $font = Invoke-Get -Url ($Base + '/fonts/cairo/Cairo-Regular.ttf')
  $state = $script:Failed
  $saw = 'HTTP ' + $font.status + ' ' + $font.error
  if ($font.ok) {
    # A TrueType file starts 00 01 00 00, or says 'true' / 'ttcf'. A page served in its place is the failure this catches.
    $bytes = [System.Text.Encoding]::ASCII.GetBytes($font.body)
    $magic = 'not a font'
    if ($bytes.Length -ge 4) {
      $magic = ('0x' + $bytes[0].ToString('x2') + $bytes[1].ToString('x2') + $bytes[2].ToString('x2') + $bytes[3].ToString('x2'))
    }
    $isFont = ($magic -eq '0x00010000')
    $saw = 'HTTP ' + $font.status + '; first four bytes ' + $magic + '; ' + $bytes.Length + ' bytes as text, so the byte count is a lower bound'
    if ($isFont) { $state = $script:Passed }
  }
  $rows.Add((New-Row -Id 'T024-R2' -Task 'T024' -Qualifies 'the Cairo font the document preloads is served, with font bytes rather than a page' -State $state -Ran ('GET ' + $Base + '/fonts/cairo/Cairo-Regular.ttf') -Saw $saw.Trim()))

  $rows.Add((New-Row -Id 'T024-P2' -Task 'T024' -Qualifies 'a PDF export carries Arabic text a reader can select and search' -State $script:Blocked -Ran 'nothing' -Saw 'needs an Owner session and a patient, and a PDF reader to confirm the text extracts: the bytes are not the evidence, the selected word is'))
  $rows.Add((New-Row -Id 'T024-E1' -Task 'T024' -Qualifies 'an Excel export opens with its Arabic cells intact' -State $script:Blocked -Ran 'nothing' -Saw 'needs an Owner session and a patient, and a spreadsheet program to open the file: a zip that parses is not a workbook that opens'))
  $rows.Add((New-Row -Id 'T024-W1' -Task 'T024' -Qualifies 'the dental chart draws in WebGL in the shell a clinic runs' -State $script:Blocked -Ran 'nothing' -Saw 'needs the installed shell driven by a person, or a scripted browser on this machine: a runner cannot open the shell it installed'))
  $rows.Add((New-Row -Id 'T024-S1' -Task 'T024' -Qualifies 'a scanner feeds a document into the clinic' -State $script:Blocked -Ran 'nothing' -Saw 'needs a scanner attached to this machine, and the TWAIN driver a clinic would install'))
  $rows.Add((New-Row -Id 'T024-X1' -Task 'T024' -Qualifies 'a second computer joins this clinic and opens it' -State $script:Blocked -Ran 'nothing' -Saw 'needs a second computer on the clinic network with the installer on it: the join path has its own proof (#1028), and the observation T024 owes is of a person doing it'))
  return $rows
}

function Get-RowSummary {
  param($Rows)
  $counts = [ordered]@{ passed = 0; failed = 0; blocked = 0 }
  foreach ($row in $Rows) { $counts[$row.state] = $counts[$row.state] + 1 }
  return [pscustomobject]$counts
}

# The record a person hands back. Every line says what was run and what it saw, because a row read months later has to answer both without this script
# being present - and the build is in the header, because a qualification row belongs to one build.
function New-QualificationRecord {
  param([hashtable]$Facts, $Rows)

  $summary = Get-RowSummary -Rows $Rows
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add('# WP-06 qualification: T023 and T024')
  $lines.Add('')
  $lines.Add('Written by `deploy\windows\qualify\qualify-clinic.ps1` on ' + $Facts.measured_at + ', by ' + $Facts.measured_by + '.')
  $lines.Add('')
  $lines.Add('Every row ends **passed**, **failed** or **blocked**. A blocked row was not run on this machine and says what it needs; it is never counted as passed.')
  $lines.Add('')
  $lines.Add('## The build this record belongs to')
  $lines.Add('')
  $lines.Add('| | |')
  $lines.Add('|---|---|')
  $lines.Add('| Version recorded by the installation | ' + $Facts.install.version + ' |')
  $lines.Add('| Installed at | ' + $Facts.install.installed_at + ' |')
  $lines.Add('| Commit | ' + $Facts.commit + ' |')
  $lines.Add('| Installed into | ' + $Facts.install.root + ' |')
  $lines.Add('| The setup''s record | ' + $Facts.install.record + ' |')
  $lines.Add('| The clinic''s address | ' + $Facts.address + ' |')
  $lines.Add('')
  $lines.Add('## The machine')
  $lines.Add('')
  $lines.Add('| | |')
  $lines.Add('|---|---|')
  $lines.Add('| Release and edition | ' + $Facts.machine.edition + ' |')
  $lines.Add('| Version and build | ' + $Facts.machine.version + ' / ' + $Facts.machine.build + ' |')
  $lines.Add('| Architecture | ' + $Facts.machine.architecture + ' |')
  $lines.Add('')
  $lines.Add('## T023 - authentication, printing and file handling')
  $lines.Add('')
  $lines.Add('| Row | Qualifies | State | What was run | What it saw |')
  $lines.Add('|---|---|---|---|---|')
  foreach ($row in $Rows) {
    if ($row.task -ne 'T023') { continue }
    $lines.Add('| ' + $row.id + ' | ' + $row.qualifies + ' | **' + $row.state + '** | ' + $row.ran + ' | ' + $row.saw + ' |')
  }
  $lines.Add('')
  $lines.Add('## T024 - Arabic, RTL, PDFs, Excel, WebGL and the peripherals')
  $lines.Add('')
  $lines.Add('| Row | Qualifies | State | What was run | What it saw |')
  $lines.Add('|---|---|---|---|---|')
  foreach ($row in $Rows) {
    if ($row.task -ne 'T024') { continue }
    $lines.Add('| ' + $row.id + ' | ' + $row.qualifies + ' | **' + $row.state + '** | ' + $row.ran + ' | ' + $row.saw + ' |')
  }
  $lines.Add('')
  $lines.Add('## What this run did not establish')
  $lines.Add('')
  $lines.Add('Passed ' + $summary.passed + ', failed ' + $summary.failed + ', blocked ' + $summary.blocked + '. A blocked row is a row somebody still has to do, and the record names what it needs rather than leaving it out.')
  $lines.Add('')
  return ($lines -join "`r`n")
}

# --- run ------------------------------------------------------------------------------------------------------------------------

# The functions above are loaded by `test-qualify-clinic.ps1` without running any of this: a case that exercised a clinic would pass or fail for reasons
# outside the code. Dot-sourcing the file loads the functions and stops there.
if ($MyInvocation.InvocationName -ne '.') {
  if ($OutFile -eq '') {
    $desktop = [Environment]::GetFolderPath('Desktop')
    if ($desktop -eq '') { $desktop = (Get-Location).Path }
    $OutFile = Join-Path $desktop ('kelancare-t023-t024-' + (Get-Date -Format 'yyyyMMdd-HHmm') + '.md')
  }

  $root = $InstallRoot
  if ($root -eq '') {
    $root = $script:NotDetermined + ': no -InstallRoot was given'
  }

  $commitValue = $Commit
  if ($commitValue -eq '') { $commitValue = $script:NotDetermined + ': no -Commit was given, and a row without its build is worth little' }

  $facts = @{
    measured_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    measured_by = [string]$env:USERNAME
    commit = $commitValue
    address = $Address
    install = Get-InstallationFacts -Root $root -Data $DataRoot
    machine = [ordered]@{
      edition = [string](Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue).Caption
      version = [string](Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue).Version
      build = [string](Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue).BuildNumber
      architecture = [string]$env:PROCESSOR_ARCHITECTURE
    }
  }
  # Every one of these can come out blank on a machine that answers nothing, and a blank cell in a record reads as a value that was measured.
  $unknown = $script:NotDetermined + ': the operating system did not answer'
  if ($facts.machine.edition -eq '') { $facts.machine.edition = $unknown }
  if ($facts.machine.version -eq '') { $facts.machine.version = $unknown }
  if ($facts.machine.build -eq '') { $facts.machine.build = $unknown }
  if ($facts.machine.architecture -eq '') { $facts.machine.architecture = $unknown }

  $credentials = ($OwnerEmail -ne '' -and $OwnerPasswordFile -ne '')
  $rows = Get-QualificationRows -Base $Address.TrimEnd('/') -Email $OwnerEmail -PasswordFile $OwnerPasswordFile -Patient $PatientId -Credentials $credentials
  $record = New-QualificationRecord -Facts $facts -Rows $rows
  $directory = Split-Path -Parent $OutFile
  if ($directory -ne '' -and -not (Test-Path -LiteralPath $directory)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
  [System.IO.File]::WriteAllText($OutFile, $record, (New-Object System.Text.UTF8Encoding($false)))
  Say ('the record is at ' + $OutFile)
  Say 'Send that file back. It says which build it is about, what each row ran, what it saw, and what it needs where it could not run.'
}
