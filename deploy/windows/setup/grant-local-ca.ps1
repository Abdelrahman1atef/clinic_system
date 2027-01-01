#Requires -Version 5.1
<#
.SYNOPSIS
  Lets the account the clinic's API runs as read the clinic's own root certificate - and nothing else in the gateway's tree.

.DESCRIPTION
  079 (T029, G19). The root the clinic serves is written by the gateway at `<CaddyData>\pki\authorities\local\root.crt`, and the storage root around it
  is written for the gateway's account and nobody else, because the authority's private key is in the same tree. The API is a different account
  (`NT SERVICE\clinic-api`) and it opens that one file to answer a pairing code. With no grant it gets EACCES, `rootFingerprint()` catches it, and the
  screen says the installation has no root - on a machine that has one, with a certificate an administrator can open.

  What this grants, and what it deliberately does not: read and traverse (`RX`, on the object itself, no inheritance) on the four directories between
  the storage root and the certificate, and read (`R`) on `root.crt` alone. Nothing is granted on the private key beside it, and nothing here is
  written with `(OI)(CI)`, so this script cannot produce a grant that reaches that key. If a later change needs the API to read something else in this
  tree, name that file here; do not widen this to the tree.

  The certificate exists only after the gateway has issued one, which is what the trust step's fetch of `<address>/local-ca.crt` makes it do. So the
  caller runs this *after* that step, and passes `-Wait` on a run that starts the gateway: a fresh machine has no certificate until then, and a grant
  skipped for want of a file is a clinic that installs and cannot pair. Without `-Wait` this is a repair on a machine that is already serving.

.PARAMETER CaddyData
  The gateway's storage root, `CaddyData` in native-stack (`<DataRoot>\Secrets\caddy`).

.PARAMETER ApiSid
  The API's service SID, as a bare SID string (`S-1-5-80-...`); it is passed to `icacls` as `*<sid>` so no name is looked up twice.

.PARAMETER Wait
  Wait for the gateway to issue the certificate before deciding there is none.

.OUTPUTS
  Exit 0 when the grant is written and read back; 1 when it could not be written; 2 when there is no root certificate to grant.
#>
param(
  [Parameter(Mandatory = $true)][string]$CaddyData,
  [Parameter(Mandatory = $true)][string]$ApiSid,
  [switch]$Wait,
  [int]$TimeoutSeconds = 60
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Say([string] $message) { Write-Host $message }

$local = Join-Path (Join-Path (Join-Path $CaddyData 'pki') 'authorities') 'local'
$root = Join-Path $local 'root.crt'

if ($Wait) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while (-not (Test-Path -LiteralPath $root) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
}
if (-not (Test-Path -LiteralPath $root)) {
  Say ('no root certificate at ' + $root + ': the gateway has not issued one, so there is nothing for the API to read')
  exit 2
}

$reach = '*' + $ApiSid + ':(RX)'
$read = '*' + $ApiSid + ':(R)'
foreach ($directory in @($CaddyData, (Join-Path $CaddyData 'pki'), (Join-Path (Join-Path $CaddyData 'pki') 'authorities'), $local)) {
  if (-not (Test-Path -LiteralPath $directory)) { continue }
  # No inheritance flags: this grants on the directory itself, which is what traversal needs, and never on what is inside it.
  & icacls.exe $directory /grant $reach | Out-Null
  if ($LASTEXITCODE -ne 0) { Say ('icacls could not grant ' + $reach + ' on ' + $directory); exit 1 }
}
& icacls.exe $root /grant $read | Out-Null
if ($LASTEXITCODE -ne 0) { Say ('icacls could not grant ' + $read + ' on ' + $root); exit 1 }

# The account's own name, for the read-back: `icacls` prints a resolved name rather than the SID it was handed, so a check that only looked for the SID
# would refuse every grant it had just written. The name is translated from the SID the caller passed and never written here - this script is told which
# account to grant, and a product's account name written into it would be a second place that decides, which is the same defect in a smaller shape as
# the one this grant exists to repair.
$accountName = ''
try { $accountName = (New-Object System.Security.Principal.SecurityIdentifier($ApiSid)).Translate([System.Security.Principal.NTAccount]).Value }
catch { $accountName = '' }
if ($accountName -eq '') {
  Say ('the account ' + $ApiSid + ' could not be resolved to a name on this machine, so the grant cannot be read back')
  exit 1
}

# Read back rather than assumed, like every other grant in the installation: an exit code says a command ran, and this says the entry is there. Either
# form is accepted, because which one appears depends on whether the account was resolvable when `icacls` wrote the line.
$aclText = ((& icacls.exe $root) -join "`n")
if ($LASTEXITCODE -ne 0) { Say ('the access list of ' + $root + ' could not be read back'); exit 1 }
if (($aclText -notmatch [regex]::Escape($ApiSid)) -and ($aclText -notmatch [regex]::Escape($accountName))) {
  Say ('the account ' + $accountName + ' (' + $ApiSid + ') is not in the access list of ' + $root + ' after the grant:')
  Say $aclText
  exit 1
}
Say ($accountName + ' may read the clinic''s root, and nothing else in the gateway''s tree: ' + $root)
exit 0
