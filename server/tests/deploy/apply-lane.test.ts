import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { readManifest } from '../../src/cli/update/manifest';

/**
 * 079 (WP-06 slice 2, #1071): the apply lane, as a file.
 *
 * The lane itself cannot run here - there is no Windows machine, no installation and no PowerShell in this environment - so this suite holds the
 * properties that make it worth running there. The point of the issue was that a file read is not a file run: `apply-update.ps1` was held as a file by
 * `server/tests/update/apply-driver.test.ts` and had never executed anywhere. What this suite adds is narrower and it is deliberately not a substitute:
 * it proves the lane that does execute it still asks for the things that make the run mean something.
 */

const ROOT = path.resolve(__dirname, '../../..');
const WORKFLOW = path.join(ROOT, '.github/workflows/windows-apply.yml');
const ENTRY = path.join(ROOT, 'deploy/windows/update/verify-update.ps1');
const INTERRUPT = path.join(ROOT, 'deploy/windows/update/test-apply-interrupted.ps1');
const PACKAGE = path.join(ROOT, 'deploy/windows/update/new-update-package.ps1');

const workflow = fs.readFileSync(WORKFLOW, 'utf8');

/**
 * Where a literal sits in a file, or a sentence naming what is missing.
 *
 * `indexOf` answers -1 for "not there", and a comparison that reads that -1 as a position fails with a message about ordering when the real fault is that
 * the literal was renamed. That happened: the case reported `Expected: > 3833, Received: -1` and named nothing, and it cost a run to find out why. Every
 * position in this suite goes through here, so a missing literal is its own sentence rather than a number that looks like a place.
 */
const at = (source: string, literal: string, what: string): number => {
  const index = source.indexOf(literal);
  if (index === -1) throw new Error(`the ${what} no longer contains ${JSON.stringify(literal)}, so this case cannot say anything about its order`);
  return index;
};
const entry = fs.readFileSync(ENTRY, 'utf8');
const interrupt = fs.readFileSync(INTERRUPT, 'utf8');
const packageBuilder = fs.readFileSync(PACKAGE, 'utf8');

