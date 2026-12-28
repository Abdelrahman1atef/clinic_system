#Requires -Version 5.1
<#
.SYNOPSIS
  A workstation's setup, run against a stand-in host: the join records the address, a fingerprint that does not match is refused before anything is
  written, and the silent result file says which mode ran.

.DESCRIPTION
  T029 (079 WP-06). `test-join-host.ps1` proves the decisions without a network. This proves the path: the real installer, silent, in workstation mode,
  against a host that answers the exchange and serves a root.

  Three assertions, and the third is the one that matters most:

    1. **the join records the address** - `%ProgramData%\KelanCare\clinic-address.json` exists, holds the address the installer was given and the
       fingerprint of the root that was served, and its ACL names SYSTEM and Administrators and nothing else;
    2. **a fingerprint that does not match is refused before anything is written** - the stand-in serves one root and names another, the join exits 3,
       and the record is not there afterwards;
    3. **a host install still takes the host path** - asserted in `windows-installer.yml`'s own host install, which reads `mode: host` out of the same
       result file. It is not repeated here: a second host install would prove the same thing twice and take half an hour to do it.

  The fingerprint is not computed by the product. `test-stand-in-host.mjs` reads it from the certificate it serves with Node's
  `X509Certificate.fingerprint256` - the call the real host makes - so a passing run is two implementations agreeing.

  What this cannot prove, said here rather than implied: the ACL is read back on a runner, so it proves the two names and the refusal of a third, not
  that a domain-joined machine with other principals behaves the same. And a run with no compiled address cannot be produced on a runner, because the
  build always compiles one in.

  Exits 0 when every case holds, 1 otherwise. Needs an elevated shell, which a runner is.
