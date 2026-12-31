#Requires -Version 5.1
<#
.SYNOPSIS
  Runs the installation's five schema commands, for a caller that is neither the setup nor the update.

.DESCRIPTION
  079 (WP-06). `schema.ps1` owns the order - the roles, the migrations, the roles again, the queue schema, and the stock placement - and it is functions
  only, because both callers dot-source it and call `Invoke-ClinicSchema` themselves. The installer keeps its own failure sentences; the update's
  `migrating` phase has a phase of its own and prints its own.

  The restore is the third caller. It does not want its own copy of the order (a second copy of an order is a second order), and it cannot dot-source a
  script into its own process: it is Node, and the only way it reaches PowerShell is `-File`. So this file is the thin thing in between: it dot-sources
  the one file that owns the order, calls it once, prints what it did, and answers with an exit code the caller can read.

  Exit codes: 0 the five commands all did their job (warnings are printed and are not failures, exactly as in the update); 1 a command failed, and the
  line above says which one and what it said; 3 the caller asked for something this file cannot do - no `schema.ps1` beside it, or an answer from
  `Invoke-ClinicSchema` that is not an answer.

.PARAMETER NodeExe
  The runtime the installation carries (`Host\node\node.exe`). A clinic's machine has no Node.js installed.

.PARAMETER AppDir
  The installed program (`Host\app`): where `dist\cli\*`, `node_modules\prisma` and the migrations live.

.PARAMETER EnvFile
  The installation's `.env`. The five commands read the environment and not a file, and a caller that is not a setup inherits none of it.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$NodeExe,
  [Parameter(Mandatory = $true)][string]$AppDir,
  [string]$EnvFile = ''
)

$ErrorActionPreference = 'Stop'

$schema = Join-Path $PSScriptRoot 'schema.ps1'
if (-not (Test-Path -LiteralPath $schema)) {
  Write-Host ('there is no schema step beside this file: ' + $schema)
  exit 3
}
. $schema

# The callback writes to the host and not to the pipeline: `Invoke-ClinicSchema` answers with an object, and a callback that used `Write-Output` would
# put its own lines into that object - which is what made the update's phase read a `Code` that the first element of an array does not have.
$arguments = @{
  NodeExe = $NodeExe
  AppDir  = $AppDir
  OnLine  = { param($line) Write-Host $line }
}
if ($EnvFile -ne '') { $arguments['EnvFile'] = $EnvFile }

$result = Invoke-ClinicSchema @arguments

# Read as an answer, and a shape this file cannot read is named here rather than surfacing as a missing property inside the failure path.
if (-not ($result -is [System.Management.Automation.PSCustomObject])) {
  Write-Host ('the schema step answered with something that is not an answer (' + (@($result) -join ' | ') + ')')
  exit 3
}
if (-not $result.Ok) {
  Write-Host ('FAILED ' + $result.Failed + ' exit ' + $result.Code + ': ' + $result.Detail)
  exit 1
}
foreach ($warning in $result.Warnings) { Write-Host ('WARNING ' + $warning) }
Write-Host 'OK  the roles, the migrations, the queue schema and the stock placement are done'
exit 0
