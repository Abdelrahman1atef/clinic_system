<#
  079 (WP-06 slice 1, task 6): the acceptance table, taken on a real Windows machine with a real installation behind it.

  Run after the setup has installed the product and the clinic answers, so the gate is asked about a machine that exists: an installed version, a
  migrated database, a data root with a `.env`, and services running. What the table proves is the gate's answer; what B1 and B2 also check is that
  asking costs nothing - no service is stopped, restarted or replaced, and nothing in `Configuration` is written. Nothing outside `Updates\` is
  written at all except the trust file this proof puts there and restores on the way out.

  The certificate is one this script mints and trusts for the length of the run. That is enough to prove the gate reads a signature and compares a
  thumbprint, and it is not enough to prove anything about a certificate a clinic will one day hold (A11's note in `acceptance.md` says so).

  Every package it builds lives under `Updates\`, which is the directory a real package would arrive in. The trust file is the one real machine-wide
  thing it touches, and it is removed on the way out: with no trust file, which is the state of every clinic machine today, the gate refuses.
#>
param(
  # The folder the setup installs into: `%ProgramFiles%\KelanCare`, which is what the shell's own name is. `C:\Program Files\Kelancare` was
  # this script's first guess and it is wrong - the first run of the proof died on a path that has never existed.
  [string]$InstallRoot = (Join-Path $env:ProgramFiles 'KelanCare'),
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  # The gate itself. Defaults to the copy beside this script, which is the copy the payload carries.
  [string]$GateScript = ''
)

$ErrorActionPreference = 'Stop'

# 079 (#409): this file mints CMS signatures, and so does the gate. Windows PowerShell 5.1 does not load `System.Security` on its own - the gate would
# have thrown `Cannot find type` on the first real update, on the machine it exists for. The proof is run with `powershell.exe` (5.1) on purpose, so
# this is where that shows up; the sentence names what is missing rather than leaving a bare type error.
try {
  Add-Type -AssemblyName System.Security -ErrorAction Stop
} catch {
  throw ('this machine cannot load System.Security, so no signature can be made or checked: ' + $_.Exception.Message)
}
if ($null -eq ('System.Security.Cryptography.Pkcs.SignedCms' -as [type])) {
  throw 'this machine cannot load System.Security.Cryptography.Pkcs.SignedCms, so no signature can be made or checked'
}
. (Join-Path $PSScriptRoot 'installed-version.ps1')
. (Join-Path $PSScriptRoot 'gate-room.ps1')

$script:failures = 0
$script:lastRoom = $null
function Say([string]$text) { Write-Host $text }
function Pass([string]$text) { Write-Host ('  PASS  ' + $text) }
function Fail([string]$text) { Write-Host ('  FAIL  ' + $text); $script:failures = $script:failures + 1 }

if ($GateScript -eq '') { $GateScript = Join-Path $PSScriptRoot 'verify-update.ps1' }
if (-not (Test-Path -LiteralPath $GateScript)) { throw ('the gate script is not there: ' + $GateScript) }

$configurationDir = Join-Path $DataRoot 'Configuration'
$updatesDir = Join-Path $DataRoot 'Updates'
$trustFile = Join-Path $configurationDir 'update-trust.json'
$envFile = Join-Path $configurationDir '.env'
$psql = Join-Path $DataRoot 'Host\pgsql\bin\psql.exe'

# ---------------------------------------------------------------------------------------------------------------- what the machine has applied

function Get-DotEnvValue {
  param([string]$Path, [string]$Key)
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    if ($line -match ('^' + [regex]::Escape($Key) + '=(.*)$')) { return $Matches[1].Trim() }
  }
  return ''
}

# The same stripping `verify-update.ps1` does, for the same reason: libpq refuses Prisma's `?schema=public` outright.
function Get-LibpqUrl {
  param([string]$Url)
  $refused = @('schema', 'connection_limit', 'pool_timeout', 'pgbouncer', 'statement_cache_size', 'socket_timeout')
  $queryAt = $Url.IndexOf('?')
  if ($queryAt -lt 0) { return $Url }
  $base = $Url.Substring(0, $queryAt)
  $kept = @()
  foreach ($pair in $Url.Substring($queryAt + 1).Split('&')) {
    if ($pair -eq '') { continue }
    if ($refused -contains $pair.Split('=')[0]) { continue }
    $kept += $pair
  }
  if ($kept.Count -eq 0) { return $base }
  return $base + '?' + ($kept -join '&')
}

Say ('update gate proof: install ' + $InstallRoot)
Say ('                    data    ' + $DataRoot)

if (-not (Test-Path -LiteralPath $psql)) { throw ('the database client is not there: ' + $psql) }
if (-not (Test-Path -LiteralPath $envFile)) { throw ('the installation has no .env: ' + $envFile) }
$databaseUrl = Get-LibpqUrl (Get-DotEnvValue $envFile 'DATABASE_URL')
# Flags first, the connection string last: Windows' psql does not permute its arguments, so anything after the dbname is an "extra command-line argument"
# and is ignored - which is how the first two runs of this file saw an empty migration history. `-t -A -c` as three flags, not `-tAc`, for the same reason.
$rows = & $psql -t -A -c 'select migration_name from _prisma_migrations where finished_at is not null order by started_at' $databaseUrl
if ($LASTEXITCODE -ne 0) { throw 'the database would not say which migrations it has applied' }
$applied = @()
foreach ($row in $rows) { $name = ([string]$row).Trim(); if ($name -ne '') { $applied += $name } }
if ($applied.Count -lt 2) { throw ('this database has applied ' + $applied.Count + ' migration(s); the table needs at least two to tell a prefix from a set') }
Say ('                    applied ' + $applied.Count + ' migrations, latest ' + $applied[$applied.Count - 1])

# 079 (#409): the same order the gate uses, in `installed-version.ps1`, so the packages this table builds are for the version the gate will compare
# them against. Reading `Host\app\package.json` here - the server's, `1.0.0` - is what made the first run build packages for a version no gate would
# accept.
$installed = Get-InstalledVersion -InstallRoot $InstallRoot -DataRoot $DataRoot
$installedVersion = $installed.version
Say ('                    version ' + $installedVersion + '  (from ' + $installed.source + ')')

# ---------------------------------------------------------------------------------------------------------------- the certificates

function New-CodeSigningCertificate([string]$subject) {
  return New-SelfSignedCertificate -Type CodeSigningCert -Subject $subject -CertStoreLocation 'Cert:\LocalMachine\My' -NotAfter (Get-Date).AddDays(2)
}

function Trust([System.Security.Cryptography.X509Certificates.X509Certificate2]$certificate) {
  foreach ($name in @('Root', 'TrustedPublisher')) {
    $store = New-Object System.Security.Cryptography.X509Certificates.X509Store($name, 'LocalMachine')
    $store.Open('ReadWrite')
    try { $store.Add($certificate) } finally { $store.Close() }
  }
}

Say ''
Say '[1] two certificates: one this machine trusts for the run, one it does not'
$trusted = New-CodeSigningCertificate 'CN=Kelancare update proof'
Trust $trusted
$other = New-CodeSigningCertificate 'CN=Kelancare update proof, another key'
$thumbprint = ($trusted.Thumbprint -replace '\s', '').ToUpperInvariant()
Say ('      trusted ' + $thumbprint)
Say ('      other   ' + ($other.Thumbprint -replace '\s', '').ToUpperInvariant())

# ---------------------------------------------------------------------------------------------------------------- packages

# A stand-in installer: the gate checks that the file the manifest names is present and is the file the manifest's digest describes, and a real
# 671 MB setup would only make this proof slower. Any PE file can carry an Authenticode signature; this one is the runner's own Notepad.
# 079 (#409): the stand-in has to be an *unsigned* executable, because `Set-AuthenticodeSignature` appends to a file that already carries a signature and
# `Get-AuthenticodeSignature` reports the first one. `notepad.exe` is signed by Microsoft, so every package the proof built was "signed, but not by a
# certificate this machine trusts" - the gate was right and the harness was lying about what it had made. The shell's own executable is what a real
# package carries and is unsigned until a release is signed.
$standInSource = Join-Path $InstallRoot 'KelanCare.exe'
if (-not (Test-Path -LiteralPath $standInSource)) {
  throw ('the proof needs an unsigned executable to stand in for the installer, and there is none at ' + $standInSource + '. A stand-in that is already signed makes every row blame the gate for the harness.')
}

function New-ManifestSignature([string]$manifestPath, [string]$signaturePath, $certificate) {
  $content = New-Object System.Security.Cryptography.Pkcs.ContentInfo(, [System.IO.File]::ReadAllBytes($manifestPath))
  $cms = New-Object System.Security.Cryptography.Pkcs.SignedCms($content, $true)
  $cms.ComputeSignature((New-Object System.Security.Cryptography.Pkcs.CmsSigner($certificate)))
  [System.IO.File]::WriteAllBytes($signaturePath, $cms.Encode())
}

function New-Package {
  param(
    [string]$Name,
    [string]$Version = '0.2.0',
    [int]$Epoch = 1,
    $SchemaFrom = $null,
    [switch]$UnsignedInstaller,
    [switch]$SignWithOtherKey,
    [switch]$SignManifestWithOtherKey,
    [switch]$NoManifestSignature,
    [switch]$EditAfterSigning,
    [switch]$ReplaceInstallerAfterSigning
  )
  $dir = Join-Path $updatesDir $Name
  if (Test-Path -LiteralPath $dir) { Remove-Item -LiteralPath $dir -Recurse -Force }
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  $installerFile = 'KelanCare-Setup-' + $Version + '.exe'
  $installerPath = Join-Path $dir $installerFile
  Copy-Item -LiteralPath $standInSource -Destination $installerPath -Force
  if (-not $UnsignedInstaller) {
    $signer = $trusted
    if ($SignWithOtherKey) { $signer = $other }
    Set-AuthenticodeSignature -LiteralPath $installerPath -Certificate $signer -HashAlgorithm SHA256 | Out-Null
    # The assertion that would have caught the stand-in: if the file already carried a signature, `Set-AuthenticodeSignature` appends and
    # `Get-AuthenticodeSignature` reports the first one, so every row would fail as "signed by a certificate this machine does not trust" while the
    # package the proof built was fine.
    $signed = Get-AuthenticodeSignature -LiteralPath $installerPath
    if ($null -eq $signed.SignerCertificate -or $signed.SignerCertificate.Thumbprint -ne $signer.Thumbprint) {
      $who = 'nothing'
      if ($null -ne $signed.SignerCertificate) { $who = $signed.SignerCertificate.Thumbprint }
      throw ('the installer in package ' + $Name + ' is signed by ' + $who + ', not by the certificate this proof just used (' + $signer.Thumbprint + '). The stand-in carries a signature of its own, so this package proves nothing about the gate.')
    }
  }
  $digest = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($null -eq $SchemaFrom) { $SchemaFrom = @(, $applied) }
  $manifest = [ordered]@{
    product = 'kelancare'
    version = $Version
    schema = [ordered]@{ from = $SchemaFrom; to = '20261230090000_inventory' }
    trust_epoch = $Epoch
    installer = [ordered]@{ file = $installerFile; sha256 = $digest }
    released_at = '2026-12-30T09:00:00Z'
  }
  $manifestPath = Join-Path $dir 'manifest.json'
  [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
  if (-not $NoManifestSignature) {
    $manifestSigner = $trusted
    if ($SignManifestWithOtherKey) { $manifestSigner = $other }
    New-ManifestSignature $manifestPath (Join-Path $dir 'manifest.json.sig') $manifestSigner
  }
  if ($EditAfterSigning) {
    # One character in the version, after the signature was made: the signature no longer covers these bytes.
    # A regex rather than one spelled-out line: `ConvertTo-Json`'s spacing is not this script's to depend on, and a replace that matched nothing
    # would leave A4 reporting an accepted package, which is a failure that says "the gate is broken" about a test that never edited anything.
    $edited = [regex]::Replace([System.IO.File]::ReadAllText($manifestPath), '"version"\s*:\s*"0\.2\.0"', '"version":"0.2.1"')
    [System.IO.File]::WriteAllText($manifestPath, $edited, (New-Object System.Text.UTF8Encoding($false)))
  }
  if ($ReplaceInstallerAfterSigning) {
    # A different file under the name the manifest names, with the manifest untouched.
    Copy-Item -LiteralPath $standInSource -Destination (Join-Path $dir 'other.exe') -Force
    $bytes = [System.IO.File]::ReadAllBytes((Join-Path $dir 'other.exe'))
    $bytes[0x200] = [byte](($bytes[0x200] + 1) % 256)
    [System.IO.File]::WriteAllBytes($installerPath, $bytes)
    Remove-Item -LiteralPath (Join-Path $dir 'other.exe') -Force
  }
  return $dir
}

# Written as text rather than through `ConvertTo-Json`, because PowerShell 5.1 unrolls a one-element array: a file that says
# `"certificate_thumbprints": "ABC…"` is not a trust file this product can read, and the proof would then be reporting the gate's refusal of a
# malformed file as the refusal it meant to take.
function Write-TrustFile([int]$epoch, [string[]]$thumbprints) {
  $json = '{"epoch":' + $epoch + ',"certificate_thumbprints":["' + ($thumbprints -join '","') + '"],"require_signature":true}'
  [System.IO.File]::WriteAllText($trustFile, $json, (New-Object System.Text.UTF8Encoding($false)))
}

# ---------------------------------------------------------------------------------------------------------------- the table

$hadTrustFile = Test-Path -LiteralPath $trustFile
$trustBackup = ''
if ($hadTrustFile) {
  $trustBackup = [System.IO.File]::ReadAllText($trustFile)
}
$envBefore = (Get-Item -LiteralPath $envFile).LastWriteTimeUtc
# The configuration folder, minus the one file this proof writes and restores itself. A gate that refuses correctly and rewrites something here on the
# way is not a gate.
$configurationBefore = @{}
foreach ($file in @(Get-ChildItem -LiteralPath $configurationDir -File -Recurse | Where-Object { $_.Name -ne 'update-trust.json' })) {
  $configurationBefore[$file.FullName] = $file.LastWriteTimeUtc
}
# Process id, not status: a service that was stopped and started again is `Running` at both ends, and that is exactly the thing B1 exists to catch.
$servicesBefore = @{}
foreach ($name in @('kelancare-postgres', 'clinic-api', 'clinic-worker', 'clinic-gateway')) {
  $servicesBefore[$name] = [int64](Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $name + "'")).ProcessId
}

function Invoke-Gate([string]$PackageDir, [int64]$FreeBytes = -1) {
  $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $GateScript, '-Package', $PackageDir, '-InstallRoot', $InstallRoot, '-DataRoot', $DataRoot)
  if ($FreeBytes -ge 0) { $arguments += @('-FreeBytes', [string]$FreeBytes) }
  # 079: what this proof actually hands the gate, printed before the gate runs. A11 and A10 both supply a room figure and both came back "0 GB free", so the
  # figure was not arriving - and a row that reports the symptom without the argument cannot tell a product fault from a harness one.
  Say ('        gate: FreeBytes=' + [string]$FreeBytes + ' arguments=' + (($arguments | ForEach-Object { [string]$_ }) -join ' '))
  $roomFile = Join-Path $env:TEMP 'kelancare-gate-room.txt'
  # A line left by an earlier run would be read as this one's.
  if (Test-Path -LiteralPath $roomFile) { Remove-Item -LiteralPath $roomFile -Force }
  $output = & powershell @arguments 2>&1
  $code = $LASTEXITCODE
  # The gate's own view of the room, from the file it writes rather than its stdout: its stdout is one line by contract. `supplied=` is what arrived at
  # the gate, so a figure lost in the process hop reads as `supplied=-1` here instead of as a mystery on the next run.
  $script:lastRoom = Read-GateRoom $roomFile
  if (Test-Path -LiteralPath $roomFile) {
    Say ('        gate room: ' + (Get-Content -LiteralPath $roomFile -Raw).Trim())
    Remove-Item -LiteralPath $roomFile -Force -ErrorAction SilentlyContinue
  }
  return @{ code = $code; text = (@($output) | ForEach-Object { [string]$_ }) -join "`n" }
}

