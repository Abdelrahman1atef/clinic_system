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

  **Every row says which mechanism established it**, and none of them borrows another's words: `by an effective access check` for what Windows will
  allow the account, `by a real mkdir under its own token` for a directory that exists and then is removed, `by a real read under its own token` for the
  `.env`. The distinction is not decoration. On 2026-12-23 this file printed `ok clinic-api can create a directory under Uploads` from a rule-by-rule
  walk of the ACL's text, on a machine where nothing had created anything - and the row was read, twice, as a write that had succeeded.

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
  # The third service that writes to `Logs`, and the one nothing asked about: Caddy behind WinSW, whose wrapper opens its own log file there before its
  # child exists. It writes nothing else, so it is asked about `Logs` and only `Logs` - and it was missing from this list while the gate was green.
  [string[]]$GatewayServiceNames = @('clinic-gateway'),
  [string[]]$RecoveryServiceNames = @('clinic-recovery'),
  # Services the caller has deliberately stopped. Their configured account and its rights are still checked - the rights rows are asked of the account
  # the SCM will start the service as - and only the write probe, which needs a live process to borrow a token from, cannot run. Naming one here says so
  # in the output; it does not make the service's rights unchecked.
  [string[]]$AllowStopped = @(),
  [switch]$SkipWriteProbe,
  # 079 (#905): the documents swap asks a question none of the rows above ask - can the recovery account rename the `Uploads` directory itself? A rename
  # is a delete of the old name and a create of the new one in the same directory, so it needs DELETE on `Uploads` **and** the create right on the data
  # root; the install grants the first and, until this probe said so, nobody had looked at the second. The rows are ordered so the record says which of
  # the two is missing rather than failing both at once: what Windows will allow on each object, then a real rename of a scratch directory in the data
  # root (the parent right alone), then the real rename of `Uploads`, put straight back.
  #
  # It reports and does not judge: these rows are printed with `probe` and a failing one does not exit non-zero. The restore that follows is what judges,
  # and a probe that aborted the run before it would take the evidence with it.
  [switch]$ProbeDocumentsSwap
)

$ErrorActionPreference = 'Stop'
# A workflow passes the list as one argument - `-AllowStopped 'clinic-api,clinic-worker,clinic-recovery'` - and PowerShell hands a `[string[]]` parameter
# that comma string as **one** element. It matched nothing, so a service the caller had deliberately stopped was reported as "nothing is running as it,
# so nothing can be proved" - a FAIL about the fixture's own input. Split here, where the caller cannot get it wrong.
$AllowStopped = @($AllowStopped | ForEach-Object { $_ -split ',' } | Where-Object { $_ -ne '' })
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
  Who this probe is, for a row that could not be performed: the caller's elevation, its integrity level, and whether `SeDebugPrivilege` is in its token.
  "Why could you not look" belongs on the same line as the row that did not run, not in a log somebody has to correlate afterwards.
#>
function Get-CallerNote {
  $elevated = 'not elevated'
  try {
    $principal = New-Object System.Security.Principal.WindowsPrincipal([System.Security.Principal.WindowsIdentity]::GetCurrent())
    if ($principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) { $elevated = 'elevated' }
  }
  catch { }
  $integrity = 'unknown'
  $privilege = 'unknown'
  try {
    $label = @(& whoami.exe /groups 2>$null) | Where-Object { $_ -match 'Mandatory Label' } | Select-Object -First 1
    if ($label) { $integrity = ($label.Trim() -split '\s{2,}')[-1].Trim() }
    $priv = @(& whoami.exe /priv 2>$null) | Where-Object { $_ -match 'SeDebugPrivilege' } | Select-Object -First 1
    if ($priv) { if ($priv -match 'Enabled') { $privilege = 'present and enabled' } else { $privilege = 'present, not enabled' } }
    else { $privilege = 'not in the token' }
  }
  catch { }
  return ('caller ' + $elevated + ', integrity ' + $integrity + ', SeDebugPrivilege ' + $privilege)
}

