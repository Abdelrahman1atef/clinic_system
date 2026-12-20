#Requires -Version 5.1
<#
.SYNOPSIS
  The desktop shell, installed and opened, on Windows - the proof Linux cannot make.

.DESCRIPTION
  079 (WP-27). `desktop-check` proves the shell's rules and that a window opens, on Linux. It cannot prove the things a clinic's machine owns: that
  the NSIS installer runs the elevated step that trusts the clinic's root, that `certutil` reaches `LocalMachine\Root`, that the app reads that
  store back and reports `trusted`, and that the window then opens on the clinic's address. This script does exactly that, against a clinic-shaped
  fixture, on the runner:

    1  the certificate   a self-signed root for `clinic.test`, made with the openssl that ships beside Git, and one page served over https by
                         `fixture-server.mjs` - the same bytes the installer will install and the app will read
    2  the name          `127.0.0.1 clinic.test` in the hosts file, which is the entry `deploy/local/start.sh` prints for a real clinic
    3  the build         `npm ci` and `npm run dist` with `CLINIC_ADDRESS` compiled in, producing the NSIS installer a clinic would receive
    4  before the install the same build, unpacked, says `untrusted` on Windows and shows the fingerprint it read - the state a clinic sees first,
                         and the one answer Linux cannot give because its store cannot be read
    5  the install       the installer run silently, which is where `customInstall` fires and `trust-root.ps1` reads the root, adds it to
                         `LocalMachine\Root` and writes its record
    6  the store         `certutil -store Root` holds the thumbprint of the certificate that was served, and the record names it
    7  the window        the installed app, from `C:\Program Files`, opened by Playwright: it finds the root trusted and opens the clinic's
                         address by itself - no click, because a clinic should not have to click anything after an install
    8  the undo          the uninstaller run silently, after which the root and the record are both gone
    9  the server down   the fixture stopped and the installer run again: `trust-root.ps1` retries, gives up and exits non-zero, the install carries
                         on, nothing is trusted or recorded, and the app says the server is not answering instead of pretending

  It is deliberately a separate script rather than steps in the workflow: the same file is what a person runs on a clinic's machine when something
  looks wrong, and every failure prints what it was doing and what to look at.

  What it does not prove, and says so in `desktop/README.md`: Windows' consent prompt (a runner is already elevated, so no prompt appears), code
  signing, SmartScreen and Defender reputation, and the hand-off of an outside link to the system browser - a runner has no browser to hand it to.
#>
param(
  [string] $Address = 'https://clinic.test:8443',
  [int] $Port = 8443
)

$ErrorActionPreference = 'Stop'
$desktop = Split-Path -Parent $PSScriptRoot
$work = Join-Path $env:TEMP ('clinic-window-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$server = $null
$hostsEntryAdded = $false
$hosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'

# Every line this script prints also goes to a file in %TEMP%, named for the workflow's failure step: the job log needs a token to read and the
# pull request comment does not. `$work` is deleted in Cleanup, so the log is not in it.
$script:Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$script:LogFile = Join-Path $env:TEMP ('window-proof-' + $script:Stamp + '.log')

function Say([string] $message) {
  Write-Host $message
  Add-Content -LiteralPath $script:LogFile -Value $message -Encoding ASCII
}

function Fail([int] $code, [string] $what, [string] $detail = '', [string] $fix = '') {
  Say "FAILED ($code): $what"
  if ($detail) { Say "  $detail" }
  if ($fix) { Say "  $fix" }
  Say "  log: $script:LogFile"
  exit $code
}

# One place runs programs, because Windows PowerShell 5.1 turns a native program's stderr into a terminating error while
# `$ErrorActionPreference` is `Stop` - and openssl, npm and electron-builder all write progress there. The first run of this script died in
# step 1 on an openssl progress line, with no FAILED of its own: the redirect is what raised it. So the preference is relaxed for exactly the
# scope of this call, the program's stderr is read as text like its stdout, and its exit code is the only verdict.
function Invoke-Native([string] $program, [string[]] $arguments, [switch] $Quiet) {
  if (Get-Command $program -ErrorAction SilentlyContinue) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      $lines = @(& $program @arguments 2>&1 | ForEach-Object { "$_" })
      $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previous }
  } else {
    # A missing program is a terminating error in PowerShell before any of the above applies, so it is answered here: 127, and a line that
    # says which program, rather than a stack trace with no step in it.
    $lines = @("$program is not on PATH")
    $code = 127
  }
  # Through `Say`, so it lands in the log as well as the console: a program's output is the reason a step failed, and a line that only reaches the
  # console is missing from the log the pull request gets - which is exactly how the first re-run of the trust step arrived with an exit code and no
  # message at all.
  if (-not $Quiet) { foreach ($line in $lines) { Say "  $line" } }
  [pscustomobject] @{ Code = $code; Lines = $lines }
}

