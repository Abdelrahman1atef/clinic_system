#Requires -Version 5.1
<#
.SYNOPSIS
  Whether an install answered the backup question, which is what decides if it may write the answer down.

.DESCRIPTION
  079 (#1142). An update is a silent install that answers nothing about backups: no page, no `-BackupTarget`, no file naming one. It still hands the
  recovery installer a destination - the one it adopted from the installation it is replacing - and that installer reads any destination as "the
  operator chose this", so it wrote `BACKUP_TARGET_SAME_DEVICE=''` over a consent the clinic had recorded. The next backup refused with "mount the
  backup disk and run again", `backing_up` stopped the apply, and a clinic that never touched its backup setup could not take a second update.

  `Test-BackupAnswerGiven` is the distinction the fix rests on, and this drives it directly: two strings in, one answer out, no installation. The
  cases are the two ways an install answers (a destination, or a file the page wrote) and the two ways it does not (neither, and both empty).

  Exits 0 when every case holds, 1 otherwise.
#>
param([string]$Script = '')

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($Script -eq '') { $Script = Join-Path $PSScriptRoot 'install-host.ps1' }
if (-not (Test-Path -LiteralPath $Script)) { Write-Host ('no install-host.ps1 at ' + $Script); exit 1 }

$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath $Script).Path, [ref]$tokens, [ref]$errors)
if ($errors -and $errors.Count -gt 0) { Write-Host ('install-host.ps1 does not parse: ' + $errors[0].Message); exit 1 }
$definition = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Test-BackupAnswerGiven' }, $true)
if ($definition.Count -ne 1) { Write-Host ('the setup has ' + $definition.Count + ' Test-BackupAnswerGiven definitions, and this case needs exactly one'); exit 1 }
. ([scriptblock]::Create($definition[0].Extent.Text))

$script:failures = 0
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1 }
}

Write-Host '  (the setup''s own distinction, driven with what an update and an install each pass)'

Check 'an install that named a destination answered' (Test-BackupAnswerGiven -BackupTarget 'D:\Backups' -BackupTargetFile '') 'a given destination was not read as an answer'
Check 'an install whose page wrote a file answered' (Test-BackupAnswerGiven -BackupTarget '' -BackupTargetFile 'C:\Temp\kelancare-backup-target.txt') 'a file the page wrote was not read as an answer'
Check 'an update that named neither answered nothing' (-not (Test-BackupAnswerGiven -BackupTarget '' -BackupTargetFile '')) 'an update was read as having answered'
Check 'and empty strings are not an answer either' (-not (Test-BackupAnswerGiven -BackupTarget '   ' -BackupTargetFile '')) 'whitespace was read as an answer'

Write-Host ''
if ($script:failures -gt 0) { Write-Host ($script:failures.ToString() + ' case(s) failed'); exit 1 }
Write-Host 'an update answers nothing about backups, and only an answer may be written down'
exit 0
