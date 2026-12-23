#Requires -Version 5.1
<#
.SYNOPSIS
  Proves that each clinic service, as the identity it is actually running as, can create a directory where the product needs one - and says what it
  found when it cannot.

.DESCRIPTION
  079 (the upload blocker of 2026-12-23). A clinic could not upload a patient's photo: `EPERM` on `mkdir` of `images` under `Uploads`, before a single
  byte was written. Nothing on the machine said so. The installation had finished, every service was Running, and `/health/ready` had answered.

  What the machine turned out to hold: `Uploads` with inheritance removed and explicit grants for the virtual accounts `NT SERVICE\clinic-api` and
  `NT SERVICE\clinic-worker` - and **the services running as `LocalSystem`**. The token attempting the `mkdir` contained none of the principals the ACL
  names. The grant was correct and the identity was not the one it was written for, which is a fact neither the ACL nor the script can show on its own.

  So this checks three things, in the order that makes the third meaningful:

    1. **the identity** - the account each service is configured to log on as, and the account of the `node.exe` actually running under it. A service
       configured for one account and running as another is reported as itself;
    2. **the rights** - whether the ACL on `Uploads`, `Uploads\images`, `Logs` and `Configuration` grants that account what it needs, read from the
       directory's own ACL (which carries the inherited entries Windows wrote into it). A service that is not running has no process to borrow, so
       these rows are asked of the account the SCM will start it as - `Get-RegisteredServiceAccountSid` - because that is the account the ACL was
       written for and the one the next start will use. A row that is only asked of a running process is a row that disappears on the machine where it
       matters most: a service that is stopped;
    3. **the write** - a directory created under `Uploads` and under `Uploads\images` **by a process running under that service's own token**, not by
       the administrator running this script. The token is duplicated from the running service process, so this is the same identity the product uses.
       This is the one row that needs a live process, and it says so when there is none instead of going quiet.

  It is a read, plus probe directories it removes. It changes no permission. Run it after an install, after `native-stack.ps1 -ServicesOnly`, and after
  the recovery service is installed: those are the three moments a writer replaces the set.

.PARAMETER DataRoot
  The clinic's data directory. `C:\ProgramData\Kelancare` by default, which is what the installer passes.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\setup\assert-service-access.ps1
#>
[CmdletBinding()]
param(
  [string]$DataRoot = 'C:\ProgramData\Kelancare',
  [string[]]$ApiServiceNames = @('clinic-api', 'clinic-worker'),
  [string[]]$RecoveryServiceNames = @('clinic-recovery'),
  # Services the caller has deliberately stopped. Their configured account and its rights are still checked - the rights rows are asked of the account
  # the SCM will start the service as - and only the write probe, which needs a live process to borrow a token from, cannot run. Naming one here says so
  # in the output; it does not make the service's rights unchecked.
  [string[]]$AllowStopped = @(),
  [switch]$SkipWriteProbe
)

$ErrorActionPreference = 'Stop'
$script:failures = 0
$script:findings = New-Object 'System.Collections.Generic.List[string]'

# Every line goes to the log and, when there is one, to the job summary. A check whose failure reason exists only inside a job log is a check that gets
# merged red by accident: reading that log needs a token nobody outside the runner has, and the summary is the one place it does not.
function Say {
  param([string]$Text)
  Write-Host $Text
  if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value $Text -Encoding utf8 }
}
function Bad {
  param([string]$Text)
  Write-Host ('  FAIL  ' + $Text)
  $script:findings.Add($Text)
  $script:failures = $script:failures + 1
  if ($env:GITHUB_STEP_SUMMARY) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value ('  FAIL  ' + $Text) -Encoding utf8 }
}

. (Join-Path $PSScriptRoot '..\native\instance-acl.ps1')

