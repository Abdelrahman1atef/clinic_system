#Requires -Version 5.1
<#
.SYNOPSIS
  The recovery code is written where only administrators can read it, the reset tool is reachable and elevated, and both assertions can fail.

.DESCRIPTION
  079 (#531). This feature's whole value is that it works when nothing else does, on a machine with no internet, at the moment a clinic cannot sign in. A
  case that passes because it ran as the wrong account, or because the file was readable when it should not have been, is worse here than anywhere else -
  so every case below is paired with the case that would fail if the check were vacuous.

  What is driven, and it is the shipped code rather than a copy:

    1. `create-recovery-code.ps1` with a stub CLI: the file is written, the report says so, and **the ACL is read back by this test, not taken from the
       script's own claim** - `Get-Acl` here has to see Administrators and SYSTEM and nothing else, with inheritance off;
    2. the same file with an extra grant on it: this test's own reader has to see the extra entry, which is what proves case 1 is not passing by
       looking at nothing;
    3. `create-recovery-code.ps1` when the CLI refuses: a non-zero exit, no file left behind, and a report that says why;
    4. `new-elevated-shortcut.ps1`: the shortcut's `RunAsUser` bit is set and read back from the bytes, and the same reader reports it absent on a
       shortcut written without it;
    5. the two files the shortcut opens are shipped with the payload, and the tool dot-sources the one definition of the ACL rule.

  Exits 0 when every case holds, 1 otherwise. Needs a temporary directory and the node on the runner.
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

$setup = Join-Path $RepoRoot 'deploy\windows\setup'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('kelancare-reset-test-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work -Force
$node = (Get-Command node -ErrorAction Stop).Source

# A stub for `recovery-code-cli.js create`: it writes a file shaped like the real one and prints a code, so this test is about the install step's own
# duties - the ACL, the report, the refusal path - and not about the code generator, which `tests/recovery/recovery-code.test.ts` owns.
$stub = Join-Path $work 'stub-cli.js'
@'
const fs = require('fs');
const path = process.argv[process.argv.indexOf('--path') + 1];
if (process.env.STUB_REFUSE === '1') { process.stderr.write('the stub refused\n'); process.exit(1); }
fs.writeFileSync(path, JSON.stringify({ version: 1, code: 'AAAA-BBBB-CCCC', hash: 'x', salt: 'y', created_at: new Date().toISOString(), installation_id: null }), 'utf8');
process.stdout.write('AAAA-BBBB-CCCC\n');
'@ | Set-Content -LiteralPath $stub -Encoding ASCII

$env:STUB_REFUSE = '0'
$codeFile = Join-Path $work 'Configuration\recovery-code.txt'
$report = Join-Path $work 'report.json'
$codeOut = Join-Path $work 'code.txt'
$null = New-Item -ItemType Directory -Path (Split-Path -Parent $codeFile) -Force

# The child's own output is printed whether it worked or not: a case that reports "exit 4" and swallows the sentence the script wrote is a case that cannot
# tell you which assertion failed - which is what the first CI run of this file did.
# `2>&1` on a native command under `$ErrorActionPreference = 'Stop'` is a terminating error in Windows PowerShell 5.1: the child's stderr would stop this
# file instead of being printed beside the case it belongs to - the same hazard this file exists to catch in the child, at the other end of the pipe.
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try { $said = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup 'create-recovery-code.ps1') -NodeExe $node -CliScript $stub -EnvFile (Join-Path $work 'none.env') -CodeFile $codeFile -OwnerEmail 'owner@elnasr.clinic' -ReportFile $report -CodeOutFile $codeOut 2>&1 | Out-String) }
finally { $ErrorActionPreference = $previousPreference }
# Read after the `finally`, never inside the `try`: a stale code from an earlier command is a failing case that reads as a passing one.
$code = $LASTEXITCODE
Write-Host $said
Check 'the install step wrote the code file' ($code -eq 0 -and (Test-Path -LiteralPath $codeFile)) ('exit ' + $code)

