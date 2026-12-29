#Requires -Version 5.1
<#
.SYNOPSIS
  The cases for the one definition of the shared directories' permissions.

.DESCRIPTION
  079 (the upload blocker of 2026-12-23). Three scripts wrote the ACLs on `Uploads`, `Logs` and `Configuration`, each with its own list, and each write
  replaced the whole set. Two defects came out of that, and both are held here:

    1. **A script that writes the set without naming an account takes that account's access away.** The recovery installer replaced `Uploads` with
       Administrators, SYSTEM, itself and the installing person - and `clinic-api` could no longer create a directory, which is `EPERM` on the first
       photo upload and on nothing else. So every set for a shared directory is checked here for the accounts that have to survive it, not for the
       accounts its own caller cares about.
    2. **`(OI)R` inherits to files and not to containers.** The recovery account's read on `Uploads` was `(OI)R`, and the API creates a container under
       `Uploads` on every upload, so nothing inside one was readable by the backup. The case that holds this is the one that would have caught a
       backup quietly omitting every patient photo.

  The rest is about the writers rather than the sets: the recovery installer and native-stack must reach the definition instead of composing one, and
  `-ServicesOnly` must be the repair path that applies it without re-running an installation.

  The sets are strings and the scripts are read as text, so most of this needs no Windows. The cases for a grant that never ran (#606) do: they run the
  shipped functions in Windows PowerShell against a temporary directory. No administrator is needed. Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

. (Join-Path $RepoRoot 'deploy\windows\native\instance-acl.ps1')
# The file itself, for the cases that hold a property of the source rather than of a returned value - read once, here, because a case near the top and a
# case near the bottom both need it.
$sharedText = [System.IO.File]::ReadAllText((Join-Path $RepoRoot 'deploy\windows\native\instance-acl.ps1'))

# Three different principals, and three different SIDs. `$gatewaySid` was the same literal as `$apiSid` for one commit, which made two accounts one account:
# the case that demands the gateway has nothing on `Uploads` was then asking about the principal the case above demands modify for, so it could never pass -
# and a fixture that makes a test impossible hides the difference the day someone needs it. The three are kept apart here, deliberately.
$apiSid = '*S-1-5-80-1111111111-2222222222-3333333333-4444444444-5555555555'
$recoverySid = '*S-1-5-80-6666666666-7777777777-8888888888-9999999999-1010101010'
$gatewaySid = '*S-1-5-80-1212121212-1313131313-1414141414-1515151515-1616161616'
$installer = 'CLINIC\installer'

function HasGrant {
  param([string[]]$Grant, [string]$Entry)
  return ($Grant -contains $Entry)
}

Say 'every shared directory names the administrators and the system'
foreach ($directory in @('Uploads', 'Logs', 'Configuration')) {
  $grant = Get-InstanceAclGrants -Directory $directory -ApiAccounts @($apiSid) -RecoveryAccounts @($recoverySid) -InstallerAccount $installer
  Check ($directory + ': Administrators have full control') (HasGrant $grant ('*S-1-5-32-544:(OI)(CI)F')) ($grant -join ' | ')
  Check ($directory + ': SYSTEM has full control') (HasGrant $grant ('*S-1-5-18:(OI)(CI)F')) ($grant -join ' | ')
  Check ($directory + ': the installing account keeps full control') (HasGrant $grant ($installer + ':(OI)(CI)F')) ($grant -join ' | ')
}

Say 'Uploads: the API writes, the backup reads, and both survive either writer'
$uploads = Get-InstanceAclGrants -Directory 'Uploads' -ApiAccounts @($apiSid) -RecoveryAccounts @($recoverySid) -InstallerAccount $installer
Check 'the API has modify' (HasGrant $uploads ($apiSid + ':(OI)(CI)M')) ($uploads -join ' | ')
Check "the API's modify inherits to containers and files" (HasGrant $uploads ($apiSid + ':(OI)(CI)M')) 'the API needs to create a directory under Uploads'
# The defect: `(OI)R` gives the files a new subdirectory holds nothing, because OI inherits to files only - and every upload creates a subdirectory.
Check 'the recovery account reads through containers, not only files' (HasGrant $uploads ($recoverySid + ':(OI)(CI)R')) ('the recovery grant is: ' + (($uploads | Where-Object { $_ -like ($recoverySid + '*') }) -join ', '))
Check 'and it is not given write' (-not (HasGrant $uploads ($recoverySid + ':(OI)(CI)M'))) 'a backup service that can write the uploads can delete a file and back up the absence'

Say 'Logs: the API writes its own log, the recovery service appends'
$logs = Get-InstanceAclGrants -Directory 'Logs' -ApiAccounts @($apiSid) -RecoveryAccounts @($recoverySid) -InstallerAccount $installer
Check 'the API has modify' (HasGrant $logs ($apiSid + ':(OI)(CI)M')) ($logs -join ' | ')
Check 'the recovery service has modify' (HasGrant $logs ($recoverySid + ':(OI)(CI)M')) ($logs -join ' | ')

# The gateway: Caddy behind WinSW, writing nothing but its own wrapper log. It was in no set at all, and the gate that was supposed to catch a service
# with no access never asked about it - so it started on the install, when its wrapper had nothing to open, and failed on the first restart after.
Say 'Logs: the gateway opens its own wrapper log there, and writes nowhere else'
$logsWithGateway = Get-InstanceAclGrants -Directory 'Logs' -ApiAccounts @($apiSid) -RecoveryAccounts @($recoverySid) -GatewayAccounts @($gatewaySid) -InstallerAccount $installer
Check 'the gateway has modify on Logs' (HasGrant $logsWithGateway ($gatewaySid + ':(OI)(CI)M')) ($logsWithGateway -join ' | ')
# Modify rather than append: the wrapper creates the file itself, before its child exists.
# The requirement, not the string. `assert-service-access.ps1` asks `Logs` for `Write`, and in the file-system bits that is `FILE_WRITE_DATA` (0x2) -
# the right to create a file. `AppendData` (0x4) is a different bit: it lets the account add to a file that is already there and cannot create the one the
# wrapper opens first. So the set's own right letters are mapped to bits and asked the same question the probe asks.
function Get-GrantMask {
  param([string[]]$Grant, [string]$Sid)
  $bits = @{ 'F' = 0x1F01FF; 'M' = 0x1301BF; 'W' = 0x120116; 'R' = 0x120089; 'AD' = 0x4; 'WD' = 0x2 }
  $mask = 0
  foreach ($entry in $Grant) {
    if (-not $entry.StartsWith($Sid + ':')) { continue }
    $rights = $entry.Substring(($Sid + ':').Length)
    foreach ($letter in @('F', 'M', 'W', 'AD', 'WD', 'R')) {
      if ($rights -match ('(?<![A-Z])' + [regex]::Escape($letter) + '(?![A-Z])')) { $mask = $mask -bor $bits[$letter] }
    }
  }
  return $mask
}
$writeBit = 0x2
$gatewayMask = Get-GrantMask -Grant $logsWithGateway -Sid $gatewaySid
Check 'the gateway can create the file its wrapper opens first' (($gatewayMask -band $writeBit) -eq $writeBit) ('the set gives it 0x' + $gatewayMask.ToString('X'))
# And the case can fail: an append-only grant is the shape this row exists to refuse, and it is refused by the same predicate.
$appendOnly = Get-GrantMask -Grant @($gatewaySid + ':(OI)(CI)AD') -Sid $gatewaySid
Check 'and an append-only grant would not pass it' (($appendOnly -band $writeBit) -eq 0) ('append-only reads as 0x' + $appendOnly.ToString('X') + ', which must not contain 0x2')
$uploadsWithGateway = Get-InstanceAclGrants -Directory 'Uploads' -ApiAccounts @($apiSid) -RecoveryAccounts @($recoverySid) -GatewayAccounts @($gatewaySid) -InstallerAccount $installer
Check 'and nothing on the uploads, which it never writes' (-not (HasGrant $uploadsWithGateway ($gatewaySid + ':(OI)(CI)M')) -and -not (HasGrant $uploadsWithGateway ($gatewaySid + ':(OI)(CI)R'))) ($uploadsWithGateway -join ' | ')

Say 'Configuration: read for the services, write for nobody but the installer and the system'
$configuration = Get-InstanceAclGrants -Directory 'Configuration' -ApiAccounts @($apiSid) -RecoveryAccounts @($recoverySid) -InstallerAccount $installer
Check 'the API can read the .env' (HasGrant $configuration ($apiSid + ':(OI)(CI)R')) ($configuration -join ' | ')
Check 'the recovery service can read the .env' (HasGrant $configuration ($recoverySid + ':(OI)(CI)R')) ($configuration -join ' | ')
Check 'the API cannot write it' (-not (HasGrant $configuration ($apiSid + ':(OI)(CI)M'))) ($configuration -join ' | ')

Say 'the .env: a file with its own entries, so the folder grant does not reach it'
# Inheritance removed from the file means a grant on `Configuration` beside it does nothing. The recovery service said exactly that the moment it stopped
# running as LocalSystem: "the installation's .env is not readable ... this is not an installation".
$envFile = Get-InstanceAclGrants -Directory 'EnvFile' -ApiAccounts @($apiSid) -RecoveryAccounts @($recoverySid) -InstallerAccount $installer
Check 'the API can read the .env' (HasGrant $envFile ($apiSid + ':R')) ($envFile -join ' | ')
Check 'the recovery service can read it too' (HasGrant $envFile ($recoverySid + ':R')) ($envFile -join ' | ')
Check 'and neither of them can write it' (-not (HasGrant $envFile ($apiSid + ':M')) -and -not (HasGrant $envFile ($recoverySid + ':M'))) ($envFile -join ' | ')
Check 'the installer and the system keep full control' ((HasGrant $envFile ('*S-1-5-32-544:F')) -and (HasGrant $envFile ('*S-1-5-18:F'))) ($envFile -join ' | ')
# And the repair path applies it to the file, not only to the folder beside it - a folder grant reaches nothing inside a file that has its own entries.
Check 'the repair path writes the .env entries' ($sharedText -match "-Directory 'EnvFile'") 'Repair-ServicePermissions grants the folder and not the file'

Say 'an account that is not passed is not invented'
$bare = Get-InstanceAclGrants -Directory 'Uploads' -InstallerAccount $installer
Check 'no API account, no API grant' (-not (@($bare | Where-Object { $_ -like '*S-1-5-80*' }).Count -gt 0)) ($bare -join ' | ')

Say 'the accounts are read off the machine, not taken on trust'
# The repair path must resolve the service accounts itself: a caller that could pass them is a caller that can forget one, which is this whole defect.
$absent = Get-RegisteredServiceSid -Name 'kelancare-no-such-service'
Check 'a service that is not registered resolves to nothing rather than throwing' ($absent -eq '') ('it answered ' + $absent)
$refused = $false
$message = ''
try { Repair-ServicePermissions -DataRoot '/tmp' -ApiServiceNames @('kelancare-no-such-service') -RequireApi | Out-Null } catch { $refused = $true; $message = $_.Exception.Message }
Check 'and the repair path refuses to write a set without the API' $refused 'it wrote a set that omits the account the API runs as'
Check 'and says which service it could not find' ($message -match 'kelancare-no-such-service') ('it said: ' + $message)

Say 'a set is complete, which takes removing what is not in it'
# `/inheritance:r` removes what was inherited and `/grant:r` replaces only the principals it names, so neither of them takes away an explicit grant for
# somebody else. "And nobody else" is the property this function exists for, and it is a second command.
# The invocation, not the word: the comment above the function names `/remove:g` too, and a case that a comment satisfies is the defect it was written
# against. This is the command line the removal is built from.
Check 'an explicit grant for a principal outside the set is removed' ($sharedText -match '\$acl\.RemoveAccessRule\(\$rule\)') 'the set is applied on top of whatever was granted explicitly before it, and not with icacls - it will not resolve an account that no longer exists'
Check 'and a deny is left alone' ($sharedText -match "AccessControlType -eq 'Deny'") "removing a deny widens access, which is not this function's decision to make"

Say 'the writers reach the definition instead of composing one'
# These are text matches on the scripts, and a comment naming the function satisfies them. They are worth having only because the cases above run the
# function itself: if the runner cases are ever removed, these prove nothing at all and must go with them.

$nativeStack = [System.IO.File]::ReadAllText((Join-Path $RepoRoot 'deploy\windows\native\native-stack.ps1'))
$recovery = [System.IO.File]::ReadAllText((Join-Path $RepoRoot 'deploy\windows\recovery\install-recovery-service.ps1'))
Check 'native-stack loads the shared definition' ($nativeStack -match "instance-acl\.ps1") 'it does not dot-source instance-acl.ps1'
Check 'the recovery installer loads it too' ($recovery -match "instance-acl\.ps1") 'it does not dot-source instance-acl.ps1'
Check "native-stack's step 8 applies the shared set" ($nativeStack -match 'Repair-ServicePermissions') 'step 8 does not call Repair-ServicePermissions'
Check "and so does the recovery installer's step 4" ($recovery -match 'Repair-ServicePermissions') 'step 4 does not call Repair-ServicePermissions'
# And the gate asks the machine about all three services that write to `Logs`. It asked about two of them, so a missing grant on the third was green.
$probe = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'assert-service-access.ps1') -Raw
Check "the probe's default list names the gateway" ($probe -match '\[string\[\]\]\$GatewayServiceNames = @\(''clinic-gateway''\)') 'assert-service-access.ps1 does not ask about clinic-gateway'
# The invocation, not the word: `GatewayAccounts` appears in the parameter declarations too, so a case that matches it stays green while the repair
# stops passing the gateway to the set - which is the regression it is for.
# `\s+-Path` and not the bare name: the function's own definition matches the bare name, and it carries no `-GatewayAccounts` - so the case threw with
# `function Set-InstanceDirectoryAcl {` printed as the offending call, which is a missing argument that is not missing.
$setCalls = @([regex]::Matches($sharedText, 'Set-InstanceDirectoryAcl\s+-Path[^\r\n]*'))
$withoutGateway = @($setCalls | Where-Object { $_.Value -notmatch '-GatewayAccounts \$gateway' })
Check 'the repair finds the calls it writes the set with' ($setCalls.Count -ge 3) ('found ' + $setCalls.Count + ' call(s)')
Check 'and passes the gateway account to every one of them' ($withoutGateway.Count -eq 0) (($withoutGateway | ForEach-Object { $_.Value.Trim() }) -join ' / ')
# The exact defect: a second, local list for these three directories. `Set-DirectoryAcl` stays in both files for the directories that belong to one
# script only - the recovery service's own, and the secrets - so the case names the paths rather than the function.
foreach ($path in @('uploadsDir', 'logsDir', 'configurationDir')) {
  Check ('the recovery installer writes no ' + $path + ' set of its own') (-not ($recovery -match ('Set-DirectoryAcl -Path \$' + $path))) ('it still calls Set-DirectoryAcl on $' + $path)
}

