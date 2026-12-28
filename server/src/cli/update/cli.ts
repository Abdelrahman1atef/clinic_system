#!/usr/bin/env node
/**
 * 079 (WP-06 slice 1, task 4): `kelancare-update verify`, the command the setup calls before it stops anything.
 *
 *   kelancare-update verify --package "C:\ProgramData\Kelancare\Updates\0.2.0"
 *
 * One line and one exit code, and the three codes are the contract:
 *
 *   0  accepted
 *   3  the package is trustworthy and this installation cannot take it
 *   4  the package cannot be trusted
 *
 * A caller that reads only "non-zero" is the failure this split exists to prevent: a forged package and a machine that is not
 * ready need different people to do different things. Everything this command writes, it writes to stdout; it stops nothing,
 * starts nothing, and writes no file anywhere.
 *
 * The gate is three steps in a fixed order - the package's own shape, then its signatures, then this machine - because each step
 * is what makes the next one's answer meaningful. Reading the manifest's facts before its signature is reading whatever arrived.
 */

import path from 'path';

import { readManifest } from './manifest';
import { compareWithMachine, freeBytesAt, readInstalledVersion, type MachineFacts } from './machine';
import { verifySignatures, type SignatureRun } from './signature';

export type ExitCode = 0 | 3 | 4;

export interface VerifyAnswer {
  exitCode: ExitCode;
  /** The one line the command prints: what happened, in the words the person reading it needs. */
  line: string;
}

export interface VerifyDeps {
  /** Runs the two PowerShell checks. Injected so the exit codes are testable without a certificate. */
  run: SignatureRun;
  /** This machine's own facts. Injected so the command is testable without a database. */
  facts: () => Promise<MachineFacts | null>;
  installRoot: string;
  trustPath: string;
}

const ACCEPTED = 'the update package is signed, trusted, and this installation can take it';

/**
 * The two sentences an exception becomes. Neither call can be allowed to end the command: `facts()` reads a database that may be
 * down or half-migrated - a machine being updated is exactly a machine whose database may not answer - and `run()` starts
 * PowerShell, which can fail to start at all. A thrown exception would leave the caller with no line and exit 1, which is
 * neither of the three codes this command promises.
 */
const FACTS_FAILED = 'this installation could not be read, so no update can be checked against it';
const SIGNATURE_FAILED = 'the update package could not be checked, and a package this machine cannot check is one it will not apply';

/**
 * The verdict, without printing it. A missing installed version is exit `3`: this machine cannot say what it is, so it cannot
 * say whether it can take the package, and that is a machine problem rather than a package problem.
 */
export const verify = async (packageDirectory: string, deps: VerifyDeps): Promise<VerifyAnswer> => {
  const read = readManifest(packageDirectory);
  if (!read.ok) return { exitCode: read.exitCode, line: read.message };

  let signatures: Awaited<ReturnType<typeof verifySignatures>>;
  try {
    signatures = await verifySignatures(read.package, deps.trustPath, deps.run);
  } catch {
    // PowerShell did not run, or wrote something this file could not read. That is "cannot be trusted" rather than "not ready":
    // the machine never established what the package is, and a package nobody established anything about is not one to install.
    return { exitCode: 4, line: SIGNATURE_FAILED };
  }
  if (!signatures.ok) return { exitCode: signatures.exitCode, line: signatures.message };

  let facts: MachineFacts | null;
  try {
    facts = await deps.facts();
  } catch {
    // The database did not answer. The package is fine and this machine cannot be read, so the answer is 3 - and the sentence
    // says which of the two happened, because "check the database" and "this package is wrong" are different phone calls.
    return { exitCode: 3, line: FACTS_FAILED };
  }
  if (facts === null) {
    return { exitCode: 3, line: 'this installation does not record which version it is, so no update can be checked against it' };
  }
  const machine = compareWithMachine(read.package.manifest, facts);
  if (!machine.ok) return { exitCode: machine.exitCode, line: machine.message };

  return { exitCode: 0, line: ACCEPTED };
};

const USAGE = 'kelancare-update verify --package <directory>';

/** `--package` and nothing else: a flag this command does not know is a mistake in a caller, and silently ignoring it is worse. */
export const parseArgs = (argv: string[]): { command: string; packageDirectory?: string } => {
  const [command = ''] = argv;
  let packageDirectory: string | undefined;
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--package') {
      packageDirectory = argv[index + 1];
      index += 1;
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  return { command, packageDirectory };
};

/**
 * The facts a real machine supplies: the version it is, the migrations its database has applied, and the space on the drive
 * that holds the package. `_prisma_migrations` rather than a table of our own, because that is the record of what was applied.
 */
export const readMachineFacts = async (installRoot: string, packageDirectory: string): Promise<MachineFacts | null> => {
  const installedVersion = readInstalledVersion(installRoot);
  if (installedVersion === null) return null;
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`;
    return {
      installedVersion,
      appliedMigrations: rows.map((row) => row.migration_name),
      freeBytes: freeBytesAt(packageDirectory),
    };
  } finally {
    await prisma.$disconnect();
  }
};

/** The runner the real command uses: PowerShell, with a deadline, and nothing on stdin. */
const powershellRun: SignatureRun = async (file, args) => {
  const { spawnChild } = await import('../../recovery/exec');
  const result = await spawnChild({ file, args, env: process.env, timeoutMs: 60_000 });
  return { code: result.code, stdout: result.stdout, stderr: result.stderr };
};

/**
 * The process entry point. Prints exactly one line on every path, including a usage error, and returns the code the installer
 * branches on.
 */
export const main = async (argv: string[], overrides: Partial<VerifyDeps> = {}): Promise<number> => {
  let parsed: { command: string; packageDirectory?: string };
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    process.stdout.write(`REFUSED  ${error instanceof Error ? error.message : 'the arguments could not be read'}\n`);
    return 4;
  }
  if (parsed.command !== 'verify' || parsed.packageDirectory === undefined) {
    process.stdout.write(`REFUSED  ${USAGE}\n`);
    return 4;
  }

  const dataRoot = process.env.PROGRAMDATA ? path.join(process.env.PROGRAMDATA, 'Kelancare') : 'C:\\ProgramData\\Kelancare';
  const installRoot = process.env.KELANCARE_INSTALL_ROOT ?? 'C:\\Program Files\\Kelancare';
  const deps: VerifyDeps = {
    run: overrides.run ?? powershellRun,
    facts: overrides.facts ?? (() => readMachineFacts(installRoot, parsed.packageDirectory as string)),
    installRoot,
    trustPath: overrides.trustPath ?? path.join(dataRoot, 'Configuration', 'update-trust.json'),
  };

  const answer = await verify(parsed.packageDirectory, deps);
  process.stdout.write(`${answer.exitCode === 0 ? 'ACCEPTED' : 'REFUSED '} ${answer.line}\n`);
  return answer.exitCode;
};

// Only when run as a program: importing this file from a test must not read a package or print anything. The catch is the last
// line of defence for the promise the three codes make: whatever escapes `main`, the process exits with 4 and says so, never with
// node's own 1.
if (require.main === module) {
  void main(process.argv.slice(2))
    .catch(() => {
      process.stdout.write(`REFUSED  ${SIGNATURE_FAILED}\n`);
      return 4 as ExitCode;
    })
    .then((code) => process.exit(code));
}
