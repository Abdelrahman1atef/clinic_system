#Requires -Version 5.1
<#
.SYNOPSIS
  The schema half of an installation: the roles, the migrations, the roles again, the queue schema, and the stock that has no shelf yet.

.DESCRIPTION
  079 (T030). Step 7 of `native-stack.ps1` has always run these five commands in this order, and it is the order the Docker installation runs too
  (`deploy/compose.yaml`, the migrate service). The update apply needs the same five in the same order, but in a phase of its own: the journal has to
  name `migrating` *before* anything migrates, and it cannot do that while the migration is a side effect of the file replacement.

  So the order lives here, once. `native-stack.ps1` calls it and keeps its own failure sentences, which the Windows lanes and a person reading a
  failed setup already know. `deploy/windows/update/apply-update.ps1` calls it and prints its own. A second copy of an order is a second order, and
  the two drift the first time a step is added to one of them.

  What it answers: an object with `Ok`, `Failed` (which command, or `program` and `prisma` for the two files it needs before it starts), `Detail`
  (the command's own output, or the path that was missing), `Code` (its exit code) and `Warnings` (what did not stop the installation). It decides
  nothing: the caller owns the sentence a person reads, and the number the journal records.

.PARAMETER NodeExe
  The runtime the installation carries (`Host\node\node.exe`). A clinic's machine has no Node.js installed and is not going to get one.

.PARAMETER AppDir
  The installed program (`Host\app`), where `dist\cli\*`, `node_modules\prisma` and the migrations live.

.PARAMETER OnLine
  Called with every line the five commands print, so the caller can put it in its own log. Optional.

.PARAMETER EnvFile
  The installation's `.env`, imported into this process before the first command. Optional, and it is what makes the five commands work outside the
  setup: `db-roles.js` reads `DATABASE_MIGRATION_URL` from the environment ("the roles are created as the database owner") and Prisma reads
  `DATABASE_URL` from it, and `native-stack.ps1` has always imported the file itself before calling this. The update apply runs these commands from a
  scheduled task, whose environment is the machine's and carries neither - the first run of the `migrating` phase in the lane failed exactly there:
  `roles failed with exit 1: DATABASE_MIGRATION_URL (or --url) is required`. Importing here means the file that runs the commands is the file that
  guarantees their environment, rather than each caller remembering to.
#>
Set-StrictMode -Version Latest

function Invoke-ClinicSchema {
  param(
    [Parameter(Mandatory = $true)][string]$NodeExe,
    [Parameter(Mandatory = $true)][string]$AppDir,
    [scriptblock]$OnLine = $null,
    [string]$EnvFile = ''
  )

  # The installation's own settings, before anything is run. `NAME=value` per line, `#` for a comment: the same reading `native-stack.ps1` does, kept
  # here so a caller that forgets is not a caller that fails at the first command with a message about a variable.
  if ($EnvFile -ne '' -and (Test-Path -LiteralPath $EnvFile)) {
    foreach ($line in [System.IO.File]::ReadAllLines($EnvFile)) {
      $trimmed = $line.Trim()
      if ($trimmed -eq '' -or $trimmed.StartsWith('#')) { continue }
      $split = $trimmed.IndexOf('=')
      if ($split -lt 1) { continue }
      [System.Environment]::SetEnvironmentVariable($trimmed.Substring(0, $split).Trim(), $trimmed.Substring($split + 1).Trim(), 'Process')
    }
  }

  $answer = {
    param([bool]$Ok, [string]$Failed, [string]$Detail, [int]$Code, [string[]]$Warnings = @())
    return [pscustomobject]@{ Ok = $Ok; Failed = $Failed; Detail = $Detail; Code = $Code; Warnings = $Warnings }
  }

  # A program, its arguments as argv (never a shell string), both streams captured. The same shape as `Invoke-Native` in `native-stack.ps1`, minus
  # the logging, because the caller here is the one that knows where its log is.
  $run = {
    param([string]$Exe, [string[]]$ArgList)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $saved = (Get-Location).Path
    try {
      Set-Location -LiteralPath $AppDir
      $lines = & $Exe @ArgList 2>&1 | ForEach-Object { "$_" }
      $code = $LASTEXITCODE
    }
    finally {
      Set-Location -LiteralPath $saved
      $ErrorActionPreference = $previous
    }
    if ($null -eq $lines) { $lines = @() }
    if ($null -ne $OnLine) {
      foreach ($line in $lines) { & $OnLine $line }
    }
    return [pscustomobject]@{ Code = $code; Output = ($lines -join "`n") }
  }

  # The two files everything below needs, before anything is run: a machine with no program or no Prisma CLI is a state the caller reports, not a
  # command that failed.
  $serverJs = Join-Path $AppDir 'dist\server.js'
  if (-not (Test-Path -LiteralPath $serverJs)) { return (& $answer $false 'program' $serverJs 0) }
  $prismaCli = Join-Path $AppDir 'node_modules\prisma\build\index.js'
  if (-not (Test-Path -LiteralPath $prismaCli)) { return (& $answer $false 'prisma' $prismaCli 0) }

  # The roles first, because the migrations run as the migration owner and the API connects as a role that has to exist already.
  $roles = & $run -Exe $NodeExe -ArgList @('dist/cli/db-roles.js')
  if ($roles.Code -ne 0) { return (& $answer $false 'roles' $roles.Output $roles.Code) }

  # Prisma through node and its own CLI, not through `npx`: a payload has a runtime and no npm, and `npx` is a script in npm's bin directory. This is
  # the same command `npx prisma migrate deploy` runs.
  $migrate = & $run -Exe $NodeExe -ArgList @($prismaCli, 'migrate', 'deploy')
  if ($migrate.Code -ne 0) { return (& $answer $false 'migrations' $migrate.Output $migrate.Code) }

  # The roles again, for the objects the migrations just created: the first run granted on a schema the new tables were not in.
  $rolesAgain = & $run -Exe $NodeExe -ArgList @('dist/cli/db-roles.js')
  if ($rolesAgain.Code -ne 0) { return (& $answer $false 'roles-again' $rolesAgain.Output $rolesAgain.Code) }

  # The queue is not optional and it is not the migration's: `20261219030000_queue_schema` creates the schema and grants it, but the tables inside it
  # are pg-boss's own, created by `queue-schema.js` as the migration owner. Without it the API starts, connects, and then refuses - pg-boss's
  # `check()` finds no installation and the server exits with "pg-boss is not installed".
  $queue = & $run -Exe $NodeExe -ArgList @('dist/cli/queue-schema.js')
  if ($queue.Code -ne 0) { return (& $answer $false 'queue-schema' $queue.Output $queue.Code) }

  # The one step here that does not stop the installation: the API runs without it, and the next upgrade tries again. A fresh installation has nothing
  # to place.
  $warnings = @()
  $placed = & $run -Exe $NodeExe -ArgList @('dist/cli/backfill-stock-allocations.js', '--apply')
  if ($placed.Code -ne 0) {
    $warnings += ('stock recorded before shelves existed was not placed on a shelf (exit ' + $placed.Code + '), and the month close stays refused until it is')
  }

  return (& $answer $true '' '' 0 $warnings)
}