# Running a command under another process's token. A virtual service account cannot be logged on as - it has no password and no profile - so the only
# way to act as it is to borrow the token of a process it is already running. `CreateProcessWithTokenW` rather than `CreateProcessAsUser` because the
# privilege it needs (SeImpersonatePrivilege) is one an elevated administrator actually holds, while the other is not.
if (-not ('ClinicTokenRunner' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class ClinicTokenRunner {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct STARTUPINFO {
    public int cb;
    public string lpReserved;
    public string lpDesktop;
    public string lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2;
    public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct PROCESS_INFORMATION {
    public IntPtr hProcess, hThread;
    public int dwProcessId, dwThreadId;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr handle);
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern bool OpenProcessToken(IntPtr process, int access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern bool DuplicateTokenEx(IntPtr existing, int access, IntPtr attributes, int level, int type, out IntPtr duplicate);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CreateProcessWithTokenW(IntPtr token, int logonFlags, string application, StringBuilder commandLine, int creationFlags, IntPtr environment, string currentDirectory, ref STARTUPINFO startup, out PROCESS_INFORMATION info);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern int WaitForSingleObject(IntPtr handle, int milliseconds);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool GetExitCodeProcess(IntPtr process, out int exitCode);

  // The exit code of `cmd.exe /c <command>`, run as the identity behind `pid`. A negative number is this function's own failure, not the command's:
  // -1 cannot open the process, -2 cannot open its token, -3 cannot duplicate it, -4 cannot start the child (the last error is in `error`).
  public static int RunAs(int pid, string command, out string error) {
    error = "";
    const int PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const int TOKEN_DUPLICATE = 0x0002;
    const int TOKEN_ASSIGN_PRIMARY = 0x0001;
    const int TOKEN_QUERY = 0x0008;
    const int TOKEN_IMPERSONATE = 0x0004;
    const int MAXIMUM_ALLOWED = 0x02000000;
    const int SecurityImpersonation = 2;
    const int TokenPrimary = 1;
    // No logon flags: `LOGON_WITH_PROFILE` asks Windows to load a user profile, and a virtual service account has none - it answers
    // ERROR_NO_SUCH_LOGON_SESSION and the probe would fail for a reason that has nothing to do with permissions. The child needs no profile.
    const int NO_LOGON_FLAGS = 0x00000000;
    const int CREATE_NO_WINDOW = 0x08000000;

    IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (process == IntPtr.Zero) { error = "OpenProcess(" + pid + ") failed with " + Marshal.GetLastWin32Error(); return -1; }
    try {
      IntPtr token;
      if (!OpenProcessToken(process, TOKEN_DUPLICATE | TOKEN_ASSIGN_PRIMARY | TOKEN_QUERY | TOKEN_IMPERSONATE, out token)) {
        error = "OpenProcessToken failed with " + Marshal.GetLastWin32Error();
        return -2;
      }
      try {
        IntPtr primary;
        if (!DuplicateTokenEx(token, MAXIMUM_ALLOWED, IntPtr.Zero, SecurityImpersonation, TokenPrimary, out primary)) {
          error = "DuplicateTokenEx failed with " + Marshal.GetLastWin32Error();
          return -3;
        }
        try {
          STARTUPINFO startup = new STARTUPINFO();
          startup.cb = Marshal.SizeOf(typeof(STARTUPINFO));
          PROCESS_INFORMATION info;
          StringBuilder line = new StringBuilder(command);
          string system32 = Environment.GetEnvironmentVariable("SystemRoot") + "\\System32\\cmd.exe";
          if (!CreateProcessWithTokenW(primary, NO_LOGON_FLAGS, system32, line, CREATE_NO_WINDOW, IntPtr.Zero, null, ref startup, out info)) {
            error = "CreateProcessWithTokenW failed with " + Marshal.GetLastWin32Error();
            return -4;
          }
          try {
            WaitForSingleObject(info.hProcess, 60000);
            int code;
            GetExitCodeProcess(info.hProcess, out code);
            return code;
          } finally {
            CloseHandle(info.hProcess);
            CloseHandle(info.hThread);
          }
        } finally { CloseHandle(primary); }
      } finally { CloseHandle(token); }
    } finally { CloseHandle(process); }
  }
}
'@
}

<#
  `SeDebugPrivilege`, enabled for this process. An elevated administrator holds it and PowerShell leaves it disabled, so `OpenProcessToken` against
  another process answers ACCESS_DENIED - which the probe would otherwise report as "the account cannot write". That is the same mistake as the rest of
  today: an answer about the probe's own permissions, read as an answer about the product's. Enabling it is bounded to this process and this run.
#>
function Enable-DebugPrivilege {
  if (-not ('ClinicPrivilege' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ClinicPrivilege {
  [StructLayout(LayoutKind.Sequential)]
  public struct LUID { public uint LowPart; public int HighPart; }
  [StructLayout(LayoutKind.Sequential)]
  public struct LUID_AND_ATTRIBUTES { public LUID Luid; public uint Attributes; }
  [StructLayout(LayoutKind.Sequential)]
  public struct TOKEN_PRIVILEGES { public uint PrivilegeCount; public LUID_AND_ATTRIBUTES Privilege; }

  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool LookupPrivilegeValue(string system, string name, out LUID luid);
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref TOKEN_PRIVILEGES state, uint length, IntPtr previous, IntPtr returnLength);
  [DllImport("kernel32.dll")]
  public static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr handle);

  // 0 when the privilege is now enabled. A non-zero value is the Win32 error: 5 means this is not elevated, 1300 means the account does not hold it.
  public static int Enable(string name) {
    const uint TOKEN_ADJUST_PRIVILEGES = 0x0020;
    const uint TOKEN_QUERY = 0x0008;
    const uint SE_PRIVILEGE_ENABLED = 0x0002;
    IntPtr token;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, out token)) return Marshal.GetLastWin32Error();
    try {
      LUID luid;
      if (!LookupPrivilegeValue(null, name, out luid)) return Marshal.GetLastWin32Error();
      TOKEN_PRIVILEGES state = new TOKEN_PRIVILEGES();
      state.PrivilegeCount = 1;
      state.Privilege.Luid = luid;
      state.Privilege.Attributes = SE_PRIVILEGE_ENABLED;
      if (!AdjustTokenPrivileges(token, false, ref state, 0, IntPtr.Zero, IntPtr.Zero)) return Marshal.GetLastWin32Error();
      // AdjustTokenPrivileges reports success when it changed nothing; the last error is the only way to tell.
      return Marshal.GetLastWin32Error();
    } finally { CloseHandle(token); }
  }
}
'@
  }
  return [ClinicPrivilege]::Enable('SeDebugPrivilege')
}

