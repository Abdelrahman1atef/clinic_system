#Requires -Version 5.1
<#
.SYNOPSIS
  The cases for the T023/T024 qualification harness: what a row may say, and what a record must carry.

.DESCRIPTION
  079 (WP-06, T023 and T024). `qualify-clinic.ps1` produces the evidence those two rows are recorded against, on a machine that is not a runner. These
  cases drive the functions that decide what a row may say and what the record carries, with facts supplied rather than measured - a case that exercised
  a clinic would pass or fail for reasons outside the code:

    1. a row has three states, and a fourth is refused rather than written and read later as a pass or a failure;
    2. a pass rests on what was seen, never on what is still needed: a row that says passed while its evidence says "needs a printer" cannot be built;
    3. a blocked row is counted blocked and never passed, and the record names what it needs;
    4. the record carries the build - version, commit and the record it came from - because a row without its build is worthless the next release;
    5. a value that could not be read is written `not determined` with the reason, never a plausible default;
    6. every row T023 and T024 name is in the script, in its own task's table.

  `-ProveItBites` puts one defect back - the scanner row claiming passed while its evidence still says it needs a scanner - and requires the cases to go
  red against it. A case file that has never failed has never been shown to work.

  `-ProveItBites -Mutant state` puts back a row that takes its state from `$state` while its evidence still says what it needs, which only fails if the
  case resolves that variable instead of skipping the row.

  `-ProveItBites -Mutant passed-first` puts back a row written `passed` first, with a conditional `failed` after it: the case has to treat a row that can be
  passed as a pass, or the row resolves to `failed` and the rule never sees it.

  `-ProveItBites -Mutant summary` puts a different defect back - the summary counting every row as a pass - and that one breaks a different case. The run
  has to exit 1 and name the case it broke, because "something failed" is not the proof: without this second mutant the check that the *expected* case
  failed would never have run itself, and a guard nobody has watched fire is a sentence rather than a check.

  Exits 0 when every case holds, 1 otherwise. Needs nothing but a temporary directory.

  **What a zero exit means in CI.** The workflow runs this file five times, and each run answers a different question:

    1. as it ships - exits 0 only when every case held; a failing case prints its name and the count, and exits 1;
    2. `-ProveItBites` - the scanner row put back as passed, which must fail the rule that a pass cannot rest on a statement of need;
    3. `-ProveItBites -Mutant summary` - a defect that breaks a *different* case, so this run must exit 1 and say that the failing case is not the one the
       switch exists to prove. It is what proves the rule in run 2 can actually fire;
    4. `-ProveItBites -Mutant state` - a row whose state comes from `$state`, which the case can only see if it resolves that variable;
    5. `-ProveItBites -Mutant passed-first` - a row written `passed` first with a conditional `failed` after it, which the case can only see if it treats a
       row that *can* be passed as a pass.

  So a green step means "the cases held", "the cases can fail", "a failure for the wrong reason is not counted as a proof", and "the two shapes of a row
  written through a variable are both read" - and none of the five is a statement about a clinic.

  **The harness measures two rows and blocks the rest.** `qualify-clinic.ps1` drives T024-R1 and T024-R2 on any machine; the other eleven are blocked with
  what they need, and the observations that matter come from a person on a machine with the hardware. A green run of this file says the harness's rules
  hold, not that a clinic was qualified.

  **Synthetic data only.** Any run of the harness against a clinic uses fully synthetic patient records. Nothing from a real clinic goes into the
  repository, into a comment, or into a record that is handed back.