# Read back independently: this is the assertion the feature exists for, and it must not be the script's own claim about itself.
#
# **It is a copy of the rule, and that is a risk worth naming.** An independent reader that called the shipped function would not be independent; one that
# restates the rule can drift from it - and this one did: it kept the two-principal rule for a day after the product was widened to three, and failed on a
# machine where the product was right. So the rule is stated once here, in the same three terms, and the drift is caught by the agreement case below: this
# reader and the shipped function have to reach the same verdict on the same two files. **What it must never do is pass by being less strict than the thing
# it checks** - a reader that accepts more than the product is a reader that proves nothing.
function Get-AdministratorsOnlyVerdict {
  param([Parameter(Mandatory = $true)][string]$Path)
  $acl = Get-Acl -LiteralPath $Path
  $sids = @()
  $foreign = @()
  foreach ($rule in $acl.Access) {
    $sid = ''
    try { $sid = $rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $sid = '?' }
    $sids += $sid
    $isBuiltInAdmin = ($sid -match '^S-1-5-21-(\d+-){3}500$')
    $allowed = ($rule.AccessControlType -eq 'Allow') -and (($sid -eq 'S-1-5-32-544') -or ($sid -eq 'S-1-5-18') -or $isBuiltInAdmin) -and (($rule.FileSystemRights.ToString()) -match 'FullControl')
    if (-not $allowed) { $foreign += ($sid + ':' + $rule.FileSystemRights.ToString()) }
  }
  return [pscustomobject]@{
    Ok = ($acl.AreAccessRulesProtected) -and ($foreign.Count -eq 0) -and ($sids -contains 'S-1-5-32-544')
    Sids = $sids
    Foreign = $foreign
  }
}

$verdict = Get-AdministratorsOnlyVerdict -Path $codeFile
Check 'the file is readable by administrators, SYSTEM and the built-in Administrator, with inheritance off' $verdict.Ok ('sids=' + ($verdict.Sids -join ',') + ' foreign=' + ($verdict.Foreign -join ','))

# The drift guard: the independent reader and the shipped function must agree. If they ever disagree, one of them is wrong and this says so before a machine
# does.
. (Join-Path $setup 'recovery-code-acl.ps1')
$shipped = Set-RecoveryCodeAclToAdministrators -Path $codeFile
Check 'the independent reader and the shipped function agree on the installed file' ($verdict.Ok -eq $shipped.Ok) ('reader=' + $verdict.Ok + ' shipped=' + $shipped.Ok)

# And the reader can fail: a file with Users on it must be seen as not-administrators-only. Without this, case above could be passing by looking at
# nothing at all.
$loose = Join-Path $work 'loose.txt'
Set-Content -LiteralPath $loose -Value 'x' -Encoding ASCII
$null = & icacls.exe $loose '/grant' '*S-1-5-32-545:(R)' 2>&1
$looseVerdict = Get-AdministratorsOnlyVerdict -Path $loose
Check 'the same reader sees a file that is not administrators-only' (-not $looseVerdict.Ok) ('sids=' + ($looseVerdict.Sids -join ',') + ' foreign=' + ($looseVerdict.Foreign -join ','))

# **The negative case, which is the reason the check can be loosened at all.** A file that keeps a grant for `Users` must make the install refuse: exit 4,
# the file removed, and the sentence naming the principal that was wrong. Without this, "the built-in Administrator is an administrator" is indistinguishable
# from "anything is allowed", and a check nobody has seen bite is not a check.
$looseStub = Join-Path $work 'stub-loose.js'
@'
const fs = require('fs');
const { execFileSync } = require('child_process');
const path = process.argv[process.argv.indexOf('--path') + 1];
fs.writeFileSync(path, JSON.stringify({ version: 1, code: 'AAAA-BBBB-CCCC', hash: 'x', salt: 'y', created_at: new Date().toISOString(), installation_id: null }), 'utf8');
// A grant the install step does not write and does not remove: `icacls /grant:r` only replaces the grantees it is given, so this survives - which is
// exactly how the built-in Administrator's own entry survives on a real machine.
execFileSync('icacls.exe', [path, '/grant', '*S-1-5-32-545:(R)']);
process.stdout.write('AAAA-BBBB-CCCC\n');
'@ | Set-Content -LiteralPath $looseStub -Encoding ASCII
$looseFile = Join-Path $work 'loose-install\recovery-code.txt'
$null = New-Item -ItemType Directory -Path (Split-Path -Parent $looseFile) -Force
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try { $looseSaid = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup 'create-recovery-code.ps1') -NodeExe $node -CliScript $looseStub -EnvFile (Join-Path $work 'none.env') -CodeFile $looseFile -ReportFile (Join-Path $work 'loose.json') -CodeOutFile (Join-Path $work 'loose.txt') 2>&1 | Out-String) }
finally { $ErrorActionPreference = $previousPreference }
$looseCode = $LASTEXITCODE
Write-Host $looseSaid
Check 'a file that keeps a grant for Users is refused with exit 4' ($looseCode -eq 4) ('exit ' + $looseCode)
Check 'and the file is removed, so a readable code cannot be left behind' (-not (Test-Path -LiteralPath $looseFile)) $looseFile
Check 'and the sentence names the principal that was wrong' ($looseSaid -match 'S-1-5-32-545') $looseSaid

