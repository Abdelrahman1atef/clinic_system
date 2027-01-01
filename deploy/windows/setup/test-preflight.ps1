#Requires -Version 5.1
<#
.SYNOPSIS
  Proves that a payload with a piece missing is refused by the preflight, whichever piece it is, before anything is installed.

.DESCRIPTION
  079 (#1083). `install-host.ps1` checks the payload before its first step and answers 10, which is the one code the setup turns into "a file it carries is
  missing or incomplete". Until these cases it had been seen refusing one file.

  The payload here is made for the purpose: the shipped `install-host.ps1` and `runtime-pin.ps1`, and a stand-in for everything else it names. The stand-in
  for `native-stack.ps1` installs nothing. It leaves a mark, and the mark is how a case knows that the preflight let a run through.

    1  the whole payload reaches the installation script - otherwise every refusal below could be about something else;
    2  each file in the contract, taken away one at a time, is refused with 10 and named, with nothing installed;
    3  so is each piece the preflight checks outside that list: the runtime pin, the database archive, and what the manifest records;
    4  each refusal is in the log that the setup's message asks for, and no refusal loses part of its sentence.

  Everything is written under one temporary folder, the run's own `TEMP` included. No administrator is needed: the elevation check is a stand-in as well, and
  `test-install-elevation.ps1` is about the real one.

.PARAMETER ProveItBites
  Runs the case that exists for a defect against a copy of `install-host.ps1` with that defect put in, and requires it to fail.

.PARAMETER Mutant
  Which defect: `returns`, a refusal says its sentence and carries on; `unlisted`, one file is no longer in the contract.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\windows\setup\test-preflight.ps1
  powershell -ExecutionPolicy Bypass -File deploy\windows\setup\test-preflight.ps1 -ProveItBites -Mutant unlisted
#>
param([switch]$ProveItBites, [ValidateSet('returns', 'unlisted')][string]$Mutant = 'returns')

$ErrorActionPreference = 'Stop'
# As in `install-host.ps1`: a shell started from PowerShell 7 inherits a module path without `Get-FileHash` on it.
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + ';' + (Join-Path $env:SystemRoot 'system32\WindowsPowerShell\v1.0\Modules')
$failures = 0
$failedCases = New-Object 'System.Collections.Generic.List[string]'
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$What, [bool]$Holds, [string]$Detail)
  if ($Holds) { Say ('  ok   ' + $What) }
  else { Say ('  FAIL ' + $What + ' - ' + $Detail); $script:failures = $script:failures + 1; $script:failedCases.Add($What) }
}

$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('preflight-' + [System.Guid]::NewGuid().ToString('N'))
$payload = Join-Path $scratch 'payload'
$manifest = Join-Path $payload 'manifest.json'
$unlisted = 'deploy\windows\native\schema.ps1'
$wholeCase = 'the whole payload reaches the installation script (payload shape only: no service is started, so this proves nothing about whether the clinic can serve)'
$mutantCase = 'without ' + $unlisted
$cases = New-Object 'System.Collections.Generic.List[object]'

function Write-Piece {
  param([string]$Path, [string]$Text)
  $full = Join-Path $payload $Path
  New-Item -ItemType Directory -Path (Split-Path -Parent $full) -Force | Out-Null
  [System.IO.File]::WriteAllText($full, $Text)
}

# Each case has a payload, a TEMP and an installation folder of its own, so that several can run at once without one seeing what another took away.
function Add-Case {
  param([string]$What, [string]$Names, [string]$Without = '', [string]$Record = '')
  $cases.Add([pscustomobject]@{ What = $What; Names = $Names; Without = $Without; Record = $Record; Root = (Join-Path $scratch ('case-' + $cases.Count)); Process = $null })
}