<#
  What Windows will apply to this path for this SID - asked of the access-check machinery, not read off the ACL's text.

  079 (the upload blocker, and the review of 2026-12-23). This used to walk `(Get-Acl $path).Access` and ask whether some rule named the SID and carried
  the bits. That is not an access check, and it was wrong in both directions: an allow that arrives through a group the account belongs to read as
  "cannot", and a deny naming such a group read as allowed. Worse, it is the row that printed "ok clinic-api can create a directory under Uploads" on a
  machine where nothing had created anything - the words of a write around the result of a string comparison. The defect this whole file exists to catch
  survived its own check because of those words.

  `GetEffectiveRightsFromAcl` computes the effective mask for a trustee: it expands the account's group membership, applies deny entries, and returns
  what the account may do. No process and no logon are involved, which is what makes it usable for a service that is not running - and on a machine
  where a service's process token cannot be opened.
#>
if (-not ('ClinicEffectiveRights' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ClinicEffectiveRights {
  [StructLayout(LayoutKind.Sequential)]
  public struct TRUSTEE {
    public IntPtr pMultipleTrustee;
    public int MultipleTrusteeOperation;
    public int TrusteeForm;
    public int TrusteeType;
    public IntPtr ptstrName;
  }

  // Every export is named with its own suffix and `ExactSpelling` is set, so there is no name-mangling left to guess at: `effcab47` asked for the
  // plain name and the runner answered "Unable to find an entry point named ..." before a single row was printed.
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
  public static extern uint GetNamedSecurityInfoW(string objectName, int objectType, uint securityInfo,
    out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr securityDescriptor);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
  public static extern bool ConvertStringSidToSidW(string stringSid, out IntPtr sid);
  // `GetEffectiveRightsFromAcl` is documented in authz.dll and has been shipped in advapi32.dll on some builds. Two declarations rather than one, tried
  // in order, because which library answers is a fact about the machine and not something this file should assert - and the row says which one did.
  [DllImport("authz.dll", SetLastError = true, ExactSpelling = true)]
  public static extern uint GetEffectiveRightsFromAclW(IntPtr pAcl, ref TRUSTEE pTrustee, out uint accessMask);
  [DllImport("advapi32.dll", EntryPoint = "GetEffectiveRightsFromAclW", SetLastError = true, ExactSpelling = true)]
  public static extern uint GetEffectiveRightsFromAclWAdvapi(IntPtr pAcl, ref TRUSTEE pTrustee, out uint accessMask);
  [DllImport("kernel32.dll", ExactSpelling = true)]
  public static extern IntPtr LocalFree(IntPtr handle);

  // 0 when the mask was computed, and `how` names the export that answered. Anything else is a failure, and the caller reports it as "not
  // established" rather than as "not allowed" - a check that could not run must never read as a verdict.
  public static uint Effective(string path, string sid, out uint mask, out string how) {
    mask = 0;
    how = "";
    const int SE_FILE_OBJECT = 1;
    const uint DACL_SECURITY_INFORMATION = 0x00000004;
    IntPtr owner, group, dacl, sacl, sd;
    try {
      uint rc = GetNamedSecurityInfoW(path, SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, out owner, out group, out dacl, out sacl, out sd);
      if (rc != 0) { how = "GetNamedSecurityInfoW refused the path (Win32 " + rc + ")"; return rc; }
      IntPtr sidPointer;
      if (!ConvertStringSidToSidW(sid, out sidPointer)) {
        LocalFree(sd);
        how = "ConvertStringSidToSidW refused the SID (Win32 " + Marshal.GetLastWin32Error() + ")";
        return (uint)Marshal.GetLastWin32Error();
      }
      try {
        // A null DACL grants everything; that is Windows' own rule, not an assumption of ours.
        if (dacl == IntPtr.Zero) { mask = 0x1F01FF; how = "a null DACL"; return 0; }
        TRUSTEE trustee = new TRUSTEE();
        trustee.TrusteeForm = 0;   // TRUSTEE_IS_SID
        trustee.TrusteeType = 0;   // TRUSTEE_IS_UNKNOWN
        trustee.ptstrName = sidPointer;
        try {
          uint rcAuthz = GetEffectiveRightsFromAclW(dacl, ref trustee, out mask);
          how = "GetEffectiveRightsFromAclW in authz.dll";
          return rcAuthz;
        }
        catch (EntryPointNotFoundException) {
          uint rcAdvapi = GetEffectiveRightsFromAclWAdvapi(dacl, ref trustee, out mask);
          how = "GetEffectiveRightsFromAclW in advapi32.dll";
          return rcAdvapi;
        }
      }
      finally { LocalFree(sidPointer); LocalFree(sd); }
    }
    catch (Exception error) {
      // A missing export or a library that will not load is a fact about this machine, and it is reported as one instead of ending the probe:
      // `effcab47` died here and printed no row at all.
      how = error.GetType().Name + ": " + error.Message;
      return 0xE0000001;
    }
  }
}
'@
}

<#
  The mask, as a yes/no for one right. `Established` is what keeps this honest: when the check itself cannot run, the answer is "nothing established",
  which is a different sentence from "not allowed" and must not be printed as one.
#>
function Test-EffectiveRight {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Sid,
    [Parameter(Mandatory = $true)][System.Security.AccessControl.FileSystemRights]$Right
  )
  if (-not (Test-Path -LiteralPath $Path)) { return [pscustomobject]@{ Allowed = $false; Established = $false; Why = 'the path is not there' } }
  $mask = [uint32]0
  $how = ''
  $rc = [ClinicEffectiveRights]::Effective($Path, $Sid, [ref]$mask, [ref]$how)
  if ($rc -ne 0) {
    return [pscustomobject]@{ Allowed = $false; Established = $false; Why = ('the effective access check could not run (' + $how + ')') }
  }
  $need = [uint32]$Right
  # A GENERIC_WRITE ace has not been mapped to the specific bits; FILE_GENERIC_WRITE includes FILE_ADD_SUBDIRECTORY and FILE_WRITE_DATA, so it satisfies
  # both of the rights this file asks for.
  $allowed = ((($mask -band $need) -eq $need) -or (($mask -band 0x40000000) -ne 0))
  $why = ''
  if (-not $allowed) {
    $why = ('its effective access mask is 0x' + $mask.ToString('X8') + ', which does not include ' + [string]$Right)
  }
  return [pscustomobject]@{ Allowed = $allowed; Established = $true; Mask = $mask; Why = $why }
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
  # The account the rights rows are about, as a reader should see it: the process's own account when it is running, and the account the SCM will start it
  # as when it is not. Every row prints it, so a row can never be read as being about an account the machine is not using.
  $rightsAs = $runningName
  if ($rightsAs -eq '') { $rightsAs = 'NT SERVICE\' + $Name }
  return [pscustomobject]@{
    Name = $Name
    StartName = [string]$service.StartName
    State = [string]$service.State
    ProcessId = [int]$service.ProcessId
    RunningAs = $runningName
    RunningSid = $runningSid
    RightsAs = $rightsAs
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
foreach ($name in @($ApiServiceNames) + @($GatewayServiceNames) + @($RecoveryServiceNames)) {
  $identity = Get-ServiceIdentity -Name $name
  if ($null -eq $identity) { Say ('  skipped  ' + $name + ' is not installed on this machine'); continue }
  $services += $identity
}
if ($services.Count -eq 0) {
  # A failure, not a pass. This script's contract is "run it after an install", so a machine with no clinic service is a machine where the question was
  # not answered - and a check that reports success when it found nothing to check is the shape that let a clinic's uploads break while every gate was
  # green.
  Say 'FAILED: no clinic service is installed on this machine, so nothing was checked.'
  Say ('  looked for: ' + ((@($ApiServiceNames) + @($GatewayServiceNames) + @($RecoveryServiceNames)) -join ', '))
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
Say 'the API''s two directories under Recovery: what the product reads, and what it asks the backup service to do'
# #956: these two were described by the recovery installer for months - it prints "read for NT SERVICE\clinic-api ... the status document" - and never
# granted, so on every native installation the API opened a status document, a backup index and a heartbeat it had no right to, and could not publish a
# restore or backup-now request at all. Nothing in any lane said so, because every other row here asks about Uploads, Logs and Configuration, and the
# recovery proof publishes its requests as the running account rather than as the API. These are asked the same way as the rows below - by effective
# access for the account the service runs as - and each names the marker a test holds.
#
# A missing directory is a note and not a failure: the recovery installer creates both unconditionally on any machine it runs on, so on an installation
# they are there, and on a scratch tree (the negative case builds one) they are not - a row that failed on the absence would turn that case's red into
# the wrong red.
$recoveryRoot = Join-Path $DataRoot 'Recovery'
$productPaths = @(
  @{ Directory = 'published'; Right = 'ReadData'; What = 'read what the backup service publishes - the status document, the backup index and the heartbeat'; Marker = 'published-read' },
  @{ Directory = 'requests'; Right = 'CreateFiles'; What = 'publish a backup or a restore request'; Marker = 'requests-write' }
)
foreach ($service in @($services | Where-Object { $ApiServiceNames -contains $_.Name })) {
  $sid = $service.RunningSid
  if ($sid -eq '') { $sid = $service.RegisteredSid }
  if ($sid -eq '') {
    Bad ($service.Name + ': neither its process nor its registered account could be resolved, so the two directories under Recovery cannot be asked about')
    continue
  }
  foreach ($product in $productPaths) {
    $path = Join-Path $recoveryRoot $product.Directory
    if (-not (Test-Path -LiteralPath $path)) {
      Say ('  note     ' + $path + ' is not there, so the row cannot be asked [row=' + $product.Marker + '-absent]')
      continue
    }
    $result = Test-EffectiveRight -Path $path -Sid $sid -Right ([System.Security.AccessControl.FileSystemRights]$product.Right)
    if (-not $result.Established) {
      Bad ($service.Name + ': nothing is established about whether it may ' + $product.What + ' (' + $path + '): ' + $result.Why + ' [row=' + $product.Marker + '-unknown]')
    }
    elseif ($result.Allowed) {
      Say ('  ok       ' + $service.Name + ' may ' + $product.What + ' (' + $path + ') - by an effective access check for ' + $service.RightsAs + ': the DACL grants it ' + $product.Right + ' through its own entry or its groups, and no deny takes it away [row=' + $product.Marker + ']')
    }
    else {
      Bad ($service.Name + ' may not ' + $product.What + ' (' + $path + '): ' + $result.Why + ' - the product would report the backup record as unreadable, and the restore button would publish nothing [row=' + $product.Marker + '-missing]')
    }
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
  $isGateway = ($GatewayServiceNames -contains $service.Name)
  foreach ($requirement in $requirements) {
    # The gateway writes its own log and nothing else: no uploads, no `.env` of the clinic's (it is given its own `clinic.env` in `Host\gateway`).
    if ($isGateway -and $requirement.Directory -ne 'Logs') { continue }
    $path = $directories[$requirement.Directory]
    $result = Test-EffectiveRight -Path $path -Sid $sid -Right ([System.Security.AccessControl.FileSystemRights]$requirement.Right)
    $mustWrite = -not ($isRecovery -and $requirement.Directory -ne 'Logs')
    # The words matter as much as the check. An ACL row that says "can create a directory" is read as a write, and was: the log of 2026-12-23 said
    # exactly that on a machine where nothing had created anything. So every row names the mechanism that established it, and this one says what it
    # checked - the effective access of the account - rather than what the account can do.
    if (-not $result.Established) {
      Bad ($service.Name + ': nothing is established about whether it may ' + $requirement.What + ' (' + $path + '): ' + $result.Why)
    }
    elseif ($mustWrite) {
      if ($result.Allowed) { Say ('  ok       ' + $service.Name + ' may ' + $requirement.What + ' (' + $path + ') - by an effective access check for ' + $service.RightsAs + ': the DACL grants it ' + $requirement.Right + ' through its own entry or its groups, and no deny takes it away') }
      else { Bad ($service.Name + ' may not ' + $requirement.What + ' (' + $path + '): ' + $result.Why) }
    }
    else {
      # The marker is the machine-readable half of this row: a test that greps the sentence breaks the day somebody improves the sentence, which is
      # exactly what happened when "can create" became "may create". The prose is for a person; the marker is the contract.
      $marker = ' [row=recovery-cannot-write-' + (($requirement.Directory -replace '\\', '-').ToLower()) + ']'
      if ($result.Allowed) { Bad ($service.Name + ' may ' + $requirement.What + ' (' + $path + '), and it must not: a backup service that can write the uploads can delete a file and back up the absence' + $marker) }
      else { Say ('  ok       ' + $service.Name + ' may not ' + $requirement.What + ' - read only is the point (by an effective access check)' + $marker) }
    }
  }
}

# The client the backup runs. Every row above asks about a directory the product writes to; this one asks whether the account the backup runs as can
# **execute the program it cannot back up without**, and until now nothing asked. The recovery service could not run `psql`, refused every backup with
# "psql is not on PATH", and passed every check here - because no check named the engine. The engine lives under `Host`, whose ACL the installation
# writes for the database account and the installing account, and the recovery installer adds this service to it.
$recoveryService = @($services | Where-Object { $RecoveryServiceNames -contains $_.Name }) | Select-Object -First 1
if ($null -ne $recoveryService) {
  $recoverySid = $recoveryService.RunningSid
  if ($recoverySid -eq '') { $recoverySid = $recoveryService.RegisteredSid }
  $psqlPath = Join-Path $DataRoot 'Host\pgsql\bin\psql.exe'
  if ($recoverySid -eq '') {
    Bad ($recoveryService.Name + ': neither its process nor its registered account could be resolved, so nothing is established about whether it can run ' + $psqlPath)
  }
  else {
    $run = Test-EffectiveRight -Path $psqlPath -Sid $recoverySid -Right ([System.Security.AccessControl.FileSystemRights]'ReadAndExecute')
    if (-not $run.Established) {
      Bad ($recoveryService.Name + ': nothing is established about whether it can run ' + $psqlPath + ': ' + $run.Why)
    }
    elseif ($run.Allowed) {
      Say ('  ok       ' + $recoveryService.Name + ' may run ' + $psqlPath + ' - by an effective access check for ' + $recoveryService.RightsAs + ': the DACL grants it ReadAndExecute through its own entry or its groups, and no deny takes it away [row=recovery-can-run-psql]')
    }
    else {
      # The row a clinic's machine would have failed on: a backup service that cannot run the client takes no backups, records `backup_failed`, and the
      # screen goes on saying the clinic is fine.
      Bad ($recoveryService.Name + ' may not run ' + $psqlPath + ': ' + $run.Why + ' - the backup would refuse with "the database client could not be run" and no dump would be taken [row=recovery-cannot-run-psql]')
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
    if ($GatewayServiceNames -contains $service.Name) {
      # Asked above, by the access check, which is the row that matters for it. Its `.env` is its own file and it writes no uploads, so the two rows
      # below would be questions about a file and a directory it never touches.
      Say ('  ok       ' + $service.Name + ': its one writable directory is Logs, and that row is above - the .env and the uploads are not its to use')
      continue
    }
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
    # A negative exit code is this probe's own failure to borrow a token; a non-negative one is `cmd`'s answer, which is a fact about the account.
    # The two must never be reported as each other: "the account may not write" and "I was not allowed to look" send a reader to different places, and
    # the second one is not a finding about the product at all.
    $readError = ''
    $readCode = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c type "' + $envFile + '" > nul'), [ref]$readError)
    if ($readCode -lt 0) {
      Say ('  note     ' + $service.Name + ': the token borrow was refused (' + $readError + '), so ' + $envFile + ' was not opened as it. The row above was established by the effective access check, not by a read. ' + (Get-CallerNote))
    }
    elseif ($readCode -eq 0) { Say ('  ok       ' + $service.Name + ' opened ' + $envFile + ' as itself - by a real read under its own token') }
    else {
      Bad ($service.Name + ' cannot read ' + $envFile + ' as itself: cmd exited ' + $readCode + ' - a service that cannot read its own .env does not start')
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
      if ($code -lt 0) {
        # The borrow itself was refused. The row above already answered the question by an effective access check, so this is a note naming the
        # mechanism that could not run and why - not a red, because nothing here says the account may not write.
        Say ('  note     ' + $service.Name + ': the token borrow was refused (' + $probeError + '), so no directory was created under ' + $directory + ' as it. The row above was established by the effective access check. ' + (Get-CallerNote))
        continue
      }
      if (-not $mustWrite) {
        # The negative case, performed rather than reasoned about: the recovery service tries to create a directory under the uploads and is refused.
        if ($code -eq 0 -and $exists) {
          Bad ($service.Name + ' created ' + $probe + ', and it must not be able to: the backup reads the uploads and never writes them')
          Remove-Item -LiteralPath $probe -Recurse -Force -ErrorAction SilentlyContinue
        }
        else { Say ('  ok       ' + $service.Name + ' was refused ' + $directory + ' - by a real mkdir under its own token, which is the proof this row wants') }
        continue
      }
      if ($code -eq 0 -and $exists) {
        Say ('  ok       ' + $service.Name + ' created ' + $probe + ' - by a real mkdir under its own token')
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

if ($ProbeDocumentsSwap) {
  $uploadsProbe = Join-Path $DataRoot 'Uploads'
  $recoveryServices = @($services | Where-Object { $RecoveryServiceNames -contains $_.Name })
  foreach ($service in $recoveryServices) {
    $probeSid = $service.RegisteredSid
    if ($probeSid -eq '') { $probeSid = $service.RunningSid }
    Say ''
    Say ('  probe    ' + $service.Name + ' renaming ' + $uploadsProbe + ': the two rights a rename needs, then the rename itself')
    if ($probeSid -eq '') {
      Say ('  probe    ' + $service.Name + ': its account could not be resolved, so none of the rows below could be asked')
      continue
    }
    $deleteOnUploads = Test-EffectiveRight -Path $uploadsProbe -Sid $probeSid -Right ([System.Security.AccessControl.FileSystemRights]::Delete)
    if ($deleteOnUploads.Allowed) { Say ('  probe ok ' + $service.RightsAs + ' holds DELETE on ' + $uploadsProbe + ' - by an effective access check') }
    else { Say ('  probe NO ' + $service.RightsAs + ' does not hold DELETE on ' + $uploadsProbe + ': ' + $deleteOnUploads.Why) }
    $createOnRoot = Test-EffectiveRight -Path $DataRoot -Sid $probeSid -Right ([System.Security.AccessControl.FileSystemRights]::CreateDirectories)
    if ($createOnRoot.Allowed) { Say ('  probe ok ' + $service.RightsAs + ' holds create in ' + $DataRoot + ' - by an effective access check') }
    else { Say ('  probe NO ' + $service.RightsAs + ' does not hold create in ' + $DataRoot + ', which the new name needs: ' + $createOnRoot.Why) }
    if ($service.ProcessId -le 0) {
      Say ('  probe    ' + $service.Name + ' is not running, so no token can be borrowed and the renames below were not attempted')
      continue
    }
    # The parent right on its own: a scratch directory made and renamed in the data root, as the service. Nothing about `Uploads` is involved, so a
    # failure here is the data root and only the data root.
    $stamp = [guid]::NewGuid().ToString('N').Substring(0, 8)
    $scratch = Join-Path $DataRoot ('probe-swap-' + $stamp)
    $scratchMoved = 'probe-swap-' + $stamp + '-moved'
    $probeError = ''
    $made = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c mkdir "' + $scratch + '"'), [ref]$probeError)
    if ($made -lt 0) {
      Say ('  probe    ' + $service.Name + ': the token borrow was refused (' + $probeError + '), so no rename was attempted as it. ' + (Get-CallerNote))
      continue
    }
    if ($made -ne 0 -or -not (Test-Path -LiteralPath $scratch)) {
      Say ('  probe NO ' + $service.Name + ' could not create ' + $scratch + ' as itself (cmd exited ' + $made + '): the data root refuses it a new name, so a rename there cannot work either')
    }
    else {
      $probeError = ''
      $renamed = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c ren "' + $scratch + '" "' + $scratchMoved + '"'), [ref]$probeError)
      if ($renamed -eq 0 -and (Test-Path -LiteralPath (Join-Path $DataRoot $scratchMoved))) {
        Say ('  probe ok ' + $service.Name + ' renamed a scratch directory inside ' + $DataRoot + ' as itself - the parent right is enough for that half')
      }
      else { Say ('  probe NO ' + $service.Name + ' could not rename a scratch directory inside ' + $DataRoot + ' as itself (cmd exited ' + $renamed + ') - the parent right is missing, and that alone fails the documents swap') }
      $null = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c rmdir /s /q "' + $scratch + '"'), [ref]$probeError)
      $null = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c rmdir /s /q "' + (Join-Path $DataRoot $scratchMoved) + '"'), [ref]$probeError)
    }
    # And the real thing, last: the rename the restore performs, put straight back. If it succeeds the swap's rename half is proved on this machine; if it
    # fails, the rows above say which right was missing.
    if (Test-Path -LiteralPath $uploadsProbe) {
      $aside = 'Uploads.probe-' + $stamp
      $probeError = ''
      $moved = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c ren "' + $uploadsProbe + '" "' + $aside + '"'), [ref]$probeError)
      if ($moved -eq 0 -and (Test-Path -LiteralPath (Join-Path $DataRoot $aside))) {
        Say ('  probe ok ' + $service.Name + ' renamed ' + $uploadsProbe + ' itself, as the restore does - by a real rename under its own token')
        $back = [ClinicTokenRunner]::RunAs($service.ProcessId, ('/c ren "' + (Join-Path $DataRoot $aside) + '" "Uploads"'), [ref]$probeError)
        if ($back -eq 0 -and (Test-Path -LiteralPath $uploadsProbe)) { Say ('  probe ok ... and put it back') }
        else { Say ('  probe NO the probe renamed ' + $uploadsProbe + ' to ' + $aside + ' and could not put it back (cmd exited ' + $back + '): rename it back by hand before anything else touches this clinic') }
      }
      else { Say ('  probe NO ' + $service.Name + ' could not rename ' + $uploadsProbe + ' as itself (cmd exited ' + $moved + '): the restore''s documents swap cannot work on this machine, and the rows above say which right is missing') }
    }
  }
}

# 079 (#1034): the one right in this file that is not a file or a folder. The restore runs inside the recovery service and stops the clinic's three
# services before it renames the database and starts them again - and that right lives on the **service object's own security descriptor**, which no
# `icacls` row above can see. The first Windows run of the restore proof found it missing the hard way: `sc query` answered and `sc stop` was refused at
# OpenService with "Access is denied", so every restore refused with writers-running. It is asked here because this script is what an operator runs after
# an install and after `-ServicesOnly`, and `-ServicesOnly` reinstalls the services - a fresh object carries the default descriptor, which silently
# removes the grant.
#
# The file is looked for before it is loaded (#1042): in a tree without it, loading it stopped this script here, with every finding above collected and
# no summary printed.
$serviceControl = Join-Path $PSScriptRoot '..\recovery\service-control.ps1'
$fenceNames = @()
if (-not (Test-Path -LiteralPath $serviceControl)) {
  Bad ('whether the recovery service may stop and start the clinic could not be checked: ' + $serviceControl + ' is not there, so these scripts are older than that check or incomplete. Run this from the tree the installation came from')
}
else {
  . $serviceControl
  $fenceNames = $RecoveryServiceNames
}
foreach ($recovery in $fenceNames) {
  $fenceAccount = 'NT SERVICE\' + $recovery
  foreach ($name in (@($ApiServiceNames) + @($GatewayServiceNames))) {
    $fenceMask = -1
    try { $fenceMask = Get-ServiceControlMask -Name $name -Account $fenceAccount }
    catch {
      Bad ($fenceAccount + ' to have the right to stop and start ' + $name + ' could not be checked: the descriptor could not be read (' + $_.Exception.Message + ')')
      continue
    }
    # 0x34 is the expectation, written here rather than read from the grant's constant: a check that takes its expected value from the thing it
    # checks agrees with a wrong value. SERVICE_QUERY_STATUS 0x0004 | SERVICE_START 0x0010 | SERVICE_STOP 0x0020.
    if ($fenceMask -eq 0x34) {
      Say ('  ok ' + $fenceAccount + ' may query, stop and start ' + $name + ' - by the service object''s own security descriptor (' + (Format-ServiceRights $fenceMask) + ')')
    }
    else {
      Bad ($fenceAccount + ' may not stop and start ' + $name + ' - its descriptor grants ' + (Format-ServiceRights $fenceMask) + ', and every restore will refuse with writers-running. native-stack.ps1 grants it; run it again, with -ServicesOnly if the services were reinstalled')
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
Say 'every service may reach what the product needs, and every row above names the mechanism that established it: an effective access check, or a real write under the service''s own token'
exit 0