# And the other side of the same rule: the built-in Administrator account is admitted, because it is an administrator. Proved by granting exactly that
# account and asking the shipped function, not by trusting the comment that says it is allowed.
. (Join-Path $setup 'recovery-code-acl.ps1')
$adminFile = Join-Path $work 'admin-account.txt'
Set-Content -LiteralPath $adminFile -Value 'x' -Encoding ASCII
# **By SID, never by name.** The first version of this looked the account up as `Administrator`, found nothing on a machine where it is called
# `runneradmin`, and skipped - while the ACE on the file proved the account was there. A clinic whose built-in Administrator has been renamed is exactly the
# clinic this check exists for, so a name lookup would skip on the machines that matter most.
$builtInSid = ''
$lookupError = ''
try {
  $builtInSid = (Get-LocalUser -ErrorAction Stop | Where-Object { $_.SID.Value -match '^S-1-5-21-(\d+-){3}500$' } | Select-Object -First 1).SID.Value
} catch { $lookupError = 'Get-LocalUser: ' + $_.Exception.Message }
if (-not $builtInSid) {
  try { $builtInSid = (Get-CimInstance Win32_UserAccount -Filter "LocalAccount=True AND SID LIKE '%-500'" | Select-Object -First 1).SID } catch { $lookupError = $lookupError + ' CIM: ' + $_.Exception.Message }
}
# **A missing RID-500 account is a broken lookup, not an absent principal, so it fails.** Every Windows machine has this account: it can be renamed and it
# can be disabled, but it cannot be deleted - so "no S-1-5-21-*-500 on this machine" is not a state that exists, and a case that skipped on it would be
# reporting its own failed lookup in a line that does not fail the run. That is a check that cannot fail, which is the defect this whole feature has been
# chasing. It carries the exception text so the next person reads the reason instead of guessing at it.
Check 'this machine has the built-in Administrator account (RID 500), which no Windows machine can be without' ($builtInSid -match '^S-1-5-21-(\d+-){3}500$') ('lookup returned "' + $builtInSid + '" ' + $lookupError)

if ($builtInSid -match '^S-1-5-21-(\d+-){3}500$') {
  $null = & icacls.exe $adminFile '/grant' ('*' + $builtInSid + ':(F)') 2>&1
  $verdict = Set-RecoveryCodeAclToAdministrators -Path $adminFile
  Check 'the built-in Administrator account is admitted as an administrator' ($verdict.Ok) (($verdict.Bad) -join '; ')
}
else {
  # Unreachable when the check above holds, and kept so the case cannot pass by silently doing nothing if that check is ever removed: the failure is already
  # counted above, and this line makes the missing proof visible in the log rather than leaving a gap where a PASS should be.
  Write-Host '  the built-in Administrator case did not run: the lookup above failed, and that failure is the red line'
}

$reportText = Get-Content -LiteralPath $report -Raw
Check 'the report says what it wrote, and where' (($reportText -match '"ok":true') -and ($reportText -match 'recovery-code\.txt')) $reportText
Check 'the code the summary prints is the code the file was made from' ((Test-Path -LiteralPath $codeOut) -and ((Get-Content -LiteralPath $codeOut -Raw).Trim() -eq 'AAAA-BBBB-CCCC')) 'code.txt'

