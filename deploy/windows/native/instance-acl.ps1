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
  The rights a `principal:rights` entry asks for, as the bits an ACE carries: `F` full, `M` modify, `RX` read and run, `R` read, `W` write. `RX` is
  matched before `R`, and the two guards around each letter keep `R` from matching inside `RX`.
#>
function Get-RightsMask {
  param([string]$Rights)
  # `D` is here so a delete entry is compared rather than scored as 0 (#905): without it, a `(D)` grant collapses into the principal's stronger
  # read entry and disappears from the set without a word.
  $bits = @{ 'F' = 0x1F01FF; 'M' = 0x1301BF; 'RX' = 0x1200A9; 'R' = 0x120089; 'W' = 0x120116; 'D' = 0x10000 }
  $mask = 0
  # `D` is in the list as well as the table: a mapping the loop never reads is a permission that scores zero while looking supported (#905).
  foreach ($letter in @('RX', 'F', 'M', 'W', 'R', 'D')) {
    if ($Rights -match ('(?<![A-Z])' + $letter + '(?![A-Z])')) { $mask = $mask -bor $bits[$letter] }
  }
  return $mask
}

<#
  The SID a principal in a set stands for, or empty when this machine cannot resolve it. A set entry is either `*S-1-5-...` or an account name, and an
  ACL hands back SecurityIdentifiers, so the comparison has to be made on one of the two forms.
#>
function Get-PrincipalSid {
  param([string]$Principal)
  if ($Principal.StartsWith('*')) { return $Principal.Substring(1).ToUpperInvariant() }
  try { return ((New-Object System.Security.Principal.NTAccount($Principal)).Translate([System.Security.Principal.SecurityIdentifier])).Value.ToUpperInvariant() }
  catch { return '' }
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
    [Parameter(Mandatory = $true)][ValidateSet('Uploads', 'Logs', 'Configuration', 'EnvFile', 'Keys')][string]$Directory,
    [string[]]$ApiAccounts = @(),
    [string[]]$RecoveryAccounts = @(),
    # The gateway: Caddy behind WinSW. It writes nothing but its own log - it proxies the API and serves the app - and `Logs` is where its wrapper
    # opens `<id>.wrapper.log` before Caddy exists.
    [string[]]$GatewayAccounts = @(),
    [string]$InstallerAccount = ''
  )
  # An empty account is not a principal. It would make the entry `:(OI)(CI)M`, which is a grant with nothing to grant - the same malformed command as a
  # `/remove:g` with no principal after it, and the same meaningless "Successfully processed 0 files" back. `$env:USERNAME` is empty often enough in the
  # environment an installer's `nsExec` hands to PowerShell that this is not hypothetical (#741).
  $ApiAccounts = @($ApiAccounts | Where-Object { $_ -ne '' })
  $RecoveryAccounts = @($RecoveryAccounts | Where-Object { $_ -ne '' })
  $GatewayAccounts = @($GatewayAccounts | Where-Object { $_ -ne '' })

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
    'Keys' {
      # T139/#1138: the installation's identity private key - the file that lets a restored copy prove which computer the clinic came from. Two readers,
      # both named here rather than assumed: the installer mints it (Administrators and SYSTEM hold full control above, and the installer account when it
      # is named), and the recovery service reads it while the clinic is down, in `verify-restore`. The API holds no grant: nothing that runs under
      # `clinic-api` reads this file - the only importers of `shared/installation-identity` are `cli/installation-mint.ts` and `cli/verify-restore.ts` -
      # and a read grant for a reader that does not exist is an account that can read the clinic's identity for no reason. Read only, and no service
      # writes: the mint is the one writer, and a service that could write this file could forge an identity for a machine that is not this one.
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
  # One entry per principal (#741). A caller can name the same account twice - on a machine where the services are not registered yet, the account
  # running the install is also the API account - and the set then asked for two explicit entries on the same directory for the same person, one
  # `FullControl` and one `Read`. The strongest of the two is the one kept, because that is what the pair adds up to.
  $byPrincipal = @{}
  $order = @()
  foreach ($entry in $grants) {
    $principal = $entry.Substring(0, $entry.LastIndexOf(':'))
    $rights = $entry.Substring($entry.LastIndexOf(':') + 1)
    $key = Get-PrincipalSid $principal
    if ($key -eq '') { $key = $principal.ToUpperInvariant() }
    $mask = Get-RightsMask $rights
    if (-not $byPrincipal.ContainsKey($key)) {
      $byPrincipal[$key] = @{ Entry = $entry; Mask = $mask }
      $order += $key
      continue
    }
    if ($mask -gt $byPrincipal[$key].Mask) { $byPrincipal[$key] = @{ Entry = $entry; Mask = $mask } }
  }
  $collapsed = @()
  foreach ($key in $order) { $collapsed += $byPrincipal[$key].Entry }
  return $collapsed
}

