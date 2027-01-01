#!/usr/bin/env node
/**
 * 079 (WP-06 slice 1): `kelancare-update verify`, the gate an update package must pass before anything is stopped, backed up or replaced.
 *
 *   kelancare-update verify --package "C:\ProgramData\Kelancare\Updates\0.2.0"
 *
 * One line on stdout and one exit code, and nothing else - no service touched, nothing written outside `Updates\`:
 *
 *   0  ACCEPTED  the package is signed by a certificate this machine trusts, and this installation can start from the schema it declares
 *   3  REFUSED   the package is trustworthy, and this installation cannot take it (no certificate configured, another product or version,
 *                a schema it cannot start from, not enough room)
 *   4  REFUSED   the package cannot be trusted (no signature, a signer this machine does not trust, a manifest that does not match its
 *                signature, an installer that does not match its digest, a signature under an older trust epoch)
 *
 * The order the checks run in is the contract, not an implementation detail (`spec.md` §5): the package's own shape and digest first, then the trust
 * file, then the two signatures, and only then - with the manifest's bytes proven to be the bytes that were signed - the facts it carries. A manifest
 * whose signature does not verify is never read for its schema.
 *
 * The platform's signature verdict is trusted as an input, not re-derived here: this file does not read a certificate or check a signature, and it cannot
 * tell a verdict a genuine `verify-update.ps1` produced from one written by somebody else. What it does check is that the verdict is about *this*
 * package - it carries the digest of the manifest it was computed over, and the gate recomputes that digest from the package it was handed. That closes
 * replay: a verdict for one package cannot be used to pass another. It is not authentication of the verdict itself, which is the platform's answer and
 * is trusted as such.
 *
 * Everything the platform has to answer - what `Get-AuthenticodeSignature` and `SignedCms` said, the applied migration history, the free space it can
 * measure better than this can - arrives as flags from `deploy/windows/update/verify-update.ps1`. This file decides, and decides the same way on a
 * developer's Linux box as on a clinic's Windows machine, which is what makes the acceptance table a test suite rather than a Windows-only hope.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { evaluateProduct, manifestDigest, PRODUCT, readManifest, type UpdateManifest } from './manifest';
import { notReady, type Refusal } from './refusal';
import { bindSignatureToPackage, evaluateSignature, type SignatureState } from './signature';
import { evaluateTrustEpoch, readTrust } from './trust';
import { evaluateFreeSpace, evaluateSchema, evaluateVersion, PRODUCT_INSTALLED, readFreeBytes, readInstalledVersion } from './machine';
import {
  applyPackage, HANDOVER_AFTER, HANDOVER_NOTE_PREFIX, handoverPending, handoverRecorded, handoverStalled, journalPathFor, journalUnreadable,
  PHASES_AFTER_HANDOVER, readJournal, refusalFor, successorAction, writeJournal, type ApplyPhase, type Journal,
} from './apply';
import { CONTINUATION_TASK, createContinuation, continuationPlan, removeContinuation, type Continuation } from './handover';
import { fenceCommand, type FenceOutcome } from './fence';
import { performRelocation, relocatedArgs, relocationPlan, sweepStaleCopies } from './relocate';
import { spawnSync } from 'child_process';

import { evaluateLicence, type LicenceFact, type LicenceOverride } from './licence';

export interface VerifyInputs {
  /** `...\Updates\<version>`: the package. */
  packageDir: string;
  /** The installation's own folder, where its `package.json` carries the installed version. */
  installationDir: string;
  /** `...\Configuration`: where `update-trust.json` lives. */
  configurationDir: string;
  /** What the platform's signature checks found. Passed in so that this decision never depends on being on Windows. */
  signature: SignatureState;
  /** The applied migration names, oldest first. Empty is a refusal, not "no opinion". */
  appliedMigrations: readonly string[];
  /** Free space on the volume holding the package. Measured here when the platform did not measure it. */
  freeBytes?: number;
  /**
   * 079 (licence): what this installation's licence permits, passed in like `signature` so the decision never depends on a database. Undefined is
   * "no opinion" - a hosted installation has no licence surface - and the desktop gate always states one, from `licence-status`.
   */
  licence?: LicenceFact;
}

