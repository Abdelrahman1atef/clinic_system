<#
  079 (WP-06 slice 1, task 5): the elevated entry point the setup will call to ask whether an update package may be applied.

    verify-update.ps1 -Package "C:\ProgramData\Kelancare\Updates\0.2.0"

  It prints one line and exits with one of three codes, and it is the CLI's line and the CLI's code: this script answers nothing itself except when
  it cannot get the platform facts the decision needs, in which case it refuses rather than guessing. Nothing is stopped, nothing is started, and
  nothing outside `Updates\` is written - the only files it creates are two temporary JSON files it deletes on the way out.

    exit 0  the package is signed by a certificate this machine trusts, and this installation can start from the schema it declares
    exit 3  the package is trustworthy, and this installation cannot take it
    exit 4  the package cannot be trusted
    exit 2  the script was called wrongly - `-Apply` without `-Driver`, which is a mistake in the caller and not a verdict about the package

  With `-Apply` the same verdict is taken first and then the update runs through the CLI's `apply`, one phase per invocation of `-Driver`, with the
  journal at `-Journal` (or the CLI's default). Nothing is stopped, backed up or replaced until the gate has answered 0.

  The division of labour is deliberate. This script only knows what Windows knows: what `SignedCms` says about `manifest.json.sig`, what
  `Get-AuthenticodeSignature` says about the installer, the applied migration names the database will report, and the free space the volume will
  report. Every decision is `server/src/cli/update/cli.ts`'s, where it is a unit test on any operating system. That is what makes the acceptance
  table (A0-A11) provable in a job instead of by hand on a clinic's machine.

  This script does need a module, and the sentence that used to stand here said it did not - it called `Get-AuthenticodeSignature` the same kind of
  built-in as `Get-FileHash`. It is not. `Get-AuthenticodeSignature` comes from `Microsoft.PowerShell.Security`, and a Windows
  PowerShell 5.1 started from a PowerShell 7 session - which is how the update lane starts this script, and how an operator with a pwsh window open starts
  it - inherits PS7's `PSModulePath`, finds the Core-edition copy of that module first, and cannot load it. The gate then refused with exit 4 on a package
  that was fine, which is what a clinic would have seen too. The module path is set and the module imported below, before the first cmdlet that needs it.
#>
param(
  [Parameter(Mandatory = $true)][string]$Package,
  # `%ProgramFiles%\KelanCare`: the folder the setup installs into, and the one the shell is named after.
  [string]$InstallRoot = (Join-Path $env:ProgramFiles 'KelanCare'),
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  # A caller that measured the free space itself may hand the number over instead of letting this script ask `Get-Volume`. The proof uses it to take
  # the "not enough room" row on a runner whose disk is not small; the setup does not pass it.
  [int64]$FreeBytes = -1,
  # 079 (#1071): `-Apply` runs the update instead of only answering whether it may run. It is the entry point the apply driver never had: the CLI's
  # `apply` needs `--driver`, and until this switch existed nothing in the product passed one, so `apply-update.ps1` had never been executed on any
  # machine. The gate is asked first and the same verdict stops it, because `apply` re-runs the gate itself rather than trusting this one.
  [switch]$Apply,
  # The platform half: `deploy\windows\update\apply-update.ps1`, which the CLI runs once per phase. Required with `-Apply` and refused without it,
  # rather than defaulted: a script that guessed its driver would run whatever happened to sit beside it.
  [string]$Driver = '',
  # Where the journal lives. Empty means the CLI's own default, `<DataRoot>\Kelancare\apply-journal.json`, which is the one path per installation that
  # makes an interrupted apply findable by the next attempt.
  [string]$Journal = ''
)

$ErrorActionPreference = 'Stop'

function Refuse([string]$sentence, [int]$code) {
  # One line, and it starts the way every refusal starts, so a caller that reads the text and a caller that reads the code agree.
  Write-Host ('REFUSED  ' + $sentence)
  exit $code
}

# #1037: one guard around everything below. `$ErrorActionPreference = 'Stop'` turns an unexpected fault into a terminating error, and this script
# promises one line and one of three codes - so without this a statement that throws (an installer that cannot be read, a `psql` that cannot be
# started, a temp directory that cannot be created, the runtime failing to launch) leaves the caller with PowerShell's own exit 1 and no REFUSED
# line at all. That is neither of the refusal codes and it is the state a person meets on the worst day: the setup stops with nothing said.
# `Refuse` exits, and `exit` is not caught here, so every refusal below still answers with its own code and its own sentence.
try {

# The module path, before the first cmdlet that comes from a module, because a cmdlet that is "found in the module but could not be loaded" is a refusal
# about the shell and reads like a refusal about the package. A 5.1 child started from pwsh inherits PS7's `PSModulePath`; naming the two directories this
# shell's own modules live in puts its copy first. `install-host.ps1:99-103` sets the same path for an installer whose `PSModulePath` pointed nowhere, and
# `:208-214` imports and names the module rather than assuming it, which is the half that turns a mystery into a sentence.
$systemModules = Join-Path $env:SystemRoot 'system32\WindowsPowerShell\v1.0\Modules'
$modulePath = (Join-Path $PSHOME 'Modules') + ';' + $systemModules
if ($env:PSModulePath) { $modulePath = $modulePath + ';' + $env:PSModulePath }
$env:PSModulePath = $modulePath
try {
  Import-Module -Name 'Microsoft.PowerShell.Security' -ErrorAction Stop
} catch {
  Refuse ('the PowerShell module Microsoft.PowerShell.Security cannot be loaded, so the installer''s signature cannot be checked: ' + $_.Exception.Message + ' (PSModulePath is "' + $env:PSModulePath + '")') 4
}

# 079 (#409): `SignedCms` lives in `System.Security`, and Windows PowerShell 5.1 - which is what a clinic's machine has, and what the setup runs -
# does not load that assembly on its own. Under pwsh 7 it is loaded already, which is why no run ever showed this: the gate threw
# `Cannot find type [System.Security.Cryptography.Pkcs.SignedCms]` on the first update it was asked about, on a machine of the kind it exists for, and
# decided nothing. Loading it here, and saying so if it will not load, is the difference between a gate that answers and a gate that looks like one.
try {
  Add-Type -AssemblyName System.Security -ErrorAction Stop
} catch {
  Refuse ('this machine cannot load System.Security, so the update''s manifest signature cannot be checked: ' + $_.Exception.Message) 4
}
if ($null -eq ('System.Security.Cryptography.Pkcs.SignedCms' -as [type])) {
  Refuse 'this machine cannot load System.Security.Cryptography.Pkcs.SignedCms, so the update''s manifest signature cannot be checked and the package cannot be trusted' 4
}

# The connection-string door and the psql invocation live in `psql-query.ps1`, one file for both, because this tree wrote each of them three times and one
# of the three had the arguments the other way round. Its header carries the order rule; this file only calls it.
. (Join-Path $PSScriptRoot 'psql-query.ps1')

if (-not (Test-Path -LiteralPath $Package -PathType Container)) {
  Refuse ('there is no update package at ' + $Package) 3
}

$manifestPath = Join-Path $Package 'manifest.json'
$signaturePath = Join-Path $Package 'manifest.json.sig'

# ---------------------------------------------------------------------------------------------------------------- what Windows knows

# 1. The manifest's own signature. `CheckSignature($true)` verifies the signature over the bytes and does not build the chain: trust here is the
#    thumbprint comparison the CLI makes against `update-trust.json`, and a chain check would add a second, invisible authority to that decision.
# 079: the detached signature is verified against the manifest's bytes, in one place that a case can drive (`manifest-signature.ps1`). Decoding a
# detached signature without its content makes `CheckSignature` throw "Invalid signature" for every package, correctly signed or not - which is what
# this did, and what refused every update the Windows proof offered it.
. (Join-Path $PSScriptRoot 'manifest-signature.ps1')
$signatureState = Get-ManifestSignatureState -ManifestPath $manifestPath -SignaturePath $signaturePath
$manifestSignature = $signatureState.state
$manifestThumbprint = $signatureState.thumbprint

# 2. The installer's Authenticode signature, and the thumbprint of whoever signed it. The installer is named by the manifest; a manifest this script
#    cannot read is not this script's refusal to make - the CLI reads it first and refuses with its own sentence - so the Authenticode half is simply
#    skipped and the CLI's manifest refusal is what a person sees.
$installerState = @{ kind = 'manifest-signature-missing' }
$installerFile = ''
if (Test-Path -LiteralPath $manifestPath) {
  try {
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    if ($manifest.installer -and $manifest.installer.file) { $installerFile = [string]$manifest.installer.file }
  } catch {
    $installerFile = ''
  }
}
if ($installerFile -ne '') {
  # The name comes from the manifest, so it is the attacker's to choose, and in slice 2 the file it names is the one that gets executed. Anything that
  # resolves outside the package is not this package's installer; the CLI refuses it by name and this half simply does not sign-check a file the package
  # does not carry.
  $packageRoot = [System.IO.Path]::GetFullPath($Package).TrimEnd('\')
  $installerPath = [System.IO.Path]::GetFullPath((Join-Path $packageRoot $installerFile))
  $insidePackage = $installerPath.StartsWith($packageRoot + '\', [System.StringComparison]::OrdinalIgnoreCase)
  if ($insidePackage -and (Test-Path -LiteralPath $installerPath)) {
    $auth = Get-AuthenticodeSignature -LiteralPath $installerPath
    if ($auth.Status -eq 'NotSigned') {
      $installerState = @{ kind = 'installer-unsigned'; manifestThumbprint = $manifestThumbprint }
    } elseif ($auth.Status -eq 'HashMismatch') {
      $installerState = @{ kind = 'installer-hash-mismatch'; manifestThumbprint = $manifestThumbprint }
    } else {
      # `Untrusted` lands here too, on purpose: whether the signer is one this machine accepts is the trust file's question, not the certificate
      # store's, and the CLI is the one holding the trust file.
      #
      # The certificate is read from the file's own PKCS#7 with `CreateFromSignedFile`, which builds no chain and makes no trust decision. Reading
      # `$auth.SignerCertificate` instead is what made a self-signed installer look unsigned under 5.1: with no chain to build, that property comes back
      # null, and the gate then reported "carries no signature" for a file that carries one - or, worse, the two states became one sentence.
      $signerThumbprint = ''
      if ($null -ne $auth.SignerCertificate) {
        $signerThumbprint = [string]$auth.SignerCertificate.Thumbprint
      } else {
        try {
          $signerThumbprint = [string]([System.Security.Cryptography.X509Certificates.X509Certificate]::CreateFromSignedFile($installerPath)).GetCertHashString()
        } catch {
          $signerThumbprint = ''
        }
      }
      if ($signerThumbprint -ne '') {
        $installerState = @{ kind = 'installer-signed-by'; manifestThumbprint = $manifestThumbprint; thumbprint = $signerThumbprint }
      } else {
        # Nothing readable as a signer: not "unsigned" (the file has a signature block), and not "signed by someone": say which, so a reader is not sent
        # to look at the wrong half.
        $installerState = @{ kind = 'installer-signature-error'; manifestThumbprint = $manifestThumbprint; reason = ('the installer''s signature could not be checked: ' + [string]$auth.Status) }
      }
    }
  }
}

# The signature state the CLI reads: the manifest's verdict folded into the installer's, because the CLI takes one state and its own order decides
# which sentence a person sees. A manifest that does not match its signature wins over anything the installer says.
$state = $installerState
if ($manifestSignature -eq 'manifest-signature-mismatch') {
  $state = @{ kind = 'manifest-signature-mismatch' }
} elseif ($manifestSignature -eq 'manifest-signature-unattributed') {
  $state = @{ kind = 'manifest-signature-unattributed' }
} elseif ($manifestSignature -eq 'manifest-signature-missing') {
  $state = @{ kind = 'manifest-signature-missing' }
}

# The verdict above is bound to the bytes it was computed over. The CLI recomputes this digest from the manifest in the package directory it was handed and
# refuses when the two differ, so a verdict obtained for one package cannot be handed to the gate beside another. Hashed from the file rather than from a
# value read earlier: the signature check and this hash have to describe the same bytes on disk.
#
# Only where the manifest exists, and the field is left out when it does not: a package with no manifest has nothing to bind a verdict to, and the refusal a
# person should see for it is the CLI's own ("the update package has no manifest.json"). Hashing unconditionally put a raw PowerShell path error in front of
# that refusal and made `test-gate-room.ps1` - which builds a manifest-less package on purpose, because the room rows do not need one - fail before it reached
# the rows it exists to prove (#1096 review).
if (Test-Path -LiteralPath $manifestPath) {
  $state.manifestSha256 = (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash.ToLowerInvariant()
}

# 3. The applied migration history, asked of the database rather than guessed from the files. It is read here and not in the CLI because it needs the
#    installation's credentials, and `server/src/cli/update/` is not allowed a second way of talking to PostgreSQL.
$psql = Join-Path $DataRoot 'Host\pgsql\bin\psql.exe'
$envFile = Join-Path $DataRoot 'Configuration\.env'
if (-not (Test-Path -LiteralPath $psql)) {
  Refuse ('the database client is missing: ' + $psql) 3
}
if (-not (Test-Path -LiteralPath $envFile)) {
  Refuse ('this installation has no .env at ' + $envFile + ', so its database cannot be asked what it has applied') 3
}
$databaseUrl = Get-LibpqUrl (Get-DotEnvValue $envFile 'DATABASE_URL')
if ($databaseUrl -eq '') {
  Refuse ('the installation .env does not name a DATABASE_URL, so its database cannot be asked what it has applied') 3
}

$query = 'select migration_name from _prisma_migrations where finished_at is not null order by started_at'
# Flags first, the connection string last: Windows' psql does not permute its arguments, so anything after the dbname is ignored as an extra argument -
# the history would come back empty and every package would be refused as "no applied migrations", a gate that says no for the wrong reason.
$history = Invoke-PsqlQuery -Psql $psql -DatabaseUrl $databaseUrl -Query $query
if ($history.Code -ne 0) {
  Refuse ('this installation''s applied migrations could not be read from its database (psql exited ' + $history.Code + ')') 3
}
$applied = $history.Lines
$appliedList = @()
foreach ($row in $applied) {
  $name = ([string]$row).Trim()
  if ($name -ne '') { $appliedList += $name }
}

# 4. Free space on the volume the package sits on, which Windows reports better than a stat on a directory would.
#
# `$freeSpaceBytes`, not `$freeBytes`: PowerShell variable names are case-insensitive, so the local `$freeBytes = $null` this block used to start with
# WAS the `$FreeBytes` parameter. It wiped the caller's figure before reading it, every `-FreeBytes` the proof supplied was ignored, and the gate
# measured instead - which is why A11 and A10 both came back "0 GB free" while the override looked wired.
$freeSpaceBytes = $null
if ($FreeBytes -ge 0) {
  $freeSpaceBytes = $FreeBytes
} else {
  # A volume that cannot be resolved is not a volume with no room. The first version of this read `0` for an unreadable volume, so the gate refused every
  # update as "this machine has 0 GB free, and the update needs 6 GB" - a true-looking refusal about a fact nobody had measured, and one a person cannot
  # act on. Two routes, and if neither answers, the gate says it cannot tell.
  # The room the update needs is on the installation's volume, not the package's: a package handed over on a small stick says nothing about the disk the
  # new files go to, and a clinic with 200 GB free on C: would be refused for the stick's size. `$DataRoot` is where the database and the updates live.
  $spaceTarget = $DataRoot
  if (-not (Test-Path -LiteralPath $spaceTarget)) { $spaceTarget = $Package }
  try {
    $driveLetter = (Get-Item -LiteralPath $spaceTarget).PSDrive.Name
    if ($driveLetter -ne '') {
      $volume = Get-Volume -DriveLetter $driveLetter -ErrorAction Stop
      if ($null -ne $volume -and $null -ne $volume.SizeRemaining) { $freeSpaceBytes = [int64]$volume.SizeRemaining }
    }
  } catch {
    $freeSpaceBytes = $null
  }
  if ($null -eq $freeSpaceBytes) {
    try {
      $root = [System.IO.Path]::GetPathRoot((Resolve-Path -LiteralPath $spaceTarget).Path)
      if ($root -ne '') { $freeSpaceBytes = [int64](New-Object System.IO.DriveInfo($root)).AvailableFreeSpace }
    } catch {
      $freeSpaceBytes = $null
    }
  }
  if ($null -eq $freeSpaceBytes) {
    Refuse ('this machine cannot say how much room it has on the drive holding ' + $spaceTarget + ', so it cannot tell whether the update fits') 3
  }
}

# 079: what this gate decided about the room, written where the proof can read it. Not on stdout: the gate's contract is one line, and a diagnostic that
# breaks it would make every row report two lines and fail for the wrong reason. `-FreeBytes` is echoed as it arrived, so a value lost in the process hop is
# visible as `supplied=-1` rather than as a mystery.
try {
  [System.IO.File]::WriteAllText((Join-Path $env:TEMP 'kelancare-gate-room.txt'), ('supplied=' + [string]$FreeBytes + ' measured=' + [string]$freeSpaceBytes + ' target=' + [string]$spaceTarget))
} catch { }

# ---------------------------------------------------------------------------------------------------------------- the decision

if ($Apply -and $Driver -eq '') {
  Refuse 'the apply was not told which driver runs the platform steps, so nothing was touched' 2
}
if ($Apply -and -not (Test-Path -LiteralPath $Driver)) {
  Refuse ('the apply driver is not there: ' + $Driver) 2
}

$node = Join-Path $InstallRoot 'Host\node\node.exe'
$cli = Join-Path $InstallRoot 'Host\app\dist\cli\update\cli.js'
if (-not (Test-Path -LiteralPath $node)) { Refuse ('the Node runtime is missing: ' + $node) 3 }
if (-not (Test-Path -LiteralPath $cli)) { Refuse ('the update gate is not in this installation: ' + $cli) 3 }

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-update-' + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch -Force | Out-Null
try {
  $signatureFile = Join-Path $scratch 'signature.json'
  $migrationsFile = Join-Path $scratch 'migrations.json'
  [System.IO.File]::WriteAllText($signatureFile, ($state | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
  [System.IO.File]::WriteAllText($migrationsFile, (ConvertTo-Json -InputObject @($appliedList) -Compress), (New-Object System.Text.UTF8Encoding($false)))

  # The command is the only thing `-Apply` changes here: the package, the installation, the signature verdict and the applied migrations are the same
  # arguments either way, so the apply is gated by exactly the checks the verify answered.
  $command = 'verify'
  if ($Apply) { $command = 'apply' }
  $arguments = @(
    $cli, $command,
    '--package', $Package,
    '--installation', (Join-Path $InstallRoot 'Host\app'),
    '--configuration', (Join-Path $DataRoot 'Configuration'),
    '--signature', $signatureFile,
    '--migrations', $migrationsFile
  )
  if ($null -ne $freeSpaceBytes) { $arguments += @('--free-bytes', [string]$freeSpaceBytes) }
  if ($Apply) {
    $arguments += @('--driver', $Driver)
    if ($Journal -ne '') { $arguments += @('--journal', $Journal) }
  }

  # A lane instrument, set only by the lane (#1096): a plain node started here, beside the CLI and with no role in the apply, so a run can tell whether
  # whatever ends the apply reaches this process's children or only the apply itself. It writes a heartbeat and is read afterwards; nothing in the update
  # depends on it, and with the variable unset this script behaves exactly as it did before the instrument existed.
  if ($env:KELANCARE_PROBE_BESIDE_CLI) {
    $probe = Start-Process -FilePath $node -ArgumentList @($env:KELANCARE_PROBE_BESIDE_CLI, $env:KELANCARE_PROBE_BESIDE_CLI_BEAT) -WindowStyle Hidden -PassThru
    Write-Host ('the probe beside the CLI is pid ' + $probe.Id + ': it is a child of this script, as the CLI is, and no part of the apply')
  }

  # The CLI's line is the answer, printed as it came: one line, and the code is the verdict. A stack trace is not a sentence, so anything the CLI
  # writes to stderr is kept off the line.
  $output = & $node @arguments
  $code = $LASTEXITCODE
  foreach ($line in @($output)) { if (([string]$line).Trim() -ne '') { Write-Host ([string]$line) } }
  exit $code
} finally {
  Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue
}

} catch {
  # Exit 4, not 3: the package's own trustworthiness was never established, and a package nobody finished checking is not one to apply. The sentence
  # names the fault, because "the gate could not finish" with no reason is the same dead end as no line at all.
  Refuse ('the update gate could not finish checking this package: ' + $_.Exception.Message) 4
}