<#
  What the ACL actually says, read back rather than inferred from an exit code (#741). `icacls` answers "Successfully processed 0 files; Failed
  processing 0 files" for a command that had nothing to act on and exits non-zero for it, so its exit code cannot tell "the set was written" from "the
  command did nothing". This asks the directory itself: the inheritance is gone, every principal in the set holds the rights the set asked for, and with
  `-Only` nobody outside the set holds anything. The message names the path and the principal, so the step that catches it reports the cause instead of a
  guess at one.
#>
function Assert-AclGrants {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string[]]$Grant,
    [switch]$Only,
    [switch]$RequireProtected,
    [string]$Because = ''
  )
  if (-not (Test-Path -LiteralPath $Path)) { throw ('there is no ' + $Path + ' to read the permissions back from') }
  $acl = Get-Acl -LiteralPath $Path
  if ($RequireProtected -and -not $acl.AreAccessRulesProtected) { throw ('the permissions on ' + $Path + ' still inherit from the folder above, so the set written there is not the set in force') }
  $aces = @()
  foreach ($rule in $acl.Access) {
    if ($rule.AccessControlType -ne 'Allow') { continue }
    $sid = ''
    try { $sid = ($rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier])).Value.ToUpperInvariant() } catch { $sid = '' }
    $aces += [pscustomobject]@{ Sid = $sid; Name = ([string]$rule.IdentityReference.Value).ToUpperInvariant(); Mask = [int]$rule.FileSystemRights }
  }
  $namedSids = @{}
  $namedNames = @{}
  foreach ($entry in $Grant) {
    $principal = $entry.Substring(0, $entry.LastIndexOf(':'))
    $rights = $entry.Substring($entry.LastIndexOf(':') + 1)
    $sid = Get-PrincipalSid $principal
    if ($sid -ne '') { $namedSids[$sid] = $true }
    $namedNames[$principal.ToUpperInvariant()] = $true
    $want = Get-RightsMask $rights
    $have = 0
    foreach ($ace in $aces) {
      # By SID, and by the name the ACE carries: an account name in a set resolves through the same lookup `icacls` used, but a machine can answer
      # the two differently, and a check that fails over that would fail an install for nothing.
      if ($sid -ne '' -and $ace.Sid -eq $sid) { $have = $have -bor $ace.Mask }
      elseif ($ace.Name -eq $principal.ToUpperInvariant()) { $have = $have -bor $ace.Mask }
    }
    if (($have -band $want) -ne $want) {
      throw ('the permissions on ' + $Path + ' do not give ' + $principal + ' ' + $rights + ' after they were written: it holds 0x' + $have.ToString('X') + ', which does not contain 0x' + $want.ToString('X'))
    }
  }
  if ($Only) {
    foreach ($ace in $aces) {
      if ($namedSids.ContainsKey($ace.Sid) -or $namedNames.ContainsKey($ace.Name)) { continue }
      throw ('the permissions on ' + $Path + ' still give ' + $ace.Name + ' access, and the set does not name it' + $Because)
    }
  }
}