# The refusal path: a CLI that exits 1 must leave no file behind for a reset to find.
$env:STUB_REFUSE = '1'
$refusedFile = Join-Path $work 'refused\recovery-code.txt'
$null = New-Item -ItemType Directory -Path (Split-Path -Parent $refusedFile) -Force
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try { $refusedSaid = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup 'create-recovery-code.ps1') -NodeExe $node -CliScript $stub -EnvFile (Join-Path $work 'none.env') -CodeFile $refusedFile -ReportFile (Join-Path $work 'refused.json') -CodeOutFile (Join-Path $work 'refused.txt') 2>&1 | Out-String) }
finally { $ErrorActionPreference = $previousPreference }
$refusedCode = $LASTEXITCODE
Write-Host $refusedSaid
$env:STUB_REFUSE = '0'
Check 'a CLI that refuses leaves no code file and a non-zero exit' (($refusedCode -eq 1) -and (-not (Test-Path -LiteralPath $refusedFile))) ('exit ' + $refusedCode)

# #611: the reset tool's own refusals, from the installed shape. `reset-admin.ps1` works out which clinic it belongs to from where it sits, so a copy of it
# goes into `<root>\Host\bin` under a folder a clinic might choose, with the runner's node and a stand-in command where the real ones go. What is told apart
# is the exit code a person acts on: 1 is "that code is wrong", 3 is "there is no clinic here". A tool that looked in some other folder answers 3 to a
# mistyped code, and names a path the clinic does not have.
#
# The stand-in refuses with 1 only when the code it was handed is the wrong one, and answers 7 otherwise, so a 1 also says that what was typed reached it.
# Every path is passed or derived from the copy: a machine that has a real clinic on it is not read and not written.
$chosenRoot = Join-Path $work 'Chosen Folder\KelanCare'
$emptyRoot = Join-Path $work 'Empty Folder\KelanCare'
foreach ($folder in @('Host\bin', 'Host\node', 'Host\app\dist\recovery')) { $null = New-Item -ItemType Directory -Path (Join-Path $chosenRoot $folder) -Force }
$null = New-Item -ItemType Directory -Path (Join-Path $emptyRoot 'Host\bin') -Force
foreach ($root in @($chosenRoot, $emptyRoot)) {
  foreach ($file in @('reset-admin.ps1', 'recovery-code-acl.ps1')) { Copy-Item -LiteralPath (Join-Path $setup $file) -Destination (Join-Path $root 'Host\bin') }
}
Copy-Item -LiteralPath $node -Destination (Join-Path $chosenRoot 'Host\node\node.exe')
$chosenCli = Join-Path $chosenRoot 'Host\app\dist\recovery\reset-admin-cli.js'
@'
const fs = require('fs');
const typed = fs.readFileSync(process.argv[process.argv.indexOf('--code-value-file') + 1], 'utf8');
// What arrived, less the folders: a flag whose value went missing takes the next flag as its value, and only the list shows it.
process.stdout.write('ARRIVED ' + process.argv.slice(2).map((value) => value.split('\\').pop()).join(' ') + '\n');
if (typed === 'WRNG-WRNG-WRNG') { process.stderr.write('the recovery code is not the one this installation holds\n'); process.exit(1); }
process.exit(7);
'@ | Set-Content -LiteralPath $chosenCli -Encoding ASCII
$resetCodeFile = Join-Path $work 'reset\recovery-code.txt'
$resetPassword = Join-Path $work 'reset\password.txt'
$null = New-Item -ItemType Directory -Path (Split-Path -Parent $resetCodeFile) -Force
Set-Content -LiteralPath $resetCodeFile -Value '{"owner_email":"owner@elnasr.clinic"}' -Encoding ASCII
Set-Content -LiteralPath $resetPassword -Value 'a password the stand-in never reads' -Encoding ASCII

function Invoke-InstalledReset {
  param([string]$Root, [string]$CodeFile = $resetCodeFile, [string]$EnvFile = (Join-Path $work 'none.env'))
  # Relaxed for this function only, for the reason the first child above is: stderr from a native command stops Windows PowerShell 5.1 under `Stop`.
  $ErrorActionPreference = 'Continue'
  $tool = Join-Path $Root 'Host\bin\reset-admin.ps1'
  $global:LASTEXITCODE = $null
  $said = (& powershell -NoProfile -ExecutionPolicy Bypass -File $tool -Code 'WRNG-WRNG-WRNG' -CodeFile $CodeFile -PasswordFile $resetPassword -EnvFile $EnvFile 2>&1 | Out-String -Width 4096)
  $code = $LASTEXITCODE
  Write-Host $said
  return [pscustomobject]@{ Code = $code; Said = $said }
}

