#Requires -Version 5.1
<#
.SYNOPSIS
  Write the installation's recovery code, and make it readable by administrators only.

.DESCRIPTION
  079 (#531). A clinic installation has one Owner. If that password is lost there is nothing on the machine to ask and no vendor to call, so the install
  writes one code that says "the person standing at this machine is its administrator" and puts it where only administrators can read it.

  Three things happen here, in this order, and the order is the point:

    1. `recovery-code-cli.js create` makes the code and writes the file atomically, and prints the code - so the summary the operator reads and the file
       on the disk hold the same value from the same call, rather than two values that happen to agree;
    2. the file's ACL is replaced: inheritance off, Administrators and SYSTEM only. The `Configuration` directory is read by the API and by the recovery
       service, and a code inside it that kept the directory's inherited read would be a code every service account on the machine could read;
    3. **the ACL is read back and asserted**, because a grant that was written is not a grant that holds: `icacls` exits 0 for several shapes that leave
       the file readable, and a check that trusted the exit code would be the same shape of defect as the `psql` probe that reported `ok` for a file its
       account could not execute. If the read-back is not administrators-only, the file is deleted and this exits non-zero - a missing code sends the
       clinic to the backup restore, which is the documented fallback; a readable one is a permanent way in for whoever reads it.

  Exit codes, which are what the setup reports:
    0  the code was written, and the file is readable by administrators only
    1  `recovery-code-cli.js` refused, and its own line says why
    3  the runtime or the CLI this needs is not there
    4  the file could not be restricted to administrators, so it was removed

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File create-recovery-code.ps1 `
    -NodeExe "C:\Program Files\KelanCare\Host\node\node.exe" `
    -CliScript "C:\Program Files\KelanCare\Host\app\dist\recovery\recovery-code-cli.js" `
    -EnvFile "C:\ProgramData\Kelancare\Configuration\.env" -OwnerEmail "owner@elnasr.clinic"
#>
param(
  [Parameter(Mandatory = $true)][string]$NodeExe,
  [Parameter(Mandatory = $true)][string]$CliScript,
  [Parameter(Mandatory = $true)][string]$EnvFile,
  [string]$CodeFile = 'C:\ProgramData\Kelancare\Configuration\recovery-code.txt',
  [string]$OwnerEmail = '',
  [string]$InstallationId = '',
  # The directory the CLI runs from - `Host\app`, where its `node_modules` and `prisma` are.
  [string]$WorkDir = '',
  # What this step did, as JSON the setup reads. The code travels in here rather than in the setup's own text, so the sentence a person reads is
  # assembled in one place and the value it names is the value that was written.
  [string]$ReportFile = (Join-Path $env:TEMP 'kelancare-recovery-code.json'),
  # The code on its own, one line, for the setup to read into the sentence it prints. The JSON beside it is for anything that wants the whole
  # account; the setup only ever needs the value, and a parser in NSIS would be a second reader of the same fact.
  [string]$CodeOutFile = (Join-Path $env:TEMP 'kelancare-recovery-code.txt')
)

$ErrorActionPreference = 'Stop'

# Out of the installation folder before anything else: on an installation whose folder is Arabic, `Get-Acl`'s module failed to autoload in a child process
# started from it. `$env:SystemRoot` is ASCII and always there.
Write-Host ('working directory: ' + (Get-Location).Path)
Write-Host ('PSModulePath: ' + $env:PSModulePath)
Set-Location -LiteralPath $env:SystemRoot

$ADMINS = '*S-1-5-32-544'
$SYSTEM = '*S-1-5-18'
$ADMINS_SID = 'S-1-5-32-544'
$SYSTEM_SID = 'S-1-5-18'

function Write-Report([string]$Line) {
  try {
    [System.IO.File]::WriteAllText($ReportFile, $Line, (New-Object System.Text.UTF8Encoding($false)))
  } catch {
    # A report that cannot be written must not turn a good install into a failure: the setup prints what it was given either way.
    Write-Host ('could not write ' + $ReportFile + ': ' + $_.Exception.Message)
  }
}

function Get-JsonString([string]$Value) {
  $escaped = $Value.Replace('\', '\\').Replace('"', '\"').Replace("`t", '\t').Replace("`r", '').Replace("`n", '')
  return '"' + $escaped + '"'
}