describe('the apply lane, as a file', () => {
  it('runs the apply through the entry point, not by calling the driver itself', () => {
    // The product gap #1071 found was that nothing on a machine passed `--driver`. A lane that called the driver directly would leave that gap open
    // and still go green, so the lane has to go through `verify-update.ps1 -Apply`, which is the path a clinic would take.
    expect(workflow).toContain('-Apply');
    expect(workflow).toContain("-Driver (Join-Path (Get-Location) 'deploy\\windows\\update\\apply-update.ps1')");
    expect(workflow).toContain('deploy\\windows\\update\\verify-update.ps1');
  });

  it('expects all six phases, in order, each done', () => {
    // Written out here rather than read from the CLI: a list that read itself would pass with a phase deleted from both sides.
    for (const phase of ['backing_up', 'stopping', 'replacing', 'migrating', 'starting', 'ready']) {
      expect(workflow).toContain(`${phase}/done`);
    }
  });

  it('requires the refusal to be exit 5 and to name the phase, and requires the journal to be unchanged', () => {
    expect(workflow).toContain("if ($code -ne 5) { throw ('the second attempt exited '");
    // The phase is read out of the journal at the moment of the kill rather than typed here. A lane that required the word `migrating` failed when the
    // machine stopped one phase later, and that is not a defect in the product: the run this case was fixed for failed that way twice - the poll saw
    // `migrating/started`, the kill landed in `starting`, and the refusal correctly named `starting`.
    expect(workflow).toContain("$named = 'the previous apply stopped in ' + $killedEntry.phase");
    expect(workflow).not.toContain("'the previous apply stopped in migrating'");
    // The comparison that makes "no phase ran" a measurement rather than a claim.
    expect(workflow).toContain('$before = (Get-FileHash -LiteralPath $journal -Algorithm SHA256).Hash');
    expect(workflow).toContain('if ($after -ne $before) { throw (');
  });

  it('ends the process that is actually in the phase, not the one that started the apply', () => {
    // #1096: `migrating` runs in the continuation, because the phases after `replacing` run in a process `replacing` starts. The apply's own pid is the wrong
    // thing to kill - it has handed over and exited by then - so the process is found by what it is running, required to be exactly one (two would mean two
    // processes finishing one update), and its tree is ended. Killing one process and leaving the child sleeping is the same defect in a new place: the child
    // would finish the phase and the journal would be stale rather than interrupted.
    expect(workflow).toContain("$_.CommandLine -match 'apply --continue'");
    // The id is resolved while the journal still says `replacing` - a whole phase, and the installer's minutes, before the one it is killed in - so the kill
    // is one `taskkill` on an id already in hand. It used to be resolved *after* the journal said `migrating/started`, and that enumeration of every
    // process on a loaded runner is what spent the hold the case depends on.
    expect(workflow).toContain("if ($continuingPid -eq 0 -and $last.phase -eq 'replacing' -and ((Get-Date) - $pidProbedAt).TotalSeconds -ge 2) {");
    expect(workflow).toContain('& taskkill /T /F /PID $continuingPid');
    // And the child, which `taskkill /T` can miss: the survivor sweep names what each remaining process is running and ends it, and the case refuses to
    // proceed while any of them is alive.
    expect(workflow).toContain('$survivors = @(Get-CimInstance Win32_Process');
    expect(workflow).toContain('if ($survivors.Count -ne 0) {');
    // Exactly one continuation, in both places it can be found: the early resolution refuses a second, and the fallback refuses anything but one.
    expect(workflow).toContain('elseif ($found.Count -gt 1) {');
    expect(workflow).toContain('if ($found.Count -ne 1) {');
    expect(workflow).toContain('processes that are part of the interrupted apply survived the kill');
    // And the task that started it is removed, by the name the CLI recorded rather than a second copy of the name in this file.
    expect(workflow).toContain('apply-continue.json');
    expect(workflow).toContain('& schtasks /delete /tn $taskName /f');
  });

  it('suspends, reads and kills inside one window, and asks the next attempt to name the phase it killed in', () => {
    // The premise of this case used to be a snapshot: the poll matched `migrating/started`, and then the process was found and killed - so between the read
    // and the kill the phase could move, and the second attempt was then refused for a phase the case never meant to interrupt. Two attempts of one run
    // proved it (411.5 s and 391.5 s of a 600 s budget, both seeing `migrating/started`, both refused in `starting`). The state the case asserts has to be
    // the state it kills: the continuation is suspended, the journal is read while it cannot move, the tree is killed, and the journal is compared with what
    // was read - so a journal that moved is reported as that instead of as a phase the refusal got wrong.
    expect(workflow).toContain('NtSuspendProcess');
    expect(workflow).toContain('$suspended = $true');
    const suspendAt = workflow.indexOf('NtSuspendProcess($target.Handle)');
    const readAt = workflow.indexOf('$killed = Get-Content -LiteralPath $journal -Raw | ConvertFrom-Json');
    const killAt = workflow.indexOf('& taskkill /T /F /PID $continuingPid');
    expect(suspendAt).toBeGreaterThan(-1);
    expect(readAt).toBeGreaterThan(suspendAt);
    expect(killAt).toBeGreaterThan(readAt);
    expect(workflow).toContain('if ($afterKill -ne $before) {');
    expect(workflow).toContain('the journal moved between the read and the kill');
    // And the phase-name assertion comes after the journal comparisons, so a state that moved is never reported as a refusal that named the wrong phase.
    const namedAt = workflow.indexOf("$named = 'the previous apply stopped in ' + $killedEntry.phase");
    const refusalHashAt = workflow.indexOf('if ($after -ne $before) {');
    expect(namedAt).toBeGreaterThan(refusalHashAt);
    expect(workflow).toContain("$killedIn = $killedEntry.phase +");
    expect(workflow).toContain("if ($killedIn -notmatch '/started$') {");
    // The harness's own claim, checked rather than assumed: the driver said it held before `migrating`, so there was a window to be killed in.
    expect(workflow).toContain("$held = ((Get-Content -LiteralPath $continueLog -Raw) -match 'HOLDING  migrating')");
    expect(workflow).toContain("if ($killedIn -ne 'migrating/started' -and -not $held) {");
  });

  it('proves the child died too, rather than inferring it from the parent', () => {
    // The parent exiting says nothing about the driver it spawned. The driver writes a marker after its delay and before the phase's own work, and the
    // lane asserts the marker never appears - twice, once right after the kill and once after the refusal. Without it, a child that survived the kill
    // and finished `migrating` would look exactly like a clean interruption.
    expect(interrupt).toContain('$env:KELANCARE_INTERRUPT_MARKER');
    expect(interrupt).toContain("Write-Host ('SURVIVED  the delay finished and the marker was written to ' + $Marker)");
    expect(workflow).toContain("$env:KELANCARE_INTERRUPT_MARKER = $marker");
    expect(workflow).toContain('if (Test-Path -LiteralPath $marker) {');
    expect(workflow).toContain('the driver had finished its hold before the kill landed');
    // The marker is cleared before the case and asserted absent after the refusal as well, so a phase that ran late cannot pass.
    expect(workflow).toContain("Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue");
    expect(workflow).toContain('the marker appeared after the refusal');
  });

  it('waits for a state, not for the driver\'s delay', () => {
    // The first version of this case asserted the marker was absent three seconds after the kill, while a driver that survived would not write it until
    // its default two minutes had passed: true of the code, false of the run, and green. The second version waited the driver's own delay plus ten seconds
    // - which made the case's verdict a matter of *timing* again, and a run in which the driver's child outlived the kill reported it as "the driver
    // survived the kill" while the journal was byte-identical. What it waits for now is the state: no process that is part of the interrupted apply is
    // alive, checked by what each process is running rather than by `taskkill /T`'s tree walk, which misses a child whose intermediate shell has exited.
    expect(interrupt).toContain('if ($env:KELANCARE_INTERRUPT_DELAY) { $DelaySeconds = [int]$env:KELANCARE_INTERRUPT_DELAY }');
    expect(workflow).toContain('$env:KELANCARE_INTERRUPT_DELAY = [string]$delay');
    expect(workflow).toContain("$_.CommandLine -match 'test-apply-interrupted\\.ps1'");
    expect(workflow).toContain('no process running the continuation or its driver is left, so nothing can finish the phase');
    expect(workflow).toContain('processes that are part of the interrupted apply survived the kill');
    // And no wait as long as the hold survives in the interruption step: the delay is the driver's, and the step no longer sleeps it out.
    //
    // The range ends at the step *after* this one. It used to end at `name: the update, applied`, which sits earlier in the file - so the slice was the
    // empty string and every assertion below it passed over nothing. That is the same defect this case exists to catch, in a test: a guard aimed at
    // nothing reads exactly like a guard that holds. The length and the anchor are what stop it coming back.
    const interruptedStep = workflow.slice(workflow.indexOf('name: an apply killed inside migrating'), workflow.indexOf('name: what the run proved'));
    expect(interruptedStep.length).toBeGreaterThan(2000);
    expect(interruptedStep).toContain('the journal says the phase began');
    expect(interruptedStep).not.toMatch(/Start-Sleep -Seconds \(\$delay/);
    // A short settle after the sweep is legitimate; a wait long enough to outlast the driver's hold is not.
    expect(interruptedStep).not.toMatch(/Start-Sleep -Seconds ([1-9]\d|[1-9]\d\d)/);
  });

  it('accepts every migration name this repository ships, and the case runs over the real ones', () => {
    // The first rule was a pattern, `^\d{14}_[A-Za-z0-9_]+$`, and it refused `0_init` - a migration this repository ships, which `prisma migrate deploy`
    // applies and which `prisma:baseline` marks applied by that name. The lane would have thrown on the first line of a healthy database. The case below
    // runs the old pattern over the names the repository actually carries, so a name the repo ships cannot be refused by a rule again without this
    // going red first.
    const migrationsDir = path.join(ROOT, 'server/prisma/migrations');
    const shipped = fs.readdirSync(migrationsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    expect(shipped).toContain('0_init');
    const imagined = /^\d{14}_[A-Za-z0-9_]+$/;
    expect(shipped.filter((name) => !imagined.test(name))).toContain('0_init');

    // So the rule is membership in that same list, derived from the tree, and the builder only refuses something that is not a name at all.
    expect(workflow).not.toContain('[A-Za-z0-9_]+$');
    expect(workflow).toContain("-LiteralPath 'server\\prisma\\migrations' -Directory");
    expect(workflow).toContain('$shipped -notcontains $text');
    expect(workflow).toContain('$applied.Count -ne $shipped.Count');
    expect(packageBuilder).not.toContain('[A-Za-z0-9_]+$');
    expect(packageBuilder).toContain("'[\\\\/]'");
  });

  it('declares the concurrency block every pull-request workflow needs (#560)', () => {
    // `tests/architecture/build-concurrency.test.ts` requires it of every workflow a pull request starts, and it was the first red on this lane: a run
    // for a head the branch has replaced holds a Windows runner for twenty minutes to answer about code nobody will merge.
    expect(workflow).toContain('group: windows-apply-${{ github.ref }}');
    expect(workflow).toContain('cancel-in-progress: true');
  });

  it('refuses a migrations capture that is not the list it asked for', () => {
    // The step died on `?schema=public`, which psql will not parse - but the defect was that whatever the capture returned was used as data. A psql
    // notice on stderr would have done the same on a working database, and the array splat then handed a warning line to `-TrustEpoch`.
    expect(workflow).toContain('-DatabaseUrl (Get-LibpqUrl $url)');
    expect(workflow).toContain("if ($history.Code -ne 0) { throw ('psql could not read the applied migrations");
    expect(workflow).toContain('psql returned a migration name this build does not ship');
    // The list reaches the builder as a file, not as a splatted array, and the builder checks the shape again on its own side.
    expect(workflow).toContain('-AppliedMigrationsFile $migrationsFile');
    expect(packageBuilder).toContain('[string]$AppliedMigrationsFile');
    expect(packageBuilder).toContain('the applied migrations are not a list of migration names');
    // And the step is named for what it does: the first name read like a certificate failure and the cause was a database URL.
    expect(workflow).toContain("name: the applied migrations from the clinic's own database, then the package built from them");
  });

  it('writes the psql invocation once, with the connection string last', () => {
    // Windows' psql does not permute its arguments. The lane's own copy read `& $psql $url -t -A -c <query>`: everything after the dbname is an "extra
    // command-line argument" and is ignored, so the query never ran, psql read an empty stdin and exited 0. The exit-code assertion passed because 0 is
    // success, and the capture was three warning lines - which the membership rule above then refused, which is the only reason the lane went red instead
    // of building a package out of nothing.
    //
    // Three files had written this call by hand and the third was the wrong one, so the invocation lives in `psql-query.ps1` and the callers call it.
    // `deploy/windows/recovery/test-cli-order.ps1` holds the same rule for the recovery proof by walking the PowerShell AST, which needs a Windows runner;
    // here it is read off the source, and the check is exercised against the broken shape so it cannot pass by matching nothing.
    const helper = fs.readFileSync(path.join(ROOT, 'deploy/windows/update/psql-query.ps1'), 'utf8');
    const call = helper
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.startsWith('$lines = @(& $Psql'));
    expect(call).toBeDefined();

    const tokens = (call as string)
      .replace(/^\$lines = @\(& \$Psql /, '')
      .replace(/\s*2>\$null\).*$/, '')
      .split(/\s+/);
    // The connection string is the last argument, and the flags are three separate words. Not because `-tAc` is wrong - psql accepts it, and
    // `prove-recovery.ps1` uses it successfully three times in this tree - but because this file should read the way the two that had it right read.
    expect(tokens[tokens.length - 1]).toBe('$DatabaseUrl');
    expect(tokens.slice(0, -1)).toEqual(expect.arrayContaining(['-t', '-A', '-c']));
    expect(tokens).not.toContain('-tAc');

    // The check bites: the shape that redded the lane is this same list with the connection string moved to the front.
    const urlFirst = ['$DatabaseUrl', ...tokens.filter((token) => token !== '$DatabaseUrl')];
    expect(urlFirst[urlFirst.length - 1]).not.toBe('$DatabaseUrl');
    expect(urlFirst[0]).toBe('$DatabaseUrl');

    // And no caller writes the invocation itself any more: the three that had one, plus the two that share this step's directory, call the file.
    const callers = ['verify-update.ps1', 'prove-update-gate.ps1', 'test-gate-room.ps1', 'test-apply-interrupted.ps1', 'new-update-package.ps1'];
    for (const name of callers) {
      const source = fs.readFileSync(path.join(ROOT, 'deploy/windows/update', name), 'utf8');
      expect(source).not.toMatch(/&\s*\$psql\b/);
    }
    expect(entry).toContain("psql-query.ps1");
    expect(workflow).toContain("deploy\\windows\\update\\psql-query.ps1");
    expect(workflow).toContain('Invoke-PsqlQuery');
  });

  it('reports the poll budget and the phase it last saw, and prints each phase duration', () => {
    // The poll has to survive `backing_up`, `stopping` and `replacing` before it can see `migrating`, and `replacing` runs the NSIS installer for real.
    // A bare "never reached migrating" would be read as a product failure when it is the budget, and the repair somebody reaches for is loosening the
    // case. So the budget is named, the failure prints the elapsed time and the last entry, and the run prints each phase's own duration - which is the
    // measurement the budget should be set from.
    expect(workflow).toContain('$pollBudgetSeconds = 600');
    expect(workflow).toContain("$lastSeen = 'no journal'");
    expect(workflow).toContain('the poll waited ');
    expect(workflow).toContain('the last entry seen was ');
    expect(workflow).toContain('=== how long each phase took');
    expect(workflow).toContain('s after the previous entry');
  });

  it('tells "no backup destination" apart from "a backup ran and failed"', () => {
    // The phase refused correctly - it will not stop the API without a backup - but it said "the backup exited 1" about a backup that never ran, and
    // the operator's next move (set a destination) was nowhere in the sentence. Both stop the update; they are different facts.
    const applier = fs.readFileSync(path.join(ROOT, 'deploy/windows/update/apply-update.ps1'), 'utf8');
    expect(applier).toContain('not-configured');
    expect(applier).toContain('has no backup destination, so it will not be stopped and replaced without one');
    expect(applier).toContain("Stop-Phase ('the backup exited ' + $code + ', so nothing was stopped and nothing was replaced')");
  });

  it('installs a clinic with a backup destination, so the first phase can take a backup', () => {
    // `backing_up` runs `clinic-recovery once`, and on an installation with no destination that answers
    // `{"event":"tick_skipped","reason":"not-configured"}`, exits 1, and the apply stops before anything is stopped - which is what this lane hit the
    // first time its apply ran a phase at all. The setup permits installing with no destination (the clinic screen then says so), so the lane has to
    // give one the way a clinic's install does: the same two environment answers the installer lane passes, and the folders created before the setup runs.
    // #1119: the lane installs with NO backup answers, because the owner's decision of 25 December is that a same-machine destination is the default.
    // So the assertion is on what the setup recorded, not on a variable the lane supplied - a default that exists on the page and not in a silent install
    // is the case that leaves every clinic one update away from being unable to update.
    expect(workflow).not.toContain('KELANCARE_BACKUP_TARGET');
    const installAt = at(workflow, 'name: the clinic, installed from the payload', 'lane');
    expect(installAt).toBeGreaterThan(-1);
    const readAt = at(workflow.slice(installAt), "$target = @(Get-Content -LiteralPath $envFile", 'step that installs the clinic') + installAt;
    const throwAt = at(workflow.slice(installAt), 'a silent install applied no default backup destination', 'step that installs the clinic') + installAt;
    expect(readAt).toBeGreaterThan(installAt);
    expect(throwAt).toBeGreaterThan(readAt);
  });

  it('makes its own module path usable before it asks for a signature', () => {
    // The gate refused with exit 4 in 0.9s on a package that was fine: `Get-AuthenticodeSignature` was "found in the module 'Microsoft.PowerShell.Security',
    // but the module could not be loaded". The lane starts this script as `powershell` from a pwsh step, so the 5.1 child inherits PowerShell 7's
    // `PSModulePath` and resolves the Core-edition copy first. The header used to say the script needed no module at all, which is why nothing here
    // imported one - a comment that told the next reader a guard was unnecessary, and was believed.
    //
    // So the file names its module directories and imports the module it uses, and the import is checked rather than assumed. `install-host.ps1:99-103`
    // and `:208-214` are the same two steps, learned from an installer whose `PSModulePath` pointed nowhere.
    const modulePathAt = at(entry, '$env:PSModulePath = $modulePath', 'entry point');
    const importAt = at(entry, "Import-Module -Name 'Microsoft.PowerShell.Security' -ErrorAction Stop", 'entry point');
    const signatureAt = at(entry, 'Get-AuthenticodeSignature -LiteralPath', 'entry point');
    expect(modulePathAt).toBeGreaterThan(-1);
    expect(importAt).toBeGreaterThan(modulePathAt);
    expect(signatureAt).toBeGreaterThan(importAt);
    expect(entry).toContain('if ($env:PSModulePath) { $modulePath = $modulePath + ');
    // A failure says which module and which path, and still refuses: the check itself is not weakened.
    expect(entry).toContain('the PowerShell module Microsoft.PowerShell.Security cannot be loaded');
    expect(entry).toContain('PSModulePath is ');
    expect(entry).not.toContain('Nothing here needs a module');
  });

  it('keeps what the apply said, and stops waiting once the apply has exited', () => {
    // The first version of this step ran the apply hidden and threw its output away, and its poll only ever looked at the clock. When the apply exited in
    // its first second without writing a journal, the lane waited the full 600s and then said "no journal" - which names neither the refusal nor the fact
    // that the process was gone. Both are cheap to keep: the output goes to a file, and a process that has exited ends the wait.
    expect(workflow).toContain('-RedirectStandardOutput $applyLog -RedirectStandardError $applyErr');
    expect(workflow).toContain('=== what the apply said');
    // And the wait ends the moment the process is gone, whatever the journal says: a run whose apply failed in `backing_up` at 11:14:02 sat until
    // 11:23:45 because the exit was only noticed when no journal existed at all.
    // #1096: an exit ends the wait only when the journal never reached the handover. The first half is *expected* to exit at `replacing/done` - the
    // continuation writes the entry this case waits for - so the old condition would have ended the wait one phase early on every run that worked.
    expect(workflow).toContain("if ($apply.HasExited -and $lastSeen -ne 'replacing/done') { $exitedEarly = $true; break }");
    const pollAt = at(workflow, 'while (((Get-Date) - $pollStarted)', 'lane');
    const journalReadAt = at(workflow.slice(pollAt), 'if (Test-Path -LiteralPath $journal) {', 'poll in the interruption case') + pollAt;
    const exitCheckAt = at(workflow, "if ($apply.HasExited -and $lastSeen -ne 'replacing/done') { $exitedEarly = $true; break }", 'lane');
    expect(journalReadAt).toBeGreaterThan(-1);
    // The journal is read first, so a run that reached `migrating` and then exited is still the interruption and not an early exit.
    expect(exitCheckAt).toBeGreaterThan(journalReadAt);
    expect(workflow).toContain('before it wrote a journal');
  });

  it('judges the applied run by the journal, and accepts a handover rather than an exit 0', () => {
    // #1096 made the apply two halves: the first hands over at `replacing` and exits - 6 when the handover was recorded, -1 when it is the termination the
    // issue records - and the continuation finishes the update. So the lane waits on the journal (`ready/done`) instead of on a process, and the exit code it
    // accepts is the one a handover can produce. A lane that still demanded 0 would fail a run that worked; one that accepted any exit would pass a run that
    // did not, which is why the journal's end state is what is asserted.
    const appliedStep = workflow.slice(workflow.indexOf('name: the update, applied'));
    expect(appliedStep).toContain("if ($lastSeen -eq 'ready/done') { $finished = $true; break }");
    expect(appliedStep).toContain('if (-not $finished) {');
    expect(appliedStep).toContain('if ($code -notin @(0, 6, -1)) {');
    // The continuation's own words are printed, because the journal says which phases ran and only the log says what they printed.
    expect(appliedStep).toContain('apply-continue.log');
    expect(appliedStep).toContain('apply-continue.exit');
    // And it no longer waits on the process, which would stop at the handover on every run that worked.
    expect(appliedStep).not.toContain('-PassThru -Wait');
    // The fourth probe: a plain node started by the entry point, beside the CLI, with no role in the apply.
    expect(entry).toContain('if ($env:KELANCARE_PROBE_BESIDE_CLI) {');
    expect(entry).toContain('-FilePath $node -ArgumentList @($env:KELANCARE_PROBE_BESIDE_CLI, $env:KELANCARE_PROBE_BESIDE_CLI_BEAT)');
    expect(appliedStep).toContain('$env:KELANCARE_PROBE_BESIDE_CLI = ');
  });

  it('names a missing literal instead of reading -1 as a position, and builds no package from the wrong file', () => {
    // The class, not the instance: a literal that is searched for and whose absence is compared as a value. Three heads in a row were red for a lane defect
    // that a sentence would have named in a second, so the helper is pinned by its own case - it throws, and it says which literal and which file.
    expect(() => at('the lane', 'a literal that is not there', 'lane')).toThrow(/no longer contains "a literal that is not there"/);
    expect(at('abc-def', 'def', 'lane')).toBe(4);

    // And the same class one step further out: a build that produced nothing must not fall back to "whatever else is in dist", because that hands the
    // package builder the previous setup and the manifest then names a version its installer does not install.
    const setupStep = workflow.slice(at(workflow, 'name: the setups one, two and three patches higher', 'lane'), at(workflow, 'name: the applied migrations from the clinic', 'lane'));
    expect(setupStep).not.toContain('Sort-Object LastWriteTime -Descending');
    expect(setupStep).toContain("throw ('the second build produced no setup named '");
    expect(setupStep).toContain("throw ('the third build produced no setup named '");
    expect(setupStep).toContain("throw ('the fourth build produced no setup named '");
  });

  it('gives every attempt a package the gate accepts, or it proves the gate and not the journal', () => {
    // #1096: the first attempt replaces the program before `migrating` is killed, so the machine reports the version that attempt applied when the second
    // attempt runs. Handed the same package, the gate refuses it as "not newer" (exit 3) before the journal is read - which is what the run on `73d4a0db`
    // did - and the case would then be passing on the gate's arithmetic while saying nothing about an interrupted apply. So each attempt gets a package
    // above the version the machine reports, and every package is built from a real setup one patch higher rather than from one that lies about its version.
    //
    // The run on `b83f2e9` is the same fault one case out: the applied case was handed `C:\pkg\v2`, the version the interruption case had already landed,
    // and the gate answered `REFUSED  the update package is for kelancare 0.1.1, and this installation is kelancare 0.1.1`. That case now runs first, on
    // the machine nothing has applied to, and the two attempts after it are handed the third and fourth packages.
    const interruptedStep = workflow.slice(at(workflow, 'name: an apply killed inside migrating', 'lane'), at(workflow, 'name: what the run proved', 'lane'));
    expect(interruptedStep).toContain("-Package', 'C:\\pkg\\v3'");
    expect(interruptedStep).toContain("-Package 'C:\\pkg\\v4'");
    expect(interruptedStep).not.toContain("-Package', 'C:\\pkg\\v2'");
    expect(workflow).toContain('KELANCARE_THIRD_SETUP');
    expect(workflow).toContain('KELANCARE_FOURTH_SETUP');
    expect(workflow).toContain("-OutputDir 'C:\\pkg\\v3'");
    expect(workflow).toContain("-OutputDir 'C:\\pkg\\v4'");
    expect(workflow).toContain("$third = $parts[0] + '.' + $parts[1] + '.' + ([int]$parts[2] + 2)");
    expect(workflow).toContain("$fourth = $parts[0] + '.' + $parts[1] + '.' + ([int]$parts[2] + 3)");
    // And one certificate for all three, or the later build's thumbprint replaces the earlier one's in the trust file and the package the lane applies is
    // refused as untrusted: exit 4, fourteen seconds in, no journal - which is what the run on `1b8322b6` did. `-Certificate` exists for exactly this case.
    expect(workflow).toContain('$certificate = New-SelfSignedCertificate');
    const packageStep = workflow.slice(at(workflow, 'name: the applied migrations from the clinic', 'lane'), at(workflow, 'name: three processes that write a heartbeat', 'lane'));
    const signed = packageStep.split('-SignInstaller').length - 1;
    // A thumbprint, not the object: the builder is started as its own process, and an object handed across that boundary arrives as its display text -
    // "Illegal characters in path" on a value that looked like a certificate in the caller. That is how this head failed first.
    const withCertificate = packageStep.split('-CertificateThumbprint $certificate.Thumbprint').length - 1;
    expect(signed).toBe(3);
    expect(withCertificate).toBe(3);
    expect(packageStep).not.toContain('-Certificate $certificate');
    expect(packageBuilder).toContain('[string]$CertificateThumbprint');
    expect(packageBuilder).toContain("Get-ChildItem -Path ('Cert:\\CurrentUser\\My\\' + $CertificateThumbprint)");
    expect(packageBuilder).toContain('without its private key');
    // The trust file is written once, by the call that owns it.
    expect(packageStep.split('update-trust.json').length - 1).toBe(1);
    // And the assertion stays strict: exit 5, the phase the machine actually stopped in named, the journal byte-identical.
    expect(interruptedStep).toContain("if ($code -ne 5) { throw ('the second attempt exited '");
    expect(interruptedStep).toContain("$named = 'the previous apply stopped in ' + $killedEntry.phase");
    expect(interruptedStep).toContain('if ($after -ne $before) { throw (');
  });

  it('ends each case with its assertions, not with a native command\'s answer', () => {
    // #1096, and the last of the lane's own failures: a case whose second attempt exits 5 on purpose ended holding `$LASTEXITCODE` = 5, and a `pwsh` step
    // that ends holding it exits with it. The run on `9783cdd` printed every assertion as passed and then failed the step with no message at all. Each case
    // now prints the value before clearing it, so the next red names the number instead of leaving it to be guessed.
    const interruptedStep = workflow.slice(at(workflow, 'name: an apply killed inside migrating', 'lane'), at(workflow, 'name: what the run proved', 'lane'));
    const appliedStep = workflow.slice(at(workflow, 'name: the update, applied\n', 'lane'), at(workflow, 'name: an apply killed inside migrating', 'lane'));
    for (const [name, step] of [['interruption', interruptedStep], ['applied', appliedStep]] as const) {
      expect(step).toContain('$global:LASTEXITCODE = 0');
      // And the reset comes after the value was said out loud, so a non-zero answer is in the log rather than silently dropped.
      const printedAt = step.indexOf("if ($LASTEXITCODE -ne 0) { Write-Host (");
      const clearedAt = step.indexOf('$global:LASTEXITCODE = 0');
      if (printedAt === -1) throw new Error(`the ${name} case no longer prints the native exit code before clearing it`);
      expect(clearedAt).toBeGreaterThan(printedAt);
    }
  });

  it('runs the successful apply first, on the machine the setup left, and the interruption last', () => {
    // Order, for two reasons that point the same way. The gate refuses a package that is not an upgrade, so a case that runs after another one has to be
    // handed a package above the version that landed - the applied case installs the second version, so the interruption case's attempts take the third
    // and the fourth. And the interruption case wrecks the machine it runs on: a journal saying the state is unknown, a program one version ahead of its
    // schema, a stopped clinic. A case that started from that would be measuring a state no clinic is meant to be in, and the lane would have to pass off a
    // deleted journal as the recovery the product actually asks for.
    //
    // It used to be the other way round, and the run on `b83f2e9` is what that cost: the applied case was handed the package the interrupted attempt had
    // already landed and the gate refused it, so the case never ran at all. A comment above the applied case said the interrupted attempt "never ran a
    // phase", which was false - it had run `replacing` - and the case had been written against the comment instead of against the machine.
    const appliedAt = at(workflow, 'name: the update, applied\n', 'lane');
    const interruptedAt = at(workflow, 'name: an apply killed inside migrating is refused', 'lane');
    expect(appliedAt).toBeLessThan(interruptedAt);
    // The applied case is handed the second package, and it says out loud what state it starts from.
    const appliedStep = workflow.slice(appliedAt, interruptedAt);
    expect(appliedStep).toContain("-Package', 'C:\\pkg\\v2'");
    expect(workflow).toContain('It runs **first**, on the machine the first setup installed');
    // The applied case's journal is kept, because the interruption case deletes the live one to start its own attempt and the reader would otherwise
    // measure the wreckage and label it "how long each phase took".
    expect(appliedStep).toContain("Copy-Item -LiteralPath $journal -Destination 'C:\\pkg\\applied-journal.json' -Force");
    expect(workflow).toContain('$measured = if (Test-Path -LiteralPath $applied)');
    // And the interruption case clears what the applied case's continuation left behind before it starts: its log, its exit code, and the task. A reader
    // that printed them without clearing them showed the previous case's words as this one's, which is what `b83f2e9`'s failure did - the applied case's
    // red was reported next to a `HOLDING migrating` line that belonged to the case after it.
    const interruptedStep = workflow.slice(interruptedAt, at(workflow, 'name: what the run proved', 'lane'));
    expect(interruptedStep).toContain("'C:\\ProgramData\\Kelancare\\apply-continue.log', 'C:\\ProgramData\\Kelancare\\apply-continue.exit'");
    expect(interruptedStep).toContain('$previousTask');
    expect(interruptedStep).toContain('& schtasks /delete /tn $previousTask /f');
  });

  it('holds the interruption in the phase the journal has already recorded as started', () => {
    // `apply.ts` writes `state: started` before it runs a phase, so the sleep has to be in front of the phase's work and not after it. A sleep placed
    // after the driver's own step would leave the journal saying `done` and the refusal would never fire.
    expect(interrupt).toContain("if ($Phase -eq 'migrating')");
    expect(interrupt).toContain('Start-Sleep -Seconds $DelaySeconds');
    const sleepAt = interrupt.indexOf('Start-Sleep -Seconds $DelaySeconds');
    const markerAt = interrupt.indexOf('SURVIVED  the delay finished');
    // #1096: the call names `$PhaseDriver`, which is the real driver unless the environment redirects one phase. The property this case exists for is the
    // order - sleep, marker, call - and it does not care which variable the call names, only that the call is the last of the three.
    const realCall = interrupt.indexOf('& powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $PhaseDriver $Phase -Package $Package');
    // Each literal is asserted present before any position is compared. `indexOf` answers -1 for "not there", and a comparison that reads that -1 as a
    // position fails with a message about ordering when the real fault is that the harness was renamed - which is what happened when the call line gained
    // a variable: the case reported `Expected: > 3833, Received: -1` and named nothing. A missing literal is now its own sentence.
    for (const [name, at, literal] of [
      ['the sleep', sleepAt, 'Start-Sleep -Seconds $DelaySeconds'],
      ['the marker', markerAt, 'SURVIVED  the delay finished'],
      ['the phase call', realCall, '-File $PhaseDriver $Phase -Package $Package'],
    ] as const) {
      if (at === -1) throw new Error(`the harness no longer contains ${name} (${literal}), so this case cannot say anything about its order`);
    }
    expect(realCall).toBeGreaterThan(sleepAt);
    // The marker is written after the delay and before the phase: a marker before the sleep would prove nothing about surviving into the phase.
    expect(markerAt).toBeGreaterThan(sleepAt);
    expect(realCall).toBeGreaterThan(markerAt);
  });

  it('runs the installer from one file only, and that file records the phase it ran', () => {
    // The harness this replaces ran `replacing` itself and never recorded it: the journal kept `replacing/started` for a phase that had finished, so the lane
    // read a finished phase as an unfinished one - a harness that reports work as pending when it is done. The experiment it existed for is answered (an
    // installer run from a scheduled task did not save the apply's CLI), and the architecture replaced the question: the phases after `replacing` now run in a
    // process `replacing` starts, so no harness needs to rearrange that phase to ask anything.
    //
    // The rule that keeps the gap closed is not a shared function but a fact about the tree: the real driver is the only file in this folder that runs the
    // installer, so it is the only file that can run a phase without recording it.
    const folder = path.join(ROOT, 'deploy/windows/update');
    const scripts = fs.readdirSync(folder).filter((name) => name.endsWith('.ps1'));
    const runsTheInstaller = scripts.filter((name) => fs.readFileSync(path.join(folder, name), 'utf8').includes('/SKIPSCHEMA'));
    expect(runsTheInstaller).toEqual(['apply-update.ps1']);
    expect(fs.existsSync(path.join(folder, 'test-apply-detached-installer.ps1'))).toBe(false);
    // Not the name in a comment - the read. A harness that reads it again is a harness that can rearrange the phase again.
    expect(interrupt).not.toContain('$env:KELANCARE_REAL_DRIVER_REPLACING');
    // The record is written by the process that finished the phase, with the note the handover needs, in the same call.
    const applier = fs.readFileSync(path.join(folder, 'apply-update.ps1'), 'utf8');
    expect(applier).toContain('Complete-Phase -Note $PhaseNote');
    // Except for the handover (#1096): `replacing/done` is the successor's entry now, because the driver that used to write it is the process the
    // installer ends. The driver waits for that entry and carries the successor's note onto it, and the note's own words live in the CLI that writes it.
    expect(applier).not.toContain("$PhaseNote = 'continued by task '");
    expect(applier).toContain('Set-PhaseNote -Note $handoverNote');
    const successor = fs.readFileSync(path.join(ROOT, 'server/src/cli/update/cli.ts'), 'utf8');
    expect(successor).toContain('HANDOVER_NOTE_PREFIX');
  });

  it('takes the entry point into the apply only through a flag that needs a driver', () => {
    expect(entry).toContain('[switch]$Apply');
    expect(entry).toContain("[string]$Driver = ''");
    expect(entry).toContain('Refuse \'the apply was not told which driver runs the platform steps, so nothing was touched\' 2');
    // And the command is the only thing the switch changes: the same package, installation, signature and migrations go to both.
    expect(entry).toContain("$command = 'verify'");
    expect(entry).toContain("if ($Apply) { $command = 'apply' }");
  });

  it('signs the manifest over the bytes it wrote, and signs the installer it actually ships', () => {
    // A signature made over a string that is then serialised differently is the mismatch the gate reports as `manifest-signature-mismatch`, and the
    // digest has to be the digest of the file in the package, after any signing of it.
    const digestAt = at(packageBuilder, '$digest = (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256)', 'package builder');
    const signAt = at(packageBuilder, 'Set-AuthenticodeSignature -LiteralPath $installerPath', 'package builder');
    expect(signAt).toBeGreaterThan(-1);
    expect(digestAt).toBeGreaterThan(signAt);
    expect(packageBuilder).toContain('[System.IO.File]::ReadAllBytes($manifestPath)');
  });

  it('writes the manifest in the shape the product reads it in, and the reader is the judge', () => {
    // The builder cannot run here, so the shape it writes is pinned literally: `from` is a **list of sets**, because `manifest.ts` runs
    // `schema.from.every(isStringArray)`, and a flat list of names fails every element. Written flat, the package is refused as untrusted with exit 4
    // before the gate looks at the signature, the digest or the migrations - which is what the first run of this lane found.
    expect(packageBuilder).toContain('from = @(, @($AppliedMigrations))');
    expect(packageBuilder).not.toContain('from = @($AppliedMigrations)');

    // And the reader decides, not this suite's idea of the format: a builder tested against its own copy of the shape is the defect that produced the
    // flat list in the first place. Both forms are put in front of `readManifest`, the function the gate uses.
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-manifest-'));
    try {
      const installer = Buffer.from('the installer this package carries');
      const digest = createHash('sha256').update(installer).digest('hex');
      const base = { product: 'kelancare', version: '0.2.0', trust_epoch: 1, installer: { file: 'KelanCare-Setup-0.2.0.exe', sha256: digest }, released_at: '2026-12-30T09:00:00Z' };

      const setsDir = path.join(scratch, 'sets');
      fs.mkdirSync(setsDir);
      fs.writeFileSync(path.join(setsDir, 'KelanCare-Setup-0.2.0.exe'), installer);
      fs.writeFileSync(path.join(setsDir, 'manifest.json'), JSON.stringify({ ...base, schema: { from: [['20261228180000_stock_holds']], to: '20261230090000_inventory' } }));
      const sets = readManifest(setsDir);
      expect(sets.ok).toBe(true);

      const flatDir = path.join(scratch, 'flat');
      fs.mkdirSync(flatDir);
      fs.writeFileSync(path.join(flatDir, 'KelanCare-Setup-0.2.0.exe'), installer);
      fs.writeFileSync(path.join(flatDir, 'manifest.json'), JSON.stringify({ ...base, schema: { from: ['20261228180000_stock_holds'], to: '20261230090000_inventory' } }));
      const flat = readManifest(flatDir);
      // The refusal is read through its own field rather than narrowed from `ok`: the point of the case is the message the gate would print, not the
      // union's shape, and the reader's own type is what decides which field exists.
      const flatMessage = (flat as { refusal?: { message: string } }).refusal?.message ?? 'the flat form was accepted as a package';
      expect(flat.ok).toBe(false);
      expect(flatMessage).toContain('schema section');
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
});
