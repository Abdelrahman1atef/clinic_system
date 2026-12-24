#Requires -Version 5.1
<#
.SYNOPSIS
  The one definition of who may read and write the directories a clinic's services share, and the function that puts it on a machine.

.DESCRIPTION
  079 (WP-06, the upload blocker of 2026-12-23). Three scripts write the permissions on the same directories - `native-stack.ps1` step 1, its step 8,
  and `deploy\windows\recovery\install-recovery-service.ps1` step 4 - and each wrote its own list. Every one of them used `icacls /inheritance:r` with
  `/grant:r`, which replaces the whole set rather than adding to it. So the directory belonged to whichever script ran last, and each script named only
  the accounts it cared about:

    - the recovery installer replaced `Uploads` with Administrators, SYSTEM, its own account and the installing person - and dropped `clinic-api` and
      `clinic-worker` entirely. The API is then unable to create a directory under `Uploads`, which is `EPERM` on the first upload and on nothing else.
    - the same script replaced `Configuration` the same way, dropping the API's read of `.env`: the clinic keeps working until the next restart and then
      the API cannot start.
    - the same script replaced `Logs`, dropping the API's and worker's write, so the services cannot write their own logs afterwards.
    - `native-stack.ps1` step 1 replaced `Uploads` with the account running the install, because `-ApiAccounts` defaults to it and neither the installer
      nor the workflow passes the service accounts. Step 8 is what puts the services back. A re-run that fails anywhere between step 1 and step 8
      therefore leaves a working clinic unable to write its uploads, with nothing in the log to say so.

  The recovery account's grant on `Uploads` was `(OI)R`. `OI` inherits to files and not to containers, and the API creates a container under `Uploads`
  on every upload - `images\<organisation>\<kind>\` - so the files inside it inherited nothing and the backup could not read a patient's photo. That is
  data loss nobody notices until a restore.

  What this file is: `Get-InstanceAclGrants` composes the set for one directory, naming every principal that has to survive, and
  `Repair-ServicePermissions` applies it to the whole set of shared directories by reading the accounts off the machine's own services rather than
  taking a caller's word for them. Both scripts call it. A grant is written once here, so the next script to write one cannot drop it by forgetting it.

  Two rules this file is built on:

    - the set is complete, not incremental: every directory's list names every account that needs it, because the write replaces what was there;
    - the accounts come from the service control manager, not from a parameter. `clinic-api` and `clinic-worker` are the services that run the API and
      the worker; a script that grants `Uploads` asks the machine which accounts those are.
#>

$script:InstanceAdmins = '*S-1-5-32-544'
$script:InstanceSystem = '*S-1-5-18'

<#
  The SID of a virtual service account, bare: `S-1-5-80-...`. Empty when the service is not registered on this machine, because the account the
  service control manager creates for a service exists only once that service does - which is why the grants live in step 8 and in the recovery
  installer's step 4 rather than in step 1.

  Two callers want two shapes of the same value, and the translation is done once so the two cannot disagree: `icacls` takes `*S-1-5-80-...`, and a
  check that compares an ACL's own entries with the account has to compare the bare SID, because `Get-Acl` hands back SecurityIdentifiers and not the
  `*`-prefixed text `icacls` writes with.
#>
function Get-RegisteredServiceAccountSid {
  param([Parameter(Mandatory = $true)][string]$Name)
  try {
    $account = New-Object System.Security.Principal.NTAccount('NT SERVICE\' + $Name)
    $sid = $account.Translate([System.Security.Principal.SecurityIdentifier])
    return $sid.Value
  }
  catch {
    return ''
  }
}

<#
  The same value in the form `icacls` wants: `*S-1-5-80-...`.
#>
function Get-RegisteredServiceSid {
  param([Parameter(Mandatory = $true)][string]$Name)
  $sid = Get-RegisteredServiceAccountSid -Name $Name
  if ($sid -eq '') { return '' }
  return ('*' + $sid)
}

<#
  The account a service runs as, set by the service control manager's own tool and then read back. WinSW takes `<serviceaccount>` in its definition and
  the clean-machine job says it did not apply it: `clinic-api` was defined as `NT SERVICE\clinic-api` and installed as `LocalSystem`, which is the
  clinic's defect reproduced on a machine that never had a clinic on it. So the account is set here, by `sc.exe config`, and then asserted - the XML
  stays as the description of what the service should be, and this is what makes it so.
#>
function Set-ServiceLogonAccount {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Account
  )
  $service = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $Name + "'") -ErrorAction SilentlyContinue
  if ($null -eq $service) { throw ('the ' + $Name + ' service is not registered on this machine, so it has no account to change') }
  # `Win32_Service.Change` and not `sc.exe config`: a virtual account has no password, and the empty one has to reach the SCM as NULL. Windows
  # PowerShell 5.1 drops an empty-string argument when it builds a native command line, so `password= ''` never arrived and ChangeServiceConfig
  # answered ERROR_INVALID_PARAMETER - a red that says nothing about the account. A CIM call has no command line to build.
  try { $changed = Invoke-CimMethod -InputObject $service -MethodName Change -Arguments @{ StartName = $Account; StartPassword = $null } -ErrorAction Stop }
  catch { throw ('changing the logon account of ' + $Name + ' to ' + $Account + ' failed: ' + $_.Exception.Message) }
  if ($changed.ReturnValue -ne 0) {
    throw ('changing the logon account of ' + $Name + ' to ' + $Account + ' returned ' + $changed.ReturnValue + ' from Win32_Service.Change. 22 is an invalid account name - the virtual account does not exist until the service is registered - and 5 is access denied, which means this is not running elevated.')
  }
  return (Assert-ServiceLogonAccount -Name $Name -Expected $Account)
}

<#
  The account a service is registered to log on as, read back from the service control manager, compared with the account its permissions were written
  for. This is the check the clinic's installation did not make: `clinic-api` was configured as `NT SERVICE\clinic-api` in the definition WinSW was
  given, ran as `LocalSystem`, and the ACL named the virtual account - so the first upload was refused with `EPERM` on a machine where every service was
  Running and every check had passed. A service running as an account its own permissions do not name cannot use them.
#>
function Assert-ServiceLogonAccount {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Expected
  )
  $service = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $Name + "'") -ErrorAction SilentlyContinue
  if ($null -eq $service) { throw ('the ' + $Name + ' service is not registered on this machine') }
  $actual = [string]$service.StartName
  if ($actual -ne $Expected) {
    throw ('the ' + $Name + ' service logs on as "' + $actual + '" and its permissions are written for "' + $Expected + '". A service running as an account its own ACL does not name cannot write the directories it was granted - which is what a clinic found as EPERM on its first photo upload. WinSW applies <serviceaccount> at install, and <allowservicelogon>true</allowservicelogon> is what lets a virtual account log on at all.')
  }
  return $actual
}

<#
  The complete set for one shared directory, as `principal:rights` strings for `icacls`. `-Directory` is the name the directory has in the layout, not
  its path, because the set is about the role the directory plays.

  `Uploads` and `Logs`: the API and the worker write, the recovery service reads, administrators and the system keep full control. The recovery
  account's read is `(OI)(CI)R` and not `(OI)R`: the API creates a container under `Uploads` on every upload, and an `OI`-only grant gives that
  container nothing, which is a backup that silently omits every photo and document.

  `Configuration`: the API and the recovery service read the `.env`, and nothing but the installing account and the system writes it. A service that
  can rewrite the file it was started with can change its own database password.
#>
function Get-InstanceAclGrants {
  param(
    [Parameter(Mandatory = $true)][ValidateSet('Uploads', 'Logs', 'Configuration', 'EnvFile')][string]$Directory,
    [string[]]$ApiAccounts = @(),
    [string[]]$RecoveryAccounts = @(),
    # The gateway: Caddy behind WinSW. It writes nothing but its own log - it proxies the API and serves the app - and `Logs` is where its wrapper
    # opens `<id>.wrapper.log` before Caddy exists.
    [string[]]$GatewayAccounts = @(),
    [string]$InstallerAccount = ''
  )
  # A file has nothing to inherit into, so the inheritance flags are the directory's shape and not the file's: `(OI)(CI)` on `.env` is a set of
  # instructions about children it will never have, and `icacls` records it as if it meant something.
  $inheritance = ':(OI)(CI)'
  if ($Directory -eq 'EnvFile') { $inheritance = ':' }
  $grants = @(($script:InstanceAdmins + $inheritance + 'F'), ($script:InstanceSystem + $inheritance + 'F'))
  if ($InstallerAccount -ne '') { $grants += ($InstallerAccount + $inheritance + 'F') }
  switch ($Directory) {
    'Uploads' {
      foreach ($account in $ApiAccounts) { $grants += ($account + ':(OI)(CI)M') }
      foreach ($account in $RecoveryAccounts) { $grants += ($account + ':(OI)(CI)R') }
    }
    'Logs' {
      foreach ($account in $ApiAccounts) { $grants += ($account + ':(OI)(CI)M') }
      foreach ($account in $RecoveryAccounts) { $grants += ($account + ':(OI)(CI)M') }
      # `M` and not append-only: the wrapper creates the file itself, before its child exists, so it needs to create and write in the directory rather
      # than append to something already there. Without this the gateway is a service that never reaches Caddy - and nobody notices on the install,
      # which starts it in the same breath, only on the next restart.
      foreach ($account in $GatewayAccounts) { $grants += ($account + ':(OI)(CI)M') }
    }
    'Configuration' {
      foreach ($account in $ApiAccounts) { $grants += ($account + ':(OI)(CI)R') }
      foreach ($account in $RecoveryAccounts) { $grants += ($account + ':(OI)(CI)R') }
    }
    'EnvFile' {
      # The `.env` itself. It carries its own explicit entries - inheritance removed - so a grant on `Configuration` does not reach it, and a service
      # that cannot read it says "this is not an installation, or it was not set up by the installer". That is what the recovery service said the moment
      # it stopped running as LocalSystem and started running as itself. Read and never write: a service that can rewrite the file it was started with
      # can change its own database password.
      foreach ($account in $ApiAccounts) { $grants += ($account + ':R') }
      foreach ($account in $RecoveryAccounts) { $grants += ($account + ':R') }
    }
  }
  return $grants
}

<#
  The named principals and nobody else - which takes two commands, not one. `/inheritance:r` removes what the directory inherited; it does nothing to
  an ACE that was granted explicitly, and `/grant:r` replaces only the entries for the principals it names. So "inheritance removed, then the set" left
  an explicit grant for anybody who was not in the set, and said it had not. On the machines this has run on that was harmless because every ACE the
  old scripts wrote is in the new set - and a machine upgraded from a layout that granted somebody else would have kept that grant, quietly, in a
  directory holding patient data. The explicit entries that are not in the set are removed first, by SID.
#>
function Set-InstanceDirectoryAcl {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Directory,
    [string[]]$ApiAccounts = @(),
    [string[]]$RecoveryAccounts = @(),
    [string[]]$GatewayAccounts = @(),
    [string]$InstallerAccount = ''
  )
  if (-not (Test-Path -LiteralPath $Path)) { throw ('there is no ' + $Path + ' to give permissions to') }
  $grant = Get-InstanceAclGrants -Directory $Directory -ApiAccounts $ApiAccounts -RecoveryAccounts $RecoveryAccounts -GatewayAccounts $GatewayAccounts -InstallerAccount $InstallerAccount

  # Who is allowed to stay, by every name an ACE can carry them under: the SID as `icacls` takes it, and the account name as the ACE holds it.
  $keep = @()
  foreach ($entry in $grant) {
    $principal = $entry.Substring(0, $entry.LastIndexOf(':'))
    $keep += $principal.ToLowerInvariant()
    if ($principal.StartsWith('*')) {
      try {
        $sid = New-Object System.Security.Principal.SecurityIdentifier($principal.Substring(1))
        $keep += ($sid.Translate([System.Security.Principal.NTAccount]).Value).ToLowerInvariant()
      }
      catch { }
    }
    else {
      try { $keep += ('*' + (New-Object System.Security.Principal.NTAccount($principal)).Translate([System.Security.Principal.SecurityIdentifier]).Value).ToLowerInvariant() }
      catch { }
    }
  }

  # The explicit entries that are not in the set. A deny is left alone: it is a deliberate act, and removing one would widen access.
  $remove = @()
  foreach ($rule in (Get-Acl -LiteralPath $Path).Access) {
    if ($rule.IsInherited) { continue }
    if ($rule.AccessControlType -eq 'Deny') { continue }
    $asSid = ''
    try { $asSid = '*' + $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $asSid = '' }
    $asName = [string]$rule.IdentityReference.Value
    if ($asSid -ne '' -and $keep -contains $asSid.ToLowerInvariant()) { continue }
    if ($keep -contains $asName.ToLowerInvariant()) { continue }
    if ($asSid -ne '') { $remove += $asSid }
  }
  if ($remove.Count -gt 0) {
    $removeArgs = @($Path, '/remove:g') + @($remove | Select-Object -Unique)
    # Cleared before the call and read after the `finally`, here and at the other two calls in this file (#606). Either half alone reports a grant that was
    # not written: a command that never started leaves the last command's 0 in `$LASTEXITCODE`, and reading inside the `try` leaves the last call's in `$code`.
    $global:LASTEXITCODE = $null
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $output = & icacls.exe @removeArgs 2>&1 | ForEach-Object { "$_" } }
    finally { $ErrorActionPreference = $previous }
    $code = $LASTEXITCODE
    if ($code -ne 0) { throw ('icacls ' + $Path + ' /remove:g failed: ' + ($output -join "`n")) }
  }

  $icaclsArgs = @($Path, '/inheritance:r')
  $first = $true
  foreach ($entry in $grant) {
    if ($first) { $icaclsArgs += '/grant:r' } else { $icaclsArgs += '/grant' }
    $icaclsArgs += $entry
    $first = $false
  }
  # The removal above has already left a 0 behind (#606).
  $global:LASTEXITCODE = $null
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $output = & icacls.exe @icaclsArgs 2>&1 | ForEach-Object { "$_" } }
  finally { $ErrorActionPreference = $previous }
  $code = $LASTEXITCODE
  if ($code -ne 0) { throw ('icacls ' + $Path + ' failed: ' + ($output -join "`n")) }
  return $grant
}

