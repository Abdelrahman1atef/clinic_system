<#
  079 (#1034): the right the restore's fence depends on, in one place.

  The restore runs inside `clinic-recovery`, which logs on as `NT SERVICE\clinic-recovery`. It stops the clinic's three services and starts them again -
  and a virtual service account holds neither right on another service's object. The default service DACL grants `NT AUTHORITY\SERVICE` query status and
  nothing else, so the first Windows run of the restore proof met exactly that split: `sc query` answered, and `sc stop` was refused at `OpenService`
  with "Access is denied". The fence could not run at all on a real installation.

  This is a **service object's own security descriptor**, not a file ACL. No `icacls` row can see it and no folder grant reaches it, which is why it is
  granted with `sc.exe sdset` and read back with `sc.exe sdshow` - and why both live in this one file: the grant and the proof of the grant share a
  parser, so they cannot drift apart.

  The rights are the three the fence uses and no others:

    LC  SERVICE_QUERY_STATUS  the wait polls the state with it
    WP  SERVICE_STOP          stopping is the fence
    RP  SERVICE_START         the same account brings the clinic back up

  `SERVICE_ALL_ACCESS`, `SERVICE_CHANGE_CONFIG` and the generic masks are deliberately absent. This is a privilege change on a clinic's machine, so it is
  as narrow as the job: these three objects, these three rights, this one account.
#>

# The rights this file grants and the proof compares. One string, so a grant that widens cannot pass a proof that narrowed.
$script:ServiceControlRights = 'RPWPLC'

function Resolve-ServiceAccountSid {
  param([string]$Account)
  try {
    return (New-Object System.Security.Principal.NTAccount($Account)).Translate([System.Security.Principal.SecurityIdentifier]).Value
  }
  catch {
    # A service SID cannot be resolved until the service is registered, so this is also the sentence for "the grant ran before the service existed".
    throw ('the account ' + $Account + ' could not be resolved to a SID: ' + $_.Exception.Message)
  }
}

function Get-ServiceSddl {
  param([string]$Name)
  $lines = @(& sc.exe sdshow $Name 2>&1)
  $code = $LASTEXITCODE
  $text = (($lines | ForEach-Object { ([string]$_).Trim() }) -join '')
  if ($code -ne 0) { throw ('sc sdshow ' + $Name + ' exited ' + $code + ': ' + $text) }
  if ($text -eq '') { throw ('sc sdshow ' + $Name + ' printed nothing') }
  return $text
}

# The rights this account already holds in that descriptor, or '' when it holds none. `GA` and the other generic masks are returned as they are read, so a
# descriptor that grants everything reads as something the caller can refuse rather than as the three rights this needs.
function Get-ServiceControlAce {
  param([string]$Sddl, [string]$Sid)
  $match = [regex]::Match($Sddl, '\(A;;([A-Z]+);;;' + [regex]::Escape($Sid) + '\)')
  if ($match.Success) { return $match.Groups[1].Value }
  return ''
}

# An ACE goes at the head of the DACL: after `D:` and after any `P`/`AI`/`AR` flags, and never past the SACL. `D:P(A;...)` and `D:AI(A;...)` are the two
# shapes a service descriptor really has, and inserting at the first `(` of the DACL section is correct for both.
function Add-AceToDacl {
  param([string]$Sddl, [string]$Ace)
  $d = $Sddl.IndexOf('D:')
  if ($d -lt 0) { throw ('the service security descriptor has no DACL: ' + $Sddl) }
  $daclStart = $d + 2
  $sacl = $Sddl.IndexOf('S:', $daclStart)
  if ($sacl -lt 0) { $sacl = $Sddl.Length }
  $open = $Sddl.IndexOf('(', $daclStart)
  $at = $daclStart
  if ($open -ge 0 -and $open -lt $sacl) { $at = $open }
  return $Sddl.Substring(0, $at) + $Ace + $Sddl.Substring($at)
}

<#
  Grant the three rights on each named service to one account, and read every one back before returning. Idempotent: an ACE this file put there on an
  earlier run is replaced rather than added a second time, and one that somebody widened is narrowed to these three rights, because the grant is the same
  on every install.

  A service that is not installed is reported and skipped rather than thrown on: the recovery service can be installed on a machine whose stack is not up
  yet, and the read-back row in `prove-recovery.ps1` is where a missing grant fails - on the machine where all three services do exist.
#>
function Grant-ServiceControl {
  param([string[]]$Services, [string]$Account)
  $sid = Resolve-ServiceAccountSid $Account
  $ace = '(A;;' + $script:ServiceControlRights + ';;;' + $sid + ')'
  $rows = @()
  foreach ($name in $Services) {
    if ($null -eq (Get-Service -Name $name -ErrorAction SilentlyContinue)) {
      $rows += [pscustomobject]@{ Service = $name; State = 'not installed'; Detail = 'nothing to grant on this machine yet' }
      continue
    }
    $before = Get-ServiceSddl $name
    $cleaned = [regex]::Replace($before, '\(A;;[A-Z]*;;;' + [regex]::Escape($sid) + '\)', '')
    $after = Add-AceToDacl -Sddl $cleaned -Ace $ace
    $null = & sc.exe sdset $name $after 2>&1
    $code = $LASTEXITCODE
    if ($code -ne 0) { throw ('sc sdset ' + $name + ' exited ' + $code + '; the descriptor it was given was ' + $after) }
    # Read back rather than assumed: `sdset` exiting 0 is the same kind of claim as `sc stop` exiting 0, and this file exists because that claim was
    # not a fact.
    $read = Get-ServiceControlAce (Get-ServiceSddl $name) $sid
    if ($read -ne $script:ServiceControlRights) {
      throw ('sc sdset ' + $name + ' reported success, and its descriptor reads back "' + $read + '" for ' + $Account)
    }
    $rows += [pscustomobject]@{ Service = $name; State = 'granted'; Detail = $read }
  }
  return $rows
}

# What one account may do to one service, read from the service itself. '' means no ACE, which is the state that made every restore refuse.
function Get-ServiceControlRights {
  param([string]$Name, [string]$Account)
  return (Get-ServiceControlAce (Get-ServiceSddl $Name) (Resolve-ServiceAccountSid $Account))
}