function Fail([int]$Code, [string]$Reason) {
  Write-Report ('{"ok":false,"exit":' + $Code + ',"reason":' + (Get-JsonString $Reason) + '}')
  Write-Host ('the recovery code was not written: ' + $Reason)
  exit $Code
}

# The runtime and the CLI, named rather than discovered: this runs on a clinic's machine with no PATH of its own, and "it was not on PATH" is the
# sentence that cost a day of backups for a psql that was on PATH all along.
if (-not (Test-Path -LiteralPath $NodeExe)) { Fail 3 ('the clinic''s own node is not at ' + $NodeExe) }
if (-not (Test-Path -LiteralPath $CliScript)) { Fail 3 ('the recovery code command is not at ' + $CliScript) }

$arguments = @($CliScript, 'create', '--path', $CodeFile)
if ($OwnerEmail -ne '') { $arguments += @('--owner-email', $OwnerEmail) }
if ($InstallationId -ne '') { $arguments += @('--installation-id', $InstallationId) }

$nodeArguments = @()
if ((Test-Path -LiteralPath $EnvFile)) { $nodeArguments += @('--env-file', $EnvFile) }
$nodeArguments += $arguments

$previous = Get-Location
try {
  if ($WorkDir -ne '' -and (Test-Path -LiteralPath $WorkDir)) { Set-Location -LiteralPath $WorkDir }
  # `2>&1` on a native command under `$ErrorActionPreference = 'Stop'` turns the CLI's stderr into a terminating error in Windows PowerShell 5.1, so the
  # preference is relaxed around the call and the output is captured as text: a refusal has to arrive as a sentence this script prints, not as an exception
  # that loses the sentence.
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $output = & $NodeExe @nodeArguments 2>&1 | ForEach-Object { "$_" } }
  finally { $ErrorActionPreference = $previousPreference }
  # Read after the `finally`: a code left over from an earlier command would be a refusal that reads as a success.
  $code = $LASTEXITCODE
} finally {
  Set-Location -LiteralPath $previous
}

if ($code -ne 0) { Fail 1 ('recovery-code-cli.js exited ' + $code + ': ' + (($output | Where-Object { $_ -ne $null }) -join ' ')) }

# The code, and only the code: the CLI writes nothing else to stdout, so the first line that is not empty is the value to print.
$recoveryCode = ''
foreach ($line in @($output)) {
  $text = ([string]$line).Trim()
  if ($text -ne '') { $recoveryCode = $text; break }
}
if ($recoveryCode -eq '') { Fail 1 'recovery-code-cli.js wrote the file but printed no code, so the summary would name nothing' }
if (-not (Test-Path -LiteralPath $CodeFile)) { Fail 1 ('recovery-code-cli.js exited 0 and there is no file at ' + $CodeFile) }

# The ACL: inheritance off, and only the two principals that are on every Windows machine. SIDs rather than names, because this runs under a clinic's
# locale and `Administrators` is spelled differently in each one. The grant and the read-back are `recovery-code-acl.ps1`'s, which the reset tool calls
# too: one definition, so a rotation cannot be held to a weaker rule than an install.
. (Join-Path $PSScriptRoot 'recovery-code-acl.ps1')
$aclResult = Set-RecoveryCodeAclToAdministrators -Path $CodeFile
if (-not $aclResult.Ok) {
  # The code is on the disk and readable by whoever inherits the directory, which is the one state this step exists to prevent.
  Remove-Item -LiteralPath $CodeFile -Force -ErrorAction SilentlyContinue
  Fail 4 ('the file was readable by more than administrators (' + ($aclResult.Bad -join '; ') + '), so it was removed - the way back in is a restore from backup')
}

try {
  # With its line ending, so the setup reads a line rather than the whole file: `FileRead` hands back what is there, and a code with no newline is a code
  # the setup would have to guess the end of.
  [System.IO.File]::WriteAllText($CodeOutFile, ($recoveryCode + "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
} catch {
  Write-Host ('could not write ' + $CodeOutFile + ': ' + $_.Exception.Message)
}
Write-Report ('{"ok":true,"code":' + (Get-JsonString $recoveryCode) + ',"path":' + (Get-JsonString $CodeFile) + ',"acl":' + (Get-JsonString ($aclResult.Found -join ', ')) + '}')
Write-Host ('recovery code written to ' + $CodeFile + ' (administrators only: ' + ($aclResult.Found -join ', ') + ')')
Write-Host ('RECOVERY CODE: ' + $recoveryCode)
exit 0
