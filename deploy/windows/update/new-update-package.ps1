#Requires -Version 5.1
<#
  079 (WP-06 slice 2, #1071): builds an update package out of a real installer, and signs its manifest.

  Why this exists. `verify-update.ps1` and `kelancare-update apply` read a package directory: `manifest.json`, `manifest.json.sig`, and the installer the
  manifest names. Until now the only thing that could produce one was `prove-update-gate.ps1`, which copies a stand-in executable so the gate can be
  asked about packages that are deliberately wrong. That is the right tool for the gate's own table and the wrong tool for an apply: the `replacing`
  phase runs the package's installer for real, so a stand-in cannot take an update through all six phases.

  What it writes, and nothing else:

    <OutputDir>\manifest.json          the facts the gate reads: version, schema from/to, trust epoch, installer name and digest, and - when the package is a security fix - that
    <OutputDir>\manifest.json.sig      a detached CMS signature over the manifest's bytes, made by the certificate given or minted here
    <OutputDir>\<installer name>       the installer, copied and signed with the same certificate when `-SignInstaller` is given
    <TrustFile>                        when `-WriteTrustFile` is given: the machine's trust file naming the certificate's thumbprint

  The certificate. Without `-CertificateThumbprint` it mints a self-signed code-signing certificate into `Cert:\CurrentUser\My` and returns it, so a lane
  can run the whole path with no certificate authority. That proves the gate reads a signature and compares a thumbprint; it proves nothing about a
  certificate a clinic will one day hold, and the lane that uses it says so.

  A second package that has to be trusted by the same trust file passes `-CertificateThumbprint` and the certificate is read back from the store. It is a
  string rather than the certificate object on purpose: this script is called as `powershell -File ...`, and an object handed to another process arrives
  as its display text - "Illegal characters in path", from a value that looked like a certificate in the caller.

  Exit codes: 0 the package was written; 1 it was not, and the line says what was missing.
#>
param(
  [Parameter(Mandatory = $true)][string]$Installer,
  [Parameter(Mandatory = $true)][string]$Version,
  [Parameter(Mandatory = $true)][string]$OutputDir,
  # The migrations the installation has already applied, oldest first: what the manifest's `schema.from` has to say for this machine to be allowed to
  # start from it. The gate compares this list with the installation's own history, so it is read from the machine and never assumed.
  [string[]]$AppliedMigrations = @(),
  # The same list as a file, one migration name per line. A lane passes this rather than the array: PowerShell splats an array into a native command's
  # arguments, which shifts every flag after it, and that is how a lane once handed `-TrustEpoch` a psql warning line.
  [string]$AppliedMigrationsFile = '',
  [Parameter(Mandatory = $true)][string]$SchemaTo,
  [int]$TrustEpoch = 1,
  # Minted when absent. Named when one package builder makes several packages that must trust each other: a thumbprint, because this script is started as
  # its own process and an object does not survive that crossing.
  [string]$CertificateThumbprint = '',
  [switch]$SignInstaller,
  # 079 (licence): mark this package as a security fix. The one thing a clinic whose paid period has ended may still take, and the reason the gate has a
  # branch for it - so it is a switch a person sets deliberately, never a default and never inferred from a version number.
  [switch]$Security,
  [string]$TrustFile = ''
)

$ErrorActionPreference = 'Stop'

function Say([string]$text) { Write-Host $text }
function Stop-Package([string]$text) {
  Say ('FAILED  ' + $text)
  exit 1
}

try {
  Add-Type -AssemblyName System.Security -ErrorAction Stop
} catch {
  Stop-Package ('this machine cannot load System.Security, so no signature can be made: ' + $_.Exception.Message)
}
if ($null -eq ('System.Security.Cryptography.Pkcs.SignedCms' -as [type])) {
  Stop-Package 'this machine cannot load System.Security.Cryptography.Pkcs.SignedCms, so no signature can be made'
}

if (-not (Test-Path -LiteralPath $Installer)) { Stop-Package ('the installer is not there: ' + $Installer) }
if ($Version -eq '') { Stop-Package 'no version was given, and a manifest without one refuses every installation' }

# Whatever list arrives, it is checked before it reaches the manifest. A capture that is not a list of migration names is refused with the text quoted,
# never converted and never written: a manifest claiming a schema nothing read is worse than a package that failed to build.
if ($AppliedMigrationsFile -ne '') {
  if (-not (Test-Path -LiteralPath $AppliedMigrationsFile)) { Stop-Package ('the applied-migrations file is not there: ' + $AppliedMigrationsFile) }
  $fromFile = @()
  foreach ($line in [System.IO.File]::ReadAllLines($AppliedMigrationsFile)) {
    $text = ([string]$line).Trim()
    if ($text -ne '') { $fromFile += $text }
  }
  $AppliedMigrations = $fromFile
}
foreach ($name in @($AppliedMigrations)) {
  $text = ([string]$name)
  # What a name must satisfy, not what it must look like: non-empty, no surrounding whitespace and no path separator. A pattern over the name was tried
  # first and it refused `0_init`, a migration this repository ships - the shape of a name is not this builder's to police, and the gate compares the list
  # against the installation's own history anyway.
  if ($text.Trim() -eq '' -or $text.Trim() -ne $text -or $text -match '[\\/]') {
    Stop-Package ('the applied migrations are not a list of migration names, so the manifest would claim a schema nothing read: "' + $text + '"')
  }
}
if (@($AppliedMigrations).Count -eq 0) { Stop-Package 'no applied migrations were given, and a manifest that says nothing was applied describes a machine that does not exist' }
if ($SchemaTo -eq '') { Stop-Package 'no target schema was given, and the gate has nothing to compare the installation against' }

if ($CertificateThumbprint -ne '') {
  # Read back from the store by thumbprint, with its private key: the caller made it in another process and could not hand it over as an object.
  $Certificate = Get-ChildItem -Path ('Cert:\CurrentUser\My\' + $CertificateThumbprint) -ErrorAction SilentlyContinue
  if ($null -eq $Certificate) {
    Stop-Package ('the certificate ' + $CertificateThumbprint + ' is not in this account''s certificate store, so this package cannot be signed with the one the last build used')
  }
  if (-not $Certificate.HasPrivateKey) {
    Stop-Package ('the certificate ' + $CertificateThumbprint + ' is in this account''s store without its private key, so it cannot sign anything')
  }
  Say ('signing with the certificate this run was told to use: ' + $Certificate.Thumbprint)
}
else {
  # The subject names what it is, so a machine that later has to explain the thumbprint it trusted has a sentence to read rather than a bare hash.
  $Certificate = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=KelanCare update package (test)' `
    -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddDays(2)
  Say ('minted a self-signed certificate for this run: ' + $Certificate.Thumbprint)
}

New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
$installerName = Split-Path -Leaf $Installer
$installerPath = Join-Path $OutputDir $installerName
Copy-Item -LiteralPath $Installer -Destination $installerPath -Force

if ($SignInstaller) {
  # `Set-AuthenticodeSignature` appends to a file that already carries a signature, so signing one twice leaves two and `Get-AuthenticodeSignature`
  # reports the first. The assertion below is what makes that a failure here rather than a package the gate refuses for a reason nobody can see.
  Set-AuthenticodeSignature -LiteralPath $installerPath -Certificate $Certificate -HashAlgorithm SHA256 | Out-Null
  $signed = Get-AuthenticodeSignature -LiteralPath $installerPath
  if ($null -eq $signed.SignerCertificate -or $signed.SignerCertificate.Thumbprint -ne $Certificate.Thumbprint) {
    $who = 'nothing'
    if ($null -ne $signed.SignerCertificate) { $who = $signed.SignerCertificate.Thumbprint }
    Stop-Package ('the installer is signed by ' + $who + ', not by ' + $Certificate.Thumbprint + ': it already carried a signature')
  }
}

$digest = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
$manifest = [ordered]@{
  product = 'kelancare'
  version = $Version
  # `from` is a **list of sets**, not a list of names: `manifest.ts` requires `schema.from.every(isStringArray)`, because a clinic may have installed
  # at a version that carried more migrations than one set. `@(, @(...))` is the comma operator building a one-element array whose element is the
  # applied list - written flat, every element is a string and the reader refuses the package as untrusted before it looks at the signature.
  schema = [ordered]@{ from = @(, @($AppliedMigrations)); to = $SchemaTo }
  trust_epoch = $TrustEpoch
  installer = [ordered]@{ file = $installerName; sha256 = $digest }
  released_at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
}
# Written only when the switch is set: the field is optional in the manifest so that a package built before it existed still parses, and writing
# `security = $false` into every ordinary package would make the absence of the field - which is the honest state - impossible to produce.
if ($Security) { $manifest['security'] = $true }
$manifestPath = Join-Path $OutputDir 'manifest.json'
[System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))

# The signature covers the manifest's bytes, so it is made over the file that was just written rather than over the object above: a signature over a
# string that is then serialised differently is the mismatch `manifest-signature-mismatch` exists to report.
$content = New-Object System.Security.Cryptography.Pkcs.ContentInfo (, [System.IO.File]::ReadAllBytes($manifestPath))
$cms = New-Object System.Security.Cryptography.Pkcs.SignedCms $content, $true
$signer = New-Object System.Security.Cryptography.Pkcs.CmsSigner $Certificate
$signer.IncludeOption = [System.Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
$cms.ComputeSignature($signer)
[System.IO.File]::WriteAllBytes((Join-Path $OutputDir 'manifest.json.sig'), $cms.Encode())

if ($TrustFile -ne '') {
  # Written as text rather than through `ConvertTo-Json`, because PowerShell 5.1 unrolls a one-element array: a trust file that says
  # `"certificate_thumbprints": "ABC..."` is not one this product can read.
  $trustDir = Split-Path -Parent $TrustFile
  if ($trustDir -ne '' -and -not (Test-Path -LiteralPath $trustDir)) { New-Item -ItemType Directory -Path $trustDir -Force | Out-Null }
  $json = '{"epoch":' + $TrustEpoch + ',"certificate_thumbprints":["' + $Certificate.Thumbprint + '"],"require_signature":true}'
  [System.IO.File]::WriteAllText($TrustFile, $json, (New-Object System.Text.UTF8Encoding($false)))
  Say ('wrote the trust file at ' + $TrustFile + ' naming ' + $Certificate.Thumbprint)
}

Say ('wrote ' + $Version + ' to ' + $OutputDir + ': ' + $installerName + ' (' + $digest + '), schema from ' + (@($AppliedMigrations).Count) + ' applied to ' + $SchemaTo)
Say ('certificate thumbprint: ' + $Certificate.Thumbprint)
exit 0