#>
param(
  [string]$RepoRoot = '',
  [switch]$ProveItBites,
  [ValidateSet('scanner', 'summary', 'state', 'passed-first')][string]$Mutant = 'scanner'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($RepoRoot -eq '') { $RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

$script:failures = 0
# Which cases failed, by name. `-ProveItBites` needs this: "something failed" is not the same as "the case this switch exists to prove failed", and a run
# that reports the truth by accident is the shape of check this whole file is written against.
$script:failedNames = @()
function Say { param([string]$Text) Write-Host $Text }
function Check {
  param([string]$Name, [bool]$Holds, [string]$Detail)
  if ($Holds) { Write-Host ('  PASS  ' + $Name) } else { Write-Host ('  FAIL  ' + $Name + ' - ' + $Detail); $script:failures = $script:failures + 1; $script:failedNames += $Name }
}

# The rows as the script writes them, read out of the file. A row whose state is one of the three variables is resolved to its name; a row whose state
# comes from somewhere else is marked as such rather than assumed to be a pass. The `-Saw` of a row that computed its evidence has no literal to read, so
# it comes back empty and the rule below skips it - which is the honest reading of a line that cannot answer the question.
function Get-RowTable {
  param([Parameter(Mandatory = $true)][string]$Path)
  $table = @()
  # The last state the file assigned to `$state`, so a row that takes its state from that variable is resolved to what the script itself will use. Five rows
  # are written that way - T023-A1, A2, A3, T024-R1 and R2 - and they are the ones a stale value would make wrong, so the rule below has to see them rather
  # than skip them.
  $lastState = ''
  # Whether any assignment above the row can pass it. The rule below exists to catch a row that *could* be passed while its evidence still says what it needs,
  # so the resolution takes the reading that gives the rule the most to look at rather than the least: a row written `passed` first, with a conditional
  # `failed` after it, must not resolve to failed and slip past. A row that can never be passed is checked as a pass anyway, and that is the right way round.
  $anyPassed = $false
  foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
    $assigned = [regex]::Match($line, '\$state\s*=\s*\$script:(Passed|Failed|Blocked)')
    if ($assigned.Success) {
      $lastState = $assigned.Groups[1].Value.ToLower()
      if ($lastState -eq 'passed') { $anyPassed = $true }
      continue
    }
    if ($line -notmatch 'New-Row ') { continue }
    $id = [regex]::Match($line, "-Id '([^']+)'").Groups[1].Value
    if ($id -eq '') { continue }
    $task = [regex]::Match($line, "-Task '([^']+)'").Groups[1].Value
    $state = [regex]::Match($line, '-State (\S+)').Groups[1].Value
    if ($state -eq '$script:Passed') { $state = 'passed' }
    elseif ($state -eq '$script:Failed') { $state = 'failed' }
    elseif ($state -eq '$script:Blocked') { $state = 'blocked' }
    elseif ($state -eq '$state' -and ($anyPassed -or $lastState -ne '')) { if ($anyPassed) { $state = 'passed' } else { $state = $lastState } }
    elseif ($state -ne 'passed' -and $state -ne 'failed' -and $state -ne 'blocked') { $state = 'from a variable' }
    $saw = [regex]::Match($line, "-Saw '([^']*)'").Groups[1].Value
    $table += [pscustomobject]@{ id = $id; task = $task; state = $state; saw = $saw }
  }
  return $table
}

$script:target = Join-Path $PSScriptRoot 'qualify-clinic.ps1'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('qualify-clinic-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work -Force | Out-Null

if ($ProveItBites) {
  # Not `$mutant`: PowerShell does not distinguish it from the `-Mutant` parameter, so the assignment would write the validated parameter and fail its
  # own ValidateSet before a line of the mutant was written. This is the `$account` clobber of #1042 in a different file.
  $mutantFile = Join-Path $work 'qualify-clinic.ps1'
  $lines = [System.IO.File]::ReadAllLines($script:target)
  $changed = 0
  if ($Mutant -eq 'scanner') {
    # The defect put back: the scanner row says passed, and its evidence still says what it needs. Everything else is the shipped script.
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match "T024-S1" -and $lines[$i] -match [regex]::Escape('-State $script:Blocked')) {
        $lines[$i] = $lines[$i].Replace('-State $script:Blocked', '-State $script:Passed')
        $changed++
      }
    }
    Say 'ProveItBites: the scanner row claims passed while its evidence says what it needs'
  }
  elseif ($Mutant -eq 'passed-first') {
    # The shape the any-passed rule exists for: a row written `passed` first, with a conditional `failed` after it that does not fire, and evidence that still
    # says what it needs. Resolved by the last assignment this row reads as `failed`, and the rule skips it; resolved by any assignment that can pass it, the
    # rule sees it. Two lines inserted above the row and its state taken from the variable - three edits, and the count below says so.
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match "T024-S1" -and $lines[$i] -match [regex]::Escape('-State $script:Blocked')) {
        $inserted = @('  $state = $script:Passed', '  if ($false) { $state = $script:Failed }')
        $lines = @($lines[0..($i - 1)]) + $inserted + @($lines[$i..($lines.Count - 1)])
        $i = $i + 2
        $lines[$i] = $lines[$i].Replace('-State $script:Blocked', '-State $state')
        $changed = 3
      }
    }
    Say 'ProveItBites: a row is written passed first, with a conditional failed after it, and evidence that says what it needs'
  }
  elseif ($Mutant -eq 'state') {
    # A row that takes its state from `$state`, above an assignment that resolves to `passed`, while its evidence still says what it needs. Without the
    # resolution in Get-RowTable this row reads as "from a variable" and the rule below skips it - which is the hole this mutant exists to prove closed.
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match "T024-S1" -and $lines[$i] -match [regex]::Escape('-State $script:Blocked')) {
        $lines[$i] = $lines[$i].Replace('-State $script:Blocked', '-State $state')
        $changed++
      }
    }
    Say 'ProveItBites: the scanner row takes its state from $state, above an assignment that resolves to passed'
  }
  else {
    # The second defect, and a different case: the summary counts every row as a pass. It breaks 'the summary counts each state', which is not the case
    # `$expected` names - and that is the point. The run below has to notice that the cases failed for a reason that proves nothing about the scanner rule.
    $counted = '$counts[$row.state] = $counts[$row.state] + 1'
    $always = '$counts[''passed''] = $counts[''passed''] + 1'
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i].Contains($counted)) {
        $lines[$i] = $lines[$i].Replace($counted, $always)
        $changed++
      }
    }
    Say 'ProveItBites: the summary counts every row as a pass'
  }
  $expectedChanges = 1
  if ($Mutant -eq 'passed-first') { $expectedChanges = 3 }
  if ($changed -ne $expectedChanges) { Say ('the defect could not be put back: ' + $changed + ' lines changed, expected ' + $expectedChanges); exit 1 }
  [System.IO.File]::WriteAllLines($mutantFile, $lines)
  $script:target = $mutantFile
}

