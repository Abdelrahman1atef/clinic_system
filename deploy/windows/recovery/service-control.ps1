<#
  079 (#1034): the right the restore's fence depends on, in one place.

  The restore runs inside `clinic-recovery`, which logs on as `NT SERVICE\clinic-recovery`. It stops the clinic's three services and starts them again -
  and a virtual service account holds neither right on another service's object. The default service DACL grants `NT AUTHORITY\SERVICE` query status and
  nothing else, so the first Windows run of the restore proof met exactly that split: `sc query` answered, and `sc stop` was refused at `OpenService`
  with "Access is denied". The fence could not run at all on a real installation.

  This is a **service object's own security descriptor**, not a file ACL. No `icacls` row can see it and no folder grant reaches it, which is why it is
  granted with `sc.exe sdset` and read back with `sc.exe sdshow` - and why both live in this one file: the grant and the proof of the grant share one
  parser, so they cannot drift apart.

  The rights are the three the fence uses and no others:

    LC  SERVICE_QUERY_STATUS  0x0004  the wait polls the state with it
    WP  SERVICE_STOP          0x0020  stopping is the fence
    RP  SERVICE_START         0x0010  the same account brings the clinic back up

  `SERVICE_ALL_ACCESS`, `SERVICE_CHANGE_CONFIG` and the generic masks are deliberately absent. This is a privilege change on a clinic's machine, so it is
  as narrow as the job: these three objects, these three rights, this one account.

  **Compared as a mask, never as the string written.** Windows writes a service ACE's rights in ascending bit order - `CC` 0x1, `DC` 0x2, `LC` 0x4,
  `SW` 0x8, `RP` 0x10, `WP` 0x20, `DT` 0x40, `LO` 0x80, `CR` 0x100 - which is why the default reads `CCLCSWRPWPDTLOCRRC`. The three rights below come
  back as `LCRPWP`, so a grant that compared its own string would throw at its own read-back.
#>

# The rights this file grants and the proof compares, as a mask and as the abbreviations that name it.
$script:ServiceRightBits = [ordered]@{
  CC = 0x0001; DC = 0x0002; LC = 0x0004; SW = 0x0008; RP = 0x0010; WP = 0x0020; DT = 0x0040; LO = 0x0080; CR = 0x0100
  # The standard rights. They appear in a service descriptor because `sc.exe sdset` canonicalises what it is given: `GA` comes back as
  # `CCDCLCSWRPWPDTLOCRSDRCWDWO`, which is the mask BUILTIN\Administrators carries by default. Without these four, reading a descriptor that grants
  # everything threw on `SD` instead of answering with a mask that is not the three rights - found by the probe on its first Windows run.
  SD = 0x00010000; RC = 0x00020000; WD = 0x00040000; WO = 0x00080000
  # The generic rights, kept so a descriptor that grants everything is read as something other than the three rights rather than as an unknown
  # abbreviation. None of them is ever written by this file.
  GA = 0x10000000; GR = 0x80000000; GW = 0x40000000; GE = 0x20000000
}
$script:ServiceControlMask = ($script:ServiceRightBits.LC -bor $script:ServiceRightBits.WP -bor $script:ServiceRightBits.RP)

<#
  The SID of `NT SERVICE\<name>` is derived from the name, not looked up: `S-1-5-80-` and the first twenty bytes of SHA-1 of the upper-cased name as
  UTF-16LE, read as five little-endian 32-bit words. Deriving it is what lets the grant run in the step that registers the clinic's services, before the
  recovery service exists at all. The derivation is the one that produces the published `NT SERVICE\TrustedInstaller` SID
  (`S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464`), which is what the first read-back row on a real machine confirms.

  When the service does exist the machine's own answer must agree with the derivation. Two ways of naming the same account that disagree is a fault
  worth stopping for, not a detail to paper over.
#>
function Resolve-ServiceAccountSid {
  param([string]$Account)
  if ($Account -match '(?i)^NT SERVICE\\(.+)$') {
    $name = $Matches[1].ToUpperInvariant()
    $sha = [System.Security.Cryptography.SHA1]::Create()
    try { $hash = $sha.ComputeHash([System.Text.Encoding]::Unicode.GetBytes($name)) } finally { $sha.Dispose() }
    $parts = @()
    for ($i = 0; $i -lt 5; $i++) { $parts += [string]([System.BitConverter]::ToUInt32($hash, $i * 4)) }
    $derived = 'S-1-5-80-' + ($parts -join '-')
    # When the service is registered, the machine's own answer has to agree. When it is not - the usual case here, because this grant runs in the step
    # that creates the clinic's services and the recovery service comes later - the lookup fails and the derivation is the answer.
    $resolved = ''
    try { $resolved = (New-Object System.Security.Principal.NTAccount($Account)).Translate([System.Security.Principal.SecurityIdentifier]).Value }
    catch { $resolved = '' }
    if ($resolved -ne '' -and -not [string]::Equals($resolved, $derived, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw ('this machine resolves ' + $Account + ' to ' + $resolved + ', and the name derives ' + $derived + ': the grant would name an account nothing runs as')
    }
    return $derived
  }
  try {
    return (New-Object System.Security.Principal.NTAccount($Account)).Translate([System.Security.Principal.SecurityIdentifier]).Value
  }
  catch {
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

# The rights this account holds in that descriptor, as a mask. 0 means no ACE at all, which is the state that made every restore refuse.
function ConvertFrom-ServiceRights {
  param([string]$Rights)
  if ($Rights -eq '') { return 0 }
  if (($Rights.Length % 2) -ne 0) { throw ('the ACE rights "' + $Rights + '" are not a sequence of two-character abbreviations') }
  $mask = 0
  for ($i = 0; $i -lt $Rights.Length; $i += 2) {
    $abbr = $Rights.Substring($i, 2)
    if (-not $script:ServiceRightBits.Contains($abbr)) { throw ('the ACE right "' + $abbr + '" is not one this file knows; the ACE reads ' + $Rights) }
    $mask = $mask -bor $script:ServiceRightBits[$abbr]
  }
  return $mask
}

# A mask back into the abbreviations, for a sentence that has to say what the machine actually grants.
function Format-ServiceRights {
  param([int]$Mask)
  if ($Mask -eq 0) { return 'nothing' }
  $names = @()
  foreach ($abbr in $script:ServiceRightBits.Keys) {
    if (($Mask -band $script:ServiceRightBits[$abbr]) -ne 0) { $names += $abbr }
  }
  return ($names -join '')
}

# An allow ACE for one account: its flags, then its rights. One pattern for the read and for the replacement, so an ACE that one of them sees the other
# sees too. Flags are matched because service objects do carry them, and rights as whatever is there because `sc.exe` can write them as a number (#1042).
function Get-AccountAcePattern {
  param([string]$Sid)
  return '\(A;([A-Z]*);([^;]*);;;' + [regex]::Escape($Sid) + '\)'
}

function Get-AccountAces {
  param([string]$Sddl, [string]$Sid)
  foreach ($match in [regex]::Matches($Sddl, (Get-AccountAcePattern $Sid))) {
    [pscustomobject]@{ Flags = $match.Groups[1].Value; Rights = $match.Groups[2].Value }
  }
}

# The union of every ACE that applies, because that is what Windows grants: the first one alone answered `LCRPWP` for an account that also held full
# control (#1109).
function Get-ServiceControlMask {
  param([string]$Name, [string]$Account)
  $sid = Resolve-ServiceAccountSid $Account
  $sddl = Get-ServiceSddl $Name
  $mask = 0
  foreach ($ace in (Get-AccountAces -Sddl $sddl -Sid $sid)) {
    # `IO`, inherit only: it is for child objects and grants nothing on this one. Matched in pairs, because the letters of `CIOI` contain it.
    if ($ace.Flags -match '^(..)*IO') { continue }
    $mask = $mask -bor (ConvertFrom-ServiceRights $ace.Rights)
  }
  return $mask
}

<#
  An ACE goes into the DACL after any deny ACEs and before the first allow. Windows evaluates the DACL in order, so an allow placed ahead of a deny for
  the same account would be shadowed by it - and the read-back reads the ACE, not the effective access, so it would still say the right is there. No
  deny for this account exists on a service today; the position is what keeps that true if one ever appears.

  `D:P(A;...)` and `D:AI(A;...)` are the two shapes a service descriptor really has; the insertion point is the start of the DACL section either way.
#>
function Add-AceToDacl {
  param([string]$Sddl, [string]$Ace)
  $d = $Sddl.IndexOf('D:')
  if ($d -lt 0) { throw ('the service security descriptor has no DACL: ' + $Sddl) }
  $daclStart = $d + 2
  $end = $Sddl.IndexOf('S:', $daclStart)
  if ($end -lt 0) { $end = $Sddl.Length }
  $open = $Sddl.IndexOf('(', $daclStart)
  $insertAt = $daclStart
  if ($open -ge 0 -and $open -lt $end) { $insertAt = $open }
  $index = $insertAt
  while ($index -lt $end) {
    if ($Sddl[$index] -ne '(') { $index++; continue }
    $close = $Sddl.IndexOf(')', $index)
    if ($close -lt 0 -or $close -ge $end) { break }
    $aceText = $Sddl.Substring($index, $close - $index + 1)
    if ($aceText.StartsWith('(D;')) { $insertAt = $close + 1 }
    $index = $close + 1
  }
  return $Sddl.Substring(0, $insertAt) + $Ace + $Sddl.Substring($insertAt)
}

<#
  Grant the three rights on each named service to one account, and read every one back before returning. Idempotent: an ACE this file put there on an
  earlier run is replaced rather than added a second time, and one that somebody widened is narrowed to these three rights, because the grant is the same
  on every install.

  A service that is not installed **throws**. It used to be reported and skipped, and that was the hole: an install where the clinic's services were not
  registered yet succeeded and left a fence that refuses every restore. The caller decides what to say; this decides whether the machine is right.
#>
function Grant-ServiceControl {
  param([string[]]$Services, [string]$Account)
  $sid = Resolve-ServiceAccountSid $Account
  $ace = '(A;;' + (Format-ServiceRights $script:ServiceControlMask) + ';;;' + $sid + ')'
  $rows = @()
  foreach ($name in $Services) {
    if ($null -eq (Get-Service -Name $name -ErrorAction SilentlyContinue)) {
      throw ('the service ' + $name + ' is not installed on this machine, so ' + $Account + ' cannot be given the right to stop and start it')
    }
    $before = Get-ServiceSddl $name
    $cleaned = [regex]::Replace($before, (Get-AccountAcePattern $sid), '')
    $after = Add-AceToDacl -Sddl $cleaned -Ace $ace
    $null = & sc.exe sdset $name $after 2>&1
    $code = $LASTEXITCODE
    if ($code -ne 0) { throw ('sc sdset ' + $name + ' exited ' + $code + '; the descriptor it was given was ' + $after) }
    # Read back rather than assumed: `sdset` exiting 0 is the same kind of claim as `sc stop` exiting 0, and this file exists because that claim was
    # not a fact.
    $mask = Get-ServiceControlMask -Name $name -Account $Account
    if ($mask -ne $script:ServiceControlMask) {
      throw ('sc sdset ' + $name + ' reported success, and its descriptor grants ' + (Format-ServiceRights $mask) + ' to ' + $Account + ' rather than ' + (Format-ServiceRights $script:ServiceControlMask))
    }
    $rows += [pscustomobject]@{ Service = $name; Rights = (Format-ServiceRights $mask); Sid = $sid }
  }
  return $rows
}