function Run([string] $program, [string[]] $arguments, [string] $what) {
  $ran = Invoke-Native -program $program -arguments $arguments
  if ($ran.Code -ne 0) { Fail 90 $what "$program exited $($ran.Code)" }
}

function Wait-For([scriptblock] $condition, [int] $seconds, [string] $what) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    if (& $condition) { return }
    Start-Sleep -Milliseconds 500
  }
  Fail 91 $what "not true after $seconds seconds"
}

# The store, as `certutil` prints it: the hash comes out as space-separated byte pairs, so a forty-character `Thumbprint` never appears in that
# text. Everything below goes through this one function, which strips the whitespace and lowercases - the same normalisation
# `deploy/local/trust-root.sh` does - so "in the store" and "not in the store" are both answers this can give.
function Test-InStore([string] $thumbprint) {
  $listed = ((Invoke-Native -program 'certutil' -arguments @('-store', 'Root') -Quiet).Lines -join "`n") -replace '\s', ''
  return $listed.ToLowerInvariant().Contains($thumbprint.ToLowerInvariant())
}

# The uninstall registry, both views: a per-machine install on a 64-bit machine lands in one of these, and which one depends on the installer's
# own bitness rather than on anything this script decides. `DisplayName` is `electron-builder`'s to write, so the product is found by prefix and
# the entry is only believed once the executable at its `InstallLocation` is there.
function Get-UninstallEntries {
  $paths = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  Get-ItemProperty -Path $paths -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName } |
    ForEach-Object {
      [pscustomobject] @{
        DisplayName     = $_.DisplayName
        InstallLocation = $_.InstallLocation
        UninstallString = $_.UninstallString
        DisplayIcon     = $_.DisplayIcon
        Publisher       = $_.Publisher
        Key             = $_.PSChildName
      }
    }
}

function Find-ProductEntry {
  Get-UninstallEntries | Where-Object { $_.DisplayName -like 'Kelan Care*' } | Select-Object -First 1
}

