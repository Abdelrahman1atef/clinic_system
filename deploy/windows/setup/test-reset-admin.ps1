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
$acl = Get-Acl -LiteralPath $codeFile
$sids = @()
foreach ($rule in $acl.Access) {
  try { $sids += ($rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value) } catch { $sids += '?' }
}
$onlyAdmins = ($acl.AreAccessRulesProtected) -and (@($sids | Where-Object { $_ -ne 'S-1-5-32-544' -and $_ -ne 'S-1-5-18' }).Count -eq 0) -and ($sids -contains 'S-1-5-32-544')
Check 'the file is readable by administrators and SYSTEM only, with inheritance off' $onlyAdmins ('protected=' + $acl.AreAccessRulesProtected + ' sids=' + ($sids -join ','))

# And the reader can fail: a file with Users on it must be seen as not-administrators-only. Without this, case above could be passing by looking at
# nothing at all.
$loose = Join-Path $work 'loose.txt'
Set-Content -LiteralPath $loose -Value 'x' -Encoding ASCII
$null = & icacls.exe $loose '/grant' '*S-1-5-32-545:(R)' 2>&1
$looseAcl = Get-Acl -LiteralPath $loose
$looseSids = @()
foreach ($rule in $looseAcl.Access) {
  try { $looseSids += ($rule.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value) } catch { $looseSids += '?' }
}
Check 'the same reader sees a file that is not administrators-only' (-not (($looseAcl.AreAccessRulesProtected) -and (@($looseSids | Where-Object { $_ -ne 'S-1-5-32-544' -and $_ -ne 'S-1-5-18' }).Count -eq 0))) ('sids=' + ($looseSids -join ','))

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
$builtInSid = ''
try { $builtInSid = (New-Object System.Security.Principal.NTAccount('Administrator')).Translate([System.Security.Principal.SecurityIdentifier]).Value } catch { $builtInSid = '' }
if ($builtInSid -match '^S-1-5-21-(\d+-){3}500$') {
  $null = & icacls.exe $adminFile '/grant' ('*' + $builtInSid + ':(F)') 2>&1
  $verdict = Set-RecoveryCodeAclToAdministrators -Path $adminFile
  Check 'the built-in Administrator account is admitted as an administrator' ($verdict.Ok) (($verdict.Bad) -join '; ')
}
else {
  # Not a skip: a machine without a RID-500 account cannot answer this, and saying so is better than a case that passes by not running.
  Write-Host ('  SKIP  the built-in Administrator account is admitted - this machine has no S-1-5-21-*-500 account (' + $builtInSid + ')')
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
Check 'the payload copies the whole setup directory, so these files ship' ((Get-Content -LiteralPath (Join-Path $setup 'build-payload.ps1') -Raw) -match "deploy\\\\windows") 'build-payload.ps1'

# And the installer puts them where they survive it. The payload is removed at the end of a successful install, so a copy that only ever lives there is a
# copy that is gone by the time a clinic needs it - which is exactly what the first version of this step did: it was called twice and copied nothing, and
# every message promising a Start-menu shortcut was a promise the machine did not keep. The post-install tree is asserted by the installer job; this is
# the source-level half, so the wiring cannot go missing without a case going red.
$nsh = Get-Content -LiteralPath (Join-Path $RepoRoot 'desktop\installer\installer.nsh') -Raw
Check 'the installer copies the tool into the installation itself' ($nsh.Contains('"$INSTDIR\resources\payload\deploy\windows\setup\reset-admin.cmd" "$ClinicHost\bin"')) 'installer.nsh copies reset-admin.cmd'
Check 'the installer copies the ACL rule beside it' ($nsh.Contains('"$INSTDIR\resources\payload\deploy\windows\setup\recovery-code-acl.ps1" "$ClinicHost\bin"')) 'installer.nsh copies recovery-code-acl.ps1'
Check 'the shortcut the installer writes points at the installed copy, not at the payload' ($nsh.Contains('-Target "$ClinicHost\bin\reset-admin.cmd"')) 'installer.nsh shortcut target'

Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'every case holds'
exit 0