. $script:target

function New-Facts {
  param([string]$Version = '0.1.0', [string]$Commit = '510a8c6a336a21e4b7d72e2b534679b562e0f18c')
  return @{
    measured_at = '2026-12-29T02:00:00Z'
    measured_by = 'owner'
    commit = $Commit
    address = 'https://clinic.local'
    install = [ordered]@{
      root = 'C:\Program Files\KelanCare'
      record = 'C:\ProgramData\Kelancare\Configuration\installation.json'
      version = $Version
      installed_at = '2026-12-29T01:00:00Z'
    }
    machine = [ordered]@{ edition = 'Microsoft Windows 11 Pro'; version = '10.0.26300'; build = '26300.10251'; architecture = 'AMD64' }
  }
}

Say 'a row has three states, and a fourth is refused'
$refused = $false
try { $null = New-Row -Id 'T023-A1' -Task 'T023' -Qualifies 'x' -State 'skipped' -Ran 'nothing' -Saw 'nothing' } catch { $refused = $true }
Check 'a state that is not passed, failed or blocked is refused' $refused 'a fourth state was accepted, and would be read later as one of the three'

Say 'a pass rests on what was seen, never on what is still needed'$refused = $false
try { $null = New-Row -Id 'T024-S1' -Task 'T024' -Qualifies 'a scanner feeds a document into the clinic' -State 'passed' -Ran 'nothing' -Saw 'needs a scanner attached to this machine' } catch { $refused = $true }
Check 'a row cannot say passed while its evidence says what it needs' $refused 'the row was built: a record could then quote a scanner that never ran'
$accepted = $true
try { $null = New-Row -Id 'T023-A1' -Task 'T023' -Qualifies 'a wrong password is refused' -State 'passed' -Ran 'POST /api/v1/auth/login' -Saw 'HTTP 401 errors.invalid_credentials' } catch { $accepted = $false }
Check 'and a pass with real evidence is accepted' $accepted 'a real pass was refused, which would make the rule unusable'

Say 'a blocked row is counted blocked, and the record names what it needs'
$rows = @(
  (New-Row -Id 'T023-A1' -Task 'T023' -Qualifies 'a wrong password is refused' -State 'passed' -Ran 'POST /api/v1/auth/login with a wrong password' -Saw 'HTTP 401')
  (New-Row -Id 'T023-P1' -Task 'T023' -Qualifies 'a document prints from the clinic screen' -State 'blocked' -Ran 'nothing' -Saw 'needs a printer: a page that comes out of a machine is the evidence')
  (New-Row -Id 'T024-R2' -Task 'T024' -Qualifies 'the Cairo font is served with font bytes' -State 'failed' -Ran 'GET /fonts/cairo/Cairo-Regular.ttf' -Saw 'HTTP 200; first four bytes 0x3c21444f')
)
$summary = Get-RowSummary -Rows $rows
Check 'the summary counts each state' (($summary.passed -eq 1) -and ($summary.failed -eq 1) -and ($summary.blocked -eq 1)) ('passed ' + $summary.passed + ', failed ' + $summary.failed + ', blocked ' + $summary.blocked)
$record = New-QualificationRecord -Facts (New-Facts) -Rows $rows
Check 'the record says a blocked row is not a pass' ($record -match 'A blocked row was not run on this machine and says what it needs; it is never counted as passed') 'the record does not state the rule it is written under'
Check 'and names what the blocked row needs' ($record -match 'needs a printer') 'the reason is missing, so a person reading it cannot act'
Check 'and keeps the failure sentence it saw' ($record -match '0x3c21444f') 'a failed row without what it saw cannot be fixed'
Check 'and puts each row under its own task' (($record.IndexOf('## T023') -lt $record.IndexOf('T023-P1')) -and ($record.IndexOf('T024-R2') -gt $record.IndexOf('## T024'))) 'a row is under the wrong heading'