Say 'the services log on as the accounts their permissions name'
# The clinic's services were defined for the virtual accounts and ran as LocalSystem, so every ACL written for them named an account nothing ran as.
# WinSW applies `<serviceaccount>` at install; a virtual account needs `allowservicelogon`, and an empty `<password>` element is what a service defined
# for a password account looks like - which is how the definition was read.
$definitions = @(
  @{ Name = 'native-stack.ps1, the API and the worker'; Text = $nativeStack },
  @{ Name = 'native-stack.ps1, the gateway'; Text = $nativeStack },
  @{ Name = 'install-recovery-service.ps1'; Text = $recovery }
)
foreach ($definition in $definitions) {
  Check ($definition.Name + ' grants the virtual account a logon right') ($definition.Text -match '<allowservicelogon>true</allowservicelogon>') 'a virtual account cannot log on as a service without it'
}
Check 'no service definition carries an empty password element' (-not ($nativeStack -match '<password></password>') -and -not ($recovery -match '<password></password>')) 'an empty <password> is a password account with no password, not a virtual account'
# The definition alone was not enough: on the clean machine `clinic-api` was written as `NT SERVICE\clinic-api` and installed as `LocalSystem`. So the
# account is set through the service control manager's own tool and then read back - and the read-back is what fails the step.
Check 'every service has its account set, not only described' (([regex]::Matches($nativeStack, 'Set-ServiceLogonAccount')).Count -ge 2 -and ([regex]::Matches($recovery, 'Set-ServiceLogonAccount')).Count -ge 1) 'the installation never sets the account, and WinSW does not apply <serviceaccount>'
# Through `Win32_Service.Change`, not `sc.exe config`: PowerShell 5.1 drops an empty-string argument when it builds a native command line, so the NULL
# password a virtual account needs never reached the SCM. And the setter still asserts what the SCM holds afterwards.
Check 'the setter changes the account through the SCM itself' (([regex]::Matches($sharedText, 'Win32_Service')).Count -ge 1 -and ([regex]::Matches($sharedText, "MethodName Change")).Count -ge 1) 'the account is changed through a command line, which is where the empty password went missing'
Check 'and it still asserts what the SCM holds afterwards' (([regex]::Matches($sharedText, 'Assert-ServiceLogonAccount -Name \$Name')).Count -ge 1) 'the account is written without asking the service control manager whether it took'