function Start-Case {
  param($Case)
  New-Item -ItemType Directory -Path (Join-Path $Case.Root 'temp') -Force | Out-Null
  Copy-Item -LiteralPath $payload -Destination $Case.Root -Recurse
  $own = Join-Path $Case.Root 'payload'
  if ($Case.Without -ne '') {
    $gone = Join-Path $own $Case.Without
    Remove-Item -LiteralPath $gone -Force
    # Asserted rather than assumed, and printed, because the case is only about a missing file if the file is missing from the directory the script is
    # handed. A case that says "without schema.ps1" and passes a payload that still has it proves nothing, and the run then looks like a refusal that
    # did not happen.
    if (Test-Path -LiteralPath $gone) { throw ('the case "' + $Case.What + '" took ' + $gone + ' out and it is still there') }
    Write-Host ('  ' + $Case.What + ': removed ' + $gone + '; -PayloadRoot will be ' + $own)
  }
  if ($Case.Record -ne '') { [System.IO.File]::WriteAllText((Join-Path $own 'manifest.json'), $Case.Record) }
  $before = $env:TEMP
  try {
    $env:TEMP = Join-Path $Case.Root 'temp'
    $env:PREFLIGHT_RAN = Join-Path $Case.Root 'ran'
    # `-NoStart` as well as `-NoBackupService`: the payload here is a stand-in, so nothing is really installed and there is no clinic to ask. Since
    # `install-host.ps1` gained its eleventh step - restart the clinic's two services and prove they are running the settings this run wrote - a case
    # that never installs one would fail on that step and say nothing about the payload. `-NoStart` is the documented run that registers services and
    # leaves them stopped, and it prints that readiness was not proved; the setup lane is where readiness is proved, on a machine that has nothing.
    $line = '-NoProfile -ExecutionPolicy Bypass -File "{0}\install-host.ps1" -PayloadRoot "{0}" -InstallRoot "{1}\installed" -DataRoot "{1}\data" -NoBackupService -NoStart' -f $own, $Case.Root
    $Case.Process = Start-Process -FilePath 'powershell' -ArgumentList $line -NoNewWindow -PassThru -RedirectStandardOutput (Join-Path $Case.Root 'out') -RedirectStandardError (Join-Path $Case.Root 'err')
    # Read now: a process whose handle was never asked for has no exit code to give once it is gone.
    $null = $Case.Process.Handle
  }
  finally { $env:TEMP = $before; $env:PREFLIGHT_RAN = $null }
}

function Read-Case {
  param($Case)
  if (-not $Case.Process.WaitForExit(120000)) { $Case.Process.Kill(); throw ('"' + $Case.What + '" was still running after two minutes') }
  $Case.Process.WaitForExit()
  $text = [System.IO.File]::ReadAllText((Join-Path $Case.Root 'out'))
  $refused = $text -match '(?m)^FAILED before the first step: '
  $installed = (Test-Path -LiteralPath (Join-Path $Case.Root 'ran')) -or (Test-Path -LiteralPath (Join-Path $Case.Root 'installed'))
  $code = $Case.Process.ExitCode
  if ($Case.Names -eq '') { Check $Case.What ($code -eq 0 -and $installed -and -not $refused) ('exit ' + $code + ': ' + $text); return }
  $named = $text.Contains($Case.Names)
  # When a case that should have been refused ran instead, the payload it was handed is listed: whether the file it took out is back, or was never
  # the file the script looks for, is the whole question, and the next reader should not have to re-derive it from a green exit code.
  $listing = ''
  if ($installed -and -not $named) {
    $native = Join-Path $Case.Root 'payload\deploy\windows\native'
    if (Test-Path -LiteralPath $native) { $listing = '; native: ' + ((Get-ChildItem -LiteralPath $native -Name) -join ', ') }
  }
  # The box a person gets for 10 asks for a log by name, so that log has to be there and has to hold this refusal.
  $logged = $true
  foreach ($name in $askedFor) {
    $logs = @(Get-ChildItem -Path (Join-Path $Case.Root 'temp') -Filter $name)
    if ($logs.Count -ne 1 -or -not [System.IO.File]::ReadAllText($logs[0].FullName).Contains('FAILED before the first step: ')) { $logged = $false }
  }
  Check $Case.What ($code -eq 10 -and $refused -and $named -and $logged -and -not $installed) ('exit ' + $code + ', refused in its own words: ' + $refused + ', named: ' + $named + ', in the log the setup asks for (' + ($askedFor -join ', ') + '): ' + $logged + ', the installation ran: ' + $installed + $listing)
}

