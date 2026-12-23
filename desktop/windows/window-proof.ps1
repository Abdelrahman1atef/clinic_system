#Requires -Version 5.1
<#
.SYNOPSIS
  The desktop shell, installed and opened, on Windows - the proof Linux cannot make.

.DESCRIPTION
  079 (WP-27). `desktop-check` proves the shell's rules and that a window opens, on Linux. It cannot prove the things a clinic's machine owns: that
  the NSIS installer runs the elevated step that trusts the clinic's root, that `certutil` reaches `LocalMachine\Root`, that the app reads that
  store back and reports `trusted`, and that the window then opens on the clinic's address. This script does exactly that, against the clinic's own
  server - Caddy with its local authority - on the runner:

    1  the clinic's server Caddy, at the version `deploy/web.Dockerfile` pins, with `local_certs` - the option `deploy/modes/local.caddy` sets
                         for a disconnected clinic - and the `/local-ca.crt` handler `deploy/Caddyfile` serves the authority's root from. The site's
                         leaf is issued by Caddy's own intermediate, so the chain Windows has to build is a real one, not a self-signed file that
                         is both leaf and root
    2  the name          `127.0.0.1 clinic.test` in the hosts file, which is the entry `deploy/local/start.sh` prints for a real clinic
    3  the build         `npm ci` and `npm run dist` with `CLINIC_ADDRESS` compiled in, producing the NSIS installer a clinic would receive
    4  before the install the same build, unpacked, says `untrusted` on Windows and shows the fingerprint it read - the state a clinic sees first,
                         and the one answer Linux cannot give because its store cannot be read
    5  the install       the installer run silently, which is where `customInstall` fires and `trust-root.ps1` reads the root, adds it to
                         `LocalMachine\Root` and writes its record
    6  the store         `certutil -store Root` holds the thumbprint of the certificate that was served, and the record names it
    7  the window        the installed app, from `C:\Program Files`, opened by Playwright: it finds the root trusted and opens the clinic's
                         address by itself - no click, because a clinic should not have to click anything after an install
    8  the rotation      Caddy's authority removed and recreated - a new root, as a rebuilt data volume gives a clinic - and the installer run
                         again: the new root is trusted, the one this product's record named is removed from the store, and the record names the new
                         one. Without that a rotated machine trusts a dead authority for good
    9  the undo          the uninstaller run silently, after which the root the record names and the record itself are both gone
   10  the server down   Caddy stopped and the installer run again: `trust-root.ps1` retries, gives up and exits non-zero, the install carries
                         on, nothing is trusted or recorded, and the app says the server is not answering instead of pretending

  It is deliberately a separate script rather than steps in the workflow: the same file is what a person runs on a clinic's machine when something
  looks wrong, and every failure prints what it was doing and what to look at.

  What it does not prove, and says so in `desktop/README.md`: Windows' consent prompt (a runner is already elevated, so no prompt appears), code
  signing, SmartScreen and Defender reputation, and the hand-off of an outside link to the system browser - a runner has no browser to hand it to.
#>
param(
  [string] $Address = 'https://clinic.test:8443',
  [int] $Port = 8443,
  # The release `deploy/web.Dockerfile` pins, and the digest Caddy publishes for it: a downloaded binary in a trust proof is a supply-chain
  # question, and the answer is the hash rather than the URL.
  [string] $CaddyVersion = '2.11.9',
  [string] $CaddySha512 = '98753d5d42650383d00619ac70917a217141f9e92314185bf6c1b8b439cfcfdf8393da0ebb4675c8cb3b23d29a19aabe99dc5aca64fa1bfc3a1ba22509b06871',
  [string] $CaddyUrl = 'https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_windows_amd64.zip'
)

$ErrorActionPreference = 'Stop'
$desktop = Split-Path -Parent $PSScriptRoot
$work = Join-Path $env:TEMP ('clinic-window-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$caddy = $null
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

# Caddy says why it will not start, in its own files, in the first second. A wait that expires without printing them turns a one-line parse error
# into a minute of silence and a failure that reads like the authority was slow to be created.
# Caddy, started against the proof's own config, waiting for the authority it creates on the first start and for the listener. The step number is
# passed in because this runs twice: once for the install, once for the rotation, and a failure has to say which.
function Start-Caddy([string] $exe, [int] $step) {
  $script:caddy = Start-Process -FilePath $exe -PassThru -NoNewWindow `
    -ArgumentList @('run', '--config', (Join-Path $PSScriptRoot 'caddy\Caddyfile'), '--adapter', 'caddyfile') `
    -RedirectStandardOutput (Join-Path $work 'caddy.log') -RedirectStandardError (Join-Path $work 'caddy.err')
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $rootFile)) { Start-Sleep -Milliseconds 500 }
  if (-not (Test-Path -LiteralPath $rootFile)) {
    Show-CaddyOutput
    Fail $step 'Caddy to create its local authority' "there is no root.crt under $env:CLINIC_CADDY_DATA after 60 seconds, and Caddy's own output is above"
  }
  $listening = $false
  $deadline = (Get-Date).AddSeconds(60)
  while ((Get-Date) -lt $deadline -and -not $listening) {
    $probe = New-Object Net.Sockets.TcpClient
    try { $probe.Connect('127.0.0.1', $Port); $listening = $true } catch { Start-Sleep -Milliseconds 500 } finally { $probe.Close() }
  }
  if (-not $listening) {
    Show-CaddyOutput
    Fail $step 'Caddy to listen on 127.0.0.1' "nothing answered on port $Port after 60 seconds, and Caddy's own output is above"
  }
}