Say 'the repair path runs alone'
Check 'native-stack has -ServicesOnly' ($nativeStack -match '\[switch\]\$ServicesOnly') 'there is no way to re-apply the permissions without re-running the installation'
Check 'and it stops before the tree is touched' ($nativeStack -match '(?s)if \(\$ServicesOnly\) \{.*?exit 0.*?Head 1 ') '-ServicesOnly does not return before step 1'
Check 'step 1 names the services when they already exist' ($nativeStack -match '(?s)step 1.*?Get-RegisteredServiceSid|Get-RegisteredServiceSid.*?\$sharedApi') 'a re-run still replaces Uploads with the installing account alone'

$shared = [System.IO.File]::ReadAllText((Join-Path $RepoRoot 'deploy\windows\native\instance-acl.ps1'))
Check 'the repair path creates the images directory' ($shared -match "Join-Path \(Join-Path \`$DataRoot 'Uploads'\) 'images'") 'nothing creates Uploads\images at install time'
Check 'and gives it the shared set rather than leaving it to inherit' ($shared -match "Set-InstanceDirectoryAcl -Path \`$imagesDir") 'the images directory inherits, which is what was wrong'

Say 'the account is set before the service starts, and read back from the process'
# A process keeps the token it started with. A service configured **after** it started runs as the account it was started as, and a row that prints the
# configuration while the process runs as something else is the defect this file exists to catch - the gateway was that shape: started, then set, then
# reported as the account it had just been set to, while it ran as SYSTEM and the `Logs` grant written for the virtual account was satisfied by an account
# that never opens the file.
$gatewaySet = $nativeStack.IndexOf("Set-ServiceLogonAccount -Name `$GatewayServiceName")
$gatewayStart = $nativeStack.IndexOf("'start', `$GatewayServiceName")
Check 'the gateway is set before it is started' ($gatewaySet -gt -1 -and $gatewayStart -gt -1 -and $gatewaySet -lt $gatewayStart) ('the set is at ' + $gatewaySet + ' and the start at ' + $gatewayStart + ': the process would keep the token it started with')
$loopSet = $nativeStack.IndexOf("Set-ServiceLogonAccount -Name `$service.Name")
$loopStart = $nativeStack.IndexOf("'start', `$service.Name")
Check 'the API and the worker are set before they are started' ($loopSet -gt -1 -and $loopStart -gt -1 -and $loopSet -lt $loopStart) ('the set is at ' + $loopSet + ' and the start at ' + $loopStart)
# **No function is called before it is defined.** PowerShell defines a function when the `function` statement executes, so a call above the definition
# throws - and with `$ErrorActionPreference = 'Stop'` that is an install that dies at the step. `Get-RunningAccount` was written that way: defined 160 lines
# below its first call, in a file where every other function is at the top. The order is the property, so it is checked for every function in the file
# rather than for that one.
$lines = $nativeStack -split "`n"
$definedAt = @{}
for ($i = 0; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -match '^\s*function\s+([A-Za-z0-9_-]+)') { $definedAt[$Matches[1]] = $i }
}
$early = @()
foreach ($name in $definedAt.Keys) {
  for ($i = 0; $i -lt $definedAt[$name]; $i++) {
    if ($lines[$i] -match ('(?<![A-Za-z0-9_-])' + [regex]::Escape($name) + '\s')) { $early += ($name + ' called at line ' + ($i + 1) + ', defined at ' + ($definedAt[$name] + 1)); break }
  }
}
Check 'no function is called before it is defined' ($early.Count -eq 0) ('called before defined: ' + ($early -join '; '))
$runningCalls = [regex]::Matches($nativeStack, 'Test-RunningAccount -Name').Count
# The helper moved to `deploy\windows\setup\service-account.ps1` in #1070, so that the update apply can hold a started service to the same account:
# the case is that native-stack reaches the definition rather than carrying its own, and that both of its starts read the account back.
$accountFile = [System.IO.File]::ReadAllText((Join-Path $RepoRoot 'deploy\windows\setup\service-account.ps1'))
Check 'the account read-back is one definition, shared with the update apply' (($accountFile -match 'function Get-RunningAccount') -and ($accountFile -match 'function Test-RunningAccount') -and ($nativeStack -match "\. \(Join-Path \`$PSScriptRoot '\.\.\\setup\\service-account\.ps1'\)") -and -not ($nativeStack -match 'function Get-RunningAccount')) ('the shared file defines it: ' + ($accountFile -match 'function Get-RunningAccount') + '; native-stack loads it: ' + ($nativeStack -match 'service-account\.ps1') + '; native-stack still defines its own: ' + ($nativeStack -match 'function Get-RunningAccount'))
Check 'and every start is followed by reading the account off the process' ($runningCalls -ge 2) ('calls: ' + $runningCalls + ' - the gateway and the loop are the two starts, and the account must come from the process rather than from the configuration')

