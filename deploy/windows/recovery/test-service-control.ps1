#Requires -Version 5.1
<#
.SYNOPSIS
  Proves that the fence's grant row can fail - on a real service, at the same head as the row it backs.

.DESCRIPTION
  079 (#1034). `prove-recovery.ps1` reads each clinic service's own security descriptor and requires `LC`, `RP` and `WP` for the recovery account. A row
  that has only ever been run against a machine where the grant is present has not been shown to notice its absence - so this creates a service of its
  own, drives the same read through both states, and deletes it.

    1  FullControl only  - the read must NOT accept it. A grant that widened to `SERVICE_ALL_ACCESS` or `GA` is refused by the row, which is what stops a
                          future "just give it everything" from passing quietly;
    2  the three rights  - the same read, on the same service, must accept it. Without this the first row could be passing because the read always
                          refuses, which would be a check that cannot see anything at all. Before it, the service is given the three rights and full
                          control in a second ACE with flags: the read must refuse that too, and the grant must leave one ACE (#1042, #1109).

  The expectation is written here as a literal (`0x34`) rather than imported from `service-control.ps1`: a check that takes its expected value from the
  thing it checks agrees with a wrong value. Only the parser is shared.

.PARAMETER Account
  The account the grant names. `prove-recovery.ps1` passes the account the installed service really runs as.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\recovery\test-service-control.ps1
#>
param(
  [string]$Account = 'NT SERVICE\clinic-recovery'
)

$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'service-control.ps1')

# SERVICE_QUERY_STATUS 0x0004 | SERVICE_START 0x0010 | SERVICE_STOP 0x0020. Written out here on purpose.
$expected = 0x34
$probe = 'clinic-fence-probe'
$failures = 0

function Say { param([string]$Text) Write-Host $Text }
function Bad {
  param([string]$Text)
  Write-Host ('  probe NO ' + $Text)
  $script:failures = $script:failures + 1
}

# A service object with nothing behind it: it is never started, only registered, so the binary does not have to do anything. `sc create` needs an
# administrator, which the installer and the proof both are.
$null = & sc.exe delete $probe 2>&1
$created = & sc.exe create $probe binPath= ('"' + (Join-Path $env:SystemRoot 'System32\cmd.exe') + '" /c exit') start= demand 2>&1
if ($LASTEXITCODE -ne 0) {
  Say ('  probe NO the probe service could not be created: ' + (($created | ForEach-Object { [string]$_ }) -join ' '))
  exit 1
}

try {
  $sid = Resolve-ServiceAccountSid $Account

  # 1 - FullControl must be refused. The ACE is written with the same primitives the grant uses, so this is the descriptor a future "give it
  # everything" would produce, not a different shape.
  $full = '(A;;GA;;;' + $sid + ')'
  $null = & sc.exe sdset $probe (Add-AceToDacl -Sddl (Get-ServiceSddl $probe) -Ace $full) 2>&1
  if ($LASTEXITCODE -ne 0) { Bad ('the probe service could not be given FullControl (sc sdset exited ' + $LASTEXITCODE + ')') }
  else {
    $mask = Get-ServiceControlMask -Name $probe -Account $Account
    if ($mask -eq $expected) {
      Bad ('a FullControl grant was read as the three rights (' + (Format-ServiceRights $mask) + '): the row cannot tell "may stop and start" from "may do anything"')
    }
    else {
      Say ('  probe ok FullControl is refused: the descriptor reads ' + (Format-ServiceRights $mask) + ' and the row wants ' + (Format-ServiceRights $expected))
    }
  }

  # The three rights, and full control beside them in an ACE that carries a flag: what a reader that takes the first ACE it recognises calls correct.
  $wide = Add-AceToDacl -Sddl (Get-ServiceSddl $probe) -Ace ('(A;CI;GA;;;' + $sid + ')')
  $null = & sc.exe sdset $probe (Add-AceToDacl -Sddl $wide.Replace($full, '') -Ace ('(A;;LCRPWP;;;' + $sid + ')')) 2>&1
  if ($LASTEXITCODE -ne 0) { Bad ('the probe service could not be given a second ACE with flags (sc sdset exited ' + $LASTEXITCODE + ')') }
  else {
    $mask = Get-ServiceControlMask -Name $probe -Account $Account
    if ($mask -eq $expected) { Bad ('full control in a second ACE was read as the three rights; the descriptor is ' + (Get-ServiceSddl $probe)) }
    else { Say ('  probe ok full control in a second ACE is refused: the descriptor reads ' + (Format-ServiceRights $mask)) }
  }

  # 2 - the three rights must be accepted, on the same service. This is also what makes row 1 mean something: a read that refuses everything would
  # pass row 1 and fail here.
  $granted = Grant-ServiceControl -Services @($probe) -Account $Account
  $mask = Get-ServiceControlMask -Name $probe -Account $Account
  if ($mask -ne $expected) {
    Bad ('the three rights were not read back: the descriptor reads ' + (Format-ServiceRights $mask) + ' after granting ' + (($granted | ForEach-Object { $_.Rights }) -join ','))
  }
  else {
    Say ('  probe ok the three rights are accepted: ' + (Format-ServiceRights $mask) + ' for ' + $Account + ' (' + $sid + ')')
  }
  # Counted by SID in what Windows gives back, not with the reader the grant uses.
  $left = @([regex]::Matches((Get-ServiceSddl $probe), '\([^()]*' + [regex]::Escape($sid) + '[^()]*\)') | ForEach-Object { $_.Value.Replace($sid, 'SID') })
  if ($left.Count -ne 1) { Bad ('the grant should leave one ACE for the account, and the descriptor has ' + $left.Count + ': ' + ($left -join '')) }
  else { Say ('  probe ok the grant replaced every ACE the account had: ' + $left[0]) }

  # 3 - the row on the object it is really about: take the right away from a clinic service, require the read to refuse it, put it back, require the
  # read to accept it. The probe service above shows the row's logic; this shows it on the service the restore actually stops. The `finally` puts the
  # right back whatever happens, so a failure here cannot leave the machine worse than it found it.
  $real = 'clinic-gateway'
  if ($null -ne (Get-Service -Name $real -ErrorAction SilentlyContinue)) {
    # The descriptor as it was, kept before anything is changed. The `finally` puts *this string* back rather than calling `Grant-ServiceControl`:
    # the function is one of the things this file exists to catch, and a `finally` that calls a function which may be the broken thing is not a
    # guarantee - if the grant's own read-back disagreed, the exception would leave the `finally` with the ACE still removed and every restore on the
    # machine refusing.
    $before = Get-ServiceSddl $real
    try {
      $null = & sc.exe sdset $real ([regex]::Replace($before, '\(A;;[A-Z]*;;;' + [regex]::Escape($sid) + '\)', '')) 2>&1
      if ($LASTEXITCODE -ne 0) { Bad ('the right could not be taken away from ' + $real + ' for this case (sc sdset exited ' + $LASTEXITCODE + ')') }
      else {
        $removed = Get-ServiceControlMask -Name $real -Account $Account
        if ($removed -eq $expected) {
          Bad ('the row still accepts ' + $real + ' after the right was removed: it reads ' + (Format-ServiceRights $removed))
        }
        else {
          Say ('  probe ok ' + $real + ' without the right is refused: the descriptor reads ' + (Format-ServiceRights $removed))
        }
      }
    }
    finally {
      $null = & sc.exe sdset $real $before 2>&1
      if ($LASTEXITCODE -ne 0) {
        # Last resort: say exactly what it was and the one command that puts it back, because a machine left like this refuses every restore.
        Bad ('the descriptor of ' + $real + ' could not be put back automatically. It was: ' + $before + ' - restore it with: sc.exe sdset ' + $real + ' ' + $before)
      }
    }
    $restored = Get-ServiceControlMask -Name $real -Account $Account
    if ($restored -ne $expected) {
      Bad ('the right was not put back on ' + $real + ': the descriptor reads ' + (Format-ServiceRights $restored))
    }
    else {
      Say ('  probe ok ' + $real + ' with the right re-granted is accepted: ' + (Format-ServiceRights $restored))
    }
  }
  else {
    Bad ('the case that removes the right needs ' + $real + ', and it is not installed on this machine')
  }
}
finally {
  $null = & sc.exe delete $probe 2>&1
}

if ($failures -gt 0) {
  Say ('the fence grant row cannot be trusted on this machine: ' + $failures + ' finding(s)')
  exit 1
}
Say 'the fence grant row refuses FullControl and accepts query status, start and stop - both states, on a real service'
exit 0