export type Verdict = {
  code: 0 | 3 | 4;
  line: string;
  /** Set when a lapsed installation was let through because the package is a security fix. The journal records it, so the record says why. */
  override?: LicenceOverride;
};

const accepted = (manifest: UpdateManifest, override: LicenceOverride | null = null): Verdict => ({
  code: 0,
  line: override === null
    ? `ACCEPTED  ${manifest.product} ${manifest.version} can be applied to this installation`
    // Named in the gate's own line as well as in the journal: the line is what a person pastes into a message, and "why did this clinic get an update
    // it had stopped paying for" has to be answerable from it.
    : `ACCEPTED  ${manifest.product} ${manifest.version} can be applied to this installation as a security fix, after the paid period ended (${override.reason})`,
  ...(override === null ? {} : { override }),
});

const refused = (refusal: Refusal): Verdict => ({ code: refusal.code, line: `REFUSED  ${refusal.message}` });

/** The whole decision, as one function of what was read. Every refusal in `spec.md` §4.3 is a branch here. */
export const verify = (inputs: VerifyInputs): Verdict => {
  // 1. The package itself: present, readable, and the installer is the one its manifest describes.
  const read = readManifest(inputs.packageDir);
  if (!read.ok) return refused(read.refusal);
  const manifest = read.manifest;

  // 2. What this machine will accept an update from. Absent means refuse, which is the state of every clinic machine today.
  const trustRead = readTrust(inputs.configurationDir);
  if (!trustRead.ok) return refused(trustRead.refusal);
  const trust = trustRead.trust;

  // 3. The manifest's own signature, then the installer's. Before any fact in the manifest is used.
  const signature = evaluateSignature(inputs.signature, trust);
  if (signature) return refused(signature);

  // 4. Signed under an epoch older than this machine accepts: the package's trust is out of date.
  const epoch = evaluateTrustEpoch(manifest.trust_epoch, trust);
  if (epoch) return refused(epoch);

  // 5. This installation: its version, whether the package is even for it, and whether it is newer.
  const installed = readInstalledVersion({ configurationDir: inputs.configurationDir, installationDir: inputs.installationDir });
  if (!installed.ok) return refused(installed.refusal);

  const product = evaluateProduct(manifest, { product: PRODUCT_INSTALLED, version: installed.version });
  if (product) return refused(product);

  const version = evaluateVersion(manifest, installed.version);
  if (version) return refused(version);

  // 6. The licence: a lapsed paid period closes updates, and a security fix is the one thing it lets through. Placed after the package's own checks
  // on purpose - a package that cannot be trusted, is for another product or cannot start from this schema is refused for that reason, and a lapse
  // has nothing to say about it.
  const licence = evaluateLicence(inputs.licence, manifest);
  if ('refusal' in licence) return refused(licence.refusal);

  // 7. The database's applied history, as a set that must equal one the package names.
  const schema = evaluateSchema(manifest, inputs.appliedMigrations);
  if (schema) return refused(schema);

  // 8. Room to do it in.
  let freeBytes = inputs.freeBytes;
  if (freeBytes === undefined) {
    const measured = readFreeBytes(inputs.packageDir);
    if (!measured.ok) return refused(measured.refusal);
    freeBytes = measured.bytes;
  }
  const space = evaluateFreeSpace(freeBytes);
  if (space) return refused(space);

  return accepted(manifest, licence.override);
};

const USAGE =
  'usage: kelancare-update verify --package <dir> [--installation <dir>] [--configuration <dir>] [--signature <file>] [--migrations <file>] [--free-bytes <n>]\n'
  + '       kelancare-update apply  --package <dir> --driver <script> [--journal <file>] [the same verify flags]\n'
  + '       kelancare-update apply  --continue --package <dir> --driver <script> [--journal <file>]   the phases after replacing, run by the handover\n'
  + '       kelancare-update fence  stop the clinic and verify every service answered STOPPED';

interface Flags {
  packageDir?: string;
  installationDir?: string;
  configurationDir?: string;
  signatureFile?: string;
  migrationsFile?: string;
  freeBytes?: number;
  driver?: string;
  journalFile?: string;
  /** The second half: the phases after `replacing`, with no gate, because the first half passed it and the installation now reports the new version. */
  continuing?: boolean;
  error?: string;
}