<#
  The principals the removal asked for, read back: none of them may still hold an entry. A removal that never ran and one that changed nothing look the same
  from the outside, and `icacls` exits non-zero for both, so the directory is the only witness (#741).
#>
function Assert-AclAbsent {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string[]]$Principals,
    [string]$Because = ''
  )
  if ($Principals.Count -eq 0) { return }
  $acl = Get-Acl -LiteralPath $Path
  foreach ($rule in $acl.Access) {
    if ($rule.IsInherited) { continue }
    $sid = ''
    try { $sid = ('*' + ($rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier])).Value).ToUpperInvariant() } catch { $sid = '' }
    if ($sid -eq '') { continue }
    foreach ($principal in $Principals) {
      if ($sid -eq $principal.ToUpperInvariant()) {
        throw ('the permissions on ' + $Path + ' still give ' + $rule.IdentityReference.Value + ' access, and the set does not name it' + $Because)
      }
    }
  }
}

<#
  DELETE on one directory object and nothing else - no `(OI)`, no `(CI)` - so it does not travel to anything inside it. NTFS needs DELETE on a directory
  to rename it, which is what the restore's documents swap does (#905); creating, changing or deleting a file inside still needs a right on the file or
  an inheritable one on the directory, and neither is granted here.

  Two functions, because the grant and the question are not the same thing:

    - `Grant-ObjectDeleteOnObject` writes the entry. It uses .NET rather than `icacls`, because `icacls /grant <account>:(D)` merges the right into
      whatever entry the principal already has - on an installer's own account that is `(OI)(CI)F`, so the merged entry contains DELETE and keeps its
      inheritance flags, and a check that only asked "does it hold DELETE" would certify a delete that reaches every file inside `Uploads`.
    - `Assert-ObjectDeleteOnly` is the read-back, and it can be asked of any directory, including one this file never touched - which is how the case in
      `windows-recovery.yml` proves it refuses an inheriting delete.

  Its own grant rather than a line in the shared set because the set collapses to one entry per principal, keeping the greater mask: a `(D)` entry inside
  it would lose to the recovery account's `(OI)(CI)R` and be dropped silently, which is a permission that looks applied and is not.
#>
function Assert-ObjectDeleteOnly {
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$Account)
  Assert-ObjectRightOnObject -Path $Path -Account $Account -Right ([System.Security.AccessControl.FileSystemRights]::Delete)
}

<#
  The same read-back for any single right, because there are now two of them and the second one is not delete.

  #905/#866: the documents swap renames `Uploads` aside and creates the new one, so the recovery account needs two rights that the shared set cannot
  carry - DELETE on `Uploads` itself (#910) and CREATE-A-FOLDER on the data root. Measured on a clinic's machine (Windows job 52088695569): the delete
  right was there, and the swap still failed at step 7 with EPERM because the second was missing. A check that asked only about delete would have
  certified that machine as correct, which is the failure this product keeps repeating - a checker that agrees with the thing it is checking.
#>
function Assert-ObjectRightOnObject {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Account,
    [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemRights]$Right
  )
  $sid = Get-PrincipalSid $Account
  if ($sid -eq '') { throw ('the ' + $Right.ToString() + ' grant could not be checked: ' + $Account + ' is not an account this machine can resolve') }
  # The read-back on its own, so a directory the grant never touched can be asked the same question: does this account hold DELETE **on this object**, with nothing that
  # travels? An entry with inheritance flags, or with DELETE_CHILD, would reach the files inside - which is the capability the read-only ACL withholds.
  $deleteRight = $Right
  $deleteChild = [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles
  $explicit = @((Get-Acl -LiteralPath $Path).Access | Where-Object {
    if ($_.IsInherited -or $_.AccessControlType -ne 'Allow') { return $false }
    $ruleSid = try { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value.ToUpperInvariant() } catch { '' }
    ($ruleSid -eq $sid)
  })
  $holdsDelete = @($explicit | Where-Object { (($_.FileSystemRights -band $deleteRight) -ne 0) })
  if ($holdsDelete.Count -eq 0) { throw ('the ' + $Right.ToString() + ' grant for ' + $Account + ' did not land on ' + $Path) }
  $clean = @($holdsDelete | Where-Object {
    ($_.InheritanceFlags -eq [System.Security.AccessControl.InheritanceFlags]::None) -and
    ((($_.FileSystemRights -band $deleteChild)) -eq 0)
  })
  if ($clean.Count -eq 0) {
    $shapes = ($holdsDelete | ForEach-Object { $_.FileSystemRights.ToString() + ' / ' + $_.InheritanceFlags.ToString() }) -join '; '
    throw ('the ' + $Right.ToString() + ' grant for ' + $Account + ' on ' + $Path + ' inherits, so it would reach the files inside: ' + $shapes)
  }
}
function Grant-ObjectDeleteOnObject {
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$Account)
  Grant-ObjectRightOnObject -Path $Path -Account $Account -Right ([System.Security.AccessControl.FileSystemRights]::Delete)
}