try {
  New-Item -ItemType Directory -Path $payload -Force | Out-Null
  $source = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'install-host.ps1'))
  # Two parameters, and PowerShell drops a third argument without a word: the sentence that was in it is then never shown to anybody.
  $tree = [System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$null, [ref]$null)
  $refusals = @($tree.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Fail-Preflight' }, $true))
  $dropping = @($refusals | Where-Object { $_.CommandElements.Count -ne 3 } | ForEach-Object { 'line ' + $_.Extent.StartLineNumber })
  Check 'every refusal says all of its sentence' ($refusals.Count -gt 0 -and $dropping.Count -eq 0) ('more or fewer than two arguments at ' + ($dropping -join ', '))

  $messages = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\..\..\desktop\installer\setup-messages.nsh'))
  $askedFor = @([regex]::Matches((@([regex]::Matches($messages, '(?m)^  LangString MsgPayloadDamaged .*$') | ForEach-Object { $_.Value }) -join "`n"), '[\w*-]+\.log') | ForEach-Object { $_.Value } | Sort-Object -Unique)
  if ($askedFor.Count -eq 0) { throw 'MsgPayloadDamaged names no log any more, so there is nothing to hold it to' }

  # The property every case above depends on, checked on the script itself: the loop that refuses a missing piece runs before anything else does. A step
  # added ahead of it would leave every case below passing for the wrong reason - a payload that ran and was never refused.
  $loopAt = $source.IndexOf('foreach ($item in $required)')
  $runAt = $source.IndexOf('$native = & powershell @arguments')
  Check 'the required-files loop is ahead of everything the script runs' (($loopAt -gt 0) -and ($runAt -gt $loopAt) -and ($source.IndexOf('exit 0') -gt $runAt)) ('loop at ' + $loopAt + ', the installation runs at ' + $runAt)

  $start = $source.IndexOf('$required = @(')
  if ($start -lt 0) { throw 'install-host.ps1 no longer has the list these cases take the payload from' }
  $end = $source.IndexOf("`n)", $start)
  $contract = @([regex]::Matches($source.Substring($start, $end - $start), "Path = '([^']+)'") | ForEach-Object { $_.Groups[1].Value })
  if ($contract.Count -lt 46) { throw ('only ' + $contract.Count + ' files were read out of the contract, and it had 46 when these cases were written') }

  # What stands in for each piece. A file that is only looked for is one word of text.
  foreach ($path in $contract) { Write-Piece $path 'a stand-in' }
  Write-Piece 'deploy\windows\native\assert-install-elevation.ps1' 'function Assert-InstallElevation { param([string]$EntryPoint) }'
  Write-Piece 'deploy\windows\native\native-stack.ps1' '[System.IO.File]::WriteAllText($env:PREFLIGHT_RAN, ''yes''); exit 0'
  Write-Piece 'postgresql-0-windows-x64-binaries.zip' 'a stand-in'
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'runtime-pin.ps1') -Destination (Join-Path $payload 'runtime-pin.ps1')
  $node = Join-Path $payload 'node\node.exe'
  Remove-Item -LiteralPath $node -Force
  Add-Type -OutputType ConsoleApplication -OutputAssembly $node -TypeDefinition 'public static class Node { public static int Main() { System.Console.WriteLine("v1.2.3"); return 0; } }'
  $digest = (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash.ToLowerInvariant()
  $record = '{ "node": "v1.2.3", "nodeSha256": "' + $digest + '" }'
  [System.IO.File]::WriteAllText($manifest, $record)

  $broken = $source
  if ($ProveItBites -and $Mutant -eq 'returns') { $broken = [regex]::Replace($source, "(?m)^  Stop-SetupLog(\r?\n)  exit 10", '  return') }
  if ($ProveItBites -and $Mutant -eq 'unlisted') { $broken = [regex]::Replace($source, "(?m)^  @\{ Path = '" + [regex]::Escape($unlisted) + "'.*\r?\n", '') }
  if ($ProveItBites -and $broken -ceq $source) { throw ('install-host.ps1 no longer carries the line the mutant "' + $Mutant + '" changes, so it would prove nothing') }
  [System.IO.File]::WriteAllText((Join-Path $payload 'install-host.ps1'), $broken, (New-Object System.Text.UTF8Encoding($true)))

  Add-Case $wholeCase ''
  foreach ($path in ($contract + @('runtime-pin.ps1'))) { Add-Case ('without ' + $path) $path -Without $path }
  Add-Case 'without the database archive' 'postgresql-*-windows-x64-binaries.zip' -Without 'postgresql-0-windows-x64-binaries.zip'
  Add-Case 'a manifest that records no digest' 'records no Node digest' -Record '{ "node": "v1.2.3" }'
  Add-Case 'a manifest that records another version' 'v9.9.9' -Record $record.Replace('v1.2.3', 'v9.9.9')
  Add-Case 'a manifest that records another digest' ('0' * 64) -Record $record.Replace($digest, ('0' * 64))
  Add-Case 'a manifest cut short' 'manifest.json' -Record $record.Substring(0, 20)

  # A mutant is about the one case that exists for it. The whole payload runs beside it, so that a copy too broken to run at all cannot pass for a refusal.
  $chosen = $cases.ToArray()
  if ($ProveItBites) { $chosen = @($cases | Where-Object { $_.What -eq $wholeCase -or $_.What -eq $mutantCase }) }
  # Four at a time: a case is mostly a PowerShell starting, and there are about fifty.
  $running = New-Object 'System.Collections.Generic.Queue[object]'
  foreach ($case in $chosen) {
    if ($running.Count -ge 4) { Read-Case $running.Dequeue() }
    Start-Case $case
    $running.Enqueue($case)
  }
  while ($running.Count -gt 0) { Read-Case $running.Dequeue() }
}
finally { Remove-Item -LiteralPath $scratch -Recurse -Force -ErrorAction SilentlyContinue }

if ($ProveItBites) {
  if ($failedCases.Contains($wholeCase) -or -not $failedCases.Contains($mutantCase)) {
    Say ('the cases do not see the defect "' + $Mutant + '" they exist for: what failed is "' + ($failedCases -join '", "') + '", and it has to be "' + $mutantCase + '" alone')
    exit 1
  }
  Say ('the cases bite: "' + $mutantCase + '" fails against the mutant "' + $Mutant + '"')
  exit 0
}
if ($failures -gt 0) { Say ($failures.ToString() + ' case(s) failed'); exit 1 }
Say 'a payload with any piece missing is refused before anything is installed'
exit 0