const parseFlags = (argv: readonly string[]): Flags => {
  const flags: Flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    const take = (): string | undefined => {
      index += 1;
      return value;
    };
    switch (flag) {
      case '--package':
        flags.packageDir = take();
        break;
      case '--installation':
        flags.installationDir = take();
        break;
      case '--configuration':
        flags.configurationDir = take();
        break;
      case '--signature':
        flags.signatureFile = take();
        break;
      case '--migrations':
        flags.migrationsFile = take();
        break;
      case '--driver':
        flags.driver = take();
        break;
      case '--journal':
        flags.journalFile = take();
        break;
      case '--continue':
        flags.continuing = true;
        break;
      case '--free-bytes': {
        const raw = take();
        const parsed = Number(raw);
        flags.freeBytes = Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
        if (flags.freeBytes === undefined) flags.error = `--free-bytes needs a number, and was given ${String(raw)}`;
        break;
      }
      default:
        flags.error = `the update gate does not know the flag ${flag}`;
    }
    if (flags.error) return flags;
  }
  return flags;
};

/**
 * How the driver is started. A PowerShell script is run **by** PowerShell: executing a `.ps1` directly lets Windows pick the program from the file
 * association, which is a per-machine setting a clinic's computer may not have - and the failure then looks like a missing driver rather than a
 * machine configured differently. Anything else is started as itself, which is what a fixture or a compiled driver needs.
 */
export const driverInvocation = (driver: string, phase: string, packageDir: string): { file: string; args: string[] } =>
  /[.]ps1$/i.test(driver)
    // `-Package`, not `--package`: PowerShell binds a parameter by the name it is given, and which token form its parser reads as a parameter is
    // the host's business. This file's own flags use `--package` because they are parsed here; a driver's arguments are bound by PowerShell, so they
    // use the form PowerShell documents.
    ? { file: 'powershell', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', driver, phase, '-Package', packageDir] }
    : { file: driver, args: [phase, '--package', packageDir] };

const readJson = <T>(file: string): { ok: true; value: T } | { ok: false; message: string } => {
  try {
    return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) as T };
  } catch {
    return { ok: false, message: file };
  }
};

/** What the command reaches outside itself for. Injected so that a case can drive both of the fence's answers without a service control manager. */
export interface CommandDeps {
  fence: () => Promise<FenceOutcome>;
}

/**
 * Prepare the successor that runs the phases after `replacing` (#1096): created here, before anything is stopped, and started by the driver **before it runs
 * the installer**, so that whatever ends the installer cannot end the thing that continues the update.
 *
 * Preparing it first is the whole point. A successor started after the installer finishes would have to be started by the process the installer ends, and
 * that process is the one this exists to stop relying on - the lane measured it: the journal stopped at `replacing/started`, every service stopped, and no
 * continuation process was ever created. And a machine that cannot prepare one must not be replaced at all: an installation that is replaced and cannot be
 * migrated is worse than one that was never touched, so the refusal comes here, before `backing_up`, and it says why.
 *
 * `version` is the condition the successor waits on: the installation record has to report this version before the phases after `replacing` run, and the
 * record is written by the installer at the end of a successful install, so nothing half-replaced can satisfy it.
 *
 * Null means refused, and the sentence has already been printed.
 */
const prepareSuccessor = (input: {
  journalFile: string;
  installationDir: string;
  configurationDir: string;
  version: string;
  packageDir: string;
  driver: string;
}): Continuation | null => {
  // The program that runs the second half is the one that was just installed: its own node, its own CLI, its own driver. The old version must not finish the
  // new version's update, for the same reason `migrating` already prefers the installed `schema.ps1` to the copy the driver was started from.
  const node = path.join(input.installationDir, '..', 'node', 'node.exe');
  const cli = path.join(input.installationDir, 'dist', 'cli', 'update', 'cli.js');
  if (!fs.existsSync(node) || !fs.existsSync(cli)) {
    process.stdout.write(`STOPPED  the installation carries no program to run the phases after ${HANDOVER_AFTER} (looked for ${node} and ${cli}), and it will not be replaced without one: nothing was stopped\n`);
    return null;
  }
  const plan = continuationPlan({
    journalFile: input.journalFile,
    node,
    cli,
    packageDir: input.packageDir,
    // The driver the caller named. In a clinic that is the installed one, so after the replacement the successor runs the new driver; the copy in %TEMP%
    // rewrites its own `--driver` to point at itself, and the caller's value is carried across the relocation for exactly this.
    driver: process.env.KELANCARE_APPLY_DRIVER ?? input.driver,
    installationDir: input.installationDir,
    configurationDir: input.configurationDir,
    version: input.version,
  });
  const created = createContinuation(plan);
  if (!created.ok) {
    process.stdout.write(`STOPPED  the phases after ${HANDOVER_AFTER} have to run in another process and one could not be prepared (${created.message}), so nothing was stopped and nothing was replaced\n`);
    return null;
  }
  process.stdout.write(`HANDOVER  the phases after ${HANDOVER_AFTER} will be run by the scheduled task ${plan.taskName}, because a process cannot be trusted to survive being replaced\n`);
  return plan;
};