# Where the product is, from the entry `electron-builder`'s template writes: that key carries no `InstallLocation`, so the directory comes from a
# value it does carry. `UninstallString` names the uninstaller inside the install root and `DisplayIcon` names the executable there, both usually
# quoted and both possibly followed by arguments or an icon index. The first `.exe` in the value ends the path, so a quoted path with spaces and an
# unquoted one are read the same way. Which value answered is returned with it: the next person will want to know, and the step prints it.
function Get-InstallRoot([object] $entry) {
  foreach ($name in @('UninstallString', 'DisplayIcon')) {
    $value = [string] $entry.$name
    if ([string]::IsNullOrWhiteSpace($value)) { continue }
    $match = [regex]::Match($value, '^(?:"([^"]+)"|(.*?\.exe))', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    if (-not $match.Success) { continue }
    $path = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
    $root = Split-Path -Parent $path
    if ($root) { return [pscustomobject] @{ Root = $root; From = $name; Value = $value } }
  }
  return $null
}

function Cleanup {
  if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
  if ($hostsEntryAdded) {
    $kept = Get-Content -LiteralPath $hosts | Where-Object { $_ -notmatch 'clinic\.test' }
    Set-Content -LiteralPath $hosts -Value $kept
  }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

try {
  New-Item -ItemType Directory -Path $work -Force | Out-Null
  Say "log: $script:LogFile"

  # 1. The certificate, and the server that serves it. One pair of files is the whole fixture: what the shell fetches at /local-ca.crt is the
  #    file that gets installed, so "the store holds what was served" is true by construction rather than by comparison.
  Say '--- 1/9  the certificate'
  $git = Get-Command git -ErrorAction SilentlyContinue
  if (-not $git) { Fail 1 'git, for the openssl beside it' 'no git on PATH' 'The Windows runner has Git for Windows.' }
  $openssl = Join-Path (Split-Path -Parent (Split-Path -Parent $git.Source)) 'usr\bin\openssl.exe'
  if (-not (Test-Path -LiteralPath $openssl)) { Fail 1 'the openssl beside git' $openssl }

  $key = Join-Path $work 'key.pem'
  $certificate = Join-Path $work 'cert.pem'
  $made = Invoke-Native -program $openssl -arguments @('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', $key, '-out', $certificate,
    '-days', '2', '-subj', '/CN=clinic.test', '-addext', 'subjectAltName=DNS:clinic.test') -Quiet
  if ($made.Code -ne 0 -or -not (Test-Path -LiteralPath $certificate)) { Fail 1 'openssl to make the root' "openssl exited $($made.Code)" }
  Say "  a self-signed root for clinic.test"

  # The installer's trust step compiles a C# callback at run time, because Windows PowerShell 5.1 cannot take a scriptblock as the TLS callback. A
  # type that does not compile turns that step into ten failed fetches and a store timeout, which reads like the clinic's server being down - so the
  # same definition is compiled here, first, where the compiler's own message is the failure and costs a second rather than an install.
  $definition = [regex]::Match((Get-Content -LiteralPath (Join-Path $desktop 'installer\trust-root.ps1.in') -Raw), "(?s)Add-Type -TypeDefinition @'\r?\n(.*?)\r?\n'@")
  if (-not $definition.Success -or [string]::IsNullOrWhiteSpace($definition.Groups[1].Value)) {
    Fail 1 'the trust step to carry a callback type' 'installer\trust-root.ps1.in has no Add-Type here-string, or one with nothing in it'
  }
  # The extracted text is the C# the product ships, handed to the same `Add-Type -TypeDefinition` the product calls. It is a `.cs` file and a probe
  # that reads it, not a `.ps1` containing it: PowerShell parses `using System.Net.Security;` at the top of a script as its own `using` statement and
  # the compiler never sees the type, which is how the first version of this check failed both jobs.
  $compileSource = Join-Path $work 'clinic-trust.cs'
  Set-Content -LiteralPath $compileSource -Value $definition.Groups[1].Value -Encoding ASCII
  # Compiling is one fact; the callback being assignable is another, and Windows PowerShell 5.1 will not convert a `PSMethod` to
  # `RemoteCertificateValidationCallback` - so the delegate is built and assigned here too, with no fetch behind it. Both failures cost a second here
  # instead of a thirteen-minute run that reads like the clinic's server being down.
  $compile = Join-Path $work 'compile-callback.ps1'
  $probe = @'
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition (Get-Content -LiteralPath $args[0] -Raw)
if (-not ('ClinicTrust' -as [type])) { throw 'the type did not load' }
$accept = [System.Delegate]::CreateDelegate([System.Net.Security.RemoteCertificateValidationCallback], [ClinicTrust].GetMethod('Accept'))
[Net.ServicePointManager]::ServerCertificateValidationCallback = $accept
[Net.ServicePointManager]::ServerCertificateValidationCallback = $null
'@
  Set-Content -LiteralPath $compile -Value $probe -Encoding ASCII
  $compiled = Invoke-Native -program 'powershell' -arguments @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $compile, $compileSource)
  if ($compiled.Code -ne 0) { Fail 1 'the trust step''s callback type to compile' 'Add-Type failed; the compiler''s message is above' }
  Say '  the callback type compiles'

  $server = Start-Process -FilePath 'node' -PassThru -NoNewWindow `
    -ArgumentList @((Join-Path $PSScriptRoot 'fixture-server.mjs'), '--cert', $certificate, '--key', $key, '--port', "$Port") `
    -RedirectStandardOutput (Join-Path $work 'server.log') -RedirectStandardError (Join-Path $work 'server.err')
  Wait-For { $client = New-Object Net.Sockets.TcpClient; try { $client.Connect('127.0.0.1', $Port); $client.Close(); $true } catch { $false } } 30 'the fixture server to listen'
  Say "  listening on https://127.0.0.1:$Port"

  # 2. The name. `clinic.test` is the stand-in for `clinic.local`: a name on this machine that resolves here, which is what the address rules and
  #    the certificate both need.
  Say '--- 2/9  the name'
  if (-not (Select-String -LiteralPath $hosts -Pattern 'clinic\.test' -Quiet)) {
    Add-Content -LiteralPath $hosts -Value '127.0.0.1 clinic.test'
    $hostsEntryAdded = $true
  }
  Say '  clinic.test resolves to 127.0.0.1'

  # The trust step's helper, run against the three labels this fixture serves and a real server might: our own is application/x-pem-file, a Caddy in a
  # clinic may say octet-stream or text/plain. The helper is extracted from the shipped script rather than copied, so what is proved is what ships, and a
  # helper that only reads our fixture's label would have moved the guessing into the fixture.
  $helper = [regex]::Match((Get-Content -LiteralPath (Join-Path $desktop 'installer\trust-root.ps1.in') -Raw), "(?s)function Get-BodyText.*?\r?\n}\r?\n")
  if (-not $helper.Success) { Fail 1 'the trust step to carry Get-BodyText' 'installer\trust-root.ps1.in has no Get-BodyText function' }
  $helperProbe = Join-Path $work 'probe-body.ps1'
  $helperProbeBody = @'
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition (Get-Content -LiteralPath $args[1] -Raw)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$accept = [System.Delegate]::CreateDelegate([System.Net.Security.RemoteCertificateValidationCallback], [ClinicTrust].GetMethod('Accept'))
[Net.ServicePointManager]::ServerCertificateValidationCallback = $accept
try {
  foreach ($label in @('', '?type=octet', '?type=text')) {
    $response = Invoke-WebRequest -Uri ($args[0] + '/local-ca.crt' + $label) -UseBasicParsing -TimeoutSec 10
    $text = Get-BodyText $response
    if ([string]::IsNullOrWhiteSpace($text) -or $text -notmatch 'BEGIN CERTIFICATE') {
      $kind = if ($response.Content -is [byte[]]) { 'bytes' } else { 'text' }
      throw "no certificate from '$label': Content came as $kind, $($response.RawContentLength) bytes"
    }
    Write-Output "  read the certificate from '$label'"
  }
} finally {
  [Net.ServicePointManager]::ServerCertificateValidationCallback = $null
}
'@
  Set-Content -LiteralPath $helperProbe -Value ($helper.Value + "`n" + $helperProbeBody) -Encoding ASCII
  $probed = Invoke-Native -program 'powershell' -arguments @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $helperProbe, $Address, $compileSource)
  if ($probed.Code -ne 0) { Fail 1 'the trust step to read the certificate whatever the server calls it' 'the helper did not return a certificate for every content type; the message above says which' }

  # 3. The build. The address is compiled in by the build step, as it is for a clinic, so this is the same command a release uses.
  Say '--- 3/9  the build'
  Push-Location $desktop
  try {
    $env:CLINIC_ADDRESS = $Address
    Run 'npm' @('ci', '--no-audit', '--no-fund') 'npm ci in desktop'
    Run 'npm' @('run', 'dist') 'electron-builder'
  } finally { Pop-Location }
  $installer = Get-ChildItem -LiteralPath (Join-Path $desktop 'dist') -Filter 'KelanCare-Setup-*.exe' | Select-Object -First 1
  if (-not $installer) { Fail 3 'the NSIS installer' 'dist holds no KelanCare-Setup-*.exe' }
  Say "  $($installer.Name)"

  # 4. Before the install: the same build, unpacked, has to say `untrusted` - the store holds no root for the clinic yet - and show the
  #    fingerprint it read from the server. This is the answer Linux cannot give: its store cannot be read, so the page says `unknown` there.
  Say '--- 4/9  before the install'
  # The two digests of the bytes that were served: the SHA-256 the page shows and the SHA-1 the store addresses a certificate by. Computed here,
  # from the file, so nothing below can agree with itself by reading its own record.
  $base64 = (Get-Content -LiteralPath $certificate -Raw) -replace '-----BEGIN CERTIFICATE-----', '' -replace '-----END CERTIFICATE-----', '' -replace '\s', ''
  $der = [Convert]::FromBase64String($base64)
  $x509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]] $der)
  $thumbprint = $x509.Thumbprint
  $sha256 = ([System.Security.Cryptography.SHA256]::Create().ComputeHash($der)) | ForEach-Object { $_.ToString('X2') }
  $env:CLINIC_FINGERPRINT = $sha256 -join ':'
  Say "  the served root is $thumbprint, $($sha256 -join ':')"
  $env:CLINIC_APP = Join-Path $desktop 'dist\win-unpacked\Kelan Care.exe'
  if (-not (Test-Path -LiteralPath $env:CLINIC_APP)) { Fail 4 'the unpacked build' $env:CLINIC_APP 'electron-builder --dir writes dist\win-unpacked.' }
  Push-Location $desktop
  try { Run 'npx' @('playwright', 'test', '--config', 'windows/playwright.config.mjs', 'untrusted.spec.mjs') 'the untrusted state' } finally { Pop-Location }
  Say '  it says untrusted, and shows the served fingerprint'

  # 5. The install, silently. This is the step under test: the installer is elevated, so `customInstall` runs `trust-root.ps1` without a prompt,
  #    the script reads the root from the address compiled into it and adds it to the machine's store.
  Say '--- 5/9  the install'
  $before = @(Get-UninstallEntries)
  $installerOut = Join-Path $env:TEMP ('window-proof-installer-' + $script:Stamp + '.out')
  $installerErr = Join-Path $env:TEMP ('window-proof-installer-' + $script:Stamp + '.err')
  $install = Start-Process -FilePath $installer.FullName -ArgumentList '/S' -Wait -PassThru -RedirectStandardOutput $installerOut -RedirectStandardError $installerErr
  if ($install.ExitCode -ne 0) { Fail 5 'the installer' "it exited $($install.ExitCode)" 'Run it without /S on a machine to see the details page.' }
  # The NSIS stub can hand the work to an elevated copy of itself and return before that copy has finished, so the entry is waited for rather than
  # read once: a single read is a race that reports "did not install" for an install that was still running.
  $deadline = (Get-Date).AddSeconds(120)
  $entry = $null
  while ((Get-Date) -lt $deadline -and -not $entry) {
    $entry = Find-ProductEntry
    if (-not $entry) { Start-Sleep -Seconds 2 }
  }
  if (-not $entry) {
    # What it did leave, rather than a guess at why: the keys it added, the directories a per-machine install would use, and whatever it printed.
    Say '  the installer exited 0 and registered nothing in 120 seconds. What it did leave:'
    $added = @(Get-UninstallEntries | Where-Object { $_.Key -notin $before.Key })
    if ($added) { foreach ($one in $added) { Say "    added: $($one.DisplayName) | $($one.InstallLocation) | uninstall: $($one.UninstallString) | icon: $($one.DisplayIcon) | $($one.Key)" } }
    else { Say '    no uninstall key was added at all' }
    foreach ($name in @('Kelan Care', 'KelanCare', 'clinic-desktop')) {
      foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        $dir = Join-Path $base $name
        Say "    $(if (Test-Path -LiteralPath $dir) { 'on disk' } else { 'absent ' }): $dir"
      }
    }
    foreach ($file in @($installerOut, $installerErr)) {
      if ((Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file).Length -gt 0) {
        Say "    $file says:"
        Get-Content -LiteralPath $file -Tail 40 | ForEach-Object { Say "      $_" }
      }
    }
    Fail 5 'the install to register itself' 'no uninstall entry whose DisplayName starts with "Kelan Care", and nothing under Program Files' 'Run the installer without /S on a Windows machine: its details page says which step it stopped at.'
  }
  $located = Get-InstallRoot $entry
  if (-not $located) { Fail 5 'the install to name its directory' "the entry $($entry.DisplayName) carries neither a UninstallString nor a DisplayIcon that names a path" "UninstallString: $($entry.UninstallString); DisplayIcon: $($entry.DisplayIcon)" }
  $installed = $located.Root
  # The value is a claim about a directory; the executable is the fact. Whatever the key says, this is what makes the root right.
  $app = Join-Path $installed 'Kelan Care.exe'
  if (-not (Test-Path -LiteralPath $app)) { Fail 5 'the app in the install root' $app "the entry's $($located.From) names $($located.Value)" }
  Say "  installed to $installed as $($entry.DisplayName), from its $($located.From)"

  # 5. The store, and the record. The thumbprint is computed here from the served file, not read from the record - a record that agreed with
  #    itself would prove nothing.
  Say '--- 6/9  the store'
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline -and -not (Test-InStore $thumbprint)) { Start-Sleep -Seconds 2 }
  if (-not (Test-InStore $thumbprint)) {
    # The install's own run of the trust step is swallowed: NSIS prints what it said to a details log nobody sees in a silent install, which is how
    # this failure arrived with no reason attached. So the installed script is run here, unchanged - the same file the install shipped, with the same
    # address compiled in - and its output printed. If it reads and adds the root now, the script is not the problem and the install did not run it;
    # if it cannot, its message is the reason the store is empty.
    $trustStep = Join-Path $installed 'resources\trust-root.ps1'
    Say '  the root is not in the store. The install''s run of the trust step is swallowed, so here is the installed script''s:'
    if (-not (Test-Path -LiteralPath $trustStep)) { Fail 6 'the installer to ship the trust step' $trustStep }
    $recordFile = Join-Path $env:ProgramData 'KelanCare\trusted-root.json'
    $recordBefore = Test-Path -LiteralPath $recordFile
    $rerun = Invoke-Native -program 'powershell' -arguments @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $trustStep)
    Say "  the re-run exited $($rerun.Code), and the store is $(if (Test-InStore $thumbprint) { 'holding' } else { 'still without' }) the root"
    # This re-run is the proof's, not the install's, and nothing it writes may be read as evidence about the install. The record's `by` is the app's
    # own closed set - `installer` or `app` - so the proof may not invent a third value there; it removes what it caused and says so instead. The
    # verdict below is about the install's run only.
    if (-not $recordBefore -and (Test-Path -LiteralPath $recordFile)) {
      Remove-Item -LiteralPath $recordFile -Force
      Say '  the re-run wrote a record; it is removed, because it is the proof''s and not the install''s'
    }
    Fail 6 "certutil to list $thumbprint in LocalMachine\Root" 'it did not, 30 seconds after an install that exited 0. This verdict is the install''s own run; the re-run above is a separate fact about the script'
  }
  Say '  it is in LocalMachine\Root'
  $record = Join-Path $env:ProgramData 'KelanCare\trusted-root.json'
  if (-not (Test-Path -LiteralPath $record)) { Fail 6 'the installer record' $record 'trust-root.ps1 writes it after it reads the store back.' }
  $written = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
  if ($written.thumbprint -ne $thumbprint) { Fail 6 'the record to name the certificate that was served' "it names $($written.thumbprint)" }
  if ($written.by -ne 'installer') { Fail 6 'the record to say the installer wrote it' "it says $($written.by)" }
  Say '  the record names it, and says the installer wrote it'

  # 6. The window. The app is the installed one, not the checkout, and it has to reach the clinic's address on its own: a machine that trusts the
  #    root is a machine that should never see the certificate page again.
  Say '--- 7/9  the window'
  $env:CLINIC_APP = $app
  $env:CLINIC_ADDRESS = $Address
  Push-Location $desktop
  try { Run 'npx' @('playwright', 'test', '--config', 'windows/playwright.config.mjs', 'window.spec.mjs') 'the window test' } finally { Pop-Location }
  Say '  the window opened on the clinic address'

  # 7. The undo: an uninstall removes what this install added, and only that.
  Say '--- 8/9  the undo'
  $uninstaller = Get-ChildItem -LiteralPath $installed -Filter 'Uninstall*.exe' | Select-Object -First 1
  if (-not $uninstaller) { Fail 8 'the uninstaller' "no Uninstall*.exe in $installed" }
  $removal = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait -PassThru
  if ($removal.ExitCode -ne 0) { Fail 8 'the uninstaller' "it exited $($removal.ExitCode)" }
  Wait-For { -not (Test-InStore $thumbprint) } 60 "certutil to stop listing $thumbprint"
  if (Test-Path -LiteralPath $record) { Fail 8 'the record to be removed with the certificate' $record }
  Say '  the root and the record are both gone'

  # 9. The state a clinic hits when the host install finished before its server was up: `trust-root.ps1` retries, gives up, exits non-zero, and the
  #    install carries on. Nothing is trusted, nothing is recorded, and the app says the server is not answering instead of pretending.
  Say '--- 9/9  the server was down'
  if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force }
  Start-Sleep -Seconds 2
  $again = Start-Process -FilePath $installer.FullName -ArgumentList '/S' -Wait -PassThru
  if ($again.ExitCode -ne 0) { Fail 9 'the install to carry on when the trust step cannot read the server' "it exited $($again.ExitCode)" }
  if (Test-InStore $thumbprint) { Fail 9 'nothing to have been trusted' 'the root is in the store although the server never answered' }
  if (Test-Path -LiteralPath $record) { Fail 9 'no record to have been written' $record }
  $againEntry = Find-ProductEntry
  if (-not $againEntry) { Fail 9 'the product to be installed anyway' 'no uninstall entry after the second install' }
  $againLocated = Get-InstallRoot $againEntry
  if (-not $againLocated) { Fail 9 'the product to be installed anyway' "the entry $($againEntry.DisplayName) names no path" "UninstallString: $($againEntry.UninstallString); DisplayIcon: $($againEntry.DisplayIcon)" }
  $installedAgain = $againLocated.Root
  $env:CLINIC_APP = Join-Path $installedAgain 'Kelan Care.exe'
  Push-Location $desktop
  try { Run 'npx' @('playwright', 'test', '--config', 'windows/playwright.config.mjs', 'unreachable.spec.mjs') 'the unreachable state' } finally { Pop-Location }
  Say '  the install carried on, nothing was trusted, and the page says the server is not answering'
  $uninstaller = Get-ChildItem -LiteralPath $installedAgain -Filter 'Uninstall*.exe' | Select-Object -First 1
  if ($uninstaller) { Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait | Out-Null }

  Say 'the shell installed, trusted the clinic root, opened the clinic address, gave both back on uninstall, and refused to trust anything when its'
  Say "server was down. log: $script:LogFile"
  exit 0
} finally {
  Cleanup
}