Say 'the repair grants the account the backup runs the engine it runs it with'
# The invocation, not the word: `icacls.exe $engineDir '/grant' (<sid> + ':(OI)(CI)RX')` is the call, and a case that matched the path alone would pass on a
# comment that names it. `/grant` and not `/grant:r`: `Host` also carries the database account's rights on the engine, and a rewrite here would take them.
Check 'the repair adds read and run on the engine directory' ($shared -match "icacls\.exe \`$engineDir '/grant'") 'the account the backup runs as cannot execute psql, so no backup is taken'
Check 'adds it rather than replacing the set on Host' (-not ($shared -match "icacls\.exe \`$engineDir '/grant:r'")) 'Host carries the database account''s rights on the engine, and a rewrite would take them away'
Check 'and says so in the account it reports' ($shared -match "read and run for the account the backup runs as") 'the repair log does not say what it granted'

Say 'a grant whose command never started is not reported as written'
# #606. The four calls to `icacls` relax the error preference, so a command that cannot start does not stop the script by itself: the exit code is all that
# stands between that and "granted". Whatever ran before may have left a 0 in `$LASTEXITCODE`, and an earlier call in the same function may have left one
# in `$code`. So each site is driven with a 0 already in place and an `icacls.exe` that cannot be found.
#
# **In a process of its own, with no `catch` above the call.** A `catch` anywhere up the stack turns the missing command into an exception and hides the
# defect: written that way, these cases passed on the code they exist to fail. The command is taken away rather than faked - `PATH` is emptied, so
# `& icacls.exe` raises the real CommandNotFoundException - and a stand-in answers only the calls that come before it.
$aclWork = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-acl-code-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path (Join-Path $aclWork 'Host'), (Join-Path $aclWork 'plain'), (Join-Path $aclWork 'extra') -Force
$aclChild = Join-Path $aclWork 'child.ps1'
@'
param([string]$RepoRoot, [string]$Work, [string]$Case)
. (Join-Path $RepoRoot 'deploy\windows\native\instance-acl.ps1')
. (Join-Path $RepoRoot 'deploy\windows\setup\recovery-code-acl.ps1')
$ErrorActionPreference = 'Continue'
$plain = Join-Path $Work 'plain'
$extra = Join-Path $Work 'extra'
# Answers one call with the code it is given, then is gone.
function Set-StandIn {
  param([int]$Code)
  $global:standInCode = $Code
  Set-Item -Path 'function:global:icacls.exe' -Value { & $env:ComSpec /c ('exit ' + $global:standInCode); Write-Host 'ANSWERED'; Remove-Item -Path 'function:icacls.exe' }
}
& $env:ComSpec /c 'exit 0'
$env:PATH = ''
switch ($Case) {
  # A real `icacls` on a directory the test user owns: the set is written, read back, and reported. The control for every refusal below.
  # The control grants to the account running it, which is the one principal the set can be asked about on any machine: the set keeps it, so a grant
  # that was written comes back with that account in it. An outsider could not serve here - the removal is designed to strip it, so the control and the
  # outsider case would be asserting opposite things about the same principal.
  'written'       { $env:PATH = (Join-Path $env:SystemRoot 'system32'); $said = Set-InstanceDirectoryAcl -Path $plain -Directory 'Uploads' -InstallerAccount $env:USERNAME }
  # #741: an `icacls` that exits 0 and writes nothing at all. The exit code says the set was written; the directory says it was not, and the directory is
  # the one that is asked now. Run before 'written' because it must see a directory no set has been written on yet.
  'silent'        { Set-StandIn 0; $said = Set-InstanceDirectoryAcl -Path $plain -Directory 'Uploads' }
  'refused'       { Set-StandIn 5; $said = Set-InstanceDirectoryAcl -Path $plain -Directory 'Uploads' }
  'removal'       { $said = Set-InstanceDirectoryAcl -Path $extra -Directory 'Uploads' }
  # The guarantee this holds: a write that exits 0 and wrote nothing is not reported as done. It needs a directory that cannot already be in the state
  # the set asks for - an inherited ACL under a runner's profile can be, which is why this one is emptied first - and then a stand-in that answers the
  # grant with 0 and changes nothing.
  'set'           {
    $dir = Join-Path $Work 'set'
    $null = New-Item -ItemType Directory -Path $dir -Force
    $bare = Get-Acl -LiteralPath $dir
    foreach ($rule in @($bare.Access)) { $bare.RemoveAccessRuleAll($rule) | Out-Null }
    $bare.SetAccessRuleProtection($true, $false)
    Set-Acl -LiteralPath $dir -AclObject $bare
    Set-StandIn 0
    $said = Set-InstanceDirectoryAcl -Path $dir -Directory 'Uploads'
  }
  # #741: the state every machine that reinstalled its services is in - an explicit grant for an `S-1-5-80-*` account that no longer exists. `icacls`
  # will not resolve it and answers "Successfully processed 0 files", so the removal has to be the ACL's own. The SID is the same literal the parent
  # asserts against.
  'orphan'        {
    $env:PATH = (Join-Path $env:SystemRoot 'system32')
    $dir = Join-Path $Work 'orphan'
    $null = New-Item -ItemType Directory -Path $dir -Force
    $orphanSid = New-Object System.Security.Principal.SecurityIdentifier('S-1-5-80-1234567890-2345678901-3456789012-4567890123-567890123')
    $acl = Get-Acl -LiteralPath $dir
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($orphanSid, 'Modify', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
    Set-Acl -LiteralPath $dir -AclObject $acl
    $said = Set-InstanceDirectoryAcl -Path $dir -Directory 'Uploads'
  }
  'recovery-code' { $said = (Set-RecoveryCodeAclToAdministrators -Path (Join-Path $Work 'recovery-code.txt')) | ForEach-Object { 'ok=' + $_.Ok + ' ' + ($_.Bad -join ' ') } }
  'engine'        {
    # The repair's own loop over the accounts, with the two functions above it stood in for: no service on this machine is read or changed.
    function Get-RegisteredServiceSid { param([string]$Name) return ('*S-1-5-80-' + $Name) }
    function Set-InstanceDirectoryAcl { return 'stood in for' }
    Set-StandIn 0
    $null = Repair-ServicePermissions -DataRoot $Work -RecoveryServiceNames @('1', '2')
    $said = 'both engine grants'
  }
}
Write-Host ('REPORTED ' + ($said -join ' | '))
'@ | Set-Content -LiteralPath $aclChild -Encoding ASCII

function Get-AclAnswer {
  param([string]$Case)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $said = (& powershell -NoProfile -ExecutionPolicy Bypass -File $aclChild -RepoRoot $RepoRoot -Work $aclWork -Case $Case 2>&1 | Out-String) }
  finally { $ErrorActionPreference = $previous }
  $reported = [regex]::Match($said, '(?m)^REPORTED (.*?)\r?$')
  return [pscustomobject]@{ Answered = [regex]::Matches($said, '(?m)^ANSWERED').Count; Reported = $reported.Success; Value = $reported.Groups[1].Value; Said = $said.Trim() }
}
try {
  Set-Content -LiteralPath (Join-Path $aclWork 'recovery-code.txt') -Value 'x' -Encoding ASCII
  # An explicit entry outside the set, which is what makes `/remove:g` run at all.
  $null = New-Item -ItemType Directory -Path (Join-Path $aclWork 'set') -Force
  $null = & icacls.exe (Join-Path $aclWork 'extra') '/grant' '*S-1-5-32-545:(R)'
  $null = & icacls.exe (Join-Path $aclWork 'set') '/grant' '*S-1-5-32-545:(R)'
  Check 'the directory for the removal cases carries an entry to remove' ($LASTEXITCODE -eq 0) ('icacls exited ' + $LASTEXITCODE)

  # The two controls: the harness can see a grant reported, and one refused. Without them every refusal below could be the harness failing to run.
  $answer = Get-AclAnswer 'silent'
  Check 'control: a grant that exited 0 without being written is not reported as written' (-not $answer.Reported -and $answer.Said -match 'still inherit|do not give') $answer.Said
  $answer = Get-AclAnswer 'written'
  Check 'control: a grant that was written is reported, with the account it was written for' ($answer.Reported -and $answer.Value -match [regex]::Escape($env:USERNAME)) $answer.Said
  $answer = Get-AclAnswer 'refused'
  Check 'control: a grant icacls refused is not' ($answer.Answered -eq 1 -and -not $answer.Reported) $answer.Said

  $answer = Get-AclAnswer 'recovery-code'
  Check 'the recovery code is not called restricted' ($answer.Reported -and $answer.Value -match '^ok=False icacls exited') $answer.Said
  $answer = Get-AclAnswer 'removal'
  Check 'the removal takes an explicit grant off without icacls, and a grant that never ran is still refused' (-not $answer.Reported -and $answer.Said -match 'icacls .* failed') $answer.Said
  $answer = Get-AclAnswer 'set'
  Check 'a grant that exits 0 without being written is refused' ($answer.Answered -eq 1 -and -not $answer.Reported -and $answer.Said -match 'do not give') ('it reported: ' + $answer.Value)
  $orphanSid = 'S-1-5-80-1234567890-2345678901-3456789012-4567890123-567890123'
  $answer = Get-AclAnswer 'orphan'
  $orphanLeft = @((Get-Acl -LiteralPath (Join-Path $aclWork 'orphan')).Access | Where-Object { $_.IdentityReference.Value -eq $orphanSid })
  Check 'an orphaned service SID is taken off, and the directory read back' ($answer.Reported -and $orphanLeft.Count -eq 0) ($answer.Said + ' | still on the directory: ' + $orphanLeft.Count)
  $answer = Get-AclAnswer 'engine'
  Check 'the second engine grant is refused when only the first one ran' ($answer.Answered -eq 1 -and -not $answer.Reported -and $answer.Said -match 'S-1-5-80-2 failed') ('it reported: ' + $answer.Value)
  # #918: the scan itself, over a folder that holds both shapes at once - one unexpected principal with an explicit delete, and one that inherits a
  # delete from its parent. The two are different findings with different fixes, so they are asserted separately, and the principals this installation
  # expects are asserted absent.
  $scanRoot = Join-Path $aclWork 'scan'
  $scanChild = Join-Path $scanRoot 'Uploads'
  New-Item -ItemType Directory -Path $scanChild -Force | Out-Null
  $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $explicitSid = 'S-1-1-0'
  $inheritedSid = 'S-1-5-32-545'
  & icacls.exe $scanRoot '/grant' ('*' + $inheritedSid + ':(OI)(CI)(D)') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant the parent an inheritable delete' }
  & icacls.exe $scanChild '/grant' ('*' + $explicitSid + ':(D)') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'icacls could not grant the child an explicit delete' }
  $scanExpected = @($me, 'S-1-5-32-544', 'S-1-5-18', 'S-1-3-0')
  $found = @(Get-UnexpectedDeleteHolders -Path $scanChild -ExpectedSids $scanExpected)
  $explicitFinding = @($found | Where-Object { $_.Sid -eq $explicitSid })
  $inheritedFinding = @($found | Where-Object { $_.Sid -eq $inheritedSid })
  $foundSummary = (@($found | ForEach-Object { $_.Sid + '/' + $_.Category }) -join ', ')
  Check 'the scan reports a principal holding delete explicitly, and says that is what it is' ($explicitFinding.Count -eq 1 -and $explicitFinding[0].Category -eq 'explicit') ('findings: ' + $foundSummary)
  Check 'the scan reports an inherited delete as its own kind, naming the folder it comes from' ($inheritedFinding.Count -eq 1 -and $inheritedFinding[0].Category -eq 'inherited' -and $inheritedFinding[0].Source -eq $scanRoot) ('source: ' + ($inheritedFinding | ForEach-Object { $_.Source }))
  Check 'and every finding carries a sentence saying what to do about it' (@($found | Where-Object { $_.Advice -eq '' -or $null -eq $_.Advice }).Count -eq 0) ('findings without advice: ' + @($found | Where-Object { $_.Advice -eq '' }).Count)
  Check 'the principals this installation expects are not findings' (@($found | Where-Object { $scanExpected -contains $_.Sid }).Count -eq 0) ('it reported an expected principal: ' + (($found | ForEach-Object { $_.Sid }) -join ', '))
  & icacls.exe $scanRoot '/remove:g' ('*' + $inheritedSid) | Out-Null
  & icacls.exe $scanChild '/remove:g' ('*' + $explicitSid) | Out-Null

}
finally { Remove-Item -LiteralPath $aclWork -Recurse -Force -ErrorAction SilentlyContinue }