#>
param(
  # The installer to run: the artifact from the Windows installer workflow.
  [Parameter(Mandatory = $true)][string]$Exe,
  [int]$Port = 8443,
  [string]$HostName = 'clinic.local',
  # What this build compiled in, which is what a shell falls back to when it has no record. Passed rather than assumed: the two origins have to differ
  # for the window checks to be able to tell the recorded address from the compiled one, and a caller that leaves them equal gets a refusal instead of a
  # green that proves nothing.
  [string]$CompiledAddress = 'https://clinic.local',
  # Where the desktop project's node_modules are, because the window check runs under Playwright and has to resolve it from there.
  [string]$DesktopRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

$address = 'https://' + $HostName + ':' + $Port
if ($DesktopRoot -eq '') { $DesktopRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path }
$compiledOrigin = $CompiledAddress.Trim().TrimEnd('/')
$windowCheck = Join-Path $PSScriptRoot 'test-join-window.mjs'
$app = Join-Path $env:ProgramFiles 'KelanCare\KelanCare.exe'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('join-workstation-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null
$dataRoot = Join-Path $env:ProgramData 'KelanCare'
$recordPath = Join-Path $dataRoot 'clinic-address.json'
$trustRecord = Join-Path $dataRoot 'trusted-root.json'
$resultPath = Join-Path $env:TEMP 'kelancare-setup-result.txt'
$server = Join-Path $PSScriptRoot 'test-stand-in-host.mjs'
$processes = @()

function Read-ResultFile {
  if (-not (Test-Path -LiteralPath $resultPath)) { return '' }
  $bytes = [System.IO.File]::ReadAllBytes($resultPath)
  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) { return [System.Text.Encoding]::Unicode.GetString($bytes, 2, $bytes.Length - 2) }
  return [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Write-Pem {
  param([byte[]]$Der, [string]$Path)
  $base64 = [Convert]::ToBase64String($Der)
  $lines = for ($i = 0; $i -lt $base64.Length; $i += 64) { $base64.Substring($i, [Math]::Min(64, $base64.Length - $i)) }
  [System.IO.File]::WriteAllText($Path, ("-----BEGIN CERTIFICATE-----`r`n" + ($lines -join "`r`n") + "`r`n-----END CERTIFICATE-----`r`n"), (New-Object System.Text.UTF8Encoding($false)))
}

function Start-StandIn {
  param([string]$Name, [string]$Pfx, [string]$CaPem, [string]$AnswerWith, [string]$OtherCaPem)
  $ready = Join-Path $work ($Name + '-ready.txt')
  $log = Join-Path $work ($Name + '-requests.log')
  $env:PORT = [string]$Port
  $env:ADDRESS = $address
  $env:PFX = $Pfx
  $env:PFX_PASSWORD = 'stand-in'
  $env:CA = $CaPem
  $env:OTHER_CA = $OtherCaPem
  $env:ANSWER_WITH = $AnswerWith
  $env:READY = $ready
  $env:LOG = $log
  $process = Start-Process -FilePath 'node' -ArgumentList @($server) -PassThru -NoNewWindow -RedirectStandardError (Join-Path $work ($Name + '-stderr.txt'))
  $script:processes += $process
  for ($i = 0; $i -lt 60; $i++) {
    if (Test-Path -LiteralPath $ready) { break }
    if ($process.HasExited) { break }
    Start-Sleep -Milliseconds 500
  }
  if (-not (Test-Path -LiteralPath $ready)) {
    $stderr = Get-Content -LiteralPath (Join-Path $work ($Name + '-stderr.txt')) -Raw -ErrorAction SilentlyContinue
    throw ('the stand-in host did not come up: ' + $stderr)
  }
  $said = @(Get-Content -LiteralPath $ready)
  return @{ Process = $process; Address = $said[0]; Served = $said[1]; Named = $said[2]; Log = $log }
}

# `$Host` is PowerShell's own read-only automatic variable, and a parameter of that name throws `Cannot overwrite variable Host` the first time the
# function is called - which is after the install has already run, so the first case looks like a product failure and the second never runs. It cost a
# run: the negative case was never reached, and the failure that surfaced was the parameter name.
function Stop-StandIn {
  param($StandIn)
  if ($null -ne $StandIn -and -not $StandIn.Process.HasExited) { Stop-Process -Id $StandIn.Process.Id -Force -ErrorAction SilentlyContinue }
}

# The window check: the installed app, launched, and asked where it goes. It runs as its own process so a hang is a timeout rather than a stuck job,
# and its output is read from files rather than through a pipe - `2>&1` on a native command under `$ErrorActionPreference = 'Stop'` is a terminating
# error in Windows PowerShell 5.1, which is a trap this lane has already paid for once.
function Invoke-WindowCheck {
  param([string]$Mode, [string]$ExpectOrigin, [string]$ForbidOrigin, [string]$ExpectSelector = '')
  $stdout = Join-Path $work ('window-' + $Mode + '.out.txt')
  $stderr = Join-Path $work ('window-' + $Mode + '.err.txt')
  $env:APP = $app
  $env:MODE = $Mode
  $env:EXPECT_ORIGIN = $ExpectOrigin
  $env:FORBID_ORIGIN = $ForbidOrigin
  $env:EXPECT_SELECTOR = $ExpectSelector
  if ($Mode -eq 'reach') { $env:PAGE_TEXT = 'served over https'; $env:TIMEOUT_MS = '90000' }
  else { $env:PAGE_TEXT = ''; $env:TIMEOUT_MS = '60000' }
  # **Nothing in here is allowed to throw.** A helper that dies takes the rest of the script with it, and the first version of this one did exactly
  # that: an `InvokeMethodOnNull` after the window check had already passed, which reads in a log as a product failure and stopped the second half from
  # ever running. Every read is `ReadAllText` (which never returns null), there is no `.Trim()` on anything a child process wrote, and the whole body
  # is under a catch that prints the stack.
  $code = 99
  $said = ''
  $err = ''
  try {
    $process = Start-Process -FilePath 'node' -ArgumentList @($windowCheck) -WorkingDirectory $DesktopRoot -PassThru -Wait -NoNewWindow -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    if (Test-Path -LiteralPath $stdout) { $said = [System.IO.File]::ReadAllText($stdout) }
    if (Test-Path -LiteralPath $stderr) { $err = [System.IO.File]::ReadAllText($stderr) }
    if ($null -ne $process) { $code = [int]$process.ExitCode }
  } catch {
    Write-Host ('  the window check itself failed: ' + $_.Exception.Message)
    Write-Host ('  at: ' + $_.ScriptStackTrace)
    $code = 99
  }
  Write-Host ('  ' + $said.Trim())
  if ($err.Trim() -ne '') { Write-Host ('  stderr: ' + $err.Trim()) }
  return @{ Code = $code; Said = $said }
}

function Invoke-SilentInstall {
  param([string]$JoinAddress, [string]$JoinCode)
  Remove-Item -LiteralPath $resultPath -Force -ErrorAction SilentlyContinue
  if ($JoinCode -ne '') {
    $env:KELANCARE_JOIN_ADDRESS = $JoinAddress
    $env:KELANCARE_JOIN_CODE = $JoinCode
  } else {
    Remove-Item Env:\KELANCARE_JOIN_ADDRESS -ErrorAction SilentlyContinue
    Remove-Item Env:\KELANCARE_JOIN_CODE -ErrorAction SilentlyContinue
  }
  $process = Start-Process -FilePath $Exe -ArgumentList '/S' -PassThru -Wait
  return $process.ExitCode
}

try {
  # --- the host name resolves to the stand-in --------------------------------------------------------------------------------------
  $hosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
  $hostsText = Get-Content -LiteralPath $hosts -Raw
  if ($hostsText -notmatch [regex]::Escape('127.0.0.1 ' + $HostName)) {
    Add-Content -LiteralPath $hosts -Value ('127.0.0.1 ' + $HostName) -Encoding ascii
  }

  # --- two roots and a server certificate, minted here ------------------------------------------------------------------------------
  # Two, because the refusal needs a second fingerprint that is genuinely a different certificate rather than a string that was edited.
  $password = ConvertTo-SecureString -String 'stand-in' -AsPlainText -Force
  $ca1 = New-SelfSignedCertificate -Subject 'CN=KelanCare Stand-in Root' -KeyExportPolicy Exportable -KeyUsage CertSign, CRLSign -CertStoreLocation 'Cert:\LocalMachine\My' -NotAfter (Get-Date).AddDays(2)
  $ca2 = New-SelfSignedCertificate -Subject 'CN=KelanCare Stand-in Root, not this one' -KeyExportPolicy Exportable -KeyUsage CertSign, CRLSign -CertStoreLocation 'Cert:\LocalMachine\My' -NotAfter (Get-Date).AddDays(2)
  $servedPem = Join-Path $work 'served-root.pem'
  $otherPem = Join-Path $work 'other-root.pem'
  Write-Pem -Der $ca1.RawData -Path $servedPem
  Write-Pem -Der $ca2.RawData -Path $otherPem
  $leaf = New-SelfSignedCertificate -DnsName $HostName -Signer $ca1 -CertStoreLocation 'Cert:\LocalMachine\My' -NotAfter (Get-Date).AddDays(2)
  $pfx = Join-Path $work 'stand-in.pfx'
  [System.IO.File]::WriteAllBytes($pfx, $leaf.Export('Pfx', 'stand-in'))

  # --- 1. the join that holds -------------------------------------------------------------------------------------------------------
  $live = Start-StandIn -Name 'served' -Pfx $pfx -CaPem $servedPem -AnswerWith 'served' -OtherCaPem $otherPem
  Say ('== the stand-in host is listening at ' + $live.Address + ', serving ' + $live.Served)
  Remove-Item -LiteralPath $recordPath -Force -ErrorAction SilentlyContinue
  $exit = Invoke-SilentInstall -JoinAddress $live.Address -JoinCode 'TEST-JOIN-CODE'
  $result = Read-ResultFile
  Say '=== the setup''s own result file'
  ($result -split "`r?`n") | ForEach-Object { Say ('  ' + $_) }
  Say ('  setup exit: ' + $exit)

  Check 'the workstation install ends with 0' ($exit -eq 0) ('it exited ' + $exit)
  Check 'the result file says which mode ran' ($result -match '(?m)^mode: workstation - joining the clinic at ') 'no mode line in the result file'
# The result file is UTF-16 and its lines end with CRLF, so `$` in a multiline match lands before the `\n` and after the `\r`: the pattern has to
  # allow the carriage return, or the check fails on a line that is exactly what it was looking for.
  Check 'the join itself succeeded' ($result -match '(?m)^join-host\.ps1 exit: 0\r?$') 'join-host.ps1 did not report 0'
  Check 'the address is recorded where the shell reads it' (Test-Path -LiteralPath $recordPath) $recordPath
  if (Test-Path -LiteralPath $recordPath) {
    $record = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
    Check 'the record holds the address the installer was given' ($record.address -eq $live.Address) ('it holds ' + $record.address)
    Check 'the record holds the fingerprint of the root that was served' ((($record.fingerprint -replace ':', '').ToUpperInvariant()) -eq (($live.Served -replace ':', '').ToUpperInvariant())) ('it holds ' + $record.fingerprint + ', the root is ' + $live.Served)
    $principals = @((Get-Acl -LiteralPath $recordPath).Access | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique)
    Check 'the record is readable by SYSTEM and Administrators alone' ((($principals -join ',') -eq 'BUILTIN\Administrators,NT AUTHORITY\SYSTEM')) ('it names ' + ($principals -join ', '))
  }
  $rootThumbprint = $ca1.Thumbprint
  Check 'the served root is in the machine store, so the address is trusted' ($null -ne (Get-ChildItem 'Cert:\LocalMachine\Root' | Where-Object { $_.Thumbprint -eq $rootThumbprint })) 'the root the join accepted is not in LocalMachine\Root'
  # --- 1b. the shell, on the address the record holds ---------------------------------------------------------------
  # The claim the installer's job cannot make: a host install only ever exercises the compiled address, so until here nothing had asked the shell
  # whether it reads the record a join writes. The expectation is the record's own value, read back from the file, not a literal - a literal that
  # happened to equal the compiled address would pass on a build that ignored the record.
  if (-not (Test-Path -LiteralPath $app)) {
    Check 'the installed shell is where the installer put it' $false ($app + ' is not there')
  } else {
    $recordedOrigin = ''
    if (Test-Path -LiteralPath $recordPath) { $recordedOrigin = [string]((Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json).address) }
    Check 'the recorded address and the compiled address are different origins, so the check can tell them apart' (($recordedOrigin -ne '') -and ($recordedOrigin -ne $compiledOrigin)) ('recorded "' + $recordedOrigin + '", compiled "' + $compiledOrigin + '"')
    $window = Invoke-WindowCheck -Mode 'reach' -ExpectOrigin $recordedOrigin -ForbidOrigin $compiledOrigin
    if ($null -eq $window) { $window = @{ Code = 99 } }
    Say ('  window check returned: ' + ($window | ConvertTo-Json -Compress))
    Check 'the installed shell opens the address the join recorded' ($window.Code -eq 0) ('the window check exited ' + $window.Code)
  }

  Say '=== what the stand-in host was asked'
  if (Test-Path -LiteralPath $live.Log) { Get-Content -LiteralPath $live.Log | ForEach-Object { Say ('  ' + $_) } }
  Stop-StandIn -StandIn $live

  # --- 2. the join that must be refused ---------------------------------------------------------------------------------------------
  # Clean first, so "nothing was written" is a fact about this run and not about the last one.
  Remove-Item -LiteralPath $recordPath -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $trustRecord -Force -ErrorAction SilentlyContinue
  Get-ChildItem 'Cert:\LocalMachine\Root' | Where-Object { $_.Thumbprint -eq $rootThumbprint } | Remove-Item -Force -ErrorAction SilentlyContinue
  $mismatched = Start-StandIn -Name 'mismatched' -Pfx $pfx -CaPem $servedPem -AnswerWith 'other' -OtherCaPem $otherPem
  Say ('== the stand-in host serves ' + $mismatched.Served + ' and names ' + $mismatched.Named)
  $exit = Invoke-SilentInstall -JoinAddress $mismatched.Address -JoinCode 'TEST-JOIN-CODE'
  $result = Read-ResultFile
  Say '=== the setup''s own result file, for the join that must be refused'
  ($result -split "`r?`n") | ForEach-Object { Say ('  ' + $_) }
  Say ('  setup exit: ' + $exit)

  Check 'a root that is not the one the code named fails the install' ($exit -ne 0) ('it exited ' + $exit)
  Check 'the failure is the fingerprint check and not another step' ($result -match '(?m)^join-host\.ps1 exit: 3\r?$') 'join-host.ps1 did not report 3'
  Check 'nothing was written for a root that was never accepted' (-not (Test-Path -LiteralPath $recordPath)) ($recordPath + ' exists after a refused join')
  Say '=== what the stand-in host was asked, for the refused join'
  if (Test-Path -LiteralPath $mismatched.Log) { Get-Content -LiteralPath $mismatched.Log | ForEach-Object { Say ('  ' + $_) } }
  Stop-StandIn -StandIn $mismatched

  # --- 3. the record that answers nothing must not become the compiled address --------------------------------------
  # The trust property, and the one a clinic would feel: a workstation whose clinic is unreachable must not quietly open a different clinic's address.
  # The record is written with the product's own writer, so its shape is the shape the shell parses, and it names a port nothing is listening on.
  if (Test-Path -LiteralPath $app) {
    . (Join-Path $PSScriptRoot 'join-lib.ps1')
    $deadAddress = 'https://' + $HostName + ':9443'
    Write-AddressRecord -Path $recordPath -Address $deadAddress -Fingerprint $live.Served | Out-Null
    # The app's own marker for "I cannot reach the clinic": the same one `desktop/windows/unreachable.spec.mjs` asserts, so a person seeing a blank
    # window instead would be caught here rather than reported as a pass because nothing looked wrong.
    $fellBack = Invoke-WindowCheck -Mode 'avoid' -ExpectOrigin $deadAddress -ForbidOrigin $compiledOrigin -ExpectSelector '#state-unreachable'
    if ($null -eq $fellBack) { $fellBack = @{ Code = 99 } }
    Check 'a recorded address that answers nothing does not fall back to the compiled one, and the window says so' ($fellBack.Code -eq 0) ('the window check exited ' + $fellBack.Code)
    Remove-Item -LiteralPath $recordPath -Force -ErrorAction SilentlyContinue
  }
} finally {
  foreach ($process in $processes) { if (-not $process.HasExited) { Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue } }
  Remove-Item Env:\KELANCARE_JOIN_ADDRESS -ErrorAction SilentlyContinue
  Remove-Item Env:\KELANCARE_JOIN_CODE -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:failures -gt 0) {
  Say ''
  Say ('the workstation install: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the workstation install: every case holds'
exit 0