function Check([string]$row, [string]$packageDir, [int]$expectCode, [string]$expectLine, [int64]$FreeBytes = -1) {
  $result = Invoke-Gate $packageDir $FreeBytes
  $lines = @($result.text -split "`n" | Where-Object { $_.Trim() -ne '' })
  $shown = '(no line)'
  if ($lines.Count -gt 0) { $shown = $lines[0] }
  $okCode = ($result.code -eq $expectCode)
  $okLine = ($result.text -like ('*' + $expectLine + '*'))
  $okOneLine = ($lines.Count -eq 1)
  if ($okCode -and $okLine -and $okOneLine) {
    Pass ($row + ': exit ' + $result.code + '  ' + $shown)
  } else {
    Fail ($row + ': expected exit ' + $expectCode + ' and "' + $expectLine + '"; got exit ' + $result.code + ' and ' + $lines.Count + ' line(s): ' + $result.text)
  }
}

try {
  # Everything the table below depends on, printed before it is used. Three Windows runs were spent on wrong assumptions about this environment - a
  # psql flag form, a psql argument order, and the install root - and each one died somewhere else, naming nothing. A wrong assumption has to cost one
  # line in a log, not a run.
  function Report([string]$label, [string]$path) {
    $state = 'missing'
    if ($path -ne '' -and (Test-Path -LiteralPath $path)) { $state = 'exists' }
    Say ('      ' + $label.PadRight(16) + $path + '  (' + $state + ')')
  }
  $cliPath = Join-Path $InstallRoot 'Host\app\dist\cli\update\cli.js'
  $nodePath = Join-Path $InstallRoot 'Host\node\node.exe'
  Say ''
  Say '[1b] what this proof is about to rely on'
  Report 'install root' $InstallRoot
  Report 'data root' $DataRoot
  Report 'gate script' $GateScript
  Report 'gate program' $cliPath
  Report 'node runtime' $nodePath
  Report 'version record' (Join-Path $configurationDir 'installation.json')
  Report 'version file' $installed.source
  Say ('      ' + 'powershell'.PadRight(16) + $PSVersionTable.PSVersion.ToString())
  Report 'psql' $psql
  Report 'install .env' $envFile
  Report 'trust file' $trustFile
  # `$PSScriptRoot\..\..\..` is the checkout: this file is `deploy\windows\update\`, so three levels up is the repository root. The first version read
  # `$script:RepoRoot`, which belongs to `native-stack.ps1` and is null here - the facts block named it in one line.
  Report 'template' (Join-Path (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path 'deploy\env.local.example')
  Report 'package' $accepted
  Say ('      ' + 'version'.PadRight(16) + $installedVersion)
  Say ('      ' + 'migrations'.PadRight(16) + $applied.Count.ToString() + ', latest ' + $applied[$applied.Count - 1])

  Say ''
  Say '[2] the acceptance table'
  Write-TrustFile 1 @($thumbprint)

  $accepted = New-Package -Name '0.2.0'
  # 079: a synthetic room figure, like A10's - the acceptance row must not depend on the runner's disk. A full runner would refuse the one row that has
  # to be accepted, for a reason that has nothing to do with the product, and it did exactly that.
  Check 'A11 accepted' $accepted 0 'ACCEPTED  kelancare 0.2.0 can be applied to this installation' 53687091200
  $suppliedFault = Get-SuppliedRoomFault -Supplied 53687091200 -Room $script:lastRoom
  if ($suppliedFault -ne '') { Fail ('A11 the room it was given: ' + $suppliedFault) }

  # A11b: the measurement itself. A11 supplies synthetic room so the acceptance row is deterministic on any runner, which leaves `Get-Volume`, the
  # `DriveInfo` fallback and the "cannot say" refusal with no row that runs them - and that is the code this change fixes. So this row asks the gate to
  # measure for real and accepts either an acceptance or a genuine not-enough-room refusal. It reads the figure and not only the sentence (#436): the
  # defect measured 0 bytes, "0 GB free" read as a genuine refusal, and this row passed on the bug it exists for. `test-gate-room.ps1` puts that defect
  # back and requires the same verdict to refuse it.
  $measured = Invoke-Gate $accepted -1
  $measuredLines = @($measured.text -split "`n" | Where-Object { $_.Trim() -ne '' })
  $measuredFirst = '(no line)'
  if ($measuredLines.Count -gt 0) { $measuredFirst = $measuredLines[0] }
  $measuredFault = Get-MeasuredRoomFault -Code $measured.code -Text $measured.text -Room $script:lastRoom -DataRoot $DataRoot
  if ($measuredFault -eq '') {
    Pass ('A11b the measurement runs: exit ' + $measured.code + '  ' + $measuredFirst)
  } else {
    Fail ('A11b the measurement: ' + $measuredFault + '; exit ' + $measured.code + ': ' + $measured.text)
  }

  $noManifestSignature = New-Package -Name 'A0' -NoManifestSignature
  Check 'A0 manifest signature missing' $noManifestSignature 4 "the update package's manifest is not signed, and this machine only applies signed updates"

  $unsigned = New-Package -Name 'A2' -UnsignedInstaller
  Check 'A2 installer unsigned' $unsigned 4 'the update package carries no signature, and this machine only applies signed updates'

  $otherKey = New-Package -Name 'A3' -SignWithOtherKey
  Check 'A3 signed by a certificate this machine does not trust' $otherKey 4 'the update package is signed, but not by a certificate this machine trusts'

  # The downgrade path, and the reason the manifest's signer is compared at all: a genuine installer this machine trusts, and a manifest written by
  # whoever is attacking, signed a minute ago with a key of their own. The manifest is where the version, the schema sets and the epoch live, so a
  # manifest that is integrity-checked but not authenticity-checked lets an attacker write them.
  $manifestByOtherKey = New-Package -Name 'A3b' -SignManifestWithOtherKey
  Check 'A3b manifest signed by a certificate this machine does not trust' $manifestByOtherKey 4 "the update package's manifest is signed, but not by a certificate this machine trusts"

  $edited = New-Package -Name 'A4' -EditAfterSigning
  Check 'A4 manifest edited after signing' $edited 4 "the update package's manifest does not match its signature"

  $replaced = New-Package -Name 'A5' -ReplaceInstallerAfterSigning
  Check 'A5 installer replaced under an untouched manifest' $replaced 4 'the installer in the update package is not the one its manifest describes'

  # A6b: the gate's own idea of the installed version. The proof reads it from `installed-version.ps1`; the gate reads it from `machine.ts`. A package
  # one patch older than what the proof read is refused with a sentence naming the version the gate read, so a drift between the two shows up as a
  # failing row that prints both, instead of a table that passes while comparing different versions.
  # The version this package is built at has to be strictly older than the installed one, and an installed `0.1.0` has no patch to step down: the
  # first version of this row built `0.1.0` again, so A6b passed on A6's sentence - "for kelancare 0.1.0, and this installation is kelancare 0.1.0" -
  # which contains the substring it looks for while proving nothing about a downgrade. Step the minor down when the patch is already zero.
  $installedParts = @(([string]$installedVersion).Split('.') | ForEach-Object { [int]$_ })
  if ($installedParts[2] -gt 0) { $older = ('{0}.{1}.{2}' -f $installedParts[0], $installedParts[1], ($installedParts[2] - 1)) }
  elseif ($installedParts[1] -gt 0) { $older = ('{0}.{1}.9' -f $installedParts[0], ($installedParts[1] - 1)) }
  elseif ($installedParts[0] -gt 0) { $older = ('{0}.9.9' -f ($installedParts[0] - 1)) }
  else { throw ('this installation is at 0.0.0, so there is no version below it for A6b to build: ' + $installedVersion) }
  if ($older -eq $installedVersion) { throw ('A6b would build the version that is installed (' + $installedVersion + '), which proves nothing about a downgrade') }
  $gateView = New-Package -Name 'A6b' -Version $older
  Check 'A6b the version the gate read' $gateView 3 ('this installation is kelancare ' + $installedVersion)

  # A6c: the record absent. On every installation the setup made before this fix, this was the state - and the gate refused every update with a
  # sentence nobody could act on because it named no remedy. The package here is one A11 accepts, so a pass would be the gate accepting an update on a
  # machine whose version it cannot read.
  $recordPath = Join-Path $configurationDir 'installation.json'
  $movedPath = Join-Path $configurationDir 'installation.json.A6c'
  Move-Item -LiteralPath $recordPath -Destination $movedPath -Force
  try {
    $noRecord = New-Package -Name 'A6c'
    Check 'A6c no version record' $noRecord 3 'this installation records no version'
  } finally {
    Move-Item -LiteralPath $movedPath -Destination $recordPath -Force
  }

  $sameVersion = New-Package -Name 'A6' -Version $installedVersion
  Check 'A6 the version already installed' $sameVersion 3 ('the update package is for kelancare ' + $installedVersion + ', and this installation is kelancare ' + $installedVersion)

  # A7: a package that names one migration this database has never applied. Every applied name is unknown to it, which is the refusal that names the
  # migration rather than the set.
  $unknownSchema = New-Package -Name 'A7' -SchemaFrom @(, @('20260101000000_a_migration_this_database_never_had'))
  Check 'A7 a schema this update cannot start from' $unknownSchema 3 'which this update cannot start from'

  # A8: a strict superset of what is applied. Every applied name is one the package names, and the set as a whole is still not one it can start from - the
  # only shape that reaches A8's sentence. Declaring the *first* migration alone, which this row used to do, reaches A7's instead: the database then has
  # migrations the package does not name at all, and that refusal names one. The row was asking for a vaguer sentence than the product gives.
  $superset = @($applied) + '20261231000000_a_migration_the_package_declares_but_the_installation_has_not_applied'
  $prefixSchema = New-Package -Name 'A8' -SchemaFrom @(, $superset)
  Check 'A8 an applied set that matches none the package names' $prefixSchema 3 "this installation's database does not match any version this product can update from"

  $oldEpoch = New-Package -Name 'A9' -Epoch 1
  Write-TrustFile 2 @($thumbprint)
  Check 'A9 signed under an older trust epoch' $oldEpoch 4 'the update package was signed under an older trust epoch than this machine accepts'
  Write-TrustFile 1 @($thumbprint)

  # The figure it supplied, not just the shape of the sentence: "0 GB free, and the update needs 6 GB" satisfied the old substring, so this row passed
  # while the room figure it handed over had not arrived at all.
  Check 'A10 not enough room' $accepted 3 'this machine has 2 GB free, and the update needs 6 GB' 2147483648

  # C1: the trust file asking for unsigned updates is a configuration fault, not an instruction.
  $c1 = [ordered]@{ epoch = 1; certificate_thumbprints = @($thumbprint); require_signature = $false }
  [System.IO.File]::WriteAllText($trustFile, ($c1 | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
  Check 'C1 require_signature: false' $accepted 3 'require_signature is false'
  Write-TrustFile 1 @($thumbprint)

  # A12 (#1037): an unexpected fault is a refusal, not a crash. The four statements outside any catch in the gate - the Authenticode read, the `psql`
  # call, the temp directory, the runtime launch - each leave the caller with PowerShell's own exit 1 and no line when they throw. The fault this row
  # causes is one the proof controls and a machine really meets: a TEMP that cannot be written, so `New-Item` for the scratch directory throws. The
  # package is the one A11 accepts and the trust file is in place, so the gate reaches that statement rather than refusing earlier for another reason.
  # Two things the first version of this row got wrong, both found by the Windows job rather than by reading it:
  #   1. `[System.IO.Path]::GetTempPath()` reads TMP before TEMP, so setting only TEMP left the gate's scratch directory in the real temp and the gate
  #      accepted the package instead of faulting. Both are set now.
  #   2. A drive letter is answered with "Cannot find drive. A drive with the name 'Z' does not exist.", which names no path - so the row could not
  #      have shown which statement threw even when it faulted. A file standing where a directory must be is answered with the path it could not
  #      create, which is what the row asserts.
  $noTemp = Join-Path $env:TEMP 'kelancare-no-such-drive'
  if (Test-Path -LiteralPath $noTemp -PathType Container) { Remove-Item -LiteralPath $noTemp -Recurse -Force }
  [System.IO.File]::WriteAllText($noTemp, 'a file, so that nothing can be created underneath it')
  # **The gate is started the way every other row starts it - with `-File` - and the temp is broken through the child's own environment.** The first
  # version wrapped the call in `-Command` so it could set TMP and TEMP inline, and the row then measured the invocation as much as the gate: it came
  # back exit 1 with a correct REFUSED line, where every `-File` row comes back with the gate's own code. A row that changes how the thing is called
  # cannot say what the thing does.
  $a12Start = New-Object System.Diagnostics.ProcessStartInfo
  $a12Start.FileName = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $a12Start.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $GateScript + '" -Package "' + $accepted + '" -InstallRoot "' + $InstallRoot + '" -DataRoot "' + $DataRoot + '"'
  $a12Start.UseShellExecute = $false
  $a12Start.RedirectStandardOutput = $true
  $a12Start.RedirectStandardError = $true
  # Both, because `[System.IO.Path]::GetTempPath()` reads TMP before TEMP - setting only TEMP left the gate's scratch directory in the real temp.
  $a12Start.EnvironmentVariables['TMP'] = $noTemp
  $a12Start.EnvironmentVariables['TEMP'] = $noTemp
  $a12Process = [System.Diagnostics.Process]::Start($a12Start)
  $a12Out = $a12Process.StandardOutput.ReadToEnd()
  $a12Err = $a12Process.StandardError.ReadToEnd()
  $a12Process.WaitForExit()
  $a12Code = $a12Process.ExitCode
  $a12Lines = @((($a12Out + "`n" + $a12Err) -split "`r?`n") | Where-Object { $_.Trim() -ne '' })
  $a12Expected = 'REFUSED  the update gate could not finish checking this package:'
  # The marker, not just the shape: a REFUSED line proves something escaped, and only this proves *which* statement did. `New-Item` names the
  # path it could not create, so the path the proof broke has to appear in the line - otherwise the row would pass on a fault from anywhere else
  # in the gate and say nothing about the statement it exists for.
  # The leaf, not the whole path: `%TEMP%` reaches the gate as `C:\Users\RUNNER~1\...` and the exception names the long form
  # `C:\Users\runneradmin\...`. The same directory under two names, and comparing the whole path made a correct row fail.
  $a12Named = ($a12Lines.Count -eq 1 -and $a12Lines[0].Contains('kelancare-no-such-drive'))
  if ($a12Code -eq 4 -and $a12Lines.Count -eq 1 -and $a12Lines[0].StartsWith($a12Expected) -and $a12Named) {
    Pass ('A12 an unexpected fault is a refusal, not a crash: exit ' + $a12Code + '  ' + $a12Lines[0])
  } else {
    Fail ('A12 an unexpected fault: expected exit 4 and one line starting "' + $a12Expected + '" naming kelancare-no-such-drive; got exit ' + $a12Code + ' and ' + $a12Lines.Count + ' line(s): ' + ($a12Lines -join ' | '))
  }

  # A1: no trust file at all, which is the state of every clinic machine today.
  Remove-Item -LiteralPath $trustFile -Force
  Check 'A1 no trust file' $accepted 3 'no signing certificate is configured on this machine, so no update can be applied'

  Say ''
  Say '[3] what a refusal must also be true of'
  $restarted = @()
  foreach ($name in $servicesBefore.Keys) {
    $now = [int64](Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $name + "'")).ProcessId
    if ($now -ne $servicesBefore[$name]) { $restarted += ($name + ' was process ' + $servicesBefore[$name] + ', now ' + $now) }
  }
  if ($restarted.Count -eq 0) { Pass 'B1 no service was stopped, restarted or replaced' } else { Fail ('B1 services changed: ' + ($restarted -join '; ')) }

  $envAfter = (Get-Item -LiteralPath $envFile).LastWriteTimeUtc
  if ($envAfter -eq $envBefore) { Pass 'B2 the installation .env was not written' } else { Fail 'B2 the installation .env was written' }

  $rewritten = @()
  foreach ($path in $configurationBefore.Keys) {
    if (-not (Test-Path -LiteralPath $path)) { $rewritten += ($path + ' was removed'); continue }
    if ((Get-Item -LiteralPath $path).LastWriteTimeUtc -ne $configurationBefore[$path]) { $rewritten += ($path + ' was written') }
  }
  if ($rewritten.Count -eq 0) { Pass 'B2 nothing in Configuration was written' } else { Fail ('B2 Configuration was written: ' + ($rewritten -join '; ')) }
} finally {
  if ($hadTrustFile) {
    [System.IO.File]::WriteAllText($trustFile, $trustBackup, (New-Object System.Text.UTF8Encoding($false)))
  } elseif (Test-Path -LiteralPath $trustFile) {
    Remove-Item -LiteralPath $trustFile -Force
  }
  foreach ($certificate in @($trusted, $other)) {
    if ($null -eq $certificate) { continue }
    foreach ($name in @('My', 'Root', 'TrustedPublisher')) {
      $store = New-Object System.Security.Cryptography.X509Certificates.X509Store($name, 'LocalMachine')
      $store.Open('ReadWrite')
      try { $store.Remove($certificate) } catch { }
      $store.Close()
    }
  }
}

Say ''
if ($script:failures -gt 0) {
  Say ($script:failures.ToString() + ' check(s) failed')
  exit 1
}
Say 'the update gate refuses what it cannot verify, and accepts what it can'
exit 0