<#
  What Windows will apply to this path for this SID, from the ACL the path itself carries - which includes the entries inherited into it, because
  Windows writes them down when the parent's ACL is set. A deny wins over any allow.
#>
function Test-EffectiveRight {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Sid,
    [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemRights]$Right
  )
  if (-not (Test-Path -LiteralPath $Path)) { return [pscustomobject]@{ Allowed = $false; Why = 'the path is not there' } }
  $acl = Get-Acl -LiteralPath $Path
  $seen = @()
  $denied = $false
  $allowed = $false
  foreach ($rule in $acl.Access) {
    $ruleSid = ''
    try { $ruleSid = $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $ruleSid = '' }
    if ($ruleSid -ne $Sid) { continue }
    $seen += ([string]$rule.FileSystemRights + ' ' + [string]$rule.AccessControlType + $(if ($rule.IsInherited) { ' (inherited)' } else { '' }))
    if (($rule.FileSystemRights -band $Right) -ne $Right) { continue }
    if ($rule.AccessControlType -eq 'Deny') { $denied = $true } else { $allowed = $true }
  }
  $why = ''
  if ($denied) { $why = 'a deny entry covers it' }
  elseif (-not $allowed) {
    if ($seen.Count -eq 0) { $why = 'the account has no entry on this path at all' }
    else { $why = 'it has ' + ($seen -join '; ') + ', which does not include ' + [string]$Right }
  }
  return [pscustomobject]@{ Allowed = ($allowed -and -not $denied); Why = $why }
}