$wrongCode = Invoke-InstalledReset -Root $chosenRoot
Check 'the installed tool refuses a wrong code with exit 1' ($wrongCode.Code -eq 1) ('exit ' + $wrongCode.Code)
Check 'and passes on the sentence that says the code was wrong' ($wrongCode.Said.Contains('is not the one this installation holds')) $wrongCode.Said

# The folders are matched by the part this file chose: a runner's temporary folder can be spelled `RUNNER~1` on one side and in full on the other.
$noClinic = Invoke-InstalledReset -Root $emptyRoot
Check 'a tool with no clinic around it exits 3, not 1' ($noClinic.Code -eq 3) ('exit ' + $noClinic.Code)
Check 'and names the folder it looked in, which is its own' ($noClinic.Said.Contains('Empty Folder\KelanCare\Host\node\node.exe')) $noClinic.Said

# #641: a file this account may not read. The refusal is the operating system's, on a real file, and it is read back before it is relied on: a deny entry that
# did not take would leave every case below passing for the wrong reason.
function Deny-Reading {
  param([string]$Path)
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $null = & icacls.exe $Path /deny ('*' + $sid + ':(RD)')
  $denied = $false
  try { $null = [System.IO.File]::ReadAllText($Path) } catch { $denied = $_.Exception.InnerException -is [System.UnauthorizedAccessException] }
  Check ('this account may not read ' + (Split-Path -Leaf $Path)) $denied $Path
}
$deniedEnv = Join-Path $work 'reset\denied.env'
Set-Content -LiteralPath $deniedEnv -Value 'A=1' -Encoding ASCII
Deny-Reading -Path $deniedEnv
$noSettings = Invoke-InstalledReset -Root $chosenRoot -EnvFile $deniedEnv
Check 'a settings file that cannot be read exits 3, not 1' ($noSettings.Code -eq 3) ('exit ' + $noSettings.Code)
Check 'and the sentence names it, and does not say it is missing' ($noSettings.Said.Contains('reset\denied.env') -and -not $noSettings.Said.Contains('not found')) $noSettings.Said

# The code file is the command's to describe, so what is asked here is that the command is reached with its arguments whole. The sentence it answers with, on
# a file that is really denied, is `tests/recovery/reset-admin.test.ts`'s.
$deniedCode = Join-Path $work 'reset\denied-code.txt'
Copy-Item -LiteralPath $resetCodeFile -Destination $deniedCode
Deny-Reading -Path $deniedCode
foreach ($unread in @($deniedCode, (Join-Path $work 'reset\absent-code.txt'))) {
  $noOwner = Invoke-InstalledReset -Root $chosenRoot -CodeFile $unread
  $leaf = Split-Path -Leaf $unread
  Check ('with ' + $leaf + ' the command is given the file, and no e-mail flag without an e-mail') ($noOwner.Said.Contains('ARRIVED reset --recovery-file ' + $leaf + ' ')) $noOwner.Said
}
Check 'and with a file it can read, the command is given the Owner it names' ($wrongCode.Said.Contains('ARRIVED reset --email owner@elnasr.clinic --recovery-file ')) $wrongCode.Said