<#
  The whole set, applied to a machine that already has the services. This is step 8's permission half, the `-ServicesOnly` repair path, and the
  recovery installer's step 4 - one function, because the three of them writing their own lists is what caused this.

  It reads the accounts off the services rather than taking them as arguments. `-RequireApi` is the difference between the two callers: native-stack's
  step 8 has just created the services and cannot proceed without them, while the recovery installer only needs to not lose them - so there, a missing
  `clinic-api` is reported and skipped rather than fatal.

  `Uploads\images` is created here and given the same set explicitly, rather than left to inherit: the first upload is not the place to discover that a
  directory the product needs was never made, and an inherited set is the thing that turned out to be wrong.
#>
function Repair-ServicePermissions {
  param(
    [Parameter(Mandatory = $true)][string]$DataRoot,
    [string]$InstallerAccount = '',
    [string[]]$ApiServiceNames = @('clinic-api', 'clinic-worker'),
    # The third service that writes to `Logs`. It is installed in `native-stack.ps1` step 9, after the set is first written in step 8, so the set is
    # written again there once its account exists - and `-ServicesOnly` rewrites it with the gateway in it rather than dropping it.
    [string[]]$GatewayServiceNames = @('clinic-gateway'),
    [string[]]$RecoveryServiceNames = @('clinic-recovery'),
    [switch]$RequireApi,
    [scriptblock]$Say = $null
  )
  $report = {
    param([string]$Text)
    if ($null -ne $Say) { & $Say $Text }
  }

  $api = @()
  foreach ($name in $ApiServiceNames) {
    $sid = Get-RegisteredServiceSid -Name $name
    if ($sid -eq '') {
      if ($RequireApi) { throw ('the ' + $name + ' service is not registered on this machine, so its account cannot be granted anything. Step 8 installs it before this runs.') }
      & $report ('    ' + $name + ' is not registered: no grant written for it')
    }
    else { $api += $sid }
  }
  $gateway = @()
  foreach ($name in $GatewayServiceNames) {
    $sid = Get-RegisteredServiceSid -Name $name
    if ($sid -eq '') { & $report ('    ' + $name + ' is not registered: no grant written for it') }
    else { $gateway += $sid }
  }
  $recovery = @()
  foreach ($name in $RecoveryServiceNames) {
    $sid = Get-RegisteredServiceSid -Name $name
    if ($sid -eq '') { & $report ('    ' + $name + ' is not registered: no grant written for it') }
    else { $recovery += $sid }
  }

  $targets = @(
    @{ Path = (Join-Path $DataRoot 'Uploads'); Directory = 'Uploads' },
    @{ Path = (Join-Path $DataRoot 'Logs'); Directory = 'Logs' },
    @{ Path = (Join-Path $DataRoot 'Configuration'); Directory = 'Configuration' }
  )
  foreach ($target in $targets) {
    $grant = Set-InstanceDirectoryAcl -Path $target.Path -Directory $target.Directory -ApiAccounts $api -RecoveryAccounts $recovery -GatewayAccounts $gateway -InstallerAccount $InstallerAccount
    & $report ('    ' + $target.Path + ': ' + ($grant -join ', '))
  }

  # The `.env`, which is a file and does not inherit from the directory beside it.
  $envFile = Join-Path (Join-Path $DataRoot 'Configuration') '.env'
  if (Test-Path -LiteralPath $envFile) {
    $envGrant = Set-InstanceDirectoryAcl -Path $envFile -Directory 'EnvFile' -ApiAccounts $api -RecoveryAccounts $recovery -GatewayAccounts $gateway -InstallerAccount $InstallerAccount
    & $report ('    ' + $envFile + ': ' + ($envGrant -join ', '))
  }
  else { & $report ('    ' + $envFile + ': not there, so no entry was written for it') }

  # The product's own first directory. The API writes `images\<organisation>\<kind>\` and needs to create `images` before it can; a directory made here
  # with the set written here is a directory that either works or fails at install, rather than on a clinic's first logo upload.
  $imagesDir = Join-Path (Join-Path $DataRoot 'Uploads') 'images'
  if (-not (Test-Path -LiteralPath $imagesDir)) { New-Item -ItemType Directory -Path $imagesDir -Force | Out-Null }
  $imagesGrant = Set-InstanceDirectoryAcl -Path $imagesDir -Directory 'Uploads' -ApiAccounts $api -RecoveryAccounts $recovery -GatewayAccounts $gateway -InstallerAccount $InstallerAccount
  & $report ('    ' + $imagesDir + ': ' + ($imagesGrant -join ', '))

  # The engine the backup runs. `psql` and `pg_dump` live in `Host\pgsql\bin`, and the account the backup runs as has to be able to execute them - it
  # could not, refused every backup with "psql is not on PATH" for a file that was on `PATH`, and every check in this product passed. `Host`'s ACL is
  # written by `native-stack.ps1` step 1, before the recovery service exists, so a machine that already has one needs the grant added here: `-ServicesOnly`
  # is the repair path, and a repair that leaves the backup unable to run its client repairs nothing. **Added, never rewritten**: `Host` also carries the
  # database account's rights on the engine.
  $engineDir = Join-Path $DataRoot 'Host'
  if ((Test-Path -LiteralPath $engineDir) -and ($recovery.Count -gt 0)) {
    foreach ($sid in $recovery) {
      # And here the account before this one has (#606).
      $global:LASTEXITCODE = $null
      $previous = $ErrorActionPreference
      $ErrorActionPreference = 'Continue'
      try { $output = & icacls.exe $engineDir '/grant' ($sid + ':(OI)(CI)RX') 2>&1 | ForEach-Object { "$_" } }
      finally { $ErrorActionPreference = $previous }
      $code = $LASTEXITCODE
      if ($code -ne 0) { throw ('icacls ' + $engineDir + ' /grant ' + $sid + ' failed: ' + ($output -join "`n")) }
    }
    & $report ('    ' + $engineDir + ': read and run for the account the backup runs as (' + ($recovery -join ', ') + ')')
  }
  else { & $report ('    ' + $engineDir + ': not there, or no recovery service registered, so no engine grant was written') }

  return [pscustomobject]@{ ApiAccounts = $api; RecoveryAccounts = $recovery; GatewayAccounts = $gateway; ImagesDir = $imagesDir }
}