<# The same writer for any single right on the object alone: no inheritance flags, nothing to merge into, and read back before it is believed. #>
function Grant-ObjectRightOnObject {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Account,
    [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemRights]$Right
  )
  # Written with .NET rather than `icacls`, because `icacls /grant <account>:(D)` merges the right into whatever entry the principal already has. On an
  # installer's own account that entry is `(OI)(CI)F`: the merged entry contains DELETE, keeps its inheritance flags, and a check that only asks whether
  # the account holds DELETE would certify a delete that reaches every file inside `Uploads` (#905, third Windows run). An access rule built here has no
  # inheritance to inherit and nothing to merge into.
  $sid = Get-PrincipalSid $Account
  if ($sid -eq '') { throw ('the ' + $Right.ToString() + ' grant could not be written: ' + $Account + ' is not an account this machine can resolve') }
  try {
    $acl = Get-Acl -LiteralPath $Path
    $identity = New-Object System.Security.Principal.SecurityIdentifier($sid)
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
      $identity,
      $Right,
      [System.Security.AccessControl.InheritanceFlags]::None,
      [System.Security.AccessControl.PropagationFlags]::None,
      [System.Security.AccessControl.AccessControlType]::Allow
    )
    $acl.AddAccessRule($rule)
    Set-Acl -LiteralPath $Path -AclObject $acl
  }
  catch { throw ('granting ' + $Right.ToString() + ' on ' + $Path + ' to ' + $Account + ' failed: ' + $_.Exception.Message) }

  Assert-ObjectRightOnObject -Path $Path -Account $Account -Right $Right
}

<#
  #918: the question `Assert-ObjectDeleteOnly` deliberately does not ask - "is this folder's delete permission sane", rather than "can this one account
  delete it".

  The read-back above answers one identity's question about one object. That is the question the documents swap needs, and it is not the question an
  operator needs, because it cannot see either of the two shapes that make a folder's delete permission wrong:

    - **an explicit right held by somebody unexpected.** `Users:(OI)(CI)F` on `Uploads` passes every check this product has, and lets every person who
      signs in to that machine delete every patient document.
    - **a right inherited from a parent.** The folder's own entries are clean and the parent grants `(OI)(CI)M` to a group the recovery account is in,
      which reaches every file inside.

  So this walks every Allow rule on the folder, keeps the ones that carry delete (DELETE, or DELETE_CHILD, or a mask containing either such as Full
  control), drops the principals that are expected to hold it, and returns the rest with three facts: **who**, **which kind** (explicit on the folder, or
  inherited from a named ancestor), and **what to do about it**. The caller decides whether a finding refuses or warns - a site policy is not a broken
  installation, so an existing machine warns where a new one refuses.
#>
function Get-UnexpectedDeleteHolders {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    # SIDs, not names: a machine's language decides what `Administrators` is called, and a name-based list silently matches nothing on a localised one.
    [string[]]$ExpectedSids = @()
  )
  $delete = [System.Security.AccessControl.FileSystemRights]::Delete
  $deleteChild = [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles
  $expected = @($ExpectedSids | Where-Object { $_ -ne '' } | ForEach-Object { $_.ToUpperInvariant() })
  $findings = @()
  foreach ($rule in (Get-Acl -LiteralPath $Path).Access) {
    if ($rule.AccessControlType -ne 'Allow') { continue }
    if ((($rule.FileSystemRights -band $delete) -eq 0) -and ((($rule.FileSystemRights -band $deleteChild)) -eq 0)) { continue }
    $ruleSid = try { $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value.ToUpperInvariant() } catch { '' }
    if ($ruleSid -eq '') { continue }
    if ($expected -contains $ruleSid) { continue }
    $category = 'explicit'
    $source = $Path
    if ($rule.IsInherited) {
      $category = 'inherited'
      $source = Get-InheritedRightSource -Path $Path -Sid $ruleSid
    }
    # Computed before the object rather than inside it: an `if` as a hashtable value is legal in PowerShell 7 and reads badly in 5.1, and this file has
    # to run on the Windows PowerShell the installer carries.
    $advice = 'remove the delete right from this folder: icacls "' + $Path + '" /remove:g "' + $rule.IdentityReference.Value + '"'
    if ($category -eq 'inherited') {
      $advice = 'remove the delete right where it is granted - on ' + $source + ' - or replace this folder''s permissions with inheritance turned off'
    }
    $findings += [pscustomobject]@{
      Path = $Path
      Principal = $rule.IdentityReference.Value
      Sid = $ruleSid
      Category = $category
      Source = $source
      Rights = $rule.FileSystemRights.ToString()
      Advice = $advice
    }
  }
  return $findings
}