Say 'the record carries the build it belongs to'
$record = New-QualificationRecord -Facts (New-Facts -Version '0.1.0' -Commit '510a8c6a336a21e4b7d72e2b534679b562e0f18c') -Rows $rows
Check 'the version the installation recorded is in the header' ($record -match '0\.1\.0') 'no version, so the record cannot be attached to a release'
Check 'the commit is in the header' ($record -match '510a8c6a336a21e4b7d72e2b534679b562e0f18c') 'no commit, so the record belongs to no build'
Check 'and the record it was read from' ($record -match 'installation\.json') 'the header does not say where the version came from'

Say 'a value that could not be read says so, with the reason'
$missing = Get-InstallationFacts -Root 'C:\Program Files\KelanCare' -Data (Join-Path $work 'no-such-data-root')
Check 'a version that could not be read is not determined, not a default' ($missing.version.StartsWith('not determined')) ('it wrote: ' + $missing.version)
Check 'and carries the reason' ($missing.version -match 'no version record') ('it wrote: ' + $missing.version)
$facts = New-Facts
$facts.install.version = $missing.version
$record = New-QualificationRecord -Facts $facts -Rows $rows
Check 'and the record writes it as it is' ($record -match 'not determined: there is no version record') 'the reason was lost between the facts and the record'

Say 'every row T023 and T024 name is in the script'
$text = [System.IO.File]::ReadAllText($script:target)
foreach ($id in @('T023-A1', 'T023-A2', 'T023-A3', 'T023-P1', 'T023-F1', 'T023-F2', 'T024-R1', 'T024-R2', 'T024-P2', 'T024-E1', 'T024-W1', 'T024-S1', 'T024-X1')) {
  Check ('the row ' + $id + ' is written') ($text -match ("'" + [regex]::Escape($id) + "'")) 'the row is missing, and a missing row reads as a row nobody has to do'
}
Check 'and every row says what it ran, even when it ran nothing' (([regex]::Matches($text, '-Ran ')).Count -ge 13) 'a row without what it ran cannot be told apart from one that was skipped'

Say 'the rows in the table rest on what they saw'
# The rows themselves, read out of the script, because the cases above drive the constructor and the writer with rows of their own - which is why the
# first version of this file passed against a scanner row put back as `passed`: the row was never built. This reads every row the script writes, resolves
# a state given as one of the three variables, and holds the same rule to the table that the constructor holds to a single row.
$table = Get-RowTable -Path $script:target
Check 'every row in the table has one of the three states' ((@($table | Where-Object { @('passed', 'failed', 'blocked', 'from a variable') -notcontains $_.state })).Count -eq 0) ('states found: ' + (($table | ForEach-Object { $_.state } | Sort-Object -Unique) -join ', '))
# And a row that takes its state from a variable is resolved rather than skipped: `from a variable` is a row the rule below cannot see, and the five that were
# in that state are the ones a stale value would make wrong.
$unresolved = @($table | Where-Object { $_.state -eq 'from a variable' })
Check 'no row takes its state from a variable the case cannot read' ($unresolved.Count -eq 0) ('rows that do: ' + (($unresolved | ForEach-Object { $_.id }) -join ', '))
$wrong = @($table | Where-Object { $_.state -eq 'passed' -and $_.saw.TrimStart().StartsWith('needs') })
Check 'no row says passed while its evidence says what it needs' ($wrong.Count -eq 0) ('rows that do: ' + (($wrong | ForEach-Object { $_.id }) -join ', '))
Check 'and the table is not empty' ($table.Count -ge 10) ('rows read: ' + $table.Count)

Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue

Say ''
# The other half of a case: under -ProveItBites the cases have to fail, and a run where every case held is a run that cannot see the defect. The exit is
# inverted here for the same reason `test-firewall-rule.ps1` inverts it - a mutant run that exits 1 reports "does not bite" about a case that did bite.
# And the count is turned into a string before it is joined: an Int32 on the left of `+` makes PowerShell convert the sentence to a number, which throws
# instead of printing how many cases failed.
if ($ProveItBites) {
  $expected = 'no row says passed while its evidence says what it needs'
  if ($script:failures -eq 0) {
    Say 'the cases held against the mutant: they cannot see the defect they exist for'
    exit 1
  }
  # Not "something failed": the case the mutant exists to break has to be one of the ones that failed, or this run is reporting an environment fault as a
  # proof.
  if ($script:failedNames -notcontains $expected) {
    Say ('the cases failed, but not the one this switch exists to prove: ' + ($script:failedNames -join '; ') + ' - expected ' + $expected)
    exit 1
  }
  Say ('the cases bite: ' + $script:failures.ToString() + ' failed against the mutant, including ' + $expected)
  exit 0
}
if ($script:failures -gt 0) {
  Say ($script:failures.ToString() + ' case(s) failed')
  exit 1
}
Say 'every case holds'
exit 0