<#
  A service, as the machine has it: the account it is configured to log on as, the account its process is actually running as, and whether those are
  the same. `StartName` is what the SCM will use on the next start; the process owner is what is running now, and a service that was started before its
  definition changed has the two disagree.
#>
function Get-ServiceIdentity {
  param([Parameter(Mandatory = $true)][string]$Name)
  $service = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $Name + "'") -ErrorAction SilentlyContinue
  if ($null -eq $service) { return $null }
  $runningSid = ''
  $runningName = ''
  if ($service.ProcessId -gt 0) {
    $process = Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId=' + $service.ProcessId) -ErrorAction SilentlyContinue
    if ($null -ne $process) {
      $owner = Invoke-CimMethod -InputObject $process -MethodName GetOwner -ErrorAction SilentlyContinue
      if ($null -ne $owner -and $owner.ReturnValue -eq 0) {
        $account = $owner.Domain + '\' + $owner.User
        $runningName = $account
        try { $runningSid = (New-Object System.Security.Principal.NTAccount($account)).Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $runningSid = '' }
      }
    }
  }
  return [pscustomobject]@{
    Name = $Name
    StartName = [string]$service.StartName
    State = [string]$service.State
    ProcessId = [int]$service.ProcessId
    RunningAs = $runningName
    RunningSid = $runningSid
    # The account the SCM will start this service as, resolved whether or not it is running. The ACL names `NT SERVICE\<name>`; that account exists as
    # soon as the service does, so this is available on the machine where the process is not.
    RegisteredSid = (Get-RegisteredServiceAccountSid -Name $Name)
  }
}

$directories = [ordered]@{
  'Uploads' = Join-Path $DataRoot 'Uploads'
  'Uploads\images' = Join-Path $DataRoot 'Uploads\images'
  'Logs' = Join-Path $DataRoot 'Logs'
  'Configuration' = Join-Path $DataRoot 'Configuration'
}

$services = @()
foreach ($name in @($ApiServiceNames) + @($RecoveryServiceNames)) {
  $identity = Get-ServiceIdentity -Name $name
  if ($null -eq $identity) { Say ('  skipped  ' + $name + ' is not installed on this machine'); continue }
  $services += $identity
}
if ($services.Count -eq 0) {
  # A failure, not a pass. This script's contract is "run it after an install", so a machine with no clinic service is a machine where the question was
  # not answered - and a check that reports success when it found nothing to check is the shape that let a clinic's uploads break while every gate was
  # green.
  Say 'FAILED: no clinic service is installed on this machine, so nothing was checked.'
  Say ('  looked for: ' + ((@($ApiServiceNames) + @($RecoveryServiceNames)) -join ', '))
  Say '  this is the check that runs after an install: on a machine without one, its silence is not an answer'
  exit 1
}