<#
  Where an inherited right comes from: the nearest ancestor that grants this principal delete explicitly. Best effort on purpose - a machine where the
  grant sits above a folder this process cannot read reports the parent it walked to, which is still a place to look, and never claims a source it did
  not find.
#>
function Get-InheritedRightSource {
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][string]$Sid)
  $delete = [System.Security.AccessControl.FileSystemRights]::Delete
  $deleteChild = [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles
  $current = Split-Path -Parent $Path
  $last = $Path
  while ($current -ne '' -and $current -ne $null) {
    try {
      foreach ($rule in (Get-Acl -LiteralPath $current).Access) {
        if ($rule.IsInherited -or $rule.AccessControlType -ne 'Allow') { continue }
        $ruleSid = try { $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value.ToUpperInvariant() } catch { '' }
        if ($ruleSid -ne $Sid) { continue }
        if ((($rule.FileSystemRights -band $delete) -ne 0) -or ((($rule.FileSystemRights -band $deleteChild)) -ne 0)) { return $current }
      }
    }
    catch { return $last }
    $last = $current
    $current = Split-Path -Parent $current
  }
  return $last
}

<#
  The named principals and nobody else - which takes two commands, not one. `/inheritance:r` removes what the directory inherited; it does nothing to
  an ACE that was granted explicitly, and `/grant:r` replaces only the entries for the principals it names. So "inheritance removed, then the set" left
  an explicit grant for anybody who was not in the set, and said it had not. On the machines this has run on that was harmless because every ACE the
  old scripts wrote is in the new set - and a machine upgraded from a layout that granted somebody else would have kept that grant, quietly, in a
  directory holding patient data. The entries that are not in the set - explicit and inherited alike - are removed first, by SID.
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
  # The entries that are not in the set, taken off with the ACL itself rather than with `icacls` (#741). An orphaned service SID - the account of a
  # service that has been uninstalled - is one `icacls /remove:g` will not resolve, so it answers "Successfully processed 0 files; Failed processing 0
  # files" and changes nothing: that is how a machine which reinstalled its services kept two `S-1-5-80-...` grants on `Uploads` through every run.
  # `Get-Acl` and `Set-Acl` take a rule off by SID without resolving it, and the read-back below is what decides whether it worked.
  #
  # An inherited entry is taken off here too, and it is not a detail of the fixture: `Uploads` inherits from `ProgramData` the moment step 1 creates it, and
  # a directory this function has finished with holds no grant it did not write. `/inheritance:r` below removes inherited entries, but it does nothing to
  # an ACL that is already protected, so an entry inherited before that protection was set would otherwise stay for the life of the installation.
  $remove = @($remove | Where-Object { $_ -ne '' } | Select-Object -Unique)
  $acl = Get-Acl -LiteralPath $Path
  $changed = $false
  if (@($acl.Access | Where-Object { $_.IsInherited }).Count -gt 0) {
    $acl.SetAccessRuleProtection($true, $false)
    $changed = $true
  }
  foreach ($rule in @($acl.Access)) {
    if ($rule.IsInherited) { continue }
    if ($rule.AccessControlType -eq 'Deny') { continue }
    $sid = ''
    try { $sid = '*' + $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $sid = '' }
    if ($sid -eq '') { continue }
    if ($remove -notcontains $sid) { continue }
    $acl.RemoveAccessRule($rule) | Out-Null
    $changed = $true
  }
  if ($changed) { Set-Acl -LiteralPath $Path -AclObject $acl }
  if ($remove.Count -gt 0) { Assert-AclAbsent -Path $Path -Principals $remove }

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
  # And then the directory itself is asked, because the exit code above cannot tell a set that was written from a command that did nothing (#741). This is
  # the check the step reports: it names the path and the principal, so the box says what happened rather than what usually happens.
  Assert-AclGrants -Path $Path -Grant $grant -Only -RequireProtected
  # 079 (#905): and the one right the set cannot carry. The documents swap renames `Uploads` aside, which NTFS refuses without DELETE on the directory,
  # and the recovery accounts hold read only on purpose. Granted after the set so nothing rewrites it, on the object alone so no file inside becomes
  # writable - a restore that can move the folder and still cannot alter a patient's document.
  # The leaf, not the directory kind: `Repair-ServicePermissions` passes `-Directory 'Uploads'` for `Uploads\images` as well, and the swap only needs
  # DELETE on the folder it renames. Granting it on `Uploads\images` too would put a delete right one level deeper than the sentence that describes it
  # (#905).
  if ($Directory -eq 'Uploads' -and (Split-Path -Leaf $Path) -eq 'Uploads') {
    foreach ($account in @($RecoveryAccounts | Where-Object { $_ -ne '' })) { Grant-ObjectDeleteOnObject -Path $Path -Account $account }
  }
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
<#
  T031-03 / #1138: the identity key file, granted read to the accounts that have to prove a restore came from this machine.

  Additive on purpose. `hardenKeyFile` in `server/src/shared/installation-identity/installation-identity.acl.ts` writes the file's ACL with
  `/inheritance:r`, which cuts every entry it inherited from its directory - so the directory grant `Repair-ServicePermissions` already writes never
  reaches the file, and a restore fails with EPERM while the directory reads back correctly. This adds one read entry per account and replaces nothing.

  A refusal throws: post-registration, this is the grant that makes a restore possible, and reporting it as done is how the proof passed at step 4 and
  failed at step 7.