function Show-CaddyOutput {
  foreach ($file in @((Join-Path $work 'caddy.log'), (Join-Path $work 'caddy.err'))) {
    if ((Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file).Length -gt 0) {
      Say "  $file says:"
      Get-Content -LiteralPath $file -Tail 20 | ForEach-Object { Say "    $_" }
    }
  }
  if ($caddy -and $caddy.HasExited) { Say "  caddy.exe has exited, code $($caddy.ExitCode)" }
}

function Wait-For([scriptblock] $condition, [int] $seconds, [string] $what) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    if (& $condition) { return }
    Start-Sleep -Milliseconds 500
  }
  Fail 91 $what "not true after $seconds seconds"
}

# The callback that records why a chain was refused and then refuses it: it never returns true, so nothing is trusted by it - it exists to name
# the fact. A compiled method rather than a scriptblock for the reason the product's own callback is one: Windows PowerShell 5.1 runs the TLS
# callback on a thread with no runspace, and a scriptblock there throws instead of recording.
if (-not ('ClinicTrustProbe' -as [type])) {
  try {
    Add-Type -TypeDefinition @'
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;

public static class ClinicTrustProbe {
  public static SslPolicyErrors Errors = SslPolicyErrors.None;
  public static bool Record(object sender, X509Certificate certificate, X509Chain chain, SslPolicyErrors errors) {
    Errors = errors;
    return false;
  }
}
'@
  } catch {
    Fail 1 'the proof''s own recording callback to compile' "Add-Type failed: $($_.Exception.Message)"
  }
}

# The policy errors behind a refusal, from a second handshake with the recording callback. `RemoteCertificateChainErrors` is the fact step 4 needs:
# an AuthenticationException is also what a protocol or cipher mismatch throws, so the exception's type narrows the answer but does not name it.
function Get-RefusalErrors([string] $address) {
  $uri = [uri] $address
  # A failure to even attempt the handshake is reported as itself, not as "the chain was not the reason": an empty answer and an error are different
  # facts and step 4 says which it got.
  $out = [pscustomobject] @{ Errors = [System.Net.Security.SslPolicyErrors]::None; Error = '' }
  [ClinicTrustProbe]::Errors = [System.Net.Security.SslPolicyErrors]::None
  $client = New-Object Net.Sockets.TcpClient
  try {
    $record = [System.Delegate]::CreateDelegate([System.Net.Security.RemoteCertificateValidationCallback], [ClinicTrustProbe].GetMethod('Record'))
    $client.Connect($uri.Host, $uri.Port)
    $ssl = New-Object Net.Security.SslStream($client.GetStream(), $false, $record)
    # The handshake is expected to fail - the callback refuses - so its exception is the point rather than a problem.
    try { $ssl.AuthenticateAsClient($uri.Host) } catch { } finally { $ssl.Dispose() }
  } catch {
    $out.Error = $_.Exception.Message
  } finally { $client.Close() }
  $out.Errors = [ClinicTrustProbe]::Errors
  return $out
}