# #641: the same tool without administrator rights. The runner's account is an administrator, so the process is started with those rights taken off its token;
# exit 5 is itself the proof that they were, because the tool answers it for nothing else. `runas` does not wait and does not carry an exit code back, so the
# process writes its own, under another name first: a file that is there is then a file that is finished.
$plainRun = Join-Path $work 'plain-run'
$null = New-Item -ItemType Directory -Path $plainRun -Force
$plainTool = Join-Path $chosenRoot 'Host\bin\reset-admin.ps1'
@(
  '@echo off'
  ('powershell -NoProfile -ExecutionPolicy Bypass -File "' + $plainTool + '" -Code WRNG-WRNG-WRNG -CodeFile "' + $resetCodeFile + '" -PasswordFile "' + $resetPassword + '" -EnvFile "' + (Join-Path $work 'none.env') + '" > "' + $plainRun + '\said.txt" 2>&1')
  ('>"' + $plainRun + '\code.tmp" echo %ERRORLEVEL%')
  ('move /y "' + $plainRun + '\code.tmp" "' + $plainRun + '\code.txt" >nul')
) | Set-Content -LiteralPath (Join-Path $plainRun 'run.cmd') -Encoding ASCII
$null = & runas.exe /trustlevel:0x20000 ('cmd.exe /c \"' + $plainRun + '\run.cmd\"')
$deadline = (Get-Date).AddSeconds(60)
while (-not (Test-Path -LiteralPath (Join-Path $plainRun 'code.txt')) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
$plainCode = 'no answer in 60 seconds'
$plainSaid = ''
if (Test-Path -LiteralPath (Join-Path $plainRun 'code.txt')) {
  $plainCode = (Get-Content -LiteralPath (Join-Path $plainRun 'code.txt') -Raw).Trim()
  $plainSaid = [string](Get-Content -LiteralPath (Join-Path $plainRun 'said.txt') -Raw)
}
Write-Host $plainSaid
Check 'the tool without administrator rights exits 5' ($plainCode -eq '5') ('exit ' + $plainCode)
Check 'and says where to open it so that Windows asks for them' ($plainSaid.Contains('from the KelanCare folder in the Start menu')) $plainSaid

# The first folder again with its command taken away: the same tool and the same typed code, so the only thing that can move the answer from 1 to 3 is that.
Remove-Item -LiteralPath $chosenCli -Force
$noCommand = Invoke-InstalledReset -Root $chosenRoot
Check 'a clinic whose reset command is missing exits 3, not 1' ($noCommand.Code -eq 3) ('exit ' + $noCommand.Code)
Check 'and names the command it could not find' ($noCommand.Said.Contains('Chosen Folder\KelanCare\Host\app\dist\recovery\reset-admin-cli.js')) $noCommand.Said

# The shortcut: the bit is in the file, and the reader can see it missing.
$link = Join-Path $work 'KelanCare\Reset the administrator password.lnk'
$target = Join-Path $setup 'reset-admin.cmd'
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try { $linkSaid = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup 'new-elevated-shortcut.ps1') -Path $link -Target $target 2>&1 | Out-String) }
finally { $ErrorActionPreference = $previousPreference }
$linkCode = $LASTEXITCODE
Write-Host $linkSaid
$flags = 0
if (Test-Path -LiteralPath $link) {
  $bytes = [System.IO.File]::ReadAllBytes($link)
  $flags = [System.BitConverter]::ToUInt32($bytes, 0x14)
}
Check 'the shortcut is written and asks Windows for administrator rights' (($linkCode -eq 0) -and (($flags -band 0x2000) -ne 0)) ('exit ' + $linkCode + ' flags 0x' + $flags.ToString('X'))

$plain = Join-Path $work 'plain.lnk'
$shell = New-Object -ComObject WScript.Shell
$made = $shell.CreateShortCut($plain)
$made.TargetPath = $target
$made.Save()
$plainFlags = [System.BitConverter]::ToUInt32([System.IO.File]::ReadAllBytes($plain), 0x14)
Check 'a shortcut made without the flag does not read as elevated' (($plainFlags -band 0x2000) -eq 0) ('flags 0x' + $plainFlags.ToString('X'))

# The tool ships beside the one definition of the ACL rule, and the setup's own copy of it is the shipped file.
$tool = Join-Path $setup 'reset-admin.ps1'
$toolText = Get-Content -LiteralPath $tool -Raw
Check 'the reset tool loads the shared ACL rule rather than carrying its own' ($toolText -match "recovery-code-acl\.ps1") 'reset-admin.ps1'
Check 'the shortcut opens a file the payload carries' (Test-Path -LiteralPath $target) $target
# A `-match` that matches nothing either fails always or passes for the wrong reason; this one did the latter, and cost a run. `Contains` on the literal,
# and then the same call against a string that is NOT in the file - so a reader that stopped matching would fail here rather than pass quietly.
$payloadText = Get-Content -LiteralPath (Join-Path $setup 'build-payload.ps1') -Raw
Check 'the payload copies the whole setup directory, so these files ship' ($payloadText.Contains('deploy\windows')) 'build-payload.ps1'
Check 'and that check can say no: a path it does not carry is not found' (-not $payloadText.Contains('deploy\not-a-directory')) 'build-payload.ps1'