# #905/#866: the documents swap needs two rights, not one. Measured on a clinic's machine (Windows job 52088695569): delete on `Uploads` landed and the
# swap still failed at step 7 with EPERM, because the recovery account could not create a folder on the data root. A check that only asked about delete
# would have called that machine correct.
$repair = Get-Content -LiteralPath (Join-Path $RepoRoot 'deploy\windows\native\instance-acl.ps1') -Raw
Check 'the repair grants create-a-folder on the data root, for the account the backup runs as' ($repair -match 'Grant-ObjectRightOnObject -Path \$DataRoot -Account \$sid -Right \(\[System\.Security\.AccessControl\.FileSystemRights\]::CreateDirectories\)') 'the data root grant is not in Repair-ServicePermissions'
# #918: the scan is only worth having if something calls it. This is the wiring, and it is the one property here that has to be read rather than run -
# `Repair-ServicePermissions` needs registered services and a real data root, which the cases below do not build. The scan itself is exercised below.
Check 'the repair calls the folder scan, so the check is not a definition nobody runs' ($repair -match 'Repair-ServicePermissions[\s\S]*Get-UnexpectedDeleteHolders -Path \$uploadsDir') 'the scan has no caller'

if ($script:failures -gt 0) {
  Say ''
  Say ('the shared directory permissions: ' + $script:failures + ' case(s) failed')
  exit 1
}
Say ''
Say 'the shared directory permissions: every case holds'
exit 0