# A TLS handshake the way a browser does it: no certificate callback, so the chain has to validate against this machine's own store. It returns
# whether the client accepted it, the error when it did not, the issuer of the leaf, and the thumbprint of the root the chain was built to - which
# is the fact that makes "trusted" mean "trusted through Caddy's intermediate to the certificate this install put in the store" rather than "some
# page loaded". The intermediate comes from Caddy's own authority directory, because a leaf on its own cannot be chained to anything.
function Test-ValidatedHandshake([string] $address) {
  $uri = [uri] $address
  # `Refused` is the difference this function exists for, and the exception's type only narrows it: a chain that does not validate is an
  # AuthenticationException, and a protocol or cipher mismatch throws the same one, so what names the chain as the reason is the recording
  # callback's `RemoteCertificateChainErrors` - not this catch. "Not answering" is the socket, the name that does not resolve and the timeout: the
  # failures that never reach a handshake at all, which is a different fact and must not be read as "untrusted".
  $result = [pscustomobject] @{ Ok = $false; Refused = $false; Error = ''; Issuer = ''; Root = '' }
  $client = New-Object Net.Sockets.TcpClient
  try {
    $client.Connect($uri.Host, $uri.Port)
    $ssl = New-Object Net.Security.SslStream($client.GetStream(), $false)
    try {
      $ssl.AuthenticateAsClient($uri.Host)
      $leaf = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($ssl.RemoteCertificate)
      $result.Issuer = $leaf.Issuer
      $chain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
      $chain.ChainPolicy.RevocationMode = [System.Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
      if ($script:CaddyIntermediate -and (Test-Path -LiteralPath $script:CaddyIntermediate)) {
        $chain.ChainPolicy.ExtraStore.Add((New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($script:CaddyIntermediate))) | Out-Null
      }
      $built = $chain.Build($leaf)
      if ($built -and $chain.ChainElements.Count -gt 0) {
        $result.Root = $chain.ChainElements[$chain.ChainElements.Count - 1].Certificate.Thumbprint
      }
      $result.Ok = $true
    } finally { $ssl.Dispose() }
  } catch {
    $result.Error = $_.Exception.Message
    # The inner exceptions, not the outer one: PowerShell wraps a .NET method's exception in a `MethodInvocationException`, so the
    # `AuthenticationException` is one level down - which is how the first version of this read a chain refusal as "the server did not answer".
    $inner = $_.Exception
    while ($null -ne $inner) {
      if ($inner -is [System.Security.Authentication.AuthenticationException]) { $result.Refused = $true; break }
      $inner = $inner.InnerException
    }
  } finally { $client.Close() }
  return $result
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
  # Every name this product has registered under, because the proof also runs as an upgrade: `KelanCare` is this build, `Kelan Care` and `Kelan Care Server`
  # are the two before it, and an entry left by either is a product installed on this machine. Matching only the newest name made the proof report "the
  # installer registered nothing" on an install that had registered, and the listing under it said so.
  Get-UninstallEntries | Where-Object { $_.DisplayName -like 'KelanCare*' -or $_.DisplayName -like 'Kelan Care*' } | Select-Object -First 1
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
  if ($caddy -and -not $caddy.HasExited) { Stop-Process -Id $caddy.Id -Force -ErrorAction SilentlyContinue }
  if ($hostsEntryAdded) {
    $kept = Get-Content -LiteralPath $hosts | Where-Object { $_ -notmatch 'clinic\.test' }
    Set-Content -LiteralPath $hosts -Value $kept
  }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

try {
  New-Item -ItemType Directory -Path $work -Force | Out-Null
  Say "log: $script:LogFile"

  # 1. The clinic's server. Caddy at the version `deploy/web.Dockerfile` pins, with `local_certs` - the option `deploy/modes/local.caddy` sets for
  #    a disconnected clinic - and the `/local-ca.crt` handler `deploy/Caddyfile` serves the authority's root from. The proof used to mint a
  #    self-signed certificate with openssl and serve it as both leaf and root, which meant Windows never had a chain to build; here the leaf is
  #    issued by Caddy's intermediate and the root is the file the installer will trust.
  Say '--- 1/11  the clinic''s server'
  # The version is not this script's to choose: `deploy/web.Dockerfile` pins the image a clinic runs, and a proof that quietly ran a different
  # Caddy would be proving something nobody deploys.
  $dockerfile = Join-Path $desktop '..\deploy\web.Dockerfile'
  if (-not (Test-Path -LiteralPath $dockerfile)) { Fail 1 'the image the clinic runs' "$dockerfile is not in this tree, so there is nothing to pin the proof's Caddy to" }
  $pinned = [regex]::Match((Get-Content -LiteralPath $dockerfile -Raw), '(?m)^FROM\s+caddy:([0-9]+\.[0-9]+\.[0-9]+)').Groups[1].Value
  if ($pinned -ne $CaddyVersion) { Fail 1 'the proof to run the Caddy version the image pins' "the proof runs $CaddyVersion and deploy/web.Dockerfile pins '$pinned'" }
  Say "  deploy/web.Dockerfile pins Caddy $pinned"

  $caddyDir = Join-Path $env:TEMP ('caddy-' + $CaddyVersion)
  $caddyExe = Join-Path $caddyDir 'caddy.exe'
  New-Item -ItemType Directory -Path $caddyDir -Force | Out-Null
  $zip = Join-Path $env:TEMP ('caddy-' + $CaddyVersion + '-windows-amd64.zip')
  if (-not (Test-Path -LiteralPath $zip)) {
    Say "  downloading $CaddyUrl"
    # The progress bar is a per-chunk write to the host and costs more than the download on a runner.
    $previousProgress = $ProgressPreference
    $ProgressPreference = 'SilentlyContinue'
    try { Invoke-WebRequest -Uri $CaddyUrl -OutFile $zip -UseBasicParsing } finally { $ProgressPreference = $previousProgress }
  }
  # Hashed every run, not only when the binary is missing: %TEMP% survives between runs on a person's machine, and an unverified caddy.exe left
  # there by an earlier run would otherwise be executed by a later one. A downloaded binary in a trust proof is a supply-chain question and the
  # answer is the hash - the one Caddy publishes for this release, which is what ties these bytes to the release the image pins.
  $digest = (Get-FileHash -LiteralPath $zip -Algorithm SHA512).Hash.ToLowerInvariant()
  if ($digest -ne $CaddySha512.ToLowerInvariant()) {
    Fail 1 'the Caddy archive to be the release this proof pins' "the file hashes to $digest" "The published digest for $CaddyUrl is $CaddySha512"
  }
  if (-not (Test-Path -LiteralPath $caddyExe)) {
    Expand-Archive -LiteralPath $zip -DestinationPath $caddyDir -Force
  }
  Say '  the archive matches the published digest'
  $version = Invoke-Native -program $caddyExe -arguments @('version') -Quiet
  if ($version.Code -ne 0) { Fail 1 'caddy.exe to run' "it exited $($version.Code)" }
  Say "  $($version.Lines[0])"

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

  # The page Caddy serves, and its authority's storage. Both inside the work directory: the only things this script touches outside it are the
  # hosts entry step 2 adds and the store the installer writes.
  $site = Join-Path $work 'site'
  New-Item -ItemType Directory -Path $site -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $site 'index.html') -Encoding ASCII -Value @'
<!doctype html>
<html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><title>العيادة</title></head>
  <body>
    <main id="clinic-page">
      <h1>عيادة الاختبار</h1>
      <p id="served">This page is served over https by Caddy's own local authority.</p>
      <p id="links">
        <a id="outside" href="https://outside.test:8443/outside-target?from=the-window">a link that is not the clinic's</a>
        <a id="inside" href="/?from=inside">a link that is</a>
      </p>
    </main>
  </body>
</html>
'@
  $env:CLINIC_CADDY_DATA = Join-Path $work 'caddy-data'
  $env:CLINIC_CADDY_SITE = $site
  $env:CLINIC_CADDY_HOST = ([uri] $Address).Host
  $env:CLINIC_CADDY_PORT = "$Port"
  $rootFile = Join-Path $env:CLINIC_CADDY_DATA 'pki\authorities\local\root.crt'
  $script:CaddyIntermediate = Join-Path $env:CLINIC_CADDY_DATA 'pki\authorities\local\intermediate.crt'
  Start-Caddy $caddyExe 1
  Say "  Caddy is serving $Address from its own local authority"

  # 2. The name. `clinic.test` is the stand-in for `clinic.local`: a name on this machine that resolves here, which is what the address rules and
  #    the certificate both need.
  Say '--- 2/11  the name'
  if (-not (Select-String -LiteralPath $hosts -Pattern 'clinic\.test' -Quiet)) {
    Add-Content -LiteralPath $hosts -Value '127.0.0.1 clinic.test'
    $hostsEntryAdded = $true
  }
  Say '  clinic.test resolves to 127.0.0.1'

  # The trust step's helper, run against the label Caddy actually uses - `application/pkix-cert`, from the `.crt` extension - and the ones a
  # different server might: octet-stream and text/plain. The real label is in the set rather than implied by it, and the others stay because a
  # helper that only works on Caddy's label is the same trap in the other direction. It is extracted from the shipped script rather than copied, so
  # what is proved is what ships.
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
  # Each request asserts the label it got as well as the body it parsed: a probe that only checks the certificate passes when every request
  # answers the same label, which is exactly what happens if the handlers that set the labels are removed - the helper would look proved against
  # three content types while it had only ever seen one.
  # The unlabelled request is whatever the platform's mime table says a `.crt` is: `application/pkix-cert` on Linux, and
  # `application/x-x509-ca-cert` on Windows, which Go answers from the registry. Both are Caddy's own answer on the platform it runs on, so both
  # are accepted - and the fact that the same server gives a different label on a different platform is the reason the helper decides by content.
  $labels = @(
    @{ Query = ''; Types = @('application/pkix-cert', 'application/x-x509-ca-cert') },
    @{ Query = '?type=octet'; Types = @('application/octet-stream') },
    @{ Query = '?type=text'; Types = @('text/plain') }
  )
  foreach ($label in $labels) {
    $response = Invoke-WebRequest -Uri ($args[0] + '/local-ca.crt' + $label.Query) -UseBasicParsing -TimeoutSec 10
    $type = [string] $response.Headers['Content-Type']
    $accepted = $false
    foreach ($expected in $label.Types) { if ($type -like ($expected + '*')) { $accepted = $true } }
    if (-not $accepted) { throw "asked for $($label.Types -join ' or ') with '$($label.Query)' and the server answered '$type'" }
    $text = Get-BodyText $response
    if ([string]::IsNullOrWhiteSpace($text) -or $text -notmatch 'BEGIN CERTIFICATE') {
      $kind = if ($response.Content -is [byte[]]) { 'bytes' } else { 'text' }
      throw "no certificate from '$($label.Query)': Content came as $kind, $($response.RawContentLength) bytes"
    }
    Write-Output "  read the certificate from '$($label.Query)' as $type"
  }
} finally {
  [Net.ServicePointManager]::ServerCertificateValidationCallback = $null
}
'@
  Set-Content -LiteralPath $helperProbe -Value ($helper.Value + "`n" + $helperProbeBody) -Encoding ASCII
  $probed = Invoke-Native -program 'powershell' -arguments @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $helperProbe, $Address, $compileSource)
  if ($probed.Code -ne 0) { Fail 1 'the trust step to read the certificate whatever the server calls it' 'the helper did not return a certificate for every content type; the message above says which' }

  # 3. The build. The address is compiled in by the build step, as it is for a clinic, so this is the same command a release uses.
  Say '--- 3/11  the build'
  Push-Location $desktop
  try {
    $env:CLINIC_ADDRESS = $Address
    Run 'npm' @('ci', '--no-audit', '--no-fund') 'npm ci in desktop'
    # The setup carries the clinic's payload, and this proof does not build one: it proves the shell - the installer's elevated step, the store, the
    # window. A placeholder is what keeps `npm run dist` from failing on a missing `extraResources` source, and the line printed below says what the
    # build this proof installs therefore cannot do. Without it the lane read `file source doesn't exist from=...desktop\payload` and went green,
    # having installed a setup whose `customInstall` runs an `install-host.ps1` that is not in it. The setup that installs a clinic is
    # `windows-installer.yml`'s, and that lane runs the .exe it built on a clean machine.
    $placeholder = Join-Path $desktop 'payload'
    if (-not (Test-Path -LiteralPath $placeholder)) { New-Item -ItemType Directory -Path $placeholder -Force | Out-Null }
    Set-Content -LiteralPath (Join-Path $placeholder 'README.txt') -Value 'assembled by deploy/windows/setup/build-payload.ps1; this proof builds the shell, not the clinic' -Encoding ASCII
    Say '  a placeholder payload: this setup proves the shell, not the clinic (that is windows-installer.yml)'
    Run 'npm' @('run', 'dist') 'electron-builder'
  } finally { Pop-Location }
  $installer = Get-ChildItem -LiteralPath (Join-Path $desktop 'dist') -Filter 'KelanCare-Setup-*.exe' | Select-Object -First 1
  if (-not $installer) { Fail 3 'the NSIS installer' 'dist holds no KelanCare-Setup-*.exe' }
  Say "  $($installer.Name)"

  # 4. Before the install: the same build, unpacked, has to say `untrusted` - the store holds no root for the clinic yet - and show the
  #    fingerprint it read from the server. This is the answer Linux cannot give: its store cannot be read, so the page says `unknown` there.
  Say '--- 4/11  before the install'
  # The two digests of the bytes that were served: the SHA-256 the page shows and the SHA-1 the store addresses a certificate by. Computed here,
  # from Caddy's own root file - the file `deploy/Caddyfile` serves at /local-ca.crt - so nothing below can agree with itself by reading a record.
  $base64 = (Get-Content -LiteralPath $rootFile -Raw) -replace '-----BEGIN CERTIFICATE-----', '' -replace '-----END CERTIFICATE-----', '' -replace '\s', ''
  $der = [Convert]::FromBase64String($base64)
  $x509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]] $der)
  $thumbprint = $x509.Thumbprint
  $sha256 = ([System.Security.Cryptography.SHA256]::Create().ComputeHash($der)) | ForEach-Object { $_.ToString('X2') }
  $env:CLINIC_FINGERPRINT = $sha256 -join ':'
  Say "  the served root is $thumbprint, $($sha256 -join ':')"
  $env:CLINIC_APP = Join-Path $desktop 'dist\win-unpacked\KelanCare.exe'
  if (-not (Test-Path -LiteralPath $env:CLINIC_APP)) { Fail 4 'the unpacked build' $env:CLINIC_APP 'electron-builder --dir writes dist\win-unpacked.' }
  Push-Location $desktop
  try { Run 'npx' @('playwright', 'test', '--config', 'windows/playwright.config.mjs', 'untrusted.spec.mjs') 'the untrusted state' } finally { Pop-Location }
  Say '  it says untrusted, and shows the served fingerprint'
  # The same fact at the layer the window actually uses. A client that validates certificates - no callback, the machine's own store - has to
  # refuse Caddy's leaf, because the authority that issued it is not trusted here yet. Without this, "untrusted" is a string the page printed;
  # with it, the chain really is untrusted on this machine.
  $refused = Test-ValidatedHandshake $Address
  if ($refused.Ok) { Fail 4 'the chain to be refused before the install' "a validating client accepted it, ending at $($refused.Root)" }
  # And refused for the right reason. The exception's type narrows it: an AuthenticationException is not a refused connection, a name that does not
  # resolve or a timeout, and each of those fails here. But a protocol or cipher mismatch throws the same exception, so the type alone does not say
  # the chain was the reason - the recording callback below does, by requiring RemoteCertificateChainErrors among the policy errors.
  if (-not $refused.Refused) { Fail 4 'the handshake to fail because the chain is untrusted, not because the server did not answer' $refused.Error }
  # And the reason, named rather than inferred: a protocol or cipher mismatch throws the same exception, so the policy errors are read from a
  # second handshake and the chain has to be among them.
  $refusal = Get-RefusalErrors $Address
  if ($refusal.Error) { Fail 4 'the recording handshake to run' $refusal.Error }
  if ((([int] $refusal.Errors) -band ([int] [System.Net.Security.SslPolicyErrors]::RemoteCertificateChainErrors)) -eq 0) {
    Fail 4 'the refusal to be the chain, not the protocol' "the recording callback reported '$($refusal.Errors)'"
  }
  Say "  a validating client refuses it: $($refused.Error) [$($refusal.Errors)]"

  # 5. The install, silently. This is the step under test: the installer is elevated, so `customInstall` runs `trust-root.ps1` without a prompt,
  #    the script reads the root from the address compiled into it and adds it to the machine's store.
  Say '--- 5/11  the install'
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
    # Every name this product has installed under, the current one last: the listing exists to show whether a *previous* folder survived, so a list that
    # names only the new one cannot answer the question it is printed for.
    foreach ($name in @('Kelan Care Server', 'Kelan Care', 'KelanCare', 'clinic-desktop')) {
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
    Fail 5 'the install to register itself' 'no uninstall entry whose DisplayName starts with "KelanCare" or "Kelan Care", and nothing under Program Files' 'Run the installer without /S on a Windows machine: its details page says which step it stopped at.'
  }
  $located = Get-InstallRoot $entry
  if (-not $located) { Fail 5 'the install to name its directory' "the entry $($entry.DisplayName) carries neither a UninstallString nor a DisplayIcon that names a path" "UninstallString: $($entry.UninstallString); DisplayIcon: $($entry.DisplayIcon)" }
  $installed = $located.Root
  # The value is a claim about a directory; the executable is the fact. Whatever the key says, this is what makes the root right.
  $app = Join-Path $installed 'KelanCare.exe'
  if (-not (Test-Path -LiteralPath $app)) { Fail 5 'the app in the install root' $app "the entry's $($located.From) names $($located.Value)" }
  Say "  installed to $installed as $($entry.DisplayName), from its $($located.From)"

  # 5. The store, and the record. The thumbprint is computed here from the served file, not read from the record - a record that agreed with
  #    itself would prove nothing.
  Say '--- 6/11  the store'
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
  # And the chain, which is the thing a self-signed fixture could never prove: a validating client must now accept Caddy's leaf, and the root it
  # builds the chain to must be the certificate this install put in the store - not some other authority that happened to be there.
  $accepted = Test-ValidatedHandshake $Address
  if (-not $accepted.Ok) { Fail 6 'a validating client to accept the clinic address once the root is installed' $accepted.Error }
  if ($accepted.Root -ne $thumbprint) { Fail 6 'the chain to end at the installed root' "it ended at $($accepted.Root), not $thumbprint" }
  Say "  a validating client accepts it: $($accepted.Issuer) -> the installed root"

  # 6. The window. The app is the installed one, not the checkout, and it has to reach the clinic's address on its own: a machine that trusts the
  #    root is a machine that should never see the certificate page again.
  Say '--- 7/11  the window and the hand-off'
  $env:CLINIC_APP = $app
  $env:CLINIC_ADDRESS = $Address
  Push-Location $desktop
  try { Run 'npx' @('playwright', 'test', '--config', 'windows/playwright.config.mjs', 'window.spec.mjs') 'the window test' } finally { Pop-Location }
  Say '  the window opened on the clinic address, and an outside link reached the opener as the exact address while a same-origin one stayed'

  # 8. The rotation. A clinic's server can be rebuilt - a Caddy data volume recreated mints a new authority - and the machine that trusted the old
  #    root has to end up trusting the new one and nothing else. The record is the only thing that says this product put the old root there, so the
  #    install reads it, removes what it names, and only then adds the root it was served. Without that, the machine trusts a dead authority for
  #    good and nothing in the product ever says so.
  Say '--- 8/11  the rotation'
  # The state going in, asserted rather than assumed: "the old root is gone" after the rotation means nothing unless the machine was trusting it
  # before. A machine that never had it would satisfy that assertion for free.
  if (-not (Test-InStore $thumbprint)) { Fail 8 'the machine to be trusting the first root before the rotation' "certutil does not list $thumbprint" }
  $beforeRecord = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
  if ($beforeRecord.thumbprint -ne $thumbprint) { Fail 8 'the record to name the first root before the rotation' "it names $($beforeRecord.thumbprint)" }
  Say "  going in: the store holds $thumbprint and the record names it"
  if ($caddy -and -not $caddy.HasExited) { Stop-Process -Id $caddy.Id -Force }
  Start-Sleep -Seconds 2
  Remove-Item -LiteralPath $env:CLINIC_CADDY_DATA -Recurse -Force
  Start-Caddy $caddyExe 8
  $rotatedBase64 = (Get-Content -LiteralPath $rootFile -Raw) -replace '-----BEGIN CERTIFICATE-----', '' -replace '-----END CERTIFICATE-----', '' -replace '\s', ''
  $rotatedDer = [Convert]::FromBase64String($rotatedBase64)
  $rotatedX509 = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]] $rotatedDer)
  $rotatedThumbprint = $rotatedX509.Thumbprint
  if ($rotatedThumbprint -eq $thumbprint) { Fail 8 'the clinic''s server to have been rebuilt' "Caddy served $thumbprint again after its data directory was removed, so there is nothing to rotate" }
  Say "  the server now serves $rotatedThumbprint, where this machine trusted $thumbprint"

  $reinstall = Start-Process -FilePath $installer.FullName -ArgumentList '/S' -Wait -PassThru
  if ($reinstall.ExitCode -ne 0) { Fail 8 'the installer, over a machine that trusts the replaced root' "it exited $($reinstall.ExitCode)" }
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline -and -not (Test-InStore $rotatedThumbprint)) { Start-Sleep -Seconds 2 }
  if (-not (Test-InStore $rotatedThumbprint)) {
    Show-CaddyOutput
    Fail 8 'the new root to be in the store after the install' "certutil does not list $rotatedThumbprint"
  }
  # The point of the step: the replaced root is gone, not merely joined by the new one.
  if (Test-InStore $thumbprint) {
    Fail 8 'the replaced root to be removed from the store' "$thumbprint is still trusted although this product's record no longer names it" 'trust-root.ps1 removes the thumbprint the previous record named, before it adds the served root.'
  }
  Say '  the replaced root is gone from LocalMachine\Root'
  $written = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
  if ($written.thumbprint -ne $rotatedThumbprint) { Fail 8 'the record to name the root that is now served' "it names $($written.thumbprint)" }
  if ($written.by -ne 'installer') { Fail 8 'the record to say the installer wrote it' "it says $($written.by)" }
  $rotatedChain = Test-ValidatedHandshake $Address
  if (-not $rotatedChain.Ok) { Fail 8 'a validating client to accept the rebuilt server' $rotatedChain.Error }
  if ($rotatedChain.Root -ne $rotatedThumbprint) { Fail 8 'the chain to end at the new root' "it ended at $($rotatedChain.Root)" }
  Say '  the record names the new root, and a validating client chains to it'

  # 9. The undo: an uninstall removes what this install added, and only that.
  Say '--- 9/11  the undo'
  # The state going in: the second root is trusted and the record names it, so "the uninstall removed it" is about this root and not about an empty
  # store. The first root is not mentioned because the rotation removed it - there is nothing of it left for the uninstaller to find, and that is
  # what step 8 established.
  if (-not (Test-InStore $rotatedThumbprint)) { Fail 9 'the machine to be trusting the second root before the undo' "certutil does not list $rotatedThumbprint" }
  $undoRecord = Get-Content -LiteralPath $record -Raw | ConvertFrom-Json
  if ($undoRecord.thumbprint -ne $rotatedThumbprint) { Fail 9 'the record to name the second root before the undo' "it names $($undoRecord.thumbprint)" }
  Say "  going in: the store holds $rotatedThumbprint and the record names it; the first root was removed by the rotation"
  $uninstaller = Get-ChildItem -LiteralPath $installed -Filter 'Uninstall*.exe' | Select-Object -First 1
  if (-not $uninstaller) { Fail 9 'the uninstaller' "no Uninstall*.exe in $installed" }
  $removal = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait -PassThru
  if ($removal.ExitCode -ne 0) { Fail 9 'the uninstaller' "it exited $($removal.ExitCode)" }
  # After a rotation the record names the second root, so this is also the check that the undo removes what the record names rather than the first
  # one it ever saw.
  Wait-For { -not (Test-InStore $rotatedThumbprint) } 60 "certutil to stop listing $rotatedThumbprint"
  if (Test-Path -LiteralPath $record) { Fail 9 'the record to be removed with the certificate' $record }
  Say '  the root and the record are both gone'

  # 9. The state a clinic hits when the host install finished before its server was up: `trust-root.ps1` retries, gives up, exits non-zero, and the
  #    install carries on. Nothing is trusted, nothing is recorded, and the app says the server is not answering instead of pretending.
  Say '--- 10/11  the server was down'
  if ($caddy -and -not $caddy.HasExited) { Stop-Process -Id $caddy.Id -Force }
  Start-Sleep -Seconds 2
  $again = Start-Process -FilePath $installer.FullName -ArgumentList '/S' -Wait -PassThru
  if ($again.ExitCode -ne 0) { Fail 10 'the install to carry on when the trust step cannot read the server' "it exited $($again.ExitCode)" }
  if (Test-InStore $rotatedThumbprint) { Fail 10 'nothing to have been trusted' 'the root is in the store although the server never answered' }
  if (Test-Path -LiteralPath $record) { Fail 10 'no record to have been written' $record }
  $againEntry = Find-ProductEntry
  if (-not $againEntry) { Fail 10 'the product to be installed anyway' 'no uninstall entry after the second install' }
  $againLocated = Get-InstallRoot $againEntry
  if (-not $againLocated) { Fail 10 'the product to be installed anyway' "the entry $($againEntry.DisplayName) names no path" "UninstallString: $($againEntry.UninstallString); DisplayIcon: $($againEntry.DisplayIcon)" }
  $installedAgain = $againLocated.Root
  $env:CLINIC_APP = Join-Path $installedAgain 'KelanCare.exe'
  Push-Location $desktop
  try { Run 'npx' @('playwright', 'test', '--config', 'windows/playwright.config.mjs', 'unreachable.spec.mjs') 'the unreachable state' } finally { Pop-Location }
  Say '  the install carried on, nothing was trusted, and the page says the server is not answering'
  $uninstaller = Get-ChildItem -LiteralPath $installedAgain -Filter 'Uninstall*.exe' | Select-Object -First 1
  if ($uninstaller) { Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait | Out-Null }

  # 11. The consent prompt, and why this machine cannot show it. The install runs elevated here because the job user is an administrator and UAC is
  #     set to elevate without asking, so the prompt a clinic sees is never exercised and a green run says nothing about it. The machine's own values
  #     are printed as the evidence for that, and the premise of the conclusion is asserted: if a future image runs the job unelevated, or turns the
  #     prompt back on, this step fails and the conclusion is read again rather than quietly staying true.
  Say '--- 11/11  the consent prompt'
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  $elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  $policies = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
  $consent = $policies.ConsentPromptBehaviorAdmin
  $lua = $policies.EnableLUA
  $secureDesktop = $policies.PromptOnSecureDesktop
  $sessionId = (Get-Process -Id $PID).SessionId
  Say "  elevated token: $elevated; UAC: EnableLUA=$lua ConsentPromptBehaviorAdmin=$consent PromptOnSecureDesktop=$secureDesktop; session $sessionId"
  if (-not $elevated) { Fail 11 'this machine to be running the proof elevated, which is why the install never asks' 'the token is filtered, so a prompt may have been involved and this run says nothing about it' }
  if ($consent -ne 0) { Fail 11 'the administrator consent prompt to be switched off on this machine' "ConsentPromptBehaviorAdmin is $consent, so the prompt is either being answered or being shown - neither is this proof's to claim" }
  Say '  so the prompt a clinic sees is not exercised here: the job user is an administrator, and UAC elevates it without asking. What would'
  Say '  establish it: a machine with UAC at its default - a prompt for administrators, on the secure desktop - where a non-elevated user starts'
  Say '  the installer: the dialog appears, approving it completes the install and the trust step, and cancelling it leaves nothing installed,'
  Say '  nothing in the store and no record.'

  Say 'the shell installed, trusted the clinic root, opened the clinic address, handed an outside link to the opener as the exact address and kept a'
  Say 'same-origin one in the window, gave both back on uninstall, and refused to trust anything when its server was down. It could not see the UAC'
  Say 'consent prompt, and step 11 says why and what would. log:'
  Say "  $script:LogFile"
  exit 0
} finally {
  Cleanup
}