# And the installer puts them where they survive it. The payload is removed at the end of a successful install, so a copy that only ever lives there is a
# copy that is gone by the time a clinic needs it - which is exactly what the first version of this step did: it was called twice and copied nothing, and
# every message promising a Start-menu shortcut was a promise the machine did not keep. The post-install tree is asserted by the installer job; this is
# the source-level half, so the wiring cannot go missing without a case going red.
$nsh = Get-Content -LiteralPath (Join-Path $RepoRoot 'desktop\installer\installer.nsh') -Raw
Check 'the installer copies the tool into the installation itself' ($nsh.Contains('"$INSTDIR\resources\payload\deploy\windows\setup\reset-admin.cmd" "$ClinicHost\bin"')) 'installer.nsh copies reset-admin.cmd'
Check 'the installer copies the ACL rule beside it' ($nsh.Contains('"$INSTDIR\resources\payload\deploy\windows\setup\recovery-code-acl.ps1" "$ClinicHost\bin"')) 'installer.nsh copies recovery-code-acl.ps1'
# The shortcut's two paths travel in a UTF-16 file, because the installation folder can be Arabic and a command line crosses the console's code page on its
# way to a child process - the same reason the install root and the clinic's values go through files. So the assertions are the two halves of that route:
# the target still names the installed copy, and the script is called with the file rather than with the path on its command line.
Check 'the shortcut the installer writes points at the installed copy, not at the payload' ($nsh.Contains('FileWriteUTF16LE $8 "$ClinicHost\bin\reset-admin.cmd')) 'installer.nsh shortcut target line'
Check 'and the shortcut is made from that file, not from a path on a command line' ($nsh.Contains('new-elevated-shortcut.ps1" -ValuesFile')) 'installer.nsh shortcut call'
Check 'the file the shortcut is made from is deleted afterwards' ($nsh.Contains('Delete "$TEMP\kelancare-shortcut.txt"')) 'installer.nsh shortcut values file'

# **The target, when the machine's own code page cannot hold it.** `WScript.Shell.TargetPath` goes through the process ANSI code page, and on a machine
# whose code page is 1252 it refuses a target that is provably correct - 60 characters, real Arabic code points, no byte order mark. The script therefore
# carries a second route through `IShellLinkW::SetPath`, which takes a wide string. This case runs the real thing against a real Arabic folder, through the
# same UTF-16 values file the installer uses - not a path on a command line, which would cross the console's code page and test the trap instead of the
# route. Before the second writer existed this exited 1 on a runner whose locale is en-US; it is the failure, reproduced where it can be seen.
# The name is built from its code points, not written as a literal: this file has no byte order mark, Windows PowerShell 5.1 reads it in the ANSI code
# page, and a literal Arabic folder would arrive here as mojibake that the code page *can* represent - which would make the case pass without ever reaching
# the defect. These are the same characters the real installation folder carries.
$arabicName = -join ([char[]](0x0639, 0x064A, 0x0627, 0x062F, 0x0629, 0x0020, 0x0627, 0x0644, 0x0646, 0x0635, 0x0631))
$arabicDir = Join-Path $work ($arabicName + '\bin')
$null = New-Item -ItemType Directory -Path $arabicDir -Force
$arabicTarget = Join-Path $arabicDir 'reset-admin.cmd'
Copy-Item -LiteralPath $target -Destination $arabicTarget -Force
$arabicLink = Join-Path $work 'Reset the administrator password.lnk'
$arabicValues = Join-Path $work 'arabic-shortcut.txt'
[System.IO.File]::WriteAllText($arabicValues, ($arabicLink + "`r`n" + $arabicTarget + "`r`n"), [System.Text.Encoding]::Unicode)
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try { $arabicSaid = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup 'new-elevated-shortcut.ps1') -ValuesFile $arabicValues 2>&1 | Out-String) }
finally { $ErrorActionPreference = $previousPreference }
$arabicCode = $LASTEXITCODE
Write-Host $arabicSaid
$arabicFlags = 0
if (Test-Path -LiteralPath $arabicLink) { $arabicFlags = [System.BitConverter]::ToUInt32([System.IO.File]::ReadAllBytes($arabicLink), 0x14) }
# **The target round trip is asserted inside the script, not here**: it reads the link back through the same writer that made it and exits 1 when the
# stored path differs from the one it was given, so a zero exit is that assertion passing. It is deliberately not asserted from the child's output - a
# console on a 1252 machine renders these characters as `?`, so an assertion on that text would be testing the console, not the shortcut.
Check 'a shortcut to a folder this code page cannot carry is written and asks Windows for administrator rights' (($arabicCode -eq 0) -and (($arabicFlags -band 0x2000) -ne 0)) ('exit ' + $arabicCode + ' flags 0x' + $arabicFlags.ToString('X'))
Check 'and the script says which writer made it' ($arabicSaid -match 'the shortcut was written by (WScript\.Shell|IShellLinkW)') 'new-elevated-shortcut.ps1 route line'

