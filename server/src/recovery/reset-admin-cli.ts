/**
 * 079 (#531): the command the machine's reset tool runs. One command, `reset`, and everything a person needs to read on stdout.
 *
 *   node --env-file <env> dist/recovery/reset-admin-cli.js reset [--email <owner>] --recovery-file <file> --code-value-file <file> --password-file <file>
 *
 * Without `--email` it is the Owner the recovery file names. The tool has no address to pass when that file is missing or cannot be read, and this command
 * is the part that says so (#641).
 *
 * `reset-admin.ps1` is the part a person sees: it asks for the code and the new password, hides what is typed, and calls this. The split is deliberate -
 * the rules live here, where a test can reach them, and the prompt lives there, where the machine is.
 *
 * Exit: 0 when the password was changed (and a new code printed), 1 when it was refused and the sentence says why.
 */
import fs from 'fs';

import { runSetPassword } from '../cli/bootstrap';
import * as platformAudit from '../modules/platform-audit/platform-audit.repository';
import { resetAdminPassword, type ResetDependencies, type ResetOutcome } from './reset-admin';

export interface ResetOptions {
  /** Empty when it was not given: `resetAdminPassword` then takes the Owner the recovery file names, or says the file names none. */
  email: string;
  /** Where the typed code is, in a file: the code is a secret, and a secret on a command line is a secret every process on the machine can read. */
  codeValueFile: string;
  /** The installation's recovery code file. */
  codeFile: string;
  passwordFile: string;
}

export const parseResetArgs = (argv: string[]): ResetOptions => {
  if (argv[0] !== 'reset') throw new Error('the command is `reset`');
  const options: ResetOptions = { email: '', codeValueFile: '', codeFile: '', passwordFile: '' };
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = (): string => {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      index += 1;
      return value;
    };
    if (arg === '--email') options.email = next();
    else if (arg === '--code-value-file') options.codeValueFile = next();
    else if (arg === '--recovery-file') options.codeFile = next();
    else if (arg === '--password-file') options.passwordFile = next();
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (options.codeFile === '') throw new Error('--recovery-file is required: the file the installation wrote at install time');
  if (options.codeValueFile === '') throw new Error('--code-value-file is required: the code from the install summary, in a file the caller removes afterwards');
  if (options.passwordFile === '') throw new Error('--password-file is required: the new password, in a file the caller removes afterwards');
  return options;
};

/**
 * The real dependencies. A test injects its own, so the rules can be proved without a database - which is the only way they are proved at all, since
 * this path runs on a machine that may not have one. Named statically rather than reached for at run time: `tests/architecture/bypass-transitive`
 * records what a file outside the allow-list takes from a bypass-backed one, and a dynamic import is a reach it cannot see.
 */
export const defaultDependencies = async (): Promise<ResetDependencies> => {
  return {
    setPassword: (email, password) => runSetPassword(email, password),
    audit: async (entry) => {
      await platformAudit.create({
        action: entry.action,
        outcome: entry.outcome,
        // The column is 500 characters and a refusal's message is the useful part of the row.
        reason: entry.reason === undefined ? null : entry.reason.slice(0, 500),
        target_type: 'installation',
        changes: entry.changes === undefined ? undefined : (entry.changes as object),
      });
    },
  };
};

const printOutcome = (outcome: ResetOutcome): void => {
  if (!outcome.ok) {
    process.stderr.write(outcome.message + '\n');
    return;
  }
  process.stdout.write(`the password for ${outcome.email ?? 'the Owner'} was changed\n`);
  process.stdout.write(`a new recovery code was written to ${outcome.codeFile ?? 'the code file'}\n`);
  process.stdout.write(`NEW RECOVERY CODE: ${outcome.newCode ?? ''}\n`);
  // The sentence that has to travel with the code, every time it is printed: a code nobody wrote down is a code the clinic has lost.
  process.stdout.write('write this code down now - the one you used cannot be used again, and if this one is lost the way back in is a restore from backup\n');
};

export const runReset = async (options: ResetOptions, dependencies?: ResetDependencies): Promise<number> => {
  const deps = dependencies ?? (await defaultDependencies());
  const password = fs.readFileSync(options.passwordFile, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const code = fs.readFileSync(options.codeValueFile, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const outcome = await resetAdminPassword({ codeFile: options.codeFile, code, password, email: options.email }, deps);
  printOutcome(outcome);
  return outcome.ok ? 0 : 1;
};

/* istanbul ignore next -- the process entry point, exercised by the installer and the reset tool rather than by a unit test */
if (require.main === module) {
  (async () => {
    let options: ResetOptions;
    try {
      options = parseResetArgs(process.argv.slice(2));
    } catch (error) {
      process.stderr.write((error as Error).message + '\n');
      process.exit(1);
    }
    try {
      process.exit(await runReset(options));
    } catch (error) {
      process.stderr.write(`the reset could not run: ${(error as Error).message}\n`);
      process.exit(1);
    }
  })();
}
