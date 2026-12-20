#Requires -Version 5.1
<#
.SYNOPSIS
  The argv `prove-recovery.ps1` actually builds, and what the real CLI does with it.

.DESCRIPTION
  079 (WP-06). The proof built `node <cli> --bundle-root <path> once`, and the CLI reads `argv[0]` as the command - so it answered `unknown argument:
  <path>` and the proof failed at step 3 while the service itself, whose definition writes `run --bundle-root`, worked. Two call sites had it wrong.

  This is the case for it, and it is deliberately two steps rather than one:

    1. `Invoke-Recovery` is taken out of `prove-recovery.ps1` and called with a stub `Invoke-Native` that captures the argv instead of running it. That is
       the array the script builds, not a copy of it - so a later edit that goes back to flag-first is caught here.
    2. The captured argv is handed to the real CLI. A correct order reaches the installation and stops at "no .env"; the wrong order is refused as an
       unknown argument. That is the parser's verdict on the script's own array, not an assertion about the text of either.

  The same treatment for the one psql call the proof makes, because it broke both of the rules the shell and the TypeScript already carry: its
  connection string came first, and it was the raw `DATABASE_MIGRATION_URL` with `?schema=public` on it, which libpq refuses before it connects.
  `Get-LibpqUrl` and `Get-RehearsalDatabases` are taken out of the proof and called with a stub `Invoke-Native`, so what is asserted is the array the
  proof builds and the URL it puts in it.

  Needs `server\dist\cli\clinic-recovery.js` (the workflow builds it first). Exits 0 when every case holds, 1 otherwise.
#>
param(
  [string]$Proof = '',
  [string]$Cli = '',
  [string]$Node = 'node.exe'
)

$ErrorActionPreference = 'Stop'
if ($Proof -eq '') { $Proof = Join-Path $PSScriptRoot 'prove-recovery.ps1' }
if ($Cli -eq '') { $Cli = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\server\dist\cli\clinic-recovery.js')).Path }

function Say {
  param([string]$Text)
  Write-Host $Text
}

if (-not (Test-Path -LiteralPath $Cli)) {
  Say ('the CLI is not built: ' + $Cli + ' - run npm ci and npm run build in server\ first')
  exit 1
}

$failures = 0
function Check {
  param([string]$Name, [bool]$Condition, [string]$Detail = '')
  if ($Condition) {
    Say ('  PASS  ' + $Name)
  }
  else {
    $script:failures = $script:failures + 1
    Say ('  FAIL  ' + $Name + $(if ($Detail -ne '') { ' - ' + $Detail } else { '' }))
  }
}

# 1 - the array the script builds.
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Proof, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors -ne $null -and $parseErrors.Count -gt 0) {
  Say ('prove-recovery.ps1 does not parse: ' + $parseErrors[0].Message)
  exit 1
}
$functions = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-Recovery' }, $true)
if ($functions.Count -ne 1) {
  Say ('expected exactly one Invoke-Recovery in the proof, found ' + $functions.Count)
  exit 1
}

# The two variables the function reads from its script scope, and a stub that records the argv instead of running it.
$script:cli = $Cli
$script:BundleRoot = 'C:\bundle-for-the-order-case'
$script:captured = @()
function Invoke-Native {
  param([string]$Exe, [string[]]$ArgList, [string]$WorkDir = '', [switch]$Quiet)
  $script:captured = $ArgList
  return [pscustomobject]@{ Code = 0; Output = '' }
}
Invoke-Expression $functions[0].Extent.Text

Say 'the argv the proof builds'
Invoke-Recovery -Command 'once' | Out-Null
# Not `$argv`: that is PowerShell's own automatic variable, and assigning to it is a trap this case walked into once already.
$built = $script:captured
Check 'the file is first' ($built.Count -ge 4 -and $built[0] -eq $Cli) ($built -join ' ')
Check 'the command is second' ($built.Count -ge 2 -and $built[1] -eq 'once') ($built -join ' ')
Check 'the flags come after the command' ($built.Count -ge 4 -and $built[2] -eq '--bundle-root' -and $built[3] -eq 'C:\bundle-for-the-order-case') ($built -join ' ')

Say 'and what the real CLI does with it'
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  # The array already begins with the CLI's path: splatting it is the whole invocation, and passing $Cli again would hand the parser its own path as
  # the command.
  $output = & $Node @built 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE
}
finally {
  $ErrorActionPreference = $previous
}
$text = ($output -join "`n")
Check 'the CLI accepts the array the proof builds' ($code -ne 0 -and $text -match "installation's \.env is not readable") ('exit ' + $code + ': ' + $text.Trim())
Check 'it is not refused as an unknown argument' ($text -notmatch 'unknown argument') $text.Trim()

# The shape the defect had, for contrast: it must be refused, or this case proves nothing about the order.
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  $wrongOutput = & $Node $Cli '--bundle-root' 'C:\bundle-for-the-order-case' 'once' 2>&1 | ForEach-Object { "$_" }
  $wrongCode = $LASTEXITCODE
}
finally {
  $ErrorActionPreference = $previous
}
$wrongText = ($wrongOutput -join "`n")
Check 'a flag before the command is still refused' ($wrongCode -ne 0 -and $wrongText -match 'unknown argument') ('exit ' + $wrongCode + ': ' + $wrongText.Trim())