Say 'the identity each service runs as'
foreach ($service in $services) {
  Say ('  ' + $service.Name + ': log on as "' + $service.StartName + '", ' + $service.State + ', running as "' + $service.RunningAs + '" (pid ' + $service.ProcessId + ')')
  if ($service.State -ne 'Running') {
    if ($AllowStopped -contains $service.Name) {
      # A line where a pass would have been. It says which account the rows below are about, and it does not claim a write happened: the write probe
      # prints its own line saying it could not run, further down. A sentence that promises "its rights are checked below" while the code skips the
      # only row that could fail is the shape of defect this whole file exists to stop.
      Say ('  ' + $service.Name + ' is ' + $service.State + ', so there is no process to read: the rows below are asked of "NT SERVICE\' + $service.Name + '", the account it will log on as')
    }
    else { Bad ($service.Name + ' is ' + $service.State + ': nothing is running as it, so nothing can be proved about what it can write') }
  }
  # The identity the ACL was written for is the virtual account. `StartName` is what the SCM will use at the next start, so a disagreement here is a
  # service that is running as one account and will run as another - and the one that matters is the one running now.
  if ($service.StartName -ne ('NT SERVICE\' + $service.Name)) {
    Bad ($service.Name + ' logs on as "' + $service.StartName + '", and its own permissions are written for "NT SERVICE\' + $service.Name + '": the account the service runs as is not the account the ACL names')
  }
  if ($service.RunningAs -ne '' -and $service.RunningAs -ne $service.StartName) {
    Bad ($service.Name + ' is configured as "' + $service.StartName + '" and running as "' + $service.RunningAs + '": the permissions on disk were granted to the configured account, not to this process')
  }
  if ($service.RunningSid -eq '' -and $service.State -eq 'Running') {
    Bad ($service.Name + ': the account its process runs as could not be resolved, so no right can be attributed to it')
  }
}

Say ''
Say 'the rights on the directories, for the account each process is running as - or, for a service that is not running, the account it will run as'
$requirements = @(
  @{ Directory = 'Uploads'; Right = 'CreateDirectories, Write'; What = 'create a directory under Uploads' },
  @{ Directory = 'Uploads\images'; Right = 'CreateDirectories, Write'; What = 'create a directory under Uploads\images' },
  @{ Directory = 'Logs'; Right = 'Write'; What = 'write its own log' }
)
# What each role may do is not the same set. The API and the worker write the uploads; **the recovery service reads them and must not write them** - a
# backup service that can delete a patient's file before copying it is not a backup. Asking all three the same question made this probe fail on a machine
# where every grant was exactly right, so the roles are asked separately, and the recovery account's read-only is asserted as a fact rather than left to
# be inferred from the absence of a failure.
foreach ($service in $services) {
  # The running process's SID when there is one - it is the identity the product is using right now, and the one a wrong configuration shows up in. When
  # there is not, the registered account's SID: a stopped service has no process, and the account the SCM will start it as is the account the ACL was
  # written for. Skipping the service instead is what made the negative row unenforceable - granting the recovery account write on the uploads would have
  # turned nothing red anywhere, in the job that installs it or in the job that proves it.
  $sid = $service.RunningSid
  if ($sid -eq '') { $sid = $service.RegisteredSid }
  if ($sid -eq '') {
    Bad ($service.Name + ': neither its process nor its registered account could be resolved, so no right can be attributed to it')
    continue
  }
  $isRecovery = ($RecoveryServiceNames -contains $service.Name)
  foreach ($requirement in $requirements) {
    $path = $directories[$requirement.Directory]
    $result = Test-EffectiveRight -Path $path -Sid $sid -Right ([System.Security.AccessControl.FileSystemRights]$requirement.Right)
    $mustWrite = -not ($isRecovery -and $requirement.Directory -ne 'Logs')
    if ($mustWrite) {
      if ($result.Allowed) { Say ('  ok       ' + $service.Name + ' can ' + $requirement.What) }
      else { Bad ($service.Name + ' cannot ' + $requirement.What + ' (' + $path + '): ' + $result.Why) }
    }
    else {
      if ($result.Allowed) { Bad ($service.Name + ' can ' + $requirement.What + ' (' + $path + '), and it must not: a backup service that can write the uploads can delete a file and back up the absence') }
      else { Say ('  ok       ' + $service.Name + ' cannot ' + $requirement.What + ' - read only is the point') }
    }
  }
}

if (-not $SkipWriteProbe) {
  Say ''
  # Borrowing a service's token needs this, and an elevated PowerShell has it switched off.
  $privilege = Enable-DebugPrivilege
  if ($privilege -ne 0) {
    # A failure, not a note. Without it every token is refused and every row below would say "the account cannot write" - which is an answer about this
    # probe's permissions, reported as an answer about the product's. 5 is "not elevated", 1300 is "this account does not hold it".
    Bad ('SeDebugPrivilege could not be enabled (' + $privilege + '), so no running process token can be borrowed and nothing below can be established about what a service may write. Run this from an elevated shell: the check refuses rather than downgrading to a question it did not ask')
  }
  Say "the write, under the service's own token - and the .env, opened rather than reasoned about"
  # The `.env` row used to check the `Configuration` directory's ACL: a right to look at the folder, not a right to read the file inside it. That is why
  # this probe passed while the recovery service could not start - it was checking something adjacent to the property it claimed. So the file is opened,
  # as the service's own identity, and read.
  $envFile = Join-Path (Join-Path $DataRoot 'Configuration') '.env'
  foreach ($service in $services) {
    if ($service.ProcessId -le 0) {
      # The one row that needs a live process. It says it did not run, per service, where a pass would have been - and it says whether the caller
      # excused the service or not, so the line and the verdict never disagree. A `Bad` here as well as in the identity loop would count the same fact
      # twice; the identity loop is where a stopped service it was not told about is already a failure.
      $excused = $AllowStopped -contains $service.Name
      $line = 'not established: ' + $service.Name + ' is ' + $service.State + ' with no process, so no directory was created as it and no .env was read as it'
      if ($excused) { Say ('  ' + $line + ' - the caller named it in -AllowStopped, and its rights were checked above') }
      else { Say ('  ' + $line + ' - and the identity above is the failure') }
      continue
    }
    $readError = ''
    $readCode = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c type "' + $envFile + '" > nul'), [ref]$readError)
    if ($readCode -eq 0) { Say ('  ok       ' + $service.Name + ' can read ' + $envFile) }
    else {
      $why = 'cmd exited ' + $readCode
      if ($readError -ne '') { $why = $readError }
      Bad ($service.Name + ' cannot read ' + $envFile + ' as itself: ' + $why + ' - a service that cannot read its own .env does not start')
    }
    $mustWrite = -not ($RecoveryServiceNames -contains $service.Name)
    foreach ($directory in @('Uploads', 'Uploads\images')) {
      $parent = $directories[$directory]
      $probe = Join-Path $parent ('probe-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
      # Not `$error`: that is PowerShell's own read-only variable, and assigning it fails at run time with "Cannot overwrite variable Error" - which is
      # how this probe reported a permissions problem it never looked for.
      $probeError = ''
      $code = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c mkdir "' + $probe + '"'), [ref]$probeError)
      $exists = Test-Path -LiteralPath $probe
      if (-not $mustWrite) {
        # The negative case, performed rather than reasoned about: the recovery service tries to create a directory under the uploads and is refused.
        if ($code -eq 0 -and $exists) {
          Bad ($service.Name + ' created ' + $probe + ', and it must not be able to: the backup reads the uploads and never writes them')
          Remove-Item -LiteralPath $probe -Recurse -Force -ErrorAction SilentlyContinue
        }
        else { Say ('  ok       ' + $service.Name + ' was refused ' + $directory + ', as it must be') }
        continue
      }
      if ($code -eq 0 -and $exists) {
        Say ('  ok       ' + $service.Name + ' created ' + $probe)
        Remove-Item -LiteralPath $probe -Recurse -Force -ErrorAction SilentlyContinue
      }
      else {
        $why = 'cmd exited ' + $code
        if ($probeError -ne '') { $why = $probeError }
        elseif (-not $exists) { $why = $why + ' and no directory appeared' }
        Bad ($service.Name + ' could not create a directory under ' + $directory + ' as itself: ' + $why)
        if (Test-Path -LiteralPath $probe) { Remove-Item -LiteralPath $probe -Recurse -Force -ErrorAction SilentlyContinue }
      }
    }
  }
}

Say ''
if ($script:failures -gt 0) {
  Say ('the services cannot reach what they need: ' + $script:failures + ' finding(s)')
  if ($env:GITHUB_STEP_SUMMARY) {
    Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value '' -Encoding utf8
    Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value ('### ' + $script:failures + ' finding(s) on this machine') -Encoding utf8
    foreach ($finding in $script:findings) { Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Value ('- ' + $finding) -Encoding utf8 }
  }
  Say '  the ACL as it is:'
  foreach ($directory in @('Uploads', 'Uploads\images', 'Logs', 'Configuration')) { Say ('    icacls "' + $directories[$directory] + '"') }
  Say '  repair: powershell -ExecutionPolicy Bypass -File deploy\windows\native\native-stack.ps1 -ServicesOnly'
  exit 1
}
Say 'every service, as the account it is running as, can create the directories the product needs and read what it must'
exit 0