# **And the shortcut opens the file it was given**, read by a reader that does not go through the code page: `WScript.Shell` cannot read a wide target back
# on this machine either - it answers `?` - which is what made the installer's own check go red after the shortcut had been written correctly. The answer
# travels in a file for the same reason the values do.
$readTargetFile = Join-Path $work 'arabic-link-target.txt'
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try { $readSaid = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup 'read-shortcut-target.ps1') -Path $arabicLink -OutFile $readTargetFile 2>&1 | Out-String) }
finally { $ErrorActionPreference = $previousPreference }
$readCode = $LASTEXITCODE
Write-Host $readSaid
$readTarget = ''
if (Test-Path -LiteralPath $readTargetFile) { $readTarget = [System.IO.File]::ReadAllText($readTargetFile, [System.Text.Encoding]::UTF8).Trim() }
Check 'the shortcut opens the file it was given, read without the code page' (($readCode -eq 0) -and ($readTarget -eq $arabicTarget)) ('exit ' + $readCode + ' read ' + $readTarget)
$otherTargetFile = Join-Path $work 'plain-link-target.txt'
$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try { $otherSaid = (& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $setup 'read-shortcut-target.ps1') -Path $link -OutFile $otherTargetFile 2>&1 | Out-String) }
finally { $ErrorActionPreference = $previousPreference }
$otherCode = $LASTEXITCODE
$otherTarget = ''
if (Test-Path -LiteralPath $otherTargetFile) { $otherTarget = [System.IO.File]::ReadAllText($otherTargetFile, [System.Text.Encoding]::UTF8).Trim() }
# The negative that keeps the reader honest: it is not returning the value it was handed, it is reading two different files and giving each its own target.
Check 'the same reader gives a second shortcut its own target, so it is reading rather than repeating' (($otherCode -eq 0) -and ($otherTarget -eq $target) -and ($otherTarget -ne $readTarget)) ('exit ' + $otherCode + ' read ' + $otherTarget)

# The source-level half, so the second route cannot go missing without a case going red, and the negative that keeps the first honest: an install that
# cannot make the shortcut must carry both refusals, not only an exit code.
$shortcutScript = Get-Content -LiteralPath (Join-Path $setup 'new-elevated-shortcut.ps1') -Raw
Check 'the shortcut script has a wide-string writer for a target the code page cannot carry' ($shortcutScript.Contains('IShellLinkW') -and $shortcutScript.Contains('Add-Type -TypeDefinition $wideSource')) 'new-elevated-shortcut.ps1 wide writer'
Check 'a writer that cannot be compiled is reported rather than thrown' ($shortcutScript.Contains('could not be compiled')) 'new-elevated-shortcut.ps1 compile failure'
Check 'and a shortcut it cannot make names both refusals' ($shortcutScript.Contains('IShellLinkW said: ')) 'new-elevated-shortcut.ps1 refusal'
Check 'and that check can say no: a sentence it does not carry is not found' (-not $shortcutScript.Contains('IShellLinkW said nothing: ')) 'new-elevated-shortcut.ps1 refusal'

Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'every case holds'
exit 0
