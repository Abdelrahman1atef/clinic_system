#Requires -Version 5.1
<#
.SYNOPSIS
  The one definition of "this file is readable by administrators only", used by the step that writes the recovery code and by the step that rotates it.

.DESCRIPTION
  079 (#531). Two scripts put a recovery code on the disk - the install (`create-recovery-code.ps1`) and the reset, which rotates the code after a
  successful password change (`reset-admin.ps1`) - and the second one has the harder job: the CLI writes the new file by renaming a temporary over the
  old one, so the new file inherits the directory's ACL and is readable by every account that can read `Configuration`. A rotation that prints a new
  code and leaves it world-readable is worse than no rotation at all, because the operator believes it is safe.

  So the grant and the read-back are one function, and both callers use it: written once, asserted once, and the assertion is the same in both places.

  The read-back is the point. `icacls` exits 0 for several shapes that leave the file readable, and a step that trusted the exit code would be the same
  shape of defect as the probe that reported a `psql` on `PATH` as missing: a line that describes a state the machine is not in.
#>

$script:AdminsSid = 'S-1-5-32-544'
$script:SystemSid = 'S-1-5-18'

<#
  Replaces the file's ACL with inheritance off, Administrators and SYSTEM full control, then reads it back.

  Returns an object: { Ok; Found; Bad } - `Found` is what the file now carries, `Bad` is every entry that should not be there, and `Ok` is `Bad` empty.
  It never deletes the file; the caller decides, because the two callers want different sentences for the same failure.
#>
function Set-RecoveryCodeAclToAdministrators {
  param([Parameter(Mandatory = $true)][string]$Path)

  # **Loaded explicitly, and its failure is the answer rather than an autoload.** On an installation whose folder is Arabic, `Get-Acl` reported "the command
  # was found in the module 'Microsoft.PowerShell.Security', but the module could not be loaded" - an autoload that fails silently inside a security script,
  # which is the class of defect this whole feature exists to remove. If it cannot load, that is the reason the file is not restricted, and the caller says
  # so with the exception text.
  try {
    Import-Module "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules\Microsoft.PowerShell.Security" -ErrorAction Stop
  } catch {
    return [pscustomobject]@{ Ok = $false; Found = @(); Bad = @('Microsoft.PowerShell.Security could not be loaded, so the ACL cannot be read: ' + $_.Exception.Message) }
  }

  $admins = '*S-1-5-32-544'
  $system = '*S-1-5-18'
  # The shape `instance-acl.ps1` already uses on this machine: `/grant:r` for the first grantee and `/grant` for the rest, with the error preference relaxed
  # around the call. `2>&1` on a native command under `$ErrorActionPreference = 'Stop'` turns icacls's own stderr into a terminating error in Windows
  # PowerShell 5.1, so the failure arrived as an exception rather than as a code this could report.
  $arguments = @($Path, '/inheritance:r', '/grant:r', ($admins + ':(F)'), '/grant', ($system + ':(F)'))
  # Cleared first and read after the `finally`: a command that never started leaves the last one's 0 behind, and that must not read as restricted (#606).
  $global:LASTEXITCODE = $null
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $output = & icacls.exe @arguments 2>&1 | ForEach-Object { "$_" } }
  finally { $ErrorActionPreference = $previous }
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    return [pscustomobject]@{ Ok = $false; Found = @(); Bad = @('icacls exited ' + $code + ': ' + ($output -join ' ')) }
  }

  $acl = Get-Acl -LiteralPath $Path
  $found = @()
  $bad = @()
  foreach ($rule in $acl.Access) {
    $sid = ''
    try { $sid = $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $sid = '' }
    $found += ($sid + ':' + $rule.FileSystemRights.ToString())
    # **Three principals are admitted, and exactly three.** The Administrators group and SYSTEM are the two the grant writes; the built-in Administrator
    # account (`S-1-5-21-<machine>-500`) is admitted because it IS an administrator - a file readable by it, the group and SYSTEM, and by nobody else, is
    # administrators-only by any reading that matters, and the extra ACE grants nothing the group ACE does not. It arrives on the file by itself: the
    # account that creates a file keeps an explicit entry, which `icacls /grant:r` does not remove because it only replaces the grantees it is given.
    #
    # Matched by SID and never by name: `Administrator` is spelled differently in a clinic's language and the SID is not. **Nothing else is admitted** -
    # no domain administrator heuristic, no "looks like an admin" - so a file that keeps a grant for Users, for Authenticated Users, or for one plain
    # account still fails, and `test-reset-admin.ps1` proves that it does.
    $isBuiltInAdmin = ($sid -match '^S-1-5-21-(\d+-){3}500$')
    $allowed = ($rule.AccessControlType -eq 'Allow') -and
      (($sid -eq $script:AdminsSid) -or ($sid -eq $script:SystemSid) -or $isBuiltInAdmin) -and
      (($rule.FileSystemRights.ToString()) -match 'FullControl')
    if (-not $allowed) { $bad += ($sid + ':' + $rule.FileSystemRights.ToString() + ':' + $rule.AccessControlType) }
  }
  # Inheritance off is its own assertion: a file whose rules are still inherited from `Configuration` carries whatever that directory carries, and the
  # entries `Get-Acl` lists for it would be the inherited ones.
  if (-not $acl.AreAccessRulesProtected) { $bad += 'inheritance is still on, so the directory''s readers can read this file' }
  if ($found.Count -eq 0) { $bad += 'the file has no access rules at all' }

  return [pscustomobject]@{ Ok = ($bad.Count -eq 0); Found = $found; Bad = $bad }
}