/**
 * The command. One line on stdout, whatever the answer; the exit code is the answer a script reads.
 *
 * The only dispatcher (#1075): every verb the usage names is answered here, so a caller that imports this and a caller that starts the program are told
 * the same thing. It returns a promise because the fence polls the service control manager; the other verbs have nothing to wait for.
 */
export const main = async (argv: readonly string[], deps: CommandDeps = { fence: fenceCommand }): Promise<number> => {
  const [command, ...rest] = argv;
  if (command === 'fence') {
    // The fence is the restore's own (`recovery/writers.ts`), not a second implementation: one answer to "is this clinic stopped" on a machine.
    const outcome = await deps.fence();
    process.stdout.write(`${outcome.line}\n`);
    return outcome.code;
  }
  if (command !== 'verify' && command !== 'apply') {
    process.stdout.write(`REFUSED  ${USAGE}\n`);
    return 3;
  }

  const flags = parseFlags(rest);
  // A caller fault, not a verdict on the package: refused rather than guessed at, because guessing here means skipping a check.
  if (flags.error) {
    process.stdout.write(`REFUSED  ${flags.error}\n`);
    return 3;
  }
  if (!flags.packageDir) {
    process.stdout.write(`REFUSED  the update gate was not told which package to verify: ${USAGE}\n`);
    return 3;
  }

  const programData = process.env.ProgramData ?? process.env.PROGRAMDATA ?? '';
  const configurationDir = flags.configurationDir ?? path.join(programData, 'Kelancare', 'Configuration');
  const installationDir = flags.installationDir ?? path.join(programData, 'Kelancare', 'Host');
  // One journal per installation, under the data root: not inside the package, which is per version and is overwritten by the phase the journal records.
  const journalFile = flags.journalFile ?? journalPathFor(programData);
  // The two halves of an apply (#1096). The first half is the gate and the phases up to and including `replacing`; the second half is everything after it,
  // and it runs in a process the first half started rather than in the one that was replaced.
  const continuing = command === 'apply' && flags.continuing === true;
  // 079 (licence): why a lapsed clinic is taking this package, carried from the gate to the journal that `applyPackage` writes. Declared here rather than
  // inside the gate's block because the journal is written after it - and it stays undefined for every ordinary update, so nothing is written that says
  // anything about a licence when none was involved.
  let licenceOverride: { kind: string; version: string; reason: string } | undefined;

  if (continuing) {
    // No gate here, and not because it is inconvenient: by now the installation reports the package's own version, so `evaluateVersion` would refuse the
    // update this process is in the middle of. The first half passed the gate before anything was stopped, and what the second half requires instead is that
    // the journal is in the state a handover leaves - `replacing` finished, nothing after it entered.
    const read = readManifest(flags.packageDir);
    if (!read.ok) {
      const verdict = refused(read.refusal);
      process.stdout.write(`${verdict.line}\n`);
      return verdict.code;
    }
    const journal = readJournal(journalFile);
    if (journalUnreadable(journalFile)) {
      process.stdout.write(`STOPPED  the journal at ${journalFile} cannot be read, so this machine's state is unknown: recover it with the restore path\n`);
      return 5;
    }
    if (journal !== null && (journal as Journal).package_version !== read.manifest.version) {
      process.stdout.write(`STOPPED  the journal at ${journalFile} is for ${(journal as Journal).package_version} and this continuation is for ${read.manifest.version}: nothing was touched\n`);
      return 5;
    }
    // The gated handover (#1096). The successor is started **before** the installer, so the journal it finds says `replacing/started` and the installation
    // may not report the package's version yet - or ever, if the installer failed. What the wait found is recorded here, once, because one transition has
    // one writer: `replacing/done` is the successor's entry now, not the driver's, and a driver that wrote it too would be a journal with two answers.
    if (handoverPending(journal)) {
      const installedNow = readInstalledVersion({ configurationDir, installationDir });
      const reports = installedNow.ok ? installedNow.version : null;
      if (reports !== read.manifest.version) {
        const note = installedNow.ok
          ? `the installation reports ${reports} and the package is ${read.manifest.version}, so the replacement did not land and the phases after replacing have not run`
          : `the installation's version could not be read (${installedNow.refusal}), so the replacement cannot be shown to have landed and the phases after replacing have not run`;
        writeJournal(journalFile, {
          package_version: read.manifest.version,
          entries: [...(journal as Journal).entries, { phase: HANDOVER_AFTER, state: 'failed', at: new Date().toISOString(), note }],
        });
        process.stdout.write(`FAILED  replacing: ${note}\n`);
        return 8;
      }
      writeJournal(journalFile, {
        package_version: read.manifest.version,
        entries: [...(journal as Journal).entries, {
          phase: HANDOVER_AFTER,
          state: 'done',
          at: new Date().toISOString(),
          note: `${HANDOVER_NOTE_PREFIX}${CONTINUATION_TASK}, which was started before the installer ran and waited for the installation to report ${read.manifest.version}`,
        }],
      });
      process.stdout.write(`HANDOVER  the installation reports ${read.manifest.version}, so replacing is recorded as done and the phases after it run here\n`);
    } else if (!handoverStalled(journal)) {
      const last = journal === null || journal.entries.length === 0 ? undefined : journal.entries[journal.entries.length - 1];
      process.stdout.write(`STOPPED  there is no replaced program to continue: the journal at ${journalFile} says ${last === undefined ? 'nothing' : `${last.phase}/${last.state}`}, so this is not a handover and nothing was touched\n`);
      return 5;
    }
  } else {
    if (!flags.signatureFile) {
      // Without the platform's signature verdict there is nothing to verify, and "assume it is signed" is the one assumption this gate exists to refuse.
      process.stdout.write('REFUSED  the update gate was not told what the signature check found, so nothing can be verified\n');
      return 3;
    }
    const signature = readJson<SignatureState>(flags.signatureFile);
    if (!signature.ok) {
      process.stdout.write(`REFUSED  the signature verdict at ${signature.message} could not be read\n`);
      return 3;
    }

    // The verdict is bound to the manifest's bytes before it is used for anything: the file is an input from outside this decision, and a verdict with no
    // digest, or one for different bytes, is not a verdict about the package this gate was pointed at.
    // Bound only when there are bytes to bind to. A package with no manifest has nothing for a verdict to describe, and the refusal a person should see is
    // this product's own ("the update package has no manifest.json") rather than a sentence about binding: `test-gate-room.ps1` builds a manifest-less
    // package on purpose, and a version of this check that refused first turned that instrument into a red that hid the rows it exists to prove.
    const digest = manifestDigest(flags.packageDir);
    if (digest.ok) {
      const binding = bindSignatureToPackage(signature.value, digest.sha256);
      if (binding !== null) {
        process.stdout.write(`REFUSED  ${binding.message}\n`);
        return 4;
      }
    }

    if (!flags.migrationsFile) {
      process.stdout.write('REFUSED  the update gate was not told which migrations this database has applied, so nothing can be verified\n');
      return 3;
    }
    const migrations = readJson<unknown>(flags.migrationsFile);
    if (!migrations.ok) {
      process.stdout.write(`REFUSED  the applied migrations at ${migrations.message} could not be read\n`);
      return 3;
    }
    if (!Array.isArray(migrations.value) || !migrations.value.every((name) => typeof name === 'string' && name.length > 0)) {
      process.stdout.write(`REFUSED  the applied migrations at ${flags.migrationsFile} are not a list of migration names\n`);
      return 3;
    }

    const verdict = verify({
      packageDir: flags.packageDir,
      installationDir,
      configurationDir,
      signature: signature.value,
      appliedMigrations: migrations.value as string[],
      freeBytes: flags.freeBytes,
    });
    process.stdout.write(`${verdict.line}\n`);
    // Apply re-runs the gate rather than trusting an earlier verdict, and refuses before it writes anything when the package is not acceptable.
    if (verdict.code !== 0 || command === 'verify') return verdict.code;
    licenceOverride = verdict.override;
  }

  if (!flags.driver) {
    process.stdout.write('STOPPED  the apply was not told which driver runs the platform steps, so nothing was touched\n');
    return 5;
  }

  // The successor this run prepared, if any: it is what makes the handover possible, and what `handOver` below is asked about.
  let continuation: Continuation | null = null;

  // The manifest was read and its signature verified by the gate above, so its version is the one that was proven, not one read again here.
  const packageVersion = (readManifest(flags.packageDir) as { ok: true; manifest: UpdateManifest }).manifest.version;

  if (!continuing) {
    // Before anything runs, and only here: an apply that runs out of the installation cannot replace the files it is running from (#1096). The copy is
    // what performs the replacement, and it re-runs the gate above on the way in - the same package, the same installation, the same verdict.
    const relocation = relocationPlan({
      platform: process.platform,
      execPath: process.execPath,
      cliFile: __filename,
      installationDir,
      driver: flags.driver,
      tempDir: os.tmpdir(),
      runId: `${process.pid}-${Date.now()}`,
      alreadyRelocated: process.env.KELANCARE_APPLY_RELOCATED === '1',
    });
    if (relocation) {
      sweepStaleCopies(os.tmpdir(), relocation.root);
      performRelocation(relocation, { execPath: process.execPath });
      // Said out loud, because this is the fact that explains the whole change: the run that replaces the program is not the program being replaced.
      process.stdout.write(`RELOCATED  the apply runs from ${relocation.root}, because replacing overwrites ${relocation.appRoot} and a process cannot replace the files it is running from\n`);
      const copied = spawnSync(relocation.node, [relocation.cli, command, ...relocatedArgs(rest, flags.driver, relocation.driver)], {
        stdio: 'inherit',
        // The copy is given the driver the caller named, because the copy's own `--driver` now points at a copy of it in %TEMP%: the successor has to run the
        // driver the installation was given, which after the replacement is the installed one, not a file in a temporary folder that may be swept.
        env: { ...process.env, KELANCARE_APPLY_RELOCATED: '1', KELANCARE_APPLY_DRIVER: flags.driver },
      });
      if (copied.error) {
        process.stdout.write(`STOPPED  the relocated apply could not start: ${copied.error.message}\n`);
        return 5;
      }
      // The copy's answer is this command's answer, including a death by signal: nothing here ran a phase, so nothing here has an opinion about them.
      return copied.status ?? 5;
    }

    // The refusal the run would give, asked before anything is prepared: a machine whose journal already refuses must not have a scheduled task created and
    // deleted on the way to being told so.
    const refusal = journalUnreadable(journalFile)
      ? `the journal at ${journalFile} cannot be read, so this machine's state is unknown: recover it with the restore path`
      : refusalFor(readJournal(journalFile), packageVersion);
    if (refusal !== null) {
      process.stdout.write(`STOPPED  ${refusal}\n`);
      return 5;
    }
    // Windows only: the phases exist only there, and on a developer's Linux box a fixture replaces nothing, so there is no second half to hand to.
    // A run resumed at `ready` prepares no successor: there is nothing left to hand over, and the phase it is about to run is the last one (#1096 review).
    switch (successorAction(process.platform, readJournal(journalFile))) {
      case 'prepare': {
        const successor = prepareSuccessor({
          journalFile, installationDir, configurationDir, packageDir: flags.packageDir, driver: flags.driver, version: packageVersion,
        });
        if (successor === null) return 5;
        continuation = successor;
        break;
      }
      case 'clear': {
        // A machine that died inside `ready` can still have the previous attempt's continuation registered, and an operator running the resume by hand
        // would then append to the same journal as the timer - the one place where the single-writer property this design rests on did not hold (#1096
        // review). The task is removed before the phase runs, and the line says what `schtasks` answered.
        //
        // What the removal does not do: it cannot stop a continuation that is already inside the gate, which keeps appending to the journal until it
        // finishes, and nothing in this file serialises two writers. The delete narrows the window and is all it does - `writeJournal` makes each append
        // atomic and does not make two appenders safe. A lock or a single-owner claim would be the property itself; it is tracked, not claimed here.
        const removed = removeContinuation(CONTINUATION_TASK);
        process.stdout.write(`RESUMING  at ready: the previous attempt's continuation is removed first (schtasks answered ${String(removed.status)}); a continuation already inside the gate is not stopped by it, so this run does not prove it is the only writer to ${journalFile}\n`);
        break;
      }
      case 'none':
        break;
    }
  }

  const outcome = applyPackage({
    packageVersion,
    journalFile,
    // 079 (licence): the reason a lapsed clinic is taking this package. `applyPackage` writes it to the journal before any phase runs, and refuses the
    // whole update when it cannot - an override that happened without a record is the one thing an auditor would ask about.
    licenceOverride,
    // The successor runs only the phases after the handover; the first half runs all of them until the handover stops it.
    phases: continuing ? PHASES_AFTER_HANDOVER : undefined,
    // Asked, not declared: a driver that knows nothing about the handover records `replacing/done` with no note, and this process carries on as before.
    handOver: continuation === null ? undefined : handoverRecorded,
    run: (phase: ApplyPhase) => {
      // The platform does the step; this file decides the order and keeps the journal. A driver that cannot be started is a failed phase, not a crash.
      const invocation = driverInvocation(flags.driver as string, phase, flags.packageDir as string);
      // The handover reaches the driver in the environment rather than as parameters, because the driver that runs `replacing` is the *installed* program's:
      // a parameter it does not know is a binding error that would fail the phase, while an environment variable it does not read is simply a driver that does
      // not hand over - which `handOver` above already answers for.
      const environment: NodeJS.ProcessEnv = { ...process.env, KELANCARE_APPLY_JOURNAL: journalFile };
      if (continuation !== null) environment.KELANCARE_CONTINUE_TASK = continuation.taskName;
      // The driver's own error stream is captured rather than inherited, because a driver that never started and a phase that ran and failed both arrive
      // here as a non-zero status: `Starting the CLR failed with HRESULT 80004005` and exit `0xFFFF0000` is a runtime that did not load, and the run that
      // reported it as "backing_up failed" read as a backup that ran and failed (#1096). Captured, the sentence is printed where the phase is named.
      const started = spawnSync(invocation.file, invocation.args, { stdio: ['inherit', 'inherit', 'pipe'], env: environment });
      if (started.error) {
        process.stdout.write(`STOPPED  the driver could not start for ${phase}: ${started.error.message}\n`);
        return 4;
      }
      // Said out loud, because the line that follows it is written by this process and a process can be gone between the two: when a run dies after a
      // phase, this print is what tells "it died after the driver returned" from "the driver never returned" (#1096, where the journal stopped one phase
      // short and nothing in the output said whether the CLI was still there).
      process.stdout.write(`phase ${phase}: the driver returned ${String(started.status)}\n`);
      const complained = started.stderr === null ? '' : started.stderr.toString('utf8').trim();
      if (started.status !== 0 && complained !== '') {
        for (const line of complained.split(/\r?\n/).filter((entry) => entry.trim() !== '').slice(0, 3)) {
          process.stdout.write(`  the driver said: ${line.trim()}\n`);
        }
      }
      return started.status ?? 4;
    },
  });
  process.stdout.write(`${outcome.line}\n`);
  if (continuation !== null && outcome.code !== 6) {
    // The successor was prepared and this run is not handing over to it: either it stopped before `replacing` or `replacing` could not start it. Either way
    // a task that is still registered would run the remaining phases at the hour it was created for, and a machine must not be updated by a timer.
    removeContinuation(continuation.taskName);
  }
  return outcome.code;
};

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error: unknown) => {
      // A stack trace is not a sentence (acceptance B3). An unexpected fault is refused, never accepted.
      process.stdout.write(`REFUSED  the update gate could not finish checking this package: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 4;
    },
  );
}

// Exported for the type-level check that every refusal has a sentence and the codes stay 0/3/4.
export { notReady, PRODUCT };