# 3 - the argv the proof builds for psql. The same two rules as the shell and the TypeScript, in the last place they were broken: options before the
# database name, and the connection string through the one door that strips Prisma's parameters. Both are taken out of the proof by their AST and
# called, so the array asserted here is the array the proof hands the tool.
Say 'the argv the proof builds for psql'
$psqlFunctions = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and ($node.Name -eq 'Get-LibpqUrl' -or $node.Name -eq 'Get-RehearsalDatabases') }, $true)
if ($psqlFunctions.Count -ne 2) {
  Say ('expected Get-LibpqUrl and Get-RehearsalDatabases in the proof, found ' + $psqlFunctions.Count)
  exit 1
}
foreach ($function in $psqlFunctions) { Invoke-Expression $function.Extent.Text }

Check 'the Prisma schema parameter is stripped' ((Get-LibpqUrl 'postgresql://clinic_owner:p%40ss@127.0.0.1:5432/clinic_system?schema=public') -eq 'postgresql://clinic_owner:p%40ss@127.0.0.1:5432/clinic_system') (Get-LibpqUrl 'postgresql://clinic_owner:p%40ss@127.0.0.1:5432/clinic_system?schema=public')
Check 'a URL with nothing to strip is left alone' ((Get-LibpqUrl 'postgresql://u:p@127.0.0.1:5432/db') -eq 'postgresql://u:p@127.0.0.1:5432/db')
Check 'a parameter libpq accepts is kept' ((Get-LibpqUrl 'postgresql://u:p@127.0.0.1:5432/db?schema=public&sslmode=require') -eq 'postgresql://u:p@127.0.0.1:5432/db?sslmode=require') (Get-LibpqUrl 'postgresql://u:p@127.0.0.1:5432/db?schema=public&sslmode=require')
Check 'an empty connection string stays empty' ((Get-LibpqUrl '') -eq '')

$script:captured = @()
Get-RehearsalDatabases -PsqlExe 'C:\pgsql\bin\psql.exe' -OwnerUrl 'postgresql://clinic_owner:p@127.0.0.1:5432/clinic_system?schema=public' | Out-Null
$psqlArgv = @($script:captured)
$last = ''
if ($psqlArgv.Count -gt 0) { $last = [string]$psqlArgv[$psqlArgv.Count - 1] }
$urlBeforeLast = @()
for ($i = 0; $i -lt ($psqlArgv.Count - 1); $i++) { if ([string]$psqlArgv[$i] -match '^postgres') { $urlBeforeLast += [string]$psqlArgv[$i] } }
$hasQuery = $false
foreach ($argument in $psqlArgv) { if ([string]$argument -match 'clinic_rehearsal_%') { $hasQuery = $true } }
Check 'the connection string is the last argument' ($psqlArgv.Count -gt 0 -and $last -match '^postgres') ($psqlArgv -join ' ')
Check 'and it is the stripped one, not the .env value' ($last -eq 'postgresql://clinic_owner:p@127.0.0.1:5432/clinic_system') $last
Check 'no connection string comes before it' ($urlBeforeLast.Count -eq 0) ($urlBeforeLast -join ' ')
Check 'the options come before it' ($psqlArgv.Count -ge 5 -and [string]$psqlArgv[0] -eq '-X' -and [string]$psqlArgv[3] -eq '-tAc') ($psqlArgv -join ' ')
Check 'psql cannot wait for a password' ($psqlArgv -contains '-w') ($psqlArgv -join ' ')
Check 'the query asks the database for the scratch ones' $hasQuery ($psqlArgv -join ' ')

# And an installation whose .env has no owner URL fails here, rather than asking a database named "".
$threw = $false
try { Get-RehearsalDatabases -PsqlExe 'C:\pgsql\bin\psql.exe' -OwnerUrl '' | Out-Null } catch { $threw = $true }
Check 'an empty connection string fails instead of asking nobody' $threw

# A psql that could not ask is not a database with no scratch databases left. The first version read `.Output` and never `.Code`, so an
# authentication failure - empty stdout, exit 2 - printed `no scratch database left behind` and the step passed on a check that had not run.
$script:captured = @()
function Invoke-Native {
  param([string]$Exe, [string[]]$ArgList, [string]$WorkDir = '', [switch]$Quiet)
  $script:captured = $ArgList
  return [pscustomobject]@{ Code = 2; Output = 'psql: error: no password supplied' }
}
$failed = $false
$message = ''
try { Get-RehearsalDatabases -PsqlExe 'C:\pgsql\bin\psql.exe' -OwnerUrl 'postgresql://clinic_owner:p@127.0.0.1:5432/clinic_system' | Out-Null } catch { $failed = $true; $message = $_.Exception.Message }
Check 'a psql that could not ask fails the step' $failed
Check 'and the failure carries what psql said' ($message -match 'no password supplied') $message
Check 'and the exit code' ($message -match 'exit 2') $message

# Restore the recording stub for anything after this case.
function Invoke-Native {
  param([string]$Exe, [string[]]$ArgList, [string]$WorkDir = '', [switch]$Quiet)
  $script:captured = $ArgList
  return [pscustomobject]@{ Code = 0; Output = '' }
}

Say ''
if ($failures -gt 0) {
  Say ('FAILED: ' + $failures + ' case(s)')
  exit 1
}
Say 'PASSED: the proof puts the command first, and the CLI agrees.'
exit 0