#>
function Grant-KeyFileReader {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string[]]$Accounts
  )
  if (-not (Test-Path -LiteralPath $Path)) { throw ('there is no ' + $Path + ' to grant read on') }
  if ($Accounts.Count -eq 0) { throw ('no account was named to grant read on ' + $Path) }
  foreach ($account in $Accounts) {
    $granted = & icacls.exe $Path /grant ($account + ':R') 2>&1
    if ($LASTEXITCODE -ne 0) { throw ('the account ' + $account + ' could not be granted read on ' + $Path + ': ' + (($granted | Out-String).Trim())) }
  }
}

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
  # The key file itself (#1138). `hardenKeyFile` runs `icacls /inheritance:r` on it when it is minted, so every entry the directory granted is cut
  # from the file: the directory check passed at step 4 of the proof and the restore still failed with EPERM at step 7. The grant is added, never
  # replaced - the mint's own set stays - and it is read only. The account is named here because this is the one place that runs after the recovery
  # service exists, which is the earliest moment `icacls` can resolve it.
  $identityKey = Join-Path (Join-Path $DataRoot 'keys') 'identity.key'
  # The grant itself lives in one function so it can be run on its own - a temp file, a temp account - by `test-instance-acl.ps1`. Testing this through
  # the whole repair needs a registered service and an installation; testing the function needs neither, and it is the function that has to be right.
  # Two states that used to share one branch and mean opposite things: a machine that has not minted yet has no file to grant, and a machine whose
  # recovery service is not registered has no account to grant it to. Reporting the second as "not there" is how a missing grant reads as a machine
  # that never had a key.
  if (-not (Test-Path -LiteralPath $identityKey)) {
    & $report ('    ' + $identityKey + ': this machine has not minted an identity, so there is no file to grant')
  }
  elseif ($recovery.Count -eq 0) {
    & $report ('    ' + $identityKey + ': the recovery service is not registered on this machine, so no entry was written for it - it is written when the service is')
  }
  else {
    Grant-KeyFileReader -Path $identityKey -Accounts $recovery
    & $report ('    ' + $identityKey + ': read for ' + ($recovery -join ', ') + ' on the file itself, not only its directory')
  }

  # The identity key's directory, when this machine has one: an installation that has not minted yet has no directory to give, and creating one here
  # would be this function inventing an installation state rather than repairing one. It is its own condition and not the caller's: the keys grant is
  # what makes a restore possible on a machine that has been running for months, and it must not be skipped because a directory this function does not
  # need happens to be missing.
  $keysDir = Join-Path $DataRoot 'keys'
  if (Test-Path -LiteralPath $keysDir) { $targets += @{ Path = $keysDir; Directory = 'Keys' } }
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

  # 079 (#918): and the folder's delete permission, asked as a whole rather than one account at a time. `Assert-ObjectDeleteOnly` above proves the
  # recovery account can rename `Uploads`; this proves that nobody else can delete what is inside it, and that nothing inherited from a parent reaches in
  # - the two shapes a one-account read-back cannot see. Every finding names the principal, which kind it is, and the sentence to follow, because a
  # warning nobody can act on is noise.
  #
  # Every finding is a warning, and that is deliberate rather than unfinished. A new installation ought to refuse a stranger holding delete on `Uploads`;
  # an installation that already exists may carry a site policy somebody chose, which is not a broken install. This function cannot tell the two apart -
  # `-RequireApi` distinguishes an install from a repair, not a fresh machine from an existing one - so it refuses neither, and the lines go to the log.
  # When the installer's own `DetectExistingInstallation` answer reaches here, the refusal arrives with it, in the same commit as the caller that passes it.
  $uploadsDir = Join-Path $DataRoot 'Uploads'
  if (Test-Path -LiteralPath $uploadsDir) {
    $expectedDelete = @('S-1-5-32-544', 'S-1-5-18', 'S-1-3-0')
    if ($InstallerAccount -ne '') {
      $installerSid = Get-PrincipalSid $InstallerAccount
      if ($installerSid -ne '') { $expectedDelete += $installerSid }
    }
    $deleteFindings = @(Get-UnexpectedDeleteHolders -Path $uploadsDir -ExpectedSids $expectedDelete)
    if ($deleteFindings.Count -gt 0) {
      foreach ($finding in $deleteFindings) {
        & $report ('    ' + $uploadsDir + ': ' + $finding.Principal + ' holds delete (' + $finding.Category + ', from ' + $finding.Source + ') - ' + $finding.Advice)
      }
    }
    else { & $report ('    ' + $uploadsDir + ': nobody outside the accounts this installation writes holds delete on it') }
  }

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

  # 079 (#905, #866): the second right the documents swap needs, and the one the measurement on a clinic's machine found missing. The swap renames
  # `Uploads` aside and creates the new one, so the account the backup runs as must be able to create a folder **on the data root itself** - on the root
  # and with no inheritance flags, so nothing inside the clinic's own folders changes. Windows job 52088695569 showed delete on `Uploads` landing and the
  # swap still failing at step 7 with EPERM, for exactly this.
  #
  # Written here rather than in step 1 because this is the one function every path reaches: a fresh install (step 8), a repair (`-ServicesOnly`), and the
  # recovery installer's step 4. An installation made before this line existed gets the right on its next install or repair, which is the same thing that
  # happened to the delete grant in #910 - the grant is additive and idempotent, so fresh and existing machines take the same path.
  if ($recovery.Count -gt 0) {
    foreach ($sid in $recovery) {
      Grant-ObjectRightOnObject -Path $DataRoot -Account $sid -Right ([System.Security.AccessControl.FileSystemRights]::CreateDirectories)
    }
    & $report ('    ' + $DataRoot + ': create a folder, on the root itself, for the account the backup runs as (' + ($recovery -join ', ') + ')')
  }
  else { & $report ('    ' + $DataRoot + ': no recovery service registered, so no create-folder grant was written') }

  return [pscustomobject]@{ ApiAccounts = $api; RecoveryAccounts = $recovery; GatewayAccounts = $gateway; ImagesDir = $imagesDir }
}
